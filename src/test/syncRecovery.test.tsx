import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';

describe('failed-save and account recovery guards', () => {
  beforeEach(() => { vi.resetModules(); localStorage.clear(); vi.unstubAllEnvs(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  async function harness(native = false, owned = false) {
    if (owned) { vi.stubEnv('VITE_AUTH_BACKEND', 'owned'); vi.stubEnv('VITE_SUPABASE_URL', 'https://zzoeywmurqiqticikyaf.supabase.co'); }
    else { vi.stubEnv('VITE_AUTH_BACKEND', 'lovable'); }
    const userA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const userB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    let authId = userA;
    let authFailure = false;
    let fail = true;
    const id = '11111111-1111-4111-8111-111111111111';
    const rows: Record<string, any[]> = {
      tasks: [{ id, user_id: userA, title: 'Server task', type: 'one-time', date: '2026-10-04',
        created_at: '2026-10-04T00:00:00Z', group_order: 0 }],
      library_items: [{ id, user_id: userA, title: 'Server library' }],
      library_categories: [{ id, user_id: userA, value: 'work', label: 'Work' }],
    };
    let deferTasks: Promise<any> | null = null;
    const ranges = Object.fromEntries(Object.keys(rows).map(table => [table, vi.fn(() =>
      table === 'tasks' && deferTasks ? deferTasks : Promise.resolve({ data: structuredClone(rows[table]), error: null }))]));
    const writes = Object.fromEntries(Object.keys(rows).map(table => [table, vi.fn((values?: any[]) => {
      if (!fail && values) for (const value of values) {
        const index = rows[table].findIndex(row => table === 'library_categories' ? row.value === value.value : row.id === value.id);
        if (index < 0) rows[table].push(value); else rows[table][index] = { ...rows[table][index], ...value };
      }
      return Promise.resolve({ error: fail ? { message: 'offline' } : null });
    })]));
    const handlers: Record<string, (payload: any) => void> = {};
    let status: ((state: string) => void) | undefined;
    const channel = { on: vi.fn((_kind, config, callback) => { handlers[config.table] = callback; return channel; }),
      subscribe: vi.fn((callback) => { status = callback; callback?.('SUBSCRIBED'); return channel; }) };
    let appState: ((value: { isActive: boolean }) => Promise<void>) | undefined;
    vi.doMock('@capacitor/app', () => ({ App: { addListener: vi.fn(async (_event, callback) => {
      appState = callback; return { remove: vi.fn() };
    }) } }));
    vi.doMock('@/utils/nativePlatform', () => ({ isNativePlatform: () => native, isElectron: () => false }));
    vi.doMock('@/integrations/supabase/client', () => ({ supabase: {
      from: (table: string) => ({ select: () => ({ eq: () => ({ order() { return this; }, range: ranges[table] }) }),
        upsert: writes[table], update: (patch: any) => ({ eq: () => ({ eq: () => {
          if (!fail) rows[table][0] = { ...rows[table][0], ...patch };
          return writes[table]();
        } }) }) }),
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: authId } }, error: authFailure ? { message: 'offline' } : null })), getSession: async () => ({ data: { session: null } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }) },
      channel: () => channel, removeChannel: vi.fn(),
    } }));
    const React = await import('react');
    const sync = await import('@/hooks/useDataSync');
    const { useTaskStore: tasks } = await import('@/store/taskStore');
    const { useLibraryStore: library } = await import('@/store/libraryStore');
    let prepare!: () => Promise<boolean>;
    function Harness({ userId }: { userId: string }) {
      prepare = sync.useDataSync({ id: userId } as any).prepareSignOut;
      return null;
    }
    let view = render(React.createElement(Harness, { userId: userA }));
    await waitFor(() => expect(sync.isInitialSyncComplete()).toBe(true));
    return { rows, ranges, writes, handlers, tasks, library, sync, userA, userB, prepareSignOut: () => prepare(),
      restart: async () => { view.unmount(); view = render(React.createElement(Harness, { userId: authId })); await waitFor(() => expect(sync.isInitialSyncComplete()).toBe(true)); },
      unmount: () => view.unmount(),
      rejoin: () => status?.('SUBSCRIBED'),
      denyAuth: () => { authFailure = true; }, allowAuth: () => { authFailure = false; },
      resume: async () => {
        if (native) { await waitFor(() => expect(appState).toBeDefined()); await appState!({ isActive: false }); await appState!({ isActive: true }); }
        else {
          Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
          fireEvent(document, new Event('visibilitychange'));
          Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
          fireEvent(document, new Event('visibilitychange'));
        }
      }, succeed: () => { fail = false; }, defer: (promise: Promise<any>) => { deferTasks = promise; },
      switchUser: (id = userB) => { authId = id; view.rerender(React.createElement(Harness, { userId: id })); } };
  }

  it('saves the very last task and Space edits on sign-out and keeps them editable after an offline failure', async () => {
    const h = await harness(false, true);
    h.tasks.setState({ tasks: h.tasks.getState().tasks.map(task => ({ ...task, title: 'Pending edit' })) });
    h.library.setState({ items: h.library.getState().items.map(item => ({ ...item, title: 'New Space title' })) });
    expect(await h.prepareSignOut()).toBe(false);
    expect(h.tasks.getState().tasks[0].title).toBe('Pending edit');
    expect(h.library.getState().items[0].title).toBe('New Space title');
    h.succeed();
    h.tasks.setState({ tasks: h.tasks.getState().tasks.map(task => ({ ...task, title: 'Final edit' })) });
    expect(await h.prepareSignOut()).toBe(true);
    expect(h.rows.tasks[0].title).toBe('Final edit');
    expect(h.rows.library_items[0].title).toBe('New Space title');
    expect(await h.prepareSignOut()).toBe(true);
    expect(h.writes.tasks).toHaveBeenCalledTimes(2);
  });

  it.each([true, false])('retries open offline edits without moving the user on reconnect (native=%s)', async native => {
    const h = await harness(native, true);
    const entry = vi.fn();
    window.addEventListener('app-entry:refresh', entry);
    try {
      h.tasks.setState({ viewMode: 'week', tasks: h.tasks.getState().tasks.map(t => ({ ...t, duration: 45 })) });
      h.library.setState({
        items: h.library.getState().items.map(i => ({ ...i, title: 'Scout trail' })),
        categories: [{ value: 'work', label: 'Film' }],
      });
      await waitFor(() => expect(h.writes.library_categories).toHaveBeenCalledOnce());
      // A failed reconnect must not replace the phone copy with stale server data.
      fireEvent(window, new Event('online'));
      await waitFor(() => expect(h.writes.tasks).toHaveBeenCalledTimes(2));
      expect(h.ranges.tasks).toHaveBeenCalledOnce();
      expect(h.tasks.getState().tasks[0].duration).toBe(45);
      h.rows.tasks[0].title = 'Renamed on another device';
      h.rows.library_items[0].note = 'Added on another device';
      h.succeed();
      fireEvent(window, new Event('online'));
      h.rejoin();
      await waitFor(() => expect(h.tasks.getState().tasks[0].title).toBe('Renamed on another device'));
      expect(h.ranges.tasks).toHaveBeenCalledTimes(2);
      expect(h.rows.tasks[0].duration).toBe(45);
      expect(h.rows.library_items[0].title).toBe('Scout trail');
      expect(h.library.getState().items[0].note).toBe('Added on another device');
      expect(h.rows.library_categories[0].label).toBe('Film');
      expect(h.tasks.getState().viewMode).toBe('week');
      expect(entry).not.toHaveBeenCalled();
    } finally { window.removeEventListener('app-entry:refresh', entry); }
  });

  it('catches up after a dropped realtime connection without a browser online event', async () => {
    const h = await harness(true, true);
    h.rows.tasks[0].title = 'Missed update';
    h.rejoin();
    await waitFor(() => expect(h.tasks.getState().tasks[0].title).toBe('Missed update'));
    expect(h.writes.tasks).not.toHaveBeenCalled();
  });

  it('automatically sends verified pending edits on next launch without another user action', async () => {
    const h = await harness(true, true);
    h.tasks.setState({ tasks: h.tasks.getState().tasks.map(t => ({ ...t, time: '11:15' })) });
    await waitFor(() => expect(h.writes.tasks).toHaveBeenCalledOnce());
    h.succeed();
    await h.restart();
    await waitFor(() => expect(h.rows.tasks[0].time).toBe('11:15'));
    expect(h.writes.tasks).toHaveBeenCalledTimes(2);
    expect(h.rows.tasks).toHaveLength(1);
  });

  it('replays an offline edit after restart when a different task was added on the Mac', async () => {
    const h = await harness(true, true);
    h.tasks.setState({ tasks: h.tasks.getState().tasks.map(t => ({ ...t, duration: 45 })) });
    await waitFor(() => expect(h.writes.tasks).toHaveBeenCalledOnce());
    h.rows.tasks.push({ ...h.rows.tasks[0], id: crypto.randomUUID(), title: 'New Mac task', duration: 20 });
    h.succeed();
    await h.restart();
    await waitFor(() => expect(h.rows.tasks[0].duration).toBe(45));
    expect(h.tasks.getState().tasks.map(t => t.title)).toEqual(['Server task', 'New Mac task']);
    expect(h.rows.tasks[1].duration).toBe(20);
    expect(h.writes.tasks).toHaveBeenCalledTimes(2);
    const { ownedReviewCount } = await import('@/lib/ownedDeviceCache');
    expect(ownedReviewCount()).toBe(0);
  });

  it('restores a pending Space note and retains a separate new item from the other device', async () => {
    const h = await harness(true, true);
    h.library.getState().updateItem(h.rows.library_items[0].id, { note: 'Pick up by noon' });
    await waitFor(() => expect(h.writes.library_items).toHaveBeenCalledOnce());
    h.rows.library_items.push({ id: crypto.randomUUID(), user_id: h.userA, title: 'Pack tripod' });
    h.succeed();
    await h.restart();
    await waitFor(() => expect(h.rows.library_items[0].note).toBe('Pick up by noon'));
    expect(h.library.getState().items.map(i => i.title)).toEqual(['Server library', 'Pack tripod']);
    expect(h.writes.library_items).toHaveBeenCalledTimes(2);
  });

  it('recognizes a lost write acknowledgment after restart without sending a duplicate', async () => {
    const h = await harness(false, true);
    h.tasks.setState({ tasks: h.tasks.getState().tasks.map(t => ({ ...t, duration: 45 })) });
    await waitFor(() => expect(h.writes.tasks).toHaveBeenCalledOnce());
    h.rows.tasks[0].duration = 45;
    h.succeed();
    await h.restart();
    const { ownedReviewCount } = await import('@/lib/ownedDeviceCache');
    expect(ownedReviewCount()).toBe(0);
    expect(h.tasks.getState().tasks[0].duration).toBe(45);
    expect(h.writes.tasks).toHaveBeenCalledOnce();
  });

  it('protects concurrent edits to the same task after restart without replaying either over the other', async () => {
    const h = await harness(true, true);
    h.tasks.setState({ tasks: h.tasks.getState().tasks.map(t => ({ ...t, title: 'Offline phone' })) });
    await waitFor(() => expect(h.writes.tasks).toHaveBeenCalledOnce());
    h.rows.tasks[0].title = 'Online Mac';
    h.succeed();
    await h.restart();
    expect(h.tasks.getState().tasks[0].title).toBe('Online Mac');
    const { privateOwnedCopy } = await import('@/lib/ownedDeviceCache');
    expect(privateOwnedCopy()!.review[0].entries['task-storage']).toContain('Offline phone');
    expect(h.writes.tasks).toHaveBeenCalledOnce();
  });

  it('saves only moved tags, reloads explicit roots and preserves legacy accounts', async () => {
    const h = await harness();
    h.succeed();
    expect(h.library.getState().nestingAvailable).toBe(false);
    h.rows.library_categories[0].parent_value = null;
    h.rows.library_categories.push({ id: crypto.randomUUID(), value: 'work/edit', label: 'Work / Edit', parent_value: null },
      { id: crypto.randomUUID(), value: 'work/color', label: 'Work / Color', parent_value: null });
    await h.resume();
    await waitFor(() => expect(h.library.getState().nestingAvailable).toBe(true));
    expect(h.library.getState().reparentTag('work/color', 'work/edit')).toBe(true);
    await waitFor(() => expect(h.rows.library_categories[2].parent_value).toBe('work/edit'));
    expect(h.writes.library_categories.mock.calls[0][0]).toHaveLength(1);
    expect(h.library.getState().reparentTag('work/color', null)).toBe(true);
    await waitFor(() => expect(h.rows.library_categories[2].parent_value).toBe(''));
    await h.restart();
    expect(h.library.getState().categories.find(c => c.value === 'work/color')).toMatchObject({ parentValue: '', label: 'Color' });
    expect(h.writes.tasks).not.toHaveBeenCalled();
    expect(h.writes.library_items).not.toHaveBeenCalled();
  });

  it('opens a Mac schedule on native resume with the chosen time, checklist and reminder', async () => {
    const h = await harness(true, true);
    Object.assign(h.rows.tasks[0], { title: 'Glaze the bowls', date: '2026-12-22', time: '09:00', duration: 60,
      reminder_offsets: [5, 15], reminders_muted: false, subtasks: [{ id: 'a', title: 'Mix glaze', completed: false }] });
    h.rows.library_items[0].title = 'Wrap the gift';
    await h.resume();
    await waitFor(() => expect(h.tasks.getState().tasks[0]).toMatchObject({
      title: 'Glaze the bowls', time: '09:00', date: '2026-12-22', duration: 60,
      reminders: [5, 15], subtasks: [{ title: 'Mix glaze' }],
    }));
    expect(h.library.getState().items[0].title).toBe('Wrap the gift');
    expect(h.writes.tasks).not.toHaveBeenCalled();
  });

  it('a stale Space title edit leaves the other device’s note and completed state intact', async () => {
    const h = await harness(); h.succeed();
    Object.assign(h.rows.library_items[0], { note: 'Already wrapped', completed: true, completed_at: '2026-12-21T17:00:00Z' });
    h.library.setState({ items: h.library.getState().items.map(item => ({ ...item, title: 'Gift for Sam' })) });
    await waitFor(() => expect(h.rows.library_items[0].title).toBe('Gift for Sam'));
    expect(h.rows.library_items[0]).toMatchObject({ note: 'Already wrapped', completed: true, completed_at: '2026-12-21T17:00:00Z' });
  });

  it('ignores a delayed old snapshot even when a newer local save has finished', async () => {
    const h = await harness(); h.succeed();
    const before = structuredClone(h.rows.tasks);
    let release!: (value: unknown) => void;
    h.defer(new Promise(done => { release = done; }));
    const stale = h.sync.loadFromDB(before[0].user_id);
    h.tasks.setState({ tasks: h.tasks.getState().tasks.map(task => ({ ...task, title: 'Newer local edit' })) });
    expect(await h.sync.saveTasksNow(before[0].user_id)).toBe(true);
    release({ data: before, error: null });
    expect(await stale).toBe(false);
    expect(h.tasks.getState().tasks[0].title).toBe('Newer local edit');
  });

  it('sends the second Mac edit even if the first save is still in flight', async () => {
    const h = await harness(); h.succeed();
    const owner = h.rows.tasks[0].user_id;
    let finish!: (result: { error: null }) => void;
    h.writes.tasks.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    h.tasks.setState({ tasks: h.tasks.getState().tasks.map(task => ({ ...task, title: 'First edit' })) });
    const first = h.sync.saveTasksNow(owner);
    await waitFor(() => expect(finish).toBeDefined());
    h.tasks.setState({ tasks: h.tasks.getState().tasks.map(task => ({ ...task, title: 'Second edit' })) });
    const second = h.sync.saveTasksNow(owner);
    finish({ error: null });
    await Promise.all([first, second]);
    expect(h.rows.tasks[0].title).toBe('Second edit');
    expect(h.writes.tasks).toHaveBeenCalledTimes(2);
  });

  it('does not suppress a different edit to a recently saved task', async () => {
    const h = await harness(); h.succeed();
    h.tasks.setState({ tasks: h.tasks.getState().tasks.map(task => ({ ...task, duration: 60 })) });
    await h.sync.saveTasksNow(h.rows.tasks[0].user_id);
    h.rows.tasks[0].title = 'Phone edit';
    h.handlers.tasks({ eventType: 'UPDATE', new: structuredClone(h.rows.tasks[0]) });
    await waitFor(() => expect(h.tasks.getState().tasks[0].title).toBe('Phone edit'), { timeout: 1800 });
  });

  for (const [table, native] of [['tasks', false], ['library_items', false], ['library_categories', false], ['tasks', true]] as const) {
    it(`keeps unsaved ${table} through ${native ? 'native resume' : 'web resume and realtime'} and resolved API errors`, async () => {
      const h = await harness(native);
      if (table === 'tasks') h.tasks.setState({ tasks: h.tasks.getState().tasks.map(row => ({ ...row, title: 'Unsaved' })) });
      if (table === 'library_items') h.library.setState({ items: h.library.getState().items.map(row => ({ ...row, title: 'Unsaved' })) });
      if (table === 'library_categories') h.library.setState({ categories: [{ value: 'work', label: 'Unsaved' }] });
      await waitFor(() => expect(h.writes[table]).toHaveBeenCalled());
      await h.resume();
      h.handlers[table]({ eventType: 'UPDATE', new: { id: h.rows.tasks[0].id } });
      await new Promise(resolve => setTimeout(resolve, 500));
      expect(h.ranges.tasks).toHaveBeenCalledTimes(1);
      const label = table === 'tasks' ? h.tasks.getState().tasks[0].title : table === 'library_items'
        ? h.library.getState().items[0].title : h.library.getState().categories[0].label;
      expect(label).toBe('Unsaved');
    });
  }

  it('restores Library view preferences on real owned startup without restoring stale items or leaking preferences across accounts', async () => {
    const h = await harness(false, true);
    act(() => { h.library.getState().setShowDetails(true); h.library.getState().setDueHorizon('30d'); });
    h.rows.library_items[0].title = 'Fresh server library';
    h.unmount();
    const cache = await import('@/lib/ownedDeviceCache'); cache.closeOwnedCache();
    h.library.setState({ showDetails: false, dueHorizon: 'all', items: [] });
    await h.restart();
    expect(h.library.getState().showDetails).toBe(true);
    expect(h.library.getState().dueHorizon).toBe('30d');
    expect(h.library.getState().items[0].title).toBe('Fresh server library');
    expect(h.writes.library_items).not.toHaveBeenCalled();
    h.rows.tasks = []; h.rows.library_items = []; h.rows.library_categories = [];
    act(() => h.switchUser());
    await waitFor(() => expect(h.ranges.library_items).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(h.library.getState().showDetails).toBe(false));
    expect(h.library.getState().dueHorizon).toBe('all');
    expect(h.library.getState().items).toEqual([]);
  });

  it('restores shifted Day window and task view preferences on real owned refresh without stale task overwrite or cross-account leak', async () => {
    const h = await harness(false, true);
    act(() => {
      h.tasks.getState().setDayHours(8, 19);
      h.tasks.getState().setViewMode('week');
    });
    expect(h.tasks.getState().dayStartHour).toBe(8);
    expect(h.tasks.getState().dayEndHour).toBe(19);
    h.rows.tasks[0].title = 'Fresh server task';

    // Simulate full browser reload: memory starts back at defaults while owned cache stays on disk.
    h.unmount();
    const cache = await import('@/lib/ownedDeviceCache');
    cache.closeOwnedCache();
    h.tasks.setState({ dayStartHour: 6, dayEndHour: 21, viewMode: 'day', tasks: [] });
    await h.restart();

    expect(h.tasks.getState().dayStartHour).toBe(8);
    expect(h.tasks.getState().dayEndHour).toBe(19);
    expect(h.tasks.getState().viewMode).toBe('week');
    expect(h.tasks.getState().tasks[0].title).toBe('Fresh server task');
    expect(h.writes.tasks).not.toHaveBeenCalled();

    // Switching to another account isolates back to default preferences; returning restores account A.
    h.rows.tasks = []; h.rows.library_items = []; h.rows.library_categories = [];
    act(() => h.switchUser(h.userB));
    await waitFor(() => expect(h.ranges.tasks).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(h.tasks.getState().dayStartHour).toBe(6));
    expect(h.tasks.getState().dayEndHour).toBe(21);
    expect(h.tasks.getState().viewMode).toBe('day');

    act(() => h.switchUser(h.userA));
    await waitFor(() => expect(h.ranges.tasks).toHaveBeenCalledTimes(4));
    await waitFor(() => expect(h.tasks.getState().dayStartHour).toBe(8));
    expect(h.tasks.getState().dayEndHour).toBe(19);
  });

  it('keeps the Day window after the verified task cache is cleared and on native resume', async () => {
    const h = await harness(true, true);
    act(() => h.tasks.getState().setDayHours(9, 18));
    const cache = await import('@/lib/ownedDeviceCache');
    cache.accountCacheStorage.removeItem('task-storage');
    h.unmount();
    cache.closeOwnedCache();
    h.tasks.setState({ dayStartHour: 6, dayEndHour: 21, tasks: [] });
    await h.restart();
    expect(h.tasks.getState()).toMatchObject({ dayStartHour: 9, dayEndHour: 18 });
    expect(h.tasks.getState().tasks[0].title).toBe('Server task');
    await h.resume();
    expect(h.tasks.getState()).toMatchObject({ dayStartHour: 9, dayEndHour: 18 });
    expect(h.writes.tasks).not.toHaveBeenCalled();
  });

  it('keeps non-owned local Day window intact across authLoading boot and refresh', async () => {
    vi.stubEnv('VITE_AUTH_BACKEND', 'lovable');
    localStorage.setItem('task-storage', JSON.stringify({
      state: { tasks: [], dayStartHour: 7, dayEndHour: 20, viewMode: 'day' },
      version: 0,
    }));
    vi.doMock('@/integrations/supabase/client', () => ({ supabase: {
      from: () => ({ select: () => ({ eq: () => ({ order() { return this; }, range: async () => ({ data: [], error: null }) }) }) }),
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'user-1' } }, error: null })), getSession: async () => ({ data: { session: null } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }) },
      channel: () => ({ on: function () { return this; }, subscribe: function () { return this; } }),
      removeChannel: vi.fn(),
    } }));
    const React = await import('react');
    const sync = await import('@/hooks/useDataSync');
    const { useTaskStore: tasks } = await import('@/store/taskStore');
    function BootHarness({ user, loading }: { user: any; loading: boolean }) {
      sync.useDataSync(user, loading);
      return null;
    }
    const view = render(React.createElement(BootHarness, { user: null, loading: true }));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(localStorage.getItem('task-storage')).toContain('"dayStartHour":7');
    expect(tasks.getState().dayStartHour).toBe(7);
    expect(tasks.getState().dayEndHour).toBe(20);

    view.rerender(React.createElement(BootHarness, { user: { id: 'user-1' }, loading: false }));
    await waitFor(() => expect(sync.isInitialSyncComplete()).toBe(true));
    expect(tasks.getState().dayStartHour).toBe(7);
    expect(tasks.getState().dayEndHour).toBe(20);
    expect(localStorage.getItem('task-storage')).toContain('"dayStartHour":7');
    expect(localStorage.getItem('task-storage')).toContain('"dayEndHour":20');
  });

  it('desktop restart awaits acknowledged task/library/category saves and blocks a failed save', async () => {
    const h = await harness();
    const { prepareDesktopRestart } = await import('@/lib/desktopUpdates');
    h.tasks.setState({ tasks: h.tasks.getState().tasks.map(row => ({ ...row, title: 'Pending restart task' })) });
    h.library.setState({ items: h.library.getState().items.map(row => ({ ...row, title: 'Pending restart library' })) });
    h.library.setState({ categories: [{ value: 'work', label: 'Pending restart category' }] });
    expect(await prepareDesktopRestart()).toBe(false);
    expect(Object.values(h.writes).every(write => write.mock.calls.length > 0)).toBe(true);
    h.succeed();
    expect(await prepareDesktopRestart()).toBe(true);
  });

  it('desktop restart aborts when sign-out begins during an acknowledged save', async () => {
    const h = await harness(); h.succeed();
    const { prepareDesktopRestart } = await import('@/lib/desktopUpdates');
    let resolve!: (value: any) => void;
    h.writes.tasks.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    h.tasks.setState({ tasks: h.tasks.getState().tasks.map(row => ({ ...row, title: 'Save during sign-out' })) });
    const pending = prepareDesktopRestart();
    await waitFor(() => expect(resolve).toBeDefined());
    h.sync.markSigningOut();
    resolve({ error: null });
    expect(await pending).toBe(false);
  });

  it('rejects a read that began clean but finished after a local edit', async () => {
    const h = await harness();
    let resolve!: (value: any) => void;
    h.defer(new Promise(r => { resolve = r; }));
    const read = h.sync.loadFromDB(h.userA);
    h.tasks.setState({ tasks: h.tasks.getState().tasks.map(row => ({ ...row, title: 'New edit during read' })) });
    resolve({ data: h.rows.tasks, error: null });
    expect(await read).toBe(false);
    expect(h.tasks.getState().tasks[0].title).toBe('New edit during read');
  });

  it('quarantines the previous account rather than uploading its cache to an empty account', async () => {
    const h = await harness();
    const { useGoalsStore: goals } = await import('@/store/goalsStore');
    const { useReflectionStore: reflection } = await import('@/store/reflectionStore');
    const { useCalendarStore: calendar } = await import('@/store/calendarStore');
    goals.setState({ goals: [{ id: 'local-goal', title: 'Prior private goal' } as any], lastCelebrated: { 'local-goal': 'old' } });
    reflection.setState({ customReasons: ['Prior private reflection'] });
    calendar.setState({ completedEventIds: ['prior-event'], eventCategories: { 'prior-event': 'private-category' } });
    localStorage.setItem('do-task-store', JSON.stringify({ state: { tasks: [{ id: 'old', title: 'Prior account private task' }] } }));
    localStorage.setItem('do-library-store', JSON.stringify({ state: { items: [{ id: crypto.randomUUID(), title: 'Prior private library' }] } }));
    h.rows.tasks = []; h.rows.library_items = []; h.rows.library_categories = [];
    h.switchUser();
    await waitFor(() => expect(h.ranges.tasks).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(h.tasks.getState().tasks).toEqual([]));
    expect(h.library.getState().items).toEqual([]);
    expect(goals.getState().goals).toEqual([]);
    expect(reflection.getState().customReasons).toEqual([]);
    expect(calendar.getState().eventCategories).toEqual({});
    expect(Object.values(h.writes).every(write => write.mock.calls.length === 0)).toBe(true);
    expect(localStorage.getItem('spacetime-migration-recovery:v1')).toContain('Prior private library');
    expect(localStorage.getItem('spacetime-migration-recovery:v1')).toContain('Prior private goal');
    expect(localStorage.getItem('spacetime-migration-recovery:v1')).toContain('Prior private reflection');
  });

  it('resumes normal refetch after an acknowledged retry while retaining unrelated remote fields', async () => {
    const h = await harness();
    h.tasks.setState({ tasks: h.tasks.getState().tasks.map(row => ({ ...row, title: 'Unsaved' })) });
    await waitFor(() => expect(h.writes.tasks).toHaveBeenCalled());
    h.rows.tasks[0].duration = 90;
    h.succeed(); await h.resume();
    await waitFor(() => expect(h.ranges.tasks).toHaveBeenCalledTimes(2));
    expect(h.tasks.getState().tasks[0].title).toBe('Unsaved');
    expect(h.tasks.getState().tasks[0].duration).toBe(90);
  });

  it('keeps new owned goals/reflections/calendar across repeated restarts without filling the legacy journal', async () => {
    const h = await harness(false, true);
    const { useGoalsStore: goals } = await import('@/store/goalsStore');
    const { useReflectionStore: reflection } = await import('@/store/reflectionStore');
    const { useCalendarStore: calendar } = await import('@/store/calendarStore');
    const { quarantineDeviceCache, RECOVERY_KEY } = await import('@/lib/migrationRecovery');
    for (let i = 0; i < 20; i++) {
      const goal = goals.getState().addGoal({ tag: 'work', metric: 'completed-tasks', period: 'daily', target: i + 1 });
      reflection.setState({ customReasons: [`Reflection ${i}`] });
      calendar.setState({ completedEventIds: [`event-${i}`] });
      quarantineDeviceCache(localStorage); // actual pre-import bootstrap operation
      await h.restart();
      expect(goals.getState().goals.some(row => row.id === goal)).toBe(true);
      expect(reflection.getState().customReasons).toEqual([`Reflection ${i}`]);
      expect(calendar.getState().completedEventIds).toEqual([`event-${i}`]);
    }
    expect(localStorage.getItem(RECOVERY_KEY)).toBeNull();
  });

  it('retains A local work while B is signed in, and restores it only after A is verified again', async () => {
    const h = await harness(false, true);
    const { useGoalsStore: goals } = await import('@/store/goalsStore');
    const { privateOwnedCopy, currentOwnedCacheOwner } = await import('@/lib/ownedDeviceCache');
    goals.getState().addGoal({ tag: 'private-a', metric: 'completed-tasks', period: 'daily', target: 3 });
    const original = privateOwnedCopy()!.entries['spaacetime.goals.v1'];
    h.switchUser();
    await waitFor(() => expect(currentOwnedCacheOwner()).toBe(h.userB));
    await waitFor(() => expect(h.sync.isInitialSyncComplete()).toBe(true));
    expect(goals.getState().goals).toEqual([]);
    goals.getState().addGoal({ tag: 'private-b', metric: 'completed-tasks', period: 'daily', target: 4 });
    h.switchUser(h.userA);
    await waitFor(() => expect(goals.getState().goals[0]?.tag).toBe('private-a'));
    expect(privateOwnedCopy()!.entries['spaacetime.goals.v1']).toBe(original);
    expect(Object.values(h.writes).every(write => write.mock.calls.length === 0)).toBe(true);
  });

  it('restores failed owned task/library/category saves after restart against an unchanged server baseline, then retries', async () => {
    const h = await harness(false, true);
    h.tasks.setState({ tasks: h.tasks.getState().tasks.map(row => ({ ...row, title: 'Pending restart task' })) });
    h.library.setState({ items: h.library.getState().items.map(row => ({ ...row, title: 'Pending restart library' })),
      categories: h.library.getState().categories.map(row => ({ ...row, label: 'Pending restart category' })) });
    await waitFor(() => expect(h.writes.tasks).toHaveBeenCalled());
    await h.restart();
    expect(h.tasks.getState().tasks[0].title).toBe('Pending restart task');
    expect(h.library.getState().items[0].title).toBe('Pending restart library');
    expect(h.library.getState().categories[0].label).toBe('Pending restart category');
    h.succeed();
    expect(await h.sync.saveTasksNow(h.userA)).toBe(true);
    expect(h.rows.tasks[0].title).toBe('Pending restart task');
    await h.resume();
    await waitFor(() => expect(h.rows.library_items[0].title).toBe('Pending restart library'));
    await waitFor(() => expect(h.rows.library_categories[0].label).toBe('Pending restart category'));
    await h.restart();
    const { privateOwnedCopy } = await import('@/lib/ownedDeviceCache');
    expect(privateOwnedCopy()!.review).toEqual([]);
    expect(h.tasks.getState().tasks[0].title).toBe('Pending restart task');
  });

  for (const failurePoint of ['library'] as const) {
    it(`keeps the complete pending library through quota failure ${failurePoint} and retry`, async () => {
      const h = await harness(false, true);
      const { OWNED_CACHE_PREFIX, accountCacheStorage, privateOwnedCopy } = await import('@/lib/ownedDeviceCache');
      const key = OWNED_CACHE_PREFIX + h.userA;
      h.library.setState({ items: h.library.getState().items.map(row => ({ ...row, title: 'Pending item' })),
        categories: [{ value: 'work', label: 'Pending category' }] });
      await waitFor(() => expect(h.writes.library_categories).toHaveBeenCalled());
      // A real changed hydration write, rather than an identical-cache rewrite:
      // older store copies lack this persisted setting.
      const olderLibrary = JSON.parse(privateOwnedCopy()!.entries['do-library-store']!);
      delete olderLibrary.state.sidebarMode;
      accountCacheStorage.setItem('do-library-store', JSON.stringify(olderLibrary));
      const savedLibrary = privateOwnedCopy()!.entries['do-library-store'];
      let libraryWrite = false;
      let rejected = false;
      const durableCategoryLabels: string[][] = [];
      const originalAdapterWrite = accountCacheStorage.setItem;
      vi.spyOn(accountCacheStorage, 'setItem').mockImplementation((name, value) => {
        libraryWrite = name === 'do-library-store';
        try {
          originalAdapterWrite(name, value);
        } finally { libraryWrite = false; }
      });
      const awaitlessCodec = await import('@/lib/deviceStorageEncoding');
      const journalHelpers = await import('@/lib/ownedCacheJournal');
      const cacheFields = await import('@/lib/migrationRecovery');
      const originalStorageWrite = Storage.prototype.setItem;
      const storageSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function(name, value) {
        if (name === key) {
          const shouldFail = libraryWrite;
          if (shouldFail) {
            rejected = true;
            throw new DOMException('Simulated quota', 'QuotaExceededError');
          }
          const { decodeDeviceStorage } = awaitlessCodec;
          const parsed = JSON.parse(decodeDeviceStorage(value));
          const workspace = parsed.format === 2
            ? journalHelpers.replayJournal(parsed, JSON.parse(decodeDeviceStorage(parsed.checkpoint)), cacheFields.CACHE_FIELDS, decodeDeviceStorage)
            : parsed;
          const library = JSON.parse(workspace.entries['do-library-store']).state;
          durableCategoryLabels.push(library.categories.map((row: any) => row.label));
        }
        return originalStorageWrite.call(this, name, value);
      });
      await expect(h.restart()).rejects.toThrow();
      expect(rejected).toBe(true);
      expect(h.sync.isInitialSyncComplete()).toBe(false);
      const pending = JSON.parse(privateOwnedCopy()!.entries['do-library-store']!).state;
      expect(pending.items).toEqual(JSON.parse(savedLibrary!).state.items);
      expect(pending.categories).toEqual(JSON.parse(savedLibrary!).state.categories);
      expect(durableCategoryLabels.every(labels => labels.includes('Pending category'))).toBe(true);
      storageSpy.mockRestore();
      await h.restart();
      expect(h.library.getState().items[0].title).toBe('Pending item');
      expect(h.library.getState().categories).toEqual([{ value: 'work', label: 'Pending category' }]);
      expect(privateOwnedCopy()!.review).toEqual([]);
      h.succeed(); await h.resume();
      await waitFor(() => expect(h.rows.library_items[0].title).toBe('Pending item'));
      await waitFor(() => expect(h.rows.library_categories[0].label).toBe('Pending category'));
    });
  }

  it('restores an identical pending cache without writing it again even when storage is full', async () => {
    const h = await harness(false, true);
    h.library.setState({ items: h.library.getState().items.map(row => ({ ...row, title: 'Pending item' })),
      categories: [{ value: 'work', label: 'Pending category' }] });
    await waitFor(() => expect(h.writes.library_categories).toHaveBeenCalled());
    const writes = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    await h.restart();
    expect(writes).not.toHaveBeenCalled();
    expect(h.library.getState().items[0].title).toBe('Pending item');
    expect(h.library.getState().categories[0].label).toBe('Pending category');
  });

  it('does not schedule cloud saves for view changes but still saves task edits', async () => {
    const h = await harness(false, true);
    h.tasks.getState().setViewMode('week');
    h.library.getState().setPanelOpen(true);
    await new Promise(resolve => setTimeout(resolve, 400));
    for (const write of Object.values(h.writes)) expect(write).not.toHaveBeenCalled();
    h.tasks.setState({ tasks: h.tasks.getState().tasks.map(row => ({ ...row, title: 'Changed task' })) });
    await waitFor(() => expect(h.writes.tasks).toHaveBeenCalled());
  });

  it('preserves intentionally skipped library fields during a partial server refresh', async () => {
    const h = await harness(false, true);
    const categories = structuredClone(h.library.getState().categories);
    h.rows.library_items[0].title = 'Fresh remote item';
    h.rows.library_categories[0].label = 'Fresh remote category';
    expect(await h.sync.loadFromDB(h.userA, { skipTasks: true, skipCategories: true })).toBe(true);
    expect(h.library.getState().items[0].title).toBe('Fresh remote item');
    expect(h.library.getState().categories).toEqual(categories);
    const items = structuredClone(h.library.getState().items);
    expect(await h.sync.loadFromDB(h.userA, { skipTasks: true, skipLibrary: true })).toBe(true);
    expect(h.library.getState().items).toEqual(items);
    expect(h.library.getState().categories[0].label).toBe('Fresh remote category');
  });

  it('retains a changed-server conflict and deleted-row edit as review evidence without replay or resurrection', async () => {
    const h = await harness(false, true);
    const { privateOwnedCopy } = await import('@/lib/ownedDeviceCache');
    h.tasks.setState({ tasks: h.tasks.getState().tasks.map(row => ({ ...row, title: 'Pending conflicted edit' })) });
    await waitFor(() => expect(h.writes.tasks).toHaveBeenCalled());
    h.rows.tasks = []; // removed on the other backend/client
    Object.values(h.writes).forEach(write => write.mockClear());
    await h.restart();
    expect(h.tasks.getState().tasks).toEqual([]);
    expect(privateOwnedCopy()!.review[0].entries['task-storage']).toContain('Pending conflicted edit');
    await new Promise(resolve => setTimeout(resolve, 400));
    expect(Object.values(h.writes).every(write => write.mock.calls.length === 0)).toBe(true);
    await h.restart();
    expect(privateOwnedCopy()!.review).toHaveLength(1);
  });

  it('does not open an owned account cache when fresh account verification fails', async () => {
    const h = await harness(false, true);
    const { useGoalsStore: goals } = await import('@/store/goalsStore');
    const { OWNED_CACHE_PREFIX, currentOwnedCacheOwner } = await import('@/lib/ownedDeviceCache');
    goals.getState().addGoal({ tag: 'kept-private', metric: 'completed-tasks', period: 'daily', target: 3 });
    const raw = localStorage.getItem(OWNED_CACHE_PREFIX + h.userA);
    h.denyAuth(); h.unmount();
    // Mount a new guard with the same cached identity but a failing backend check.
    const React = await import('react');
    render(React.createElement(() => { h.sync.useDataSync({ id: h.userA } as any); return null; }));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(currentOwnedCacheOwner()).toBeNull();
    expect(goals.getState().goals).toEqual([]);
    expect(localStorage.getItem(OWNED_CACHE_PREFIX + h.userA)).toBe(raw);
    h.allowAuth();
    fireEvent(window, new Event('online'));
    await waitFor(() => expect(h.sync.isInitialSyncComplete()).toBe(true));
    expect(currentOwnedCacheOwner()).toBe(h.userA);
    expect(goals.getState().goals[0].tag).toBe('kept-private');
  });
});
