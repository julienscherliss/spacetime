import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ products: vi.fn(), listener: vi.fn(), session: vi.fn(), buy: vi.fn(), sync: vi.fn(), purchases: vi.fn(), fetch: vi.fn() }));
vi.mock('@capacitor/core', () => ({ Capacitor: {
  isNativePlatform: () => true, getPlatform: () => 'ios', isPluginAvailable: () => true,
} }));
vi.mock('@capgo/native-purchases', () => ({ NativePurchases: {
  getProducts: mocks.products, addListener: mocks.listener, purchaseProduct: mocks.buy, restorePurchases: mocks.sync, getPurchases: mocks.purchases,
}, PURCHASE_TYPE: { SUBS: 'subs' } }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: {
  getSession: mocks.session, getUser: async () => ({ data: { user: { id: 'first' } } }),
} } }));
import { loadApplePrices, restorePurchases, startTransactionListener, purchasePlan } from '@/utils/iapClient';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({ data: { session: { user: { id: 'first' }, access_token: 'test-session' } } });
  vi.stubGlobal('fetch', mocks.fetch);
  mocks.sync.mockResolvedValue(undefined);
  mocks.purchases.mockResolvedValue({ purchases: [{ jwsRepresentation: 'signed-test' }] });
  mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true, status: 'active' }) });
});

it('recovers a sync failure only after backend verification of a current entitlement', async () => {
  mocks.sync.mockRejectedValue(new Error('Unable to Complete Request'));
  await expect(restorePurchases()).resolves.toEqual({ restored: 1 });
  expect(mocks.purchases).toHaveBeenCalledWith({ onlyCurrentEntitlements: true });
  expect(JSON.parse(mocks.fetch.mock.calls[0][1].body)).toEqual({ signedTransaction: 'signed-test' });
});

it('preserves the Apple failure if there is no recoverable current purchase', async () => {
  const error = new Error('Unable to Complete Request');
  mocks.sync.mockRejectedValue(error);
  mocks.purchases.mockResolvedValue({ purchases: [] });
  await expect(restorePurchases()).rejects.toBe(error);
  expect(mocks.fetch).not.toHaveBeenCalled();
});

it('respects cancellation without looking up or restoring purchases', async () => {
  const error = { message: 'User cancelled' };
  mocks.sync.mockRejectedValue(error);
  await expect(restorePurchases()).rejects.toBe(error);
  expect(mocks.purchases).not.toHaveBeenCalled();
});

it('does not call an expired transaction a restored subscription', async () => {
  mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true, status: 'expired' }) });
  await expect(restorePurchases()).resolves.toEqual({ restored: 0 });
});

it('surfaces verifier rejection instead of silently reporting no purchases', async () => {
  mocks.fetch.mockResolvedValue({ ok: false, json: async () => ({ error: 'Invalid signature' }) });
  await expect(restorePurchases()).rejects.toThrow('Invalid signature');
});

it('never sends a legacy receipt as a signed restore transaction', async () => {
  mocks.purchases.mockResolvedValue({ purchases: [{ receipt: 'legacy-receipt' }] });
  await expect(restorePurchases()).resolves.toEqual({ restored: 0 });
  expect(mocks.fetch).not.toHaveBeenCalled();
});

it('restores a verified cancellation that still has paid time remaining', async () => {
  mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true, status: 'cancelling' }) });
  await expect(restorePurchases()).resolves.toEqual({ restored: 1 });
});

it('queries both StoreKit plans and uses the matching storefront price without guessing missing products', async () => {
  mocks.products.mockResolvedValueOnce({ products: [
    { identifier: 'another_product', priceString: '$0' },
    { identifier: 'spacetime_yearly', priceString: '24,99 €' },
    { identifier: 'spacetime_monthly', priceString: ' ' },
  ] });
  await expect(loadApplePrices()).resolves.toEqual({ yearly: '24,99 €' });
  expect(mocks.products).toHaveBeenCalledWith({
    productIdentifiers: ['spacetime_monthly', 'spacetime_yearly'], productType: 'subs',
  });
  expect(mocks.fetch).not.toHaveBeenCalled();
});

it('verifies a deferred StoreKit approval only for the signed-in owner and stops on teardown', async () => {
  const refresh = vi.fn(async () => {});
  const remove = vi.fn();
  mocks.listener.mockResolvedValue({ remove });
  const stop = startTransactionListener('first', refresh);
  const [event, receive] = mocks.listener.mock.calls[0];
  expect(event).toBe('transactionUpdated');
  const tx = { productIdentifier: 'spacetime_yearly', jwsRepresentation: 'signed', transactionId: '1' };
  await receive(tx);
  await receive({ ...tx, appAccountToken: 'other' });
  await receive({ ...tx, appAccountToken: 'first', productIdentifier: 'unknown' });
  expect(mocks.fetch).not.toHaveBeenCalled();
  const approval = { ...tx, appAccountToken: 'FIRST' };
  await Promise.all([receive(approval), receive(approval)]);
  expect(mocks.fetch).toHaveBeenCalledOnce();
  expect(refresh).toHaveBeenCalledOnce();
  stop();
  await receive(approval);
  expect(remove).toHaveBeenCalledOnce();
  expect(mocks.fetch).toHaveBeenCalledOnce();
});

it('does not submit an Apple purchase to a new account after the purchase sheet closes', async () => {
  mocks.buy.mockResolvedValue({ jwsRepresentation: 'signed' });
  mocks.session.mockResolvedValue({ data: { session: { user: { id: 'other' } } } });
  await expect(purchasePlan('monthly')).rejects.toThrow(/account/);
  expect(mocks.fetch).not.toHaveBeenCalled();
});

it('refuses to claim a restore if the session switches while Apple is open', async () => {
  mocks.session.mockResolvedValueOnce({ data: { session: { user: { id: 'other' } } } });
  await expect(restorePurchases()).rejects.toThrow(/account/);
  expect(mocks.fetch).not.toHaveBeenCalled();
});

it('never sends an old-style receipt as a signed purchase', async () => {
  mocks.buy.mockResolvedValue({ receipt: 'legacy' });
  await expect(purchasePlan('yearly')).rejects.toThrow(/signed transaction/);
  expect(mocks.fetch).not.toHaveBeenCalled();
});
