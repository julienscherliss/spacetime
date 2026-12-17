import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LibraryDueDatePrompt, useLibraryDuePrompt } from '@/components/LibraryDueDatePrompt';
import { WaitingRoom } from '@/components/WaitingRoom';
import { LimboPreview } from '@/components/LimboPreview';
import { TaskEditPanel } from '@/components/TaskEditPanel';
import { TimelineColumn } from '@/components/TimelineColumn';
import { useCarryStore } from '@/store/carryStore';
import { useLibraryDragStore } from '@/store/libraryDragStore';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useLibraryStore, libraryFieldsFromTask } from '@/store/libraryStore';
import { scheduleLibraryItem } from '@/lib/scheduleLibraryItem';

vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: {
  getSession: async () => ({ data: { session: null } }),
  onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
} } }));
vi.mock('@/components/LibraryPanel', () => ({ incrementPlaceCount: vi.fn(), getPlaceCount: () => 0 }));
vi.mock('@/utils/auditLog', () => ({ logAudit: vi.fn() }));

const original = useTaskStore.getState();
const library = useLibraryStore.getState();
const task: Task = {
  id: 'transfer', title: 'Outline', description: 'Draft', date: '2026-10-10', time: '18:00', duration: 45,
  type: 'one-time', priority: 0, originalPriority: 0, moveCount: 0, completed: false,
  createdAt: '2026-10-01T00:00:00Z', category: 'work', icon: 'Sun',
  subtasks: [{ id: 'one', title: 'Read', completed: true }],
  attachments: [{ name: 'Brief', type: 'text/plain', url: 'brief.txt' }, { name: 'Docs', type: 'link', url: 'https://example.org' }],
};

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  useTaskStore.setState({ tasks: [task] });
  useLibraryStore.setState({ items: [], categories: [] });
});
afterEach(() => {
  cleanup();
  useTaskStore.setState(original);
  useLibraryStore.setState(library);
  useLibraryDuePrompt.getState().clear();
  vi.unstubAllGlobals();
});

it('leaves a Limbo task active on Escape, then moves it with all shared fields when confirmed', () => {
  useTaskStore.setState({ tasks: [{ ...task, inWaitingRoom: true }] });
  render(<><LimboPreview /><WaitingRoom open onClose={vi.fn()} /><LibraryDueDatePrompt /></>);
  expect(screen.getByRole('region', { name: 'Limbo preview' })).toBeInTheDocument();
  const moveToLibrary = () => {
    fireEvent.keyDown(screen.getByRole('button', { name: 'Actions for Outline' }), { key: 'Enter' });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move to Library' }));
  };
  moveToLibrary();
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.getByRole('region', { name: 'Limbo preview' })).toBeInTheDocument();
  expect(useTaskStore.getState().tasks[0]).toEqual({ ...task, inWaitingRoom: true });
  expect(useLibraryStore.getState().items).toHaveLength(0);
  moveToLibrary();
  act(() => original.updateTask(task.id, { description: 'Updated' }));
  fireEvent.click(screen.getByRole('button', { name: 'None' }));
  expect(screen.queryByRole('region', { name: 'Limbo preview' })).toBeNull();
  expect(useTaskStore.getState().tasks[0].archiveReason).toBe('deleted');
  expect(useLibraryStore.getState().items).toMatchObject([{
    title: task.title, note: 'Updated', dueDate: null, defaultDuration: 45, category: task.category,
    icon: task.icon, attachments: task.attachments, subtasks: task.subtasks,
  }]);
});

it('keeps a picked-up task in Limbo until it is rescheduled', () => {
  useTaskStore.setState({ tasks: [{ ...task, inWaitingRoom: true }] });
  vi.useFakeTimers();
  try {
    render(<LimboPreview />);
    const row = screen.getByRole('button', { name: 'Pick up Outline, 45m' });
    fireEvent.click(row);
    expect(useCarryStore.getState().carried).toMatchObject({ taskId: task.id, fromWaitingRoom: true });
    expect(row).toHaveAttribute('aria-pressed', 'true');
    act(() => useCarryStore.getState().cancel());
    expect(row).toHaveAttribute('aria-pressed', 'false');
    act(() => useTaskStore.getState().updateTask(task.id, { date: '2026-10-11', time: '14:00' }));
    expect(screen.queryByRole('region', { name: 'Limbo preview' })).toBeNull();
  } finally {
    cleanup();
    useCarryStore.getState().cancel();
    vi.useRealTimers();
  }
});

it('previews a Limbo drag, leaves it in Limbo on cancellation, and reschedules it on drop', () => {
  const date = '2026-10-11';
  useTaskStore.setState({ tasks: [{ ...task, inWaitingRoom: true }], dayStartHour: 8, dayEndHour: 19 });
  vi.useFakeTimers();
  vi.stubGlobal('PointerEvent', MouseEvent);
  const lookup = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
  try {
    const view = render(<><LimboPreview /><TimelineColumn date={date} tasks={[]} nowMinutes={0} isToday={false} hourHeight={60} /></>);
    const timeline = view.container.querySelector('[data-timeline-column]')!;
    vi.spyOn(timeline, 'getBoundingClientRect').mockReturnValue(new DOMRect(300, 0, 200, 660));
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: (x: number) => x >= 300 ? timeline : null });
    const row = screen.getByRole('button', { name: 'Pick up Outline, 45m' });
    expect(row).toHaveAttribute('data-due', 'overdue');
    const source = { clientX: 80, clientY: 150, button: 0 };
    const target = { clientX: 350, clientY: 120 };

    fireEvent.pointerDown(row, source);
    fireEvent.pointerMove(window, target);
    expect(useLibraryDragStore.getState()).toMatchObject({ active: true, overSurface: true, item: { id: task.id } });
    fireEvent.pointerCancel(window, target);
    expect(useLibraryDragStore.getState().active).toBe(false);
    expect(useTaskStore.getState().tasks[0].inWaitingRoom).toBe(true);

    fireEvent.pointerDown(row, source);
    fireEvent.pointerMove(window, target);
    fireEvent.pointerUp(window, target);
    act(() => vi.advanceTimersToNextFrame());
    expect(useTaskStore.getState().tasks).toEqual([expect.objectContaining({
      id: task.id, date, time: '10:00', inWaitingRoom: false,
    })]);
    expect(useCarryStore.getState().carried).toBeNull();
    expect(screen.queryByRole('region', { name: 'Limbo preview' })).toBeNull();
  } finally {
    cleanup();
    if (lookup) Object.defineProperty(document, 'elementFromPoint', lookup);
    else Reflect.deleteProperty(document, 'elementFromPoint');
    useCarryStore.getState().cancel();
    vi.useRealTimers();
  }
});

it('retains an unsaved editor draft and legacy attachments after cancelling', () => {
  useTaskStore.setState({ editingTaskId: task.id });
  render(<><TaskEditPanel /><LibraryDueDatePrompt /></>);
  fireEvent.change(screen.getByPlaceholderText('Add details'), { target: { value: 'Editor draft' } });
  fireEvent.click(screen.getByLabelText('Send to Library'));
  expect(useLibraryDuePrompt.getState().pending?.sourceTaskId).toBe(task.id);
  fireEvent.keyDown(window, { key: 'Escape' });
  const saved = useTaskStore.getState().tasks[0];
  expect(saved).toMatchObject({ description: 'Editor draft', attachments: task.attachments, subtasks: task.subtasks });
  expect(saved.archivedAt).toBeFalsy();
  expect(useLibraryStore.getState().items).toHaveLength(0);
});

it('moves a dated task once and preserves the full record on drop back to the timeline', () => {
  const onCommit = vi.fn();
  const request = { ...libraryFieldsFromTask(task), sourceTaskId: task.id, dueDate: '2026-10-12', onCommit };
  useLibraryDuePrompt.getState().request(request);
  useLibraryDuePrompt.getState().request(request);
  const [item] = useLibraryStore.getState().items;
  expect(onCommit).toHaveBeenCalledExactlyOnceWith(item.id);
  expect(item).not.toHaveProperty('onCommit');
  expect(item.dueDate).toBe(request.dueDate);
  expect(scheduleLibraryItem(item.id, task.date, '20:00', 45)).toBe(true);
  expect(scheduleLibraryItem(item.id, task.date, '20:00', 45)).toBe(false);
  expect(useTaskStore.getState().tasks[1]).toMatchObject({
    title: task.title, time: '20:00', description: task.description, icon: task.icon,
    category: task.category, dueDate: request.dueDate, subtasks: task.subtasks, attachments: task.attachments,
  });
});

it('leaves the source intact when the destination write fails', () => {
  useLibraryStore.setState({ addFromSchedule: () => { throw new Error('Write failed'); } });
  expect(() => useLibraryDuePrompt.getState().request({
    ...libraryFieldsFromTask(task), sourceTaskId: task.id, dueDate: '2026-10-12',
  })).toThrow('Write failed');
  expect(useTaskStore.getState().tasks).toEqual([task]);
});
