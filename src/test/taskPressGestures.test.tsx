import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TimelineTaskBlock } from '@/components/TimelineTaskBlock';
import { DayListView } from '@/components/DayListView';
import { WeekListView } from '@/components/WeekListView';
import { useScheduleSourceDrag } from '@/hooks/useScheduleSourceDrag';
import { useCarryStore } from '@/store/carryStore';
import { useScheduledDragStore } from '@/store/scheduledDragStore';
import { useDragHandoffStore } from '@/store/dragHandoffStore';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useTimezoneStore } from '@/store/timezoneStore';
import { TOUCH_DRAG_HOLD_MS, TOUCH_CARRY_HOLD_MS } from '@/lib/taskPress';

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
  const { container } = render(<TimelineTaskBlock task={task} top={100} height={60} isActive={false} isLocked={false} showUnlinkedOutline={false} isResizingThis={false} showTimeLabels nowMinutes={0} resizePreview={null} didDragRef={{ current: false }} dragOffsetRef={{ current: 0 }} completeTask={vi.fn()} handleTaskClick={edit} handleResizeStart={vi.fn()} setDragMsg={vi.fn()} formatDuration={(m) => `${m}m`} hourHeight={60} startHour={6} />);
  const block = container.querySelector('[data-task-block]')!;
  return { block, edit };
}

describe('timeline touch intent', () => {
  it.each([30, 400])('cancels a swipe at %sms permanently, even after pausing on the task', delay => {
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
    expect(useCarryStore.getState().carried).toBeNull();
    fireEvent.pointerCancel(window, moved);
    expect(useScheduledDragStore.getState().active).toBe(false);
  });
  it('keeps persistent carry after one second of stillness', () => {
    const { block, edit } = timeline();
    fireEvent.pointerDown(block, pointer); wait(TOUCH_CARRY_HOLD_MS - 30);
    expect(useCarryStore.getState().carried).toBeNull(); wait(80);
    expect(useCarryStore.getState().carried?.taskId).toBe(task.id);
    fireEvent.pointerUp(window, pointer); wait(300); expect(edit).not.toHaveBeenCalled();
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
    fireEvent.pointerDown(row, pointer); wait(400); fireEvent.pointerMove(window, moved); wait(1200); fireEvent.pointerUp(window, moved); fireEvent.click(title); wait(400);
    expect(useCarryStore.getState().carried).toBeNull(); expect(useDragHandoffStore.getState().handoff).toBeNull(); expect(useTaskStore.getState().editingTaskId).toBeNull();
  });
  it('keeps deliberate long hold', () => {
    render(<View />); const row = screen.getByText(task.title).closest('.paper-day-row, .paper-list-row')!;
    fireEvent.pointerDown(row, pointer); wait(TOUCH_CARRY_HOLD_MS + 10); expect(useCarryStore.getState().carried?.taskId).toBe(task.id);
  });
});

describe('Library and Limbo shared drag source', () => {
  function Source({ tap, hold }: { tap: () => void; hold: () => void }) {
    const { onPointerDown } = useScheduleSourceDrag({ item: { id: task.id, title: task.title, duration: 30 }, onTap: tap, onHold: hold, pickUpForDrop: vi.fn() });
    return <button onPointerDown={onPointerDown}>Source</button>;
  }
  it('cancels a swipe, even if the finger remains down afterwards', () => {
    const tap = vi.fn(), hold = vi.fn(); render(<Source tap={tap} hold={hold}/>);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Source' }), pointer); wait(400); fireEvent.pointerMove(window, moved); wait(1200); fireEvent.pointerUp(window, moved);
    expect(tap).not.toHaveBeenCalled(); expect(hold).not.toHaveBeenCalled();
  });
  it('retains a tap and a deliberate longer hold', () => {
    const tap = vi.fn(), hold = vi.fn(); render(<Source tap={tap} hold={hold}/>); const source = screen.getByRole('button', { name: 'Source' });
    fireEvent.pointerDown(source, pointer); wait(50); fireEvent.pointerUp(window, pointer); expect(tap).toHaveBeenCalledTimes(1);
    fireEvent.pointerDown(source, pointer); wait(TOUCH_CARRY_HOLD_MS + 1); fireEvent.pointerUp(window, pointer); expect(hold).toHaveBeenCalledTimes(1); expect(tap).toHaveBeenCalledTimes(1);
  });
});
