import { describe, expect, it } from 'vitest';
import { initialEarlierModel } from '@/store/earlierWorkStore';

describe('review flag for the automatic earlier-work calculation', () => {
  it('stays on the baseline unless a read-only build asks', () => {
    expect(initialEarlierModel({})).toBe('baseline');
    expect(initialEarlierModel({ VITE_BILLING_EARLIER: 'automatic' })).toBe('automatic');
    expect(initialEarlierModel({ VITE_BILLING_MODE: 'read-only', VITE_BILLING_EARLIER: 'automatic' })).toBe('automatic');
  });
  it('stays on when invoicing goes through the ledger, which records earlier balances', () => {
    expect(initialEarlierModel({ VITE_BILLING_MODE: 'ledger', VITE_BILLING_EARLIER: 'automatic' })).toBe('automatic');
  });
  it('never applies to a legacy build, which has nowhere to record an earlier balance', () => {
    expect(initialEarlierModel({ VITE_BILLING_MODE: 'legacy', VITE_BILLING_EARLIER: 'automatic' })).toBe('baseline');
  });
});
