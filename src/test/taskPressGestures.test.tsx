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
import { SCHEDULED_PICKUP_MS, TOUCH_DRAG_HOLD_MS, TOUCH_CARRY_HOLD_MS } from '@/lib/taskPress';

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
    fireEvent.pointerDown(block, pointer); wait(1200);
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
    fireEvent.pointerDown(row, pointer); wait(TOUCH_CARRY_HOLD_MS + 10); expect(useCarryStore.getState().carried).toBeNull();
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
    fireEvent.pointerDown(row, pointer); wait(TOUCH_CARRY_HOLD_MS + 10); fireEvent.pointerUp(window, pointer);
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
    fireEvent.pointerDown(source, pointer); wait(TOUCH_CARRY_HOLD_MS + 1); fireEvent.pointerUp(window, pointer); expect(hold).toHaveBeenCalledTimes(1); expect(tap).toHaveBeenCalledTimes(1);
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
