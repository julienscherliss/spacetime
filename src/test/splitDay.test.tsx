import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SplitDay } from '@/components/SplitDay';
import { DayView } from '@/components/DayView';
import { useCalendarStore } from '@/store/calendarStore';
import { SCHEDULED_PICKUP_MS } from '@/lib/taskPress';
import { useCarryStore } from '@/store/carryStore';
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
  useCarryStore.setState({ carried: null, lastDropAt: 0 });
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

describe('Split Day gestures', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('PointerEvent', class extends MouseEvent {
      pointerType: string;
      pointerId: number;
      constructor(type: string, init: PointerEventInit) {
        super(type, init);
        this.pointerType = init.pointerType ?? 'mouse';
        this.pointerId = init.pointerId ?? 1;
      }
    });
    useTaskStore.setState({ dayStartHour: 7, dayEndHour: 17, currentDate: date, navigateToDate: null, daySubMode: 'timeline' });
  });
  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

  for (const touch of [false,true]) for (const reverse of [false,true]) {
    const label = (touch ? 'touch ' : 'mouse ') + (reverse ? 'PM to AM' : 'AM to PM');
    it('draws two previews and submits a single 11–1 task with ' + label, () => {
      show([]);
      const { morning, afternoon, scale, top } = mockSplitGeometry();
      const source = (reverse ? afternoon : morning).querySelector('[data-timeline-column]')!;
      const am = { clientX: 90, clientY: top + 4 * scale };
      const pm = { clientX: 270, clientY: top + scale };
      const [a,b] = reverse ? [pm,am] : [am,pm];
      if (touch) {
        fireEvent.touchStart(source,{ touches: [a] }); wait(315);
        fireEvent.touchMove(source,{ touches: [{ ...a, clientX: b.clientX }] });
        fireEvent.touchMove(source,{ touches: [b] });
      } else {
        fireEvent.mouseDown(source,a);
        fireEvent.mouseMove(window,b);
      }
      for (const pane of [morning, afternoon]) {
        const fragment = pane.querySelector<HTMLElement>('[data-create-fragment]')!;
        expect(fragment).toHaveTextContent('11:00 AM');
        expect(parseFloat(fragment.style.height)).toBeCloseTo(scale);
      }
      if (touch) fireEvent.touchEnd(source,{ touches: [],changedTouches: [b] });
      else fireEvent.mouseUp(window,b);
      expect(afternoon.querySelector('[data-create-fragment]')).toBeTruthy();
      const input = within(morning).getByLabelText('Task name');
      fireEvent.change(input,{target:{value:'Practice'}});
      fireEvent.keyDown(input,{key:'Enter'});
      expect(useTaskStore.getState().tasks).toMatchObject([{ time: '11:00', duration: 120, title: 'Practice' }]);
      expect(document.querySelector('[data-create-fragment]')).toBeNull();
    });

    it('lands in the release pane even when the final move was skipped with ' + label, () => {
      show([task(reverse ? '14:00' : '09:00',30,'Probe')]);
      const { morning, afternoon, scale, top } = mockSplitGeometry();
      const block = (reverse ? afternoon : morning).querySelector('[data-task-block]')!;
      vi.spyOn(block,'getBoundingClientRect').mockReturnValue(new DOMRect(reverse?242:52,top+2*scale,128,scale/2));
      const a = { pointerType: touch?'touch':'mouse', clientX: reverse?270:90, clientY: top+2.25*scale };
      const b = { ...a, clientX: reverse?90:270 };
      fireEvent.pointerDown(block,a); wait(touch ? 320 : 30);
      fireEvent.pointerMove(window,{...a, clientY: top+3.25*scale});
      fireEvent.pointerUp(window,{...b,pointerId:2});
      expect(useScheduledDragStore.getState().active).toBe(true);
      fireEvent.pointerUp(window,b);
      expect(useTaskStore.getState().tasks).toMatchObject([{time:reverse?'09:00':'14:00'}]);
      expect(useScheduledDragStore.getState().active).toBe(false);
      wait(350);
      expect(useTaskStore.getState().editingTaskId).toBeNull();
    });
  }
  for (const reverse of [false, true]) {
    const label = reverse ? 'up from Afternoon' : 'down from Morning';
    const points = (scale: number, top: number) => {
      const clientX = reverse ? 270 : 90;
      const noon = reverse ? top : top + 5 * scale;
      const sign = reverse ? -1 : 1;
      return {
        start: { clientX, clientY: noon - sign * scale },
        past: { clientX, clientY: noon + sign * 12 },
        across: { clientX: reverse ? 90 : 270, clientY: top + (reverse ? 4 : 1) * scale },
      };
    };
    it('continues creation straight ' + label + ' and saves one task', () => {
      show([]);
      const { morning, afternoon, top, scale } = mockSplitGeometry();
      const source = (reverse ? afternoon : morning).querySelector('[data-timeline-column]')!;
      const { start, past } = points(scale, top);
      fireEvent.mouseDown(source, start);
      fireEvent.mouseMove(window, past);
      expect(document.querySelectorAll('[data-create-fragment]')).toHaveLength(2);
      fireEvent.mouseUp(window, past);
      const input = screen.getByLabelText('Task name');
      fireEvent.change(input, { target: { value: 'Draw' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(useTaskStore.getState().tasks).toMatchObject([{ time: reverse ? '11:45' : '11:00', duration: 75 }]);
    });
    it('continues a touch move straight ' + label + ' without a stale drop', () => {
      show([task(reverse ? '13:00' : '11:00', 30, 'Studio')]);
      const { morning, afternoon, top, scale } = mockSplitGeometry();
      const block = (reverse ? afternoon : morning).querySelector('[data-task-block]')!;
      const { start, past } = points(scale, top);
      vi.spyOn(block, 'getBoundingClientRect').mockReturnValue(new DOMRect(start.clientX, start.clientY, 100, scale / 2));
      fireEvent.pointerDown(block, { ...start, pointerType: 'touch' }); wait(320);
      fireEvent.pointerMove(window, { ...past, pointerType: 'touch' });
      expect(useScheduledDragStore.getState().currentMinutes).toBe(reverse ? 705 : 735);
      fireEvent.pointerUp(window, { ...past, pointerType: 'touch' });
      expect(useTaskStore.getState().tasks).toMatchObject([{ time: reverse ? '11:45' : '12:15', duration: 30 }]);
      expect(useScheduledDragStore.getState().active).toBe(false);
    });
    it('resizes across the split ' + label + ' with a live preview and one commit', () => {
      show([task(reverse ? '12:00' : '11:00', 60, 'Studio')]);
      const { morning, afternoon, top, scale } = mockSplitGeometry();
      const handle = (reverse ? afternoon : morning).querySelector('[data-task-resize]')!;
      const { across, past } = points(scale, top);
      const grip = reverse ? handle.firstElementChild! : handle.lastElementChild!;
      fireEvent.mouseDown(grip, { clientX: reverse ? 365 : 175, clientY: reverse ? top + 6 : top + 5 * scale - 6 });
      fireEvent.mouseMove(window, past);
      expect(document.querySelectorAll('[data-task-id="Studio"]')).toHaveLength(2);
      fireEvent.mouseMove(window, across);
      for (const pane of [morning, afternoon]) {
        expect(parseFloat(pane.querySelector<HTMLElement>('[data-task-id="Studio"]')!.style.height)).toBeCloseTo(scale, 0);
      }
      expect(useTaskStore.getState().tasks[0].duration).toBe(60);
      fireEvent.mouseUp(window, across);
      expect(useTaskStore.getState().tasks).toMatchObject([{ time: '11:00', duration: 120 }]);
    });
  }
  it('advances at a tight noon edge, stops on release and keeps the previewed duration', () => {
    show([]);
    const { morning, top, scale } = mockSplitGeometry();
    const col = morning.querySelector('[data-timeline-column]')!;
    const edge = { clientX: 90, clientY: top + scale * 5 + 18 };
    fireEvent.touchStart(col, { touches: [{ clientX: 90, clientY: top + 4 * scale }] });
    wait(320);
    fireEvent.touchMove(col, { touches: [edge] });
    wait(510);
    fireEvent.touchEnd(col, { touches: [], changedTouches: [edge] });
    wait(1000);
    const input = screen.getByLabelText('Task name');
    fireEvent.change(input, { target: { value: 'Draw' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(useTaskStore.getState().tasks).toMatchObject([{ time: '11:00', duration: 90 }]);
  });
  it('prevents a held wrap from grouping with a midday conflict', () => {
    show([task('11:00', 30, 'Probe'), task('12:00', 120, 'Busy')]);
    const { morning, top, scale } = mockSplitGeometry();
    const block = morning.querySelector('[data-task-block]')!;
    vi.spyOn(block, 'getBoundingClientRect').mockReturnValue(new DOMRect(52, top + 4 * scale, 128, scale / 2));
    const edge = { clientX: 90, clientY: top + scale * 5 + 18 };
    fireEvent.pointerDown(block, { clientX: 90, clientY: top + 4 * scale });
    fireEvent.pointerMove(window, edge); wait(600);
    expect(useScheduledDragStore.getState()).toMatchObject({ blocked: true, bundleTargetId: null });
    fireEvent.pointerUp(window, edge);
    expect(useTaskStore.getState().tasks[0].time).toBe('11:00');
  });

  it('can lift, swipe to tomorrow and tap to place without dropping on the original press', () => {
    vi.stubGlobal('innerWidth', 390);
    useTaskStore.setState({ tasks: [task('11:00', 30, 'Studio')], generateRecurringInstances: vi.fn() });
    render(<DayView />);
    const { morning, top, scale } = mockSplitGeometry();
    const block = morning.querySelector('[data-task-block]')!;
    const press = { pointerType: 'touch', clientX: 95, clientY: top + 4 * scale + 10 };
    const swipe = { ...press, clientX: 15 };
    fireEvent.pointerDown(block, press); fireEvent.touchStart(block, { touches: [press] });
    wait(SCHEDULED_PICKUP_MS);
    fireEvent.pointerUp(block, press); fireEvent.touchEnd(block, { touches: [], changedTouches: [press] });
    expect(useCarryStore.getState().carried?.taskId).toBe('Studio');
    expect(useTaskStore.getState().tasks[0].date).toBe(date);
    const col = morning.querySelector('[data-timeline-column]')!;
    fireEvent.pointerDown(col, press); fireEvent.touchStart(col, { touches: [press] });
    fireEvent.touchMove(col, { touches: [swipe] });
    fireEvent.pointerUp(col, swipe); fireEvent.touchEnd(col, { touches: [], changedTouches: [swipe] });
    expect(useTaskStore.getState().currentDate).toBe('2026-12-10');
    expect(useCarryStore.getState().carried?.taskId).toBe('Studio');
    wait(400);
    const next = mockSplitGeometry();
    const destination = next.afternoon.querySelector('[data-timeline-column]')!;
    const drop = { ...press, clientX: 270, clientY: next.top + next.scale };
    fireEvent.pointerDown(destination, drop); fireEvent.pointerUp(destination, drop);
    expect(useTaskStore.getState().tasks).toMatchObject([{ date: '2026-12-10', time: '13:00', duration: 30 }]);
    expect(useCarryStore.getState().carried).toBeNull();
  });

  it('keeps the preview through the gutter without committing a stale drop', () => {
    show([task('09:00', 30, 'Probe')]);
    const { morning, scale, top } = mockSplitGeometry();
    const block = morning.querySelector('[data-task-block]')!;
    vi.spyOn(block, 'getBoundingClientRect').mockReturnValue(new DOMRect(52, top + 2 * scale, 128, scale / 2));
    const point = { clientX: 90, clientY: top + 2.25 * scale };
    const gutter = { ...point, clientX: 185 };
    fireEvent.pointerDown(block, point);
    fireEvent.pointerMove(window, { ...point, clientY: top + 3.25 * scale });
    fireEvent.pointerMove(window, gutter);
    expect(morning.querySelector('[data-scheduled-drag-fragment]')).toHaveTextContent('10:00 AM');
    fireEvent.pointerUp(window, gutter);
    expect(useTaskStore.getState().tasks[0].time).toBe('09:00');
    expect(useScheduledDragStore.getState().active).toBe(false);
  });

  it('cleans up a first move into the divider and cancels interrupted creation', () => {
    show([task('09:00',30,'Probe')]);
    const { morning,scale,top } = mockSplitGeometry();
    const block = morning.querySelector('[data-task-block]')!;
    const a = {clientX:90, clientY:top+scale};
    const b = {...a,clientX:185};
    fireEvent.pointerDown(block,a); fireEvent.pointerMove(window,b); fireEvent.pointerUp(window,b);
    expect(useScheduledDragStore.getState().active).toBe(false);
    expect(useTaskStore.getState().tasks[0].time).toBe('09:00');
    const col = morning.querySelector('[data-timeline-column]')!;
    fireEvent.touchStart(col,{touches:[a]}); wait(350);
    expect(document.querySelector('[data-create-fragment]')).toBeTruthy();
    fireEvent.touchCancel(col);
    expect(document.querySelector('[data-create-fragment]')).toBeNull();
    expect(document.querySelector('[data-timeline-new-task]')).toBeNull();
  });
  it('stays in Afternoon when the nearby afternoon slots are occupied', () => {
    show([task('09:00',60,'Probe'), task('12:00',240,'Busy')]);
    const { morning, scale, top } = mockSplitGeometry();
    const block = morning.querySelector('[data-task-block]')!;
    vi.spyOn(block,'getBoundingClientRect').mockReturnValue(new DOMRect(52,top+2*scale,128,scale));
    const b = {clientX:270,clientY:top+scale*.5};
    fireEvent.pointerDown(block,{clientX:90,clientY:top+2.5*scale});
    fireEvent.pointerMove(window,b);
    expect(useScheduledDragStore.getState()).toMatchObject({currentMinutes:720,blocked:true,bundleTargetId:null});
    fireEvent.pointerUp(window,b);
    expect(useTaskStore.getState().tasks[0].time).toBe('09:00');
  });
  it('requires a deliberate hover to group tasks, and disarms on exit', () => {
    show([task('09:00',30,'Probe'),task('14:00',60,'Neighbor')]);
    const { morning,scale,top } = mockSplitGeometry();
    const block = morning.querySelector('[data-task-block]')!;
    vi.spyOn(block,'getBoundingClientRect').mockReturnValue(new DOMRect(52,top+2*scale,128,scale/2));
    const a = {clientX:90,clientY:top+2.25*scale};
    fireEvent.pointerDown(block,a);
    fireEvent.pointerMove(window,{...a,clientX:270}); wait(300);
    expect(useScheduledDragStore.getState().bundleTargetId).toBeNull();
    wait(180);
    expect(useScheduledDragStore.getState().bundleTargetId).toBe('Neighbor');
    fireEvent.pointerMove(window,a);
    expect(useScheduledDragStore.getState().bundleTargetId).toBeNull();
    fireEvent.pointerCancel(window);
  });
});

it.each(['swipe', 'scroll', 'hold'])('resolves a %s beginning on a task on a full day', gesture => {
  vi.useFakeTimers();
  vi.stubGlobal('innerWidth', 390);
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    pointerType = 'touch';
    pointerId = 1;
  });
  const tasks = [task('07:00', 120, 'Early'), task('09:00', 60, 'Probe'), task('10:00', 420, 'Busy')];
  useTaskStore.setState({ tasks, currentDate: date, navigateToDate: null, dayStartHour: 7, dayEndHour: 17,
    daySubMode: 'timeline', generateRecurringInstances: vi.fn() });
  render(<DayView />);
  const { morning, scale, top } = mockSplitGeometry();
  const block = morning.querySelector('[data-task-id="Probe"]')!;
  vi.spyOn(block, 'getBoundingClientRect').mockReturnValue(new DOMRect(52, top + 2 * scale, 128, scale));
  const a = { clientX: 90, clientY: top + 2.25 * scale };
  const b = { ...a, clientX: 270 };
  fireEvent.pointerDown(block,a);
  fireEvent.touchStart(block,{touches:[a]});
  act(() => vi.advanceTimersByTime(gesture === 'hold' ? 310 : 80));
  if (gesture === 'scroll') {
    const first = { ...a, clientY: a.clientY + 30 };
    fireEvent.pointerMove(block, first); fireEvent.touchMove(block, { touches:[first] });
  }
  fireEvent.pointerMove(block,b);
  fireEvent.touchMove(block,{touches:[b]});
  expect(useScheduledDragStore.getState().active).toBe(gesture === 'hold');
  fireEvent.pointerUp(block,b);
  fireEvent.touchEnd(block,{touches:[],changedTouches:[b]});
  expect(useTaskStore.getState().currentDate).toBe(gesture === 'swipe' ? '2026-12-08' : date);
  expect(useTaskStore.getState().tasks.find(t => t.id === 'Probe')?.time).toBe('09:00');
});

it.each(['body', 'edge', 'paused edge', 'corner'])('navigates across a packed mobile day from the %s without editing', target => {
  vi.useFakeTimers();
  vi.stubGlobal('innerWidth', 390);
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    pointerType = 'touch';
    pointerId = 1;
  });
  const tasks = [task('07:00', 120, 'Early'), task('09:00', 15, 'Probe'), task('09:15', 15, 'Next'), task('09:30', 450, 'Busy')];
  useTaskStore.setState({ tasks, currentDate: date, navigateToDate: null, dayStartHour: 7, dayEndHour: 17,
    daySubMode: 'timeline', generateRecurringInstances: vi.fn() });
  render(<DayView />);
  const { morning, scale, top } = mockSplitGeometry();
  const block = morning.querySelector('[data-task-id="Probe"]')!;
  const origin = target === 'body' ? block : target === 'corner'
    ? morning.querySelector('[data-task-id="Early"] [data-resize-corner="bottom"]')!
    : block.querySelector('[data-task-resize]')!;
  const start = { clientX: target === 'body' ? 90 : 168, clientY: top + 2 * scale + (target === 'corner' ? -4 : 4) };
  fireEvent.pointerDown(origin, start);
  fireEvent.touchStart(origin, { touches: [start] });
  act(() => vi.advanceTimersByTime(target === 'paused edge' ? 400 : 190));
  const swipe = (dx: number, dy: number) => {
    const point = { clientX: start.clientX + dx, clientY: start.clientY + dy };
    fireEvent.pointerMove(origin, point);
    expect(fireEvent.touchMove(origin, { touches: [point] })).toBe(true);
    return point;
  };
  swipe(11, -2);
  act(() => vi.advanceTimersByTime(220));
  const end = swipe(130, -25);
  expect(useScheduledDragStore.getState().active).toBe(false);
  fireEvent.pointerUp(origin, end);
  fireEvent.touchEnd(origin, { touches: [], changedTouches: [end] });
  expect(useTaskStore.getState().currentDate).toBe('2026-12-08');
  expect(useTaskStore.getState().tasks).toEqual(tasks);
  expect(useTaskStore.getState().editingTaskId).toBeNull();
});

it('enlarges a 15-minute mobile hit area only in free time and keeps adjacent grips accessible', () => {
  vi.stubGlobal('innerWidth', 390);
  vi.stubGlobal('innerHeight', 420);
  show([task('09:00', 15, 'First'), task('09:15', 15, 'Next')]);
  const { morning, scale } = mockSplitGeometry();
  const first = morning.querySelector<HTMLElement>('[data-task-id="First"]')!;
  const next = morning.querySelector<HTMLElement>('[data-task-id="Next"]')!;
  expect(parseFloat(first.style.height)).toBeCloseTo(scale / 4);
  expect(first.querySelector('[data-task-resize]')).toBeInTheDocument();
  expect(next.querySelector('[data-task-resize]')).toBeInTheDocument();
  expect(parseFloat(first.style.getPropertyValue('--touch-above'))).toBeLessThan(0);
  expect(first.style.getPropertyValue('--touch-below')).toBe('0px');
  expect(next.style.getPropertyValue('--touch-above')).toBe('0px');
  expect(parseFloat(next.style.getPropertyValue('--touch-below'))).toBeLessThan(0);
});
