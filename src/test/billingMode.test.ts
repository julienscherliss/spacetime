import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Billing modes (src/lib/billing/mode.ts). The default is read-only: every
 * billing write is refused before any request is made, and scheduling is
 * untouched. Legacy is reached only when the build asks for it. In ledger mode
 * the original invoice tables are closed, so nothing falls through to them.
 */

const calls: string[] = [];
const chain = (table: string) => {
  const q: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'order', 'single', 'maybeSingle', 'update', 'delete', 'upsert', 'insert', 'range']) {
    q[m] = (..._args: unknown[]) => { calls.push(`${table}.${m}`); return q; };
  }
  (q as { then: unknown }).then = (resolve: (v: unknown) => void) => resolve({ data: null, error: { message: 'stub' } });
  return q;
};
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }), onAuthStateChange: vi.fn() },
    from: (table: string) => chain(table),
  },
}));

beforeEach(() => { calls.length = 0; vi.resetModules(); });
afterEach(() => vi.unstubAllEnvs());

async function load() {
  const billing = await import('@/store/billingStore');
  const clients = await import('@/store/clientStore');
  const style = await import('@/store/invoiceStyleStore');
  const mode = await import('@/lib/billing/mode');
  billing.useBillingStore.setState({ loaded: true, loadError: null, settings: [], invoices: [] });
  return { billing: billing.useBillingStore, clients: clients.useClientStore, style: style.useInvoiceStyleStore, mode };
}

const invoiceInput = { clientName: 'Alder Films', clientId: null, currency: 'USD', notes: '', rangeStart: null, rangeEnd: null, items: [] };

describe('billing mode', () => {
  it('is read-only by default and refuses every billing write before any request', async () => {
    const { billing, clients, style, mode } = await load();
    expect(mode.billingMode()).toBe('read-only');
    expect(await billing.getState().upsertSettings('coast', { hourlyRate: 80 })).toEqual({ ok: false, error: mode.READ_ONLY_REASON });
    expect(await billing.getState().removeSettings('coast')).toEqual({ ok: false, error: mode.READ_ONLY_REASON });
    expect(await billing.getState().createInvoice(invoiceInput)).toBeNull();
    await billing.getState().setInvoiceStatus('i1', 'paid');
    await billing.getState().updateInvoice('i1', { notes: 'x' });
    await billing.getState().deleteInvoice('i1');
    expect(await clients.getState().createClient({ name: 'New client' })).toBeNull();
    await clients.getState().updateClient('c1', { name: 'Renamed' });
    await clients.getState().deleteClient('c1');
    await style.getState().save({ businessName: 'Changed' });
    expect(calls).toEqual([]);
  });

  it('treats an unknown or ledger request without a working ledger as read-only', async () => {
    vi.stubEnv('VITE_BILLING_MODE', 'ledger');
    const { mode } = await load();
    expect(mode.billingMode()).toBe('read-only');
    vi.stubEnv('VITE_BILLING_MODE', 'yes please');
    expect(mode.billingMode()).toBe('read-only');
  });

  it('reaches the original tables only when the build asks for legacy', async () => {
    vi.stubEnv('VITE_BILLING_MODE', 'legacy');
    const { billing, mode } = await load();
    expect(mode.billingMode()).toBe('legacy');
    await billing.getState().upsertSettings('coast', { hourlyRate: 80 });
    expect(calls.some(c => c.startsWith('tag_billing_settings.'))).toBe(true);
  });

  it('closes the original invoice tables when the ledger is in use', async () => {
    const { billing, mode } = await load();
    mode.setBillingModeOverride('ledger');
    expect(mode.legacyInvoiceWriteBlocked()).toBe(mode.LEGACY_INVOICE_CLOSED);
    expect(await billing.getState().createInvoice(invoiceInput)).toBeNull();
    expect(calls.filter(c => c.startsWith('invoices.') || c.startsWith('invoice_items.'))).toEqual([]);
    // Pricing still saves in ledger mode.
    expect(mode.billingWriteBlocked()).toBeNull();
    mode.setBillingModeOverride(null);
  });
});
