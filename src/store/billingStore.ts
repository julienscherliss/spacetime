import { create } from 'zustand';
import { supabase } from '@/integrations/supabase/client';
import { billingWriteBlocked, legacyInvoiceWriteBlocked, clientSetupAllowed } from '@/lib/billing/mode';
import { currentAccountEpoch, nextAccountEpoch } from '@/lib/accountEpoch';
import { validateClientProjectSetup, type ClientProjectInput } from '@/lib/billing/clientProjectSetup';
import type { Tables } from '@/integrations/supabase/types';

export type RateType = 'hourly' | 'flat';
/** Older invoices are 'invoiced' or 'paid'; drafts and voids come with task-level allocations. */
export type InvoiceStatus = 'draft' | 'invoiced' | 'paid' | 'void';

export interface FlatLineItem {
  /** Stable charge id, so a billed charge is never billed again by position. */
  id?: string;
  description: string;
  /** Price per unit. */
  amount: number;
  /** Billable quantity; a typed 0 stays 0. Missing means 1 (older rows). */
  quantity?: number;
  /** day, rental, item, fee or hour. */
  unit?: string;
  /** When it was marked ready to invoice; null until then. Missing on older charges (ready). */
  readyAt?: string | null;
}

/** Σ quantity × unit price, in the currency's decimals (stored as flat_rate for older readers). */
export function flatItemsTotal(items: FlatLineItem[]) {
  const cents = items.reduce((sum, it) => {
    const qty = it.quantity === undefined || it.quantity === null ? 1 : Math.max(0, Number(it.quantity) || 0);
    return sum + Math.round((Number(it.amount) || 0) * 100) * Math.round(qty * 100) / 100;
  }, 0);
  return Math.round(cents) / 100;
}

function newChargeId() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `charge-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export interface TagBillingSettings {
  id: string;
  /** Existing database timestamps used for the Clients activity list. */
  createdAt?: string;
  updatedAt?: string;
  tagValue: string;
  billable: boolean;
  /**
   * When true, this tag itself is NOT billable, but its presence acts as an
   * inheritance anchor: any subtag created beneath it is treated as billable
   * and prompts for a rate on creation.
   */
  parentOnly: boolean;
  rateType: RateType;
  hourlyRate: number;
  flatRate: number;
  flatItems: FlatLineItem[];
  clientName: string;
  clientId: string | null;
  currency: string;
}

export interface InvoiceItem {
  id: string;
  invoiceId: string;
  tagValue: string;
  description: string;
  rateType: RateType;
  hours: number;
  rate: number;
  amount: number;
  /** day, rental, item, fee or hour; absent on older lines. */
  unit?: string;
}

export interface EarlierBalanceRecord {
  id: string;
  balanceKey: string;
  settingsId: string;
  projectTag: string;
  currency: string;
  cutoff: string;
  minutes: number;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  clientName: string;
  clientId: string | null;
  status: InvoiceStatus;
  currency: string;
  subtotal: number;
  total: number;
  notes: string;
  rangeStart: string | null;
  rangeEnd: string | null;
  issuedAt: string;
  paidAt: string | null;
  items: InvoiceItem[];
  /** Stored schema version: 1 for pre-ledger invoices, 2 for ledger invoices. */
  ledgerVersion?: 1 | 2;
  /** Exact task minutes this invoice claims. Absent on invoices saved before allocations existed. */
  allocations?: { taskId: string; minutes: number }[];
  /** Fixed charges this invoice claims, by stable charge id. */
  chargeAllocations?: { chargeId: string; quantity: number }[];
  /** Time this invoice claims from a project's earlier balance (no task links), by the balance's key. */
  openingAllocations?: { key: string; minutes: number }[];
  /** yyyy-MM-dd; absent on older invoices, which are never called overdue. */
  dueDate?: string | null;
  /** Explicitly confirmed delivery to the client. */
  sentAt?: string | null;
  payments?: import('@/lib/billing/lifecycle').PaymentRecord[];
  /** What was issued, frozen: rendering never reads live client or style data. */
  snapshot?: InvoiceSnapshot;
  /** Saved draft revision, for stale-edit detection. */
  revision?: number;
  /** A saved draft's own lines, so resuming restores exactly what was saved. */
  draftLines?: import('@/lib/billing/draft').DraftLine[];
}

export interface InvoiceSnapshot {
  issueDate: string;
  clientName: string;
  clientEmail: string;
  clientAddress: string;
  /** Sender details, payment instructions, terms, template and its version. */
  style: import('@/store/invoiceStyleStore').InvoiceStyle;
  templateVersion: number;
  /** Projects as named when issued, so the invoice keeps its sections if tags are renamed later. */
  groups?: { tag: string; label: string }[];
}

export type WriteResult = { ok: true } | { ok: false; error: string };

interface BillingState {
  settings: TagBillingSettings[];
  invoices: Invoice[];
  earlierBalances: EarlierBalanceRecord[];
  /** True when the hosted ledger schema + enrollment is active for this account. */
  ledgerAvailable: boolean;
  /** True only after settings, invoices and every invoice line loaded successfully. */
  loaded: boolean;
  loading: boolean;
  /** Set when a read failed: the account must not look empty, and issuing is blocked. */
  loadError: string | null;
  /** The account the loaded data belongs to. */
  ownerId: string | null;
  load: (opts?: { force?: boolean }) => Promise<void>;
  /** Forget everything account-specific (sign-out or a different account). */
  reset: () => void;
  upsertSettings: (tagValue: string, patch: Partial<Omit<TagBillingSettings, 'id' | 'tagValue'>>) => Promise<WriteResult>;
  /** Limited setup path, never writes invoice history or existing prices. */
  setupClientProject: (input: ClientProjectInput) => Promise<WriteResult>;
  /** Remove a tag's own settings, so its time is included in the nearest project again. */
  removeSettings: (tagValue: string) => Promise<WriteResult>;
  getSettings: (tagValue: string) => TagBillingSettings | undefined;
  createInvoice: (invoice: {
    clientName: string;
    clientId: string | null;
    currency: string;
    notes: string;
    rangeStart: string | null;
    rangeEnd: string | null;
    items: Array<Omit<InvoiceItem, 'id' | 'invoiceId'>>;
    invoiceNumber?: string;
  }) => Promise<Invoice | null>;
  setInvoiceStatus: (invoiceId: string, status: InvoiceStatus) => Promise<void>;
  deleteInvoice: (invoiceId: string) => Promise<void>;
  updateInvoice: (invoiceId: string, patch: {
    invoiceNumber?: string;
    clientName?: string;
    clientId?: string | null;
    currency?: string;
    notes?: string;
    rangeStart?: string | null;
    rangeEnd?: string | null;
    items?: Array<Omit<InvoiceItem, 'id' | 'invoiceId'>>;
  }) => Promise<void>;
  /** Suggest the next sequential invoice number for a client. Prefer clientId; falls back to clientName. */
  nextInvoiceNumber: (opts?: { clientId?: string | null; clientName?: string }) => string;
}

type SettingsRow = Tables<'tag_billing_settings'>;
type InvoiceRow = Pick<Tables<'invoices'>, 'id'> & Partial<Tables<'invoices'>> & {
  ledger_version?: number | null;
  due_date?: string | null;
  issue_date?: string | null;
  sent_at?: string | null;
  snapshot?: unknown;
};
type ItemRow = Tables<'invoice_items'> & {
  position?: number | null;
  unit?: string | null;
};
interface RawFlatItem { id?: unknown; description?: unknown; amount?: unknown; quantity?: unknown; unit?: unknown; readyAt?: unknown }
interface RawWorkAlloc { invoice_id?: string | null; draft_id?: string | null; task_id: string; minutes: number; state: string }
interface RawChargeAlloc { invoice_id?: string | null; draft_id?: string | null; charge_id: string; quantity: number; state: string }
interface RawBalanceAlloc { invoice_id?: string | null; draft_id?: string | null; balance_id: string; minutes: number; state: string }
interface RawPaymentRow {
  id: string; invoice_id: string; amount: number; currency: string; received_on: string;
  reference?: string | null; reverses?: string | null; reason?: string | null; created_at: string;
}
interface RawDraftRow {
  id: string; client_id: string | null; client_name: string; client_key: string; currency: string;
  revision: number; lines: unknown; notes: string; created_at: string; updated_at: string;
}
interface RawEarlierBalanceRow {
  id: string; balance_key: string; settings_id: string; project_tag: string; currency: string; cutoff: string; minutes: number;
}

function rowToSettings(r: SettingsRow): TagBillingSettings {
  const rawItems: RawFlatItem[] = Array.isArray(r.flat_items) ? (r.flat_items as RawFlatItem[]) : [];
  const flatItems: FlatLineItem[] = rawItems
    .map((it, i) => {
      const qty = it?.quantity === null || it?.quantity === undefined ? 1 : Number(it.quantity);
      return {
        // Older rows have no id; their position is their identity until next saved.
        id: typeof it?.id === 'string' && it.id ? it.id : `${r.id}:charge:${i}`,
        description: String(it?.description ?? ''),
        amount: Number(it?.amount) || 0,
        // A typed zero stays zero; only a missing quantity means one.
        quantity: Number.isFinite(qty) && qty > 0 ? qty : 0,
        unit: typeof it?.unit === 'string' ? it.unit : undefined,
        // null: booked but not ready to invoice. Missing: an older charge, ready as before.
        ...(it && 'readyAt' in it ? { readyAt: typeof it.readyAt === 'string' && it.readyAt ? it.readyAt : null } : {}),
      };
    });
  return {
    id: r.id,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    tagValue: r.tag_value,
    billable: !!r.billable,
    parentOnly: !!r.parent_only,
    rateType: r.rate_type as RateType,
    hourlyRate: Number(r.hourly_rate),
    flatRate: Number(r.flat_rate),
    flatItems,
    clientName: r.client_name || '',
    clientId: r.client_id || null,
    currency: r.currency || 'USD',
  };
}

function rowToInvoice(
  r: InvoiceRow,
  items: ItemRow[],
  extras?: {
    payments?: RawPaymentRow[];
    workAllocations?: RawWorkAlloc[];
    chargeAllocations?: RawChargeAlloc[];
    balanceAllocations?: RawBalanceAlloc[];
    balanceKeyById?: Map<string, string>;
  },
): Invoice {
  const currency = r.currency || 'USD';
  const ledgerVersion = r.ledger_version === 2 ? 2 : r.ledger_version === 1 ? 1 : undefined;
  const sortedItems = items
    .filter(it => it.invoice_id === r.id)
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')));
  const invPayments = (extras?.payments ?? [])
    .filter(p => p.invoice_id === r.id)
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map(p => ({
      id: p.id,
      invoiceId: p.invoice_id,
      amountMinor: Math.round((Number(p.amount) || 0) * (currency === 'JPY' ? 1 : 100)),
      currency: p.currency || currency,
      receivedOn: p.received_on,
      ...(p.reference ? { reference: p.reference } : {}),
      ...(p.reverses ? { reverses: p.reverses } : {}),
      ...(p.reason ? { reason: p.reason } : {}),
      createdAt: p.created_at,
    }));
  const isV2 = ledgerVersion === 2;
  const workAllocs = isV2
    ? (extras?.workAllocations ?? []).filter(a => a.invoice_id === r.id && a.state !== 'released')
      .map(a => ({ taskId: a.task_id, minutes: Number(a.minutes) || 0 }))
    : undefined;
  const chargeAllocs = isV2
    ? (extras?.chargeAllocations ?? []).filter(a => a.invoice_id === r.id && a.state !== 'released')
      .map(a => ({ chargeId: a.charge_id, quantity: Number(a.quantity) || 0 }))
    : undefined;
  const openingAllocs = isV2
    ? (extras?.balanceAllocations ?? []).filter(a => a.invoice_id === r.id && a.state !== 'released')
      .map(a => ({ key: extras?.balanceKeyById?.get(a.balance_id) ?? '', minutes: Number(a.minutes) || 0 }))
      .filter(a => a.key && a.minutes > 0)
    : undefined;

  return {
    id: r.id,
    invoiceNumber: r.invoice_number,
    clientName: r.client_name || '',
    clientId: r.client_id || null,
    status: r.status as InvoiceStatus,
    currency,
    subtotal: Number(r.subtotal),
    total: Number(r.total),
    notes: r.notes || '',
    rangeStart: r.range_start,
    rangeEnd: r.range_end,
    issuedAt: r.issued_at || (r.issue_date ? `${r.issue_date}T12:00:00.000Z` : ''),
    paidAt: r.paid_at,
    ...(ledgerVersion ? { ledgerVersion } : {}),
    ...(r.due_date !== undefined ? { dueDate: r.due_date } : {}),
    ...(r.sent_at !== undefined ? { sentAt: r.sent_at } : {}),
    ...(r.snapshot ? { snapshot: r.snapshot as InvoiceSnapshot } : {}),
    ...(invPayments.length > 0 || isV2 ? { payments: invPayments } : {}),
    ...(isV2 ? { allocations: workAllocs, chargeAllocations: chargeAllocs, ...(openingAllocs?.length ? { openingAllocations: openingAllocs } : {}) } : {}),
    items: sortedItems.map(it => ({
      id: it.id,
      invoiceId: it.invoice_id,
      tagValue: it.tag_value,
      description: it.description || '',
      rateType: it.rate_type as RateType,
      hours: Number(it.hours),
      rate: Number(it.rate),
      amount: Number(it.amount),
      ...(it.unit ? { unit: it.unit } : {}),
    })),
  };
}

let loadSeq = 0;

function isTestOrSampleMode() {
  return import.meta.env.MODE === 'sample' || import.meta.env.MODE === 'test';
}

export const useBillingStore = create<BillingState>((set, get) => ({
  settings: [],
  invoices: [],
  earlierBalances: [],
  ledgerAvailable: false,
  loaded: false,
  loading: false,
  loadError: null,
  ownerId: null,

  reset: () => {
    set({ settings: [], invoices: [], earlierBalances: [], ledgerAvailable: false, loaded: false, loading: false, loadError: null, ownerId: null });
    if (!isTestOrSampleMode()) {
      void Promise.all([import('@/lib/billing/repository'), import('@/store/earlierWorkStore')])
        .then(([repoMod, earlierMod]) => {
          repoMod.setBillingRepository(repoMod.unavailableRepository);
          earlierMod.useEarlierWorkStore.setState({ sourceSchema: 'pre-ledger' });
        })
        .catch(() => {});
    }
  },

  load: async (opts) => {
    if (!opts?.force && get().loading) return;
    const mySeq = ++loadSeq;
    // A response for an account that is no longer signed in is dropped (see accountEpoch).
    const epoch = currentAccountEpoch();
    set({ loading: true, loadError: null });
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (epoch !== currentAccountEpoch() || mySeq !== loadSeq) return;
      if (!user) { set({ settings: [], invoices: [], earlierBalances: [], ledgerAvailable: false, loading: false, loaded: true, ownerId: null }); return; }
      // Never show one account's billing to another.
      if (get().ownerId && get().ownerId !== user.id) set({ settings: [], invoices: [], earlierBalances: [], ledgerAvailable: false });

      let ledgerEnabled = false;
      if (typeof (supabase as { rpc?: unknown }).rpc === 'function') {
        const rpcRes = await supabase.rpc('billing_ledger_enabled' as never);
        if (!rpcRes.error && rpcRes.data === true) ledgerEnabled = true;
      }
      if (epoch !== currentAccountEpoch() || mySeq !== loadSeq) return;

      const [settingsRows, invoiceRows, itemRows] = await Promise.all([
        fetchAll('tag_billing_settings', user.id, 'created_at'),
        fetchAll('invoices', user.id, 'issued_at'),
        fetchAll('invoice_items', user.id, 'created_at'),
      ]);
      if (epoch !== currentAccountEpoch() || mySeq !== loadSeq) return;

      let drafts: Invoice[] = [];
      let earlierBalances: EarlierBalanceRecord[] = [];
      let extras: Parameters<typeof rowToInvoice>[2] | undefined;

      if (ledgerEnabled) {
        const [draftRows, paymentRows, workAllocRows, chargeAllocRows, balanceAllocRows, earlierBalanceRows] = await Promise.all([
          fetchAll('invoice_drafts', user.id, 'updated_at'),
          fetchAll('invoice_payments', user.id, 'created_at'),
          fetchAll('invoice_work_allocations', user.id, 'created_at'),
          fetchAll('invoice_charge_allocations', user.id, 'created_at'),
          fetchAll('invoice_balance_allocations', user.id, 'created_at'),
          fetchAll('billing_earlier_balances', user.id, 'established_at'),
        ]);
        if (epoch !== currentAccountEpoch() || mySeq !== loadSeq) return;

        const [{ draftItems }, { draftTotal }, { fromMinor }, { parseServerDraftLines }] = await Promise.all([
          import('@/lib/billing/repository'),
          import('@/lib/billing/draft'),
          import('@/lib/billing/money'),
          import('@/lib/billing/supabaseRepository'),
        ]);
        if (epoch !== currentAccountEpoch() || mySeq !== loadSeq) return;

        earlierBalances = (earlierBalanceRows as RawEarlierBalanceRow[]).map(b => ({
          id: b.id,
          balanceKey: b.balance_key,
          settingsId: b.settings_id,
          projectTag: b.project_tag,
          currency: b.currency,
          cutoff: b.cutoff,
          minutes: Number(b.minutes) || 0,
        }));
        const balanceKeyById = new Map(earlierBalances.map(b => [b.id, b.balanceKey]));
        extras = {
          payments: paymentRows as RawPaymentRow[],
          workAllocations: workAllocRows as RawWorkAlloc[],
          chargeAllocations: chargeAllocRows as RawChargeAlloc[],
          balanceAllocations: balanceAllocRows as RawBalanceAlloc[],
          balanceKeyById,
        };

        drafts = (draftRows as RawDraftRow[]).map(d => {
          const lines = parseServerDraftLines(d.lines, d.currency);
          const draftObj = { id: d.id, revision: d.revision, clientKey: d.client_key, clientId: d.client_id, clientName: d.client_name, currency: d.currency, lines };
          const total = fromMinor(draftTotal(draftObj), d.currency);
          const workReserved = (workAllocRows as RawWorkAlloc[])
            .filter(a => a.draft_id === d.id && a.state === 'reserved')
            .map(a => ({ taskId: a.task_id, minutes: Number(a.minutes) || 0 }));
          const chargeReserved = (chargeAllocRows as RawChargeAlloc[])
            .filter(a => a.draft_id === d.id && a.state === 'reserved')
            .map(a => ({ chargeId: a.charge_id, quantity: Number(a.quantity) || 0 }));
          const openingReserved = (balanceAllocRows as RawBalanceAlloc[])
            .filter(a => a.draft_id === d.id && a.state === 'reserved')
            .map(a => ({ key: balanceKeyById.get(a.balance_id) ?? '', minutes: Number(a.minutes) || 0 }))
            .filter(a => a.key && a.minutes > 0);
          return {
            id: d.id,
            invoiceNumber: '',
            clientName: d.client_name || '',
            clientId: d.client_id || null,
            status: 'draft' as const,
            currency: d.currency || 'USD',
            subtotal: total,
            total,
            notes: d.notes || '',
            rangeStart: null,
            rangeEnd: null,
            issuedAt: d.updated_at || d.created_at,
            paidAt: null,
            items: draftItems(draftObj, d.id),
            allocations: workReserved,
            chargeAllocations: chargeReserved,
            ...(openingReserved.length ? { openingAllocations: openingReserved } : {}),
            revision: d.revision,
            draftLines: lines,
          };
        });
      }

      const issued = invoiceRows.map(r => rowToInvoice(r, itemRows, extras))
        .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
      const invoices = [...drafts, ...issued];

      const { useEarlierWorkStore } = await import('@/store/earlierWorkStore');
      if (epoch !== currentAccountEpoch() || mySeq !== loadSeq) return;
      useEarlierWorkStore.setState({ sourceSchema: ledgerEnabled ? 'ledger' : 'pre-ledger' });
      if (!isTestOrSampleMode()) {
        const [{ createSupabaseRepository }, repoMod] = await Promise.all([
          import('@/lib/billing/supabaseRepository'),
          import('@/lib/billing/repository'),
        ]);
        if (epoch !== currentAccountEpoch() || mySeq !== loadSeq) return;
        repoMod.setBillingRepository(ledgerEnabled ? createSupabaseRepository() : repoMod.unavailableRepository);
      }

      set({
        settings: settingsRows.map(rowToSettings),
        invoices,
        earlierBalances,
        ledgerAvailable: ledgerEnabled,
        loaded: true,
        loading: false,
        loadError: null,
        ownerId: user.id,
      });
    } catch (e) {
      if (epoch !== currentAccountEpoch() || mySeq !== loadSeq) return;
      // Keep whatever was shown before, but say the history is incomplete.
      set({ loading: false, loaded: false, loadError: e instanceof Error ? e.message : 'Billing could not load.' });
    }
  },

  getSettings: (tagValue) => get().settings.find(s => s.tagValue === tagValue),

  upsertSettings: async (tagValue, patch) => {
    // Billing writes follow this build's billing mode (src/lib/billing/mode.ts).
    const blocked = billingWriteBlocked();
    if (blocked) return { ok: false, error: blocked };
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: 'Sign in to change billing.' };
    const existing = get().settings.find(s => s.tagValue === tagValue);
    // Every charge keeps a stable id; flat_rate stays Σ quantity × price for older readers.
    const nextFlatItems = (patch.flatItems ?? existing?.flatItems ?? [])
      .map(it => ({ ...it, id: it.id && !it.id.includes(':charge:') ? it.id : newChargeId() }));
    const derivedFlatRate = patch.flatItems
      ? flatItemsTotal(nextFlatItems)
      : (patch.flatRate ?? existing?.flatRate ?? 0);
    // New projects use the account currency; existing ones keep theirs.
    const accountCurrency = await import('@/store/invoiceStyleStore')
      .then(m => m.useInvoiceStyleStore.getState().style.defaultCurrency).catch(() => 'USD');
    const merged = {
      user_id: user.id,
      tag_value: tagValue,
      billable: patch.billable ?? existing?.billable ?? false,
      parent_only: patch.parentOnly ?? existing?.parentOnly ?? false,
      rate_type: patch.rateType ?? existing?.rateType ?? 'hourly',
      hourly_rate: patch.hourlyRate ?? existing?.hourlyRate ?? 0,
      flat_rate: derivedFlatRate,
      flat_items: nextFlatItems as unknown as SettingsRow['flat_items'],
      client_name: patch.clientName ?? existing?.clientName ?? '',
      client_id: patch.clientId !== undefined ? patch.clientId : (existing?.clientId ?? null),
      currency: patch.currency ?? existing?.currency ?? (accountCurrency || 'USD'),
    };
    const { data, error } = await supabase
      .from('tag_billing_settings')
      .upsert(merged, { onConflict: 'user_id,tag_value' })
      .select()
      .single();
    if (error || !data) return { ok: false, error: error?.message || 'Billing settings were not saved.' };
    const row = rowToSettings(data);
    set(s => ({
      settings: s.settings.find(x => x.tagValue === tagValue)
        ? s.settings.map(x => x.tagValue === tagValue ? row : x)
        : [...s.settings, row],
    }));
    return { ok: true };
  },

  setupClientProject: async input => {
    if (!clientSetupAllowed()) return { ok: false, error: 'Client setup is view-only.' };
    const epoch = currentAccountEpoch();
    const [{ useLibraryStore }, { useClientStore }, { useInvoiceStyleStore }] = await Promise.all([
      import('./libraryStore'), import('./clientStore'), import('./invoiceStyleStore'),
    ]);
    const state = get();
    const clientState = useClientStore.getState();
    if (!state.loaded || state.loadError || !clientState.loaded || epoch !== currentAccountEpoch()) return { ok: false, error: 'Billing or clients are still loading. Try again.' };
    const error = validateClientProjectSetup(input, useLibraryStore.getState().categories, state.settings, state.invoices, clientState.clients);
    if (error) return { ok: false, error };
    const client = clientState.clients.find(c => c.id === input.clientId)!;
    const existing = state.settings.find(s => s.tagValue === input.tagValue);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user || epoch !== currentAccountEpoch() || (state.ownerId && state.ownerId !== user.id)) return { ok: false, error: 'Sign in again before changing billing.' };
    const owner = { client_id: client.id, client_name: client.name };
    const pricing = input.pricing;
    const currency = pricing && pricing.kind !== 'later' ? pricing.currency : existing?.currency || useInvoiceStyleStore.getState().style.defaultCurrency || 'USD';
    const flatItems = pricing?.kind === 'fixed' ? [{ id: newChargeId(), description: 'Project fee', amount: pricing.amount, quantity: 1, readyAt: null }] : [];
    const row = {
      ...owner, billable: true, parent_only: false, rate_type: pricing?.kind === 'hourly' ? 'hourly' : 'flat',
      hourly_rate: pricing?.kind === 'hourly' ? pricing.amount : 0, flat_rate: flatItemsTotal(flatItems), flat_items: flatItems, currency,
    };
    // A regular assignment changes ONLY the client columns. New setup uses
    // insert (not upsert), so an unseen conflicting project cannot be replaced.
    // A version check protects an existing row from a concurrent edit.
    let result;
    if (existing) {
      let q = supabase.from('tag_billing_settings').update(input.mode === 'project' ? owner : row)
        .eq('user_id', user.id).eq('id', existing.id).is('client_id', null).or('client_name.is.null,client_name.eq.');
      if (existing.updatedAt) q = q.eq('updated_at', existing.updatedAt);
      result = await q.select().single();
    } else {
      result = await supabase.from('tag_billing_settings').insert({ ...row, user_id: user.id, tag_value: input.tagValue }).select().single();
    }
    if (epoch !== currentAccountEpoch()) return { ok: false, error: 'Your account changed. Reopen Billing.' };
    if (result.error || !result.data) return { ok: false, error: result.error?.message || 'Project was not saved. Try again.' };
    const saved = rowToSettings(result.data);
    set(s => ({ settings: [...s.settings.filter(x => x.tagValue !== saved.tagValue), saved] }));
    return { ok: true };
  },

  removeSettings: async (tagValue) => {
    // Billing writes follow this build's billing mode (src/lib/billing/mode.ts).
    const blocked = billingWriteBlocked();
    if (blocked) return { ok: false, error: blocked };
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: 'Sign in to change billing.' };
    const { error } = await supabase.from('tag_billing_settings').delete().eq('user_id', user.id).eq('tag_value', tagValue);
    if (error) return { ok: false, error: error.message || 'Billing settings were not changed.' };
    set(s => ({ settings: s.settings.filter(x => x.tagValue !== tagValue) }));
    return { ok: true };
  },

  nextInvoiceNumber: (opts) => {
    const year = new Date().getFullYear();
    const prefix = `INV-${year}-`;
    const clientId = opts?.clientId ?? null;
    const norm = (opts?.clientName || '').trim().toLowerCase();
    const pool = get().invoices.filter(inv => {
      if (!inv.invoiceNumber.startsWith(prefix)) return false;
      if (clientId) return inv.clientId === clientId;
      if (norm) return (inv.clientName || '').trim().toLowerCase() === norm;
      return true;
    });
    let maxSeq = 0;
    for (const inv of pool) {
      const tail = inv.invoiceNumber.slice(prefix.length);
      const n = parseInt(tail, 10);
      if (!isNaN(n) && n > maxSeq) maxSeq = n;
    }
    return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
  },

  createInvoice: async ({ clientName, clientId, currency, notes, rangeStart, rangeEnd, items, invoiceNumber }) => {
    // Billing writes follow this build's billing mode (src/lib/billing/mode.ts).
    // The original invoice tables are written only in legacy mode, never as a fallback.
    if (legacyInvoiceWriteBlocked()) return null;
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return null;
    if (!get().loaded || get().loadError) return null; // never issue over unknown history
    // One client and one currency per invoice.
    const owners = new Set(items.map(it => {
      const cfg = get().settings.find(x => x.tagValue === it.tagValue);
      return cfg ? `${cfg.clientId ?? cfg.clientName.trim().toLowerCase()}|${cfg.currency}` : '';
    }).filter(Boolean));
    if (owners.size > 1 || [...owners].some(o => !o.endsWith(`|${currency}`))) return null;
    const subtotal = Math.round(items.reduce((sum, it) => sum + Math.round(it.amount * 100), 0)) / 100;
    const total = subtotal;
    const num = (invoiceNumber || '').trim() || get().nextInvoiceNumber({ clientId, clientName });

    const { data: invRow, error: invErr } = await supabase
      .from('invoices')
      .insert({
        user_id: user.id,
        invoice_number: num,
        client_name: clientName,
        client_id: clientId,
        currency,
        subtotal,
        total,
        notes,
        range_start: rangeStart,
        range_end: rangeEnd,
        status: 'invoiced',
      })
      .select()
      .single();
    if (invErr || !invRow) return null;

    const itemRows = items.map(it => ({
      invoice_id: invRow.id,
      user_id: user.id,
      tag_value: it.tagValue,
      description: it.description,
      rate_type: it.rateType,
      hours: it.hours,
      rate: it.rate,
      amount: it.amount,
    }));
    const { data: itemsData, error: itemsErr } = await supabase.from('invoice_items').insert(itemRows).select();
    if (itemsErr || !itemsData || itemsData.length !== itemRows.length) {
      // Without the transactional save (see docs/BILLING_PROGRESS.md), undo the header
      // so no invoice is left with a total and no lines.
      await supabase.from('invoices').delete().eq('id', invRow.id);
      return null;
    }
    const invoice = rowToInvoice(invRow, itemsData);
    set(s => ({ invoices: [invoice, ...s.invoices] }));
    return invoice;
  },

  setInvoiceStatus: async (invoiceId, status) => {
    if (legacyInvoiceWriteBlocked()) return;
    // Payments go through the payment workflow; this older path stays closed.
    if (isLedgerInvoice(get().invoices.find(i => i.id === invoiceId))) return;
    const paidAt = status === 'paid' ? new Date().toISOString() : null;
    const { error } = await supabase
      .from('invoices')
      .update({ status, paid_at: paidAt })
      .eq('id', invoiceId);
    if (error) return;
    set(s => ({
      invoices: s.invoices.map(inv => inv.id === invoiceId ? { ...inv, status, paidAt } : inv),
    }));
  },

  deleteInvoice: async (invoiceId) => {
    if (legacyInvoiceWriteBlocked()) return;
    // Issued history is never hard-deleted; voiding keeps the number and evidence.
    if (get().invoices.some(i => i.id === invoiceId)) return;
    const { error } = await supabase.from('invoices').delete().eq('id', invoiceId);
    if (error) return;
    set(s => ({ invoices: s.invoices.filter(inv => inv.id !== invoiceId) }));
  },

  updateInvoice: async (invoiceId, patch) => {
    if (legacyInvoiceWriteBlocked()) return;
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const existing = get().invoices.find(i => i.id === invoiceId);
    if (!existing) return;
    if (isLedgerInvoice(existing)) throw new Error('Issued invoices cannot be edited. Void it and issue a replacement.');

    const next = {
      invoiceNumber: patch.invoiceNumber ?? existing.invoiceNumber,
      clientName: patch.clientName ?? existing.clientName,
      clientId: patch.clientId !== undefined ? patch.clientId : existing.clientId,
      currency: patch.currency ?? existing.currency,
      notes: patch.notes ?? existing.notes,
      rangeStart: patch.rangeStart !== undefined ? patch.rangeStart : existing.rangeStart,
      rangeEnd: patch.rangeEnd !== undefined ? patch.rangeEnd : existing.rangeEnd,
    };
    const items = patch.items ?? existing.items.map(it => ({
      tagValue: it.tagValue,
      description: it.description,
      rateType: it.rateType,
      hours: it.hours,
      rate: it.rate,
      amount: it.amount,
    }));
    const subtotal = Math.round(items.reduce((sum, it) => sum + Math.round(it.amount * 100), 0)) / 100;
    const total = subtotal;

    // Add the replacement lines before touching anything, so a failure leaves
    // the previous invoice exactly as it was.
    let insertedIds: string[] = [];
    let mappedItems: InvoiceItem[] = [];
    if (patch.items) {
      const { data: newItems, error: insErr } = await supabase.from('invoice_items').insert(items.map(it => ({
        invoice_id: invoiceId, user_id: user.id, tag_value: it.tagValue, description: it.description,
        rate_type: it.rateType, hours: it.hours, rate: it.rate, amount: it.amount,
      }))).select();
      if (insErr || !newItems || newItems.length !== items.length) {
        if (newItems?.length) await supabase.from('invoice_items').delete().in('id', newItems.map((r: { id: string }) => r.id));
        throw new Error('The invoice lines could not be saved. Your changes are still here.');
      }
      insertedIds = newItems.map((r: { id: string }) => r.id);
      mappedItems = rowToInvoice({ id: invoiceId }, newItems).items;
    }

    const { error: invErr } = await supabase
      .from('invoices')
      .update({
        invoice_number: next.invoiceNumber,
        client_name: next.clientName,
        client_id: next.clientId,
        currency: next.currency,
        notes: next.notes,
        range_start: next.rangeStart,
        range_end: next.rangeEnd,
        subtotal,
        total,
      })
      .eq('id', invoiceId);
    if (invErr) {
      if (insertedIds.length) await supabase.from('invoice_items').delete().in('id', insertedIds);
      throw new Error('The invoice could not be saved. Your changes are still here.');
    }

    if (patch.items) {
      const oldIds = existing.items.map(it => it.id);
      const { error: delErr } = oldIds.length
        ? await supabase.from('invoice_items').delete().in('id', oldIds)
        : { error: null };
      if (delErr) {
        // Put the previous invoice back together.
        await supabase.from('invoice_items').delete().in('id', insertedIds);
        await supabase.from('invoices').update({ subtotal: existing.subtotal, total: existing.total }).eq('id', invoiceId);
        throw new Error('The invoice could not be saved. Your changes are still here.');
      }
      set(s => ({
        invoices: s.invoices.map(inv => inv.id === invoiceId
          ? { ...inv, ...next, subtotal, total, items: mappedItems }
          : inv),
      }));
    } else {
      set(s => ({
        invoices: s.invoices.map(inv => inv.id === invoiceId
          ? { ...inv, ...next, subtotal, total }
          : inv),
      }));
    }
  },
}));

/** Read every row for one account, a page at a time; any failure is an error, never an empty list. */
type BillingTable =
  | 'tag_billing_settings'
  | 'invoices'
  | 'invoice_items'
  | 'invoice_drafts'
  | 'invoice_payments'
  | 'invoice_work_allocations'
  | 'invoice_charge_allocations'
  | 'invoice_balance_allocations'
  | 'billing_earlier_balances';

async function fetchAll(table: BillingTable, userId: string, orderBy: string) {
  const page = 1000;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- rows feed the existing untyped row mappers
  const rows: any[] = [];
  for (let from = 0; ; from += page) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- ledger tables live behind generated types
    const { data, error } = await (supabase.from(table as never) as any).select('*').eq('user_id', userId)
      .order(orderBy, { ascending: true }).order('id', { ascending: true }).range(from, from + page - 1);
    if (error) throw new Error('Billing history could not load. Check your connection and try again.');
    rows.push(...(data || []));
    if (!data || data.length < page) return rows;
  }
}

/** Clear billing, clients and invoice style for sign-out or an account change. */
export async function resetAccountBilling() {
  nextAccountEpoch();
  useBillingStore.getState().reset();
  const [{ useClientStore }, { useInvoiceStyleStore, DEFAULT_STYLE }] = await Promise.all([
    import('@/store/clientStore'), import('@/store/invoiceStyleStore'),
  ]);
  useClientStore.setState({ clients: [], loaded: false, loading: false, failedAt: null });
  useInvoiceStyleStore.setState({ style: DEFAULT_STYLE, loaded: false, loading: false });
}

/** Invoices issued through the new workflow are immutable outside it. */
function isLedgerInvoice(inv: Invoice | undefined) {
  return !!inv && (!!inv.allocations || !!inv.snapshot || inv.status === 'void' || inv.status === 'draft');
}
