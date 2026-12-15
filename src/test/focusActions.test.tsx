import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FocusView } from '@/components/FocusView';
import { canAdjustFocusTask, continueLater, extendFocusTask } from '@/lib/focusActions';
import { useCalendarStore, type CalendarEvent } from '@/store/calendarStore';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useTimezoneStore } from '@/store/timezoneStore';

vi.mock('@/utils/auditLog', () => ({ logAudit: vi.fn() }));
vi.mock('@/utils/soundEngine', () => ({ playUISound: vi.fn() }));

const date = '2026-10-06';
const task: Task = {
  id: 'focus', title: 'Edit chapter', date, time: '10:00', duration: 45,
  completed: false, priority: 1, originalPriority: 1, moveCount: 0,
  createdAt: '2026-10-05T00:00:00Z', type: 'one-time', description: 'Review with Jo',
  category: 'book', dueDate: '2026-10-09', icon: 'Pencil',
  subtasks: [{ id: 'a', title: 'Outline', completed: true }, { id: 'b', title: 'Review', completed: false }],
  attachments: [{ name: 'Draft', type: 'text/plain', url: 'https://example.org' }],
};
const event: CalendarEvent = { id: 'event', calendarId: 'work', title: 'Call', date, time: '10:50',
  duration: 30, endDate: null, isAllDay: false, color: null, description: null, location: null };

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-06T17:17:00Z'));
  useTimezoneStore.setState({ timezone: 'America/Los_Angeles' });
  useTaskStore.setState({ tasks: [task], dayEndHour: 21, routinesEnabled: true, focusEntryPanel: null });
  useLibraryStore.setState({ items: [] });
  useCalendarStore.setState({ fetchEvents: vi.fn(), connected: false, loading: false, calendars: [], events: [], deletedEventIds: [] });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('Focus controls', () => {
  it('previews, cancels and saves the exact remaining minutes once, preserving context', () => {
    render(<FocusView />);
    const later = screen.getByRole('button', { name: 'Continue later' });
    fireEvent.click(later);
    expect(screen.getByText(/Mark 17 min complete/)).toHaveTextContent('remaining 28 min');
    fireEvent.click(screen.getByText('Cancel'));
    expect(useLibraryStore.getState().items).toHaveLength(0);
    expect(useTaskStore.getState().tasks[0]).toBe(task);
    fireEvent.click(later);
    fireEvent.click(screen.getByText('Save 28 min'));
    expect(useTaskStore.getState().tasks[0]).toMatchObject({
      id: task.id, time: '10:00', duration: 17, completed: true, archiveReason: 'completed',
    });
    expect(continueLater(task, 28)).toBeTruthy();
    const { items } = useLibraryStore.getState();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ title: task.title, defaultDuration: 28, note: task.description,
      dueDate: task.dueDate, category: task.category, attachments: task.attachments, icon: task.icon,
      subtasks: [{ title: 'Outline', completed: true }, { title: 'Review', completed: false }] });
  });

  it('rejects a stale split and a zero-length portion', () => {
    expect(continueLater(task, 30)).toBeTruthy();
    vi.setSystemTime(new Date('2026-10-06T17:00:00Z'));
    expect(continueLater(task, 45)).toBeTruthy();
    vi.setSystemTime(new Date('2026-10-06T17:45:00Z'));
    expect(continueLater(task, 0)).toBeTruthy();
    expect(useLibraryStore.getState().items).toHaveLength(0);
    expect(useTaskStore.getState().tasks[0]).toBe(task);
  });

  it.each<Partial<Task>>([
    { type: 'group' }, { groupId: 'g' }, { linked: true }, { linkedGroupId: 'l' },
    { seriesId: 's' }, { recurrenceParentId: 'r' }, { recurrence: { type: 'daily' } },
    { type: 'recurring' }, { isRoutine: true }, { priority: 3 }, { sourceCalendarEventId: 'e' },
    { archivedAt: date }, { inWaitingRoom: true }, { completed: true },
  ])('leaves protected records untouched %j', async fields => {
    const protectedTask = { ...task, ...fields };
    useTaskStore.setState({ tasks: [protectedTask] });
    expect(canAdjustFocusTask(protectedTask)).toBe(false);
    expect(continueLater(protectedTask, 28)).toBeTruthy();
    expect(await extendFocusTask(protectedTask)).toBeTruthy();
    expect(useTaskStore.getState().tasks[0]).toBe(protectedTask);
  });

  it('extends to a touching boundary without moving the adjacent task or extending twice', async () => {
    const neighbor = { ...task, id: 'next', time: '11:00' };
    useTaskStore.setState({ tasks: [task, neighbor] });
    expect(await extendFocusTask(task)).toBeNull();
    expect(await extendFocusTask(task)).toBeTruthy();
    expect(useTaskStore.getState().tasks).toEqual([{ ...task, duration: 60 }, neighbor]);
  });

  it('rejects conflicting blocks, timed and overnight events, and the end of the day', async () => {
    useTaskStore.setState({ tasks: [task, { ...task, id: 'next', time: '10:59' }] });
    expect(await extendFocusTask(task)).toMatch(/task/);
    useTaskStore.setState({ tasks: [task] });
    useCalendarStore.setState({ events: [event] });
    expect(await extendFocusTask(task)).toMatch(/calendar/);
    useCalendarStore.setState({ events: [{ ...event, date: '2026-10-05', time: '23:00', endDate: date, duration: 720 }] });
    expect(await extendFocusTask(task)).toMatch(/calendar/);
    useTaskStore.setState({ dayEndHour: 10 });
    expect(await extendFocusTask(task)).toMatch(/end of your day/);
    expect(useTaskStore.getState().tasks[0]).toBe(task);
  });

  it('requires fresh calendar coverage and rechecks tasks after a refresh', async () => {
    useCalendarStore.setState({ connected: true, lastFetchedRange: null,
      calendars: [{ id: 'id', google_calendar_id: 'work', visible: true, color: null, name: 'Work' }] });
    expect(await extendFocusTask(task)).toMatch(/sync/);
    useCalendarStore.setState({ lastFetchedAt: Date.now(), lastFetchedRange: { startDate: date, endDate: date },
      lastFetchSignature: 'America/Los_Angeles::work', fetchEvents: async () => {
        useTaskStore.setState({ tasks: [task, { ...task, id: 'added', time: '10:45' }] });
      } });
    expect(await extendFocusTask(task)).toMatch(/task/);
    expect(useTaskStore.getState().tasks[0]).toBe(task);
  });

  it('previews the next scheduled task instead of counting overdue work twice', () => {
    useTaskStore.setState({ tasks: [{ ...task, time: '08:00' },
      { ...task, id: 'next', time: '11:00', title: 'Review draft' }] });
    render(<FocusView />);
    expect(screen.getByText('Edit chapter')).toBeInTheDocument();
    expect(screen.getByText('Review draft')).toBeInTheDocument();
    expect(screen.getByText('11:00 AM')).toBeInTheDocument();
  });
});
