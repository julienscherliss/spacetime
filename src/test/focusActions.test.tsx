import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import * as nativePlatform from '@/utils/nativePlatform';
import { useFocusActivity } from '@/store/focusActivityStore';
import { FocusView } from '@/components/FocusView';
import { canAdjustFocusTask, continueLater, extendFocusTask } from '@/lib/focusActions';
import { useAnalyticsData, defaultFilters } from '@/hooks/useAnalyticsData';
import { shouldShowScheduledTask } from '@/utils/taskVisibility';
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
  localStorage.clear();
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
  it('requires an intentional start and ends Focus without completing the task', () => {
    const ios = vi.spyOn(nativePlatform, 'isIOSNative').mockReturnValue(true);
    try {
      render(<FocusView />);
      expect(screen.queryByText('Start Focus')).toBeNull();
      act(() => useFocusActivity.getState().setEnabled(true));
      expect(useFocusActivity.getState().session).toBeNull();
      fireEvent.click(screen.getByRole('button', {name:'Start Focus'}));
      expect(useFocusActivity.getState().session?.id).toBe(task.id);
      fireEvent.click(screen.getByRole('button', {name:'End Focus'}));
      expect(useFocusActivity.getState().session).toBeNull();
      expect(useTaskStore.getState().tasks[0].completed).toBe(false);
    } finally {
      act(() => useFocusActivity.getState().setEnabled(false));
      ios.mockRestore();
    }
  });
  it('previews, cancels and saves the rounded split once, preserving context', () => {
    render(<FocusView />);
    const later = screen.getByRole('button', { name: 'Continue later' });
    fireEvent.click(later);
    expect(screen.getByText('Completed')).toBeVisible();
    expect(screen.getByText('15m')).toBeVisible();
    expect(screen.getByText('Return to Space')).toBeVisible();
    expect(screen.getByText('30m')).toBeVisible();
    fireEvent.click(screen.getByText('Cancel'));
    expect(useLibraryStore.getState().items).toHaveLength(0);
    expect(useTaskStore.getState().tasks[0]).toBe(task);
    fireEvent.click(later);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(useTaskStore.getState().tasks[0]).toMatchObject({
      id: task.id, time: '10:00', duration: 15, completed: true, archiveReason: 'completed',
    });
    expect(continueLater(task, 30)).toBeTruthy();
    const { items } = useLibraryStore.getState();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ title: task.title, defaultDuration: 30, note: task.description,
      dueDate: task.dueDate, category: task.category, attachments: task.attachments, icon: task.icon,
      subtasks: [{ title: 'Outline', completed: true }, { title: 'Review', completed: false }] });
  });

  it('rejects when the rounded split changes or the session is outside the block', () => {
    expect(continueLater(task, 15)).toBeTruthy();
    vi.setSystemTime(new Date('2026-10-06T17:00:00Z'));
    expect(continueLater(task, 45)).toBeTruthy();
    vi.setSystemTime(new Date('2026-10-06T17:45:00Z'));
    expect(continueLater(task, 0)).toBeTruthy();
    expect(useLibraryStore.getState().items).toHaveLength(0);
    expect(useTaskStore.getState().tasks[0]).toBe(task);
  });

  it.each([
    [1, 0, 60],
    [13, 15, 45],
  ])('rounds %i elapsed minutes to %i and saves %i for later', (minute, elapsed, remaining) => {
    const hour = { ...task, duration: 60 };
    useTaskStore.setState({ tasks: [hour] });
    vi.setSystemTime(new Date(Date.UTC(2026, 9, 6, 17, minute)));
    render(<FocusView />);

    const formatShort = (m: number) => {
      const h = Math.floor(m / 60);
      const rem = m % 60;
      if (h === 0) return `${rem}m`;
      return rem === 0 ? `${h}h` : `${h}h ${rem}m`;
    };
    fireEvent.click(screen.getByRole('button', { name: 'Continue later' }));
    expect(screen.getByText('Completed')).toBeVisible();
    expect(screen.getByText(formatShort(elapsed))).toBeVisible();
    expect(screen.getByText('Return to Space')).toBeVisible();
    expect(screen.getByText(formatShort(remaining))).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    const completed = useTaskStore.getState().tasks[0];
    expect(completed).toMatchObject({ id: hour.id, duration: elapsed, completed: true });
    expect(useLibraryStore.getState().items).toMatchObject([{ defaultDuration: remaining }]);
    expect(shouldShowScheduledTask(completed, { showCompleted: true, routinesEnabled: true })).toBe(elapsed > 0);

    const { result } = renderHook(() => useAnalyticsData({
      ...defaultFilters, timeRange: 'custom', customStart: date, customEnd: date,
    }));
    expect(result.current.totals.completedMinutes).toBe(elapsed);
    expect(result.current.tagBreakdown[0]?.completedMinutes).toBe(elapsed);
  });

  it('completes the original when rounding leaves no work to save', () => {
    const almostDone = { ...task, duration: 60 };
    vi.setSystemTime(new Date('2026-10-06T17:54:00Z'));
    useTaskStore.setState({ tasks: [almostDone] });
    render(<FocusView />);

    fireEvent.click(screen.getByRole('button', { name: 'Continue later' }));
    expect(screen.getByText('Completed')).toBeVisible();
    expect(screen.getByText('1h')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Mark complete' }));

    expect(useTaskStore.getState().tasks[0]).toMatchObject({ duration: 60, completed: true });
    expect(useLibraryStore.getState().items).toHaveLength(0);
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

  it('keeps both time controls on the timer and shows the next task in Today', async () => {
    useTaskStore.setState({ tasks: [task,
      { ...task, id: 'next', time: '11:00', title: 'Review draft' }] });
    render(<FocusView />);
    expect(screen.getByRole('button', { name: 'Edit chapter' })).toBeVisible();
    expect(screen.queryByText('Review draft')).toBeNull();
    expect(screen.queryByText('10–10:45 am')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '+15m' }));
    await waitFor(() => expect(useTaskStore.getState().tasks[0].duration).toBe(60));
    fireEvent.click(screen.getByRole('button', { name: 'Continue later' }));
    expect(screen.getByText('45m')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Today’s schedule' }));
    await waitFor(() => expect(screen.getByText('Review draft')).toBeVisible());
    expect(screen.getByText('11 am')).toBeVisible();
  });

  it('keeps overdue work on the timer and lists it only once in Today', async () => {
    useTaskStore.setState({ tasks: [{ ...task, time: '08:00' },
      { ...task, id: 'next', time: '11:00', title: 'Review draft' }] });
    render(<FocusView />);
    expect(screen.getByText('Edit chapter')).toBeVisible();
    expect(screen.queryByText('Review draft')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Today’s schedule' }));
    await waitFor(() => expect(screen.getByText('Review draft')).toBeVisible());
    expect(screen.getAllByText('Edit chapter')).toHaveLength(1);
  });

  it('unifies Details with editor controls, records early worked duration with Undo, and shows Free time task chooser', async () => {
    // 11:00 AM PDT (18:00 UTC) -> 1h into a 3h block (10:00-13:00), 2h left, 4h gap after completion before 15:00 Write
    vi.setSystemTime(new Date('2026-10-06T18:00:00Z'));
    const cleanTask: Task = {
      id: 'rough',
      title: 'Rough cut',
      date,
      time: '10:00',
      duration: 180,
      completed: false,
      priority: 0,
      originalPriority: 0,
      moveCount: 0,
      createdAt: '2026-10-05T00:00:00Z',
      type: 'one-time',
      description: 'Finish the first cut of the opening scene.',
      category: 'film',
    };
    const laterTask: Task = { ...cleanTask, id: 'write', title: 'Write', time: '15:00', duration: 60 };
    useLibraryStore.setState({
      categories: [
        { value: 'film', label: 'Film' },
        { value: 'writing', label: 'Writing' },
      ],
      items: [
        { id: 'lib-fit', title: 'Short edit', note: '', category: 'film', isUrgent: false, isImportant: false, dueDate: null, subtasks: [], defaultDuration: 45, createdAt: date },
        { id: 'lib-long', title: 'Feature cut', note: '', category: 'film', isUrgent: false, isImportant: false, dueDate: null, subtasks: [], defaultDuration: 360, createdAt: date },
      ],
    });
    useTaskStore.setState({ tasks: [cleanTask, laterTask], editingTaskId: null });
    const view = render(<FocusView />);

    expect(screen.getByRole('button', { name: 'Today’s schedule' })).toHaveTextContent('Today');
    expect(screen.getByRole('button', { name: 'Task details' })).toHaveTextContent('Details');
    expect(screen.getByRole('button', { name: '+15m' })).toBeInTheDocument();

    // Pointer down outside the ring must NOT start completion
    fireEvent.pointerDown(view.container.firstElementChild as Element, { button: 0 });
    expect(screen.queryByText(/completing/i)).toBeNull();

    // Clicking title opens task details directly (minute-level countdown, no seconds)
    fireEvent.click(screen.getByRole('button', { name: 'Rough cut' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Back to focus' })).toBeVisible());
    expect(screen.getByText('2h left')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Film' })).toBeVisible();
    expect(screen.getByRole('button', { name: '10 am – 1 pm' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Add subtask' })).toBeVisible();
    expect(screen.queryByText(/SUBTASKS/i)).toBeNull();
    expect(screen.queryByText(/^NOTES$/i)).toBeNull();

    // Inline tag editor swaps in place without opening a modal
    fireEvent.click(screen.getByRole('button', { name: 'Film' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Writing' })).toBeVisible());
    fireEvent.click(screen.getByRole('button', { name: 'Writing' }));
    expect(useTaskStore.getState().tasks[0].category).toBe('writing');

    // Completing early (1h into 3h task) preserves 3h scheduled duration in preferredDuration and records 1h worked
    await waitFor(() => expect(screen.getByRole('button', { name: 'Complete' })).toBeVisible());
    fireEvent.click(screen.getByRole('button', { name: 'Complete' }));
    expect(useTaskStore.getState().tasks[0]).toMatchObject({
      id: 'rough', completed: true, duration: 60, preferredDuration: 180,
    });

    // Returns to ringless Free time with natural copy, worked-time adjuster + Undo
    await waitFor(() => expect(screen.getByText('4h')).toBeVisible());
    expect(screen.getByText('Free until 3 pm')).toBeVisible();
    expect(screen.getByText('Write')).toBeVisible();
    expect(screen.getByText('is next')).toBeVisible();
    expect(view.container.querySelector('[data-focus-ring]')).toBeNull();

    // Correct worked duration +15m then Undo restores full 3h task
    fireEvent.click(screen.getByRole('button', { name: 'Increase worked time by 15 minutes' }));
    expect(useTaskStore.getState().tasks[0].duration).toBe(75);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Rough cut' })).toBeVisible());
    expect(useTaskStore.getState().tasks[0]).toMatchObject({
      completed: false, duration: 180, preferredDuration: undefined,
    });

    // Re-complete and use Free time lightweight Library chooser
    fireEvent.click(screen.getByRole('button', { name: 'Rough cut' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Complete' })).toBeVisible());
    fireEvent.click(screen.getByRole('button', { name: 'Complete' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Choose from Space' })).toBeVisible());
    fireEvent.click(screen.getByRole('button', { name: 'Choose from Space' }));

    // Shows fitting tasks only (Short edit 45m fits, Feature cut 6h excluded)
    const choice = screen.getByRole('option', { name: /Short edit/ });
    expect(choice).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('11–11:45 am')).toBeVisible();
    fireEvent.keyDown(choice, { key: 'ArrowDown' });
    expect(screen.getByRole('option', { name: /Write/ })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Move to now' })).toBeVisible();
    expect(screen.queryByRole('option', { name: /Feature cut/ })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: /Short edit/ }));
    fireEvent.click(screen.getByRole('button', { name: /Start now/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Short edit' })).toBeVisible());
    expect(useLibraryStore.getState().panelOpen).toBe(false);
  });

  it('requires a sustained keyboard hold and cancels it on loss of focus', () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    vi.setSystemTime(new Date('2026-10-06T17:17:00Z'));
    render(<FocusView />);
    const ring = screen.getByRole('button', { name: 'Hold to complete Edit chapter' });
    fireEvent.keyDown(ring, { key: ' ' });
    act(() => vi.advanceTimersByTime(350));
    fireEvent.blur(ring);
    act(() => vi.advanceTimersByTime(900));
    expect(useTaskStore.getState().tasks[0].completed).toBe(false);
    fireEvent.keyDown(ring, { key: 'Enter' });
    act(() => vi.advanceTimersByTime(900));
    expect(useTaskStore.getState().tasks[0].completed).toBe(true);
    expect(screen.getByRole('button', { name: 'Undo' })).toBeVisible();
    expect(localStorage.getItem('focus-hold-completions')).toBe('1');
  });

  it('keeps scheduled work in place until explicitly selected', () => {
    useTaskStore.setState({ tasks: [{ ...task, time: '13:00' }] });
    render(<FocusView />);
    fireEvent.click(screen.getByRole('button', { name: 'Choose from Space' }));
    expect(screen.getByRole('button', { name: 'Start now' })).toBeDisabled();
    fireEvent.click(screen.getByRole('option', { name: /Edit chapter/ }));
    expect(screen.getByRole('button', { name: 'Move to now' })).toBeEnabled();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useTaskStore.getState().tasks[0].time).toBe('13:00');
  });

  it('keeps literal hashtags and accepts a typed tag from the Details title', async () => {
    useLibraryStore.setState({ categories: [{ value: 'film', label: 'Film' }] });
    useTaskStore.setState({ focusEntryPanel: 'detail' });
    render(<FocusView />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit chapter' }));
    const input = screen.getByRole('textbox', { name: 'Task title' });
    fireEvent.change(input, { target: { value: 'Cut #2' } });
    fireEvent.blur(input);
    expect(useTaskStore.getState().tasks[0].title).toBe('Cut #2');
    fireEvent.click(screen.getByRole('button', { name: 'Cut #2' }));
    const edit = screen.getByRole('textbox', { name: 'Task title' });
    fireEvent.change(edit, { target: { value: 'Scene #Film' } });
    fireEvent.keyDown(edit, { key: 'Enter' });
    await waitFor(() => expect(useTaskStore.getState().tasks[0]).toMatchObject({ title: 'Scene', category: 'film' }));
  });

  it('resolves overdue task consistently in both Main Focus and Details', async () => {
    const overdueOnly: Task = { ...task, id: 'old', title: 'Morning cleanup', time: '08:00', duration: 30 };
    useTaskStore.setState({ tasks: [overdueOnly], editingTaskId: null });
    render(<FocusView />);

    expect(screen.getByRole('button', { name: 'Morning cleanup' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Task details' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Morning cleanup' })).toBeVisible());
  });

  it('scales the ring fluidly across 720–900px without a breakpoint cliff and fades hold hint in on hover', () => {
    const origHeight = window.innerHeight;
    const heights: number[] = [];
    try {
      for (const h of [720, 740, 741, 900]) {
        Object.defineProperty(window, 'innerHeight', { value: h, configurable: true, writable: true });
        const { container, unmount } = render(<FocusView />);
        const ring = container.querySelector<HTMLElement>('[data-focus-ring]');
        heights.push(parseInt(ring!.style.width, 10));
        unmount();
      }
    } finally {
      Object.defineProperty(window, 'innerHeight', { value: origHeight, configurable: true, writable: true });
    }
    expect(heights[0]).toBeGreaterThanOrEqual(220);
    expect(heights[3]).toBeLessThanOrEqual(300);
    expect(Math.abs(heights[2] - heights[1])).toBeLessThanOrEqual(2);

    render(<FocusView />);
    const ring = screen.getByRole('button', { name: 'Hold to complete Edit chapter' });
    const hint = screen.getByText('Hold to complete');
    expect(hint).not.toHaveClass('is-visible');
    fireEvent.mouseEnter(ring);
    expect(hint).toHaveClass('is-visible');
    fireEvent.mouseLeave(ring);
    expect(hint).not.toHaveClass('is-visible');
  });

  it('routes active Today row click to Details and inactive rows to editor without descriptions', async () => {
    const doneTask: Task = { ...task, id: 'done', title: 'Film studies', time: '09:00', duration: 45, completed: true, description: 'Done note' };
    const roughTask: Task = { ...task, title: 'Rough cut', duration: 180, description: 'Active scene note' };
    const laterTask: Task = { ...task, id: 'write', title: 'Write', time: '15:00', duration: 60 };
    useTaskStore.setState({ tasks: [doneTask, roughTask, laterTask], editingTaskId: null, focusEntryPanel: 'completed' });
    render(<FocusView />);

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Today' })).toBeVisible());
    expect(screen.getByText('1 / 3')).toBeVisible();
    expect(screen.getByText('9 am')).toBeVisible();
    expect(screen.getByText('45m')).toBeVisible();
    expect(screen.getByText('2h 43m left')).toBeVisible();
    expect(screen.getByText('1h')).toBeVisible();
    expect(screen.queryByText('Active scene note')).toBeNull();
    expect(screen.queryByText('Done note')).toBeNull();

    // Clicking inactive task opens editor; active task opens Focus Details
    fireEvent.click(screen.getByRole('button', { name: /Write/ }));
    expect(useTaskStore.getState().editingTaskId).toBe('write');

    fireEvent.click(screen.getByRole('button', { name: /Rough cut/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Back to focus' })).toBeVisible());
  });

  it('waits for a second pointer tap before opening a Today row, then opens Details or the editor', async () => {
    const later = { ...task, id: 'later', title: 'Review draft', time: '15:00' };
    useTaskStore.setState({ tasks: [task, later], editingTaskId: null, focusEntryPanel: 'completed' });
    render(<FocusView />);
    fireEvent.click(screen.getByRole('button', { name: /Review draft/ }), { detail: 1 });
    expect(useTaskStore.getState().editingTaskId).toBeNull();
    await waitFor(() => expect(useTaskStore.getState().editingTaskId).toBe('later'));
    act(() => useTaskStore.setState({ editingTaskId: null }));
    fireEvent.click(screen.getByRole('button', { name: /Edit chapter/ }), { detail: 1 });
    expect(screen.getByRole('heading', { name: 'Today' })).toBeVisible();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Complete' })).toBeVisible(), { timeout: 1800 });
  });

  it('double taps a Today task to complete and restore it without opening another view', () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date('2026-10-06T17:17:00Z'));
    const later = { ...task, id: 'later', title: 'Review draft', time: '15:00' };
    useTaskStore.setState({ tasks: [task, later], editingTaskId: null, focusEntryPanel: 'completed' });
    render(<FocusView />);
    const tap = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }), { detail: 1 });
    tap(/Edit chapter/);
    act(() => vi.advanceTimersByTime(170));
    tap(/Edit chapter/);
    expect(useTaskStore.getState().tasks[0]).toMatchObject({ completed: true, duration: 45 });
    expect(screen.getByRole('button', { name: /Edit chapter/ })).toHaveAttribute('data-completed', 'true');
    expect(screen.getByText('1 / 2')).toBeVisible();
    act(() => vi.advanceTimersByTime(500));
    expect(useTaskStore.getState().editingTaskId).toBeNull();
    expect(screen.getByRole('heading', { name: 'Today' })).toBeVisible();
    tap(/Edit chapter/);
    tap(/Edit chapter/);
    expect(useTaskStore.getState().tasks[0]).toMatchObject({ completed: false, duration: 45 });
    expect(screen.getByText('0 / 2')).toBeVisible();
    tap(/Review draft/);
    tap(/Review draft/);
    act(() => vi.advanceTimersByTime(500));
    expect(useTaskStore.getState().tasks[1].completed).toBe(true);
    expect(useTaskStore.getState().editingTaskId).toBeNull();
    expect(screen.getByRole('heading', { name: 'Today' })).toBeVisible();
  });

  it('cancels pending Today taps when leaving the panel', () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date('2026-10-06T17:17:00Z'));
    const later = { ...task, id: 'later', title: 'Review draft', time: '15:00' };
    useTaskStore.setState({ tasks: [task, later], editingTaskId: null, focusEntryPanel: 'completed' });
    render(<FocusView />);
    fireEvent.click(screen.getByRole('button', { name: /Review draft/ }), { detail: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Back to focus' }));
    act(() => vi.advanceTimersByTime(500));
    expect(useTaskStore.getState().editingTaskId).toBeNull();
    expect(useTaskStore.getState().tasks[1].completed).toBe(false);
  });

});
