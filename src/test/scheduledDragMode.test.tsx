import { useCarryStore } from '@/store/carryStore';
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TimelineColumn } from '@/components/TimelineColumn';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useScheduledDragStore } from '@/store/scheduledDragStore';
import { useTimezoneStore } from '@/store/timezoneStore';

vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: {
  getSession: async () => ({ data: { session: null } }),
  onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
} } }));
const date = '2026-04-02';
const base: Task = { id: 'parent', title: 'Recurring probe', date: '2026-04-01', time: '09:00',
  duration: 30, priority: 0, originalPriority: 0, completed: false, createdAt: '2026-04-01T00:00:00Z',
  moveCount: 0, type: 'recurring', recurrence: { type: 'daily' }, linked: true, linkedGroupId: 'series', seriesId: 'series' };
const initial = useTaskStore.getState();
// The fixture renders one pixel per minute, with the grab ten minutes into the block.
const nineAM = (9 - initial.dayStartHour) * 60;
const tenAMGrab = nineAM + 60 + 10;
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-04-02T12:00:00Z'));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('PointerEvent', MouseEvent);
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => null });
  useTimezoneStore.setState({ mobilityMode: 'normal' });
  useScheduledDragStore.getState().cancel();
  useTaskStore.setState({ tasks: [base, { ...base, id: 'occurrence', date, isRecurrenceInstance: true,
    recurrenceParentId: 'parent' }, { ...base, id: 'next', date: '2026-04-03', isRecurrenceInstance: true,
    recurrenceParentId: 'parent' }] });
});
afterEach(() => { cleanup(); useCarryStore.getState().cancel(); useTaskStore.setState(initial); useScheduledDragStore.getState().cancel(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); delete (document as any).elementFromPoint; });
function setup() {
  function Timeline() { const tasks = useTaskStore(s => s.tasks); return <TimelineColumn date={date}
    tasks={tasks.filter(t => t.date === date)} nowMinutes={0} isToday={false} hourHeight={60} />; }
  const view = render(<Timeline />);
  const column = view.container.querySelector('[data-timeline-column]')!;
  const block = view.container.querySelector('[data-task-block]')!;
  vi.spyOn(column, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 300, top: 0, bottom: 1440, width: 300, height: 1440, x: 0, y: 0, toJSON() {} });
  vi.spyOn(block, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 300, top: nineAM, bottom: nineAM + 30, width: 300, height: 30, x: 0, y: nineAM, toJSON() {} });
  fireEvent.pointerDown(block, { clientX: 100, clientY: nineAM + 10, button: 0 });
  act(() => vi.advanceTimersByTime(300));
  return view;
}
const move = (x: number, modifiers = {}) => fireEvent.pointerMove(window, { clientX: x, clientY: tenAMGrab, ...modifiers });
const drop = (modifiers = {}) => fireEvent.pointerUp(window, { clientX: 100, clientY: tenAMGrab, ...modifiers });

it('defaults a linked drag to moving only this occurrence; the rest of the series and vacated slot survive', () => {
  setup();
  expect(useScheduledDragStore.getState().unlinkMode).toBe(true);
  move(100);
  expect(screen.getByText('move this only')).toBeInTheDocument();
  drop();
  expect(useTaskStore.getState().tasks.find(t => t.id === 'occurrence')).toMatchObject({ time: '10:00', linked: false, detachedFromSeries: true, type: 'one-time' });
  expect(useTaskStore.getState().tasks.find(t => t.id === 'next')).toMatchObject({ time: '09:00', linked: true });
  expect(useTaskStore.getState().tasks.find(t => t.id === 'parent')?.recurrenceExceptions).toContain(date);
  act(() => useTaskStore.getState().generateRecurringInstances(date, '2026-04-04'));
  expect(useTaskStore.getState().tasks.filter(t => t.date === date)).toHaveLength(1);
});

it('opts into moving the linked series with Shift only', () => {
  setup(); move(285);
  expect(useScheduledDragStore.getState().unlinkMode).toBe(true);
  move(100, { shiftKey: true });
  expect(useScheduledDragStore.getState().unlinkMode).toBe(false);
  expect(screen.getByText('move linked')).toBeInTheDocument();
  drop({ shiftKey: true });
  expect(useTaskStore.getState().tasks.every(t => t.time === '10:00' && t.linked)).toBe(true);
});

it('returns to single-occurrence mode when Shift is released', () => {
  setup(); move(285, { shiftKey: true }); move(100);
  expect(useScheduledDragStore.getState().unlinkMode).toBe(true);
  drop();
  expect(useTaskStore.getState().tasks.find(t => t.id === 'next')?.time).toBe('09:00');
});

it('cancels without detaching or changing a task', () => {
  setup(); move(100); const before = useTaskStore.getState().tasks;
  fireEvent.pointerCancel(window);
  expect(useTaskStore.getState().tasks).toBe(before);
  expect(useScheduledDragStore.getState().active).toBe(false);
});

it('copies only with Option, never from the right edge alone', () => {
  useTaskStore.setState({ tasks: [{ ...base, id: 'plain', date, type: 'one-time', recurrence: undefined,
    linked: false, linkedGroupId: undefined, seriesId: undefined }] });
  setup(); move(285);
  expect(useScheduledDragStore.getState().copyMode).toBe(false);
  move(100, { altKey: true });
  expect(useScheduledDragStore.getState().copyMode).toBe(true);
  expect(useScheduledDragStore.getState().unlinkMode).toBe(false);
  drop({ altKey: true });
  expect(useTaskStore.getState().tasks).toHaveLength(2);
  expect(useTaskStore.getState().tasks.map(t => t.time).sort()).toEqual(['09:00', '10:00']);
});

it('shows one snapped task and commits the time shown on release', () => {
  useTaskStore.setState({ tasks: [{ ...base, id: 'plain', date, type: 'one-time', title: 'Edit interview',
    linked: false, recurrence: undefined, linkedGroupId: undefined, seriesId: undefined }] });
  const { container } = setup();
  const drag = (clientY: number) => fireEvent.pointerMove(window, { clientX: 100, clientY });
  drag(tenAMGrab + 4);
  const preview = container.querySelector<HTMLElement>('[data-scheduled-drag-fragment]')!;
  expect(container.querySelectorAll('[data-scheduled-drag-fragment]')).toHaveLength(1);
  expect(container.querySelector('[data-task-id="plain"]')).toHaveAttribute('aria-hidden', 'true');
  expect(container.querySelector('.drag-destination')).toBeNull();
  expect(preview).toHaveTextContent('Edit interview');
  expect(preview).toHaveTextContent('10:00 AM');
  expect(preview.style.translate).toBeFalsy();
  const top = parseFloat(preview.style.top);
  drag(tenAMGrab + 10);
  expect(preview).toHaveTextContent('10:15 AM');
  expect(parseFloat(preview.style.top) - top).toBe(15);
  expect(useTaskStore.getState().tasks[0].time).toBe('09:00');
  fireEvent.pointerUp(window, { clientX: 100, clientY: tenAMGrab + 10 });
  expect(useTaskStore.getState().tasks[0].time).toBe('10:15');
  expect(container.querySelector('[data-scheduled-drag-fragment]')).toBeNull();
  expect(container.querySelector('[data-task-id="plain"]')).not.toHaveAttribute('aria-hidden');
});

it.each([false, true])('places an editor pickup without changing other repeats (copy %s)', copy => {
  const { container } = setup();
  fireEvent.pointerCancel(window);
  const column = container.querySelector('[data-timeline-column]')!;
  act(() => useCarryStore.getState().pickup({
    taskId: copy ? 'copy:occurrence' : 'occurrence', copySourceId: copy ? 'occurrence' : undefined,
    title: base.title, duration: 30, fromDate: date, fromTime: '09:00', pickedUpAt: Date.now(),
  }));
  const point = { clientX: 100, clientY: nineAM + 60 };
  fireEvent.pointerDown(column, point);
  fireEvent.pointerUp(column, point);
  const tasks = useTaskStore.getState().tasks;
  expect(tasks).toHaveLength(copy ? 4 : 3);
  expect(tasks.find(t => t.id === 'next')).toMatchObject({ linked: true, time: '09:00' });
  expect(tasks.find(t => t.id === 'occurrence')?.time).toBe(copy ? '09:00' : '10:00');
  expect(tasks.find(t => t.time === '10:00')).toMatchObject({ type: 'one-time', title: base.title });
  expect(useCarryStore.getState().carried).toBeNull();
});

it.each([false, true])('moving the first repeat preserves the schedule and end date (generated %s)', generated => {
  useTaskStore.setState({ tasks: [{ ...base, date, recurrence: { type: 'daily', end: { on: '2026-04-05', after: 4 } } }] });
  if (generated) useTaskStore.getState().generateRecurringInstances(date, '2026-04-04');
  setup();
  move(100);
  drop();
  act(() => useTaskStore.getState().generateRecurringInstances(date, '2026-04-10'));
  const tasks = useTaskStore.getState().tasks;
  expect(tasks.map(t => [t.date, t.time])).toEqual([
    [date, '10:00'], ['2026-04-03', '09:00'], ['2026-04-04', '09:00'], ['2026-04-05', '09:00'],
  ]);
  expect(tasks[0]).toMatchObject({ id: 'parent', detachedFromSeries: true });
  expect(tasks[1].recurrence?.end).toEqual({ on: '2026-04-05', after: 3 });
  expect(tasks.slice(2).every(t => t.recurrenceParentId === tasks[1].id)).toBe(true);
});
