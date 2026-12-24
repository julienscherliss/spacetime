import { useLibraryStore } from '@/store/libraryStore';
import { WeekView } from '@/components/WeekView';
import { toast } from 'sonner';
import * as haptics from '@/native/taskHaptics';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TimelineTaskBlock } from '@/components/TimelineTaskBlock';
import { LibraryItem } from '@/components/LibraryPanel';
import { spaceLessons, startLessons } from '@/tutorial/spaceLessons';
import { useTutorialStore } from '@/tutorial/tutorialStore';
import { DayListView } from '@/components/DayListView';
import { WeekListView } from '@/components/WeekListView';
import { useScheduleSourceDrag } from '@/hooks/useScheduleSourceDrag';
import { useCarryStore } from '@/store/carryStore';
import { useScheduledDragStore } from '@/store/scheduledDragStore';
import { useDragHandoffStore } from '@/store/dragHandoffStore';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useTimezoneStore } from '@/store/timezoneStore';
import { SCHEDULED_PICKUP_MS, TOUCH_DRAG_HOLD_MS } from '@/lib/taskPress';

const original = useTaskStore.getState();
const timezone = useTimezoneStore.getState().timezone;
const task: Task = { id: 'press-task', title: 'Press task', date: '2026-10-10', time: '09:00', duration: 30, priority: 0, originalPriority: 0, completed: false, type: 'one-time', createdAt: '2026-10-01T10:00:00Z', moveCount: 0 };
const pointer = { pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: 100, clientY: 200, button: 0 };
const moved = { ...pointer, clientY: 260 };
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const start = new Date('2026-10-10T12:00:00-07:00').getTime();

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(start);
  vi.spyOn(performance, 'now').mockImplementation(() => Date.now() - start);
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    pointerId: number; pointerType: string; isPrimary: boolean;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; this.pointerType = init.pointerType ?? 'touch'; this.isPrimary = init.isPrimary ?? true; }
  });
  useCarryStore.getState().cancel(); useScheduledDragStore.getState().cancel();
  useDragHandoffStore.getState().setHandoff(null);
  useTimezoneStore.setState({ timezone: 'America/Los_Angeles' });
  useTaskStore.setState({ tasks: [task], currentDate: task.date, navigateToDate: task.date, editingTaskId: null, generateRecurringInstances: vi.fn(), daySubMode: 'list', weekSubMode: 'list', viewMode: 'day' });
});
afterEach(() => {
  cleanup(); useCarryStore.getState().cancel(); useScheduledDragStore.getState().cancel();
  useDragHandoffStore.getState().setHandoff(null); useTaskStore.setState(original);
  useTimezoneStore.setState({ timezone }); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
});
function timeline() {
  const edit = vi.fn();
  const complete = vi.fn();
  const { container } = render(<TimelineTaskBlock task={task} top={100} height={60} isActive={false} isLocked={false} showUnlinkedOutline={false} isResizingThis={false} showTimeLabels nowMinutes={0} resizePreview={null} didDragRef={{ current: false }} dragOffsetRef={{ current: 0 }} completeTask={complete} handleTaskClick={edit} handleResizeStart={vi.fn()} setDragMsg={vi.fn()} formatDuration={(m) => `${m}m`} hourHeight={60} startHour={6} />);
  const block = container.querySelector('[data-task-block]')!;
  return { block, edit, complete };
}

describe('timeline touch intent', () => {
  it('completes immediately on the second tap without opening the editor or replaying completion', () => {
    const { block, edit, complete } = timeline();
    fireEvent.pointerDown(block, pointer); fireEvent.pointerUp(window, pointer);
    wait(100);
    expect(complete).not.toHaveBeenCalled();
    fireEvent.pointerDown(block, pointer); fireEvent.pointerUp(window, pointer);
    expect(complete).toHaveBeenCalledWith(task.id);
    wait(500);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(edit).not.toHaveBeenCalled();
  });

  it.each([30, 250])('cancels a swipe at %sms permanently, even after pausing on the task', delay => {
    const { block, edit } = timeline();
    expect((block as HTMLElement).style.touchAction).toBe('pan-y');
    fireEvent.pointerDown(block, pointer); wait(delay); fireEvent.pointerMove(window, moved);
    wait(1200); fireEvent.pointerMove(window, { ...moved, clientY: 280 }); fireEvent.pointerUp(window, moved); wait(300);
    expect(useScheduledDragStore.getState().taskId).toBeNull(); expect(useCarryStore.getState().carried).toBeNull(); expect(edit).not.toHaveBeenCalled();
    expect(useTaskStore.getState().tasks[0].time).toBe(task.time);
  });
  it('allows native touch move before arming; blocks it only after an intentional short hold', () => {
    const { block } = timeline();
    fireEvent.pointerDown(block, pointer); wait(100);
    expect(fireEvent.touchMove(window, { touches: [{ clientX: 100, clientY: 260 }] })).toBe(true);
    fireEvent.pointerUp(window, moved); wait(300);
    expect(useCarryStore.getState().carried).toBeNull();
    fireEvent.pointerDown(block, pointer); wait(TOUCH_DRAG_HOLD_MS + 20);
    expect(fireEvent.touchMove(window, { touches: [{ clientX: 100, clientY: 260 }] })).toBe(false);
    fireEvent.pointerMove(window, moved);
    expect(useScheduledDragStore.getState().active).toBe(true);
    expect(block).toHaveAttribute('data-origin', 'true');
    expect(useCarryStore.getState().carried).toBeNull();
    fireEvent.pointerCancel(window, moved);
    expect(block).not.toHaveAttribute('data-origin');
    expect(useScheduledDragStore.getState().active).toBe(false);
  });
  it.each(['touch', 'mouse'])('picks up a stationary %s press and keeps it after release', pointerType => {
    const { block, edit, complete } = timeline();
    const press = { ...pointer, pointerType };
    fireEvent.pointerDown(block, press);
    wait(SCHEDULED_PICKUP_MS - 1);
    expect(useCarryStore.getState().carried).toBeNull();
    wait(1);
    expect(block).toHaveAttribute('data-carrying', 'true');
    expect(useScheduledDragStore.getState().taskId).toBeNull();
    fireEvent.pointerUp(block, press);
    fireEvent.click(block);
    wait(400);
    expect(useCarryStore.getState().carried).toMatchObject({ taskId: task.id, fromTime: task.time, fromDate: task.date });
    expect(useTaskStore.getState().tasks).toEqual([task]);
    expect(edit).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
  });
  it.each(['cancel', 'escape', 'blur', 'move'])('disarms pickup on %s', reason => {
    const { block } = timeline();
    fireEvent.pointerDown(block, pointer); wait(450);
    if (reason === 'cancel') fireEvent.pointerCancel(window, pointer);
    if (reason === 'escape') fireEvent.keyDown(window, { key: 'Escape' });
    if (reason === 'blur') fireEvent.blur(window);
    if (reason === 'move') fireEvent.pointerMove(window, moved);
    wait(SCHEDULED_PICKUP_MS);
    expect(useCarryStore.getState().carried).toBeNull();
    expect(useScheduledDragStore.getState().active).toBe(reason === 'move');
  });
  it('remains ready to drag after one second without switching into carry', () => {
    const { block, edit } = timeline();
    fireEvent.pointerDown(block, pointer); wait(SCHEDULED_PICKUP_MS - 1);
    expect(useCarryStore.getState().carried).toBeNull();
    fireEvent.pointerMove(window, moved);
    expect(useScheduledDragStore.getState().active).toBe(true);
    fireEvent.pointerCancel(window, moved); wait(300);
    expect(edit).not.toHaveBeenCalled();
  });
  it('accepts a slow drift after resting and keeps the gesture through acceleration', () => {
    const { block } = timeline();
    fireEvent.pointerDown(block, pointer); wait(190);
    const jitter = { ...pointer, clientY: 205 };
    expect(fireEvent.touchMove(window, { touches: [jitter] })).toBe(true);
    fireEvent.pointerMove(window, jitter);
    wait(120);
    const drift = { ...pointer, clientY: 211 };
    expect(fireEvent.touchMove(window, { touches: [drift] })).toBe(false);
    fireEvent.pointerMove(window, drift);
    fireEvent.pointerMove(window, moved);
    expect(useScheduledDragStore.getState().active).toBe(true);
    fireEvent.pointerCancel(window, moved);
  });

  it('cancels hold on a second finger, without activating drag or carry', () => {
    const { block } = timeline();
    fireEvent.pointerDown(block, pointer); wait(300);
    fireEvent.touchStart(window, { touches: [{ clientX: 100, clientY: 200 }, { clientX: 150, clientY: 220 }] });
    wait(1200); expect(useCarryStore.getState().carried).toBeNull(); expect(useScheduledDragStore.getState().taskId).toBeNull();
  });
  it('still edits on a simple tap', () => {
    const { block, edit } = timeline(); fireEvent.pointerDown(block, pointer); wait(80); fireEvent.pointerUp(window, pointer); wait(300); expect(edit).toHaveBeenCalledWith(task.id);
  });
});

describe.each([['Day', DayListView], ['Week', WeekListView]] as const)('%s list touch intent', (_, View) => {
  it('cancels touch movement without portaling, picking up, or activating a row click', () => {
    render(<View />); const title = screen.getByText(task.title); const row = title.closest('.paper-day-row, .paper-list-row')!;
    fireEvent.pointerDown(row, pointer); wait(200); fireEvent.pointerMove(window, moved); wait(1200); fireEvent.pointerUp(window, moved); fireEvent.click(title); wait(400);
    expect(useCarryStore.getState().carried).toBeNull(); expect(useDragHandoffStore.getState().handoff).toBeNull(); expect(useTaskStore.getState().editingTaskId).toBeNull();
  });
  it('picks up a scheduled row after a longer stationary press without opening the editor', () => {
    render(<View />);
    const row = screen.getByText(task.title).closest('.paper-day-row, .paper-list-row')!;
    fireEvent.pointerDown(row, pointer); wait(SCHEDULED_PICKUP_MS);
    fireEvent.pointerUp(row, pointer); fireEvent.click(row); wait(450);
    expect(useCarryStore.getState().carried?.taskId).toBe(task.id);
    expect(View === DayListView ? useTaskStore.getState().daySubMode : useTaskStore.getState().weekSubMode).toBe('timeline');
    expect(useTaskStore.getState().editingTaskId).toBeNull();
    expect(useDragHandoffStore.getState().handoff).toBeNull();
  });
  it('keeps the list ready for dragging on a long press', () => {
    render(<View />); const row = screen.getByText(task.title).closest('.paper-day-row, .paper-list-row')!;
    fireEvent.pointerDown(row, pointer); wait(SCHEDULED_PICKUP_MS - 1); expect(useCarryStore.getState().carried).toBeNull();
    fireEvent.pointerMove(window, moved); expect(useDragHandoffStore.getState().handoff?.taskId).toBe(task.id);
  });
});

describe('Space tutorial gestures', () => {
  const guide = useTutorialStore.getState;
  const originalGuide = guide();
  beforeEach(() => useTutorialStore.setState({ key: null, lessons: startLessons() }));
  afterEach(() => useTutorialStore.setState(originalGuide));

  function lessonRow(compact: boolean) {
    const item = spaceLessons(guide().lessons)[0];
    render(<LibraryItem item={item} compact={compact} isMobile showDetails={false} onEdit={vi.fn()} />);
    return screen.getByRole('button', { name: /^Stretch a task/ });
  }

  it.each([false, true])('completes on the second tap without expanding the note (compact %s)', compact => {
    const row = lessonRow(compact);
    fireEvent.pointerDown(row, pointer); fireEvent.pointerUp(window, pointer);
    wait(100);
    expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(guide().lessons?.finished).toEqual([]);
    const second = { ...pointer, pointerId: 2 };
    fireEvent.pointerDown(row, second); fireEvent.pointerUp(window, second);
    expect(guide().lessons?.finished).toEqual(['lesson:resize']);
    wait(350);
    expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(useCarryStore.getState().carried).toBeNull();
    expect(useTaskStore.getState().tasks).toEqual([task]);
  });

  it('keeps single-tap reading and long-press placement separate from completion', () => {
    const row = lessonRow(false);
    fireEvent.pointerDown(row, pointer); fireEvent.pointerUp(window, pointer);
    wait(300);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    fireEvent.pointerDown(row, pointer); wait(SCHEDULED_PICKUP_MS + 10); fireEvent.pointerUp(window, pointer);
    expect(useCarryStore.getState().carried?.libraryItemId).toBe('lesson:resize');
    expect(guide().lessons?.finished).toEqual([]);
  });
});

describe('Library and Limbo shared drag source', () => {
  function Source({ tap, hold }: { tap: () => void; hold: () => void }) {
    const { onPointerDown } = useScheduleSourceDrag({ item: { id: task.id, title: task.title, duration: 30 }, onTap: tap, onHold: hold, pickUpForDrop: vi.fn() });
    return <button onPointerDown={onPointerDown}>Source</button>;
  }
  it('cancels a swipe, even if the finger remains down afterwards', () => {
    const tap = vi.fn(), hold = vi.fn(); render(<Source tap={tap} hold={hold}/>);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Source' }), pointer); wait(200); fireEvent.pointerMove(window, moved); wait(1200); fireEvent.pointerUp(window, moved);
    expect(tap).not.toHaveBeenCalled(); expect(hold).not.toHaveBeenCalled();
  });
  it('retains a tap and a deliberate longer hold', () => {
    const tap = vi.fn(), hold = vi.fn(); render(<Source tap={tap} hold={hold}/>); const source = screen.getByRole('button', { name: 'Source' });
    fireEvent.pointerDown(source, pointer); wait(50); fireEvent.pointerUp(window, pointer); expect(tap).toHaveBeenCalledTimes(1);
    fireEvent.pointerDown(source, pointer); wait(SCHEDULED_PICKUP_MS + 1); fireEvent.pointerUp(window, pointer); expect(hold).toHaveBeenCalledTimes(1); expect(tap).toHaveBeenCalledTimes(1);
  });
});

describe('Day list layout', () => {
  it('keeps the list and shared schedule date in sync through day changes', () => {
    render(<DayListView />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Next day' })[0]);
    expect(useTaskStore.getState().currentDate).toBe('2026-10-11');
    expect(screen.getByText('Nothing scheduled')).toBeVisible();
    fireEvent.click(screen.getAllByRole('button', { name: 'Previous day' })[0]);
    expect(useTaskStore.getState().currentDate).toBe(task.date);
    expect(screen.getByText(task.title)).toBeInTheDocument();
  });

  it('shows the actual repeat rule alongside the title and preserves the timeline shortcut', () => {
    useTaskStore.setState({ tasks: [{ ...task, type: 'recurring', recurrence: { type: 'weekly', days: [6] }, duration: 60 }] });
    render(<DayListView />);
    const row = screen.getByText(task.title).closest('.paper-day-row');
    expect(row).toHaveTextContent('Every Saturday');
    expect(row).toHaveTextContent('60m');
    fireEvent.click(screen.getByRole('button', { name: '9 AM' }));
    expect(useTaskStore.getState()).toMatchObject({ daySubMode: 'timeline', showListReturn: true });
  });

  it('can insert between scheduled rows without changing the existing tasks', () => {
    const later = { ...task, id: 'later', time: '10:15', title: 'Later' };
    const addTask = vi.fn(() => 'inserted');
    useTaskStore.setState({ tasks: [task, later], addTask });
    render(<DayListView />);
    fireEvent.click(screen.getByRole('button', { name: 'Insert task in 45m gap' }));
    expect(addTask).toHaveBeenCalledWith(expect.objectContaining({ date: task.date, time: '09:30', duration: 45 }));
    expect(useTaskStore.getState().daySubMode).toBe('timeline');
    wait(60);
    expect(useTaskStore.getState().editingTaskId).toBe('inserted');
  });

  it('carries a dropped Space item into the grid without scheduling at an assumed time', () => {
    const item = { id: 'sample-clay', title: 'Order clay', defaultDuration: 15, note: '', category: '', isUrgent: false,
      isImportant: false, dueDate: null, subtasks: [], createdAt: task.createdAt };
    const {container} = render(<><DayListView /><LibraryItem item={item} compact isMobile={false} showDetails={false} onEdit={vi.fn()} /></>);
    const originalHit = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
    Object.defineProperty(document, 'elementFromPoint', { configurable:true, value: () => container.querySelector('[data-day-agenda]') });
    try {
      fireEvent.pointerDown(screen.getByText('Order clay'), { ...pointer, pointerType:'mouse' });
      fireEvent.pointerMove(window, { ...moved, pointerType:'mouse' });
      expect(screen.getByText('Drop to choose a time')).toBeVisible();
      fireEvent.pointerUp(window, { ...moved, pointerType:'mouse' });
      expect(useCarryStore.getState().carried?.libraryItemId).toBe(item.id);
      expect(useTaskStore.getState()).toMatchObject({ daySubMode: 'timeline', showListReturn: true, tasks: [task] });
    } finally {
      if (originalHit) Object.defineProperty(document,'elementFromPoint',originalHit);
      else Reflect.deleteProperty(document, 'elementFromPoint');
    }
  });
});

describe('mobile Space swipes and pickup', () => {
  const originalLibrary = useLibraryStore.getState();
  const item = { id: 'swipe', title: 'Pick up clay', note: '', defaultDuration: 30, createdAt: task.createdAt,
    category: '', isUrgent: false, isImportant: false, dueDate: '2026-10-11', subtasks: [] };
  const edit = vi.fn();
  const pulse = vi.fn();
  beforeEach(() => {
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
    vi.spyOn(haptics, 'taskHaptic').mockImplementation(pulse);
    edit.mockClear(); pulse.mockClear();
    useLibraryStore.setState({ items: [item], panelOpen: true, hideAvailable: true });
    useTaskStore.setState({ viewMode: 'week' });
  });
  afterEach(() => { cleanup(); useLibraryStore.setState(originalLibrary); });
  function setup() {
    render(<LibraryItem item={item} isMobile showDetails={false} onEdit={edit} />);
    const row = screen.getByText(item.title).closest<HTMLElement>('[data-library-row]')!;
    const start = { ...pointer, clientX: 180 };
    const point = (dx: number, dy: number) => ({ ...start, clientX: 180 + dx, clientY: 200 + dy });
    fireEvent.pointerDown(row, start);
    fireEvent.touchStart(row, { touches: [start] });
    return {
      row,
      move(dx: number, dy = 0) {
        const p = point(dx, dy);
        const native = fireEvent.touchMove(row, { touches: [p] });
        fireEvent.pointerMove(window, p);
        return native;
      },
      finish(dx: number, dy = 0) {
        const p = point(dx, dy);
        fireEvent.pointerUp(window, p);
        fireEvent.touchEnd(row, { touches: [], changedTouches: [p] });
      },
    };
  }
  it('schedules only on release and ticks once even if the finger changes its mind', () => {
    const g = setup();
    expect(g.move(88)).toBe(false);
    expect(screen.getByText('Schedule')).toHaveAttribute('data-ready', 'true');
    g.move(50); g.move(99);
    wait(1350);
    expect(pulse.mock.calls).toEqual([['threshold']]);
    expect(useCarryStore.getState().carried).toBeNull();
    g.finish(99);
    expect(pulse.mock.calls).toEqual([['threshold'], ['pickup']]);
    expect(useCarryStore.getState().carried?.libraryItemId).toBe(item.id);
    expect(useTaskStore.getState()).toMatchObject({ viewMode: 'day', daySubMode: 'timeline', tasks: [task] });
    expect(useLibraryStore.getState()).toMatchObject({ panelOpen: false, items: [item] });
    expect(edit).not.toHaveBeenCalled();
  });
  it('offers Later, enforces the due date, and undoes only the deferral', () => {
    const g = setup();
    g.move(-105);
    expect(screen.getByText('Later')).toBeInTheDocument();
    g.finish(-105);
    expect(useLibraryStore.getState().items[0].hiddenUntil).toBeUndefined();
    expect(screen.getByRole('menuitem', { name: /Next week/ })).toBeDisabled();
    expect(screen.getByRole('menuitem', { name: /Choose date/ })).toBeEnabled();
    fireEvent.click(screen.getByRole('menuitem', { name: /Tomorrow/ }));
    expect(useLibraryStore.getState().items[0]).toMatchObject({ hiddenUntil: '2026-10-11', dueDate: item.dueDate });
    const notice = toast.getToasts().at(-1);
    const action = notice && 'action' in notice ? notice.action : null;
    if (!action || typeof action !== 'object' || !('onClick' in action)) throw new Error('No undo');
    expect(action.label).toBe('Undo');
    act(() => {
      useLibraryStore.getState().updateItem(item.id, { title: 'Changed' });
      action.onClick({} as React.MouseEvent<HTMLButtonElement>);
    });
    expect(useLibraryStore.getState().items[0]).toEqual({ ...item, title: 'Changed' });
    expect(useCarryStore.getState().carried).toBeNull();
  });
  it.each(['short','vertical','diagonal','reversal','cancel','second finger','blur'])('keeps a %s gesture harmless', reason => {
    const g = setup();
    if (reason === 'vertical' || reason === 'diagonal') {
      expect(g.move(reason === 'diagonal' ? 18 : 3, 20)).toBe(true);
    }
    g.move(reason === 'short' ? 35 : 100);
    if (reason === 'cancel') fireEvent.pointerCancel(window, pointer);
    if (reason === 'second finger') fireEvent.touchStart(window, { touches: [pointer, moved] });
    if (reason === 'blur') fireEvent.blur(window);
    if (reason === 'reversal') g.move(-97);
    g.finish(reason === 'short' ? 35 : reason === 'reversal' ? -97 : 100);
    wait(1600);
    expect(edit).not.toHaveBeenCalled();
    expect(useCarryStore.getState().carried).toBeNull();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(useLibraryStore.getState()).toMatchObject({ panelOpen: true, items: [item] });
    expect(g.row.style.transform).toBe('');
    expect(g.row).not.toHaveAttribute('data-task-press-ready');
  });
  it('fades while stationary and picks up before the finger lifts', () => {
    const g = setup();
    wait(299);
    expect(g.row).not.toHaveAttribute('data-task-press-ready');
    wait(1);
    expect(g.row).toHaveAttribute('data-task-press-ready', 'true');
    expect(g.row.style.getPropertyValue('--pickup-fade')).toBe('900ms');
    wait(899);
    expect(useCarryStore.getState().carried).toBeNull();
    wait(1);
    expect(useCarryStore.getState().carried?.taskId).toBe(item.id);
    expect(g.row).toHaveAttribute('data-space-carried');
    expect(pulse.mock.calls).toEqual([['ready'], ['pickup']]);
    g.finish(0);
    act(() => useCarryStore.getState().cancel());
    expect(g.row).not.toHaveAttribute('data-space-carried');
    expect(edit).not.toHaveBeenCalled();
  });
  it('clears the fade when a rested finger drags instead of swiping', () => {
    const g = setup();
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => g.row });
    try {
      wait(600);
      g.move(96);
      expect(g.row).not.toHaveAttribute('data-task-press-ready');
      expect(screen.queryByText('Schedule')).toBeNull();
      wait(1000);
      fireEvent.pointerCancel(window, pointer);
      expect(useCarryStore.getState().carried).toBeNull();
      expect(pulse.mock.calls).toEqual([['ready']]);
    } finally {
      Reflect.deleteProperty(document, 'elementFromPoint');
    }
  });
});

describe('mobile Week corner ownership', () => {
  it.each(['resize', 'scroll', 'swipe'])('keeps a %s on a corner separate from other gestures', mode => {
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
    useTaskStore.setState({ viewMode: 'week', weekSubMode: 'timeline', tasks: [{ ...task, duration: 120 }] });
    const { container } = render(<WeekView />);
    const corner = container.querySelector<HTMLElement>('[data-task-id="press-task"] [data-resize-corner="bottom"]')!;
    expect(corner).toBeInTheDocument();
    const grid = container.querySelector<HTMLElement>('.paper-timeline-scroll > div')!;
    const first = container.querySelector('[data-column-date]')!.getAttribute('data-column-date');
    const move = (x: number, y: number) => fireEvent.touchMove(corner, { touches: [{ clientX: x, clientY: y }] });
    fireEvent.touchStart(corner, { touches: [pointer] });
    wait(mode === 'resize' ? 310 : 80);
    if (mode === 'resize') expect(move(104, 203)).toBe(false);
    if (mode === 'scroll') expect(move(102, 218)).toBe(true);
    expect(move(189, 240)).toBe(mode !== 'resize');
    expect(grid.style.transform === 'none').toBe(mode !== 'swipe');
    fireEvent.touchEnd(corner, { touches: [], changedTouches: [{ clientX: 189, clientY: 240 }] });
    const next = container.querySelector('[data-column-date]')!.getAttribute('data-column-date');
    expect(first !== next).toBe(mode === 'swipe');
    if (mode === 'resize') expect(useTaskStore.getState().tasks[0].duration).toBeGreaterThan(120);
    else expect(useTaskStore.getState().tasks[0].duration).toBe(120);
  });
});
