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

it.each(['sidebar', 'fullscreen', 'mobile'] as const)('hides only tasks more than ten calendar days away in the %s Library', async (surface) => {
  if (surface === 'mobile') vi.stubGlobal('innerWidth', 375);
  const cache = await import('@/lib/ownedDeviceCache'); cache.openVerifiedOwnedCache(owner);
  const { useLibraryStore: store } = await import('@/store/libraryStore');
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
    { title: 'Later personal task', dueDate: dateIn(20), category: 'personal', isUrgent: false },
    { title: 'Undated task', dueDate: null, category: 'work', isUrgent: true },
    { title: 'Completed future task', dueDate: dateIn(20), category: 'work', isUrgent: true, completed: true },
    { title: 'Deleted future task', dueDate: dateIn(20), category: 'work', isUrgent: true, deletedAt: dateIn(-1) },
  ].map((item, index) => ({ id: String(index), note: '', defaultDuration: 30, createdAt: new Date().toISOString(), isImportant: false, subtasks: [], ...item }));
  store.setState({ items, categories: [{ value: 'work', label: 'Work' }, { value: 'personal', label: 'Personal' }], panelOpen: true, hideFutureTasks: false, filters: { category: 'all', urgency: 'all', hasDueDate: null } });
  const { LibraryPanel } = await import('@/components/LibraryPanel');
  const view = render(<LibraryPanel />);
  const toggle = () => screen.getByRole('button', { name: 'Hide tasks due in more than 10 days' });
  expect(toggle()).toHaveAttribute('aria-pressed', 'false');
  expect(toggle()).toHaveTextContent('>10d');
  expect(screen.getByText('Eleven day task')).toBeInTheDocument();
  fireEvent.click(toggle());
  expect(toggle()).toHaveAttribute('aria-pressed', 'true');
  for (const title of ['Overdue task', 'Due today task', 'Ten day task', 'Undated task']) expect(screen.getByText(title)).toBeInTheDocument();
  for (const title of ['Eleven day task', 'Later personal task', 'Completed future task', 'Deleted future task']) expect(screen.queryByText(title)).not.toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('2 future tasks hidden');
  act(() => store.getState().setFilter({ category: 'work', urgency: 'urgent', hasDueDate: true }));
  expect(screen.getByRole('status')).toHaveTextContent('1 future task hidden');
  expect(screen.queryByText('Undated task')).not.toBeInTheDocument();
  expect(screen.getByText('Ten day task')).toBeInTheDocument();
  expect(store.getState().items).toEqual(items);
  fireEvent.click(toggle());
  expect(screen.getByText('Eleven day task')).toBeInTheDocument();
  expect(screen.queryByText('Later personal task')).not.toBeInTheDocument();
  fireEvent.click(toggle());
  view.unmount(); cache.closeOwnedCache();
  store.setState({ items: [], hideFutureTasks: false });
  cache.openVerifiedOwnedCache(owner);
  await act(async () => { await store.persist.rehydrate(); });
  expect(store.getState().hideFutureTasks).toBe(true);
  expect(store.getState().items).toEqual(items.map(item => ({ ...item })));
});

it('brings a future task into view when the 10 day window rolls forward', async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date(2026, 11, 4, 23, 59, 30));
    const { useLibraryStore: store } = await import('@/store/libraryStore');
    const { useTaskStore } = await import('@/store/taskStore'); useTaskStore.setState({ viewMode: 'day' });
    store.setState({ items: [{ id: 'future', title: 'Rolling task', dueDate: '2026-12-15', note: '', defaultDuration: 30,
      createdAt: '2026-12-04T00:00:00Z', category: '', isUrgent: false, isImportant: false, subtasks: [] }], panelOpen: true, hideFutureTasks: true });
    const { LibraryPanel } = await import('@/components/LibraryPanel');
    render(<LibraryPanel />);
    expect(screen.queryByText('Rolling task')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('1 future task hidden');
    act(() => { vi.setSystemTime(new Date(2026, 11, 5, 0, 0, 1)); fireEvent(window, new Event('focus')); });
    expect(screen.getByText('Rolling task')).toBeInTheDocument();
    expect(screen.queryByText('1 future task hidden')).not.toBeInTheDocument();
  } finally { cleanup(); vi.useRealTimers(); }
});
