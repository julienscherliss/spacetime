import { planPrices } from '../../shared/subscriptionPricing';
import type { Subscription } from '@/hooks/useSubscription';

export type PlanInfo = Pick<Subscription, 'status' | 'plan' | 'trial_end' | 'current_period_end' |
  'billing_rate' | 'billing_environment' | 'grace_period_end' | 'payment_source' | 'lifetime_access' | 'stripe_subscription_id'>;

export function planDate(value?: string | null, time = false) {
  if (!value || !Number.isFinite(Date.parse(value))) return '';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short', day: 'numeric', year: 'numeric',
    ...(time ? { hour: 'numeric', minute: '2-digit' } : {}),
  }).format(new Date(value));
}

// Presentation only. The access guard independently verifies expiration,
// environment and account ownership before any schedule is displayed.
export function planSummary(sub: PlanInfo, now = Date.now()) {
  const complimentary = sub.payment_source === 'promo' || sub.payment_source === 'admin';
  const apple = sub.payment_source === 'apple_iap';
  const provider = apple ? 'apple' : !complimentary && (sub.payment_source === 'stripe' || sub.stripe_subscription_id) ? 'stripe' : null;
  const trial = sub.status === 'trialing';
  const managedTrial = trial && !!provider;
  const end = trial ? sub.trial_end : sub.current_period_end;
  const grace = !trial && !(Date.parse(end ?? '') > now) && Date.parse(sub.grace_period_end ?? '') > now;
  const date = planDate(grace ? sub.grace_period_end : end, trial || grace);
  const remaining = Math.ceil((Date.parse(end ?? '') - now) / 86400000);
  const days = remaining === 1 ? '1 day' : remaining + ' days';
  const frequency = sub.plan === 'yearly' ? 'Yearly plan' : sub.plan === 'monthly' ? 'Monthly plan' : 'Subscription';
  const name = complimentary ? 'Complimentary access' : frequency + (apple ? ' · Apple' : '');
  if (sub.lifetime_access) return { name: 'Lifetime access', detail: 'No expiration.', badge: '', provider: null, offer: false };
  if (trial && !managedTrial) return {
    name: 'Free trial', detail: date ? 'Ends ' + date + '. No automatic charge.' : 'No automatic charge.',
    badge: remaining > 0 ? 'Trial · ' + days + ' left' : '', provider: null, offer: true,
  };
  if (grace) return { name, detail: 'Check your payment method. Access continues until ' + date + '.',
    badge: 'Check payment', provider, offer: false };
  const ending = sub.status === 'cancelling' || complimentary;
  const verb = ending ? 'Ends' : managedTrial ? 'Trial ends' : provider ? 'Renews' : 'Access until';
  const rate = sub.billing_rate;
  const verified = provider === 'stripe' && sub.billing_environment === 'live' &&
    (rate === 'founding' || rate === 'standard') && (sub.plan === 'yearly' || sub.plan === 'monthly') &&
    (sub.status === 'active' || sub.status === 'cancelling') && Date.parse(end ?? '') > now;
  const price = verified ? (rate === 'founding' ? 'Founding member · ' : '') +
    (sub.plan === 'yearly' ? planPrices(rate).yearly + '/year' : planPrices(rate).monthly + '/month') + '. ' : '';
  const detail = date ? price + verb + ' ' + date + '.' + (sub.status === 'cancelling' ? ' Your plan won’t renew.' : '') : 'Active subscription.';
  const badge = remaining > 0 && remaining <= 7
    ? verb + ' ' + new Date(end!).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
  return { name, detail, badge, provider, offer: false };
}

// Access can end before a renewal update arrives. Keep the existing
// contract manageable until the provider confirms it has ended.
export function showPlanManagement({ subscription, onClose }: { subscription?: PlanInfo | null; onClose?: () => void }) {
  if (!subscription) return false;
  const summary = planSummary(subscription);
  if (onClose) return !summary.offer;
  return !!summary.provider && ['active', 'trialing'].includes(subscription.status);
}
