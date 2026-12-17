import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { QuickAddBar } from '@/components/QuickAddBar';
import { LibraryPanel } from '@/components/LibraryPanel';
import { useQuickAddStore } from '@/store/quickAddStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useTaskStore } from '@/store/taskStore';
import { LibraryDueDatePrompt, useLibraryDuePrompt } from '@/components/LibraryDueDatePrompt';

vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: {
  getSession: async () => ({ data: { session: null } }),
  onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
} } }));
vi.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: any) => children,
  motion: {
    div: React.forwardRef<HTMLDivElement, any>(({ initial, animate, exit, transition, ...props }, ref) => <div ref={ref} {...props} />),
    span: ({ initial, animate, exit, transition, ...props }: any) => <span {...props} />,
  },
}));
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  useLibraryStore.setState({ items: [], categories: [], panelOpen: true, sidebarMode: true,
    filters: { category: 'work', urgency: 'all', hasDueDate: null } });
  useTaskStore.setState({ viewMode: 'day' });
  useQuickAddStore.setState({ open: true, initialText: '' });
  useLibraryDuePrompt.setState({ pending: null });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it.each(['quick', 'sidebar', 'fullscreen'] as const)('keeps %s drafts inline and saves all fields once, including uncommitted subtask text', (surface) => {
  if (surface === 'fullscreen') useLibraryStore.setState({ sidebarMode: false });
  render(surface === 'quick' ? <QuickAddBar /> : <LibraryPanel />);
  fireEvent.click(screen.getByRole('button', { name: 'Expand details' }));
  const region = screen.getByRole('region', { name: 'New library item details' });
  expect(useLibraryStore.getState().items).toHaveLength(0);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Add$/ })).toBeDisabled();
  fireEvent.change(screen.getByRole('textbox', { name: 'Add to library' }), { target: { value: 'Prepare outline' } });
  fireEvent.change(screen.getByLabelText('Details', { exact: true }), { target: { value: 'Read the brief first.' } });
  fireEvent.change(screen.getByLabelText('Duration'), { target: { value: '45' } });
  fireEvent.click(screen.getByRole('button', { name: /^Important$/ }));
  fireEvent.change(within(region).getAllByRole('textbox')[1], { target: { value: 'Uncommitted checklist line' } });
  fireEvent.click(screen.getByRole('button', { name: 'Collapse details' }));
  expect(screen.queryByRole('region', { name: 'New library item details' })).not.toBeInTheDocument();
  expect(useLibraryStore.getState().items).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Expand details' }));
  expect(screen.getByLabelText('Details', { exact: true })).toHaveValue('Read the brief first.');
  fireEvent.change(screen.getByLabelText('Add subtask…'), { target: { value: 'Typed just before saving' } });
  fireEvent.click(screen.getByRole('button', { name: /^Add$/ }));
  expect(useLibraryStore.getState().items).toHaveLength(1);
  expect(useLibraryStore.getState().items[0]).toMatchObject({ title: 'Prepare outline', note: 'Read the brief first.',
    defaultDuration: 45, isImportant: true, dueDate: null, category: surface === 'quick' ? '' : 'work',
    subtasks: [{ title: 'Uncommitted checklist line', completed: false }, { title: 'Typed just before saving', completed: false }] });
  expect(useLibraryDuePrompt.getState().pending).toBeNull();
  if (surface === 'quick') expect(useQuickAddStore.getState().open).toBe(false);
  else expect(screen.getByRole('textbox', { name: 'Add to library' })).toHaveValue('');
});

it('discards an unsubmitted Quick Add draft on close and starts clean on reopening', () => {
  render(<QuickAddBar />);
  fireEvent.click(screen.getByRole('button', { name: 'Expand details' }));
  fireEvent.change(screen.getByLabelText('Details', { exact: true }), { target: { value: 'Unsaved note' } });
  act(() => useQuickAddStore.getState().close());
  act(() => useQuickAddStore.getState().openBar('Fresh title'));
  expect(screen.getByRole('button', { name: 'Expand details' })).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(screen.getByRole('button', { name: 'Expand details' }));
  expect(screen.getByLabelText('Details', { exact: true })).toHaveValue('');
  expect(useLibraryStore.getState().items).toHaveLength(0);
});

it('retains the compact Enter-to-date-prompt flow', async () => {
  render(<QuickAddBar />);
  const title = screen.getByRole('textbox', { name: 'Add to library' });
  fireEvent.change(title, { target: { value: 'Quick capture' } });
  await act(async () => { fireEvent.keyDown(title, { key: 'Enter' }); });
  expect(useLibraryStore.getState().items).toHaveLength(0);
  expect(useLibraryDuePrompt.getState().pending).toMatchObject({ title: 'Quick capture', duration: 30, subtasks: [] });
  expect(useQuickAddStore.getState().open).toBe(true);
  act(() => useLibraryDuePrompt.getState().clear());
  expect(useQuickAddStore.getState().open).toBe(false);
});


const tags = [
  { value: 'work', label: 'Work' },
  { value: 'personal', label: 'Personal' },
  { value: 'personal/errands', label: 'Personal / Errands' },
];

it.each(['quick', 'sidebar', 'fullscreen'] as const)('keeps the selected tag when Enter submits a compact %s draft through the due-date prompt', async (surface) => {
  useLibraryStore.setState({ categories: tags });
  if (surface === 'fullscreen') useTaskStore.setState({ viewMode: 'focus' });
  render(<>{surface === 'quick' ? <QuickAddBar /> : <LibraryPanel />}<LibraryDueDatePrompt /></>);
  const title = screen.getByRole('textbox', { name: 'Add to library' });
  fireEvent.change(title, { target: { value: 'Buy groceries #personal' } });
  await act(async () => {
    fireEvent.keyDown(title, { key: 'Enter' });
    await new Promise(resolve => setTimeout(resolve, 10));
  });
  expect(useLibraryDuePrompt.getState().pending).toMatchObject({
    title: 'Buy groceries', category: 'personal',
  });
  fireEvent.click(screen.getByRole('button', { name: 'None' }));
  expect(useLibraryStore.getState().items).toHaveLength(1);
  expect(useLibraryStore.getState().items[0]).toMatchObject({ title: 'Buy groceries', category: 'personal' });
});

it.each(['quick', 'sidebar', 'fullscreen'] as const)('persists the most recently chosen subtag and draft details on Enter in %s', async (surface) => {
  useLibraryStore.setState({ categories: tags });
  if (surface === 'fullscreen') useTaskStore.setState({ viewMode: 'focus' });
  render(surface === 'quick' ? <QuickAddBar /> : <LibraryPanel />);
  const title = screen.getByRole('textbox', { name: 'Add to library' });
  fireEvent.click(screen.getByRole('button', { name: 'Expand details' }));
  fireEvent.change(screen.getByLabelText('Details', { exact: true }), { target: { value: 'Keep this note' } });
  fireEvent.change(title, { target: { value: 'Buy groceries #work' } });
  fireEvent.keyDown(title, { key: 'Tab' });
  expect(title).toHaveValue('Buy groceries');
  fireEvent.change(title, { target: { value: 'Buy groceries //errands' } });
  await act(async () => {
    fireEvent.keyDown(title, { key: 'Enter' });
    await new Promise(resolve => setTimeout(resolve, 10));
  });
  expect(useLibraryStore.getState().items).toHaveLength(1);
  expect(useLibraryStore.getState().items[0]).toMatchObject({
    title: 'Buy groceries', category: 'personal/errands', note: 'Keep this note',
  });
  expect(useLibraryDuePrompt.getState().pending).toBeNull();
});

it.each(['quick', 'sidebar', 'fullscreen'] as const)('keeps a clicked tag when using the expanded Add button in %s', (surface) => {
  useLibraryStore.setState({ categories: tags });
  if (surface === 'fullscreen') useTaskStore.setState({ viewMode: 'focus' });
  render(surface === 'quick' ? <QuickAddBar /> : <LibraryPanel />);
  fireEvent.click(screen.getByRole('button', { name: 'Expand details' }));
  const title = screen.getByRole('textbox', { name: 'Add to library' });
  fireEvent.change(title, { target: { value: 'Buy groceries #pers' } });
  const dropdown = document.querySelector('[data-tag-autocomplete]') as HTMLElement;
  fireEvent.click(within(dropdown).getByRole('button', { name: 'Personal' }));
  fireEvent.click(screen.getByRole('button', { name: /^Add$/ }));
  expect(useLibraryStore.getState().items).toHaveLength(1);
  expect(useLibraryStore.getState().items[0]).toMatchObject({ title: 'Buy groceries', category: 'personal' });
});

it.each(['quick', 'sidebar', 'fullscreen'] as const)('preserves the selected tag when Enter confirms a due date in %s', async (surface) => {
  useLibraryStore.setState({ categories: tags });
  if (surface === 'fullscreen') useTaskStore.setState({ viewMode: 'focus' });
  render(surface === 'quick' ? <QuickAddBar /> : <LibraryPanel />);
  const title = screen.getByRole('textbox', { name: 'Add to library' });
  fireEvent.change(title, { target: { value: 'Buy groceries #pers' } });
  fireEvent.keyDown(title, { key: 'Tab' });
  fireEvent.change(title, { target: { value: 'Buy groceries @tomorrow' } });
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const expectedDate = [tomorrow.getFullYear(), String(tomorrow.getMonth() + 1).padStart(2, '0'), String(tomorrow.getDate()).padStart(2, '0')].join('-');
  await act(async () => {
    fireEvent.keyDown(title, { key: 'Enter' });
    await new Promise(resolve => setTimeout(resolve, 10));
  });
  expect(useLibraryStore.getState().items).toHaveLength(1);
  expect(useLibraryStore.getState().items[0]).toMatchObject({ title: 'Buy groceries', category: 'personal', dueDate: expectedDate });
  expect(useLibraryDuePrompt.getState().pending).toBeNull();
});

it('does not resurrect a cleared shortcut due date when saving a tagged task', () => {
  useLibraryStore.setState({ categories: tags });
  render(<QuickAddBar />);
  fireEvent.click(screen.getByRole('button', { name: 'Expand details' }));
  const title = screen.getByRole('textbox', { name: 'Add to library' });
  fireEvent.change(title, { target: { value: 'Buy groceries @tomorrow' } });
  fireEvent.keyDown(title, { key: 'Tab' });
  fireEvent.click(screen.getByRole('button', { name: 'Tomorrow' }));
  fireEvent.change(title, { target: { value: 'Buy groceries #personal' } });
  fireEvent.keyDown(title, { key: 'Enter' });
  expect(useLibraryStore.getState().items).toHaveLength(1);
  expect(useLibraryStore.getState().items[0]).toMatchObject({ title: 'Buy groceries', category: 'personal', dueDate: null });
});

it('saves a tag selected in the library detail pane even when immediately closed', async () => {
  const { LibraryDetailPane } = await import('@/components/LibraryDetailPane');
  useLibraryStore.setState({ categories: tags });
  const id = useLibraryStore.getState().addItem('Buy groceries');
  const item = useLibraryStore.getState().items.find(i => i.id === id)!;
  const view = render(<LibraryDetailPane item={item} onClose={() => view.unmount()} />);
  const title = screen.getByPlaceholderText('What needs doing…');
  fireEvent.change(title, { target: { value: 'Buy groceries #pers' } });
  fireEvent.keyDown(title, { key: 'Enter' });
  expect(title).toHaveValue('Buy groceries');
  fireEvent.click(screen.getByRole('button', { name: 'Close library details' }));
  expect(useLibraryStore.getState().items[0]).toMatchObject({ title: 'Buy groceries', category: 'personal' });
});

it.each(['quick', 'sidebar'])('preserves the full task when shortening a %s title with a tag', async surface => {
  useLibraryStore.setState({ categories: tags });
  render(<>{surface === 'quick' ? <QuickAddBar /> : <LibraryPanel />}<LibraryDueDatePrompt /></>);
  const title = screen.getByRole('textbox', { name: 'Add to library' });
  const text = 'send an email to dave about new video project';
  fireEvent.change(title, { target: { value: text + ' #personal' } });
  await act(async () => { fireEvent.keyDown(title, { key: 'Enter' }); });
  fireEvent.click(screen.getByRole('button', { name: 'None' }));
  expect(useLibraryStore.getState().items[0]).toMatchObject({ title: 'Email Dave', note: text, category: 'personal' });
});

it('does not clip the tag shortcut dropdown inside Quick Add', () => {
  useLibraryStore.setState({ categories: tags });
  const { container } = render(<QuickAddBar />);
  const title = screen.getByRole('textbox', { name: 'Add to library' });
  fireEvent.change(title, { target: { value: 'Pick up sketches //err' } });
  // The suggestions float above the page, outside the sheet.
  const dropdown = document.querySelector('[data-tag-autocomplete]');
  expect(dropdown).toBeInTheDocument();
  expect(dropdown).toHaveTextContent('Errands');
  const sheet = container.querySelector('.paper-sheet');
  expect(sheet).not.toHaveClass('overflow-y-auto');
});

it('shows most-used tags immediately on // and filters as letters are typed', () => {
  useLibraryStore.setState({
    categories: tags,
    items: [
      { id: 'l1', title: 'Item 1', note: '', category: 'personal', defaultDuration: 30, createdAt: '', isUrgent: false, isImportant: false, dueDate: null, subtasks: [] },
      { id: 'l2', title: 'Item 2', note: '', category: 'personal', defaultDuration: 30, createdAt: '', isUrgent: false, isImportant: false, dueDate: null, subtasks: [] },
    ],
  });
  useTaskStore.setState({
    tasks: [
      { id: 't1', title: 'Task 1', category: 'personal/errands', type: 'one-time', date: '2026-12-15', duration: 30, priority: 0, originalPriority: 0, createdAt: '', completed: false, moveCount: 0 },
      { id: 't2', title: 'Task 2', category: 'personal/errands', type: 'one-time', date: '2026-12-15', duration: 30, priority: 0, originalPriority: 0, createdAt: '', completed: false, moveCount: 0 },
      { id: 't3', title: 'Task 3', category: 'personal/errands', type: 'one-time', date: '2026-12-15', duration: 30, priority: 0, originalPriority: 0, createdAt: '', completed: false, moveCount: 0 },
      { id: 't4', title: 'Deleted task', category: 'work', type: 'one-time', date: '2026-12-15', duration: 30, priority: 0, originalPriority: 0, createdAt: '', completed: false, moveCount: 0, archiveReason: 'deleted' },
    ],
  });
  const { container } = render(<QuickAddBar />);
  const title = screen.getByRole('textbox', { name: 'Add to library' });
  fireEvent.change(title, { target: { value: 'Plan weekend //' } });
  const options = () => Array.from(document.querySelectorAll('[data-tag-autocomplete] [data-tag-option]')).map(b => b.getAttribute('aria-label'));
  expect(options()).toEqual(['Personal / Errands', 'Personal', 'Work']);
  fireEvent.change(title, { target: { value: 'Plan weekend //w' } });
  expect(options()).toEqual(['Work']);
});

it('shows live plain-English chips in Quick Add and keeps text when a detected chip is discarded', () => {
  useLibraryStore.setState({ categories: tags });
  render(<QuickAddBar />);
  const title = screen.getByRole('textbox', { name: 'Add to library' });
  fireEvent.change(title, { target: { value: 'Deck for Work tomorrow for 15 minutes' } });
  expect(screen.getByRole('button', { name: 'Discard Work' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Discard Due tomorrow' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Discard 15m' })).toBeInTheDocument();

  // Accidental tag detection ("for Work") is one-click discardable, leaving the full phrase in the title.
  fireEvent.click(screen.getByRole('button', { name: 'Discard Work' }));
  expect(screen.queryByRole('button', { name: 'Discard Work' })).not.toBeInTheDocument();

  fireEvent.keyDown(title, { key: 'Enter' });
  expect(useLibraryStore.getState().items).toHaveLength(1);
  expect(useLibraryStore.getState().items[0]).toMatchObject({
    title: 'Deck for Work',
    category: '',
    defaultDuration: 15,
  });
  expect(useLibraryStore.getState().items[0].dueDate).toBeTruthy();
});

it('schedules a task onto the timeline when a scheduled start time is typed in Quick Add', () => {
  useLibraryStore.setState({ categories: tags });
  useTaskStore.setState({ tasks: [] });
  render(<QuickAddBar />);
  const title = screen.getByRole('textbox', { name: 'Add to library' });
  fireEvent.change(title, { target: { value: 'Call Dave tomorrow at 3pm for 15 minutes' } });
  expect(screen.getByRole('button', { name: 'Discard 3 pm' })).toBeInTheDocument();
  fireEvent.keyDown(title, { key: 'Enter' });

  expect(useLibraryStore.getState().items).toHaveLength(0);
  expect(useTaskStore.getState().tasks).toHaveLength(1);
  expect(useTaskStore.getState().tasks[0]).toMatchObject({
    title: 'Call Dave',
    time: '15:00',
    duration: 15,
  });
});

it('parses a time range ("from 3 to 5pm") into start time and duration and allows discarding cleanly', () => {
  useLibraryStore.setState({ categories: tags });
  useTaskStore.setState({ tasks: [] });
  render(<QuickAddBar />);
  const title = screen.getByRole('textbox', { name: 'Add to library' });
  fireEvent.change(title, { target: { value: 'Some work in the barn today from 3 to 5pm' } });
  expect(screen.getByRole('button', { name: 'Discard Due today' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Discard 3–5 pm · 2h' })).toBeInTheDocument();
  fireEvent.keyDown(title, { key: 'Enter' });

  expect(useTaskStore.getState().tasks).toHaveLength(1);
  expect(useTaskStore.getState().tasks[0]).toMatchObject({
    title: 'Some work in the barn',
    time: '15:00',
    duration: 120,
  });
});

it('shows early-user plain-English starter and discard whisper in Quick Add and retires them on use', () => {
  useLibraryStore.setState({ categories: tags });
  render(<QuickAddBar />);

  expect(screen.getByText(/Dates, times, and tags work in plain English/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Try an example' }));

  const title = screen.getByRole('textbox', { name: 'Add to library' });
  expect(title).toHaveValue('Call Dave tomorrow at 3pm for 15 minutes');
  expect(screen.getByText('Tap any chip to keep those words in the title')).toBeInTheDocument();

  // Dismissing a chip immediately retires the discard whisper and keeps the word in the title.
  fireEvent.click(screen.getByRole('button', { name: 'Discard Due tomorrow' }));
  expect(screen.queryByText('Tap any chip to keep those words in the title')).not.toBeInTheDocument();
});

it.each(['quick', 'sidebar', 'fullscreen'] as const)('keeps multi-word slash tag suggestions open and saves the final tag in %s', async (surface) => {
  useLibraryStore.setState({ categories: [...tags, { value: 'winter-campaign', label: 'Winter Campaign' }] });
  if (surface === 'fullscreen') useTaskStore.setState({ viewMode: 'focus' });
  render(surface === 'quick' ? <QuickAddBar /> : <LibraryPanel />);
  const title = screen.getByRole('textbox', { name: 'Add to library' });
  fireEvent.change(title, { target: { value: 'Scout //Winter ' } });
  expect(document.querySelector('[data-tag-autocomplete]')).toHaveTextContent('Winter Campaign');
  fireEvent.change(title, { target: { value: 'Scout //Winter Campaign  tomorrow for 15m' } });
  expect(document.querySelector('[data-tag-autocomplete]')).toBeNull();
  await act(async () => { fireEvent.keyDown(title, { key: 'Enter' }); });
  expect(useLibraryStore.getState().items[0]).toMatchObject({ title: 'Scout', category: 'winter-campaign', defaultDuration: 15 });
});
