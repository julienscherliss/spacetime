import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useTimezoneStore } from '@/store/timezoneStore';
import { getReminderTimeline, stopReminderEngine, updateReminderEngine, startReminderEngine } from '@/utils/reminderEngine';
import { ReminderPermission } from '@/components/ReminderPermission';
import { TaskReminders, useReminderTasks } from '@/components/TaskReminders';
import { useTaskStudy } from '@/components/TaskStudy';
import { syncTaskNotifications } from '@/utils/notificationService';

const native = vi.hoisted(() => ({ enabled: false, schedule: vi.fn(), pending: vi.fn(), cancel: vi.fn(), toast: vi.fn() }));
vi.mock('@capacitor/core', async importOriginal => ({
  ...await importOriginal<typeof import('@capacitor/core')>(),
  Capacitor: { isNativePlatform: () => native.enabled, isPluginAvailable: () => true, getPlatform: () => native.enabled ? 'ios' : 'web' },
}));
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: {
  schedule: native.schedule, getPending: native.pending, cancel: native.cancel, checkPermissions: async () => ({ display: 'granted' }),
} }));
vi.mock('sonner', () => ({ toast: native.toast }));
const task: Task = { id: 'morning', title: 'Sound edit', date: '2026-12-22', time: '00:05', duration: 30,
  category: 'film', reminders: [15, 0], priority: 0, originalPriority: 0, type: 'one-time', completed: false,
  moveCount: 0, createdAt: '2026-12-21T10:00:00Z' };
const now = new Date('2026-12-22T07:49:58Z');
const original = useTaskStore.getState();
const prefs = useTimezoneStore.getState();
beforeEach(() => {
  native.enabled = false;
  vi.clearAllMocks();
  useTimezoneStore.setState({ timezone: 'America/Los_Angeles', notificationLevel: 'manual' });
  useTaskStore.setState({ tasks: [task], routinesEnabled: true });
});
afterEach(() => {
  cleanup(); stopReminderEngine(); vi.useRealTimers(); vi.unstubAllGlobals();
  useTaskStore.setState(original); useTimezoneStore.setState(prefs);
  localStorage.removeItem('spacetime.tagReminders.test');
});

it('delivers an explicit reminder once across midnight even with sound off, without end alarms', () => {
  vi.useFakeTimers(); vi.setSystemTime(now);
  updateReminderEngine([task], 'all', false, true);
  expect(getReminderTimeline().map(e => new Date(e.scheduledFor).toISOString())).toEqual([
    '2026-12-22T07:50:00.000Z', '2026-12-22T08:05:00.000Z',
  ]);
  startReminderEngine();
  vi.advanceTimersByTime(2000);
  updateReminderEngine([task], 'manual', false, false);
  vi.advanceTimersByTime(2000);
  expect(native.toast).toHaveBeenCalledTimes(1);
  expect(native.toast).toHaveBeenCalledWith('Sound edit', expect.objectContaining({ description: 'Starts at 12:05 AM' }));
});

it.each([true, false])('delivers selected Mac reminders outside the focused window, focused=%s', focused => {
  vi.useFakeTimers(); vi.setSystemTime(now);
  native.enabled = true;
  vi.stubGlobal('CapacitorCustomPlatform', { name: 'electron' });
  const notification = Object.assign(vi.fn(), { permission: 'granted' });
  vi.stubGlobal('Notification', notification);
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(focused);
  try {
    updateReminderEngine([{ ...task, id: 'desktop-' + focused }], 'manual', false, false);
    startReminderEngine();
    vi.advanceTimersByTime(3000);
    expect(notification).toHaveBeenCalledTimes(focused ? 0 : 1);
  } finally { focus.mockRestore(); }
});

it('respects task exclusions, routines, manual selection and disabled alerts', () => {
  vi.useFakeTimers(); vi.setSystemTime(now);
  useTaskStore.setState({ routinesEnabled: false });
  for (const patch of [{ remindersMuted: true }, { completed: true }, { inWaitingRoom: true },
    { time: undefined }, { isRoutine: true }, { priority: 3 as const, reminders: [] }, { groupId: 'missing' }]) {
    updateReminderEngine([{ ...task, ...patch }], 'manual', true, false);
    expect(getReminderTimeline()).toHaveLength(0);
  }
  updateReminderEngine([task], 'off', true, false);
  expect(getReminderTimeline()).toHaveLength(0);
});

it('reschedules native alerts on offset changes and cancels muted alerts without disturbing unrelated timers', async () => {
  native.enabled = true;
  vi.useFakeTimers(); vi.setSystemTime(now);
  native.pending.mockResolvedValue({ notifications: [] });
  await syncTaskNotifications([task], 'manual', true);
  const scheduled = native.schedule.mock.calls[0][0].notifications;
  expect(scheduled.map(n => n.schedule.at.toISOString())).toEqual(['2026-12-22T07:50:00.000Z', '2026-12-22T08:05:00.000Z']);
  native.pending.mockResolvedValue({ notifications: [...scheduled, { id: 32 }] });
  await syncTaskNotifications([{ ...task, reminders: [5] }], 'manual');
  expect(native.cancel).toHaveBeenCalledWith({ notifications: scheduled.map(({ id }) => ({ id })) });
  const next = native.schedule.mock.calls[1][0].notifications;
  expect(next[0].schedule.at.toISOString()).toBe('2026-12-22T08:00:00.000Z');
  native.pending.mockResolvedValue({ notifications: next });
  await syncTaskNotifications([{ ...task, remindersMuted: true }], 'manual');
  expect(native.cancel).toHaveBeenLastCalledWith({ notifications: [{ id: next[0].id }] });
});

it('never requests permission implicitly, explains denial, and recovers after browser settings change', async () => {
  const browser = { permission: 'default', requestPermission: vi.fn().mockResolvedValue('denied') };
  vi.stubGlobal('Notification', browser);
  render(<ReminderPermission/>);
  const button = await screen.findByRole('button', { name: 'Allow notifications' });
  expect(browser.requestPermission).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(await screen.findByText(/site settings/)).toBeVisible();
  browser.permission = 'granted';
  fireEvent.focus(window);
  expect(await screen.findByText(/Browser alerts allowed/)).toBeVisible();
  expect(browser.requestPermission).toHaveBeenCalledOnce();
});

function Example() {
  const { Controls } = useTaskStudy()!;
  const [resolved] = useReminderTasks();
  return <><Controls task={useTaskStore(s => s.tasks[0])} onChange={(reminders, remindersMuted) =>
    useTaskStore.getState().updateTask(task.id, { reminders, remindersMuted })} />
    <output>{resolved.reminders?.join(',')}</output></>;
}

it('keeps tag defaults local to one account and lets a task opt out', async () => {
  vi.stubGlobal('ResizeObserver', class { observe(){} unobserve(){} disconnect(){} });
  useTaskStore.setState({ tasks: [{ ...task, reminders: [] }] });
  const view = render(<TaskReminders account="test"><Example/></TaskReminders>);
  fireEvent.click(screen.getByText('Remind me'));
  fireEvent.click(await screen.findByText(/Set film default/i));
  fireEvent.click(screen.getByText('5 min before'));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('5'));
  expect(useTaskStore.getState().tasks[0].reminders).toEqual([]);
  view.unmount();
  const second = render(<TaskReminders account="other"><Example/></TaskReminders>);
  expect(screen.getByRole('status')).toBeEmptyDOMElement();
  second.unmount();
  render(<TaskReminders account="test"><Example/></TaskReminders>);
  fireEvent.click(screen.getByText('5 min before'));
  fireEvent.click(await screen.findByText('Off'));
  expect(useTaskStore.getState().tasks[0].remindersMuted).toBe(true);
  expect(screen.getByRole('status')).toBeEmptyDOMElement();
});

it('keeps the closest 50 local requests and leaves the push-owned window alone', async () => {
  native.enabled = true;
  vi.useFakeTimers(); vi.setSystemTime(now);
  native.pending.mockResolvedValue({ notifications: [] });
  const many = Array.from({ length: 60 }, (_, i) => ({
    ...task, id: 'task-' + i, time: '01:' + String(i).padStart(2, '0'), reminders: [0],
  }));
  await syncTaskNotifications(many.reverse(), 'manual', true);
  const scheduled = native.schedule.mock.calls.flatMap(([batch]) => batch.notifications);
  expect(scheduled).toHaveLength(50);
  expect(scheduled[49].extra.taskId).toEqual('task-49');
  vi.stubEnv('VITE_TASK_PUSH_PILOT', '1');
  const key = 'spacetime.taskPushOwnership.v1';
  localStorage.setItem(key, JSON.stringify({ transport: 'push', generation: 1, boundary: Date.parse('2026-12-22T09:05:00Z') }));
  try {
    native.schedule.mockClear();
    await syncTaskNotifications(many, 'manual', true);
    expect(native.schedule.mock.calls.flatMap(([batch]) => batch.notifications)).toHaveLength(5);
  } finally {
    localStorage.removeItem(key);
    vi.unstubAllEnvs();
  }
});

it('keeps a saved reminder when the user switches this device off', async () => {
  const requestPermission = vi.fn();
  vi.stubGlobal('Notification', { permission: 'default', requestPermission });
  useTimezoneStore.setState({ notificationLevel: 'off' });
  render(<ReminderPermission/>);
  fireEvent.click(screen.getByText('Turn on selected reminders'));
  expect(await screen.findByText('Allow notifications')).toBeVisible();
  expect(requestPermission).not.toHaveBeenCalled();
  expect(useTimezoneStore.getState().notificationLevel).toBe('manual');
  expect(useTaskStore.getState().tasks[0].reminders).toEqual([15, 0]);
});
