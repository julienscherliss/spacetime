import { clearLinkIntent, confirmLink, linkMessage, methodsChanged, pendingLink } from './accountLinking';
import { Browser } from '@capacitor/browser';
import { App as CapApp } from '@capacitor/app';
import { toast } from 'sonner';
import { supabase, usesOwnedAuth } from '@/integrations/supabase/client';
import { isElectron, isNativePlatform as isCapacitor } from './nativePlatform';
import { NATIVE_SCHEME_CALLBACK } from './authEnvironment';

declare global {
  interface Window {
    spacetimeGoogle?: {
      open: (url: string) => Promise<void>;
      subscribe: (receive: (url: string) => void) => () => void;
    };
  }
}

export function isNativePlatform() {
  return isCapacitor() || isElectron();
}

export async function nativeGoogleSignIn(): Promise<void> {
  if (!usesOwnedAuth) throw new Error('Google sign-in is unavailable in this build.');
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: NATIVE_SCHEME_CALLBACK, skipBrowserRedirect: true, queryParams: { prompt: 'select_account' } },
  });
  if (error || !data.url) throw new Error('Couldn’t start Google sign-in. Please try again.');
  if (isElectron()) {
    if (!window.spacetimeGoogle) throw new Error('Update Spacetime to use Google sign-in on this Mac.');
    await window.spacetimeGoogle.open(data.url);
  } else {
    await Browser.open({ url: data.url });
  }
}

// Capacitor can deliver the same URL through both getLaunchUrl and appUrlOpen.
// Only the initiating app holds the PKCE verifier. Never accept tokens from a
// link on the owned backend, and never log login URLs, codes or identities.
export function setupDeepLinkListener(): () => void {
  const desktop = isElectron();
  let active = true;
  let lastUrl: string | undefined;
  async function receive(url: string) {
    if (!active || !url || url === lastUrl) return;
    let callback: URL;
    try { callback = new URL(url); } catch { return; }
    if (callback.href.split(/[?#]/)[0] !== NATIVE_SCHEME_CALLBACK) return;
    lastUrl = url;
    const link = pendingLink();
    if (link) clearLinkIntent();
    if (!desktop) {
      try { await Browser.close(); } catch { /* Browser already dismissed. */ }
    }
    const params = callback.searchParams;
    const hash = new URLSearchParams(callback.hash.slice(1));
    if (link) {
      const failure = params.get('error_code') || hash.get('error_code') || params.get('error') || hash.get('error');
      const code = params.get('code');
      try {
        const { data, error } = await supabase.auth.getSession();
        if (error || data.session?.user.id !== link.owner) {
          toast.error(linkMessage(link.provider, 'changed'));
          return;
        }
        if (failure) {
          toast.message(await confirmLink(link, failure));
        } else if (code && params.getAll('code').length === 1 && !callback.hash && !params.has('error_description')) {
          const result = await supabase.auth.exchangeCodeForSession(code);
          if (result.data.session && result.data.session.user.id !== link.owner) {
            toast.error(linkMessage(link.provider, 'changed'));
            return;
          }
          toast.message(await confirmLink(link, result.error?.code));
        } else {
          toast.error(linkMessage(link.provider));
        }
      } catch {
        toast.error(linkMessage(link.provider));
      } finally {
        window.dispatchEvent(new Event(methodsChanged));
      }
      return;
    }
    if (params.has('error') || params.has('error_description') || hash.has('error')) {
      toast.error('Sign-in wasn’t completed. Please try again.');
      return;
    }
    const code = params.get('code');
    try {
      if (code && params.getAll('code').length === 1) {
        const { data, error } = await supabase.auth.exchangeCodeForSession(code);
        if (!error && data.session) return;
      } else if (!usesOwnedAuth) {
        const access_token = hash.get('access_token');
        const refresh_token = hash.get('refresh_token');
        if (access_token && refresh_token) {
          const { error } = await supabase.auth.setSession({ access_token, refresh_token });
          if (!error) return;
        }
      }
    } catch { /* Show a retry message without exposing the provider response. */ }
    toast.error('Couldn’t finish sign-in. Start again in Spacetime.');
  }

  if (desktop) {
    const unsubscribe = window.spacetimeGoogle?.subscribe(receive);
    return () => { active = false; unsubscribe?.(); };
  }
  const listener = CapApp.addListener('appUrlOpen', ({ url }) => { void receive(url); });
  void CapApp.getLaunchUrl().then(result => {
    if (result?.url) void receive(result.url);
  }).catch(() => { /* The live listener remains available. */ });
  return () => {
    active = false;
    void listener.then(handle => handle.remove());
  };
}
