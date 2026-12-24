import { planPrices } from '../../shared/subscriptionPricing';

const standard = planPrices('standard');

export function FoundingOffer() {
  return (
    <div className="founding-offer">
      <strong>Founding member pricing</strong>
      <p>Subscribe by February 28, 2027 (Pacific time) and keep your rate while you stay subscribed.</p>
    </div>
  );
}

export function FuturePrice({ plan }: { plan: 'monthly' | 'yearly' }) {
  return <small className="future-price">{standard[plan]} from March 1<span className="sr-only"> for new members</span></small>;
}
