import { prepareCalendarRedirect } from '@/utils/calendarRedirect';
import { create } from 'zustand';
import { toast } from 'sonner';

import { persist, createJSONStorage } from 'zustand/middleware';
import { accountCacheStorage } from '@/lib/ownedDeviceCache';
import { changeCalendarEventCategory } from '@/lib/calendarEventTags';
import { supabase } from '@/integrations/supabase/client';
import { useTimezoneStore } from '@/store/timezoneStore';
import { isNativePlatform, isElectron } from '@/utils/nativePlatform';

let connectionRevision = 0;
let listRevision = 0;
let eventsRevision = 0;
let statusRevision = 0;
let requestedRange: { startDate: string; endDate: string } | null = null;

// Invalidate every pending response before dropping or changing a connection.
function resetConnection() {
  connectionRevision++;
  listRevision++;
  eventsRevision++;
  statusRevision++;
  requestedRange = null;
  return {
    connected: false, email: null, calendars: [], events: [], eventsById: {},
    loading: false, editingEventId: null, lastFetchedRange: null,
    lastFetchSignature: null, lastFetchedAt: null,
  };
}

// ---------------------------------------------------------------------------
// Platform-tagged logger. NEVER logs token values — only metadata about flow.
// ---------------------------------------------------------------------------
function platformTag(): 'web' | 'capacitor' | 'electron' {
  if (isElectron()) return 'electron';
  if (isNativePlatform()) return 'capacitor';
  return 'web';
}
function calLog(stage: string, info: Record<string, unknown> = {}) {
  // eslint-disable-next-line no-console
  console.info(`[gcal/${platformTag()}] ${stage}`, info);
}

/**
 * Awaits a hydrated Supabase session. Returns the user id when authenticated,
 * or null when no session is available yet. All edge-function calls must
 * resolve through here so we never fire calendar requests before the JWT is
 * attached — that's the main reason native/electron previously reported
 * "disconnected".
 */
async function getAuthedUserId(): Promise<string | null> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    return session?.user?.id ?? null;
  } catch {
    return null;
  }
}

export interface GoogleCalendar {
  id: string;
  google_calendar_id: string;
  name: string;
  color: string | null;
  visible: boolean;
}

export interface CalendarEvent {
  id: string;
  calendarId: string;
  /** Original Google series ID. Older edge responses may omit it. */
  recurringEventId?: string | null;
  title: string;
  date: string;
  /** Inclusive end date for multi-day events, null for single-day */
  endDate: string | null;
  time: string | null;
  duration: number;
  isAllDay: boolean;
  location: string | null;
  description: string | null;
  color: string | null;
}

interface CalendarState {
  connected: boolean;
  email: string | null;
  calendars: GoogleCalendar[];
  eventsById: Record<string, CalendarEvent>;
  events: CalendarEvent[];
  loading: boolean;
  panelOpen: boolean;
  deviceId: string;
  lastFetchedRange: { startDate: string; endDate: string } | null;
  lastFetchSignature: string | null;
  lastFetchedAt: number | null;
  completedEventIds: string[];
  deletedEventIds: string[];
  eventCategories: Record<string, string>;
  editingEventId: string | null;

  setPanelOpen: (open: boolean) => void;
  checkStatus: () => Promise<void>;
  startAuth: () => Promise<void>;
  handleAuthCallback: (code: string) => Promise<void>;
  fetchCalendars: () => Promise<void>;
  fetchEvents: (startDate: string, endDate: string, options?: { exactRange?: boolean }) => Promise<void>;
  refreshCalendarData: () => Promise<void>;
  toggleCalendar: (calendarId: string, visible: boolean) => void;
  disconnect: () => Promise<void>;
  completeEvent: (eventId: string) => void;
  uncompleteEvent: (eventId: string) => void;
  deleteEvent: (eventId: string) => void;
  reviveEvent: (eventId: string) => void;
  setEventCategory: (eventId: string, category: string, scope?: 'instance' | 'series') => void;
  setEditingEvent: (eventId: string | null) => void;
  isEventCompleted: (eventId: string) => boolean;
  isEventDeleted: (eventId: string) => boolean;
}

function getDeviceId(): string {
  let id = localStorage.getItem('do-device-id');
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem('do-device-id', id);
  }
  return id;
}

async function callEdge(action: string, params: Record<string, any> = {}) {
  const revision = connectionRevision;
  // Force-attach the latest JWT. supabase.functions.invoke normally injects it
  // automatically, but on native cold-start the session can finish hydrating
  // a tick after import; explicit lookup avoids the race.
  const { data: { session } } = await supabase.auth.getSession();
  if (revision !== connectionRevision || (lastSeenUserId && session?.user.id !== lastSeenUserId)) {
    throw new Error('Calendar account changed');
  }
  const accessToken = session?.access_token;
  if (!accessToken) {
    calLog('callEdge.skipped_no_session', { action });
    throw new Error('Not authenticated');
  }
  const { data, error } = await supabase.functions.invoke('google-calendar', {
    body: { action, deviceId: getDeviceId(), ...params },
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (error) {
    calLog('callEdge.error', { action, message: error.message });
    let message = error.message;
    if (error.context instanceof Response) {
      try {
        const detail = await error.context.clone().json();
        if (typeof detail.error === 'string') message = detail.error;
      } catch { /* Keep the original error when the response is not JSON. */ }
    }
    throw new Error(message);
  }
  return data;
}

const CALENDAR_CACHE_TTL_MS = 5 * 60 * 1000;

function addDays(dateStr: string, days: number): string {
  const date = new Date(`${dateStr}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().split('T')[0];
}

function getInclusiveDaySpan(startDate: string, endDate: string): number {
  const start = new Date(`${startDate}T12:00:00`).getTime();
  const end = new Date(`${endDate}T12:00:00`).getTime();
  return Math.max(1, Math.round((end - start) / 86400000) + 1);
}

function buildFetchSignature(calendarIds: string[], timeZone: string): string {
  return `${timeZone}::${[...calendarIds].sort().join('|')}`;
}

function rangeCovers(
  range: { startDate: string; endDate: string } | null,
  startDate: string,
  endDate: string
): boolean {
  return !!range && range.startDate <= startDate && range.endDate >= endDate;
}

/**
 * Check if a multi-day event spans into the given date.
 */
export function eventSpansDate(event: CalendarEvent, date: string): boolean {
  if (event.date === date) return true;
  if (!event.endDate) return false;
  return date >= event.date && date <= event.endDate;
}

export const useCalendarStore = create<CalendarState>()(
  persist(
    (set, get) => ({
      connected: false,
      email: null,
      calendars: [],
      eventsById: {} as Record<string, CalendarEvent>,
      events: [],
      loading: false,
      panelOpen: false,
      deviceId: getDeviceId(),
      lastFetchedRange: null,
      lastFetchSignature: null,
      lastFetchedAt: null,
      completedEventIds: [] as string[],
      deletedEventIds: [] as string[],
      eventCategories: {} as Record<string, string>,
      editingEventId: null,

      setPanelOpen: (open) => set({ panelOpen: open }),

      checkStatus: async () => {
        if (get().loading) return;
        const request = ++statusRevision;
        const userId = await getAuthedUserId();
        if (!userId || request !== statusRevision) return;
        try {
          const result = await callEdge('status');
          if (request !== statusRevision) return;
          if (result?.connected === false) { set(resetConnection()); return; }
          if (result?.connected !== true) return;
          if (get().email && result.email && get().email !== result.email) set(resetConnection());
          set({ connected: true, email: result.email || null });
          await get().fetchCalendars();
        } catch {
          // A failed refresh says nothing about whether access was revoked.
          if (request === statusRevision) calLog('checkStatus.failed');
        }
      },

      startAuth: async () => {
        if (isNativePlatform()) {
          console.debug('[calendarStore] startAuth blocked on native — Google Calendar must be connected on web');
          return;
        }
        const revision = connectionRevision;
        try {
          const redirectUri = window.location.origin;
          const owner = await getAuthedUserId();
          if (!owner || revision !== connectionRevision) throw new Error('Account changed');
          const result = await callEdge('get_auth_url', { redirectUri });
          if (revision === connectionRevision) window.location.href = prepareCalendarRedirect(result.url, owner);
        } catch {
          if (revision === connectionRevision) toast.error('Couldn’t open Google Calendar. Please try again.');
        }
      },

      handleAuthCallback: async (code) => {
        const revision = ++connectionRevision;
        statusRevision++;
        listRevision++;
        set({ loading: true });
        try {
          const redirectUri = window.location.origin;
          await callEdge('exchange_code', { code, redirectUri });
          if (revision !== connectionRevision) return;
          set({ ...resetConnection(), connected: true });
          const connectedRevision = connectionRevision;
          await get().fetchCalendars();
          if (connectedRevision === connectionRevision) toast.success('Google Calendar connected');
        } catch (e) {
          if (revision !== connectionRevision) return;
          set({ loading: false });
          toast.error('Google Calendar could not connect', {
            description: e instanceof Error ? e.message : 'Please try connecting again.',
            duration: 12000,
          });
        }
      },

      fetchCalendars: async () => {
        const request = ++listRevision;
        const userId = await getAuthedUserId();
        if (request !== listRevision) return;
        if (!userId) { calLog('fetchCalendars.skipped_no_session'); return; }
        try {
          calLog('fetchCalendars.start');
          const result = await callEdge('calendars');
          if (request !== listRevision) return;
          calLog('fetchCalendars.result', { count: Array.isArray(result) ? result.length : 0 });
          if (Array.isArray(result)) {
            set({
              calendars: result.map((c: any) => ({
                id: c.id,
                google_calendar_id: c.google_calendar_id,
                name: c.name,
                color: c.color,
                visible: c.visible,
              })),
            });
          }
        } catch (e) {
          calLog('fetchCalendars.failed', { message: (e as Error)?.message });
        }
      },

      fetchEvents: async (startDate, endDate, options) => {
        const revision = connectionRevision;
        // A one-off conflict check should not replace the range used for view refreshes.
        if (!options?.exactRange) requestedRange = { startDate, endDate };
        const userId = await getAuthedUserId();
        if (revision !== connectionRevision) return;
        if (!userId) { calLog('fetchEvents.skipped_no_session'); return; }
        const {
          calendars,
          lastFetchedRange,
          lastFetchSignature,
          lastFetchedAt,
          eventsById,
        } = get();
        const timeZone = useTimezoneStore.getState().timezone;
        const visibleCalIds = calendars
          .filter(c => c.visible)
          .map(c => c.google_calendar_id)
          .sort();

        if (visibleCalIds.length === 0) {
          eventsRevision++;
          set({
            eventsById: {},
            events: [],
            loading: false,
            lastFetchedRange: null,
            lastFetchSignature: null,
            lastFetchedAt: null,
          });
          return;
        }

        const fetchSignature = buildFetchSignature(visibleCalIds, timeZone);
        const cacheCoversRequestedRange =
          fetchSignature === lastFetchSignature && rangeCovers(lastFetchedRange, startDate, endDate);
        const cacheIsFresh = !!lastFetchedAt && Date.now() - lastFetchedAt < CALENDAR_CACHE_TTL_MS;

        if (cacheCoversRequestedRange && cacheIsFresh) {
          return;
        }

        const request = ++eventsRevision;
        const cachedEvents = Object.values(eventsById);
        const requestedRangeHasVisibleEvents = cachedEvents.some(
          (event) =>
            visibleCalIds.includes(event.calendarId) &&
            event.date >= startDate &&
            event.date <= endDate
        );

        const requestedSpan = getInclusiveDaySpan(startDate, endDate);
        const bufferDays = options?.exactRange ? 0 : Math.max(requestedSpan * 3, 21);
        const bufferedStartDate = addDays(startDate, -bufferDays);
        const bufferedEndDate = addDays(endDate, bufferDays);

        set({ loading: !requestedRangeHasVisibleEvents });

        try {
          calLog('fetchEvents.start', { calCount: visibleCalIds.length, startDate, endDate });
          const response = await callEdge('events', {
            completeRange: true,
            timeMin: bufferedStartDate,
            timeMax: bufferedEndDate,
            calendarIds: visibleCalIds,
            timeZone,
          });
          if (revision !== connectionRevision || request !== eventsRevision) return;
          const result = response?.complete === true ? response.events : response;
          calLog('fetchEvents.result', { count: Array.isArray(result) ? result.length : 0 });
          if (Array.isArray(result)) {
            const merged = { ...get().eventsById };
            // Only the paginated endpoint certifies the range as complete.
            // Legacy arrays can omit a failed calendar or a busy second page.
            if (response?.complete === true) {
              for (const [id, event] of Object.entries(merged)) {
                if (visibleCalIds.includes(event.calendarId) && event.date <= bufferedEndDate &&
                    (event.endDate ?? event.date) >= bufferedStartDate) delete merged[id];
              }
            }
            for (const event of result) {
              merged[event.id] = {
                ...event,
                endDate: event.endDate || null,
              };
            }
            set({
              eventsById: merged,
              events: Object.values(merged),
              loading: false,
              lastFetchedRange: { startDate: bufferedStartDate, endDate: bufferedEndDate },
              lastFetchSignature: fetchSignature,
              lastFetchedAt: Date.now(),
            });
          } else {
            set({ loading: false });
          }
        } catch (e) {
          if (revision !== connectionRevision || request !== eventsRevision) return;
          calLog('fetchEvents.failed', { message: (e as Error)?.message });
          set({ loading: false });
        }
      },

      refreshCalendarData: async () => {
        const revision = connectionRevision;
        const previousRequest = eventsRevision;
        set({ lastFetchedAt: null });
        await get().fetchCalendars();
        // Reuse the actual view, never add a new buffer around an old buffer.
        if (revision === connectionRevision && requestedRange && previousRequest === eventsRevision) {
          await get().fetchEvents(requestedRange.startDate, requestedRange.endDate);
        }
      },

      toggleCalendar: (calendarId, visible) => {
        const revision = connectionRevision;
        const previous = get().calendars.find(c => c.id === calendarId)?.visible;
        if (previous == null || previous === visible) return;
        listRevision++;
        eventsRevision++;
        set((s) => ({
          calendars: s.calendars.map(c =>
            c.id === calendarId ? { ...c, visible } : c
          ),
          lastFetchedAt: null, loading: false,
        }));
        void callEdge('toggle_calendar', { calendarId, visible }).catch(() => {
          if (revision !== connectionRevision || get().calendars.find(c => c.id === calendarId)?.visible !== visible) return;
          set(s => ({ calendars: s.calendars.map(c => c.id === calendarId ? { ...c, visible: previous } : c),
            lastFetchedAt: null }));
          toast.error('Couldn’t save calendar visibility. Please try again.');
        });
      },

      disconnect: async () => {
        const revision = connectionRevision;
        try {
          await callEdge('disconnect');
          if (revision === connectionRevision) set(resetConnection());
        } catch {
          if (revision === connectionRevision) toast.error('Couldn’t disconnect Google Calendar. Please try again.');
        }
      },

      completeEvent: (eventId) => {
        set((s) => ({
          completedEventIds: s.completedEventIds.includes(eventId)
            ? s.completedEventIds
            : [...s.completedEventIds, eventId],
        }));
      },

      uncompleteEvent: (eventId) => {
        set((s) => ({
          completedEventIds: s.completedEventIds.filter(id => id !== eventId),
        }));
      },

      deleteEvent: (eventId) => {
        set((s) => ({
          deletedEventIds: s.deletedEventIds.includes(eventId)
            ? s.deletedEventIds
            : [...s.deletedEventIds, eventId],
        }));
      },

      reviveEvent: (eventId) => {
        set((s) => ({
          deletedEventIds: s.deletedEventIds.filter(id => id !== eventId),
        }));
      },

      setEventCategory: (eventId, category, scope = 'instance') => {
        set((s) => {
          const event = s.events.find(e => e.id === eventId);
          return {
            eventCategories: event
              ? changeCalendarEventCategory(s.eventCategories, event, category, scope)
              : { ...s.eventCategories, [eventId]: category },
          };
        });
      },

      setEditingEvent: (eventId) => set({ editingEventId: eventId }),

      isEventCompleted: (eventId) => get().completedEventIds.includes(eventId),
      isEventDeleted: (eventId) => get().deletedEventIds.includes(eventId),

    }),
    {
      name: 'do-calendar-store', storage: createJSONStorage(() => accountCacheStorage),
      // Persist only per-user UX mutations. Connection state, calendar list,
      // and fetched events are intentionally NOT persisted so the next session
      // (or a different user / platform / install) always rehydrates from the
      // server and never shows a stale "connected" or stale calendar list.
      partialize: (state) => ({
        completedEventIds: state.completedEventIds,
        deletedEventIds: state.deletedEventIds,
        eventCategories: state.eventCategories,
      }),
    }
  )
);

// ---------------------------------------------------------------------------
// Auth-driven lifecycle: re-check connection when the session arrives or
// changes, and clear in-memory connection state on sign-out. This is what
// makes "link on web, use everywhere" work — native shells subscribe here on
// startup and refresh as soon as Supabase finishes hydrating the session.
// ---------------------------------------------------------------------------
let lastSeenUserId: string | null = null;

function bindAuthLifecycle() {
  let observedEvent = false;
  supabase.auth.onAuthStateChange((event, session) => {
    observedEvent = true;
    const uid = session?.user?.id ?? null;
    if (uid !== lastSeenUserId || event === 'SIGNED_OUT') {
      lastSeenUserId = uid;
      useCalendarStore.setState(resetConnection());
    }
    if (uid && ['SIGNED_IN', 'TOKEN_REFRESHED', 'INITIAL_SESSION'].includes(event)) {
      void useCalendarStore.getState().checkStatus();
    }
  });
  void supabase.auth.getSession().then(({ data: { session } }) => {
    if (observedEvent || !session?.user.id) return;
    lastSeenUserId = session.user.id;
    void useCalendarStore.getState().checkStatus();
  }).catch(() => {});
}

if (import.meta.env.MODE !== 'sample') bindAuthLifecycle();
