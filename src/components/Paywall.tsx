import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { isIOSNative } from '@/utils/nativePlatform';
import { PaywallIOS } from './PaywallIOS';
import { SubscriptionView, type PaywallProps } from './SubscriptionView';

export function Paywall(props: PaywallProps) {
  if (isIOSNative()) return <PaywallIOS {...props} />;

  const handleCheckout = async (plan: 'monthly' | 'yearly', expectedCents?: number) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { toast.error('Please sign in first'); return; }

      const projectId = import.meta.env.VITE_SUPABASE_PROJECT_ID;
      const res = await fetch(
        `https://${projectId}.supabase.co/functions/v1/stripe-checkout`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({ plan, expectedCents }),
        }
      );
      const data = await res.json();
      if (res.ok && data.url && new URL(data.url).origin === 'https://checkout.stripe.com') {
        window.location.href = data.url;
      } else {
        toast.error(data.error || 'Failed to create checkout');
      }
    } catch (err) {
      toast.error('Failed to start checkout');
    }
  };

  return <SubscriptionView {...props} checkout={handleCheckout} />;
}
