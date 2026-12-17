import { describe, expect, it } from 'vitest';
import { isPlainLine, itemQuantity, itemRate } from '@/components/analytics/invoice-templates/lineFormat';

/* Printed quantities: typed units print as written; older lines print exactly as before. */
describe('itemQuantity', () => {
  it('prints tracked hours and older unit codes as the number alone', () => {
    expect(itemQuantity({ rateType: 'hourly', hours: 5, unit: 'hour' })).toBe('5');
    expect(itemQuantity({ rateType: 'flat', hours: 2, unit: 'day' })).toBe('2');
    expect(itemQuantity({ rateType: 'flat', hours: 1 })).toBe('');
  });

  it('prints a typed unit with its number, without guessing a plural', () => {
    expect(itemQuantity({ rateType: 'flat', hours: 2, unit: 'Half day' })).toBe('2 Half days');
    expect(itemQuantity({ rateType: 'flat', hours: 3, unit: 'Session' })).toBe('3 Session');
    expect(itemQuantity({ rateType: 'flat', hours: 3, unit: 'Rounds' })).toBe('3 Rounds');
  });

  it('prints a plain charge as its amount alone', () => {
    expect(itemQuantity({ rateType: 'flat', hours: 1, unit: 'fee' })).toBe('');
    expect(itemRate({ rateType: 'flat', rate: 100, hours: 1 }, 'USD')).toBe('');
    expect(itemRate({ rateType: 'flat', rate: 20, hours: 1, unit: 'Rental' }, 'USD')).toBe('$20.00');
  });

  it('adds words to every line in the app', () => {
    expect(itemQuantity({ rateType: 'hourly', hours: 1.5, unit: 'hour' }, { units: true })).toBe('1.5 hours');
    expect(itemQuantity({ rateType: 'flat', hours: 2, unit: 'day' }, { units: true })).toBe('2 days');
    expect(itemQuantity({ rateType: 'flat', hours: 1 }, { units: true })).toBe('1');
  });
});

describe('legacy fixed-fee display', () => {
  it('does not print tracked hours as the quantity of a flat fee', () => {
    const line = { rateType: 'flat' as const, hours: 8, rate: 500, amount: 500, unit: 'hour' };
    expect(isPlainLine(line)).toBe(true);
    expect(itemQuantity(line)).toBe('');
    expect(itemRate(line, 'USD')).toBe('');
    expect(line.amount).toBe(500);
  });

  it('keeps a real two-day charge and its original total', () => {
    const line = { rateType: 'flat' as const, hours: 2, rate: 750, amount: 1500, unit: 'day' };
    expect(isPlainLine(line)).toBe(false);
    expect(itemQuantity(line, { units: true })).toBe('2 days');
    expect(itemRate(line, 'USD')).toBe('$750.00');
  });
});
