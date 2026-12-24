import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Paywall } from '@/components/Paywall';

const mock = vi.hoisted(() => ({
  prices: vi.fn(), ios: vi.fn(), available: vi.fn(), buy: vi.fn(), restore: vi.fn(),
  getSession: vi.fn(async () => ({ data: { session: { access_token: 'fixture' } } })),
}));
vi.mock('@/utils/nativePlatform', () => ({ isIOSNative: mock.ios }));
vi.mock('@/utils/iapClient', () => ({
  loadApplePrices: mock.prices, isIAPAvailable: mock.available, purchasePlan: mock.buy, restorePurchases: mock.restore,
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getSession: mock.getSession } } }));
const props = { trialDaysLeft: 1, trialExpired: false, onAccessGranted: vi.fn(), onClose: vi.fn() };
const button = (name: string) => screen.getByRole('button', { name });

afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

it('lets a trial user leave by Escape or close without starting checkout', () => {
  mock.ios.mockReturnValue(false);
  render(<Paywall {...props} />);
  const dialog = screen.getByRole('dialog', { name: 'Your free trial' });
  expect(dialog).toHaveTextContent('You have 1 day left');
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(props.onClose).toHaveBeenCalledOnce();
  fireEvent.click(button('Close subscription options'));
  expect(props.onClose).toHaveBeenCalledTimes(2);
  expect(mock.getSession).not.toHaveBeenCalled();
});

it('requires an explicit checkout and sends the plan and displayed amount on web', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-01-04T14:00:00Z'));
  mock.ios.mockReturnValue(false);
  const send = vi.fn(async () => Response.json({ error: 'fixture' }));
  vi.stubGlobal('fetch', send);
  render(<Paywall {...props} />);
  expect(screen.getByRole('radio', { name: /Yearly/ })).toBeChecked();
  fireEvent.click(screen.getByRole('radio', { name: /Monthly/ }));
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(button('Continue to checkout'));
  await waitFor(() => expect(send).toHaveBeenCalledWith(expect.stringMatching(/stripe-checkout$/),
    expect.objectContaining({ body: JSON.stringify({ plan: 'monthly', expectedCents: 300 }) })));
  expect(mock.buy).not.toHaveBeenCalled();
});

it('keeps expired trials gated, with sign out and code redemption', async () => {
  mock.ios.mockReturnValue(false);
  const send = vi.fn(async () => Response.json({ success: true }));
  vi.stubGlobal('fetch', send);
  render(<Paywall {...props} onClose={undefined} trialExpired trialDaysLeft={0} />);
  expect(screen.queryByRole('button', { name: /Close/ })).toBeNull();
  expect(button('Sign out')).toBeVisible();
  fireEvent.click(button('Use a promo code'));
  fireEvent.change(screen.getByLabelText('Promo code'), { target: { value: ' sample ' } });
  fireEvent.click(button('Apply'));
  await waitFor(() => expect(props.onAccessGranted).toHaveBeenCalledOnce());
  expect(send).toHaveBeenCalledWith(expect.stringMatching(/redeem-promo$/),
    expect.objectContaining({ body: JSON.stringify({ code: 'SAMPLE' }) }));
});

it('uses only Apple purchase and restore on iOS, with renewal terms', async () => {
  mock.ios.mockReturnValue(true);
  mock.available.mockReturnValue(true);
  mock.prices.mockResolvedValueOnce({ monthly: '€3.49', yearly: '€25.99' });
  mock.buy.mockResolvedValueOnce({ status: 'active' });
  mock.restore.mockResolvedValueOnce({ restored: 1 });
  render(<Paywall {...props} />);
  expect(await screen.findByText('€25.99 / year')).toBeVisible();
  expect(screen.getByText(/renews automatically/)).toBeVisible();
  expect(screen.queryByText(/Save \$12/)).toBeNull();
  expect(screen.queryByText('Continue to checkout')).toBeNull();
  fireEvent.click(button('Subscribe'));
  await waitFor(() => expect(button('Restore purchases')).toBeEnabled());
  expect(mock.buy).toHaveBeenCalledWith('yearly');
  fireEvent.click(button('Restore purchases'));
  await waitFor(() => expect(props.onAccessGranted).toHaveBeenCalledTimes(2));
  expect(mock.getSession).not.toHaveBeenCalled();
});

it('never offers web checkout in a native build without StoreKit', () => {
  mock.ios.mockReturnValue(true);
  mock.available.mockReturnValue(false);
  render(<Paywall {...props} />);
  expect(screen.getByText(/unavailable in this build/)).toBeVisible();
  expect(screen.queryByText('Continue to checkout')).toBeNull();
  expect(screen.queryByText('Subscribe')).toBeNull();
});

const plan = {
  plan: 'yearly', status: 'active', current_period_end: '2030-04-15T15:30:00Z',
  payment_source: 'stripe' as const, stripe_subscription_id: 'fixture',
  lifetime_access: false, trial_end: '2026-02-04T15:30:00Z',
};

it.each(['active', 'cancelling', 'trialing'])('routes an existing Stripe plan to management for %s', status => {
  mock.ios.mockReturnValue(false);
  render(<Paywall {...props} subscription={{ ...plan, status }} />);
  expect(button('Manage subscription')).toBeVisible();
  expect(screen.queryByRole('radio')).toBeNull();
  expect(screen.queryByText('Continue to checkout')).toBeNull();
  expect(screen.queryByText('Use a promo code')).toBeNull();
  if (status === 'cancelling') expect(screen.getByText(/won’t renew/)).toBeVisible();
  expect(mock.getSession).not.toHaveBeenCalled();
});

it('shows an Apple yearly contract on the web without offering a second subscription', () => {
  mock.ios.mockReturnValue(false);
  render(<Paywall {...props} subscription={{ ...plan, payment_source: 'apple_iap' }} />);
  expect(screen.getByRole('heading', { name: 'Yearly plan · Apple' })).toBeVisible();
  expect(button('Manage in Apple Subscriptions')).toBeVisible();
  expect(screen.queryByRole('radio')).toBeNull();
});

it('keeps web-managed subscriptions out of the iOS purchase flow', () => {
  mock.ios.mockReturnValue(true);
  mock.available.mockReturnValue(true);
  render(<Paywall {...props} subscription={plan} />);
  expect(screen.getByText(/where you subscribed on the web/)).toBeVisible();
  expect(mock.prices).not.toHaveBeenCalled();
  expect(screen.queryByRole('radio')).toBeNull();
});

it('shows the actual trial deadline and when early billing starts', () => {
  mock.ios.mockReturnValue(false);
  render(<Paywall {...props} subscription={{ ...plan, status: 'trialing', trial_end: '2030-04-15T16:30:00Z',
    payment_source: null, stripe_subscription_id: null }} />);
  expect(screen.getByText(/Free until .*2030.*won’t be charged automatically/)).toBeVisible();
  expect(screen.getByText(/billing starts today/)).toBeVisible();
});

it('keeps restore accessible if prices fail and only offers products returned on retry', async () => {
  mock.ios.mockReturnValue(true);
  mock.available.mockReturnValue(true);
  mock.prices.mockRejectedValueOnce(Error()).mockResolvedValueOnce({ monthly: '£2.99' });
  mock.buy.mockResolvedValueOnce({ status: 'expired' });
  render(<Paywall {...props} />);
  await screen.findByText('Couldn’t load App Store prices.');
  expect(button('Restore purchases')).toBeEnabled();
  expect(screen.queryByRole('radio')).toBeNull();
  fireEvent.click(button('Try again'));
  expect(await screen.findByRole('radio', { name: /Monthly/ })).toBeChecked();
  expect(screen.queryByRole('radio', { name: /Yearly/ })).toBeNull();
  fireEvent.click(button('Subscribe'));
  expect(await screen.findByText(/No active subscription was confirmed/)).toBeVisible();
  expect(mock.buy).toHaveBeenCalledWith('monthly');
  expect(props.onAccessGranted).not.toHaveBeenCalled();
});

it('offers guidance for an empty restore without claiming success', async () => {
  mock.ios.mockReturnValue(true);
  mock.available.mockReturnValue(true);
  mock.prices.mockResolvedValueOnce({ yearly: '£21.99' });
  mock.restore.mockResolvedValueOnce({ restored: 0 });
  render(<Paywall {...props} />);
  fireEvent.click(button('Restore purchases'));
  expect(await screen.findByText(/No active purchases found/)).toBeVisible();
  expect(props.onAccessGranted).not.toHaveBeenCalled();
});

it('keeps Apple restore available while renewal is unconfirmed', async () => {
  mock.ios.mockReturnValue(true);
  mock.available.mockReturnValue(true);
  mock.restore.mockResolvedValueOnce({ restored: 1 });
  render(<Paywall {...props} onClose={undefined} trialDaysLeft={0} subscription={{
    ...plan, payment_source: 'apple_iap', current_period_end: '2020-01-01T00:00:00Z',
  }} />);
  expect(mock.prices).not.toHaveBeenCalled();
  expect(screen.queryByText('Subscribe')).toBeNull();
  fireEvent.click(button('Restore purchases'));
  await waitFor(() => expect(props.onAccessGranted).toHaveBeenCalledOnce());
});

it('explains a pending Apple approval without encouraging a duplicate purchase', async () => {
  mock.ios.mockReturnValue(true);
  mock.available.mockReturnValue(true);
  mock.prices.mockResolvedValueOnce({ yearly: '$24' });
  mock.buy.mockRejectedValueOnce(new Error('Transaction pending'));
  render(<Paywall {...props} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Subscribe' }));
  expect(await screen.findByRole('button', { name: 'Awaiting approval' })).toBeDisabled();
  expect(button('Restore purchases')).toBeEnabled();
  expect(props.onAccessGranted).not.toHaveBeenCalled();
});

it('switches an open trial at midnight Pacific and keeps the selected plan', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2027-03-01T07:59:59.999Z'));
  mock.ios.mockReturnValue(false);
  render(<Paywall {...props} />);
  expect(screen.getByText('Founding member pricing')).toBeVisible();
  expect(screen.getByText('Save $12 a year')).toBeVisible();
  fireEvent.click(screen.getByRole('radio', { name: /Monthly/ }));
  act(() => vi.advanceTimersByTime(1));
  expect(screen.queryByText('Founding member pricing')).toBeNull();
  expect(screen.getByText('$5 / month')).toBeVisible();
  expect(screen.getByText('$39 / year')).toBeVisible();
  expect(screen.getByText('Save $21 a year')).toBeVisible();
  expect(screen.getByRole('radio', { name: /Monthly/ })).toBeChecked();
  expect(mock.getSession).not.toHaveBeenCalled();
});

it('keeps the verified founding contract visible after the deadline', () => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-04-01T08:00:00Z'));
  mock.ios.mockReturnValue(false);
  render(<Paywall {...props} subscription={{...plan, billing_environment: 'live', billing_rate: 'founding'}} />);
  expect(screen.getByText(/Founding member · \$24\/year/)).toBeVisible();
  expect(screen.queryByText(/39/)).toBeNull();
  expect(button('Manage subscription')).toBeVisible();
});
