import { useEffect, useState } from 'react';
import { newSubscriptionRate, planPrices, STANDARD_START } from '../../shared/subscriptionPricing';

export function usePlanPrices() {
  const [rate, setRate] = useState(() => newSubscriptionRate());
  useEffect(() => {
    let timer: number;
    const refresh = () => {
      window.clearTimeout(timer);
      const now = Date.now();
      setRate(newSubscriptionRate(now));
      // Avoid overflowing the browser's signed 32-bit timer on long-lived clients.
      if (now < STANDARD_START) timer = window.setTimeout(refresh, Math.min(86400000, STANDARD_START - now));
    };
    refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return { rate, prices: planPrices(rate) };
}
