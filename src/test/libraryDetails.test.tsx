import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: {
  getSession: async () => ({ data: { session: null } }),
  onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
} } }));
const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
beforeEach(() => {
  vi.resetModules(); localStorage.clear();
  vi.stubEnv('VITE_AUTH_BACKEND', 'owned');
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(async () => {
  cleanup(); (await import('@/lib/ownedDeviceCache')).closeOwnedCache();
  vi.unstubAllGlobals(); vi.unstubAllEnvs();
});

it('expands descriptions with the view toggle, excludes subtasks, and remembers the preference without changing items', async () => {
  const cache = await import('@/lib/ownedDeviceCache'); cache.openVerifiedOwnedCache(owner);
  const { useLibraryStore: store } = await import('@/store/libraryStore');
  const { useTaskStore } = await import('@/store/taskStore'); useTaskStore.setState({ viewMode: 'day' });
  const items = [{ id: 'library-probe', title: 'Review the brief', note: 'Read the background notes.\nThen prepare the outline.',
    category: '', defaultDuration: 30, createdAt: '2026-10-10T00:00:00Z', isUrgent: false, isImportant: false,
    dueDate: null, subtasks: [{ id: 'subtask', title: 'Hidden checklist item', completed: false }] },
    { id: 'blank-note', title: 'No description', note: ' ', category: '', defaultDuration: 30,
      createdAt: '2026-10-10T00:00:00Z', isUrgent: false, isImportant: false, dueDate: null, subtasks: [] }];
  store.setState({ items, categories: [], panelOpen: true, sidebarMode: true, showDetails: false });
  const { LibraryPanel } = await import('@/components/LibraryPanel');
  const view = render(<LibraryPanel />);
  expect(view.container.querySelector('[data-library-description]')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Show library details' }));
  expect(screen.getByRole('button', { name: 'Hide library details' })).toHaveAttribute('aria-pressed', 'true');
  expect(view.container.querySelectorAll('[data-library-description]')).toHaveLength(1);
  expect(view.container.querySelector('[data-library-description]')).toHaveTextContent('Read the background notes.');
  expect(screen.queryByText('Hidden checklist item')).not.toBeInTheDocument();
  expect(store.getState().items).toEqual(items);

  view.unmount(); cache.closeOwnedCache();
  store.setState({ items: [], showDetails: false });
  cache.openVerifiedOwnedCache(owner);
  await act(async () => { await store.persist.rehydrate(); });
  expect(store.getState().showDetails).toBe(true);
  expect(store.getState().items).toEqual(items);
  act(() => store.getState().setPanelOpen(true));
  const reopened = render(<LibraryPanel />);
  expect(reopened.container.querySelector('[data-library-description]')).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Hide library details' }));
  expect(reopened.container.querySelector('[data-library-description]')).toBeNull();
});

it.each(['sidebar', 'fullscreen', 'mobile'] as const)('cycles the %s Library view between all, <10d, and <30d', async (surface) => {
  if (surface === 'mobile') vi.stubGlobal('innerWidth', 375);
  const cache = await import('@/lib/ownedDeviceCache'); cache.openVerifiedOwnedCache(owner);
  const { useLibraryStore: store, normalizeLibraryDueHorizon } = await import('@/store/libraryStore');
  const { useTaskStore } = await import('@/store/taskStore');
  const { formatLocalDate } = await import('@/lib/dateOnly');
  useTaskStore.setState({ viewMode: surface === 'sidebar' ? 'day' : 'focus' });
  const dateIn = (days: number) => {
    const date = new Date();
    date.setDate(date.getDate() + days);
    return formatLocalDate(date);
  };
  const items = [
    { title: 'Overdue task', dueDate: dateIn(-1), category: 'work', isUrgent: true },
    { title: 'Due today task', dueDate: dateIn(0), category: 'work', isUrgent: true },
    { title: 'Ten day task', dueDate: dateIn(10), category: 'work', isUrgent: true },
    { title: 'Eleven day task', dueDate: dateIn(11), category: 'work', isUrgent: true },
    { title: 'Thirty day task', dueDate: dateIn(30), category: 'work', isUrgent: true },
    { title: 'Later personal task', dueDate: dateIn(35), category: 'personal', isUrgent: false },
    { title: 'Thirty five day task', dueDate: dateIn(35), category: 'work', isUrgent: true },
    { title: 'Undated task', dueDate: null, category: 'work', isUrgent: true },
    { title: 'Completed future task', dueDate: dateIn(20), category: 'work', isUrgent: true, completed: true },
    { title: 'Deleted future task', dueDate: dateIn(20), category: 'work', isUrgent: true, deletedAt: dateIn(-1) },
  ].map((item, index) => ({ id: String(index), note: '', defaultDuration: 30, createdAt: new Date().toISOString(), isImportant: false, subtasks: [], ...item }));
  store.setState({ items, categories: [{ value: 'work', label: 'Work' }, { value: 'personal', label: 'Personal' }], panelOpen: true, sidebarMode: surface === 'sidebar', dueHorizon: 'all', filters: { category: 'all', urgency: 'all', hasDueDate: null } });
  const { LibraryPanel } = await import('@/components/LibraryPanel');
  const view = render(<LibraryPanel />);
  const toggle = () => view.container.querySelector('[data-due-horizon]') as HTMLButtonElement;
  expect(toggle()).toHaveAttribute('data-due-horizon', 'all');
  expect(toggle()).toHaveTextContent('All');
  expect(screen.getByText('Eleven day task')).toBeInTheDocument();
  expect(screen.getByText('Thirty five day task')).toBeInTheDocument();

  // Mode 2: <10d
  fireEvent.click(toggle());
  expect(toggle()).toHaveAttribute('data-due-horizon', '10d');
  expect(toggle()).toHaveTextContent('<10d');
  for (const title of ['Overdue task', 'Due today task', 'Ten day task', 'Undated task']) expect(screen.getByText(title)).toBeInTheDocument();
  for (const title of ['Eleven day task', 'Thirty day task', 'Later personal task', 'Thirty five day task', 'Completed future task', 'Deleted future task']) expect(screen.queryByText(title)).not.toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('4 future tasks hidden');

  // Mode 3: <30d (with filters applied too)
  fireEvent.click(toggle());
  expect(toggle()).toHaveAttribute('data-due-horizon', '30d');
  expect(toggle()).toHaveTextContent('<30d');
  for (const title of ['Overdue task', 'Due today task', 'Ten day task', 'Eleven day task', 'Thirty day task', 'Undated task']) expect(screen.getByText(title)).toBeInTheDocument();
  for (const title of ['Later personal task', 'Thirty five day task', 'Completed future task', 'Deleted future task']) expect(screen.queryByText(title)).not.toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('2 future tasks hidden');

  act(() => store.getState().setFilter({ category: 'work', urgency: 'urgent', hasDueDate: true }));
  expect(screen.getByRole('status')).toHaveTextContent('1 future task hidden');
  expect(screen.queryByText('Undated task')).not.toBeInTheDocument();
  expect(screen.getByText('Thirty day task')).toBeInTheDocument();
  expect(store.getState().items).toEqual(items);

  // Cycle back to All, then back to <10d -> <30d and verify persistence
  fireEvent.click(toggle());
  expect(toggle()).toHaveAttribute('data-due-horizon', 'all');
  expect(toggle()).toHaveTextContent('All');
  expect(screen.getByText('Thirty five day task')).toBeInTheDocument();
  fireEvent.click(toggle());
  fireEvent.click(toggle());
  expect(store.getState().dueHorizon).toBe('30d');

  view.unmount(); cache.closeOwnedCache();
  store.setState({ items: [], dueHorizon: 'all' });
  cache.openVerifiedOwnedCache(owner);
  await act(async () => { await store.persist.rehydrate(); });
  expect(store.getState().dueHorizon).toBe('30d');
  expect(store.getState().items).toEqual(items.map(item => ({ ...item })));
  expect(normalizeLibraryDueHorizon(undefined, true)).toBe('10d');
  expect(normalizeLibraryDueHorizon(undefined, false)).toBe('all');
});

it('brings a future task into view when the 10 day window rolls forward', async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date(2026, 11, 4, 23, 59, 30));
    const { useLibraryStore: store } = await import('@/store/libraryStore');
    const { useTaskStore } = await import('@/store/taskStore'); useTaskStore.setState({ viewMode: 'day' });
    store.setState({ items: [{ id: 'future', title: 'Rolling task', dueDate: '2026-12-15', note: '', defaultDuration: 30,
      createdAt: '2026-12-04T00:00:00Z', category: '', isUrgent: false, isImportant: false, subtasks: [] }], panelOpen: true, dueHorizon: '10d' });
    const { LibraryPanel } = await import('@/components/LibraryPanel');
    render(<LibraryPanel />);
    expect(screen.queryByText('Rolling task')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('1 future task hidden');
    act(() => { vi.setSystemTime(new Date(2026, 11, 5, 0, 0, 1)); fireEvent(window, new Event('focus')); });
    expect(screen.getByText('Rolling task')).toBeInTheDocument();
    expect(screen.queryByText('1 future task hidden')).not.toBeInTheDocument();
  } finally { cleanup(); vi.useRealTimers(); }
});

it('keeps full-screen Library typography aligned with sidebar mode and enlarges left-rail tag readability', async () => {
  const { useLibraryStore: store } = await import('@/store/libraryStore');
  const { useTaskStore } = await import('@/store/taskStore'); useTaskStore.setState({ viewMode: 'day' });
  store.setState({
    items: [{ id: 'a', title: 'Draft notes', note: '', category: 'film', defaultDuration: 30, dueDate: null, createdAt: '2026-12-04T00:00:00Z', isUrgent: false, isImportant: false, subtasks: [] }],
    categories: [{ value: 'film', label: 'Film' }],
    panelOpen: true,
    sidebarMode: true,
  });
  const { LibraryPanel } = await import('@/components/LibraryPanel');
  const view = render(<LibraryPanel />);
  const sidebarInput = screen.getByRole('textbox', { name: 'Add to library' }) as HTMLInputElement;
  expect(view.container.querySelector('[data-library-panel]')).toHaveAttribute('data-library-mode', 'sidebar');
  expect(sidebarInput.className).not.toMatch(/text-\[14px\]|placeholder:text-\[12px\]/);

  act(() => store.getState().setSidebarMode(false));
  expect(view.container.querySelector('[data-library-panel]')).toHaveAttribute('data-library-mode', 'fullscreen');
  const fullscreenInput = screen.getByRole('textbox', { name: 'Add to library' }) as HTMLInputElement;
  expect(fullscreenInput.className).not.toMatch(/text-\[14px\]|placeholder:text-\[12px\]/);
  const rail = view.container.querySelector('.paper-library-rail');
  expect(rail).not.toBeNull();
  expect(rail!.querySelectorAll('.paper-tag-chip').length).toBeGreaterThanOrEqual(4);
  expect(rail!.querySelector('.paper-rail-heading')).toHaveTextContent('Tags');
  expect(rail!.querySelectorAll('.paper-rail-action').length).toBeGreaterThanOrEqual(3);
  for (const chip of Array.from(rail!.querySelectorAll('.paper-tag-chip'))) {
    expect(chip.className).not.toMatch(/text-\[(?:8|9|10|11|12)px\]/);
  }
});

it('opens Library in full-screen view instead of sidebar view when clicked from Day or Week', async () => {
  const { useLibraryStore: store } = await import('@/store/libraryStore');
  const { useTaskStore } = await import('@/store/taskStore');
  const { LibraryPanel } = await import('@/components/LibraryPanel');
  const { ScheduleRail } = await import('@/components/ScheduleRail');

  useTaskStore.setState({ viewMode: 'week' });
  store.setState({ items: [], categories: [], panelOpen: false, sidebarMode: true });
  const view = render(
    <>
      <ScheduleRail start="2026-12-14" end="2026-12-20" previous={() => {}} next={() => {}} today={() => {}} />
      <LibraryPanel />
    </>,
  );

  fireEvent.click(screen.getByRole('button', { name: /Library/ }));
  expect(store.getState().panelOpen).toBe(true);
  expect(store.getState().sidebarMode).toBe(false);
  expect(view.container.querySelector('[data-library-panel]')).toHaveAttribute('data-library-mode', 'fullscreen');
});

it('shows the saved title in the full Library, whatever the shortening setting, and never changes the item', async () => {
  const { useLibraryStore: store } = await import('@/store/libraryStore');
  const { useTitlePreference } = await import('@/lib/taskTitle');
  const { LibraryPanel } = await import('@/components/LibraryPanel');
  const item = {
    id: 'long-title', title: 'Chat with a client about the delivery schedule', note: 'Confirm the May delivery.',
    category: '', defaultDuration: 15, createdAt: '2026-10-10T00:00:00Z', isUrgent: false, isImportant: false,
    dueDate: null, subtasks: [],
  };
  store.setState({ items: [item], panelOpen: true, sidebarMode: false });
  useTitlePreference.getState().setEnabled(true);
  render(<LibraryPanel />);
  expect(screen.getByText(item.title)).toBeInTheDocument();
  expect(screen.queryByText('Chat with a client')).toBeNull();
  expect(store.getState().items[0]).toEqual(item);
  act(() => useTitlePreference.getState().setEnabled(false));
  expect(screen.getByText(item.title)).toBeInTheDocument();
});

it('parses and saves natural-language due dates, durations, and tags appended to an existing Library task', async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date(2026, 11, 16, 12, 0, 0));
    const { useLibraryStore: store } = await import('@/store/libraryStore');
    const { LibraryDetailPane } = await import('@/components/LibraryDetailPane');
    const item = {
      id: 'lib-existing', title: 'Update profile', note: '', category: '', defaultDuration: 30,
      createdAt: '2026-12-10T00:00:00Z', isUrgent: false, isImportant: false, dueDate: null, subtasks: [],
    };
    const literalItem = {
      id: 'lib-literal', title: 'Friday review', note: '', category: '', defaultDuration: 30,
      createdAt: '2026-12-10T00:00:00Z', isUrgent: false, isImportant: false, dueDate: null, subtasks: [],
    };
    store.setState({ items: [item, literalItem], categories: [{ value: 'film', label: 'Film' }] });

    const view = render(<LibraryDetailPane item={item} onClose={() => {}} />);
    const input = screen.getByPlaceholderText('What needs doing…') as HTMLInputElement;

    // Appending natural-language text shows live removable chips and auto-saves parsed fields
    fireEvent.change(input, { target: { value: 'Update profile tomorrow for 45m //film' } });
    expect(screen.getByRole('button', { name: 'Discard Due tomorrow' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Discard 45m' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Discard Film' })).toBeInTheDocument();

    act(() => vi.advanceTimersByTime(650));
    let saved = store.getState().items.find((i) => i.id === 'lib-existing')!;
    expect(saved.title).toBe('Update profile');
    expect(saved.dueDate).toBe('2026-12-17');
    expect(saved.defaultDuration).toBe(45);
    expect(saved.category).toBe('film');

    // Dismissing a chip keeps that phrase as literal title text and reverts its attribute
    fireEvent.click(screen.getByRole('button', { name: 'Discard Due tomorrow' }));
    act(() => vi.advanceTimersByTime(650));
    saved = store.getState().items.find((i) => i.id === 'lib-existing')!;
    expect(saved.title).toBe('Update profile tomorrow');
    expect(saved.dueDate).toBeNull();

    // Switching to an existing task whose saved title already contains a weekday does not re-parse old literal words
    view.rerender(<LibraryDetailPane item={literalItem} onClose={() => {}} />);
    expect(screen.queryByRole('button', { name: /Discard Due/ })).not.toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('What needs doing…'), { target: { value: 'Friday review tomorrow' } });
    expect(screen.getByRole('button', { name: 'Discard Due tomorrow' })).toBeInTheDocument();
  } finally {
    cleanup();
    vi.useRealTimers();
  }
});

it('hides a Library task and returns it from the collapsed Hidden section', async () => {
  const cache = await import('@/lib/ownedDeviceCache'); cache.openVerifiedOwnedCache(owner);
  const { useLibraryStore: store } = await import('@/store/libraryStore');
  const { useTaskStore } = await import('@/store/taskStore'); useTaskStore.setState({ viewMode: 'day' });
  const id = store.getState().addFromSchedule({ title: 'Order lumber' });
  store.setState({ panelOpen: true, sidebarMode: true, hideAvailable: true });
  const { LibraryPanel } = await import('@/components/LibraryPanel');
  const { LibraryDetailPane } = await import('@/components/LibraryDetailPane');
  const editor = render(<LibraryDetailPane item={store.getState().items.find(item => item.id === id)!} onClose={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: /^Hide until$/ }));
  fireEvent.click(screen.getByRole('menuitem', { name: /Tomorrow/ }));
  expect(store.getState().items.find(item => item.id === id)?.hiddenUntil).toBeTruthy();
  // Close the editor before examining the collapsed section.
  editor.unmount();
  render(<LibraryPanel />);
  const hidden = screen.getByRole('button', { name: 'Hidden tasks (1)' });
  expect(hidden).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(hidden);
  expect(screen.getByRole('button', { name: 'Show now' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Show now' }));
  expect(store.getState().items.find(item => item.id === id)?.hiddenUntil).toBeUndefined();
  expect(screen.queryByRole('button', { name: 'Hidden tasks (1)' })).not.toBeInTheDocument();
});

it('locks background scroll and leaves bottom nav clear on mobile Library, and centers the detail modal', async () => {
  const prevWidth = window.innerWidth;
  const prevOverflow = document.body.style.overflow;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
  try {
    const { useLibraryStore: store } = await import('@/store/libraryStore');
    const { LibraryPanel } = await import('@/components/LibraryPanel');
    const { LibraryEditModal } = await import('@/components/LibraryEditModal');
    const item = {
      id: 'mob-lib-1', title: 'Grant Nookies', note: '', category: '', defaultDuration: 15,
      createdAt: '2026-12-10T00:00:00Z', isUrgent: false, isImportant: false, dueDate: null, subtasks: [],
    };
    store.setState({ items: [item], panelOpen: true, sidebarMode: false });

    const { container } = render(<LibraryPanel />);
    const panel = container.querySelector('[data-library-panel]') as HTMLElement;
    expect(panel.className).toContain('z-[35]');
    expect(panel.className).toContain('bottom-[calc(64px+env(safe-area-inset-bottom,0px))]');
    expect(document.body.style.overflow).toBe('hidden');

    act(() => store.getState().setPanelOpen(false));
    expect(document.body.style.overflow).toBe(prevOverflow);

    const modalView = render(<LibraryEditModal item={item} onClose={() => {}} />);
    const overlay = modalView.container.querySelector('.paper-sheet-overlay') as HTMLElement;
    expect(overlay.className).toContain('items-center');
    expect(overlay.className).not.toContain('items-end');
    expect(modalView.getByRole('button', { name: 'More options' }).closest('.paper-sheet-head')).not.toBeNull();
  } finally {
    document.body.style.overflow = prevOverflow;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: prevWidth });
  }
});
