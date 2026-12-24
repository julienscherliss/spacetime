import { createContext, useContext, useCallback, useEffect, useRef, useState } from 'react';
import { subscriptionHasAccess } from '@/lib/subscriptionAccess';
import { isIOSNative } from '@/utils/nativePlatform';
import { supabase } from '@/integrations/supabase/client';

export interface Subscription {
  id: string;
  user_id: string;
  status: string;
  plan: string | null;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  trial_start: string;
  trial_end: string;
  current_period_start: string | null;
  current_period_end: string | null;
  lifetime_access: boolean;
  created_at: string;
  updated_at: string;
  payment_source?: 'stripe' | 'apple_iap' | 'promo' | 'admin' | null;
  apple_original_transaction_id?: string | null;
  apple_product_id?: string | null;
  apple_environment?: string | null;
  apple_expires_at?: string | null;
  apple_auto_renew?: boolean | null;
  billing_rate?: 'founding' | 'standard' | null;
  billing_environment?: string | null;
  grace_period_end?: string | null;
}

export function useSubscription(userId?: string | null, authReady = true) {
  const [result, setResult] = useState<{
    owner: string | null;
    subscription: Subscription | null;
    admin: boolean;
    unavailable: boolean;
  } | null>(null);
  const [now, setNow] = useState(Date.now());
  const reload = useRef<() => Promise<void>>(async () => {});
  const refresh = useCallback(() => reload.current(), []);

  useEffect(() => {
    let cancelled = false;
    let revision = 0;
    let retry: number | undefined;
    let target: string | null = null;
    let stopLookup: (() => void) | undefined;
    setResult(null);
    if (!authReady) return;

    async function load(id: string) {
      const request = ++revision;
      target = id;
      stopLookup?.();
      let timer: number;
      const timeout = new Promise<never>((_, reject) => {
        stopLookup = () => reject(new Error('Subscription check interrupted'));
        timer = window.setTimeout(stopLookup, 12000);
      });
      try {
        const [sub, roles] = await Promise.race([timeout, Promise.all([
          supabase.from('subscriptions').select('*').eq('user_id', id).maybeSingle(),
          supabase.from('user_roles').select('role').eq('user_id', id),
        ])]);
        if (cancelled || revision !== request) return;
        const row = sub.error ? null : (sub.data as Subscription | null);
        const admin = !roles.error && !!roles.data?.some(r => r.role === 'admin');
        // A missing row can mean provisioning hasn't finished. A failed read
        // can never prove that an account's trial has ended.
        setResult(previous => ({
          owner: id, admin,
          subscription: row ?? (sub.error && previous?.owner === id ? previous.subscription : null),
          unavailable: !!roles.error || !row?.status ||
            (row.status === 'trialing' && !Number.isFinite(Date.parse(row.trial_end))) ||
            (['active', 'cancelling'].includes(row.status) &&
              !Number.isFinite(Date.parse(row.current_period_end ?? '')) &&
              !Number.isFinite(Date.parse(row.grace_period_end ?? ''))),
        }));
      } catch {
        if (cancelled || revision !== request) return;
        setResult(previous => ({ owner: id, admin: false, unavailable: true,
          subscription: previous?.owner === id ? previous.subscription : null }));
      } finally {
        window.clearTimeout(timer);
        if (request === revision) stopLookup = undefined;
      }
      setNow(Date.now());
    }

    function changeUser(id: string | null) {
      ++revision;
      window.clearTimeout(retry);
      if (id !== target) setResult(null);
      target = id;
      if (id) void load(id);
      else setResult({ owner: null, subscription: null, admin: false, unavailable: false });
    }

    async function resolveSession(attempt = 0) {
      const request = ++revision;
      const session = await supabase.auth.getSession().then(({ data }) => data.session).catch(() => null);
      if (cancelled || request !== revision) return;
      if (!session && attempt < 4) {
        retry = window.setTimeout(() => void resolveSession(attempt + 1), 250 * (attempt + 1));
      } else changeUser(session?.user.id ?? null);
    }

    if (userId === undefined) void resolveSession();
    else changeUser(userId);
    const authSub = userId === undefined ? supabase.auth.onAuthStateChange((event, session) => {
      if (!cancelled && (session || event === 'SIGNED_OUT')) changeUser(session?.user.id ?? null);
    }).data.subscription : null;

    reload.current = async () => {
      if (target) await load(target);
    };
    const reconcile = () => { if (!document.hidden) void refresh(); };
    const interval = window.setInterval(reconcile, 60000);
    window.addEventListener('focus', reconcile);
    window.addEventListener('online', reconcile);
    document.addEventListener('visibilitychange', reconcile);
    return () => {
      cancelled = true;
      stopLookup?.();
      window.clearTimeout(retry);
      window.clearInterval(interval);
      window.removeEventListener('focus', reconcile);
      window.removeEventListener('online', reconcile);
      document.removeEventListener('visibilitychange', reconcile);
      authSub?.unsubscribe();
      reload.current = async () => {};
    };
  }, [userId, authReady, refresh]);

  const current = authReady && (userId === undefined || userId === result?.owner) ? result : null;
  const subscription = current?.subscription ?? null;
  const isAdmin = current?.admin ?? false;
  const loading = !current;

  // Re-evaluate at the entitlement boundary even if no webhook arrives while
  // this screen is open. Refresh the row on focus and once a minute for renewals.
  useEffect(() => {
    const ends = [subscription?.current_period_end, subscription?.grace_period_end, subscription?.trial_end]
      .map(value => Date.parse(value ?? '')).filter(value => Number.isFinite(value) && value > Date.now());
    const delay = Math.min(60000, ...ends.map(value => value - Date.now() + 1));
    const timer = window.setTimeout(() => setNow(Date.now()), delay);
    return () => window.clearTimeout(timer);
  }, [now, subscription]);

  const hasAccess = subscriptionHasAccess(subscription, isAdmin, Date.now(),
    import.meta.env.VITE_ALLOW_SANDBOX_BILLING === 'true', isIOSNative());

  const trialDaysLeft = (() => {
    if (!subscription || subscription.status !== 'trialing') return 0;
    const end = new Date(subscription.trial_end);
    const current = new Date(now);
    return Math.max(0, Math.ceil((end.getTime() - current.getTime()) / (1000 * 60 * 60 * 24)));
  })();

  const cancellingDaysLeft = (() => {
    if (!subscription || subscription.status !== 'cancelling') return 0;
    if (!subscription.current_period_end) return 0;
    const end = new Date(subscription.current_period_end);
    const current = new Date(now);
    return Math.max(0, Math.ceil((end.getTime() - current.getTime()) / (1000 * 60 * 60 * 24)));
  })();

  return { subscription, loading, hasAccess, trialDaysLeft, cancellingDaysLeft, isAdmin, refresh,
    accessUnavailable: !!current?.unavailable && !hasAccess };
}

// One account lookup and one refresh timer serve the whole authenticated UI.
// A sample or standalone view has no live billing actions.
export const SubscriptionContext = createContext<ReturnType<typeof useSubscription> | null>(null);
export function useCurrentSubscription() {
  return useContext(SubscriptionContext) ?? {
    subscription: null, isAdmin: false, trialDaysLeft: 0, refresh: async () => {},
  };
}
