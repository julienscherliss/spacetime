import { afterEach, expect, it, vi } from 'vitest';
import { consumeCalendarRedirect, prepareCalendarRedirect } from '@/utils/calendarRedirect';

const start = () => new URL(prepareCalendarRedirect('https://accounts.google.com/o/oauth2/v2/auth?state=old', 'owner'));
afterEach(() => { sessionStorage.clear(); vi.useRealTimers(); });

it('accepts a matching return once and preserves unrelated query parameters', () => {
  const params = start().searchParams;
  expect(params.get('state')).not.toBe('old');
  params.set('code', 'fixture');
  params.set('keep', '1');
  const result = consumeCalendarRedirect(params, 'owner');
  expect(result?.code).toBe('fixture');
  expect(result?.clean.toString()).toBe('keep=1');
  expect(consumeCalendarRedirect(params, 'owner')?.code).toBeNull();
});

it('cannot connect a calendar after the account changes', () => {
  const params = start().searchParams;
  params.set('code', 'fixture');
  expect(consumeCalendarRedirect(params, 'other')?.code).toBeNull();
});

it('handles canceled, stale and unrelated callbacks without exchanging a code', () => {
  vi.useFakeTimers();
  const canceled = start().searchParams;
  canceled.set('error', 'access_denied');
  expect(consumeCalendarRedirect(canceled, 'owner')?.cancelled).toBe(true);
  const expired = start().searchParams;
  expired.set('code', 'fixture');
  vi.advanceTimersByTime(16 * 60 * 1000);
  expect(consumeCalendarRedirect(expired, 'owner')?.code).toBeNull();
  expect(consumeCalendarRedirect(new URLSearchParams('code=unrelated'), 'owner')?.code).toBeNull();
  expect(consumeCalendarRedirect(new URLSearchParams('checkout=success'), 'owner')).toBeNull();
});
