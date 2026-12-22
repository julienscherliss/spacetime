import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ change: undefined as undefined | ((event: string, session: unknown) => void), invoke: vi.fn(), error: vi.fn(), success: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { onAuthStateChange: (callback: typeof mocks.change) => { mocks.change = callback; }, getSession: async () => ({ data: { session: { access_token: 'test', user: { id: 'user' } } } }) },
  functions: { invoke: mocks.invoke },
} }));
vi.mock('sonner', () => ({ toast: { error: mocks.error, success: mocks.success } }));
import { useCalendarStore } from '@/store/calendarStore';

beforeEach(() => {
  vi.clearAllMocks();
  useCalendarStore.setState({ connected: false, loading: false, calendars: [], eventsById: {}, events: [],
    lastFetchedRange: null, lastFetchedAt: null, lastFetchSignature: null });
});

it('shows the server error when saving the connection fails', async () => {
  mocks.invoke.mockResolvedValue({ error: {
    message: 'Edge Function returned a non-2xx status code',
    context: new Response(JSON.stringify({ error: 'DB error: connection could not be saved' })),
  } });
  await useCalendarStore.getState().handleAuthCallback('code');
  expect(mocks.error).toHaveBeenCalledWith('Google Calendar could not connect', expect.objectContaining({
    description: 'DB error: connection could not be saved',
  }));
  expect(useCalendarStore.getState().loading).toBe(false);
  expect(useCalendarStore.getState().connected).toBe(false);
});

it('does not let an old disconnected response overwrite a successful connection', async () => {
  let finishStatus!: (value: unknown) => void;
  mocks.invoke.mockImplementation((_name, { body }) => {
    if (body.action === 'status') return new Promise(resolve => { finishStatus = resolve; });
    if (body.action === 'calendars') return Promise.resolve({ data: [] });
    return Promise.resolve({ data: {} });
  });
  const status = useCalendarStore.getState().checkStatus();
  await vi.waitFor(() => expect(finishStatus).toBeDefined());
  await useCalendarStore.getState().handleAuthCallback('code');
  finishStatus({ data: { connected: false } });
  await status;
  expect(useCalendarStore.getState().connected).toBe(true);
  expect(mocks.success).toHaveBeenCalledWith('Google Calendar connected');
});

const calendar = { id: 'row', google_calendar_id: 'primary', name: 'Work', color: null, visible: true };
const date = '2026-12-21';
const prior = { id: 'old', calendarId: 'primary', date, title: 'Earlier event', time: '09:00', duration: 30,
  endDate: null, color: null, location: null, description: null, isAllDay: false };
function connect() {
  useCalendarStore.setState({ connected: true, calendars: [calendar], events: [prior], eventsById: { old: prior } });
  return useCalendarStore.getState();
}

it('keeps a connection and cached events on a failed status check', async () => {
  mocks.invoke.mockResolvedValue({ error: { message: 'offline' } });
  await connect().checkStatus();
  expect(useCalendarStore.getState()).toMatchObject({ connected: true, events: [prior] });
});

it('ignores late results after disconnecting', async () => {
  let finish!: (value: unknown) => void;
  mocks.invoke.mockImplementation((_name, { body }) => body.action === 'events'
    ? new Promise(resolve => { finish = resolve; }) : Promise.resolve({ data: { success: true } }));
  const current = connect();
  const pending = current.fetchEvents(date, date);
  await vi.waitFor(() => expect(finish).toBeDefined());
  await current.disconnect();
  finish({ data: [prior] });
  await pending;
  expect(useCalendarStore.getState()).toMatchObject({ connected: false, events: [], lastFetchedAt: null, loading: false });
});

it('discards the previous account’s calendar list after sign-out', async () => {
  let finish!: (value: unknown) => void;
  mocks.invoke.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const pending = connect().fetchCalendars();
  await vi.waitFor(() => expect(finish).toBeDefined());
  mocks.change!('SIGNED_OUT', null);
  finish({ data: [calendar] });
  await pending;
  expect(useCalendarStore.getState()).toMatchObject({ connected: false, calendars: [], events: [] });
});

it('reconciles a deletion only when all pages were successfully fetched', async () => {
  const current = connect();
  const future = { ...prior, id: 'next', date: '2027-06-15' };
  useCalendarStore.setState({ events: [prior, future], eventsById: { old: prior, next: future } });
  mocks.invoke.mockResolvedValueOnce({ data: [] });
  await current.fetchEvents(date, date);
  expect(useCalendarStore.getState().events).toEqual([prior, future]);
  useCalendarStore.setState({ lastFetchedAt: null });
  mocks.invoke.mockResolvedValueOnce({ data: { complete: true, events: [] } });
  await current.fetchEvents(date, date);
  expect(useCalendarStore.getState().events).toEqual([future]);
});

it('forces a manual refresh without growing a cached date window', async () => {
  mocks.invoke.mockImplementation(async (_name, { body }) => ({ data: body.action === 'calendars' ? [calendar] : [prior] }));
  const current = connect();
  await current.fetchEvents(date, date);
  await current.fetchEvents(date, date);
  await current.refreshCalendarData();
  await current.refreshCalendarData();
  const queries = mocks.invoke.mock.calls.map(([, request]) => request.body).filter(body => body.action === 'events');
  expect(queries).toHaveLength(3);
  expect(queries[0]).toMatchObject({ timeMin: '2026-11-30', timeMax: '2027-01-11', completeRange: true });
  expect(queries[2]).toEqual(queries[0]);
});

it('bounds routine conflict checks and preserves the active view for refresh', async () => {
  mocks.invoke.mockImplementation(async (_name, { body }) => ({ data: body.action === 'calendars' ? [calendar] : { complete: true, events: [] } }));
  const current = connect();
  await current.fetchEvents(date, date);
  await current.fetchEvents(date, '2027-02-19', { exactRange: true });
  await current.refreshCalendarData();
  const queries = mocks.invoke.mock.calls.map(([, request]) => request.body).filter(body => body.action === 'events');
  expect(queries[1]).toMatchObject({ timeMin: date, timeMax: '2027-02-19', completeRange: true });
  expect(queries[2]).toEqual(queries[0]);
});

it('restores the calendar toggle if the server rejects the change', async () => {
  mocks.invoke.mockResolvedValueOnce({ error: { message: 'offline' } });
  connect().toggleCalendar(calendar.id, false);
  expect(useCalendarStore.getState().calendars[0].visible).toBe(false);
  await vi.waitFor(() => expect(useCalendarStore.getState().calendars[0].visible).toBe(true));
  expect(mocks.error).toHaveBeenCalledOnce();
});
