import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useTimezoneStore } from '@/store/timezoneStore';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/utils/auditLog', () => ({ logAudit: vi.fn() }));
vi.mock('@/utils/soundEngine', () => ({ playUISound: vi.fn() }));

const tasks = useTaskStore.getState();
const settings = useTimezoneStore.getState();
const sample: Task = {
  id: 'one', title: 'Review', date: '2026-10-10', time: '18:00', duration: 30,
  type: 'one-time', priority: 0, originalPriority: 0, moveCount: 0, completed: false,
  createdAt: '2026-10-01T00:00:00Z',
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-11T02:30:00Z')); // Oct 10, 19:30 in Los Angeles
  useTimezoneStore.setState({ timezone: 'America/Los_Angeles', mobilityMode: 'normal' });
  useTaskStore.setState({ tasks: [sample] });
});
afterEach(() => {
  useTaskStore.setState(tasks);
  useTimezoneStore.setState(settings);
  vi.useRealTimers();
});

it('uses the selected day for Focus, groups, daily stats and Elite due dates', () => {
  useTimezoneStore.setState({ mobilityMode: 'elite' });
  useTaskStore.setState({ focusTaskId: 'tomorrow', tasks: [
    { ...sample, dueDate: '2026-10-11' },
    { ...sample, id: 'archived', time: '18:15', archivedAt: sample.createdAt, archiveReason: 'deleted' },
    { ...sample, id: 'next', time: '18:30' },
    { ...sample, id: 'tomorrow', date: '2026-10-11' },
  ] });
  expect(tasks.getCurrentFocusTask()?.id).toBe('one');
  expect(tasks.getNextTask('one')?.id).toBe('next');
  tasks.setFocusTask('one');
  tasks.skipFocusTask();
  expect(useTaskStore.getState().focusTaskId).toBe('next');
  expect(tasks.getDailyStats().total).toBe(2);
  expect(tasks.getTasksForDate(sample.date)[0].priority).toBe(1);
  useTaskStore.setState({ tasks: [{ ...sample, type: 'group' }, { ...sample, id: 'child', time: '19:15', groupId: 'one' }] });
  expect(tasks.getActiveChildInGroup('one')?.id).toBe('child');
});

it('sweeps untimed tasks at selected midnight and timed tasks only after their grace period', () => {
  useTaskStore.setState({ tasks: [
    { ...sample, time: undefined },
    { ...sample, id: 'timed', time: '07:00' },
  ] });
  tasks.moveOverdueToWaitingRoom();
  expect(useTaskStore.getState().tasks.map(t => !!t.inWaitingRoom)).toEqual([false, false]);
  vi.advanceTimersByTime(1);
  tasks.moveOverdueToWaitingRoom();
  expect(useTaskStore.getState().tasks.map(t => !!t.inWaitingRoom)).toEqual([false, true]);
  vi.setSystemTime(new Date('2026-10-11T07:00:00Z'));
  tasks.moveOverdueToWaitingRoom();
  expect(useTaskStore.getState().tasks.map(t => t.waitingRoomCount)).toEqual([1, 1]);
});

it.each([
  ['2026-03-08', '2026-03-08T22:00:00Z'], // 01:30 PST + 30m + 12h
  ['2026-11-01', '2026-11-01T21:00:00Z'], // first 01:30 PDT + 30m + 12h
])('counts elapsed grace hours across the clock change on %s', (date, boundary) => {
  vi.setSystemTime(new Date(boundary));
  useTaskStore.setState({ tasks: [{ ...sample, date, time: '01:30' }] });
  tasks.moveOverdueToWaitingRoom();
  expect(useTaskStore.getState().tasks[0].inWaitingRoom).toBeFalsy();
  vi.advanceTimersByTime(1);
  tasks.moveOverdueToWaitingRoom();
  expect(useTaskStore.getState().tasks[0].inWaitingRoom).toBe(true);
});

it.each(['moveTask', 'forceMoveTask'] as const)('%s only escalates and counts deferrals', move => {
  expect(tasks[move](sample.id, '2026-10-09').blocked).toBe(false);
  expect(useTaskStore.getState().tasks[0]).toMatchObject({ priority: 0, moveCount: 0 });
  tasks[move](sample.id, sample.date);
  expect(useTaskStore.getState().tasks[0]).toMatchObject({ priority: 1, moveCount: 1 });
});

it('saves elapsed Focus time with completion and leaves full completions unchanged', () => {
  useTaskStore.setState({ tasks: [sample, { ...sample, id: 'two' }] });
  const record = vi.fn();
  const unsub = useTaskStore.subscribe(record);
  tasks.completeTask(sample.id, 12);
  unsub();
  expect(record).toHaveBeenCalledTimes(1);
  tasks.completeTask('two');
  expect(useTaskStore.getState().tasks).toMatchObject([
    { duration: 12, completed: true }, { duration: 30, completed: true },
  ]);
});
