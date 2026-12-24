import { usePlanPrices } from '@/hooks/usePlanPrices';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { purchasePlan, restorePurchases, isIAPAvailable, loadApplePrices, type IapPlan } from '@/utils/iapClient';
import { showPlanManagement } from '@/lib/planSummary';
import { SubscriptionView, type PaywallProps } from './SubscriptionView';

const APPLE_TERMS =
  'Payment will be charged to your Apple ID. ' +
  'Subscription renews automatically unless canceled at least 24 hours before the end of the current period. ' +
  'Manage or cancel anytime in Apple Subscriptions.';

export function PaywallIOS(props: PaywallProps) {
  const preview = import.meta.env.MODE === 'sample';
  const available = preview || isIAPAvailable();
  const managing = showPlanManagement(props);
  const [attempt, setAttempt] = useState(0);
  const { rate, prices: samplePrices } = usePlanPrices();
  const [storePrices, setPrices] = useState<Partial<Record<IapPlan, string>> | null>(null);
  const prices = preview ? samplePrices : storePrices;
  const [awaitingApproval, setAwaitingApproval] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (preview || !available || managing) return;
    let active = true;
    setPrices(null);
    const timeout = setTimeout(() => { if (active) setPrices({}); }, 10000);
    void loadApplePrices().then(result => {
      if (active) setPrices(result);
    }).catch(() => {
      if (active) setPrices({});
    }).finally(() => clearTimeout(timeout));
    return () => { active = false; clearTimeout(timeout); };
  }, [attempt, preview, available, managing, rate]);

  const handlePurchase = async (plan: IapPlan) => {
    if (awaitingApproval || !prices?.[plan]) return;
    setNotice('');
    try {
      const result = await purchasePlan(plan);
      if (!['active', 'cancelling'].includes(result.status)) {
        setNotice('No active subscription was confirmed. If Apple charged you, restore purchases before trying again.');
        return;
      }
      toast.success('Subscription active');
      props.onAccessGranted();
    } catch (err) {
      if (/transaction pending/i.test((err as Error)?.message || '')) {
        setAwaitingApproval(true);
        setNotice('Apple is waiting for approval. No need to subscribe again. You can restore purchases after approval.');
      } else if (!/cancel/i.test((err as Error)?.message || '')) {
        setNotice('We couldn’t confirm your subscription. If Apple charged you, restore purchases before trying again.');
      }
    }
  };

  const handleRestore = async () => {
    setNotice('');
    try {
      const { restored } = await restorePurchases();
      if (restored > 0) {
        toast.success('Purchases restored');
        props.onAccessGranted();
      } else {
        setNotice('No active purchases found on this Apple ID. Check the account you used to subscribe.');
      }
    } catch (err) {
      if (!/cancel/i.test((err as Error)?.message || '')) {
        setNotice('Couldn’t restore purchases. Check your connection and sign in to the Spacetime account you used to subscribe.');
      }
    }
  };

  return <SubscriptionView {...props} checkout={handlePurchase}
    apple={{ available, awaitingApproval, prices, retry: () => setAttempt(n => n + 1), notice, restore: handleRestore, terms: APPLE_TERMS }} />;
}
