import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useLibraryStore } from '@/store/libraryStore';
import { useTaskStore } from '@/store/taskStore';
import { useTutorialStore } from '@/tutorial/tutorialStore';
import { spaceLessons, finishedLessons } from '@/tutorial/spaceLessons';
import { LibraryPanel } from '@/components/LibraryPanel';
import { ScheduleRail } from '@/components/ScheduleRail';
import { scheduleLibraryItem } from '@/lib/scheduleLibraryItem';
import { clearHistory, undo, redo } from '@/lib/undoHistory';

const guide = useTutorialStore.getState;
const library = useLibraryStore.getState;
const initial = { library: library(), tasks: useTaskStore.getState() };
const rows = () => spaceLessons(guide().lessons);
const visible = () => library().getFilteredItems(rows());
const hidden = () => library().getHiddenItems(rows());
const firstDay = new Date(2026, 11, 21, 11);
const account = { id: 'new-user', createdAt: firstDay.toISOString() };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(firstDay);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  useTaskStore.setState({ viewMode: 'day', tasks: [] });
  useLibraryStore.setState({ items: [], panelOpen: false, hideAvailable: false, sortMode: 'due' });
  guide().initialize(account, true);
  clearHistory();
});
afterEach(() => {
  cleanup();
  guide().initialize(null, false);
  useLibraryStore.setState(initial.library);
  useTaskStore.setState(initial.tasks);
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('explains the Day completion gesture only in the two starter lessons', () => {
  for (const lesson of visible()) expect(lesson.note).toContain('Double-click the task in Space or Day to complete it.');
  for (const lesson of hidden()) expect(lesson.note).not.toContain('Double-click');
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' }));
  for (const lesson of visible()) expect(lesson.note).toContain('Double-tap the task in Space or Day to complete it.');
});

it('reveals and retires suggested lessons across the year boundary, with at most two visible', () => {
  expect(visible().map(i => i.dueDate)).toEqual(['2026-12-21', '2026-12-23']);
  expect(hidden().map(i => i.dueDate)).toEqual(['2026-12-27', '2027-01-03', '2027-01-10', '2027-01-17']);
  for (const [day, count, hiddenCount] of [[4, 2, 4], [5, 2, 3], [7, 1, 3], [11, 1, 2],
    [18, 1, 1], [25, 1, 0], [31, 1, 0], [32, 0, 0]]) {
    vi.setSystemTime(new Date(2026, 11, 20 + day, 0, 1));
    expect(visible()).toHaveLength(count);
    expect(hidden()).toHaveLength(hiddenCount);
  }
  expect(finishedLessons(guide().lessons)).toBe(true);
  guide().toggleLessons();
  expect(visible()).toHaveLength(2);
  expect(library().items).toEqual([]);
  expect(useTaskStore.getState().tasks).toEqual([]);
});

it('persists reveals and checkoffs per account, including after the calendar guide finishes', () => {
  const later = hidden()[0];
  guide().revealLesson(later.id);
  guide().finishLesson(visible()[0].id);
  guide().skipPractice();
  guide().scheduledFromSpace(false);
  guide().plannedTomorrow();
  guide().initialize({ id: 'second', createdAt: account.createdAt }, true);
  expect(hidden()).toHaveLength(4);
  expect(visible()[0].title).toBe('Stretch a task');
  guide().initialize(account, false);
  expect(guide().active).toBe(false);
  expect(visible().map(i => i.title)).toEqual(['Try a Focus session', later.title]);
  expect(hidden()).toHaveLength(3);
  guide().toggleLessons();
  expect(rows()).toHaveLength(0);
  guide().toggleLessons();
  expect(rows()).toHaveLength(5);
  for (const row of rows()) guide().finishLesson(row.id);
  expect(finishedLessons(guide().lessons)).toBe(true);
  guide().toggleLessons();
  expect(rows()).toHaveLength(6);
});

it('keeps Space lessons independent from Skip and leaves existing accounts alone until opt-in', () => {
  guide().dismiss();
  guide().initialize(account, true);
  expect(guide().active).toBe(false);
  expect(visible()).toHaveLength(2);
  guide().toggleLessons();
  guide().reset();
  expect(guide().active).toBe(true);
  expect(rows()).toEqual([]);
  guide().initialize({ ...account, id: 'populated' }, false);
  expect(rows()).toEqual([]);
  guide().initialize({ id: 'existing', createdAt: '2026-01-01' }, true);
  expect(rows()).toEqual([]);
  guide().toggleLessons();
  expect(visible()).toHaveLength(2);
  expect(guide().active).toBe(false);
});

it('shows instructions and honors Show now beyond the 10-day horizon in Space and its preview', async () => {
  useLibraryStore.setState({ panelOpen: true, sidebarMode: true, dueHorizon: '10d' });
  render(<LibraryPanel />);
  fireEvent.click(screen.getByRole('button', { name: 'Stretch a task' }));
  await waitFor(() => expect(screen.getByText(/Pull its right edge/)).toBeVisible());
  expect(screen.queryByText('Give a project a tag')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Hidden tasks (4)' }));
  const row = screen.getByText('Give a project a tag').closest('li')!;
  fireEvent.click(within(row).getByText('Give a project a tag'));
  expect(row).toHaveTextContent('//Film or #Film');
  fireEvent.click(within(row).getByText('Show now'));
  expect(screen.getByRole('button', { name: 'Hidden tasks (3)' })).toBeVisible();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Give a project a tag' })).toBeVisible());
  act(() => library().setPanelOpen(false));
  const noop = () => {};
  render(<ScheduleRail start="2026-12-21" next={noop} previous={noop} today={noop} />);
  const rail = within(screen.getByRole('region', { name: 'Space preview' }));
  expect(rail.getByText('Give a project a tag')).toBeVisible();
  expect(library().dueHorizon).toBe('10d');
  act(() => library().setPanelOpen(true));
  fireEvent.click(screen.getByRole('button', { name: 'Complete Give a project a tag' }));
  expect(rows()).toHaveLength(5);
  expect(library().items).toEqual([]);
  act(() => library().setFilter({ category: 'work' }));
  expect(screen.queryByRole('region', { name: 'Hidden tasks' })).toBeNull();
});

it('completes an early lesson from Hidden without scheduling it or revealing other lessons', () => {
  useLibraryStore.setState({ panelOpen: true, sidebarMode: true });
  render(<LibraryPanel />);
  fireEvent.click(screen.getByRole('button', { name: 'Hidden tasks (4)' }));
  const title = screen.getByRole('button', { name: 'Give a project a tag' });
  fireEvent.click(title, { detail: 1 });
  fireEvent.click(title, { detail: 1 });
  expect(guide().lessons?.finished).toEqual(['lesson:tags']);
  expect(hidden()).toHaveLength(3);
  expect(visible()).toHaveLength(2);
  expect(useTaskStore.getState().tasks).toEqual([]);
});

it('restores only the dropped lesson on undo and removes it again on redo', () => {
  guide().skipPractice();
  const [lesson, other] = visible();
  scheduleLibraryItem(lesson.id, '2026-12-21', '10:00', 15);
  guide().finishLesson(other.id);
  expect(undo()).toBe(true);
  expect(guide().step).toBe(2);
  expect(visible().map(row => row.id)).toEqual([lesson.id]);
  expect(guide().placement).toBeNull();
  expect(redo()).toBe(true);
  expect(visible()).toEqual([]);
  expect(guide().step).toBe(3);
  const task = useTaskStore.getState().tasks[0];
  expect(guide().placement?.taskId).toBe(task.id);
  useTaskStore.getState().updateTask(task.id, { duration: 30 });
  undo();
  expect(visible()).toEqual([]);
  expect(useTaskStore.getState().tasks[0].duration).toBe(15);
  vi.setSystemTime(new Date(2027, 0, 31));
  expect(rows()).toEqual([]);
  expect(useTaskStore.getState().tasks[0].archivedAt).toBeFalsy();
});

it('keeps real tasks first in the Space preview and honors filters', () => {
  library().addItem('Pick up film');
  const noop = () => {};
  render(<ScheduleRail start="2026-12-21" next={noop} previous={noop} today={noop} />);
  const rail = within(screen.getByRole('region', { name: 'Space preview' }));
  expect(rail.getAllByRole('button')[1]).toHaveTextContent('Pick up film');
  expect(rail.getByText('Stretch a task')).toBeVisible();
  act(() => library().setFilter({ hasDueDate: false }));
  expect(rail.queryByText('Stretch a task')).toBeNull();
  expect(rail.getByText('Pick up film')).toBeVisible();
});

it('only materializes a visible lesson on an explicit drop, once, without a synthetic deadline', () => {
  guide().skipPractice();
  const [lesson] = visible();
  expect(scheduleLibraryItem(hidden()[0].id, '2026-12-21', '10:00', 15)).toBe(false);
  expect(scheduleLibraryItem(lesson.id, '2026-12-21', '10:00', 15)).toBe(true);
  expect(scheduleLibraryItem(lesson.id, '2026-12-21', '10:00', 15)).toBe(false);
  const tasks = useTaskStore.getState().tasks;
  expect(tasks).toHaveLength(1);
  expect(tasks[0]).toMatchObject({ title: lesson.title, description: lesson.note, time: '10:00' });
  expect(tasks[0].dueDate).toBeUndefined();
  expect(tasks[0].logicalTaskId).not.toBe(lesson.id);
  expect(guide().step).toBe(3);
  expect(visible()).toHaveLength(1);
});
