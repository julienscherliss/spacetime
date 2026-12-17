import React from 'react';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), invoke: vi.fn(), getSession: vi.fn(async () => ({ data: { session: null as { user: { id: string }; access_token?: string } | null } })) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getSession: mocks.getSession, onAuthStateChange: vi.fn() },
  functions: { invoke: mocks.invoke },
  rpc: mocks.rpc,
} }));
import { convertCalendarEventToTask, calendarEventKey, convertedCalendarEventKeys } from '@/lib/calendarConversion';
import { useLibraryStore } from '@/store/libraryStore';
import { useBillingStore } from '@/store/billingStore';
import { useClientStore } from '@/store/clientStore';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useCalendarStore, type CalendarEvent } from '@/store/calendarStore';
import { CalendarEventBlocks, TimelineColumn } from '@/components/TimelineColumn';
import { CalendarEventEditPanel } from '@/components/CalendarEventEditPanel';
import { calendarEventCategory } from '@/lib/calendarEventTags';
import { AllDayEventStrip } from '@/components/AllDayEventStrip';
import { rowToTask } from '@/lib/taskRow';
import { taskToRow, taskSnapshotFields, TASK_KEY_TO_COLUMN } from '@/hooks/useDataSync';
const event: CalendarEvent = { id: 'event-one', calendarId: 'calendar-one', title: 'Calendar appointment',
  date: '2026-10-10', time: '13:00', duration: 60, endDate: null, isAllDay: false, description: 'Notes', color: null, location: null };
const row = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', user_id: 'owner', title: event.title,
  date: event.date, time: event.time, duration: event.duration, category: 'work', description: 'Notes',
  source_calendar_id: event.calendarId, source_calendar_event_id: event.id, priority: 0, type: 'one-time', created_at: '2026-10-10T00:00:00Z' };
const initialTasks = useTaskStore.getState();
const initialCalendar = useCalendarStore.getState();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  mocks.invoke.mockResolvedValue({ data: { connected: false } });
  mocks.getSession.mockResolvedValue({ data: { session: { user: { id: 'owner' } } } });
  mocks.rpc.mockResolvedValue({ data: [row], error: null });
  useTaskStore.setState({ tasks: [] });
  useCalendarStore.setState({ events: [event], deletedEventIds: [], completedEventIds: [], eventCategories: {},
    calendars: [{ id: 'cal-row', google_calendar_id: event.calendarId, name: 'Calendar', visible: true, color: '#4285f4' }] });
});
afterEach(() => { cleanup(); useTaskStore.setState(initialTasks); useCalendarStore.setState(initialCalendar); vi.unstubAllGlobals(); });

it('saves the task with its source identity and original schedule before hiding the event', async () => {
  const task = await convertCalendarEventToTask(event, 'work');
  expect(mocks.rpc).toHaveBeenCalledWith('convert_calendar_event_to_task', expect.objectContaining({
    calendar_id: event.calendarId, event_id: event.id, event_time: '13:00', event_category: 'work' }));
  expect(task).toMatchObject({ sourceCalendarId: event.calendarId, sourceCalendarEventId: event.id, time: '13:00' });
  expect(convertedCalendarEventKeys(useTaskStore.getState().tasks).has(calendarEventKey(event))).toBe(true);
  expect(useCalendarStore.getState().deletedEventIds).toEqual([]);
});

it('a save failure leaves the event available and does not create a local-only task', async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: { message: 'offline' } });
  await expect(convertCalendarEventToTask(event, '')).rejects.toThrow('Could not save');
  expect(useTaskStore.getState().tasks).toHaveLength(0);
  expect(convertedCalendarEventKeys(useTaskStore.getState().tasks).size).toBe(0);
});

it('retries use the saved task once and preserve local edits that arrive with realtime', async () => {
  await convertCalendarEventToTask(event, 'work');
  useTaskStore.setState({ tasks: [{ ...useTaskStore.getState().tasks[0], title: 'Edited after sync' }] });
  await convertCalendarEventToTask(event, 'work');
  expect(useTaskStore.getState().tasks).toHaveLength(1);
  expect(useTaskStore.getState().tasks[0].title).toBe('Edited after sync');
});

it('does not put an old account response into the next account cache', async () => {
  mocks.getSession.mockResolvedValueOnce({ data: { session: { user: { id: 'owner' } } } })
    .mockResolvedValueOnce({ data: { session: { user: { id: 'other' } } } });
  await expect(convertCalendarEventToTask(event, '')).rejects.toThrow('account changed');
  expect(useTaskStore.getState().tasks).toHaveLength(0);
});

it('source links survive row loading, edit projections, completion, moves and archiving', () => {
  const task = { ...rowToTask(row), completed: true, archivedAt: '2026-10-10T10:00:00Z', date: '2026-10-12', time: '15:00' };
  expect(convertedCalendarEventKeys([task]).has(calendarEventKey(event))).toBe(true);
  expect(convertedCalendarEventKeys([task]).has(calendarEventKey({ ...event, calendarId: 'another-calendar' }))).toBe(false);
  expect(taskToRow(task, 'owner')).toMatchObject({ source_calendar_id: event.calendarId, source_calendar_event_id: event.id });
  expect(taskSnapshotFields(task).sourceCalendarEventId).toBe(event.id);
  expect(TASK_KEY_TO_COLUMN.sourceCalendarEventId).toBe('source_calendar_event_id');
});

it('loading the synced converted row removes the original event on another client', () => {
  const view = render(<CalendarEventBlocks date={event.date} hourHeight={60} showTimeLabels />);
  expect(screen.getByText(event.title)).toBeInTheDocument();
  act(() => useTaskStore.setState({ tasks: [rowToTask(row)] }));
  view.rerender(<CalendarEventBlocks date={event.date} hourHeight={60} showTimeLabels />);
  expect(screen.queryByText(event.title)).not.toBeInTheDocument();
});

it('keeps precise off-grid times identifiable, with the full event label accessible', () => {
  const offGrid = { ...event, id: 'off-grid', title: 'Flight to Seattle', time: '08:14', duration: 120 };
  const shortEvent = { ...event, id: 'short', title: 'Quick check', time: '10:07', duration: 15 };
  useCalendarStore.setState({ events: [event, offGrid, shortEvent], eventCategories: { [event.id]: 'work' } });
  render(<CalendarEventBlocks date={event.date} hourHeight={60} showTimeLabels />);
  const regular = screen.getByRole('button', { name: 'Calendar appointment · 1:00 PM · work' });
  const flight = screen.getByRole('button', { name: 'Flight to Seattle · 8:14 AM' });
  const short = screen.getByRole('button', { name: 'Quick check · 10:07 AM' });
  expect(regular).toHaveAttribute('data-off-grid', 'false');
  expect(flight).toHaveAttribute('data-off-grid', 'true');
  expect(short).toHaveAttribute('data-compact', 'true');
  expect(flight.querySelector('.paper-event-time')).toHaveTextContent('8:14 AM');
  expect(regular.querySelector('svg')).toBeNull();
  expect(regular).toHaveAttribute('title', 'Calendar appointment · 1:00 PM · work');
  fireEvent.keyDown(flight, { key: 'Enter' });
  expect(useCalendarStore.getState().editingEventId).toBe(offGrid.id);
});

it('all-day rendering also respects a synced source link', () => {
  useCalendarStore.setState({ events: [{ ...event, isAllDay: true, time: null }] });
  const view = render(<AllDayEventStrip dates={[event.date]} />);
  expect(screen.getByText(event.title)).toBeInTheDocument();
  act(() => useTaskStore.setState({ tasks: [rowToTask(row)] }));
  view.rerender(<AllDayEventStrip dates={[event.date]} />);
  expect(screen.queryByText(event.title)).not.toBeInTheDocument();
});

const allDay = (title: string, date = event.date, endDate: string | null = null): CalendarEvent => ({
  ...event, id: title, title, isAllDay: true, time: null, date, endDate,
});

it('limits Day to three visible events, opens hidden events and collapses on a date change', () => {
  const next = '2026-10-11';
  const events = ['A', 'B', 'C', 'D', 'E'].map(title => allDay(title, event.date, next));
  useCalendarStore.setState({ events: [event, ...events, allDay('Deleted'), { ...allDay('Hidden'), calendarId: 'other' }],
    deletedEventIds: ['Deleted'], completedEventIds: ['B'] });
  const view = render(<AllDayEventStrip dates={[event.date]} />);
  const more = screen.getByRole('button', { name: '+2 more' });
  expect(screen.getAllByRole('button')).toHaveLength(4);
  expect(screen.getByRole('button', { name: 'B' })).toHaveAttribute('data-completed', 'true');
  expect(screen.queryByText('E')).toBeNull();
  fireEvent.click(more);
  expect(more).toHaveAttribute('aria-expanded', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'E' }));
  expect(useCalendarStore.getState().editingEventId).toBe('E');
  fireEvent.click(screen.getByText('Show less'));
  expect(screen.queryByText('E')).toBeNull();
  fireEvent.click(more);
  view.rerender(<AllDayEventStrip dates={[next]} />);
  expect(screen.getByText('+2 more')).toHaveAttribute('aria-expanded', 'false');
});

it('clips continuous Week spans, reuses rows on free days and counts each hidden event once', () => {
  const dates = [event.date, '2026-10-11', '2026-10-12'];
  useCalendarStore.setState({ events: [
    allDay('Trip', '2026-10-09', dates[1]), allDay('Wrap', dates[2]), allDay('Prep'),
    allDay('Shoot'), allDay('Extra'), allDay('Delivery', dates[1], '2026-10-14'),
  ] });
  render(<AllDayEventStrip dates={dates} compact />);
  const button = (name: string) => screen.getByRole('button', { name });
  expect(button('Trip')).toHaveStyle({ gridColumn: '1 / 3', gridRow: '1' });
  expect(button('Wrap')).toHaveStyle({ gridColumn: '3 / 4', gridRow: '1' });
  expect(button('Delivery')).toHaveStyle({ gridColumn: '2 / 4', gridRow: '2' });
  fireEvent.click(button('+1 more'));
  expect(button('Extra')).toHaveStyle({ gridRow: '4' });
  expect(screen.getAllByText('Trip')).toHaveLength(1);
});

it('generated recurring occurrences do not claim the original calendar source again', () => {
  const task: Task = { ...rowToTask(row), type: 'recurring', recurrence: { type: 'daily' }, time: '13:00' };
  useTaskStore.setState({ tasks: [task] });
  useTaskStore.getState().generateRecurringInstances('2026-10-11', '2026-10-11');
  const instance = useTaskStore.getState().tasks.find(t => t.id !== task.id)!;
  expect(instance).toBeDefined();
  expect(instance.sourceCalendarId).toBeUndefined();
  expect(instance.sourceCalendarEventId).toBeUndefined();
});

it('a fresh Google fetch with changed event details cannot resurrect the converted source or its conflict', async () => {
  const task = rowToTask(row);
  useTaskStore.setState({ tasks: [task] });
  const view = render(<TimelineColumn date={event.date} tasks={[task]} nowMinutes={0} isToday={false} hourHeight={60} />);
  expect(view.container.querySelector('[data-calendar-event]')).toBeNull();
  expect(screen.queryByText(/CONFLICT/)).not.toBeInTheDocument();
  const refreshed = { ...event, title: 'Renamed in Google', time: '13:30', duration: 30 };
  mocks.getSession.mockResolvedValue({ data: { session: { user: { id: 'owner' }, access_token: 'test-token' } } });
  useCalendarStore.setState({ eventsById: {}, lastFetchedRange: null, lastFetchedAt: null });
  mocks.invoke.mockResolvedValue({ data: [refreshed] });
  await act(async () => useCalendarStore.getState().fetchEvents(event.date, event.date));
  expect(useCalendarStore.getState().events).toEqual([refreshed]);
  expect(screen.queryByText(refreshed.title)).not.toBeInTheDocument();
  expect(screen.queryByText(/CONFLICT/)).not.toBeInTheDocument();
  // An unrelated new event still appears and correctly flags a real overlap.
  act(() => useCalendarStore.setState({ events: [refreshed, { ...refreshed, id: 'unrelated', title: 'Separate meeting' }] }));
  expect(screen.getByText('Separate meeting')).toBeInTheDocument();
  expect(screen.getByText(/CONFLICT/)).toBeInTheDocument();
});

it('deleting the converted task keeps its source hidden after a server reload', () => {
  useTaskStore.setState({ tasks: [rowToTask(row)] });
  const view = render(<CalendarEventBlocks date={event.date} hourHeight={60} showTimeLabels />);
  act(() => useTaskStore.getState().deleteTask(row.id));
  const deleted = useTaskStore.getState().tasks[0];
  expect(deleted.archiveReason).toBe('deleted');
  expect(view.container.querySelector('[data-calendar-event]')).toBeNull();
  act(() => useTaskStore.setState({ tasks: [rowToTask(taskToRow(deleted, 'owner'))] }));
  expect(view.container.querySelector('[data-calendar-event]')).toBeNull();
});

it('toggles completion in both directions by double-clicking a timed calendar event', () => {
  render(<CalendarEventBlocks date={event.date} hourHeight={60} showTimeLabels />);
  const block = screen.getByRole('button', { name: /Calendar appointment/ });
  fireEvent.click(block);
  fireEvent.click(block);
  expect(block).toHaveAttribute('data-completed', 'true');
  fireEvent.click(block);
  fireEvent.click(block);
  expect(block).toHaveAttribute('data-completed', 'false');
});

it('marks an all-day event incomplete and hides it locally from the editor', () => {
  const allDay = { ...event, isAllDay: true, time: null };
  useCalendarStore.setState({ events: [allDay], completedEventIds: [allDay.id], editingEventId: allDay.id });
  render(<CalendarEventEditPanel />);
  fireEvent.click(screen.getByRole('button', { name: 'Mark incomplete' }));
  expect(useCalendarStore.getState().isEventCompleted(allDay.id)).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Mark complete' }));
  expect(useCalendarStore.getState().isEventCompleted(allDay.id)).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Hide from Spacetime' }));
  expect(useCalendarStore.getState().deletedEventIds).toContain(allDay.id);
  expect(mocks.invoke).not.toHaveBeenCalled();
});

it('asks which recurring instances should get the tag before changing anything', () => {
  const first = { ...event, recurringEventId: 'series' };
  const next = { ...first, id: 'later' };
  const initialCategories = useLibraryStore.getState().categories;
  const initialLoaded = useBillingStore.getState().loaded;
  const initialClientLoaded = useClientStore.getState().loaded;
  try {
    useLibraryStore.setState({ categories: [{ value: 'studio', label: 'Studio' }] });
    useBillingStore.setState({ loaded: true });
    useClientStore.setState({ loaded: true });
    useCalendarStore.setState({ events: [first], editingEventId: first.id });
    render(<CalendarEventEditPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Tag' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Find a tag' }), { target: { value: 'Studio' } });
    fireEvent.click(screen.getByText('Studio', { exact: true }));
    expect(screen.getByText('Tag all recurring events?')).toBeInTheDocument();
    expect(useCalendarStore.getState().eventCategories).toEqual({});
    fireEvent.click(screen.getByRole('button', { name: 'All instances' }));
    expect(calendarEventCategory(next, useCalendarStore.getState().eventCategories)).toBe('studio');
  } finally {
    useLibraryStore.setState({ categories: initialCategories });
    useBillingStore.setState({ loaded: initialLoaded });
    useClientStore.setState({ loaded: initialClientLoaded });
  }
});
