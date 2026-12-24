import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TOUCH_DRAG_HOLD_MS } from '@/lib/taskPress';
import { TimelineColumn } from '@/components/TimelineColumn';
import { useScheduledDragStore } from '@/store/scheduledDragStore';
import { useTaskStore, type Task } from '@/store/taskStore';

const original = useTaskStore.getState();
const task: Task = {
  id: 'short', date: '2026-12-09', title: 'Take a walk', time: '09:00', duration: 15,
  priority: 0, originalPriority: 0, type: 'one-time', moveCount: 0, completed: false,
  createdAt: '2026-12-09T00:00:00Z',
};

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('PointerEvent', MouseEvent);
});
afterEach(() => {
  cleanup();
  useScheduledDragStore.getState().cancel();
  useTaskStore.setState(original);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function renderTasks(tasks = [task], hourHeight = 32) {
  useTaskStore.setState({ tasks });
  function Timeline() {
    const current = useTaskStore(state => state.tasks);
    return <TimelineColumn date={task.date} tasks={current} nowMinutes={0}
      isToday={false} hourHeight={hourHeight} startHour={6} endHour={22} />;
  }
  const { container } = render(<Timeline />);
  const block = container.querySelector<HTMLElement>('[data-task-id="short"]')!;
  const edge = block.querySelector<HTMLElement>('[data-task-resize]')!;
  return { block, edge };
}

function holdEdge(edge: Element) {
  vi.useFakeTimers();
  fireEvent.touchStart(edge, { touches: [{ clientX: 100, clientY: 100 }] });
  act(() => vi.advanceTimersByTime(TOUCH_DRAG_HOLD_MS));
}

it('shows readiness after a hold but never resizes from a release alone', () => {
  vi.useFakeTimers();
  const { edge } = renderTasks();
  fireEvent.touchStart(edge, { touches: [{ clientX: 100, clientY: 100 }] });
  act(() => vi.advanceTimersByTime(TOUCH_DRAG_HOLD_MS - 1));
  expect(edge).toHaveClass('opacity-0');
  act(() => vi.advanceTimersByTime(1));
  expect(edge).toHaveClass('opacity-100');
  expect(edge.querySelectorAll('[data-resize-corner]')).toHaveLength(2);
  fireEvent.touchEnd(edge, { changedTouches: [{ clientX: 101, clientY: 104 }] });
  expect(edge).toHaveClass('opacity-0');
  expect(useTaskStore.getState().tasks[0]).toEqual(task);
});

it('lets a zoomed-in minimum task grow down from either corner by touch', () => {
  const { edge } = renderTasks([task], 180);
  const top = edge.querySelector('[data-resize-corner="top"]')!;
  holdEdge(top);
  pullEdge(top, 145);
  fireEvent.touchEnd(top);
  expect(useTaskStore.getState().tasks[0]).toMatchObject({ time: '09:00', duration: 30 });
});

it('keeps the same touch target through the 15-minute minimum and back', () => {
  const { block, edge } = renderTasks([{ ...task, duration: 60 }], 60);
  const corner = edge.querySelector('[data-resize-corner="bottom"]')!;
  holdEdge(corner);
  expect(pullEdge(corner, 45)).toBe(false);
  expect(block.style.height).toBe('15px');
  expect(corner.isConnected).toBe(true);
  pullEdge(corner, 70);
  expect(block.style.height).toBe('30px');
  pullEdge(corner, 55);
  fireEvent.touchEnd(corner);
  expect(useTaskStore.getState().tasks[0]).toMatchObject({ time: '09:00', duration: 15 });
  holdEdge(edge);
  expect(pullEdge(edge, 115)).toBe(false);
  fireEvent.touchEnd(edge);
  expect(useTaskStore.getState().tasks[0]).toMatchObject({ time: '09:00', duration: 30 });
});

function pullEdge(edge: Element, clientY: number) {
  return fireEvent.touchMove(edge, { touches: [{ clientX: 100, clientY }] });
}

it.each(['early', 'pinch', 'native scroll'])('abandons a resize on %s movement', reason => {
  vi.useFakeTimers();
  const { edge } = renderTasks([{ ...task, duration: 60 }], 60);
  const corner = edge.querySelector('[data-resize-corner="bottom"]')!;
  const start = { clientX: 100, clientY: 100 };
  fireEvent.touchStart(corner, { touches: [start] });
  if (reason === 'early') expect(pullEdge(corner, 90)).toBe(true);
  if (reason === 'pinch') fireEvent.touchStart(window, { touches: [start, start] });
  act(() => vi.advanceTimersByTime(400));
  if (reason === 'native scroll') fireEvent.touchMove(corner, { cancelable: false, touches: [{ clientX: 100, clientY: 80 }] });
  expect(pullEdge(corner, 55)).toBe(true);
  fireEvent.touchEnd(corner);
  expect(useTaskStore.getState().tasks[0].duration).toBe(60);
});

it('limits the task outline and resize marks to genuine pointer hover', () => {
  const styles = postcss.parse(readFileSync('src/schedule.css', 'utf8'));
  const selectors = ['.paper-grid .paper-block:hover', '[data-task-block]:hover [data-task-resize]'];
  for (const selector of selectors) {
    const matching = [];
    styles.walkRules(rule => {
      if (rule.selectors.includes(selector)) matching.push(rule.parent);
    });
    expect(matching, selector).toHaveLength(1);
    expect(matching[0]).toMatchObject({ name: 'media', params: '(hover: hover) and (pointer: fine)' });
  }
});

it('returns to a plain task after dropping it by touch', () => {
  vi.useFakeTimers();
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    pointerId = 1;
    pointerType = 'touch';
  });
  const { block } = renderTasks([{ ...task, duration: 60 }], 60);
  const column = block.closest<HTMLElement>('[data-timeline-column]')!;
  vi.spyOn(column, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 960));
  vi.spyOn(block, 'getBoundingClientRect').mockReturnValue(new DOMRect(50, 180, 240, 60));
  fireEvent.pointerDown(block, { clientX: 90, clientY: 190 });
  act(() => vi.advanceTimersByTime(350));
  const destination = { clientX: 90, clientY: 250 };
  fireEvent.pointerMove(window, destination);
  fireEvent.pointerUp(window, destination);
  expect(useTaskStore.getState().tasks[0].time).toBe('10:00');
  expect(column.querySelector('[data-scheduled-drag-fragment]')).toBeNull();
  expect(column.querySelector('[data-task-resize]')).toHaveClass('opacity-0');
});

it.each(['end', 'cancel'])('shows the corner marks only during a touch resize until %s', finish => {
  const { edge } = renderTasks([{ ...task, duration: 60 }], 60);
  expect(edge).toHaveClass('opacity-0');
  holdEdge(edge);
  fireEvent.touchMove(window, { touches: [{ clientX: 100, clientY: 115 }] });
  expect(edge).toHaveClass('opacity-100');
  if (finish === 'end') fireEvent.touchEnd(window);
  else fireEvent.touchCancel(window);
  expect(edge).toHaveClass('opacity-0');
  expect(useTaskStore.getState().tasks[0].duration).toBe(finish === 'end' ? 75 : 60);
});

it.each([
  [-16, '08:30', '80px'],
  [16, '09:00', '96px'],
] as const)('extends an eight-pixel task by pulling %i pixels without moving the opposite end', (dy, time, top) => {
  const { block, edge } = renderTasks();
  expect(block.style.height).toBe('8px');
  expect(edge).toHaveClass('cursor-ns-resize');
  fireEvent.pointerDown(edge, { clientY: 100, button: 0 });
  expect(useScheduledDragStore.getState().taskId).toBeNull();
  fireEvent.mouseDown(edge, { clientY: 100 });
  fireEvent.mouseMove(window, { clientY: 100 + dy });
  expect(block.style.top).toBe(top);
  expect(block.style.height).toBe('24px');
  expect(useTaskStore.getState().tasks[0]).toEqual(task);
  fireEvent.mouseUp(window);
  expect(useTaskStore.getState().tasks[0]).toMatchObject({ time, duration: 45, moveCount: 0 });
});

it('reverses around the initial press and respects both neighbors on touch', () => {
  const { block, edge } = renderTasks([task,
    { ...task, id: 'before', time: '08:30' },
    { ...task, id: 'after', time: '09:45' },
  ]);
  holdEdge(edge);
  fireEvent.touchMove(window, { touches: [{ clientX: 100, clientY: 60 }] });
  expect(block.style.top).toBe('88px');
  expect(block.style.height).toBe('16px');
  fireEvent.touchMove(window, { touches: [{ clientX: 100, clientY: 140 }] });
  expect(block.style.top).toBe('96px');
  expect(block.style.height).toBe('24px');
  fireEvent.touchEnd(window);
  expect(useTaskStore.getState().tasks[0]).toMatchObject({ time: '09:00', duration: 45 });
});

it('discards a cancelled touch and preserves the grab gesture on the rest of the task', () => {
  const { block, edge } = renderTasks();
  holdEdge(edge);
  fireEvent.touchMove(window, { touches: [{ clientX: 100, clientY: 70 }] });
  fireEvent.touchCancel(window);
  expect(block.style.height).toBe('8px');
  expect(useTaskStore.getState().tasks[0]).toEqual(task);
  fireEvent.pointerDown(block, { clientY: 100, button: 0 });
  expect(useScheduledDragStore.getState().taskId).toBe(task.id);
  fireEvent.pointerCancel(window);
});

it('keeps corner shortening and middle-edge extension on tall blocks', () => {
  const { edge } = renderTasks([{ ...task, duration: 60 }], 60);
  fireEvent.mouseDown(edge.querySelector('.bottom-0')!, { clientY: 100 });
  fireEvent.mouseMove(window, { clientY: 85 });
  fireEvent.mouseUp(window);
  expect(useTaskStore.getState().tasks[0]).toMatchObject({ time: '09:00', duration: 45 });
  fireEvent.mouseDown(edge, { clientY: 100 });
  fireEvent.mouseMove(window, { clientY: 85 });
  fireEvent.mouseUp(window);
  expect(useTaskStore.getState().tasks[0]).toMatchObject({ time: '08:45', duration: 60 });
});
