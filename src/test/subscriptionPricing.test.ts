import { expect, it } from 'vitest';
import { newSubscriptionRate, planPrices } from '../../shared/subscriptionPricing';

it('quotes the correct rate on each side of midnight Pacific', () => {
  expect(newSubscriptionRate(Date.parse('2027-03-01T07:59:59.999Z'))).toBe('founding');
  expect(newSubscriptionRate(Date.parse('2027-03-01T08:00:00Z'))).toBe('standard');
  expect(planPrices('founding')).toEqual({monthly: '$3', yearly: '$24', saving: '$12'});
  expect(planPrices('standard')).toEqual({monthly: '$5', yearly: '$39', saving: '$21'});
});
