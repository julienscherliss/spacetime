import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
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
  fireEvent.touchStart(edge, { touches: [{ clientY: 100 }] });
  fireEvent.touchMove(window, { touches: [{ clientY: 60 }] });
  expect(block.style.top).toBe('88px');
  expect(block.style.height).toBe('16px');
  fireEvent.touchMove(window, { touches: [{ clientY: 140 }] });
  expect(block.style.top).toBe('96px');
  expect(block.style.height).toBe('24px');
  fireEvent.touchEnd(window);
  expect(useTaskStore.getState().tasks[0]).toMatchObject({ time: '09:00', duration: 45 });
});

it('discards a cancelled touch and preserves the grab gesture on the rest of the task', () => {
  const { block, edge } = renderTasks();
  fireEvent.touchStart(edge, { touches: [{ clientY: 100 }] });
  fireEvent.touchMove(window, { touches: [{ clientY: 70 }] });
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
