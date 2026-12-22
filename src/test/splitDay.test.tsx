import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SplitDay } from '@/components/SplitDay';
import { DayView } from '@/components/DayView';
import { useCalendarStore } from '@/store/calendarStore';
import { useScheduledDragStore } from '@/store/scheduledDragStore';
import { isInsideTimelineViewport } from '@/lib/scheduleViewport';
import { useTaskStore, type Task } from '@/store/taskStore';

const date = '2026-12-09';
const initialCalendar = useCalendarStore.getState();
const initialTasks = useTaskStore.getState();

function task(time: string, duration: number, title: string): Task {
  return {
    id: title, title, date, time, duration, category: '', description: '', type: 'one-time',
    completed: false, subtasks: [], priority: 0, originalPriority: 0, moveCount: 0,
    createdAt: new Date().toISOString(),
  };
}
function show(tasks: Task[], nowMinutes = 630) {
  useTaskStore.setState({ tasks });
  render(<SplitDay tasks={tasks} date={date} isToday nowMinutes={nowMinutes} startHour={7} endHour={17} />);
  return { am: within(screen.getByRole('region', { name: 'Morning' })),
    pm: within(screen.getByRole('region', { name: 'Afternoon' })) };
}

beforeEach(() => {
  useScheduledDragStore.getState().cancel();
  vi.stubGlobal('PointerEvent', MouseEvent);
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  useTaskStore.setState({ listReturnZoom: null, showListReturn: false, editingTaskId: null });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  useScheduledDragStore.getState().cancel();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  useCalendarStore.setState(initialCalendar);
  useTaskStore.setState(initialTasks);
});

it('renders a repeated task ID only once at full width, even next to a touching block', () => {
  const breakfast = task('10:00', 30, 'Breakfast');
  const { am } = show([breakfast, { ...breakfast }, task('10:30', 45, 'Next')], 599);
  const blocks = am.getAllByText('Breakfast');
  expect(blocks[0].closest<HTMLElement>('[data-task-id]')!.style.width).toBe('');
  expect(blocks).toHaveLength(1);
});

it('keeps real overlaps in separate lanes even when the titles match', () => {
  const taskA = task('10:00', 30, 'Breakfast');
  const { am } = show([taskA, { ...taskA, id: 'another' }], 599);
  const blocks = am.getAllByText('Breakfast').map(el => el.closest<HTMLElement>('[data-task-id]')!);
  expect(blocks).toHaveLength(2);
  expect(blocks[0].style.left).not.toBe(blocks[1].style.left);
  expect(blocks[1].style.width).not.toBe('');
});

it('splits exactly at noon and expands the selected half', () => {
  const { am, pm } = show([task('11:00', 60, 'Edit'), task('12:00', 30, 'Lunch')]);
  expect(am.getByText('Edit')).toBeVisible();
  expect(pm.queryByText('Edit')).toBeNull();
  expect(am.queryByText('Lunch')).toBeNull();
  expect(pm.getByText('Lunch')).toBeVisible();
  expect(am.getByText('12 PM')).toBeVisible();
  expect(pm.getByText('12 PM')).toBeVisible();
  expect(document.querySelectorAll('.paper-now')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Afternoon' }));
  expect(screen.getByRole('button', { name: 'Exit zoom' })).toBeVisible();
  expect(am.getByText('Edit')).toBeVisible();
  expect(pm.getByText('Lunch')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Exit zoom' }));
  expect(screen.queryByRole('button', { name: 'Exit zoom' })).toBeNull();
});

it('keeps one task identity across noon and extends both outer edges', () => {
  const { am, pm } = show([task('06:15', 30, 'Run'), task('11:00', 120, 'Review'), task('18:00', 90, 'Dinner')]);
  expect(am.getByText('6 AM')).toBeVisible();
  expect(pm.getByText('7 PM')).toBeVisible();
  const first = am.getByText('Review').closest('[data-task-id]')!;
  const second = pm.getByText('Review').closest('[data-task-id]')!;
  expect(first.getAttribute('data-task-id')).toBe(second.getAttribute('data-task-id'));
  expect((first as HTMLElement).style.height).toEqual((second as HTMLElement).style.height);
  expect(useTaskStore.getState().tasks.filter(t => t.id === 'Review')).toMatchObject([{time: '11:00', duration: 120}]);
});

it('extends the afternoon for a visible timed calendar event only', () => {
  const event = { id: 'late', date, title: 'Screening', time: '19:00', duration: 90, calendarId: 'work',
    isAllDay: false, endDate: null, description: null, location: null, color: null };
  useCalendarStore.setState({
    calendars: [{ id: 'work', google_calendar_id: 'work', name: 'Work', visible: true, color: null }],
    events: [event, { ...event, id: 'hidden', time: '22:00', calendarId: 'other' }],
  });
  const { am, pm } = show([]);
  expect(am.queryByText('Screening')).toBeNull();
  expect(pm.getByText('Screening')).toBeVisible();
  expect(pm.getByText('8 PM')).toBeVisible();
  expect(pm.queryByText('10 PM')).toBeNull();
});

it('only accepts drops in the visible half and commits an afternoon move exactly once', () => {
  show([task('09:00', 30, 'Edit')]);
  const morning = screen.getByRole('region', { name: 'Morning' });
  const afternoon = screen.getByRole('region', { name: 'Afternoon' });
  const amColumn = morning.querySelector<HTMLElement>('[data-timeline-column]')!;
  const pmColumn = afternoon.querySelector<HTMLElement>('[data-timeline-column]')!;
  const rect = (left: number, top: number, width: number, height: number) =>
    ({ left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON() {} });
  vi.spyOn(morning, 'getBoundingClientRect').mockReturnValue(rect(0, 100, 180, 300));
  vi.spyOn(afternoon, 'getBoundingClientRect').mockReturnValue(rect(190, 100, 180, 300));
  vi.spyOn(amColumn, 'getBoundingClientRect').mockReturnValue(rect(-12, 100, 192, 600));
  vi.spyOn(pmColumn, 'getBoundingClientRect').mockReturnValue(rect(178, -200, 192, 600));
  expect(isInsideTimelineViewport(amColumn, 90, 450)).toBe(false);
  expect(isInsideTimelineViewport(pmColumn, 180, 200)).toBe(false);
  expect(isInsideTimelineViewport(pmColumn, 250, 200)).toBe(true);

  act(() => {
    const drag = useScheduledDragStore.getState();
    drag.startDrag({ taskId: 'Edit', sourceDate: date, originalTime: '09:00', duration: 30, grabOffsetY: 0 });
    drag.activate();
    drag.updatePosition(14 * 60);
  });
  fireEvent.pointerUp(window, { clientX: 250, clientY: 220 });
  expect(useScheduledDragStore.getState().active).toBe(false);
  expect(useTaskStore.getState().tasks.filter(t => t.id === 'Edit')).toMatchObject([{ time: '14:00', duration: 30 }]);
});

function mockSplitGeometry() {
  const morning = screen.getByRole('region', { name: 'Morning' });
  const afternoon = screen.getByRole('region', { name: 'Afternoon' });
  const amColumn = morning.querySelector<HTMLElement>('[data-timeline-column]')!;
  const pmColumn = afternoon.querySelector<HTMLElement>('[data-timeline-column]')!;
  const scale = parseFloat(morning.style.height) / 5;
  const top = 80;
  vi.spyOn(morning, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, top, 180, scale * 5));
  vi.spyOn(afternoon, 'getBoundingClientRect').mockReturnValue(new DOMRect(190, top, 180, scale * 5));
  vi.spyOn(amColumn, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, top, 180, scale * 10));
  vi.spyOn(pmColumn, 'getBoundingClientRect').mockReturnValue(new DOMRect(190, top - scale * 5, 180, scale * 10));
  return { morning, afternoon, scale, top };
}

it('renders and labels the actual 11–12:30 drag in both panes before drop, then keeps both current fragments black', () => {
  vi.useFakeTimers();
  show([task('10:00', 90, 'Rough cut')], 11 * 60 + 15);
  const { morning, afternoon, scale, top } = mockSplitGeometry();
  const source = morning.querySelector<HTMLElement>('[data-task-id="Rough cut"]')!;
  vi.spyOn(source, 'getBoundingClientRect').mockReturnValue(new DOMRect(52, top + 3 * scale, 128, 1.5 * scale));
  fireEvent.pointerDown(source, { clientX: 90, clientY: top + 3 * scale, button: 0 });
  act(() => vi.advanceTimersByTime(300));
  fireEvent.pointerMove(window, { clientX: 90, clientY: top + 4 * scale });
  expect(useScheduledDragStore.getState().currentMinutes).toBe(11 * 60);
  expect(useTaskStore.getState().tasks[0].time).toBe('10:00');
  const amPreview = morning.querySelector<HTMLElement>('[data-scheduled-drag-fragment]')!;
  const pmPreview = afternoon.querySelector<HTMLElement>('[data-scheduled-drag-fragment]')!;
  expect(within(amPreview).getByText('Rough cut')).toBeVisible();
  expect(within(pmPreview).getByText('Rough cut')).toBeVisible();
  expect(parseFloat(amPreview.style.height)).toBeCloseTo(scale);
  expect(parseFloat(pmPreview.style.height)).toBeCloseTo(scale / 2);
  expect(amPreview).toHaveAttribute('data-current', 'true');
  expect(pmPreview).toHaveAttribute('data-current', 'true');
  expect(document.querySelectorAll('.paper-now')).toHaveLength(1);
  fireEvent.pointerUp(window, { clientX: 90, clientY: top + 4 * scale });
  // The test uses static task props, so demonstrate committed styling on a
  // fresh Split Day render with the saved task exactly as the real view does.
  expect(useTaskStore.getState().tasks[0]).toMatchObject({ time: '11:00', duration: 90 });
  const saved = useTaskStore.getState().tasks;
  cleanup();
  show(saved, 11 * 60 + 15);
  const copies = Array.from(document.querySelectorAll('[data-task-id="Rough cut"]'));
  expect(copies).toHaveLength(2);
  copies.forEach(copy => expect(copy).toHaveAttribute('data-current', 'true'));
  expect(document.querySelectorAll('.paper-now')).toHaveLength(1);
});

it('moves the drag preview across columns immediately and preserves the grab offset on a continuation', () => {
  vi.useFakeTimers();
  show([task('11:00', 90, 'Review')], 11 * 60 + 15);
  const { morning, afternoon, scale, top } = mockSplitGeometry();
  const continuation = afternoon.querySelector<HTMLElement>('[data-task-id="Review"]')!;
  vi.spyOn(continuation, 'getBoundingClientRect').mockReturnValue(new DOMRect(242, top, 128, scale / 2));
  // Grab 15m inside the continuation, then move another 15m. The task's
  // original start moves from 11:00 to 11:15, rather than jumping after noon.
  fireEvent.pointerDown(continuation, {clientX: 270, clientY: top + scale / 4, button: 0});
  act(() => vi.advanceTimersByTime(300));
  fireEvent.pointerMove(window, {clientX: 270, clientY: top + scale / 2});
  expect(useScheduledDragStore.getState().currentMinutes).toBe(11 * 60 + 15);
  expect(morning.querySelector('[data-scheduled-drag-fragment]')).toBeTruthy();
  expect(afternoon.querySelector('[data-scheduled-drag-fragment]')).toBeTruthy();
  // Move far enough in PM that the entire task is now on that side.
  fireEvent.pointerMove(window, {clientX: 270, clientY: top + scale * 1.75});
  expect(useScheduledDragStore.getState().currentMinutes).toBe(12 * 60 + 30);
  expect(morning.querySelector('[data-scheduled-drag-fragment]')).toBeNull();
  const preview = afternoon.querySelector<HTMLElement>('[data-scheduled-drag-fragment]')!;
  expect(within(preview).getByText('Review')).toBeVisible();
  expect(preview).not.toHaveAttribute('data-current');
  fireEvent.pointerUp(window, {clientX: 270, clientY: top + scale * 1.75});
  expect(useTaskStore.getState().tasks[0]).toMatchObject({ time: '12:30', duration: 90 });
});

it.each([390, 1024])('opens a short task outside the configured window without switching layouts at %ipx', (width) => {
  vi.stubGlobal('innerWidth', width);
  vi.useFakeTimers();
  vi.stubGlobal('innerHeight', 350);
  useTaskStore.setState({ currentDate: date, navigateToDate: null, dayStartHour: 6, dayEndHour: 17,
    tasks: [task('09:00', 30, 'Morning task'), task('17:45', 15, 'TEST')] });
  render(<DayView />);
  const am = screen.getByRole('region', { name: 'Morning' });
  const pm = screen.getByRole('region', { name: 'Afternoon' });
  const late = pm.querySelector<HTMLElement>('[data-task-id="TEST"]')!;
  expect(late).toBeInTheDocument();
  fireEvent.pointerDown(late, { clientX: 250, clientY: 300, button: 0 });
  fireEvent.pointerUp(window, { clientX: 250, clientY: 300 });
  act(() => vi.advanceTimersByTime(400));
  expect(useTaskStore.getState().editingTaskId).toBe('TEST');
  expect(am).toBeInTheDocument();
  expect(pm).toBeInTheDocument();
  expect(document.querySelectorAll('[data-timeline-column]')).toHaveLength(2);
});

it('reveals a list-navigation target in split Day and retains the return-to-list button', () => {
  useTaskStore.setState({ currentDate: date, navigateToDate: null, dayStartHour: 6, dayEndHour: 17,
    tasks: [task('19:00', 30, 'Late appointment')], daySubMode: 'timeline', showListReturn: true,
    listReturnZoom: { taskTime: '19:00', taskDuration: 30 } });
  render(<DayView />);
  expect(screen.getByRole('region', { name: 'Morning' })).toBeInTheDocument();
  expect(within(screen.getByRole('region', { name: 'Afternoon' })).getByText('Late appointment')).toBeVisible();
  expect(useTaskStore.getState().listReturnZoom).toBeNull();
  expect(screen.getByRole('button', { name: 'Exit zoom' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'LIST' }));
  expect(useTaskStore.getState().daySubMode).toBe('list');
});

it('keeps both panes when zooming into adjacent short tasks or using Zoom to now', () => {
  vi.stubGlobal('innerHeight', 350);
  show([task('14:00', 15, 'First'), task('14:15', 15, 'Second')]);
  const cluster = document.querySelector<HTMLElement>('[data-cluster-block]')!;
  expect(cluster).toBeInTheDocument();
  fireEvent.click(cluster);
  expect(screen.getByRole('region', { name: 'Morning' })).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Afternoon' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Exit zoom' })).toBeVisible();
  act(() => window.dispatchEvent(new CustomEvent('focus-current')));
  expect(document.querySelectorAll('[data-timeline-column]')).toHaveLength(2);
  act(() => window.dispatchEvent(new CustomEvent('frame-all')));
  expect(screen.queryByRole('button', { name: 'Exit zoom' })).toBeNull();
});

it('keeps split layout for a touch spread and pinch reset', () => {
  vi.stubGlobal('innerWidth', 390);
  show([task('09:00', 30, 'Edit')]);
  const grid = document.querySelector<HTMLElement>('.split-day-grid')!;
  vi.spyOn(grid, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 390, 400));
  const fingers = (distance: number) => [
    { clientX: 265, clientY: 300 - distance / 2 },
    { clientX: 265, clientY: 300 + distance / 2 },
  ];
  fireEvent.touchStart(grid, { touches: fingers(40) });
  fireEvent.touchMove(grid, { touches: fingers(80) });
  fireEvent.touchEnd(grid, { touches: [] });
  expect(screen.getByRole('button', { name: 'Exit zoom' })).toBeVisible();
  expect(document.querySelectorAll('[data-timeline-column]')).toHaveLength(2);
  fireEvent.touchStart(grid, { touches: fingers(80) });
  fireEvent.touchMove(grid, { touches: fingers(40) });
  fireEvent.touchEnd(grid, { touches: [] });
  expect(screen.queryByRole('button', { name: 'Exit zoom' })).toBeNull();
  expect(document.querySelectorAll('[data-timeline-column]')).toHaveLength(2);
});
