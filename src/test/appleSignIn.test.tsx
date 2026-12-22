import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import Auth from '@/pages/Auth';
import { appleSignInMode, signInWithApple } from '@/utils/appleSignIn';

const mock = vi.hoisted(() => ({
  platform: 'ios', hasPlugin: true, authorize: vi.fn(),
  auth: { signInWithIdToken: vi.fn(), signInWithOAuth: vi.fn() },
}));
vi.mock('@capacitor/core', () => ({
  registerPlugin: (name: string) => name === 'SpacetimeAppleSignIn' ? { authorize: mock.authorize } : {},
  Capacitor: {
    getPlatform: () => mock.platform,
    isNativePlatform: () => mock.platform !== 'web',
    isPluginAvailable: (name: string) => name === 'SpacetimeAppleSignIn' && mock.hasPlugin,
  },
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: mock.auth }, usesOwnedAuth: true }));
vi.mock('@/utils/nativeAuth', () => ({ isNativePlatform: () => mock.platform !== 'web' }));

const show = (signup = false) => render(
  <MemoryRouter initialEntries={[{ pathname: '/auth', state: { signup } }]}><Auth /></MemoryRouter>,
);
const apple = () => screen.getByRole('button', { name: 'Continue with Apple' });
const google = () => screen.getByRole('button', { name: 'Continue with Google' });
beforeEach(() => {
  mock.platform = 'ios';
  mock.hasPlugin = true;
  vi.stubEnv('VITE_SUPABASE_URL', 'https://zzoeywmurqiqticikyaf.supabase.co');
  vi.stubEnv('VITE_APPLE_SIGN_IN_WEB', '0');
});
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllEnvs(); });

it.each([false, true])('uses the Apple sheet and Supabase nonce exchange, signup=%s', async signup => {
  mock.authorize.mockResolvedValue({ token: 'fixture', nonce: 'one-use' });
  mock.auth.signInWithIdToken.mockResolvedValue({ data: { session: { user: { id: 'fixture' } } }, error: null });
  show(signup);
  fireEvent.click(apple());
  expect(google()).toBeDisabled();
  await waitFor(() => expect(google()).toBeEnabled());
  expect(mock.auth.signInWithIdToken).toHaveBeenCalledWith({ provider: 'apple', token: 'fixture', nonce: 'one-use' });
  expect(mock.auth.signInWithOAuth).not.toHaveBeenCalled();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('cancels quietly and lets the user retry without submitting credentials', async () => {
  mock.authorize.mockResolvedValue({ cancelled: true });
  show();
  fireEvent.click(apple());
  await waitFor(() => expect(apple()).toBeEnabled());
  expect(mock.auth.signInWithIdToken).not.toHaveBeenCalled();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(google()).toBeEnabled();
});

it('requires a nonce and a confirmed session and keeps provider details out of the UI', async () => {
  mock.authorize.mockResolvedValueOnce({ token: 'fixture' }).mockResolvedValue({ token: 'fixture', nonce: 'one-use' });
  mock.auth.signInWithIdToken.mockResolvedValueOnce({ data: { session: null }, error: null })
    .mockRejectedValueOnce(new Error('private detail'));
  show();
  for (let i = 0; i < 3; i++) {
    fireEvent.click(apple());
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t sign in with Apple');
    expect(screen.getByRole('alert')).not.toHaveTextContent('private detail');
    expect(mock.auth.signInWithIdToken).toHaveBeenCalledTimes(i);
  }
});

it('keeps the web button off until configured and uses the existing web callback when enabled', async () => {
  mock.platform = 'web';
  expect(appleSignInMode()).toBeNull();
  vi.stubEnv('VITE_APPLE_SIGN_IN_WEB', '1');
  mock.auth.signInWithOAuth.mockResolvedValue({ data: { url: 'https://example.invalid' }, error: null });
  show();
  fireEvent.click(apple());
  await waitFor(() => expect(apple()).toBeEnabled());
  expect(mock.auth.signInWithOAuth).toHaveBeenCalledWith({
    provider: 'apple', options: { redirectTo: location.origin + '/auth/callback' },
  });
  expect(mock.authorize).not.toHaveBeenCalled();
});

it('does not offer web fallback in an older native build, Android or Electron', async () => {
  vi.stubEnv('VITE_APPLE_SIGN_IN_WEB', '1');
  mock.hasPlugin = false;
  show();
  expect(screen.queryByText('Continue with Apple')).toBeNull();
  expect(google()).toBeEnabled();
  for (const platform of ['ios', 'android', 'electron']) {
    mock.platform = platform;
    await expect(signInWithApple()).rejects.toThrow('unavailable');
  }
  expect(mock.auth.signInWithOAuth).not.toHaveBeenCalled();
});

it('allows rollback and keeps the native option off on an unconfigured project', () => {
  expect(appleSignInMode()).toBe('ios');
  vi.stubEnv('VITE_APPLE_SIGN_IN_IOS', '0');
  expect(appleSignInMode()).toBeNull();
  vi.stubEnv('VITE_APPLE_SIGN_IN_IOS', '1');
  vi.stubEnv('VITE_SUPABASE_URL', 'https://example.invalid');
  expect(appleSignInMode()).toBeNull();
});
