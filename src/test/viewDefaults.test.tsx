import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CalendarView } from '@/components/CalendarView';
import { useTaskStore } from '@/store/taskStore';
import { useTimezoneStore } from '@/store/timezoneStore';
import { useCarryStore } from '@/store/carryStore';
import { useDragHandoffStore } from '@/store/dragHandoffStore';

const original = useTaskStore.getState();
const originalTimezone = useTimezoneStore.getState().timezone;
const originalShowCompleted = useTimezoneStore.getState().showCompletedTasks;
beforeEach(() => {
  vi.useFakeTimers();
  // UTC has advanced to October 11, but it is still October 10 in Los Angeles.
  vi.setSystemTime(new Date('2026-10-11T02:30:00Z'));
  useTimezoneStore.setState({ timezone: 'America/Los_Angeles' });
  useTaskStore.setState({ tasks: [], viewMode: 'day', weekSubMode: 'list', generateRecurringInstances: vi.fn() });
});
afterEach(() => {
  cleanup();
  useTaskStore.setState(original);
  useTimezoneStore.setState({ timezone: originalTimezone, showCompletedTasks: originalShowCompleted });
  useCarryStore.getState().cancel();
  useDragHandoffStore.getState().setHandoff(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('view entry defaults', () => {
  it('opens Week in the grid, allows List, and returns to grid on the next entry', () => {
    useTaskStore.getState().setViewMode('week');
    expect(useTaskStore.getState().weekSubMode).toBe('timeline');
    useTaskStore.getState().setWeekSubMode('list');
    expect(useTaskStore.getState().weekSubMode).toBe('list');
    useTaskStore.getState().setViewMode('day');
    useTaskStore.getState().setViewMode('week');
    expect(useTaskStore.getState().weekSubMode).toBe('timeline');
  });

  it('previews days on hover in Month, locks on click until leaving or clicking elsewhere, and defaults to today on reopen', () => {
    const first = render(<CalendarView />);
    const today = { name: 'Saturday, October 10' };
    const oct9 = { name: 'Friday, October 9' };
    expect(screen.getByRole('button', today)).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('heading', { name: /^Saturday\s*October 10$/ })).toBeInTheDocument();

    // Hover previews without locking
    fireEvent.mouseEnter(screen.getByRole('button', oct9));
    expect(screen.getByRole('heading', { name: /^Friday\s*October 9$/ })).toBeInTheDocument();
    expect(screen.getByRole('button', oct9)).toHaveAttribute('aria-pressed', 'false');

    // Click locks onto Friday, October 9 and ignores hovering other days
    fireEvent.click(screen.getByRole('button', oct9));
    expect(screen.getByRole('button', oct9)).toHaveAttribute('aria-pressed', 'true');
    fireEvent.mouseEnter(screen.getByRole('button', today));
    expect(screen.getByRole('heading', { name: /^Friday\s*October 9$/ })).toBeInTheDocument();

    // Clicking outside unlocks
    fireEvent.click(screen.getByText('October 2026'));
    expect(screen.getByRole('button', oct9)).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('heading', { name: /^Saturday\s*October 10$/ })).toBeInTheDocument();

    // Leaving and reopening starts unlocked on today
    fireEvent.click(screen.getByRole('button', oct9));
    expect(screen.getByRole('button', oct9)).toHaveAttribute('aria-pressed', 'true');
    first.unmount();
    render(<CalendarView />);
    expect(screen.getByRole('button', oct9)).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('heading', { name: /^Saturday\s*October 10$/ })).toBeInTheDocument();
  });

  it('navigates between months on horizontal trackpad swipe and touch swipe without locking the touched day', () => {
    const { container } = render(<CalendarView />);
    const monthRoot = container.querySelector('.paper-month') as HTMLElement;
    expect(screen.getByText('October 2026')).toBeInTheDocument();

    // Trackpad swipe left (deltaX > 0 accumulated past threshold) -> November 2026
    fireEvent.wheel(monthRoot, { deltaX: 90, deltaY: 0 });
    fireEvent.wheel(monthRoot, { deltaX: 90, deltaY: 0 });
    expect(screen.getByText('November 2026')).toBeInTheDocument();

    // Advance past cooldown, then trackpad swipe right (deltaX < 0) -> October 2026
    vi.advanceTimersByTime(550);
    fireEvent.wheel(monthRoot, { deltaX: -90, deltaY: 0 });
    fireEvent.wheel(monthRoot, { deltaX: -90, deltaY: 0 });
    expect(screen.getByText('October 2026')).toBeInTheDocument();

    // Touch swipe right starting on a day button -> September 2026, without locking Oct 9
    const oct9Btn = screen.getByRole('button', { name: 'Friday, October 9' });
    fireEvent.touchStart(oct9Btn, { touches: [{ clientX: 80, clientY: 160 }] });
    fireEvent.touchMove(oct9Btn, { touches: [{ clientX: 180, clientY: 164 }] });
    fireEvent.touchEnd(oct9Btn, { changedTouches: [{ clientX: 180, clientY: 164 }] });
    fireEvent.click(oct9Btn);
    expect(screen.getByText('September 2026')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /^Saturday\s*October 10$/ })).toBeInTheDocument();
  });

  it('excludes deleted, archived, and limbo tasks from Month counts and agenda', () => {
    const base = { duration: 30, priority: 0 as const, type: 'one-time' as const, createdAt: '2026-10-01T12:00:00Z', completed: false, moveCount: 0, originalPriority: 0 as const };
    useTimezoneStore.setState({ showCompletedTasks: false });
    useTaskStore.setState({
      tasks: [
        { ...base, id: 'active-1', title: 'Keep task', date: '2026-10-10', time: '09:00' },
        { ...base, id: 'deleted-1', title: 'Deleted task', date: '2026-10-10', time: '10:00', archivedAt: '2026-10-10T10:05:00Z', archiveReason: 'deleted' },
        { ...base, id: 'archived-1', title: 'Archived task', date: '2026-10-10', time: '11:00', archivedAt: '2026-10-10T11:05:00Z', archiveReason: 'archived' },
        { ...base, id: 'limbo-1', title: 'Limbo task', date: '2026-10-10', inWaitingRoom: true },
        { ...base, id: 'done-arch-1', title: 'Completed archive', date: '2026-10-10', completed: true, archivedAt: '2026-10-10T12:00:00Z', archiveReason: 'completed' },
      ],
    });
    render(<CalendarView />);
    expect(screen.getByRole('button', { name: 'Saturday, October 10, 1 task' })).toBeInTheDocument();
    expect(screen.getByText('Keep task')).toBeInTheDocument();
    expect(screen.queryByText('Deleted task')).toBeNull();
    expect(screen.queryByText('Archived task')).toBeNull();
    expect(screen.queryByText('Limbo task')).toBeNull();
    expect(screen.queryByText('Completed archive')).toBeNull();
  });
});


describe('Month agenda gestures', () => {
  function setupAgenda() {
    // jsdom has no native PointerEvent; preserve the real pointer properties.
    vi.stubGlobal('PointerEvent', class extends MouseEvent {
      pointerId: number;
      pointerType: string;
      isPrimary: boolean;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 1;
        this.pointerType = init.pointerType ?? 'touch';
        this.isPrimary = init.isPrimary ?? true;
      }
    });
    useTaskStore.setState({ viewMode: 'calendar', editingTaskId: null, tasks: [{
      id: 'agenda', title: 'Agenda task', date: '2026-10-10', time: '09:00',
      duration: 30, priority: 0, originalPriority: 0, type: 'one-time',
      createdAt: '2026-10-01T12:00:00Z', completed: false, moveCount: 0,
    }] });
    useCarryStore.getState().cancel();
    useDragHandoffStore.getState().setHandoff(null);
    render(<CalendarView />);
    return screen.getByText('Agenda task').closest('.paper-list-row')!;
  }
  const touch = { pointerType: 'touch', pointerId: 1, clientX: 100, clientY: 200 };

  it.each([50, 400])('scrolls from a task row after %sms without moving, carrying or editing it', delay => {
    const row = setupAgenda();
    expect(row).toHaveClass('touch-pan-y');
    fireEvent.pointerDown(row, touch);
    act(() => vi.advanceTimersByTime(delay));
    fireEvent.pointerMove(window, { ...touch, clientY: 255 });
    fireEvent.pointerUp(window, { ...touch, clientY: 255 });
    fireEvent.click(row);
    act(() => vi.advanceTimersByTime(800));
    expect(useCarryStore.getState().carried).toBeNull();
    expect(useDragHandoffStore.getState().handoff).toBeNull();
    expect(useTaskStore.getState()).toMatchObject({ viewMode: 'calendar', editingTaskId: null });
    expect(useTaskStore.getState().tasks[0]).toMatchObject({ date: '2026-10-10', time: '09:00' });
  });

  it('cancels a pending hold when native pan takes over', () => {
    const row = setupAgenda();
    fireEvent.pointerDown(row, touch);
    fireEvent.pointerCancel(window, touch);
    act(() => vi.advanceTimersByTime(800));
    expect(useCarryStore.getState().carried).toBeNull();
    expect(useDragHandoffStore.getState().handoff).toBeNull();
  });

  it('keeps deliberate long-press pickup without also opening the editor', () => {
    const row = setupAgenda();
    fireEvent.pointerDown(row, touch);
    act(() => vi.advanceTimersByTime(999));
    expect(useCarryStore.getState().carried).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(useCarryStore.getState().carried?.taskId).toBe('agenda');
    fireEvent.pointerUp(window, touch);
    fireEvent.click(row);
    act(() => vi.advanceTimersByTime(500));
    expect(useTaskStore.getState().editingTaskId).toBeNull();
  });

  it('still edits on a simple tap', () => {
    const row = setupAgenda();
    fireEvent.pointerDown(row, touch);
    fireEvent.pointerUp(window, touch);
    fireEvent.click(row);
    act(() => vi.advanceTimersByTime(400));
    expect(useTaskStore.getState().editingTaskId).toBe('agenda');
  });

  it('arms a temporary move after a deliberate short hold', () => {
    const row = setupAgenda();
    fireEvent.pointerDown(row, touch);
    act(() => vi.advanceTimersByTime(460));
    expect(row).toHaveAttribute('data-task-press-ready', 'true');
    fireEvent.pointerMove(window, { ...touch, clientY: 255 });
    expect(useCarryStore.getState().carried).toBeNull();
    expect(useDragHandoffStore.getState().handoff?.taskId).toBe('agenda');
    expect(useTaskStore.getState().viewMode).toBe('day');
    fireEvent.pointerUp(window, touch);
  });

  it('retains mouse drag handoff on desktop', () => {
    const row = setupAgenda();
    fireEvent.pointerDown(row, { ...touch, pointerType: 'mouse' });
    fireEvent.pointerMove(window, { ...touch, pointerType: 'mouse', clientY: 255 });
    expect(useTaskStore.getState().viewMode).toBe('day');
    expect(useDragHandoffStore.getState().handoff?.taskId).toBe('agenda');
  });
});
