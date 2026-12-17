import { describe, expect, it } from 'vitest';
import { isInactiveClient } from '@/lib/billing/clientActivity';

describe('client activity', () => {
  const check = (issuedAt: string, status = 'paid', projects: {createdAt?: string; updatedAt?: string}[] = [], loaded = true) =>
    isInactiveClient('2026-12-17', loaded, '2025-01-01', [{ issuedAt, status }], projects);

  it('uses six calendar months, and stays active on the exact boundary', () => {
    expect(check('2026-06-16T17:55:00Z')).toBe(true);
    expect(check('2026-06-17')).toBe(false);
    expect(check('2026-11-01', 'invoiced')).toBe(false);
  });

  it('ignores draft and void invoices and reactivates when a project is added or assigned', () => {
    expect(check('2026-12-01', 'draft')).toBe(true);
    expect(check('2026-12-01', 'void')).toBe(true);
    expect(check('2026-05-01', 'paid', [{ createdAt: '2026-12-16' }])).toBe(false);
    expect(check('2026-05-01', 'paid', [{ createdAt: '2025-01-01', updatedAt: '2026-12-16' }])).toBe(false);
  });

  it('keeps new clients, unknown dates and unavailable history active', () => {
    expect(isInactiveClient('2026-12-17', true, '2026-12-01', [], [])).toBe(false);
    expect(isInactiveClient('2026-12-17', true, undefined, [], [])).toBe(false);
    expect(check('2025-01-01', 'paid', [], false)).toBe(false);
  });
});
