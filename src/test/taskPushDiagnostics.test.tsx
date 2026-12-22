import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskPushDiagnostics } from '../components/TaskPushDiagnostics';

const mock = vi.hoisted(() => ({ callbacks: new Map<string, (value: any) => void>() }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios' } }));
vi.mock('@capacitor/push-notifications', () => ({ PushNotifications: {
  addListener: async (name: string, callback: (value: any) => void) => {
    mock.callbacks.set(name, callback);
    return { remove: async () => { mock.callbacks.delete(name); } };
  },
} }));
const trace = '8b0b9308-1872-4350-a86b-41ce1658ef32';
const payload = { v: 1, kind: 'test', trace };

beforeEach(() => {
  localStorage.clear(); mock.callbacks.clear();
  vi.stubEnv('VITE_TASK_PUSH_DIAGNOSTICS', '1');
  vi.stubEnv('VITE_TASK_PUSH_PILOT', '0');
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

async function showPanel() {
  render(<TaskPushDiagnostics standalone />);
  await screen.findByText('Ready to register');
}
function emit(name: string, value: unknown) {
  act(() => mock.callbacks.get(name)!(value));
}

describe('isolated iPhone push diagnostics', () => {
  it('keeps a foreground delivery separate from a verified tap and retains only its UUID', async () => {
    await showPanel();
    expect(screen.getByText('Waiting for notification tap')).toBeInTheDocument();
    emit('pushNotificationReceived', { data: payload });
    expect(screen.getByText(`Received: ${trace}`)).toBeInTheDocument();
    expect(screen.getByText('Waiting for notification tap')).toBeInTheDocument();
    emit('pushNotificationActionPerformed', { actionId: 'tap', notification: { data: { ...payload, secret: 'do-not-store' } } });
    expect(screen.getByText(`Verified tap: ${trace}`)).toBeInTheDocument();
    expect(localStorage.getItem('spacetime.transport-test.last-tap')).toBe(trace);
    cleanup();
    await showPanel();
    expect(screen.getByText(`Previously verified tap: ${trace}`)).toBeInTheDocument();
  });
  it('reports malformed or non-tap callbacks without exposing payload content', async () => {
    await showPanel();
    emit('pushNotificationActionPerformed', { actionId: 'tap', notification: { data: { ...payload, trace: 'private-token' } } });
    expect(screen.getByText('Tap callback received, but not a valid test payload')).toBeInTheDocument();
    expect(screen.queryByText(/private-token/)).not.toBeInTheDocument();
    expect(localStorage.length).toBe(0);
    emit('pushNotificationActionPerformed', { actionId: 'dismiss', notification: { data: payload } });
    expect(screen.getByText('Action callback received, but not a tap')).toBeInTheDocument();
  });
  it('does not mount in regular or pilot builds', async () => {
    vi.stubEnv('VITE_TASK_PUSH_DIAGNOSTICS', '0');
    const { rerender } = render(<TaskPushDiagnostics standalone />);
    expect(screen.queryByText('Notification tap')).not.toBeInTheDocument();
    vi.stubEnv('VITE_TASK_PUSH_DIAGNOSTICS', '1');
    vi.stubEnv('VITE_TASK_PUSH_PILOT', '1');
    rerender(<TaskPushDiagnostics standalone />);
    expect(screen.queryByText('Notification tap')).not.toBeInTheDocument();
    await waitFor(() => expect(mock.callbacks.size).toBe(0));
  });
});
