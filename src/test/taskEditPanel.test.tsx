import { useCarryStore } from '@/store/carryStore';
import React from 'react';
import { Capacitor } from '@capacitor/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { TaskEditPanel } from '@/components/TaskEditPanel';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useTimezoneStore } from '@/store/timezoneStore';
import { useLibraryStore } from '@/store/libraryStore';

vi.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: any) => children,
  motion: { div: React.forwardRef<HTMLDivElement, any>(({ initial, animate, exit, transition, ...props }, ref) => <div ref={ref} {...props}/>), span: ({ initial, animate, exit, transition, ...props }: any) => <span {...props}/> },
}));

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
const request = vi.hoisted(() => vi.fn());
vi.mock('@/components/LibraryDueDatePrompt', () => ({ useLibraryDuePrompt: { getState: () => ({ request }) } }));
const original = useTaskStore.getState();
const library = useLibraryStore.getState();
const timezone = useTimezoneStore.getState().timezone;
const sample: Task = { id: 'editor-test', title: 'Morning review', date: '2026-10-10', time: '08:30', duration: 30, priority: 0, type: 'one-time', createdAt: '2026-10-01T12:00:00Z', completed: false, moveCount: 0, originalPriority: 0, description: 'Plan the day.', dueDate: '2026-10-13', subtasks: [{ id: 'one', title: 'Check inbox', completed: false }], reminders: [5], icon: 'Sun' };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-11T02:30:00Z'));
  useTimezoneStore.setState({ timezone: 'America/Los_Angeles' });
  useLibraryStore.setState({ categories: [{ value: 'work', label: 'Work' }] });
  useTaskStore.setState({ tasks: [structuredClone(sample)], editingTaskId: sample.id, generateRecurringInstances: vi.fn() });
  request.mockClear();
});
afterEach(() => {
  cleanup();
  useTaskStore.setState(original);
  useLibraryStore.setState(library);
  useTimezoneStore.setState({ timezone });
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const description = () => screen.getByPlaceholderText('Add details');
const quick = () => document.querySelector('.quick-controls') as HTMLElement;
const current = () => useTaskStore.getState().tasks.find(t => t.id === sample.id)!;

it('shows only applied attributes, with app-timezone due days and a visible missing tag', () => {
  render(<TaskEditPanel />);
  expect(screen.getByLabelText('Edit due date')).toHaveTextContent('In 3 days');
  expect(screen.getByLabelText('Edit tag')).toHaveTextContent('Tag');
  expect(screen.getByLabelText('Edit tag')).toHaveClass('missing-tag');
  expect(screen.getByLabelText('Edit reminders')).toBeVisible();
  expect(quick()).not.toBeVisible();
});

it('keeps drafts and the pending subtask when switching settings and saving', () => {
  render(<TaskEditPanel />);
  fireEvent.change(screen.getByLabelText('Task name'), { target: { value: 'Changed title' } });
  fireEvent.change(description(), { target: { value: 'Changed description' } });
  const boxes = screen.getAllByRole('textbox');
  fireEvent.change(boxes[boxes.length - 1], { target: { value: 'Pending subtask' } });
  fireEvent.click(screen.getByLabelText('Open task settings'));
  expect(screen.getByRole('dialog', { name: 'Task settings' })).toBeVisible();
  expect(screen.getByLabelText('Task name')).not.toBeVisible();
  fireEvent.click(screen.getByLabelText('Back to task'));
  expect(screen.getByLabelText('Task name')).toHaveValue('Changed title');
  act(() => vi.advanceTimersByTime(400));
  fireEvent.click(screen.getByLabelText('Done editing task'));
  expect(current().title).toBe('Changed title');
  expect(current().description).toBe('Changed description');
  expect(current().subtasks?.map(s => s.title)).toEqual(['Check inbox', 'Pending subtask']);
  act(() => vi.advanceTimersByTime(500));
  expect(useTaskStore.getState().editingTaskId).toBeNull();
});

it('keeps quick settings during the actual recurrence menu, hides them on leaving details', () => {
  render(<TaskEditPanel />);
  fireEvent.focus(description());
  expect(quick()).toBeVisible();
  fireEvent.click(screen.getByLabelText('Repeat', { exact: true }));
  const daily = screen.getByRole('button', { name: /^Daily$/ });
  fireEvent.pointerDown(daily);
  fireEvent.focus(daily);
  expect(daily).toBeVisible();
  fireEvent.click(daily);
  expect(screen.getByLabelText('Edit repeat')).toHaveTextContent('Daily');
  fireEvent.pointerDown(screen.getByLabelText('Task name'));
  expect(quick()).not.toBeVisible();
  act(() => vi.advanceTimersByTime(400));
  fireEvent.click(screen.getByLabelText('Done editing task'));
  expect(current().recurrence).toEqual({ type: 'daily' });
});

it('retains edited text when moving to Limbo', () => {
  render(<TaskEditPanel />);
  fireEvent.change(description(), { target: { value: 'Unsaved draft' } });
  fireEvent.click(screen.getByLabelText('Open task settings'));
  fireEvent.click(screen.getByTitle('Move to Limbo'));
  expect(current().description).toBe('Unsaved draft');
  expect(current().inWaitingRoom).toBe(true);
  expect(current().time).toBe(sample.time); // Limbo retains its prior scheduling context.
});

it('sends the current draft fields to the Library prompt', async () => {
  render(<TaskEditPanel />);
  fireEvent.change(screen.getByLabelText('Task name'), { target: { value: 'Library draft' } });
  fireEvent.change(description(), { target: { value: 'Library description' } });
  await act(async () => { fireEvent.click(screen.getByLabelText('Send to Space')); });
  expect(request).toHaveBeenCalledWith(expect.objectContaining({ title: 'Library draft', note: 'Library description', dueDate: sample.dueDate }));
});

it('fits the visual viewport when the phone keyboard reduces available height', () => {
  const previousWidth = window.innerWidth;
  const previousViewport = window.visualViewport;
  const vv = new EventTarget();
  Object.assign(vv, { height: 844, offsetTop: 0 });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv });
  try {
    render(<TaskEditPanel />);
    Object.assign(vv, { height: 330, offsetTop: 48 });
    act(() => vv.dispatchEvent(new Event('resize')));
    expect(document.querySelector('.task-editor-overlay')).toHaveStyle({ height: '330px', top: '48px' });
    expect(screen.getByRole('dialog')).toHaveStyle({ maxHeight: '306px' });
  } finally {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: previousWidth });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: previousViewport });
  }
});

it('keeps the desktop editor positioned by CSS instead of visual viewport offsets', () => {
  const previousViewport = window.visualViewport;
  const vv = Object.assign(new EventTarget(), { height: 330, offsetTop: 48 });
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv });
  try {
    render(<TaskEditPanel />);
    const overlay = document.querySelector<HTMLElement>('.task-editor-overlay')!;
    expect(overlay.style.height).toBe('');
    expect(overlay.style.top).toBe('');
    expect(screen.getByRole('dialog').style.maxHeight).toBe('');
  } finally {
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: previousViewport });
  }
});

it('opens attachments above the editor and Escape returns to the editing draft', async () => {
  useTaskStore.setState({ tasks: [{ ...sample, attachments: [{ name: 'Reference.jpg', type: 'image/jpeg', url: 'https://example.org/reference.jpg' }] }] });
  render(<TaskEditPanel />);
  fireEvent.change(screen.getByLabelText('Task name'), { target: { value: 'Changed draft' } });
  fireEvent.click(screen.getByLabelText('Attachments (1)'));
  const file = screen.getByRole('button', { name: 'Reference.jpg' });
  file.focus();
  await act(async () => { fireEvent.click(file); });
  const preview = screen.getByRole('dialog', { name: 'Attachment preview' });
  expect(preview.parentElement).toBe(document.body);
  expect(preview).toHaveClass('z-[11000]');
  expect(screen.getByRole('img', { name: 'Reference.jpg' })).toBeVisible();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close attachment preview' }));
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(screen.queryByRole('dialog', { name: 'Attachment preview' })).not.toBeInTheDocument();
  expect(screen.getByRole('dialog', { name: 'Edit task' })).toBeVisible();
  expect(screen.getByLabelText('Task name')).toHaveValue('Changed draft');
  expect(document.activeElement).toBe(file);
});

it('saves the draft on Escape and restores page scrolling', () => {
  const overflow = document.body.style.overflow;
  render(<TaskEditPanel />);
  expect(document.activeElement).toBe(screen.getByRole('dialog'));
  expect(document.body.style.overflow).toBe('hidden');
  fireEvent.change(description(), { target: { value: 'Escape draft' } });
  fireEvent.keyDown(description(), { key: 'Escape' });
  expect(current().description).toBe('Escape draft');
  act(() => vi.advanceTimersByTime(500));
  expect(useTaskStore.getState().editingTaskId).toBeNull();
  expect(document.body.style.overflow).toBe(overflow);
});

it('dismisses title suggestions with Escape without saving or closing the editor', () => {
  render(<TaskEditPanel />);
  const title = screen.getByLabelText('Task name');
  fireEvent.change(title, { target: { value: 'Draft #' } });
  expect(screen.getByRole('button', { name: 'Work' })).toBeVisible();
  fireEvent.keyDown(title, { key: 'Escape' });
  act(() => vi.advanceTimersByTime(500));
  expect(screen.queryByRole('button', { name: 'Work' })).not.toBeInTheDocument();
  expect(screen.getByRole('dialog', { name: 'Edit task' })).toBeVisible();
  expect(current().title).toBe(sample.title);
});

it('allows a suggestion list touch to scroll before selecting a tag on click', () => {
  render(<TaskEditPanel />);
  fireEvent.change(screen.getByLabelText('Task name'), { target: { value: 'Draft #' } });
  const suggestion = screen.getByRole('button', { name: 'Work' });
  fireEvent.pointerDown(suggestion, { pointerType: 'touch' });
  expect(screen.getByLabelText('Edit tag')).toHaveTextContent('Tag');
  fireEvent.click(suggestion);
  expect(screen.getByLabelText('Task name')).toHaveValue('Draft');
  expect(screen.getByLabelText('Edit tag')).toHaveTextContent('Work');
  expect(screen.getByRole('dialog', { name: 'Edit task' })).toBeVisible();
});


it('uses the available phone height when the keyboard also resizes the layout viewport', () => {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const oldViewport = window.visualViewport;
  const vv = new EventTarget();
  Object.assign(vv, { height: 460, offsetTop: 0 });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 460 });
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv });
  try {
    render(<TaskEditPanel />);
    expect(screen.getByRole('dialog')).toHaveStyle({ maxHeight: '436px' });
  } finally {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: oldViewport });
  }
});

it('retains the selected tag when saving an existing scheduled task', () => {
  render(<TaskEditPanel />);
  const title = screen.getByLabelText('Task name');
  fireEvent.change(title, { target: { value: 'Morning review #work' } });
  fireEvent.keyDown(title, { key: 'Enter' });
  expect(title).toHaveValue('Morning review');
  act(() => vi.advanceTimersByTime(400));
  fireEvent.click(screen.getByLabelText('Done editing task'));
  expect(current()).toMatchObject({ title: 'Morning review', category: 'work' });
});

it.each([
  [true, 'send an email to dave about new video project', 'Email Dave'],
  [false, 'send an email to dave about new video project', 'Email Dave'],
  [true, 'go to the market with evan', 'Market with Evan'],
])('only shortens the first saved title (new task = %s)', (isNew, text, shortTitle) => {
  if (isNew) useTaskStore.setState({ tasks: [{ ...sample, title: '' }] });
  render(<TaskEditPanel />);
  fireEvent.change(screen.getByLabelText('Task name'), { target: { value: text } });
  fireEvent.click(screen.getByLabelText('Done editing task'));
  expect(current().title).toBe(isNew ? shortTitle : text);
  expect(current().description).toBe(isNew ? sample.description + '\n\n' + text : sample.description);
});

it('accepts a fast on-device suggestion after dismissal without delaying save', async () => {
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('electron');
  const text = 'Prepare a detailed project budget for the upcoming marketing campaign';
  window.shortenTaskTitle = async () => 'Prepare project budget';
  try {
    useTaskStore.setState({ tasks: [{ ...sample, title: '' }] });
    render(<TaskEditPanel />);
    fireEvent.change(screen.getByLabelText('Task name'), { target: { value: text } });
    fireEvent.click(screen.getByLabelText('Done editing task'));
    expect(current().title).toBe(text);
    await act(async () => { await vi.advanceTimersByTimeAsync(450); });
    expect(current().title).toBe('Prepare project budget');
    expect(current().description).toBe(sample.description + '\n\n' + text);
  } finally {
    delete window.shortenTaskTitle;
  }
});

it('anchors Task settings Tag and Priority popovers to their visible triggers rather than a hidden or stale pill', async () => {
  const cw = Object.getOwnPropertyDescriptor(document.documentElement, 'clientWidth');
  const ch = Object.getOwnPropertyDescriptor(document.documentElement, 'clientHeight');
  Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 1280 });
  Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: 800 });
  try {
    useTaskStore.setState({ tasks: [{ ...sample, priority: 1 }] });
    render(<TaskEditPanel />);

    const priorityPill = screen.getByLabelText('Edit priority');
    priorityPill.getBoundingClientRect = () => ({ x: 180, y: 140, left: 180, top: 140, right: 240, bottom: 170, width: 60, height: 30, toJSON() {} });
    fireEvent.click(priorityPill);
    await act(async () => { await Promise.resolve(); });
    expect(document.querySelector('[data-radix-popper-content-wrapper]')).toHaveStyle({ transform: 'translate(180px, 174px)' });

    // Simulate hiding attributes when entering Task settings; stale pill now reports zero rect.
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    priorityPill.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON() {} });

    fireEvent.click(screen.getByLabelText('Open task settings'));
    const tagRow = document.querySelector('button[data-setting="tag"]') as HTMLButtonElement;
    tagRow.getBoundingClientRect = () => ({ x: 420, y: 310, left: 420, top: 310, right: 680, bottom: 359, width: 260, height: 49, toJSON() {} });

    fireEvent.click(tagRow);
    await act(async () => { await Promise.resolve(); });
    expect(document.querySelector('[data-radix-popper-content-wrapper]')).toHaveStyle({ transform: 'translate(420px, 363px)' });
  } finally {
    if (cw) Object.defineProperty(document.documentElement, 'clientWidth', cw);
    else delete (document.documentElement as any).clientWidth;
    if (ch) Object.defineProperty(document.documentElement, 'clientHeight', ch);
    else delete (document.documentElement as any).clientHeight;
  }
});

it('parses natural-language attributes added to an existing task title and lets chips be dismissed', () => {
  render(<TaskEditPanel />);
  const input = screen.getByLabelText('Task name');
  fireEvent.change(input, { target: { value: 'Morning review tomorrow for 45m //work' } });
  expect(screen.getByRole('button', { name: 'Discard Due tomorrow' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Discard 45m' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Discard Work' })).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Done editing task' }));
  expect(current().title).toBe('Morning review');
  expect(current().dueDate).toBe('2026-10-11');
  expect(current().duration).toBe(45);
  expect(current().category).toBe('work');
});

it('keeps header burger menu fixed on mobile and hides unset metadata chips until added', () => {
  const prevWidth = window.innerWidth;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
  try {
    useLibraryStore.setState({ categories: [{ value: 'film', label: 'Film' }] });
    useTaskStore.setState({
      tasks: [{
        id: 'mobile-empty', title: 'New ideas', date: '2026-10-10', time: '14:00', duration: 30,
        priority: 0, type: 'one-time', createdAt: '2026-10-01T12:00:00Z', completed: false, moveCount: 0, originalPriority: 0,
      }],
      editingTaskId: 'mobile-empty',
    });
    render(<TaskEditPanel />);
    const settingsBtn = screen.getByLabelText('Open task settings');
    expect(settingsBtn.closest('.task-editor-header')).not.toBeNull();
    expect(document.querySelector('.task-editor-attributes')).toBeNull();
    expect(screen.queryByLabelText('Edit due date')).toBeNull();
    expect(screen.queryByLabelText('Edit tag')).toBeNull();
    expect(screen.queryByLabelText('Edit task icon')).toBeNull();

    // Selecting a tag inside Task settings surfaces it in the attribute bar once added.
    fireEvent.click(settingsBtn);
    fireEvent.click(document.querySelector('button[data-setting="tag"]')!);
    fireEvent.click(screen.getByRole('button', { name: 'Film' }));
    fireEvent.click(screen.getByLabelText('Back to task'));
    expect(screen.getByLabelText('Edit tag')).toHaveTextContent('Film');
  } finally {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: prevWidth });
  }
});


it('keeps essential phone settings visible and hides less-used options until requested', () => {
  const previousWidth = window.innerWidth;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
  try {
    render(<TaskEditPanel />);
    fireEvent.click(screen.getByLabelText('Open task settings'));
    const disclosure = screen.getByRole('button', { name: 'More options' });
    for (const key of ['duration', 'due', 'tag', 'repeat']) {
      expect(document.querySelector(`button[data-setting="${key}"]`)).toBeVisible();
    }
    for (const key of ['icon', 'reminder', 'attachment']) {
      expect(document.querySelector(`button[data-setting="${key}"]`)).not.toBeVisible();
    }
    expect(disclosure).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(disclosure);
    expect(disclosure).toHaveAttribute('aria-expanded', 'true');
    for (const key of ['icon', 'reminder', 'attachment']) {
      expect(document.querySelector(`button[data-setting="${key}"]`)).toBeVisible();
    }
    fireEvent.click(disclosure);
    expect(disclosure).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByLabelText('Back to task'));
    expect(screen.getByLabelText('Edit task icon')).toBeVisible();
    expect(screen.getByLabelText('Edit reminders')).toBeVisible();
    expect(screen.getByLabelText('Add subtask')).toBeVisible();
  } finally {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: previousWidth });
  }
});

function openWeeklyRepeat() {
  render(<TaskEditPanel />);
  fireEvent.click(screen.getByLabelText('Open task settings'));
  fireEvent.click(screen.getByLabelText('Repeat'));
  fireEvent.click(screen.getByRole('button', { name: 'Weekly' }));
}

it('starts open-ended, then saves an inclusive end date for weekly repeats', () => {
  openWeeklyRepeat();
  expect(screen.getByLabelText('Never')).toBeChecked();
  fireEvent.change(screen.getByLabelText('Repeat end date'), { target: { value: '2026-10-24' } });
  fireEvent.click(screen.getByLabelText('Done editing task'));
  expect(current().recurrence).toEqual({ type: 'weekly', days: [6], end: { on: '2026-10-24' } });
});

it('prevents invalid ends and recalculates the last day when the frequency changes', () => {
  openWeeklyRepeat();
  fireEvent.change(screen.getByLabelText('Repeat end date'), { target: { value: '2026-10-09' } });
  fireEvent.click(screen.getByLabelText('Done editing task'));
  expect(current().recurrence).toBeUndefined();
  expect(screen.getByRole('alert')).toBeVisible();
  fireEvent.click(screen.getByLabelText('After'));
  expect(screen.getByText(/Last on Oct 31, 2026/)).toBeVisible();
  fireEvent.change(screen.getByLabelText('Repeat frequency'), { target: { value: 'daily' } });
  fireEvent.click(screen.getByLabelText('Done editing task'));
  expect(current().recurrence).toEqual({ type: 'daily', end: { on: '2026-10-13', after: 4 } });
});

it('preserves a reminder changed on another device during a title edit', () => {
  render(<TaskEditPanel />);
  fireEvent.change(screen.getByLabelText('Task name'), { target: { value: 'Plan the shoot' } });
  act(() => useTaskStore.setState({ tasks: [{ ...current(), reminders: [], remindersMuted: true }] }));
  act(() => vi.advanceTimersByTime(400));
  fireEvent.click(screen.getByLabelText('Done editing task'));
  expect(current()).toMatchObject({ title: 'Plan the shoot', reminders: [], remindersMuted: true });
});

it.each(['Pick up', 'Duplicate'])('starts explicit %s without moving the original before placement', action => {
  render(<TaskEditPanel />);
  fireEvent.click(screen.getByLabelText('Open task settings'));
  fireEvent.click(screen.getByRole('button', { name: action }));
  const carried = useCarryStore.getState().carried;
  expect(carried?.title).toBe(sample.title);
  expect(carried?.copySourceId).toBe(action === 'Duplicate' ? sample.id : undefined);
  expect(current().time).toBe(sample.time);
  expect(useTaskStore.getState().editingTaskId).toBeNull();
  act(() => useCarryStore.getState().cancel());
});
