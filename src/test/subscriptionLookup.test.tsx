import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useSubscription } from '@/hooks/useSubscription';

const lookup = vi.hoisted(() => vi.fn());
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: (table: string) => ({
    select: () => ({ eq: () => table === 'subscriptions' ? { maybeSingle: lookup } : Promise.resolve({ data: [] }) }),
  }) },
}));
const active = { data: { status: 'trialing', trial_end: new Date(Date.now() + 86400000).toISOString() } };
const expired = { data: { status: 'trialing', trial_end: '2020-01-01T00:00:00Z' } };
const failure = { data: null, error: { message: 'Unavailable' } };

afterEach(() => { cleanup(); lookup.mockReset(); });

it.each([failure, { data: null }, { data: { status: 'trialing', trial_end: null } }])(
  'offers retry instead of checkout for an unverified subscription %j', async response => {
    lookup.mockResolvedValueOnce(response).mockResolvedValueOnce(active);
    const { result } = renderHook(() => useSubscription('first'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current).toMatchObject({ hasAccess: false, accessUnavailable: true });
    await act(() => result.current.refresh());
    expect(result.current).toMatchObject({ hasAccess: true, accessUnavailable: false });
  },
);

it('recovers from a thrown lookup, while a verified expired trial still goes to checkout', async () => {
  lookup.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(expired);
  const { result } = renderHook(() => useSubscription('first'));
  await waitFor(() => expect(result.current.accessUnavailable).toBe(true));
  await act(() => result.current.refresh());
  expect(result.current).toMatchObject({ hasAccess: false, accessUnavailable: false, loading: false });
});

it('keeps verified access on transient errors only for that account', async () => {
  lookup.mockResolvedValueOnce(active).mockResolvedValue(failure);
  const { result, rerender } = renderHook(id => useSubscription(id), { initialProps: 'first' });
  await waitFor(() => expect(result.current.hasAccess).toBe(true));
  await act(() => result.current.refresh());
  expect(result.current.hasAccess).toBe(true);
  rerender('second');
  expect(result.current.hasAccess).toBe(false);
  await waitFor(() => expect(result.current.accessUnavailable).toBe(true));
});

it.each(['active', 'cancelling'])('does not offer checkout for %s access with a missing billing date', async status => {
  lookup.mockResolvedValue({ data: { status, current_period_end: null } });
  const { result } = renderHook(() => useSubscription('first'));
  await waitFor(() => expect(result.current.accessUnavailable).toBe(true));
  expect(result.current.hasAccess).toBe(false);
});

it('gives a stalled subscription read a retry and ignores its late response', async () => {
  vi.useFakeTimers();
  let finish!: (response: typeof expired) => void;
  try {
    lookup.mockReturnValueOnce(new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce(active);
    const { result } = renderHook(() => useSubscription('first'));
    await act(() => vi.advanceTimersByTimeAsync(12000));
    expect(result.current).toMatchObject({ loading: false, accessUnavailable: true, hasAccess: false });
    await act(() => result.current.refresh());
    await act(async () => finish(expired));
    expect(result.current).toMatchObject({ accessUnavailable: false, hasAccess: true });
  } finally { vi.useRealTimers(); }
});
