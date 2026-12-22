import { usePasswordOffer } from './usePasswordOffer';
import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import type { User, Session } from '@supabase/supabase-js';
import { logAudit } from '@/utils/auditLog';
import { ownedCacheEnabled, closeOwnedCache } from '@/lib/ownedDeviceCache';

export function useAuth() {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // A late storage read must never overwrite a newer sign-in or sign-out.
    let active = true;
    let observedEvent = false;
    let lastUserId: string | null = null;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      observedEvent = true;
      const nextUserId = session?.user?.id ?? null;
      const offer = usePasswordOffer.getState().userId;
      if (offer && nextUserId !== offer) usePasswordOffer.setState({ userId: null });
      if (ownedCacheEnabled && lastUserId && lastUserId !== nextUserId) closeOwnedCache();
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
      if (!active || observedEvent) return;
      lastUserId = session?.user.id ?? null;
      setSession(session);
      setUser(session?.user ?? null);
      setLoading(false);
    }).catch(() => {
      if (!active || observedEvent) return;
      setLoading(false);
    });

    // Safety timeout — never stay on loading screen forever
    const timeout = setTimeout(() => setLoading(false), 5000);

    return () => {
      active = false;
      subscription.unsubscribe();
      clearTimeout(timeout);
    };
  }, []);

  return { user, session, loading };
}
