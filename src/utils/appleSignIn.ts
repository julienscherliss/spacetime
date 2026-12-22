import { Capacitor, registerPlugin } from '@capacitor/core';
import { supabase, usesOwnedAuth } from '@/integrations/supabase/client';
import { getAuthCallbackUrl } from './authEnvironment';
import { isElectron } from './nativePlatform';

type AppleResult = { cancelled: true } | { token: string; nonce: string };
const pluginName = 'SpacetimeAppleSignIn';
const apple = registerPlugin<{ authorize(): Promise<AppleResult> }>(pluginName);

// Web needs a Services ID and OAuth secret. A native bundle ID alone only
// supports Apple's on-device sheet. Do not fall back to a WebView on iOS.
export function appleSignInMode(): 'ios' | 'web' | null {
  if (!usesOwnedAuth || import.meta.env.MODE === 'sample' || isElectron()) return null;
  if (Capacitor.isNativePlatform()) {
    return import.meta.env.VITE_APPLE_SIGN_IN_IOS !== '0' && Capacitor.getPlatform() === 'ios'
      && import.meta.env.VITE_SUPABASE_URL === 'https://zzoeywmurqiqticikyaf.supabase.co'
      && Capacitor.isPluginAvailable(pluginName) ? 'ios' : null;
  }
  return import.meta.env.VITE_APPLE_SIGN_IN_WEB === '1' ? 'web' : null;
}

// Only obtain the credential here. Sign-in and linking must never fall back
// to one another because sign-in can replace the current schedule's session.
export async function requestAppleCredential() {
  if (appleSignInMode() !== 'ios') throw new Error('Apple sign-in unavailable');
  const result = await apple.authorize();
  if ('cancelled' in result && result.cancelled) return null;
  if (!('token' in result) || !result.token || !result.nonce) throw new Error('Incomplete Apple sign-in');
  return { provider: 'apple' as const, token: result.token, nonce: result.nonce };
}

export async function signInWithApple() {
  const mode = appleSignInMode();
  if (!mode) throw new Error('Apple sign-in unavailable');
  if (mode === 'web') {
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'apple', options: { redirectTo: getAuthCallbackUrl() },
    });
    if (error || !data.url) throw new Error('Apple sign-in failed');
    return;
  }
  const credential = await requestAppleCredential();
  if (!credential) return;
  const { data, error } = await supabase.auth.signInWithIdToken(credential);
  if (error || !data.session) throw new Error('Apple sign-in failed');
}
