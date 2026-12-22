import type { User } from '@supabase/supabase-js';
import { Browser } from '@capacitor/browser';
import { supabase, usesOwnedAuth } from '@/integrations/supabase/client';
import { appleSignInMode, requestAppleCredential } from './appleSignIn';
import { getAuthCallbackUrl, NATIVE_SCHEME_CALLBACK } from './authEnvironment';
import { isElectron, isNativePlatform } from './nativePlatform';

export type Provider = 'apple' | 'google';
export const providerNames = { apple: 'Apple', google: 'Google' };
export const methodsChanged = 'spacetime:sign-in-methods-changed';
export type LinkIntent = { owner: string; provider: Provider; started: number };
const storageKey = 'spacetime:pending-identity-link';
const maxAge = 10 * 60 * 1000;
export const linkingEnabled = () => usesOwnedAuth && import.meta.env.MODE !== 'sample'
  && import.meta.env.VITE_ACCOUNT_LINKING !== '0';

export function canLink(provider: Provider) {
  return linkingEnabled() && !isElectron() && (provider === 'google' || !!appleSignInMode());
}

export function hasMethod(user: User, provider: Provider) {
  return !!user.identities?.some(identity => identity.provider === provider);
}

// Removal is deliberately limited to accounts with a verified email fallback.
export function hasBackup(user: User) {
  const email = user.email?.toLowerCase();
  return !!(email && user.email_confirmed_at && user.identities?.some(i =>
    i.provider === 'email' && (i.identity_data?.email ?? user.email)?.toLowerCase() === email
      && i.identity_data?.email_verified !== false));
}

export function linkMessage(provider: Provider, code?: string) {
  const name = providerNames[provider];
  switch (code) {
    case 'identity_already_exists':
    case 'email_exists':
      return name + ' is already linked to another Spacetime account. Check that you can sign in to that account by email before removing it there. Tasks and subscriptions stay with their original account.';
    case 'access_denied':
    case 'cancelled': return name + ' linking was cancelled.';
    case 'manual_linking_disabled': return 'Linking is unavailable right now. Keep using your usual sign-in method.';
    case 'changed': return 'The signed-in account changed. Reopen Settings and check your account.';
    case 'single_identity_not_deletable':
    case 'email_conflict_identity_not_deletable':
    case 'backup': return 'Keep a verified email sign-in before removing ' + name + '.';
    default: return 'Couldn’t confirm the change. Check your sign-in methods and try again.';
  }
}

async function readAccount(owner: string) {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user?.identities) throw new Error('Could not check account');
  if (data.user.id !== owner) throw new Error('changed');
  return data.user;
}

// Only a short-lived display/ownership check. Supabase manages PKCE and
// verifies provider credentials. Never copy tokens or email addresses here.
function storage() { return isNativePlatform() ? localStorage : sessionStorage; }
export function clearLinkIntent() {
  try { storage().removeItem(storageKey); } catch { /* unavailable */ }
}
export function pendingLink(): LinkIntent | null {
  if (!linkingEnabled()) return null;
  try {
    const item = JSON.parse(storage().getItem(storageKey) || 'null');
    if (!item) return null;
    const age = Date.now() - item.started;
    if (typeof item.owner === 'string' && item.owner && ['google', 'apple'].includes(item.provider)
      && Number.isFinite(item.started) && age >= 0 && age < maxAge) return item;
  } catch { /* Invalid local state cannot confirm a link. */ }
  clearLinkIntent();
  return null;
}

export async function confirmLink(intent: LinkIntent, errorCode?: string) {
  const { owner, provider } = intent;
  try {
    const current = await readAccount(owner);
    if (hasMethod(current, provider)) return providerNames[provider] + ' is linked to this schedule.';
    return linkMessage(provider, errorCode);
  } catch (e) {
    return linkMessage(provider, e instanceof Error ? e.message : undefined);
  }
}

export async function changeMethod(user: User, provider: Provider, remove: boolean): Promise<string | null> {
  if (!linkingEnabled()) return linkMessage(provider, 'manual_linking_disabled');
  const owner = user.id;
  const intent = { owner, provider, started: Date.now() };
  try {
    const current = await readAccount(owner);
    if (remove) {
      const identity = current.identities?.find(i => i.provider === provider);
      const expected = user.identities?.find(i => i.provider === provider);
      if (!identity?.identity_id || identity.identity_id !== expected?.identity_id || current.email !== user.email)
        return linkMessage(provider, 'changed');
      if (!hasBackup(current)) return linkMessage(provider, 'backup');
      const { error } = await supabase.auth.unlinkIdentity(identity);
      if (error) return linkMessage(provider, error.code);
      const updated = await readAccount(owner);
      if (hasMethod(updated, provider)) return linkMessage(provider);
      return providerNames[provider] + ' removed. You can still sign in by email.';
    }
    if (!canLink(provider)) return linkMessage(provider, 'manual_linking_disabled');
    if (hasMethod(current, provider)) return providerNames[provider] + ' is already linked.';
    clearLinkIntent();
    if (provider === 'apple' && appleSignInMode() === 'ios') {
      const credential = await requestAppleCredential();
      if (!credential) return null;
      // The active account can change while the system sheet is on screen.
      await readAccount(owner);
      const { data, error } = await supabase.auth.linkIdentity({
        provider: 'apple', token: credential.token, nonce: credential.nonce,
      });
      if (error) return linkMessage(provider, error.code);
      if (data.session?.user?.id !== owner || data.user?.id !== owner) return linkMessage(provider, 'changed');
      return confirmLink(intent);
    }

    const native = isNativePlatform();
    const { data, error } = await supabase.auth.linkIdentity({
      provider, options: {
        redirectTo: native ? NATIVE_SCHEME_CALLBACK : getAuthCallbackUrl(),
        skipBrowserRedirect: true,
        ...(provider === 'google' ? { queryParams: { prompt: 'select_account' } } : {}),
      },
    });
    if (error || !data.url) return linkMessage(provider, error?.code);
    const url = new URL(data.url);
    const origin = provider === 'google' ? 'https://accounts.google.com' : 'https://appleid.apple.com';
    if (url.origin !== origin || url.username || url.password) return linkMessage(provider);
    storage().setItem(storageKey, JSON.stringify(intent));
    if (native) await Browser.open({ url: url.href });
    else window.location.assign(url.href);
    return null;
  } catch (e) {
    clearLinkIntent();
    return linkMessage(provider, e instanceof Error ? e.message : undefined);
  }
}
