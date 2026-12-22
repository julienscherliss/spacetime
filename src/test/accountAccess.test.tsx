import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from '@/App';

const lookup = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({
  user: { id: 'trial-user', created_at: new Date().toISOString() }, loading: false,
}) }));
const sync = vi.hoisted(() => ({ ready: true }));
vi.mock('@/hooks/useDataSync', () => ({ useDataSync: () => sync }));
vi.mock('@/pages/Index', () => ({ default: () => <main>My schedule</main> }));
vi.mock('@/pages/Universe', () => ({ default: () => null }));
vi.mock('@/store/colorSchemeStore', () => ({
  useColorSchemeStore: { getState: () => ({ setDarkMode: vi.fn() }) },
  setColorSchemeUser: vi.fn(), loadColorSchemeFromRemote: vi.fn(), subscribeColorSchemeRealtime: () => vi.fn(),
}));
vi.mock('@/integrations/supabase/client', () => ({
  usesOwnedAuth: true,
  supabase: { auth: {
    getSession: async () => ({ data: { session: null } }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
  }, from: (table: string) => ({
    select: () => ({ eq: () => table === 'subscriptions' ? { maybeSingle: lookup } : Promise.resolve({ data: [] }) }),
  }) },
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  lookup.mockReset();
  sync.ready = true;
  window.history.replaceState(null, '', '/');
});

it('goes from a failed initial check to the schedule without showing a checkout', async () => {
  lookup.mockResolvedValueOnce({ error: { message: 'Unavailable' }, data: null })
    .mockResolvedValueOnce({ data: { status: 'trialing', trial_end: new Date(Date.now() + 86400000).toISOString() } });
  window.history.replaceState(null, '', '/app');
  render(<App />);
  const retry = await screen.findByRole('button', { name: 'Try again' });
  expect(screen.queryByText(/trial has ended/i)).toBeNull();
  expect(screen.queryByText('My schedule')).toBeNull();
  fireEvent.click(retry);
  expect(await screen.findByText('My schedule')).toBeVisible();
});

it('rechecks a failed trial lookup when the device reconnects', async () => {
  lookup.mockResolvedValueOnce({ error: { message: 'Offline' }, data: null })
    .mockResolvedValueOnce({ data: { status: 'trialing', trial_end: new Date(Date.now() + 86400000).toISOString() } });
  window.history.replaceState(null, '', '/app');
  render(<App />);
  await screen.findByRole('button', { name: 'Try again' });
  fireEvent(window, new Event('online'));
  expect(await screen.findByText('My schedule')).toBeVisible();
  expect(lookup).toHaveBeenCalledTimes(2);
});

it('requires a subscription for a confirmed expired trial', async () => {
  lookup.mockResolvedValueOnce({ data: { status: 'trialing', trial_end: '2020-01-01T00:00:00Z' } });
  window.history.replaceState(null, '', '/app');
  render(<App />);
  expect(await screen.findByText(/trial has ended/i)).toBeInTheDocument();
  expect(screen.queryByText('My schedule')).toBeNull();
});

it('does not tell a returning paid customer that a free trial ended', async () => {
  lookup.mockResolvedValueOnce({ data: { status: 'canceled', current_period_end: '2020-01-01T00:00:00Z' } });
  window.history.replaceState(null, '', '/app');
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'Choose a plan' })).toBeVisible();
  expect(screen.queryByText(/free trial/i)).toBeNull();
  expect(screen.queryByText('My schedule')).toBeNull();
});

it('waits for a verified Stripe contract even when the free trial still grants access', async () => {
  vi.useFakeTimers();
  const trial = { data: { status: 'trialing', trial_end: new Date(Date.now() + 86400000).toISOString() } };
  lookup.mockResolvedValue(trial);
  window.history.replaceState(null, '', '/app?checkout=success&keep=1');
  render(<App />);
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(screen.getByText(/Confirming your subscription/)).toBeVisible();
  expect(screen.queryByText('My schedule')).toBeNull();
  lookup.mockResolvedValue({ data: { status: 'active', payment_source: 'stripe', stripe_subscription_id: 'fixture',
    current_period_end: new Date(Date.now() + 86400000).toISOString() } });
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(screen.getByText('My schedule')).toBeVisible();
  expect(location.search).toBe('?keep=1');
});

it('does not ask for a second payment if confirmation is delayed', async () => {
  vi.useFakeTimers();
  lookup.mockResolvedValue({ data: { status: 'trialing', trial_end: '2020-01-01T00:00:00Z' } });
  window.history.replaceState(null, '', '/app?checkout=success');
  render(<App />);
  await act(() => vi.advanceTimersByTimeAsync(0));
  await act(() => vi.advanceTimersByTimeAsync(31000));
  expect(screen.getByText(/don’t pay again/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Check again' })).toBeEnabled();
  expect(screen.queryByRole('radio')).toBeNull();
  expect(screen.queryByText('My schedule')).toBeNull();
  lookup.mockResolvedValue({ data: { status: 'cancelling', payment_source: 'stripe',
    billing_environment: 'live', stripe_subscription_id: 'fixture',
    current_period_end: new Date(Date.now() + 86400000).toISOString() } });
  fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(screen.getByText('My schedule')).toBeVisible();
  expect(location.search).toBe('');
});

it('never treats a Stripe test payment as checkout confirmation on the live web app', async () => {
  vi.stubEnv('VITE_ALLOW_SANDBOX_BILLING', 'false');
  try {
    lookup.mockResolvedValue({ data: { status: 'active', payment_source: 'stripe',
      billing_environment: 'test', stripe_subscription_id: 'fixture',
      current_period_end: new Date(Date.now() + 86400000).toISOString() } });
    window.history.replaceState(null, '', '/app?checkout=success');
    render(<App />);
    expect(await screen.findByText(/Confirming your subscription/)).toBeVisible();
    expect(screen.queryByText('My schedule')).toBeNull();
    expect(location.search).toBe('?checkout=success');
  } finally {
    vi.unstubAllEnvs();
  }
});

it('leaves the trial available after a checkout cancellation', async () => {
  lookup.mockResolvedValue({ data: { status: 'trialing', trial_end: new Date(Date.now() + 86400000).toISOString() } });
  window.history.replaceState(null, '', '/app?checkout=cancelled');
  render(<App />);
  expect(await screen.findByText('My schedule')).toBeVisible();
  expect(location.search).toBe('');
});

it('rechecks a pending renewal without selling another plan or extending access', async () => {
  const data = { status: 'active', payment_source: 'stripe', stripe_subscription_id: 'fixture',
    current_period_end: '2020-01-01T00:00:00Z' };
  lookup.mockResolvedValueOnce({ data }).mockResolvedValueOnce({ data: { ...data,
    current_period_end: new Date(Date.now() + 86400000).toISOString() } });
  window.history.replaceState(null, '', '/app');
  render(<App />);
  const retry = await screen.findByRole('button', { name: 'Check again' });
  expect(screen.getByRole('button', { name: 'Manage subscription' })).toBeVisible();
  expect(screen.queryByRole('radio')).toBeNull();
  expect(screen.queryByText('My schedule')).toBeNull();
  fireEvent.click(retry);
  expect(await screen.findByText('My schedule')).toBeVisible();
});

it('allows a code sign-in to set a new password even after trial expiry', async () => {
  const { usePasswordOffer } = await import('@/hooks/usePasswordOffer');
  usePasswordOffer.setState({ userId: 'trial-user' });
  lookup.mockResolvedValueOnce({ data: { status: 'trialing', trial_end: '2020-01-01T00:00:00Z' } });
  window.history.replaceState(null, '', '/app');
  render(<App />);
  expect(await screen.findByLabelText('Confirm password')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Skip for now' }));
  expect(await screen.findByText(/trial has ended/i)).toBeVisible();
  expect(screen.queryByText('My schedule')).toBeNull();
});

it('lets a slow workspace recover in place after showing a retry option', async () => {
  vi.useFakeTimers();
  sync.ready = false;
  lookup.mockResolvedValue({ data: { status: 'trialing', trial_end: new Date(Date.now() + 86400000).toISOString() } });
  window.history.replaceState(null, '', '/app');
  const view = render(<App />);
  await act(() => vi.advanceTimersByTimeAsync(15000));
  expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Contact support' })).toBeVisible();
  expect(screen.queryByRole('radio')).toBeNull();
  sync.ready = true;
  view.rerender(<App />);
  expect(screen.getByText('My schedule')).toBeVisible();
});
