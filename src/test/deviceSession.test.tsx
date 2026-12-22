import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAuth } from '@/hooks/useAuth';
import { useDeviceSignOut } from '@/hooks/deviceSignOut';
import { removeDeletedAccountData } from '@/lib/removeAccountData';
import { CURRENT_OWNED_CACHE_PREFIX as cache } from '@/lib/authoritativeBootstrap';
import { DeleteAccountModal } from '@/components/DeleteAccountModal';

const mock = vi.hoisted(() => ({
  getSession: vi.fn(), signOut: vi.fn(), subscribe: vi.fn(), revoke: vi.fn(), error: vi.fn(),
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: {
  getSession: mock.getSession, signOut: mock.signOut, onAuthStateChange: mock.subscribe,
} } }));
vi.mock('@/lib/taskPushClient', () => ({ revokeTaskPushBeforeSignOut: mock.revoke }));
vi.mock('@/utils/auditLog', () => ({ logAudit: vi.fn() }));
vi.mock('sonner', () => ({ toast: { error: mock.error } }));
const session = (id: string) => ({ data: { session: { user: { id } } } });

beforeEach(() => {
  mock.subscribe.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } });
  mock.getSession.mockResolvedValue(session('a'));
  mock.signOut.mockResolvedValue({ error: null });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

it('does not replace a newer sign-in with a delayed hydration result', async () => {
  let finish!: (value: unknown) => void;
  mock.getSession.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const { result } = renderHook(() => useAuth());
  act(() => mock.subscribe.mock.calls[0][0]('SIGNED_IN', session('b').data.session));
  await act(async () => finish(session('a')));
  expect(result.current.user?.id).toBe('b');
});

it('flushes before sign-out, catches late edits and deduplicates repeated taps on this device', async () => {
  const save = vi.fn(async () => true);
  const { result } = renderHook(() => useDeviceSignOut('a', save));
  expect(await Promise.all([result.current(), result.current()])).toEqual([true, true]);
  expect(save).toHaveBeenCalledTimes(2);
  expect(mock.signOut).toHaveBeenCalledOnce();
  expect(mock.signOut).toHaveBeenCalledWith({ scope: 'local' });
  expect(mock.revoke).toHaveBeenCalledOnce();
});

it('keeps a session open while offline edits are waiting for sync', async () => {
  const { result } = renderHook(() => useDeviceSignOut('a', async () => false));
  expect(await result.current()).toBe(false);
  expect(mock.revoke).not.toHaveBeenCalled();
  expect(mock.signOut).not.toHaveBeenCalled();
});

it('does not sign out a different account after a slow device cleanup', async () => {
  mock.getSession.mockResolvedValueOnce(session('a')).mockResolvedValueOnce(session('b'));
  const { result } = renderHook(() => useDeviceSignOut('a', async () => true));
  expect(await result.current()).toBe(false);
  expect(mock.signOut).not.toHaveBeenCalled();
});

it('surfaces an unsuccessful sign-out and allows a retry', async () => {
  mock.signOut.mockResolvedValueOnce({ error: new Error('offline') });
  const { result } = renderHook(() => useDeviceSignOut('a', async () => true));
  expect(await result.current()).toBe(false);
  expect(mock.error).toHaveBeenCalledOnce();
  expect(await result.current()).toBe(true);
});

it('only removes local copies attributed to the deleted account', () => {
  for (const key of [cache + 'a', cache + 'ab', 'spacetime:hunt:v1:a', 'spacetime:hunt:v1:ab', 'spacetime.views.a', 'spacetime.views.ab', 'device']) {
    localStorage.setItem(key, 'copy');
  }
  localStorage.setItem('spacetime.taskPushInstallation.v1', JSON.stringify({ accountId: 'ab' }));
  removeDeletedAccountData(localStorage, 'a');
  expect(localStorage.getItem(cache + 'a')).toBeNull();
  expect(localStorage.getItem('spacetime.views.a')).toBeNull();
  expect(localStorage.getItem('spacetime.views.ab')).toBe('copy');
  expect(localStorage.getItem('spacetime:hunt:v1:a')).toBeNull();
  expect(localStorage.getItem('spacetime:hunt:v1:ab')).toBe('copy');
  expect(localStorage.getItem(cache + 'ab')).toBe('copy');
  expect(localStorage.getItem('device')).toBe('copy');
  expect(localStorage.getItem('spacetime.taskPushInstallation.v1')).toContain('ab');
});

it('refuses deletion when the account changed after opening the dialog', async () => {
  const send = vi.fn();
  vi.stubGlobal('fetch', send);
  mock.getSession.mockResolvedValue(session('b'));
  render(<DeleteAccountModal open owner="a" email="first@example.invalid" onClose={() => {}} />);
  fireEvent.click(screen.getByText('CONTINUE'));
  fireEvent.change(screen.getByPlaceholderText('DELETE'), { target: { value: 'DELETE' } });
  fireEvent.click(screen.getByRole('button', { name: 'DELETE ACCOUNT' }));
  await waitFor(() => expect(mock.error).toHaveBeenCalledWith(expect.stringMatching(/session changed/i)));
  expect(send).not.toHaveBeenCalled();
});
