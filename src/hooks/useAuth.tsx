import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import type { User, Session } from '@supabase/supabase-js';
import { logAudit } from '@/utils/auditLog';
import { preserveDeviceCache, blockRecovery } from '@/lib/migrationRecovery';
import { ownedCacheEnabled, closeOwnedCache } from '@/lib/ownedDeviceCache';

export function useAuth() {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Set up listener first — handles all future auth changes.
    // We log every event with enough detail to distinguish OTP / OAuth / recovery.
    let lastUserId: string | null = null;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      console.log('[AUTH/EVENT]', event, {
        userId: session?.user?.id ?? null,
        email: session?.user?.email ?? null,
        provider: session?.user?.app_metadata?.provider ?? null,
      });
      if (event === 'PASSWORD_RECOVERY') {
        console.warn('[AUTH/EVENT] PASSWORD_RECOVERY received — only /reset-password should handle this');
      }
      // Defensive: if the signed-in user changes identity (e.g. logged in as
      // a different account without an explicit signOut), wipe the calendar
      // store so the new user does not inherit the previous user's
      // calendars/events. Connection itself is server-side & user-scoped.
      const nextUserId = session?.user?.id ?? null;
      if (ownedCacheEnabled && lastUserId && lastUserId !== nextUserId) closeOwnedCache();
      if (!ownedCacheEnabled && lastUserId && nextUserId && lastUserId !== nextUserId) {
        import('@/store/calendarStore').then(({ useCalendarStore }) => {
          useCalendarStore.setState({
            connected: false,
            email: null,
            calendars: [],
            eventsById: {},
            events: [],
            lastFetchedRange: null,
            lastFetchSignature: null,
            lastFetchedAt: null,
          });
          try { localStorage.removeItem('do-calendar-store'); } catch (_) {}
        });
      }
      if (lastUserId && lastUserId !== nextUserId) {
        // Client invoices, clients and invoice style belong to one account.
        import('@/store/billingStore').then(m => m.resetAccountBilling()).catch(() => {});
        import('@/store/checkInsStore').then(m => m.useCheckInsStore.getState().resetAllCheckIns()).catch(() => {});
      }
      lastUserId = nextUserId;
      // Entry navigation is selected once after current-account sync is ready.
      if (event === 'SIGNED_IN') {
        logAudit({ action: 'auth.signed_in', metadata: { provider: session?.user?.app_metadata?.provider ?? 'email' } });
      }
      if (event === 'TOKEN_REFRESHED' && !session) {
        logAudit({ action: 'auth.session_expired' });
      }
      setSession(session);
      setUser(session?.user ?? null);
      setLoading(false);
    });

    // Then check current session
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setUser(session?.user ?? null);
      setLoading(false);
    }).catch(() => {
      setLoading(false);
    });

    // Safety timeout — never stay on loading screen forever
    const timeout = setTimeout(() => setLoading(false), 5000);

    return () => {
      subscription.unsubscribe();
      clearTimeout(timeout);
    };
  }, []);

  const signOut = async () => {
    try { if (!ownedCacheEnabled) preserveDeviceCache(localStorage, 'sign-out'); }
    catch { blockRecovery(); return; }
    if (ownedCacheEnabled) closeOwnedCache();
    logAudit({ action: 'auth.signed_out' });
    // CRITICAL: tell the sync layer we are tearing down BEFORE we mutate any
    // user-scoped store. This drops queued debounced saves and short-circuits
    // future ones, so the transient empty state below cannot be flushed to
    // the database as a destructive delete. See useDataSync.markSigningOut.
    try {
      const { markSigningOut } = await import('@/hooks/useDataSync');
      markSigningOut();
    } catch (_) {}
    // Clear user-scoped stores before sign-out to prevent stale data flash
    const { useTaskStore, DEFAULT_TASK_PREFERENCES } = await import('@/store/taskStore');
    const { useLibraryStore } = await import('@/store/libraryStore');
    const { useCarryStore } = await import('@/store/carryStore');
    const { useCalendarStore } = await import('@/store/calendarStore');
    const { withoutHistory, clearHistory } = await import('@/lib/undoHistory');
    withoutHistory(() => {
      useTaskStore.setState({ ...DEFAULT_TASK_PREFERENCES, tasks: [], editingTaskId: null, focusTaskId: null, focusEntryPanel: null });
      useLibraryStore.setState({ items: [], dueHorizon: 'all' });
    });
    clearHistory();
    useCarryStore.setState({ carried: null });
    await import('@/store/checkInsStore').then(m => m.useCheckInsStore.getState().resetAllCheckIns()).catch(() => {});
    await import('@/store/billingStore').then(m => m.resetAccountBilling()).catch(() => {});
    // Wipe Google Calendar UI state so the next signed-in user does not see
    // the previous user's connection/calendars/events. The connection itself
    // lives in the database keyed by user_id, not here.
    useCalendarStore.setState({
      connected: false,
      email: null,
      calendars: [],
      eventsById: {},
      events: [],
      lastFetchedRange: null,
      lastFetchSignature: null,
      lastFetchedAt: null,
      completedEventIds: [],
      deletedEventIds: [],
      eventCategories: {},
    });
    try {
      localStorage.removeItem('do-task-store');
      localStorage.removeItem('task-storage');
      localStorage.removeItem('do-library-store');
      localStorage.removeItem('do-calendar-store');
    } catch (_) {}
    await supabase.auth.signOut();
  };

  return { user, session, loading, signOut };
}
