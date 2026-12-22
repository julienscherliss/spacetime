// @vitest-environment jsdom
import { StrictMode } from 'react';
import type { User } from '@supabase/supabase-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SignInMethods } from '@/components/SignInMethods';
import AuthCallback from '@/pages/AuthCallback';
import { changeMethod, pendingLink, hasBackup, canLink, methodsChanged } from '@/utils/accountLinking';
import { setupDeepLinkListener } from '@/utils/nativeAuth';
import { NATIVE_SCHEME_CALLBACK } from '@/utils/authEnvironment';

const mock = vi.hoisted(() => ({
  ios: true, desktop: false, credential: vi.fn(), open: vi.fn(), close: vi.fn(), app: vi.fn(), message: vi.fn(),
  auth: { getUser: vi.fn(), getSession: vi.fn(), linkIdentity: vi.fn(), unlinkIdentity: vi.fn(),
    exchangeCodeForSession: vi.fn(), signInWithIdToken: vi.fn(), signInWithOAuth: vi.fn() },
}));
vi.mock('@/integrations/supabase/client', () => ({ usesOwnedAuth: true, supabase: { auth: mock.auth } }));
vi.mock('@/utils/appleSignIn', () => ({
  appleSignInMode: () => mock.ios ? 'ios' : null, requestAppleCredential: mock.credential,
}));
vi.mock('@/utils/nativePlatform', () => ({ isNativePlatform: () => mock.ios, isElectron: () => mock.desktop }));
vi.mock('@capacitor/browser', () => ({ Browser: { open: mock.open, close: mock.close } }));
vi.mock('@capacitor/app', () => ({ App: { addListener: mock.app, getLaunchUrl: async () => null } }));
vi.mock('sonner', () => ({ toast: { error: mock.message, message: mock.message } }));

const email = 'sample@example.com';
function account(...providers: string[]): User {
  return { id: 'owner', email, email_confirmed_at: '2026-01-01',
    app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '2026-01-01',
    identities: providers.map(provider => ({ id: provider, user_id: 'owner', provider, identity_id: provider + '-id', identity_data: { email } })),
  };
}
const current = account('email');
const google = account('email', 'google');
const apple = account('email', 'apple');
const read = (user: User) => ({ data: { user }, error: null });
const signedIn = (user: User) => ({ data: { session: { user }, user }, error: null });
const googleUrl = 'https://accounts.google.com/o/oauth2/auth?state=fixture';
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const auth = mock.auth;
beforeEach(() => {
  mock.ios = true;
  mock.desktop = false;
  mock.app.mockResolvedValue({ remove: vi.fn() });
  mock.credential.mockResolvedValue({ provider: 'apple', token: 'fixture', nonce: 'one-use' });
  auth.getUser.mockResolvedValue(read(current));
  auth.getSession.mockResolvedValue(signedIn(current));
  auth.linkIdentity.mockResolvedValue({ data: { url: googleUrl }, error: null });
  auth.exchangeCodeForSession.mockResolvedValue(signedIn(google));
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  history.replaceState(null, '', '/');
  sessionStorage.clear();
  localStorage.clear();
});

it('waits for confirmation and reads the same schedule again after the Apple sheet', async () => {
  const refresh = vi.fn();
  render(<SignInMethods user={current} refresh={refresh} />);
  click('Link Apple');
  expect(mock.credential).not.toHaveBeenCalled();
  auth.getUser.mockResolvedValueOnce(read(current)).mockResolvedValueOnce(read(current)).mockResolvedValue(read(apple));
  auth.linkIdentity.mockResolvedValue(signedIn(apple));
  click('Continue with Apple');
  expect(await screen.findByRole('status')).toHaveTextContent('Apple is linked to this schedule');
  expect(auth.linkIdentity).toHaveBeenCalledWith({ provider: 'apple', token: 'fixture', nonce: 'one-use' });
  expect(auth.getUser).toHaveBeenCalledTimes(3);
  expect(auth.signInWithIdToken).not.toHaveBeenCalled();
  expect(refresh).toHaveBeenCalledOnce();
});

it('never attempts to transfer a provider from another account', async () => {
  auth.linkIdentity.mockResolvedValue({ error: { code: 'identity_already_exists', message: 'private' } });
  const result = await changeMethod(current, 'apple', false);
  expect(result).toContain('another Spacetime account');
  expect(result).not.toContain('private');
  expect(auth.signInWithIdToken).not.toHaveBeenCalled();
  expect(auth.unlinkIdentity).not.toHaveBeenCalled();
});
it('aborts if the session changes during Apple authorization', async () => {
  auth.getUser.mockResolvedValueOnce(read(current)).mockResolvedValue(read({ ...current, id: 'other' }));
  expect(await changeMethod(current, 'apple', false)).toContain('account changed');
  expect(auth.linkIdentity).not.toHaveBeenCalled();
});
it('cancels without a link or sign-in', async () => {
  mock.credential.mockResolvedValue(null);
  expect(await changeMethod(current, 'apple', false)).toBeNull();
  expect(auth.linkIdentity).not.toHaveBeenCalled();
  expect(auth.signInWithIdToken).not.toHaveBeenCalled();
});
it('does not report success based on the returned session alone', async () => {
  auth.linkIdentity.mockResolvedValue(signedIn(apple));
  expect(await changeMethod(current, 'apple', false)).toContain('Couldn’t confirm');
});
it('keeps removal hidden without a verified email sign-in', () => {
  render(<SignInMethods user={account('google')} refresh={vi.fn()} />);
  expect(screen.queryByRole('button', { name: 'Remove Google' })).toBeNull();
  expect(hasBackup({ ...google, email_confirmed_at: undefined })).toBe(false);
  expect(hasBackup({ ...google, email: 'other@example.com' })).toBe(false);
});
it('rechecks backup, owner and identity before unlinking', async () => {
  for (const user of [account('google'), { ...google, id: 'other' }, { ...google, email: 'new@example.com' },
    { ...google, identities: google.identities?.map(i => ({ ...i, identity_id: 'replaced' })) }]) {
    auth.getUser.mockResolvedValue(read(user));
    await changeMethod(google, 'google', true);
  }
  expect(auth.unlinkIdentity).not.toHaveBeenCalled();
});
it('confirms removal, uses the fresh identity and verifies it disappeared', async () => {
  const fresh = account('email', 'google');
  auth.getUser.mockResolvedValueOnce(read(fresh));
  auth.unlinkIdentity.mockResolvedValue({ error: null });
  render(<SignInMethods user={google} refresh={vi.fn()} />);
  click('Remove Google');
  click('Cancel');
  expect(auth.unlinkIdentity).not.toHaveBeenCalled();
  click('Remove Google');
  click('Confirm removal');
  expect(await screen.findByRole('status')).toHaveTextContent('Google removed');
  expect(auth.unlinkIdentity.mock.calls[0][0]).toBe(fresh.identities?.[1]);
  expect(auth.getUser).toHaveBeenCalledTimes(2);
});
it('does not claim a removal that failed to persist', async () => {
  auth.getUser.mockResolvedValue(read(google));
  auth.unlinkIdentity.mockResolvedValue({ error: null });
  expect(await changeMethod(google, 'google', true)).toContain('Couldn’t confirm');
});
it('keeps previews local', async () => {
  render(<SignInMethods preview user={current} refresh={vi.fn()} />);
  click('Link Apple');
  click('Continue with Apple');
  expect(await screen.findByRole('status')).toHaveTextContent('Preview only');
  click('Remove Apple');
  click('Confirm removal');
  expect(auth.getUser).not.toHaveBeenCalled();
  expect(auth.linkIdentity).not.toHaveBeenCalled();
  expect(auth.unlinkIdentity).not.toHaveBeenCalled();
});
it('gates unavailable platforms and disabled builds', async () => {
  mock.ios = false;
  expect(canLink('apple')).toBe(false);
  expect(canLink('google')).toBe(true);
  mock.desktop = true;
  expect(canLink('google')).toBe(false);
  vi.stubEnv('VITE_ACCOUNT_LINKING', '0');
  await changeMethod(google, 'google', true);
  expect(auth.getUser).not.toHaveBeenCalled();
});
it('refuses a foreign URL from OAuth and expires the local marker', async () => {
  auth.linkIdentity.mockResolvedValueOnce({ data: { url: 'https://accounts.google.com.example.com/' } });
  await changeMethod(current, 'google', false);
  expect(mock.open).not.toHaveBeenCalled();
  expect(pendingLink()).toBeNull();
  await changeMethod(current, 'google', false);
  expect(pendingLink()).toEqual({ owner: current.id, provider: 'google', started: expect.any(Number) });
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 600001);
  expect(pendingLink()).toBeNull();
  clock.mockRestore();
});

it.each(['success','changed','conflict','duplicate-code'])('checks native Google link callback for %s', async outcome => {
  const stop = setupDeepLinkListener();
  const refresh = vi.fn();
  window.addEventListener(methodsChanged, refresh);
  try {
    await changeMethod(current, 'google', false);
    expect(auth.linkIdentity).toHaveBeenCalledWith({ provider: 'google', options: {
      skipBrowserRedirect: true, redirectTo: NATIVE_SCHEME_CALLBACK, queryParams: { prompt: 'select_account' },
    } });
    expect(mock.open).toHaveBeenCalledWith({ url: googleUrl });
    if (outcome === 'success') auth.getUser.mockResolvedValue(read(google));
    if (outcome === 'changed') auth.getSession.mockResolvedValue(signedIn({ ...current, id: 'other' }));
    const suffix = outcome === 'conflict' ? '?error=access_denied&error_code=identity_already_exists' :
      outcome === 'duplicate-code' ? '?code=a&code=b' : '?code=fixture';
    const receive = mock.app.mock.calls[0][1];
    receive({ url: NATIVE_SCHEME_CALLBACK + suffix });
    receive({ url: NATIVE_SCHEME_CALLBACK + suffix });
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(outcome === 'success' ? 1 : 0);
    const expected = { success: 'Google is linked', changed: 'account changed', conflict: 'another Spacetime account',
      'duplicate-code': 'Couldn’t confirm' }[outcome];
    expect(mock.message).toHaveBeenCalledWith(expect.stringContaining(expected));
    expect(pendingLink()).toBeNull();
  } finally {
    window.removeEventListener(methodsChanged, refresh);
    stop();
  }
});
it.each([false,true])('returns to web account settings, conflict=%s', async conflict => {
  mock.ios = false;
  sessionStorage.setItem('spacetime:pending-identity-link', JSON.stringify({
    started: Date.now(), owner: current.id, provider: 'google',
  }));
  if (!conflict) auth.getUser.mockResolvedValue(read(google));
  const path = '/auth/callback' + (conflict ? '#error=access_denied&error_code=identity_already_exists' : '');
  history.replaceState(null, '', path);
  render(<StrictMode><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/auth/callback" element={<AuthCallback />} />
    <Route path="/app" element={<p>Schedule</p>} />
  </Routes></MemoryRouter></StrictMode>);
  await screen.findByText('Schedule');
  expect(mock.message).toHaveBeenCalledOnce();
  expect(mock.message).toHaveBeenCalledWith(expect.stringContaining(conflict ? 'another Spacetime account' : 'Google is linked'));
  expect(pendingLink()).toBeNull();
});
