import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Billing modes (src/lib/billing/mode.ts). The default is read-only: every
 * billing write is refused before any request is made, and scheduling is
 * untouched. Legacy is reached only when the build asks for it. In ledger mode
 * the original invoice tables are closed, so nothing falls through to them.
 */

const calls: string[] = [];
const updates: unknown[] = [];
const chain = (table: string) => {
  const q: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'order', 'single', 'maybeSingle', 'update', 'delete', 'upsert', 'insert', 'range', 'is', 'or']) {
    q[m] = (..._args: unknown[]) => { calls.push(`${table}.${m}`); if (m === 'update') updates.push(_args[0]); return q; };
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

beforeEach(() => { calls.length = 0; updates.length = 0; vi.resetModules(); });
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

  it('opens only client setup when explicitly enabled, not existing pricing or invoices', async () => {
    vi.stubEnv('VITE_BILLING_CLIENT_SETUP', 'enabled');
    const { billing, clients, style, mode } = await load();
    expect(mode.billingMode()).toBe('read-only');
    expect(mode.clientSetupAllowed()).toBe(true);
    await clients.getState().createClient({ name: 'New client' });
    await clients.getState().updateClient('c1', { email: 'hello@example.test' });
    expect(calls).toContain('clients.insert');
    expect(calls).toContain('clients.update');
    calls.length = 0;
    await clients.getState().updateClient('c1', { archived: true });
    await clients.getState().deleteClient('c1');
    await billing.getState().upsertSettings('old', { hourlyRate: 900 });
    await billing.getState().removeSettings('old');
    await billing.getState().createInvoice(invoiceInput);
    await billing.getState().setInvoiceStatus('i1', 'paid');
    await style.getState().save({ businessName: 'changed' });
    expect(calls).toEqual([]);
  });

  it('permits pricing and contact changes in editing mode but rejects invoice writes', async () => {
    vi.stubEnv('VITE_BILLING_MODE', 'editing');
    const { billing, mode } = await load();
    expect(mode.billingMode()).toBe('editing');
    expect(mode.billingWriteBlocked()).toBeNull();
    expect(mode.invoiceWritesAllowed()).toBe(false);
    expect(await billing.getState().createInvoice(invoiceInput)).toBeNull();
    await billing.getState().setInvoiceStatus('i1', 'paid');
    await billing.getState().updateInvoice('i1', { notes: 'x' });
    await billing.getState().deleteInvoice('i1');
    expect(calls).toEqual([]);
    await billing.getState().upsertSettings('coast', { hourlyRate: 80 });
    expect(calls.some(c => c.startsWith('tag_billing_settings.'))).toBe(true);
  });

  it('assigns an existing project using only owner columns, not price or invoice writes', async () => {
    vi.stubEnv('VITE_BILLING_CLIENT_SETUP', 'enabled');
    const { billing, clients } = await load();
    const { useLibraryStore } = await import('@/store/libraryStore');
    clients.setState({ loaded: true, clients: [{ id: 'c1', name: 'Alder', email: '', address: '', notes: '', archived: false, createdAt: '', updatedAt: '' }] });
    useLibraryStore.setState({ categories: [{ value: 'old', label: 'Old' }] });
    billing.setState({ ownerId: 'u1', settings: [{ id: 'p1', tagValue: 'old', billable: true, parentOnly: false, rateType: 'hourly', hourlyRate: 125, flatRate: 0, flatItems: [], clientName: '', clientId: null, currency: 'USD' }] });
    const result = await billing.getState().setupClientProject({ tagValue: 'old', clientId: 'c1', mode: 'project' });
    expect(result).toEqual({ ok: false, error: 'stub' });
    expect(updates).toEqual([{ client_id: 'c1', client_name: 'Alder' }]);
    expect(calls.every(c => c.startsWith('tag_billing_settings.'))).toBe(true);
    expect(billing.getState().settings[0].hourlyRate).toBe(125);
    expect(billing.getState().settings[0].clientId).toBeNull();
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
