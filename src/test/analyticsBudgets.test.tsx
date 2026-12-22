import { useState } from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useCalendarStore, type CalendarEvent } from '@/store/calendarStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useBillingStore } from '@/store/billingStore';
import { useGoalsStore } from '@/store/goalsStore';
import { defaultFilters, useAnalyticsData } from '@/hooks/useAnalyticsData';
import { useGoalCelebrationWatcher } from '@/hooks/useGoalsProgress';
import { WeekBudgets } from '@/components/WeekBudgets';
import { TagAllocationChart } from '@/components/analytics/TagAllocationChart';
import { TagDetailPanel } from '@/components/analytics/TagDetailPanel';
import { ArchivePanel } from '@/components/ArchivePanel';
import { progressPercent } from '@/lib/analytics';
import { toast } from 'sonner';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: vi.fn() },
} }));
vi.mock('@/lib/ownedDeviceCache', () => ({
  accountCacheStorage: localStorage,
  currentOwnedCacheOwner: () => null,
  ownedCacheEnabled: false,
}));
vi.mock('@/components/analytics/TagBillingEditor', () => ({ TagBillingEditor: () => null }));
vi.mock('@/components/analytics/TagNotesEditor', () => ({ TagNotesEditor: () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn() } }));

const start = '2026-12-10'; // Thursday, for a shifted seven-day view
const task = (name: string, overrides: Partial<Task> = {}): Task => ({
  id: name, title: name, date: start, time: '13:00', duration: 30, completed: true,
  category: 'projects', type: 'one-time', priority: 0, originalPriority: 0,
  createdAt: start, moveCount: 0, ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  useLibraryStore.setState({ categories: [
    { value: 'projects', label: 'Projects' },
    { value: 'projects/client', label: 'Projects / Client' },
  ] });
  useTaskStore.setState({ tasks: [
    task('Direct'),
    task('Nested', { category: 'projects/client/deep', duration: 45, date: '2026-12-16' }),
    task('Open', { completed: false, category: 'projects/client', duration: 15 }),
    task('Before', { date: '2026-12-09' }),
    task('After', { date: '2026-12-17' }),
    task('Unrelated', { category: 'projects-other' }),
    task('Deleted', { archiveReason: 'deleted' }),
    task('Unscheduled', { inWaitingRoom: true }),
  ] });
  useCalendarStore.setState({ events: [], eventCategories: {}, completedEventIds: [], deletedEventIds: [] });
  useGoalsStore.setState({ goals: [], lastCelebrated: {} });
});
afterEach(() => { cleanup(); localStorage.clear(); });

const filters = { ...defaultFilters, timeRange: 'custom' as const, customStart: start, customEnd: '2026-12-16',
  tags: ['projects'], completedOnly: true };

function Breakdown() {
  const data = useAnalyticsData(filters);
  const [tag, setTag] = useState('');
  return tag
    ? <TagDetailPanel tasks={data.tasks} tag={tag} rangeLabel="Dec 10 – Dec 16" onClose={() => setTag('')} />
    : <TagAllocationChart data={data.tagBreakdown} dataType="scheduled-time" onTagClick={setTag} />;
}

it('keeps parent, nested and direct-only rows aligned with dates, filter and detail tasks', () => {
  render(<Breakdown />);
  expect(screen.getByText('1h 15m')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Projects'));
  expect(screen.getByText('Dec 10 – Dec 16')).toBeInTheDocument();
  expect(screen.getAllByText('1h 15m')).toHaveLength(2);
  expect(screen.getByText('Direct')).toBeInTheDocument();
  expect(screen.getByText('Nested')).toBeInTheDocument();
  for (const name of ['Before', 'After', 'Unrelated', 'Open', 'Deleted', 'Unscheduled']) {
    expect(screen.queryByText(name)).toBeNull();
  }
  fireEvent.click(screen.getByLabelText('Close tag details'));
  fireEvent.click(screen.getByLabelText('Subtags of Projects'));
  fireEvent.click(screen.getByText('No subtag'));
  expect(screen.getByText('Direct')).toBeInTheDocument();
  expect(screen.queryByText('Nested')).toBeNull();
  fireEvent.click(screen.getByLabelText('Close tag details'));
  fireEvent.click(screen.getByLabelText('Subtags of Projects'));
  fireEvent.click(screen.getByText('Client'));
  expect(screen.getByText('Nested')).toBeInTheDocument();
  expect(screen.queryByText('Direct')).toBeNull();
});

it('counts completed tagged calendar work once after conversion and keeps synthetic rows read-only', () => {
  const event: CalendarEvent = { id: 'meeting', calendarId: 'agenda', date: start, title: 'Meeting',
    time: '10:00', duration: 15, endDate: null, isAllDay: false, location: null, description: null, color: null };
  useCalendarStore.setState({ events: [event], eventCategories: { meeting: 'projects/client' }, completedEventIds: ['meeting'] });
  render(<Breakdown />);
  fireEvent.click(screen.getByText('Projects'));
  expect(screen.getAllByText('1h 30m')).toHaveLength(2);
  expect(screen.getByRole('button', { name: /Meeting/ })).toBeDisabled();
  act(() => useTaskStore.setState(s => ({ tasks: [...s.tasks, task('Converted', {
    sourceCalendarEventId: event.id, sourceCalendarId: event.calendarId, duration: 15,
  })] })));
  expect(screen.getAllByText('1h 30m')).toHaveLength(2);
  expect(screen.queryByText('Meeting')).toBeNull();
  expect(screen.getByText('Converted')).toBeInTheDocument();
});

it('saves, edits and removes a recurring weekly limit across shifted weeks', () => {
  const view = render(<WeekBudgets weekStart={start} />);
  fireEvent.click(screen.getByText('Set weekly budget'));
  fireEvent.change(screen.getByLabelText('Hours'), { target: { value: '0' } });
  expect(screen.getByText('Save')).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Hours'), { target: { value: '1' } });
  fireEvent.click(screen.getByText('Save'));
  expect(screen.getByText('30m over')).toBeInTheDocument();
  expect(JSON.parse(localStorage.getItem('spaacetime.goals.v1')!).state.goals[0]).toMatchObject({
    mode: 'limit', period: 'weekly', metric: 'scheduled-minutes', tag: 'projects', target: 60,
  });
  view.rerender(<WeekBudgets weekStart="2026-12-17" />);
  expect(screen.getByText('30m left')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Projects'));
  fireEvent.change(screen.getByLabelText('Hours'), { target: { value: '0' } });
  fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '30' } });
  fireEvent.click(screen.getByText('Save'));
  expect(screen.getByText('At limit')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Projects'));
  fireEvent.click(screen.getByText('Remove'));
  expect(useGoalsStore.getState().goals).toHaveLength(0);
});

it('treats legacy goals as targets and never celebrates a limit', () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2026-12-10T12:00:00'));
    const weekly = { tag: 'projects', period: 'weekly', metric: 'scheduled-minutes', target: 30 } as const;
    const limit = useGoalsStore.getState().addGoal({ ...weekly, mode: 'limit' });
    const target = useGoalsStore.getState().addGoal(weekly);
    useGoalsStore.getState().addGoal({ ...weekly, period: 'monthly', target: 1000 });
    renderHook(useGoalCelebrationWatcher);
    render(<WeekBudgets weekStart={start} />);
    expect(screen.getByText('Reached')).toBeInTheDocument();
    expect(screen.getByText('1h over')).toBeInTheDocument();
    expect(screen.getAllByText('Projects')).toHaveLength(2);
    expect(toast.success).toHaveBeenCalledOnce();
    expect(useGoalsStore.getState().lastCelebrated[limit]).toBeUndefined();
    expect(useGoalsStore.getState().lastCelebrated[target]).toBeTruthy();
  } finally { vi.useRealTimers(); }
});

it('reserves 100% for fully completed work', () => {
  expect(progressPercent(0, 0)).toBe(0);
  expect(progressPercent(199, 200)).toBe(99);
  expect(progressPercent(200, 200)).toBe(100);
  expect(progressPercent(201, 200)).toBe(100);
});

it('uses the same Archive totals for scheduled and Library work while excluding deletions', () => {
  const completedAt = `${start}T15:00:00`;
  useTaskStore.setState({ tasks: [
    task('Film edit', { duration: 120, archivedAt: completedAt, archiveReason: 'completed' }),
    task('Film backup', { duration: 45, archivedAt: completedAt, archiveReason: 'deleted' }),
  ] });
  const previousItems = useLibraryStore.getState().items;
  const billingLoaded = useBillingStore.getState().loaded;
  useLibraryStore.setState({ items: [{
    id: 'film-lens', title: 'Film lens return', category: 'projects', defaultDuration: 30,
    note: '', createdAt: completedAt, completedAt, completed: true, dueDate: null,
    isUrgent: false, isImportant: false, subtasks: [],
  }] });
  useBillingStore.setState({ loaded: true });

  try {
    render(<ArchivePanel open onClose={() => {}} />);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search the archive' }), { target: { value: 'film' } });
    expect(screen.getByText('2 tasks · 2h 30m estimated')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /2h 30m$/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'All' }));
    expect(screen.getByText('Film backup')).toBeInTheDocument();
    expect(screen.getByText('3 tasks · 2h 30m estimated')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /2h 30m$/ })).toBeInTheDocument();
  } finally {
    cleanup();
    useLibraryStore.setState({ items: previousItems });
    useBillingStore.setState({ loaded: billingLoaded });
  }
});

it('creates a limit in tag detail and allows a separate weekly target from Week', () => {
  const view = render(<Breakdown />);
  fireEvent.click(screen.getByText('Projects'));
  fireEvent.click(screen.getByText('Set goal or weekly limit'));
  fireEvent.change(screen.getByLabelText('Goal type'), { target: { value: 'limit' } });
  fireEvent.click(screen.getByText('Save'));
  view.rerender(<WeekBudgets weekStart={start} />);
  expect(screen.getByText('30m over')).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('Add weekly budget'));
  expect(screen.getByText('Save')).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Goal type'), { target: { value: 'scheduled-minutes' } });
  fireEvent.change(screen.getByLabelText('Hours'), { target: { value: '2' } });
  fireEvent.click(screen.getByText('Save'));
  expect(screen.getByText('75%')).toBeInTheDocument();
  expect(screen.getByText('30m over')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Weekly budgets'));
  expect(screen.queryByText('30m over')).toBeNull();
});

it('counts a filled group once and preserves the child tag', () => {
  useTaskStore.setState({ tasks: [
    task('Container', { type: 'group', category: '' }),
    task('Child', { groupId: 'Container', category: 'projects/client' }),
  ] });
  const { result } = renderHook(() => useAnalyticsData({ ...filters, tags: [] }));
  expect(result.current.totals.scheduledMinutes).toBe(30);
  expect(result.current.tagBreakdown.map(t => t.tag)).toEqual(['projects/client']);
});
