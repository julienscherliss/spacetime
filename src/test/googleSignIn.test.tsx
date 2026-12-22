// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import Auth from '@/pages/Auth';
import AuthCallback from '@/pages/AuthCallback';
import { setupDeepLinkListener } from '@/utils/nativeAuth';
import { NATIVE_SCHEME_CALLBACK } from '@/utils/authEnvironment';

const mock = vi.hoisted(() => ({
  platform: 'web',
  auth: {
    signInWithOAuth: vi.fn(), exchangeCodeForSession: vi.fn(), getSession: vi.fn(), setSession: vi.fn(),
  },
  open: vi.fn(), close: vi.fn(), addListener: vi.fn(), getLaunchUrl: vi.fn(), error: vi.fn(),
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: mock.auth }, usesOwnedAuth: true }));
vi.mock('@/utils/nativePlatform', () => ({
  isNativePlatform: () => mock.platform === 'ios', isElectron: () => mock.platform === 'mac',
}));
vi.mock('@capacitor/browser', () => ({ Browser: { open: mock.open, close: mock.close } }));
vi.mock('@capacitor/app', () => ({ App: { addListener: mock.addListener, getLaunchUrl: mock.getLaunchUrl } }));
vi.mock('sonner', () => ({ toast: { error: mock.error } }));

const login = 'https://example.invalid/authorize';
const callback = NATIVE_SCHEME_CALLBACK + '?code=fixture';
const session = { data: { session: { user: { id: 'fixture' } } }, error: null };

beforeEach(() => {
  mock.platform = 'web';
  mock.auth.signInWithOAuth.mockResolvedValue({ data: { url: login }, error: null });
  mock.auth.exchangeCodeForSession.mockResolvedValue(session);
  mock.addListener.mockResolvedValue({ remove: vi.fn() });
  mock.getLaunchUrl.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  delete window.spacetimeGoogle;
  history.replaceState(null, '', '/');
});

for (const platform of ['web', 'ios', 'mac']) {
  it.each([false, true])('opens Google on ' + platform + ' with signup=%s', async signup => {
    mock.platform = platform;
    const open = vi.fn();
    if (platform === 'mac') window.spacetimeGoogle = { open, subscribe: vi.fn() };
    render(<MemoryRouter initialEntries={[{ pathname: '/auth', state: { signup } }]}><Auth /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
    await waitFor(() => expect(mock.auth.signInWithOAuth).toHaveBeenCalledOnce());
    expect(mock.auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: {
        ...(platform === 'web' ? { redirectTo: window.location.origin + '/auth/callback' }
          : { redirectTo: NATIVE_SCHEME_CALLBACK, skipBrowserRedirect: true }),
        queryParams: { prompt: 'select_account' },
      },
    });
    if (platform === 'ios') expect(mock.open).toHaveBeenCalledWith({ url: login });
    else expect(mock.open).not.toHaveBeenCalled();
    if (platform === 'mac') expect(open).toHaveBeenCalledWith(login);
  });
}

it('exchanges an iPhone return once when iOS delivers launch and foreground events', async () => {
  mock.platform = 'ios';
  mock.getLaunchUrl.mockResolvedValue({ url: callback });
  const unsubscribe = setupDeepLinkListener();
  const receive = mock.addListener.mock.calls[0][1];
  receive({ url: callback });
  await waitFor(() => expect(mock.auth.exchangeCodeForSession).toHaveBeenCalledOnce());
  expect(mock.auth.exchangeCodeForSession).toHaveBeenCalledWith('fixture');
  expect(mock.close).toHaveBeenCalledOnce();
  unsubscribe();
});

it('handles cancel and failed return without accepting tokens or unrelated links', async () => {
  mock.platform = 'ios';
  const unsubscribe = setupDeepLinkListener();
  const receive = mock.addListener.mock.calls[0][1];
  receive({ url: NATIVE_SCHEME_CALLBACK + '-other?code=fixture' });
  expect(mock.close).not.toHaveBeenCalled();
  receive({ url: NATIVE_SCHEME_CALLBACK + '?error=access_denied' });
  receive({ url: NATIVE_SCHEME_CALLBACK + '#access_token=fixture&refresh_token=fixture' });
  await waitFor(() => expect(mock.error).toHaveBeenCalledTimes(2));
  expect(mock.auth.setSession).not.toHaveBeenCalled();
  expect(mock.auth.exchangeCodeForSession).not.toHaveBeenCalled();
  mock.auth.exchangeCodeForSession.mockResolvedValueOnce({ data: { session: null }, error: new Error() });
  receive({ url: callback });
  await waitFor(() => expect(mock.error).toHaveBeenCalledTimes(3));
  unsubscribe();
});

it('exchanges the Mac callback in the initiating app and unsubscribes on unmount', async () => {
  mock.platform = 'mac';
  const unsubscribe = vi.fn();
  const subscribe = vi.fn(() => unsubscribe);
  window.spacetimeGoogle = { open: vi.fn(), subscribe };
  const stop = setupDeepLinkListener();
  const [receive] = vi.mocked(window.spacetimeGoogle.subscribe).mock.calls[0];
  await receive(callback);
  expect(mock.auth.exchangeCodeForSession).toHaveBeenCalledWith('fixture');
  expect(mock.close).not.toHaveBeenCalled();
  stop();
  expect(unsubscribe).toHaveBeenCalledOnce();
});

function webReturn(query: string) {
  history.replaceState(null, '', '/auth/callback' + query);
  render(<MemoryRouter initialEntries={['/auth/callback']}><Routes>
    <Route path="/auth/callback" element={<AuthCallback />} />
    <Route path="/app" element={<div>Schedule</div>} />
  </Routes></MemoryRouter>);
}

it.each(['?code=fixture', ''])('resumes the initialized web session once with query %s', async query => {
  mock.auth.getSession.mockResolvedValue(session);
  webReturn(query);
  expect(await screen.findByText('Schedule')).toBeVisible();
  expect(mock.auth.exchangeCodeForSession).not.toHaveBeenCalled();
});

it.each(['?error=access_denied', '#error=access_denied', '?code=expired'])('offers retry for %s', async query => {
  mock.auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
  webReturn(query);
  expect(await screen.findByRole('button', { name: 'Try again' })).toBeVisible();
  expect(screen.queryByText('Schedule')).toBeNull();
});
