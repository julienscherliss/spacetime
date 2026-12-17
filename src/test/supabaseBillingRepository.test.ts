import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
const tableData: Record<string, unknown[]> = {};
let rpcHandler: (fn: string, args: Record<string, unknown>) => { data: unknown; error: { message: string; code?: string } | null } = () => ({ data: null, error: null });
let upsertResult: { data: unknown; error: { message: string } | null } = { data: null, error: null };

function makeQuery(table: string) {
  const filters: Array<(row: Record<string, unknown>) => boolean> = [];
  const q: Record<string, unknown> = {
    select: () => q,
    eq: (col: string, val: unknown) => { filters.push(r => r[col] === val); return q; },
    order: () => q,
    range: (from: number, to: number) => {
      const rows = (tableData[table] ?? []) as Record<string, unknown>[];
      const filtered = rows.filter(r => filters.every(fn => fn(r)));
      return Promise.resolve({ data: filtered.slice(from, to + 1), error: null });
    },
    upsert: (payload: Record<string, unknown>) => ({
      select: () => ({
        single: async () => upsertResult.data ? upsertResult : {
          data: {
            id: 'set-1', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-17T00:00:00Z',
            tag_value: payload.tag_value, billable: payload.billable, parent_only: payload.parent_only,
            rate_type: payload.rate_type, hourly_rate: payload.hourly_rate, flat_rate: payload.flat_rate,
            flat_items: payload.flat_items, client_name: payload.client_name, client_id: payload.client_id,
            currency: payload.currency,
          },
          error: null,
        },
      }),
    }),
  };
  return q;
}

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: {
      getUser: async () => ({ data: { user: { id: 'user-1' } } }),
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange: vi.fn(),
    },
    from: (table: string) => makeQuery(table),
    rpc: async (fn: string, args: Record<string, unknown> = {}) => {
      rpcCalls.push({ fn, args });
      return rpcHandler(fn, args);
    },
  },
}));

vi.mock('@/lib/billing/mode', async () => {
  const actual = await vi.importActual<typeof import('@/lib/billing/mode')>('@/lib/billing/mode');
  return { ...actual, billingWriteBlocked: () => null };
});

import { useBillingStore } from '@/store/billingStore';
import { useEarlierWorkStore } from '@/store/earlierWorkStore';
import { createSupabaseRepository } from '@/lib/billing/supabaseRepository';
import { DEFAULT_STYLE } from '@/store/invoiceStyleStore';
import { checkPayment, readRange, type Draft, type ProjectSummary } from '@/lib/billing';

beforeEach(() => {
  rpcCalls.length = 0;
  upsertResult = { data: null, error: null };
  for (const k of Object.keys(tableData)) delete tableData[k];
  tableData.tag_billing_settings = [{
    id: '00000000-0000-4000-8000-000000000010',
    user_id: 'user-1',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    tag_value: 'coast',
    billable: true,
    parent_only: false,
    rate_type: 'flat',
    hourly_rate: 0,
    flat_rate: 250,
    flat_items: [{ description: 'Camera package', amount: 250, quantity: 1, readyAt: '2026-12-15' }],
    client_name: 'Alder Films',
    client_id: '00000000-0000-4000-8000-000000000001',
    currency: 'USD',
  }, {
    id: '00000000-0000-4000-8000-000000000011',
    user_id: 'user-1',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    tag_value: 'barn',
    billable: true,
    parent_only: false,
    rate_type: 'hourly',
    hourly_rate: 30,
    flat_rate: 0,
    flat_items: [],
    client_name: 'Alder Films',
    client_id: '00000000-0000-4000-8000-000000000001',
    currency: 'USD',
  }];
  tableData.invoices = [];
  tableData.invoice_items = [];
  tableData.invoice_drafts = [];
  tableData.invoice_payments = [];
  tableData.invoice_work_allocations = [];
  tableData.invoice_charge_allocations = [];
  tableData.invoice_balance_allocations = [];
  tableData.billing_earlier_balances = [];
  useBillingStore.getState().reset();
  useEarlierWorkStore.setState({ model: 'automatic', sourceSchema: 'pre-ledger', answers: [], decisions: [] });
});

describe('Supabase ledger repository and billing hydration', () => {
  it('stays unavailable when billing_ledger_enabled returns false', async () => {
    rpcHandler = fn => (fn === 'billing_ledger_enabled' ? { data: false, error: null } : { data: null, error: null });
    await useBillingStore.getState().load({ force: true });
    expect(useBillingStore.getState().ledgerAvailable).toBe(false);
    expect(useEarlierWorkStore.getState().sourceSchema).toBe('pre-ledger');
    expect(createSupabaseRepository().available).toBe(false);
  });

  it('hydrates drafts, v2 ledger invoices, payments, allocations, and earlier balances when enabled', async () => {
    const draftId = '00000000-0000-4000-8000-0000000000d1';
    const invId = '00000000-0000-4000-8000-0000000000i1';
    const balId = '00000000-0000-4000-8000-0000000000b1';
    tableData.billing_earlier_balances = [{
      id: balId, user_id: 'user-1', balance_key: 'earlier:barn|USD',
      settings_id: '00000000-0000-4000-8000-000000000011', project_tag: 'barn', currency: 'USD',
      cutoff: '2026-10-31', minutes: 120, established_at: '2026-12-16T00:00:00Z',
    }];
    tableData.invoice_drafts = [{
      id: draftId, user_id: 'user-1', client_id: '00000000-0000-4000-8000-000000000001', client_name: 'Alder Films',
      client_key: 'id:00000000-0000-4000-8000-000000000001', currency: 'USD', revision: 2, notes: 'Draft note',
      created_at: '2026-12-17T08:00:00Z', updated_at: '2026-12-17T09:00:00Z',
      lines: [{ id: 'l1', kind: 'time', project_tag: 'barn', description: 'Barn', unit: 'hour', minutes: 60, quantity: '0', rate: '30', adjustment: '0', sources: [], balance: { key: 'earlier:barn|USD', minutes: 60 } }],
    }];
    tableData.invoices = [{
      id: invId, user_id: 'user-1', invoice_number: 'INV-2026-001', client_name: 'Alder Films',
      client_id: '00000000-0000-4000-8000-000000000001', status: 'invoiced', currency: 'USD',
      subtotal: 250, total: 250, notes: '', range_start: null, range_end: null,
      issued_at: '2026-12-15T12:00:00Z', issue_date: '2026-12-15', due_date: '2027-01-14', sent_at: null,
      paid_at: null, ledger_version: 2, snapshot: { issueDate: '2026-12-15', clientName: 'Alder Films', clientEmail: '', clientAddress: '', style: DEFAULT_STYLE, templateVersion: 1 },
    }];
    tableData.invoice_items = [{
      id: 'it-1', user_id: 'user-1', invoice_id: invId, tag_value: 'coast', description: 'Camera package',
      rate_type: 'flat', hours: 1, rate: 250, amount: 250, position: 1, unit: null, created_at: '2026-12-15T12:00:00Z',
    }];
    tableData.invoice_payments = [{
      id: 'pay-1', user_id: 'user-1', invoice_id: invId, amount: 100, currency: 'USD',
      received_on: '2026-12-16', reference: 'ACH', reverses: null, reason: null, created_at: '2026-12-16T10:00:00Z',
    }];
    tableData.invoice_balance_allocations = [{
      id: 'ba-1', user_id: 'user-1', balance_id: balId, draft_id: draftId, invoice_id: null, minutes: 60, state: 'reserved', created_at: '2026-12-17T09:00:00Z',
    }];
    tableData.invoice_charge_allocations = [{
      id: 'ca-1', user_id: 'user-1', invoice_id: invId, draft_id: null, charge_id: 'ch-1', quantity: 1, state: 'issued', created_at: '2026-12-15T12:00:00Z',
    }];

    rpcHandler = fn => (fn === 'billing_ledger_enabled' ? { data: true, error: null } : { data: null, error: null });
    await useBillingStore.getState().load({ force: true });

    const state = useBillingStore.getState();
    expect(state.ledgerAvailable).toBe(true);
    expect(useEarlierWorkStore.getState().sourceSchema).toBe('ledger');
    expect(state.earlierBalances).toHaveLength(1);
    expect(state.invoices).toHaveLength(2);
    const draft = state.invoices.find(i => i.status === 'draft')!;
    expect(draft.revision).toBe(2);
    expect(draft.draftLines?.[0].opening).toEqual({ key: 'earlier:barn|USD', minutes: 60 });
    expect(draft.openingAllocations).toEqual([{ key: 'earlier:barn|USD', minutes: 60 }]);
    const issued = state.invoices.find(i => i.id === invId)!;
    expect(issued.ledgerVersion).toBe(2);
    expect(issued.dueDate).toBe('2027-01-14');
    expect(issued.payments?.[0]).toMatchObject({ id: 'pay-1', amountMinor: 10_000, reference: 'ACH' });
    expect(issued.allocations).toEqual([]);
    expect(issued.chargeAllocations).toEqual([{ chargeId: 'ch-1', quantity: 1 }]);
  });

  it('assigns UUIDs for legacy synthetic charge IDs, establishes opening balances, and issues through billing_issue', async () => {
    const draftId = '00000000-0000-4000-8000-0000000000d9';
    const realChargeId = '00000000-0000-4000-8000-0000000000c9';
    const balId = '00000000-0000-4000-8000-0000000000b9';
    rpcHandler = (fn, args) => {
      if (fn === 'billing_ledger_enabled') return { data: true, error: null };
      if (fn === 'billing_establish_balance') {
        tableData.billing_earlier_balances.push({
          id: balId, user_id: 'user-1', balance_key: 'earlier:barn|USD',
          settings_id: '00000000-0000-4000-8000-000000000011', project_tag: 'barn', currency: 'USD',
          cutoff: '2026-10-31', minutes: 60, established_at: '2026-12-17T10:00:00Z',
        });
        return { data: { id: balId }, error: null };
      }
      if (fn === 'billing_issue') {
        const pDraft = args.p_draft as Record<string, unknown>;
        const pIssue = args.p_issue as Record<string, unknown>;
        tableData.invoices.push({
          id: pDraft.id, user_id: 'user-1', invoice_number: pIssue.invoice_number,
          client_name: pDraft.client_name, client_id: pDraft.client_id, status: 'invoiced',
          currency: pDraft.currency, subtotal: 280, total: 280, notes: pIssue.notes,
          range_start: null, range_end: null, issued_at: '2026-12-17T10:00:00Z',
          issue_date: pIssue.issue_date, due_date: pIssue.due_date, sent_at: null,
          paid_at: null, ledger_version: 2, snapshot: pIssue.snapshot,
        });
        tableData.invoice_items.push({
          id: 'item-1', user_id: 'user-1', invoice_id: pDraft.id, tag_value: 'coast',
          description: 'Camera package', rate_type: 'flat', hours: 1, rate: 250, amount: 250,
          position: 1, unit: null, created_at: '2026-12-17T10:00:00Z',
        });
        return { data: { id: pDraft.id }, error: null };
      }
      return { data: null, error: null };
    };
    upsertResult = {
      data: {
        id: '00000000-0000-4000-8000-000000000010',
        user_id: 'user-1',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-17T10:00:00Z',
        tag_value: 'coast',
        billable: true,
        parent_only: false,
        rate_type: 'flat',
        hourly_rate: 0,
        flat_rate: 250,
        flat_items: [{ id: realChargeId, description: 'Camera package', amount: 250, quantity: 1, readyAt: '2026-12-15' }],
        client_name: 'Alder Films',
        client_id: '00000000-0000-4000-8000-000000000001',
        currency: 'USD',
      },
      error: null,
    };

    await useBillingStore.getState().load({ force: true });
    const repo = createSupabaseRepository();
    expect(repo.available).toBe(true);

    const draft: Draft = {
      id: `draft-${draftId}`,
      revision: 0,
      clientKey: 'id:00000000-0000-4000-8000-000000000001',
      clientId: '00000000-0000-4000-8000-000000000001',
      clientName: 'Alder Films',
      currency: 'USD',
      lines: [
        {
          id: 'l-charge', kind: 'charge', projectTag: 'coast', description: 'Camera package', unit: '',
          minutes: 0, quantity: 1, rateMinor: 25_000, chargeId: '00000000-0000-4000-8000-000000000010:charge:0',
          sources: [], adjustmentMinor: 0,
        },
        {
          id: 'l-time', kind: 'time', projectTag: 'barn', description: 'Barn', unit: 'hour',
          minutes: 60, quantity: 0, rateMinor: 3_000,
          sources: [], opening: { key: 'earlier:barn|USD', minutes: 60 }, adjustmentMinor: 0,
        },
      ],
    };

    const projectSummaries: ProjectSummary[] = [
      {
        tag: 'coast', settingsId: '00000000-0000-4000-8000-000000000010', clientKey: 'id:00000000-0000-4000-8000-000000000001', clientId: '00000000-0000-4000-8000-000000000001', clientName: 'Alder Films', currency: 'USD',
        rateType: 'flat', rateMinor: 0, completedMinutes: 0, availableMinutes: 0, heldMinutes: 0,
        amountMinor: 25_000, waitingMinor: 0, work: [], issues: [],
        charges: [{ id: '00000000-0000-4000-8000-000000000010:charge:0', description: 'Camera package', unitMinor: 25_000, amountMinor: 25_000, unit: '', quantity: 1, remaining: 1, ready: true, waiting: 0 }],
      },
      {
        tag: 'barn', settingsId: '00000000-0000-4000-8000-000000000011', clientKey: 'id:00000000-0000-4000-8000-000000000001', clientId: '00000000-0000-4000-8000-000000000001', clientName: 'Alder Films', currency: 'USD',
        rateType: 'hourly', rateMinor: 3_000, completedMinutes: 60, availableMinutes: 60, heldMinutes: 0,
        amountMinor: 3_000, waitingMinor: 0, work: [], issues: [], charges: [],
        openingKey: 'earlier:barn|USD', openingMinutes: 60,
        earlier: {
          status: 'partial', cutoff: '2026-10-31', completedMinutes: 120, previouslyInvoicedMinutes: 60,
          invoicedSinceMinutes: 0, reservedMinutes: 0, availableMinutes: 60, unresolvedMinutes: 0,
          accountedMinutes: 60, excessMinutes: 0, estimatedMinutes: 0, invoicedClients: [],
        },
      },
    ];

    const res = await repo.issue('op-issue-1', {
      draft,
      invoiceNumber: 'INV-2026-001',
      issueDate: '2026-12-17',
      dueDate: '2027-01-16',
      notes: '',
      snapshot: { clientName: 'Alder Films', clientEmail: '', clientAddress: '', style: DEFAULT_STYLE, templateVersion: 1 },
    }, { projects: projectSummaries, range: readRange(false, '', ''), historyLoaded: true });

    expect(res.ok).toBe(true);
    expect(rpcCalls.map(c => c.fn)).toContain('billing_establish_balance');
    const issueCall = rpcCalls.find(c => c.fn === 'billing_issue')!;
    const sentDraft = issueCall.args.p_draft as { id: string; lines: Array<{ charge_id?: string; balance?: { key: string; minutes: number } }> };
    expect(sentDraft.id).toBe(draftId);
    expect(sentDraft.lines[0].charge_id).toBe(realChargeId);
    expect(sentDraft.lines[1].balance).toEqual({ key: 'earlier:barn|USD', minutes: 60 });
    expect('balance' in sentDraft.lines[0]).toBe(false);
    if (res.ok) expect(res.value.items).toHaveLength(1);
    expect(checkPayment({ status: 'invoiced', totalMinor: 25_000, currency: 'USD' }, 10_000, 'USD').ok).toBe(true);
  });

  it('supports saveDraft, discardDraft, markSent, recordPayment, reversePayment, voidInvoice, and conflict propagation', async () => {
    const draftId = '00000000-0000-4000-8000-0000000000d2';
    const invId = '00000000-0000-4000-8000-0000000000i2';
    const payId = '00000000-0000-4000-8000-0000000000p2';
    tableData.invoices = [{
      id: invId, user_id: 'user-1', invoice_number: 'INV-2026-010', client_name: 'Alder Films',
      client_id: '00000000-0000-4000-8000-000000000001', status: 'invoiced', currency: 'USD',
      subtotal: 150, total: 150, notes: '', range_start: null, range_end: null,
      issued_at: '2026-12-17T08:00:00Z', issue_date: '2026-12-17', due_date: '2027-01-16', sent_at: null,
      paid_at: null, ledger_version: 2, snapshot: { issueDate: '2026-12-17', clientName: 'Alder Films', clientEmail: '', clientAddress: '', style: DEFAULT_STYLE, templateVersion: 1 },
    }];
    rpcHandler = (fn, args) => {
      if (fn === 'billing_ledger_enabled') return { data: true, error: null };
      if (fn === 'billing_save_draft') {
        const pDraft = args.p_draft as Record<string, unknown>;
        tableData.invoice_drafts = [{
          id: pDraft.id, user_id: 'user-1', client_id: pDraft.client_id, client_name: pDraft.client_name,
          client_key: pDraft.client_key, currency: pDraft.currency, revision: 1, notes: pDraft.notes,
          lines: pDraft.lines, created_at: '2026-12-17T09:00:00Z', updated_at: '2026-12-17T09:00:00Z',
        }];
        return { data: { id: pDraft.id }, error: null };
      }
      if (fn === 'billing_discard_draft') {
        tableData.invoice_drafts = [];
        return { data: { ok: true }, error: null };
      }
      if (fn === 'billing_mark_sent') {
        (tableData.invoices[0] as Record<string, unknown>).sent_at = '2026-12-17T09:10:00Z';
        return { data: { id: invId }, error: null };
      }
      if (fn === 'billing_record_payment') {
        tableData.invoice_payments.push({
          id: payId, user_id: 'user-1', invoice_id: invId, amount: args.p_amount, currency: args.p_currency,
          received_on: args.p_received_on, reference: args.p_reference, reverses: null, reason: null, created_at: '2026-12-17T09:15:00Z',
        });
        return { data: { id: payId }, error: null };
      }
      if (fn === 'billing_reverse_payment') {
        tableData.invoice_payments.push({
          id: 'rev-1', user_id: 'user-1', invoice_id: invId, amount: 150, currency: 'USD',
          received_on: '2026-12-17', reference: null, reverses: args.p_payment_id, reason: args.p_reason, created_at: '2026-12-17T09:20:00Z',
        });
        return { data: { id: 'rev-1' }, error: null };
      }
      if (fn === 'billing_void_invoice') {
        if ((args.p_op_key as string) === 'op-conflict') return { data: null, error: { message: 'This draft changed elsewhere', code: '40001' } };
        (tableData.invoices[0] as Record<string, unknown>).status = 'void';
        return { data: { id: invId }, error: null };
      }
      return { data: null, error: null };
    };

    await useBillingStore.getState().load({ force: true });
    const repo = createSupabaseRepository();
    const draft: Draft = {
      id: draftId, revision: 0, clientKey: 'id:00000000-0000-4000-8000-000000000001',
      clientId: '00000000-0000-4000-8000-000000000001', clientName: 'Alder Films', currency: 'USD',
      lines: [{ id: 'm1', kind: 'manual', description: 'Rush fee', unit: 'item', minutes: 0, quantity: 1, rateMinor: 5_000, sources: [], adjustmentMinor: 0 }],
    };

    const saved = await repo.saveDraft('op-sd', draft, 'note');
    expect(saved.ok).toBe(true);
    if (saved.ok) expect(saved.value.revision).toBe(1);

    const disc = await repo.discardDraft('op-dd', draftId);
    expect(disc.ok).toBe(true);
    expect(useBillingStore.getState().invoices.some(i => i.id === draftId)).toBe(false);

    const sent = await repo.markSent('op-ms', invId, '2026-12-17T09:10:00Z');
    expect(sent.ok).toBe(true);
    if (sent.ok) expect(sent.value.sentAt).toBe('2026-12-17T09:10:00Z');

    const paid = await repo.recordPayment('op-rp', invId, { amountMinor: 15_000, receivedOn: '2026-12-17', reference: 'Wire' });
    expect(paid.ok).toBe(true);
    if (paid.ok) expect(paid.value.payments?.[0]).toMatchObject({ amountMinor: 15_000, reference: 'Wire' });

    const rev = await repo.reversePayment('op-rv', invId, payId, 'Bounced');
    expect(rev.ok).toBe(true);
    if (rev.ok) expect(rev.value.payments).toHaveLength(2);

    const conflict = await repo.voidInvoice('op-conflict', invId);
    expect(conflict).toEqual({ ok: false, error: 'This draft changed elsewhere', conflict: true });

    const voided = await repo.voidInvoice('op-void', invId);
    expect(voided.ok).toBe(true);
    if (voided.ok) expect(voided.value.status).toBe('void');
  });
});
