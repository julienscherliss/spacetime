// @vitest-environment jsdom
import { cleanup, fireEvent, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PostgrestClient } from '@supabase/postgrest-js';
import type { User } from '@supabase/supabase-js';
import { chooseAppEntryDestination } from '@/lib/appEntryDestination';

const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const account = { id: owner, createdAt: '2026-12-21T22:00:00Z' };
const tagKey = 'spacetime.tagReminders.' + owner;
type Row = Record<string, unknown>;

// Exercise the actual REST query builders and app persistence. Only the HTTP
// boundary, auth, realtime socket and OS are simulated. No hosted requests.
function sharedBackend() {
  const tables: Record<string, Row[]> = { tasks: [], library_items: [], library_categories: [], account_continuity: [] };
  let offline = false;
  const failed = new Set<string>();
  const rest = new PostgrestClient('https://fixture.invalid', {
    fetch: async (input, init) => {
      const url = new URL(String(input));
      const table = url.pathname.slice(1);
      const rows = tables[table];
      if (!rows) throw new Error('Unexpected table ' + table);
      if (offline) {
        failed.add(table);
        return Response.json({ message: 'Offline fixture' }, { status: 400 });
      }
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      if (method === 'POST') {
        const key = table === 'account_continuity' ? 'user_id' : table === 'library_categories' ? 'value' : 'id';
        const items = Array.isArray(body) ? body : [body];
        for (const item of items) {
          if (item.user_id !== owner || !item[key]) throw Error('Missing ownership or identity');
          const prior = rows.find(row => row[key] === item[key]);
          if (prior) Object.assign(prior, item);
          else rows.push({ created_at: new Date().toISOString(), ...item });
        }
        return Response.json(items);
      }
      if (url.searchParams.get('user_id') !== 'eq.' + owner) throw Error('Missing owner filter');
      const selected = rows.filter(row => Array.from(url.searchParams).every(([field, filter]) => {
        if (!filter.startsWith('eq.')) return true;
        const value = row[field];
        return filter === 'eq.' + (Array.isArray(value) ? '{' + value.join(',') + '}' : String(value));
      }));
      if (method === 'PATCH') selected.forEach(row => Object.assign(row, body));
      return Response.json(selected);
    },
  });
  const channel = { on: () => channel, subscribe: () => channel };
  const supabase = {
    from: rest.from.bind(rest), channel: () => channel, removeChannel: vi.fn(),
    auth: {
      getSession: async () => ({ data: { session: null } }),
      getUser: async () => ({ data: { user: { id: owner } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
    },
  };
  return { supabase, tables, failed, connect: (online: boolean) => { offline = !online; } };
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetModules();
});

it('keeps the same schedule, lessons and reminder settings from a fresh Mac to an offline phone and back next morning', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-21T22:05:00Z'));
  // Match the owned build in vite.config.ts, which excludes test mode.
  vi.stubEnv('VITE_AUTH_BACKEND', 'owned');
  vi.stubEnv('VITE_TASK_REMINDER_SCHEMA', '1');
  vi.stubEnv('VITE_SUPABASE_URL', 'https://zzoeywmurqiqticikyaf.supabase.co');
  const backend = sharedBackend();
  const { tables } = backend;
  vi.doMock('@/integrations/supabase/client', () => ({ supabase: backend.supabase, usesOwnedAuth: true }));
  vi.doMock('@/utils/auditLog', () => ({ logAudit: vi.fn() }));
  vi.doMock('@capacitor/app', () => ({ App: { addListener: async () => ({ remove: vi.fn() }) } }));
  const devices = { mac: new Map<string, string>(), phone: new Map<string, string>() };
  async function open(device: keyof typeof devices) {
    vi.resetModules();
    vi.doMock('@/utils/nativePlatform', () => ({
      isNativePlatform: () => device === 'phone', isIOSNative: () => device === 'phone', isElectron: () => false,
    }));
    localStorage.clear();
    for (const [k, v] of devices[device]) localStorage.setItem(k, v);
    const { useDataSync } = await import('@/hooks/useDataSync');
    const { useTaskStore } = await import('@/store/taskStore');
    const { useLibraryStore } = await import('@/store/libraryStore');
    const { useTutorialStore } = await import('@/tutorial/tutorialStore');
    const { ownedReviewCount } = await import('@/lib/ownedDeviceCache');
    const guard = renderHook(() => useDataSync({ id: owner } as User));
    await waitFor(() => expect(guard.result.current.ready).toBe(true));
    const tasks = useTaskStore.getState, space = useLibraryStore.getState, guide = useTutorialStore.getState;
    guide().initialize(account, !tasks().tasks.length && !space().items.length);
    return { tasks, space, guide, ownedReviewCount, close() {
      guard.unmount();
      devices[device].clear();
      for (const k of Object.keys(localStorage)) devices[device].set(k, localStorage.getItem(k)!);
    } };
  }

  const mac = await open('mac');
  expect(mac.guide().active).toBe(true);
  mac.guide().skipPractice();
  mac.space().addCategory('Film', 'film');
  const item = mac.space().addItem('Return lenses', 'film');
  const id = mac.tasks().addTask({ title: 'Scout the coast', date: '2026-12-22', time: '09:00',
    duration: 45, priority: 0, type: 'one-time', category: 'film', reminders: [15] });
  mac.guide().scheduledFromSpace(true);
  localStorage.setItem(tagKey, JSON.stringify({ film: [5] }));
  window.dispatchEvent(new CustomEvent('continuity:edited', { detail: tagKey }));
  await waitFor(() => {
    expect(tables.tasks).toHaveLength(1);
    expect(tables.library_items).toHaveLength(1);
    expect(tables.library_categories).toHaveLength(1);
    expect(tables.account_continuity[0]).toMatchObject({ progress: { step: 4 }, tag_defaults: { film: [5] } });
  });
  mac.close();

  const phone = await open('phone');
  expect(phone.guide()).toMatchObject({ active: false, step: 4 });
  expect(phone.tasks().tasks[0]).toMatchObject({ id, time: '09:00', reminders: [15], category: 'film' });
  expect(phone.space().categories[0].value).toBe('film');
  expect(JSON.parse(localStorage.getItem(tagKey)!)).toEqual({ film: [5] });
  backend.connect(false);
  phone.tasks().updateTask(id, { time: '09:30', reminders: [5, 15] });
  phone.space().updateItem(item, { note: 'Bring receipt' });
  phone.guide().finishLesson('lesson:resize');
  await waitFor(() => expect(backend.failed).toEqual(new Set(['tasks', 'library_items', 'account_continuity'])));
  expect(tables.tasks[0].time).toBe('09:00');
  // Concurrent non-overlapping edits on the server must survive the retry.
  tables.tasks[0].title = 'Scout the islands';
  tables.library_items[0].title = 'Return camera kit';
  backend.connect(true);
  fireEvent(window, new Event('online'));
  await waitFor(() => {
    expect(tables.tasks[0]).toMatchObject({ time: '09:30', reminder_offsets: [5, 15] });
    expect(tables.library_items[0].note).toBe('Bring receipt');
    expect(tables.account_continuity[0]).toMatchObject({ progress: { lessons: { finished: ['lesson:resize'] } } });
    expect(phone.tasks().tasks[0].title).toBe('Scout the islands');
    expect(phone.space().items[0].title).toBe('Return camera kit');
  });
  phone.close();

  vi.setSystemTime(new Date('2026-12-22T17:35:00Z'));
  const returning = await open('mac');
  expect(returning.ownedReviewCount()).toBe(0);
  expect(returning.guide()).toMatchObject({ active: false, step: 4, lessons: { finished: ['lesson:resize'] } });
  expect(returning.space().items).toHaveLength(1);
  expect(returning.space().items[0]).toMatchObject({ id: item, title: 'Return camera kit', note: 'Bring receipt' });
  expect(returning.tasks().tasks).toHaveLength(1);
  expect(returning.tasks().tasks[0]).toMatchObject({ id, title: 'Scout the islands', time: '09:30', reminders: [5, 15] });
  expect(chooseAppEntryDestination(returning.tasks().tasks, true, 'America/Los_Angeles', new Date()))
    .toMatchObject({ view: 'focus', taskId: id, date: '2026-12-22' });
  returning.close();
}, 15000);
