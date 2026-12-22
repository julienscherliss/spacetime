import { expect, it } from 'vitest';
import { lastOccurrence, getAllOccurrences } from '../../shared/taskRecurrence';

it('counts the source, then each distinct scheduled day in order', () => {
  const start = '2026-12-20';
  expect(lastOccurrence({ type: 'weekdays' }, start, 1)).toBe(start);
  expect(lastOccurrence({ type: 'weekdays' }, start, 6)).toBe('2026-12-25');
  expect(lastOccurrence({ type: 'custom', interval: 2, unit: 'weeks', days: [5, 1, 5] }, start, 4)).toBe('2027-01-04');
  expect(lastOccurrence({ type: 'monthlyNth', positions: [{ week: -1, day: 1 }, { week: 4, day: 1 }] }, start, 3)).toBe('2027-01-25');
  expect(lastOccurrence({ type: 'monthly', dayOfMonth: 31 }, '2027-01-31', 3)).toBe('2027-03-31');
  expect(lastOccurrence({ type: 'yearly', month: 1, dayOfMonth: 29 }, '2024-02-29', 2)).toBe('2025-02-28');
  expect(lastOccurrence({ type: 'daily' }, start, 0)).toBeUndefined();
});

it('applies the inclusive end even in windows far from the first task', () => {
  const start = '2026-01-01';
  const on = lastOccurrence({ type: 'daily' }, start, 365)!;
  const rule = { type: 'daily' as const, end: { on, after: 365 } };
  expect(getAllOccurrences(rule, start, '2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31']);
  expect(getAllOccurrences(rule, start, '2027-01-01', '2027-01-02')).toEqual([]);
});
