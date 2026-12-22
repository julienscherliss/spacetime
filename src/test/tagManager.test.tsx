// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TagManagerPanel } from '@/components/TagManagerPanel';
import { TaskReminders } from '@/components/TaskReminders';
import { tagDefaultsKey } from '@/lib/accountContinuity';
import { reminderTimes } from '@/lib/reminderTiming';
import { useBillingStore } from '@/store/billingStore';
import { resolveWork } from '@/lib/billing/work';
import { tagHierarchy } from '@/lib/tagHierarchy';
import { tagMatches } from '@/lib/analytics';
import { TagPicker } from '@/components/TagPicker';
import { useLibraryStore } from '@/store/libraryStore';

vi.mock('@/lib/ownedDeviceCache', () => ({
  accountCacheStorage: { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() },
}));
vi.mock('@/hooks/useCurrentTime', () => ({ useCurrentTime: () => ({ dateStr: '2026-12-21' }) }));
vi.mock('@/store/billingNavStore', () => ({ openBillingFor: vi.fn() }));
vi.mock('@/store/taskStore', async () => ({ useTaskStore: (await import('zustand')).create(() => ({ tasks: [] })) }));
vi.mock('@/store/clientStore', async () => ({
  useClientStore: (await import('zustand')).create(() => ({ loaded: true, clients: [{ id: 'a', name: 'Alder Films' }] })),
}));
vi.mock('@/store/invoiceStyleStore', async () => ({
  useInvoiceStyleStore: (await import('zustand')).create(() => ({ style: { defaultCurrency: 'USD' } })),
}));
vi.mock('@/store/billingStore', async () => ({
  useBillingStore: (await import('zustand')).create(() => ({
    loaded: true, settings: [{ tagValue: 'coast', clientId: 'a', clientName: 'Alder Films', billable: true }],
  })),
}));
vi.mock('@/components/NewProjectForm', () => ({ NewProjectForm: () => null }));

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const input = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const show = (initialTag?: string) => render(<TagManagerPanel open initialTag={initialTag} onClose={vi.fn()} />);
const categories = () => useLibraryStore.getState().categories;

beforeEach(() => {
  useLibraryStore.setState({
    ...useLibraryStore.getInitialState(),
    categories: [
      { value: 'coast', label: 'Coast' }, { value: 'coast/edit', label: 'Coast / Edit' },
      { value: 'home', label: 'Home' }, { value: 'pottery', label: 'Pottery' },
    ],
  });
  useLibraryStore.getState().addItem('Review the cut', 'coast');
});
afterEach(cleanup);

it('renames a parent while preserving task references, billing and descendant paths', () => {
  show('coast');
  click('Rename');
  input('Tag name', 'Ocean');
  click('Save name');
  expect(categories().find(c => c.value === 'coast/edit')?.label).toBe('Ocean / Edit');
  expect(useLibraryStore.getState().items[0].category).toBe('coast');
  expect(screen.getByRole('button', { name: /Ocean.*Alder Films/ })).toBeTruthy();
  expect(screen.queryByText('Move to Personal')).toBeNull();
});

it('keeps a conflicting rename open and leaves the original name intact', () => {
  show('home');
  click('Rename');
  input('Tag name', 'pottery');
  click('Save name');
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(categories().find(c => c.value === 'home')?.label).toBe('Home');
});

it('confirms archiving, clears a hidden Space filter and restores ancestors with a child', () => {
  useLibraryStore.getState().setFilter({ category: 'coast/edit' });
  show('coast');
  click('Archive');
  click('Cancel');
  expect(categories().some(c => c.archived)).toBe(false);
  click('Archive');
  click('Archive tag');
  expect(categories().filter(c => c.archived)).toHaveLength(2);
  expect(useLibraryStore.getState().filters.category).toBe('all');
  click('Archived (2)');
  click('Restore Coast / Edit');
  click('Back to tags');
  expect(categories().some(c => c.archived)).toBe(false);
  expect(useLibraryStore.getState().items[0].category).toBe('coast');
});

it('finds tags by client or name and creates a subtag without leaving the list', async () => {
  show();
  input('Search tags', '//alder');
  expect(screen.getByText('Coast')).toBeTruthy();
  expect(screen.queryByText('Pottery')).toBeNull();
  input('Search tags', '#pottery');
  click('Pottery');
  click('Add subtag');
  input('New subtag', 'Glaze');
  click('Save name');
  await waitFor(() => expect(categories().some(c => c.value === 'pottery/glaze')).toBe(true));
  expect(await screen.findByText('Glaze')).toBeTruthy();
});

it('returns to the picker without assigning a different tag or closing the task', () => {
  const change = vi.fn();
  const close = vi.fn();
  render(<TagPicker value="coast" onChange={change} onClose={close} canOpenBilling={false} />);
  click('Edit Home');
  expect(screen.queryByText('Billing')).toBeNull();
  click('Rename');
  input('Tag name', 'House');
  click('Save name');
  click('Close tags');
  expect(change).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  click('House');
  expect(change).toHaveBeenCalledWith('home');
  expect(close).toHaveBeenCalledOnce();
});

it('lets a tag icon change in place and returns to the same row', () => {
  show('home');
  click('Change icon');
  fireEvent.change(screen.getByPlaceholderText('Search icons…'), { target: { value: 'Bike' } });
  fireEvent.click(screen.getByTitle('Bike'));
  expect(categories().find(c => c.value === 'home')?.icon).toBe('Bike');
  expect(screen.getByText('Rename')).toBeTruthy();
});

it('does not create on blur or on Escape', () => {
  show();
  click('New tag');
  input('New tag name', 'Unfinished');
  fireEvent.blur(screen.getByLabelText('New tag name'));
  fireEvent.keyDown(screen.getByLabelText('New tag name'), { key: 'Escape' });
  expect(screen.queryByLabelText('New tag name')).toBeNull();
  expect(categories()).toHaveLength(4);
});

it('folds groups independently and restores their state after searching hidden tags', () => {
  show();
  click('Work');
  expect(screen.queryByText('Coast')).toBeNull();
  expect(screen.getByText('Home')).toBeTruthy();
  click('Personal');
  expect(screen.queryByText('Home')).toBeNull();
  input('Search tags', '#edit');
  expect(screen.getByText('Edit')).toBeTruthy();
  input('Search tags', '');
  expect(screen.queryByText('Edit')).toBeNull();
  click('Work');
  expect(screen.getByText('Edit')).toBeTruthy();
  expect(screen.queryByText('Home')).toBeNull();
});

it('folds nested subtags independently from editing and remembers child folds', () => {
  useLibraryStore.getState().addCategory('Coast / Edit / Color', 'coast/edit/color');
  show('coast');
  click('Subtags of Edit');
  expect(screen.queryByText('Color')).toBeNull();
  click('Subtags of Coast');
  expect(screen.queryByText('Edit')).toBeNull();
  expect(screen.getByText('Rename')).toBeTruthy();
  click('Subtags of Coast');
  expect(screen.getByText('Edit')).toBeTruthy();
  expect(screen.queryByText('Color')).toBeNull();
  click('Subtags of Edit');
  expect(screen.getByText('Color')).toBeTruthy();
});

it('reveals a new subtag inside a folded parent and keeps unrelated sections closed', async () => {
  show('coast');
  click('Personal');
  click('Subtags of Coast');
  click('Add subtag');
  input('New subtag', 'Sound');
  click('Save name');
  expect(await screen.findByText('Sound')).toBeTruthy();
  expect(screen.queryByText('Home')).toBeNull();
});

it('opens quick add in the shared name field, including from a subtag filter', () => {
  const view = render(<TagManagerPanel open startCreating onClose={vi.fn()} />);
  expect(screen.getByLabelText('New tag name')).toHaveFocus();
  view.unmount();
  render(<TagManagerPanel open initialTag="coast" startCreating onClose={vi.fn()} />);
  expect(screen.getByLabelText('New subtag')).toHaveFocus();
});

function drag(from: string, to: string, inspect?: () => void, dx = 0, cancel = false) {
  const source = screen.getByText(from).closest('button')!;
  vi.stubGlobal('PointerEvent', MouseEvent);
  let hit: Element = source;
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => hit });
  try {
    fireEvent.pointerDown(source, { button: 0, clientX: 100, clientY: 10 });
    fireEvent.pointerMove(source, { clientX: 107, clientY: 10 });
    hit = screen.getByText(to, { selector: ':not(.st-tags-ghost > *)' });
    const coords = { clientX: 100 + dx, clientY: dx ? 10 : 80 };
    fireEvent.pointerMove(source, coords);
    inspect?.();
    if (cancel) fireEvent.pointerCancel(source);
    fireEvent.pointerUp(source, coords);
  } finally {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(document, 'elementFromPoint');
  }
}

it('shows the pending destination and pulls a tag left one level at a time', () => {
  useLibraryStore.getState().addCategory('Coast / Edit / Color', 'coast/edit/color');
  show();
  drag('Color', 'Color', () => {
    expect(document.querySelector('.st-tags-ghost')).toHaveTextContent('ColorCoast');
    expect(document.querySelector('[data-drop]')).toHaveTextContent('Up to Coast');
    expect(tagHierarchy(categories()).parent('coast/edit/color')).toBe('coast/edit');
  }, -36);
  expect(tagHierarchy(categories()).parent('coast/edit/color')).toBe('coast');
  drag('Color', 'Color', undefined, -36);
  expect(tagHierarchy(categories()).parent('coast/edit/color')).toBe('');
  expect(document.querySelector('.st-tags-ghost')).toBeNull();
});

it('offers a direct top-level drop, cancels cleanly and explains group boundaries', () => {
  useLibraryStore.getState().addCategory('Coast / Edit / Color', 'coast/edit/color');
  show();
  drag('Color', 'Work · Top level', () => {
    expect(document.querySelector('[data-drop]')).toHaveTextContent('Work · Top level');
  }, 0, true);
  expect(tagHierarchy(categories()).parent('coast/edit/color')).toBe('coast/edit');
  drag('Color', 'Personal', () => {
    expect(screen.getByText('Work and Personal stay separate')).toBeVisible();
    expect(document.querySelector('[data-drop]')).toBeNull();
  });
  expect(tagHierarchy(categories()).parent('coast/edit/color')).toBe('coast/edit');
  drag('Color', 'Work · Top level');
  expect(tagHierarchy(categories()).parent('coast/edit/color')).toBe('');
});

it('drags a branch inside a folded tag and back out using the move menu', () => {
  const store = useLibraryStore.getState();
  store.addCategory('Home / Repairs', 'home/repairs');
  store.addCategory('Pottery / Clay', 'pottery/clay');
  store.addItem('Buy paint', 'home/repairs');
  show();
  click('Subtags of Pottery');
  drag('Home', 'Pottery');
  expect(screen.getByText('Repairs')).toBeVisible();
  expect(tagHierarchy(categories()).path('home/repairs')).toEqual(['pottery', 'home', 'home/repairs']);
  expect(categories().find(c => c.value === 'home/repairs')?.label).toBe('Pottery / Home / Repairs');
  store.setFilter({ category: 'pottery' });
  expect(store.getFilteredItems().map(i => i.title)).toEqual(['Buy paint']);
  expect(screen.queryByText('Rename')).toBeNull();
  click('Home');
  click('Move…');
  click('Personal · Top level');
  expect(tagHierarchy(categories()).parent('home')).toBe('');
  expect(store.getFilteredItems()).toHaveLength(0);
  expect(categories().find(c => c.value === 'home/repairs')?.label).toBe('Home / Repairs');
});

it('keeps completed work in the same billing project while Space and Insights follow its new path', () => {
  const store = useLibraryStore.getState();
  store.addCategory('Coast / Edit / Color', 'coast/edit/color');
  store.addCategory('Coast / Sound', 'coast/sound');
  store.addItem('Mix reference', 'coast/edit/color');
  const settings = useBillingStore.getState().settings;
  const tasks = [{ id: 'finished', category: 'coast/edit/color', duration: 55, completed: true, date: '2026-12-21' }];
  const before = resolveWork(tasks, settings);
  expect(before.byProject.get('coast')?.[0].minutes).toBe(55);
  show();
  drag('Color', 'Sound');
  expect(tagHierarchy(categories()).parent('coast/edit/color')).toBe('coast/sound');
  expect(useLibraryStore.getState().items.find(i => i.title === 'Mix reference')?.category).toBe('coast/edit/color');
  expect(resolveWork(tasks, useBillingStore.getState().settings)).toEqual(before);
  expect(tagMatches(tasks[0].category, 'coast/sound', categories())).toBe(true);
  expect(tagMatches(tasks[0].category, 'coast/edit', categories())).toBe(false);
  drag('Sound', 'Home');
  expect(tagHierarchy(categories()).parent('coast/sound')).toBe('coast');
  drag('Sound', 'Work');
  expect(tagHierarchy(categories()).parent('coast/sound')).toBe('');
  expect(resolveWork(tasks, useBillingStore.getState().settings)).toEqual(before);
});

it('refuses cycles, duplicate siblings, archived targets, excess depth and unsupported storage', () => {
  const store = useLibraryStore.getState();
  store.addCategory('Home / Studio', 'home/studio');
  store.addCategory('Pottery / Studio', 'pottery/studio');
  store.addCategory('Home / Studio / Tools', 'home/studio/tools');
  expect(store.reparentTag('home', 'home/studio')).toBe(false);
  expect(store.reparentTag('home/studio', 'pottery')).toBe(false);
  expect(store.reparentTag('pottery', 'home/studio/tools')).toBe(false);
  store.archiveCategory('home');
  expect(store.reparentTag('pottery', 'home')).toBe(false);
  store.unarchiveCategory('home');
  useLibraryStore.setState({ nestingAvailable: false });
  expect(store.reparentTag('pottery', 'home')).toBe(false);
});

it('keeps reminder defaults through a move, respects task overrides, and clears the default', () => {
  const key = tagDefaultsKey('test-tags');
  localStorage.removeItem(key);
  const panel = () => render(<TaskReminders account="test-tags"><TagManagerPanel open initialTag="home" onClose={vi.fn()} /></TaskReminders>);
  const view = panel();
  click('Reminders');
  click('15 min before');
  click('At start');
  click('Done');
  drag('Home', 'Pottery');
  const defaults = JSON.parse(localStorage.getItem(key)!);
  expect(reminderTimes({ category: 'home' }, defaults)).toEqual([0, 15]);
  expect(reminderTimes({ category: 'home', reminders: [30] }, defaults)).toEqual([30]);
  expect(reminderTimes({ category: 'home', remindersMuted: true }, defaults)).toEqual([]);
  expect(reminderTimes({ category: 'pottery' }, defaults)).toEqual([]);
  view.unmount();
  panel();
  expect(screen.getByLabelText('Default reminders on')).toBeTruthy();
  click('Reminders');
  click('Clear');
  click('Cancel');
  expect(screen.getByLabelText('Default reminders on')).toBeTruthy();
  click('Reminders');
  click('Clear');
  click('Done');
  expect(screen.queryByLabelText('Default reminders on')).toBeNull();
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual({});
  localStorage.removeItem(key);
});
