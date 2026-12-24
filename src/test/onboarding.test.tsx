import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as platform from '@/utils/nativePlatform';
import { CarryIndicator } from '@/components/CarryIndicator';
import { DayView } from '@/components/DayView';
import { normalizeTaskPreferences, useTaskStore } from '@/store/taskStore';
import { useTimezoneStore } from '@/store/timezoneStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useCarryStore } from '@/store/carryStore';
import { useScheduledDragStore } from '@/store/scheduledDragStore';
import { TutorialRoot } from '@/tutorial/TutorialRoot';
import { MOVE, TutorialAccountContext, useTutorialStore, WELCOME } from '@/tutorial/tutorialStore';
import { tomorrowInApp } from '@/tutorial/dates';
import { scheduleLibraryItem } from '@/lib/scheduleLibraryItem';
import { AppEntryAccountContext, useAppEntryNavigation } from '@/hooks/useAppEntryNavigation';

const guide = useTutorialStore.getState;
const tasks = useTaskStore.getState;
const library = useLibraryStore.getState;
const account = { id: 'new', createdAt: '2026-12-10T02:30:00Z' };
const today = '2026-12-09';
const tomorrow = '2026-12-10';
const saved = { tasks: tasks(), library: library(), zone: useTimezoneStore.getState() };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-10T03:00:00Z'));
  vi.stubGlobal('PointerEvent', MouseEvent);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  useTimezoneStore.setState({ timezone: 'America/Los_Angeles' });
  useTaskStore.setState({ tasks: [], currentDate: today, navigateToDate: null, dayStartHour: 7, dayEndHour: 17 });
  useLibraryStore.setState({ items: [], panelOpen: false });
});

afterEach(() => {
  cleanup();
  useScheduledDragStore.getState().cancel();
  useCarryStore.getState().cancel();
  guide().initialize(null, false);
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  useTaskStore.setState(saved.tasks);
  useLibraryStore.setState(saved.library);
  useTimezoneStore.setState(saved.zone);
});

function show() {
  return render(<TutorialAccountContext.Provider value={account}>
    <TutorialRoot /><DayView />
  </TutorialAccountContext.Provider>);
}

function ReturnToSchedule() {
  useAppEntryNavigation(false);
  return null;
}

it.each([
  ['08:45', 'day'],
  ['09:05', 'focus'],
  ['09:15', 'day'],
])('opens the saved plan at %s the next morning without restarting practice', (time, view) => {
  guide().initialize(account, true);
  guide().completePractice(WELCOME);
  guide().completePractice(MOVE);
  const id = library().addItem('Scout the pier');
  expect(scheduleLibraryItem(id, today, '19:00', 30)).toBe(true);
  tasks().addTask({ title: 'Record ocean sounds', type: 'one-time', date: tomorrow,
    time: '09:00', priority: 0, duration: 15 });
  expect(guide().step).toBe(4);
  guide().initialize(null, false);
  vi.setSystemTime(new Date(tomorrow + 'T' + time + ':00-08:00'));
  useTaskStore.setState({ currentDate: today, viewMode: 'week', editingTaskId: null });
  render(<AppEntryAccountContext.Provider value={account.id}>
    <TutorialAccountContext.Provider value={account}>
      <TutorialRoot /><ReturnToSchedule />
    </TutorialAccountContext.Provider>
  </AppEntryAccountContext.Provider>);
  expect(guide()).toMatchObject({ step: 4, active: false, lessons: { enabled: true } });
  expect(tasks()).toMatchObject({ currentDate: tomorrow, viewMode: view });
  expect(tasks().tasks.map(t => t.title)).toEqual(['Scout the pier', 'Record ocean sounds']);
});

it('defaults to 7 AM–7 PM, preserves earlier settings, and saves the chosen hours before practice', () => {
  expect(normalizeTaskPreferences({})).toMatchObject({ dayStartHour: 7, dayEndHour: 19 });
  const previous = { dayStartHour: 6, dayEndHour: 21 };
  expect(normalizeTaskPreferences(previous)).toMatchObject(previous);
  useTaskStore.setState(normalizeTaskPreferences({}));
  const view = show();
  const start = screen.getByRole('combobox', { name: 'Start' });
  const end = screen.getByRole('combobox', { name: 'End' });
  expect(start).toHaveDisplayValue('7 AM');
  expect(end).toHaveDisplayValue('7 PM');
  expect(screen.queryByText('Welcome to Spacetime')).toBeNull();
  fireEvent.change(start, { target: { value: '10' } });
  fireEvent.change(end, { target: { value: '24' } });
  expect(tasks()).toMatchObject({ dayStartHour: 7, dayEndHour: 19 });
  fireEvent.click(screen.getByText('Continue'));
  expect(tasks()).toMatchObject({ dayStartHour: 10, dayEndHour: 24, tasks: [] });
  expect(screen.getByText('Welcome to Spacetime')).toBeVisible();
  expect(guide()).toMatchObject({ active: true, step: 0, completions: [] });
  view.unmount();
  show();
  expect(screen.queryByText(/typical day/)).toBeNull();
  expect(screen.getByText('Welcome to Spacetime')).toBeVisible();
});

it('discards drafts when skipping hours, including after a reload or replay', () => {
  const view = show();
  fireEvent.change(screen.getByRole('combobox', { name: 'Start' }), { target: { value: '9' } });
  fireEvent.click(screen.getByText('Skip'));
  expect(tasks()).toMatchObject({ dayStartHour: 7, dayEndHour: 17 });
  view.unmount();
  show();
  expect(screen.getByText('Welcome to Spacetime')).toBeVisible();
  act(() => guide().reset());
  expect(screen.queryByText(/typical day/)).toBeNull();
  expect(tasks()).toMatchObject({ dayStartHour: 7, dayEndHour: 17 });
});

it('starts after hydration only for new empty accounts and remembers a skip on this device', () => {
  guide().initialize(null, true);
  expect(guide().active).toBe(false);
  guide().initialize({ ...account, createdAt: '2025-10-01' }, true);
  expect(guide().active).toBe(false);
  library().addItem('A real task');
  const mounted = show();
  expect(guide().active).toBe(false);
  mounted.unmount();
  useLibraryStore.setState({ items: [] });
  show();
  fireEvent.click(screen.getByText('Skip'));
  expect(screen.getByText('Welcome to Spacetime')).toBeVisible();
  fireEvent.click(screen.getByText('Skip'));
  expect(screen.queryByText('Welcome to Spacetime')).toBeNull();
  act(() => guide().initialize(account, true));
  expect(guide().active).toBe(false);
  act(() => guide().reset());
  expect(screen.getByText('Welcome to Spacetime')).toBeVisible();
  act(() => guide().completePractice(WELCOME));
  expect(guide().completions).toEqual([]);
});

it('resumes only for the same account, without treating a carry, a same-time drop or a failed transfer as progress', () => {
  guide().initialize(account, true);
  guide().completePractice(WELCOME);
  guide().move(MOVE, '09:00', '09:00');
  guide().finishMove();
  expect(guide().step).toBe(1);
  guide().initialize({ ...account, id: 'second' }, true);
  expect(guide().step).toBe(0);
  expect(guide().completions).toEqual([]);
  guide().initialize(account, false);
  expect(guide().step).toBe(1);
  guide().move(MOVE, '09:00', '11:00');
  guide().finishMove();
  expect(guide().completions).toHaveLength(2);
  expect(scheduleLibraryItem('missing', today, '09:00', 30)).toBe(false);
  expect(guide().step).toBe(2);
});

it('accepts a double press on either practice task and advances only once per task', () => {
  show();
  fireEvent.click(screen.getByText('Continue'));
  for (const name of [/Complete Welcome/, /Move practice/]) {
    const block = screen.getByRole('button', { name });
    for (let i = 0; i < 2; i++) {
      fireEvent.pointerDown(block, { button: 0 });
      fireEvent.pointerUp(window);
      act(() => vi.advanceTimersByTime(80));
    }
  }
  act(() => vi.advanceTimersByTime(800));
  expect(screen.getByText('Open Space')).toBeVisible();
  expect(guide().completions).toHaveLength(2);
  expect(tasks().tasks).toEqual([]);
});

it.each([0, 300])('completes practice with a %i ms mouse hold and keeps only the two real tasks', (hold) => {
  show();
  fireEvent.click(screen.getByText('Continue'));
  const welcome = screen.getByRole('button', { name: /Complete Welcome/ });
  expect(welcome.dataset.taskId).toBe(WELCOME);
  for (let i = 0; i < 2; i++) {
    fireEvent.pointerDown(welcome, { button: 0 });
    fireEvent.pointerUp(window);
  }
  const source = screen.getByRole('button', { name: /Move practice/ });
  const morning = screen.getByRole('region', { name: 'Morning' });
  const afternoon = screen.getByRole('region', { name: 'Afternoon' });
  const scale = parseFloat(morning.style.height) / 5;
  const top = 80;
  for (const [pane, x, y] of [[morning, 0, top], [afternoon, 190, top - scale * 5]] as const) {
    vi.spyOn(pane, 'getBoundingClientRect').mockReturnValue(new DOMRect(x, top, 180, scale * 5));
    vi.spyOn(pane.querySelector('[data-timeline-column]')!, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(x, y, 180, scale * 10));
  }
  vi.spyOn(source, 'getBoundingClientRect').mockReturnValue(new DOMRect(52, top + 2 * scale, 128, scale));
  fireEvent.pointerDown(source, { clientX: 90, clientY: top + 2 * scale, button: 0 });
  act(() => vi.advanceTimersByTime(hold));
  fireEvent.pointerMove(window, { clientX: 90, clientY: top + 3 * scale });
  fireEvent.pointerUp(window, { clientX: 90, clientY: top + 3 * scale });
  expect(guide().movedTo).toBe('10:00');
  act(() => vi.advanceTimersByTime(700));
  expect(tasks().tasks).toEqual([]);
  expect(guide().completions).toHaveLength(2);
  fireEvent.click(screen.getByText('Open Space'));
  expect(library().panelOpen).toBe(true);
  act(() => {
    const id = library().addItem('Scout the waterfront');
    expect(scheduleLibraryItem(id, today, '13:15', 30)).toBe(true);
  });
  expect(library().panelOpen).toBe(false);
  fireEvent.click(screen.getByText('Go to tomorrow'));
  expect(tasks().currentDate).toBe(tomorrow);
  expect(guide().step).toBe(3);
  act(() => {
    tasks().addTask({ title: 'Print selects', type: 'one-time', date: tomorrow, time: '14:30', priority: 0, duration: 30 });
  });
  expect(screen.queryByRole('region', { name: 'Getting started' })).toBeNull();
  expect(screen.getByText('You’re all set.')).toBeVisible();
  act(() => vi.advanceTimersByTime(2300));
  expect(screen.queryByText('You’re all set.')).toBeNull();
  expect(tasks().tasks.map(t => t.title)).toEqual(['Scout the waterfront', 'Print selects']);
  act(() => guide().initialize(account, false));
  expect(guide().active).toBe(false);
  expect(screen.queryByText('You’re all set.')).toBeNull();
});

it('follows the placed task through resize and completion before showing tomorrow', () => {
  show();
  act(() => {
    guide().skipPractice();
    scheduleLibraryItem('lesson:resize', today, '13:15', 15);
  });
  expect(screen.getByText(/Pull the right edge/)).toBeVisible();
  expect(screen.queryByText('Go to tomorrow')).toBeNull();
  const task = tasks().tasks[0];
  act(() => tasks().updateTask(task.id, { duration: 30 }));
  expect(screen.getByText('Double-click the task to complete it.')).toBeVisible();
  act(() => tasks().completeTask(task.id));
  expect(screen.getByText('Go to tomorrow')).toBeVisible();
});

it('lets a user keep going without waiting for a scheduled Focus session', () => {
  show();
  act(() => {
    guide().skipPractice();
    scheduleLibraryItem('lesson:focus', today, '13:15', 15);
  });
  expect(screen.getByText(/When this task starts/)).toBeVisible();
  fireEvent.click(screen.getByText('Continue'));
  expect(screen.getByText('Go to tomorrow')).toBeVisible();
  expect(tasks().tasks[0].completed).toBeFalsy();
});

it('uses the app timezone and only credits a local placement, even if sync replaces tasks', () => {
  expect(tomorrowInApp()).toBe(tomorrow);
  expect(tomorrowInApp('2026-12-31')).toBe('2027-01-01');
  guide().initialize(account, true);
  guide().skipPractice();
  const id = library().addItem('Scout');
  scheduleLibraryItem(id, today, '13:15', 30);
  const task = tasks().tasks[0];
  useTaskStore.setState({ tasks: [{ ...task, date: tomorrow }] });
  tasks().updateTask(task.id, { title: 'New name' });
  expect(guide().step).toBe(3);
  tasks().updateTask(task.id, { time: '15:00' });
  expect(guide().step).toBe(4);
});

it('credits both goals when the first Space task is placed directly on tomorrow', () => {
  guide().initialize(account, true);
  guide().skipPractice();
  const id = library().addItem('Print selects');
  scheduleLibraryItem(id, tomorrow, '09:00', 30);
  expect(guide().step).toBe(4);
  expect(tasks().tasks).toHaveLength(1);
});

it('shows the held task with its formatted duration and cancels without scheduling it', () => {
  const id = library().addItem('Call Dave');
  useCarryStore.getState().pickup({ taskId: id, title: 'Call Dave', duration: 75,
    fromDate: '', fromLibrary: true, libraryItemId: id, pickedUpAt: Date.now() });
  render(<CarryIndicator />);
  expect(screen.getByRole('status')).toHaveTextContent('Call Dave');
  expect(screen.getByText('1h 15m')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel placement' }));
  expect(useCarryStore.getState().carried).toBeNull();
  expect(library().items[0].id).toBe(id);
  expect(tasks().tasks).toHaveLength(0);
});


const invitation = () => screen.queryByText('Watch Spacetime in action');
const advanceTime = (ms = 1000) => act(() => vi.advanceTimersByTime(ms));

it('offers videos after a full skip, never after choosing hours, returning, or replaying', () => {
  const mounted = show();
  advanceTime();
  expect(invitation()).toBeNull();
  fireEvent.click(screen.getByText('Skip'));
  advanceTime();
  expect(invitation()).toBeNull();
  fireEvent.click(screen.getByText('Skip'));
  advanceTime();
  expect(invitation()).toBeVisible();
  expect(document.querySelector('iframe')).toBeNull();
  fireEvent.click(invitation()!);
  expect(invitation()).toBeNull();
  expect(screen.getByTitle(/Starting with Space/)).toBeVisible();
  fireEvent.keyDown(document, {key: 'Escape'});
  expect(screen.queryByRole('dialog')).toBeNull();
  mounted.unmount();
  show();
  advanceTime(4000);
  expect(invitation()).toBeNull();
  act(() => { guide().reset(); guide().dismiss(); });
  advanceTime(4000);
  expect(invitation()).toBeNull();
});

it('waits for the completion message and the schedule to clear, then allows dismissal', () => {
  show();
  act(() => { guide().finishHours(); guide().skipPractice(); });
  advanceTime();
  expect(invitation()).toBeNull();
  act(() => { guide().scheduledFromSpace(false); guide().plannedTomorrow(); });
  expect(screen.getByText('You’re all set.')).toBeVisible();
  advanceTime(2000);
  expect(invitation()).toBeNull();
  act(() => library().setPanelOpen(true));
  advanceTime(3000);
  expect(invitation()).toBeNull();
  act(() => library().setPanelOpen(false));
  advanceTime();
  expect(invitation()).toBeVisible();
  fireEvent.click(screen.getByLabelText('Dismiss tutorial invitation'));
  advanceTime(4000);
  expect(invitation()).toBeNull();
  expect(document.querySelector('iframe')).toBeNull();
  expect(guide().lessons?.enabled).toBe(true);
});

it('keeps the invitation scoped to the current account and opens the native playlist directly', () => {
  vi.spyOn(platform, 'isNativePlatform').mockReturnValue(true);
  const view = show();
  act(() => guide().dismiss());
  view.rerender(<TutorialAccountContext.Provider value={{ id: 'existing', createdAt: '2025-10-01' }}>
    <TutorialRoot/>
  </TutorialAccountContext.Provider>);
  advanceTime();
  expect(invitation()).toBeNull();
  view.rerender(<TutorialAccountContext.Provider value={{ ...account, id: 'another-new' }}>
    <TutorialRoot/>
  </TutorialAccountContext.Provider>);
  act(() => guide().dismiss());
  advanceTime();
  expect(screen.getByRole('link', {name: 'Watch Spacetime in action'})).toHaveAttribute('href',
    'https://www.youtube.com/playlist?list=PLdUkKq75g4EY');
  fireEvent.keyDown(window, {key:'Escape'});
  expect(invitation()).toBeNull();
});
