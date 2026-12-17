import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CalendarView } from '@/components/CalendarView';
import { useTaskStore } from '@/store/taskStore';
import { useTimezoneStore } from '@/store/timezoneStore';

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
  vi.useRealTimers();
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
