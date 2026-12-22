import { useState } from 'react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { isIOSNative } from '@/utils/nativePlatform';
import { planSummary, type PlanInfo } from '@/lib/planSummary';
import './subscription.css';

export function ManageSubscription({ subscription }: { subscription: PlanInfo }) {
  const [busy, setBusy] = useState(false);
  const { provider } = planSummary(subscription);
  if (!provider) return null;
  const preview = import.meta.env.MODE === 'sample';
  async function manage() {
    if (preview) { toast.message('Preview only. Your account is unchanged.'); return; }
    if (provider === 'apple') {
      window.open('https://apps.apple.com/account/subscriptions', '_blank', 'noopener,noreferrer');
      return;
    }
    setBusy(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { toast.error('Please sign in first'); return; }
      const res = await fetch(`https://${import.meta.env.VITE_SUPABASE_PROJECT_ID}.supabase.co/functions/v1/customer-portal`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token },
      });
      const data = await res.json();
      if (!res.ok || !data.url || new URL(data.url).origin !== 'https://billing.stripe.com') throw Error();
      window.location.assign(data.url);
    } catch {
      toast.error('Couldn’t open subscription management. Please try again.');
    } finally { setBusy(false); }
  }
  if (provider === 'stripe' && isIOSNative()) return <p>Manage this plan where you subscribed on the web.</p>;
  return (
    <button type="button" className="sub-manage" onClick={manage} disabled={busy}>
      {busy ? 'Opening…' : provider === 'apple' ? 'Manage in Apple Subscriptions' : 'Manage subscription'}
    </button>
  );
}

export function PlanSettings({ subscription }: { subscription: PlanInfo }) {
  const summary = planSummary(subscription);
  return (
    <div className="plan-settings">
      <div>{summary.name}</div>
      <p>{summary.detail}</p>
      {summary.offer
        ? <button type="button" className="sub-manage" onClick={() => window.dispatchEvent(new Event('toggle-subscribe'))}>View plans</button>
        : <ManageSubscription subscription={subscription} />}
    </div>
  );
}
