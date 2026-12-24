// Public pricing policy, also bundled in the website and desktop clients.
// New sales only. A renewal always follows the contract's verified price.
export type Rate = 'founding' | 'standard';
export type Frequency = 'monthly' | 'yearly';
export const STANDARD_START = Date.parse('2027-03-01T00:00:00-08:00');
export const USD_CENTS = {
  founding: { monthly: 300, yearly: 2400 },
  standard: { monthly: 500, yearly: 3900 },
} as const;
export function newSubscriptionRate(now = Date.now()): Rate {
  return now < STANDARD_START ? 'founding' : 'standard';
}
export function dollars(cents: number) {
  return '$' + (cents / 100).toString();
}
export function planPrices(rate: Rate) {
  const { monthly, yearly } = USD_CENTS[rate];
  return { monthly: dollars(monthly), yearly: dollars(yearly), saving: dollars(monthly * 12 - yearly) };
}
