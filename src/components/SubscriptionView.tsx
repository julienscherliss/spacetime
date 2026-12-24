import { BetaPrivacy, QuestionnaireLink } from '@/beta/BetaGate';
import { DeviceSignOutContext } from '@/hooks/deviceSignOut';
import { useContext, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { SpacetimeMark } from './SpacetimeMark';
import { planDate, planSummary, showPlanManagement, type PlanInfo } from '@/lib/planSummary';
import { ManageSubscription } from './ManageSubscription';
import { usePlanPrices } from '@/hooks/usePlanPrices';
import { FoundingOffer, FuturePrice } from './FoundingOffer';
import { USD_CENTS } from '../../shared/subscriptionPricing';
import './subscription.css';

export interface PaywallProps {
  onClose?: () => void;
  trialDaysLeft: number;
  trialExpired: boolean;
  onAccessGranted: () => void | Promise<void>;
  subscription?: PlanInfo | null;
  email?: string;
}

type Plan = 'monthly' | 'yearly';
interface ViewProps extends PaywallProps {
  checkout: (plan: Plan, expectedCents?: number) => Promise<void>;
  apple?: {
    available: boolean; awaitingApproval?: boolean; restore: () => Promise<void>; terms: string;
    prices: Partial<Record<Plan, string>> | null; retry: () => void; notice: string;
  };
}

function days(count: number) {
  return count === 1 ? '1 day' : count + ' days';
}

export function SubscriptionView({
  trialDaysLeft, trialExpired, onAccessGranted, subscription, email,
  onClose, checkout, apple,
}: ViewProps) {
  const title = useRef<HTMLHeadingElement>(null);
  const [plan, setPlan] = useState<Plan>('yearly');
  const [busy, setBusy] = useState<'checkout' | 'restore' | 'promo' | 'signout' | 'check' | null>(null);
  const [promoCode, setPromoCode] = useState('');
  const [showPromo, setShowPromo] = useState(false);
  const summary = subscription ? planSummary(subscription) : null;
  const managing = summary && showPlanManagement({ subscription, onClose });
  const pending = managing && !onClose;
  const inTrial = !trialExpired && !managing && trialDaysLeft > 0;
  const deadline = planDate(subscription?.trial_end, true);
  const heading = pending ? 'Check your subscription' : managing ? summary.name : trialExpired ? 'Your free trial has ended' :
    inTrial ? 'Your free trial' : 'Choose a plan';
  const description = pending ? 'We couldn’t confirm your renewal yet. Check your existing plan before paying again.' :
    managing ? summary.detail :
    trialExpired ? 'Your schedule is saved. Choose a plan to keep using Spacetime.' :
    inTrial ? deadline ? 'Free until ' + deadline + '. You won’t be charged automatically.' :
      'You have ' + days(trialDaysLeft) + ' left. You won’t be charged automatically.' :
    'Both plans include all features.';
  const web = usePlanPrices();
  const prices = apple ? apple.prices : web.prices;
  const selected = prices?.[plan] ? plan : prices?.monthly ? 'monthly' : 'yearly';
  const hasPrice = Boolean(prices?.[selected]);

  async function run(action: NonNullable<typeof busy>, operation: () => Promise<void>) {
    if (busy) return;
    if (import.meta.env.MODE === 'sample') {
      toast.message('Preview only. Your account is unchanged.');
      return;
    }
    setBusy(action);
    try {
      await operation();
    } finally {
      setBusy(null);
    }
  }

  const handlePromo = async () => {
    if (!promoCode.trim()) return;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { toast.error('Please sign in first'); return; }

      const projectId = import.meta.env.VITE_SUPABASE_PROJECT_ID;
      const res = await fetch(
        `https://${projectId}.supabase.co/functions/v1/redeem-promo`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({ code: promoCode.trim().toUpperCase() }),
        }
      );
      const data = await res.json();
      if (data.success) {
        toast.success(data.message || 'Promo code applied!');
        onAccessGranted();
      } else {
        toast.error(data.error || 'Invalid promo code');
      }
    } catch (err) {
      toast.error('Failed to redeem promo code');
    }
  };

  const signOut = useContext(DeviceSignOutContext);
  const handleSignOut = async () => { await signOut?.(); };

  const content = (
    <>
      <header>
        <span><SpacetimeMark size={32} />Spacetime</span>
        {onClose ? (
          <Dialog.Close aria-label="Close subscription options"><X size={21} strokeWidth={1.6} /></Dialog.Close>
        ) : (
          <button disabled={!!busy} onClick={() => run('signout', handleSignOut)}>Sign out</button>
        )}
      </header>
      {onClose ? (
        <>
          <Dialog.Title ref={title} tabIndex={-1}>{heading}</Dialog.Title>
          <Dialog.Description>{description}</Dialog.Description>
        </>
      ) : (
        <><h1>{heading}</h1><p>{description}</p></>
      )}
      {email && <p className="sub-account">{email}</p>}
      {(trialExpired || inTrial) && <QuestionnaireLink compact />}
      {trialExpired && !onClose && <BetaPrivacy />}
      {managing && subscription ? <>
        {pending && (
          <button className="sub-primary" disabled={!!busy} onClick={() => run('check', async () => { await onAccessGranted(); })}>
            {busy === 'check' ? 'Checking…' : 'Check again'}
          </button>
        )}
        <ManageSubscription subscription={subscription} />
        {pending && <>
          {apple?.notice && <p role="status" className="sub-notice">{apple.notice}</p>}
          <div className="sub-links">
            {apple?.available && summary.provider === 'apple' && (
              <button disabled={!!busy} onClick={() => run('restore', apple.restore)}>
                {busy === 'restore' ? 'Restoring…' : 'Restore purchases'}
              </button>
            )}
            <a href="mailto:support@launchspacetime.com">Contact support</a>
          </div>
        </>}
      </> : <>
        {apple && !apple.available ? (
          <p className="sub-notice">In-app purchases are unavailable in this build. Update from the App Store or use a promo code.</p>
        ) : apple && !prices ? (
          <p className="sub-notice" role="status">Loading App Store prices…</p>
        ) : apple && !hasPrice ? (
          <div className="sub-notice">
            <p role="status">Couldn’t load App Store prices.</p>
            <button disabled={!!busy} onClick={apple.retry}>Try again</button>
          </div>
        ) : (
          <>
            {!apple && web.rate === 'founding' && <FoundingOffer />}
            {apple && web.rate === 'founding' && <p className="sub-notice">
              Founding pricing runs through February 28, 2027 (Pacific time).
              TestFlight purchases are simulations and don’t reserve a founding rate.
            </p>}
            <fieldset disabled={!!busy}>
              <legend className="sr-only">Billing frequency</legend>
              {(['monthly', 'yearly'] as const).map(option => prices?.[option] && (
                <label key={option}>
                  <input type="radio" name="plan" checked={selected === option} onChange={() => setPlan(option)} />
                  <span>{option === 'monthly' ? 'Monthly' : 'Yearly'}
                    {!apple && option === 'yearly' && <small>Save {web.prices.saving} a year</small>}
                  </span>
                  <span className="sub-price">{prices[option]} / {option === 'monthly' ? 'month' : 'year'}
                    {!apple && web.rate === 'founding' && <FuturePrice plan={option} />}
                  </span>
                </label>
              ))}
            </fieldset>
            {inTrial && <p className="sub-start">If you subscribe now, billing starts today.</p>}
            <button className="sub-primary" disabled={!!busy || !hasPrice || apple?.awaitingApproval} onClick={() => run('checkout', () => apple ? checkout(selected) : checkout(selected, USD_CENTS[web.rate][selected]))}>
              {busy === 'checkout' ? 'Processing…' : apple?.awaitingApproval ? 'Awaiting approval' : apple ? 'Subscribe' : 'Continue to checkout'}
            </button>
          </>
        )}
        {apple?.notice && <p role="status" className="sub-notice">{apple.notice}</p>}
        <div className="sub-links">
          {apple?.available && (
            <button disabled={!!busy} onClick={() => run('restore', apple.restore)}>
              {busy === 'restore' ? 'Restoring…' : 'Restore purchases'}
            </button>
          )}
          <button aria-expanded={showPromo} onClick={() => setShowPromo(!showPromo)}>Use a promo code</button>
        </div>
        {showPromo && (
          <form onSubmit={e => { e.preventDefault(); void run('promo', handlePromo); }}>
            <input aria-label="Promo code" placeholder="Promo code" value={promoCode} disabled={!!busy}
              onChange={e => setPromoCode(e.target.value.toUpperCase())} />
            <button disabled={!!busy || !promoCode.trim()}>{busy === 'promo' ? 'Applying…' : 'Apply'}</button>
          </form>
        )}
        <footer>
          {(!apple || (apple.available && hasPrice)) && <p>{apple ? apple.terms :
            'Paid plans renew automatically. Cancel anytime in Settings under Subscription.'}</p>}
          <div className="sub-links">
            <a href="/privacy" target="_blank" rel="noopener noreferrer">Privacy</a>
            <a href="/terms" target="_blank" rel="noopener noreferrer">Terms</a>
            <a href="mailto:support@launchspacetime.com">Support</a>
          </div>
        </footer>
      </>}
    </>
  );

  if (!onClose) return (
    <div className="sub-screen"><main className="sub-panel">{content}</main></div>
  );
  return (
    <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="sub-screen sub-backdrop">
          <Dialog.Content className="sub-panel" onOpenAutoFocus={event => {
            event.preventDefault();
            title.current?.focus();
          }}>{content}</Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
