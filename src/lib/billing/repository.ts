/*
 * The write contract for client invoices. Every action is all-or-nothing,
 * returns an explicit result, and carries an operation key so a double click
 * or a retried request never creates a second invoice or payment.
 *
 * `createMemoryRepository` implements the contract over the Zustand billing
 * store for the sample preview and tests. The production implementation calls
 * the transactional database functions in
 * supabase/pending/20261215120000_client_invoicing_ledger.sql once that
 * migration has been verified; until then it reports itself unavailable.
 */
import { checkPayment, checkReversal, standing, type PaymentRecord } from './lifecycle';
import { draftTotal, isBlankLine, lineAmount, validateDraft, type Draft, type ValidationContext } from './draft';
import { fromMinor, storedToMinor } from './money';
import { cleanUnit } from './units';
import type { Invoice, InvoiceItem, InvoiceSnapshot } from '@/store/billingStore';

export type Result<T = void> = { ok: true; value: T } | { ok: false; error: string; conflict?: boolean };

export interface IssueInput {
  draft: Draft;
  invoiceNumber: string;
  issueDate: string;
  dueDate: string;
  notes: string;
  snapshot: Omit<InvoiceSnapshot, 'issueDate'>;
}

export interface BillingRepository {
  /** False when the backend cannot store drafts, payments and allocations yet. */
  readonly available: boolean;
  saveDraft(opKey: string, draft: Draft, notes: string): Promise<Result<Invoice>>;
  discardDraft(opKey: string, invoiceId: string): Promise<Result>;
  issue(opKey: string, input: IssueInput, ctx: ValidationContext): Promise<Result<Invoice>>;
  markSent(opKey: string, invoiceId: string, at: string): Promise<Result<Invoice>>;
  recordPayment(opKey: string, invoiceId: string, payment: { amountMinor: number; receivedOn: string; reference?: string }): Promise<Result<Invoice>>;
  reversePayment(opKey: string, invoiceId: string, paymentId: string, reason: string): Promise<Result<Invoice>>;
  voidInvoice(opKey: string, invoiceId: string): Promise<Result<Invoice>>;
}

interface StoreAccess {
  getInvoices(): Invoice[];
  setInvoices(update: (invoices: Invoice[]) => Invoice[]): void;
  now(): string;
}

export function newOpKey() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `op-${Date.now()}-${Math.random()}`;
}

/** Store-shaped lines from a draft: fixed charges keep quantity in `hours` and unit price in `rate`. */
export function draftItems(draft: Draft, invoiceId: string): InvoiceItem[] {
  return draft.lines.filter(l => !isBlankLine(l)).map(l => ({
    id: l.id, invoiceId, tagValue: l.projectTag ?? '', description: l.description.trim(),
    rateType: l.kind === 'time' ? 'hourly' : 'flat',
    hours: l.kind === 'time' ? Math.round((l.minutes / 60) * 100) / 100 : l.quantity,
    rate: fromMinor(l.rateMinor, draft.currency),
    amount: fromMinor(lineAmount(l), draft.currency),
    // Tracked time always counts hours; a charge keeps its own unit, or none.
    unit: l.kind === 'time' ? 'hour' : cleanUnit(l.unit) || undefined,
  }));
}

function allocations(draft: Draft) {
  const work = new Map<string, number>();
  const charges = new Map<string, number>();
  const openings = new Map<string, number>();
  for (const l of draft.lines) {
    if (isBlankLine(l)) continue;
    for (const s of l.sources) work.set(s.taskId, (work.get(s.taskId) ?? 0) + s.minutes);
    if (l.kind === 'charge' && l.chargeId) charges.set(l.chargeId, (charges.get(l.chargeId) ?? 0) + l.quantity);
    if (l.opening) openings.set(l.opening.key, (openings.get(l.opening.key) ?? 0) + l.opening.minutes);
  }
  return {
    allocations: [...work].map(([taskId, minutes]) => ({ taskId, minutes })),
    chargeAllocations: [...charges].map(([chargeId, quantity]) => ({ chargeId, quantity })),
    // Claims on an earlier balance: kept by key, so reissuing or voiding releases exactly what was claimed.
    ...(openings.size ? { openingAllocations: [...openings].map(([key, minutes]) => ({ key, minutes })) } : {}),
  };
}

export function createMemoryRepository(store: StoreAccess, options: { failNext?: () => string | null } = {}): BillingRepository {
  // Operation keys: the same key and payload returns the first result.
  const done = new Map<string, { payload: string; result: Result<unknown> }>();
  let seq = 0;

  async function once<T>(opKey: string, payload: unknown, run: () => Result<T>): Promise<Result<T>> {
    const body = JSON.stringify(payload);
    const prior = done.get(opKey);
    if (prior) {
      if (prior.payload !== body) return { ok: false, error: 'This request was already used for a different change.' };
      return prior.result as Result<T>;
    }
    const failure = options.failNext?.();
    if (failure) return { ok: false, error: failure }; // simulated outage: nothing written
    const before = store.getInvoices();
    let result: Result<T>;
    try { result = run(); } catch (e) {
      store.setInvoices(() => before); // all or nothing
      result = { ok: false, error: e instanceof Error ? e.message : 'Nothing was saved.' };
    }
    if (result.ok) done.set(opKey, { payload: body, result });
    return result;
  }

  const find = (id: string) => store.getInvoices().find(i => i.id === id);
  const replace = (inv: Invoice) => store.setInvoices(list => list.map(i => (i.id === inv.id ? inv : i)));

  return {
    available: true,

    saveDraft: (opKey, draft, notes) => once(opKey, { draft, notes }, () => {
      const existing = find(draft.id);
      if (existing && existing.status !== 'draft') return { ok: false, error: 'This invoice is already issued.' };
      if (existing && (existing.revision ?? 0) !== draft.revision) {
        return { ok: false, error: 'This draft changed elsewhere. Reload it to review the latest version.', conflict: true };
      }
      const total = fromMinor(draftTotal(draft), draft.currency);
      const inv: Invoice = {
        id: draft.id, invoiceNumber: '', clientName: draft.clientName, clientId: draft.clientId, status: 'draft',
        currency: draft.currency, subtotal: total, total, notes, rangeStart: null, rangeEnd: null,
        issuedAt: store.now(), paidAt: null, items: draftItems(draft, draft.id), ...allocations(draft),
        revision: draft.revision + 1, draftLines: draft.lines,
      } as Invoice;
      store.setInvoices(list => (existing ? list.map(i => (i.id === inv.id ? inv : i)) : [inv, ...list]));
      return { ok: true, value: inv };
    }),

    discardDraft: (opKey, invoiceId) => once(opKey, { invoiceId }, () => {
      const inv = find(invoiceId);
      if (!inv) return { ok: true, value: undefined };
      if (inv.status !== 'draft') return { ok: false, error: 'Only drafts can be discarded.' };
      store.setInvoices(list => list.filter(i => i.id !== invoiceId)); // releases its reservations
      return { ok: true, value: undefined };
    }),

    issue: (opKey, input, ctx) => once(opKey, { draft: input.draft, n: input.invoiceNumber, d: input.issueDate, due: input.dueDate, notes: input.notes }, () => {
      const { draft } = input;
      // Recheck availability against everything already claimed, except this draft.
      const problems = validateDraft(draft, ctx);
      if (problems.length) return { ok: false, error: problems[0].message };
      const number = input.invoiceNumber.trim();
      if (!number) return { ok: false, error: 'Add an invoice number.' };
      const clash = store.getInvoices().some(i => i.id !== draft.id && i.status !== 'draft' && i.invoiceNumber === number &&
        (i.clientId ?? i.clientName.toLowerCase()) === (draft.clientId ?? draft.clientName.toLowerCase()));
      if (clash) return { ok: false, error: `${number} is already used for this client.` };
      const existing = find(draft.id);
      if (existing && existing.status !== 'draft') return { ok: false, error: 'This invoice is already issued.' };
      const total = fromMinor(draftTotal(draft), draft.currency);
      const inv: Invoice = {
        id: draft.id, invoiceNumber: number, clientName: draft.clientName, clientId: draft.clientId, status: 'invoiced',
        currency: draft.currency, subtotal: total, total, notes: input.notes, rangeStart: null, rangeEnd: null,
        issuedAt: `${input.issueDate}T12:00:00.000Z`, paidAt: null, items: draftItems(draft, draft.id), ...allocations(draft),
        dueDate: input.dueDate, sentAt: null, payments: [],
        snapshot: { ...input.snapshot, issueDate: input.issueDate }, revision: draft.revision + 1,
      };
      store.setInvoices(list => (existing ? list.map(i => (i.id === inv.id ? inv : i)) : [inv, ...list]));
      return { ok: true, value: inv };
    }),

    markSent: (opKey, invoiceId, at) => once(opKey, { invoiceId, at }, () => {
      const inv = find(invoiceId);
      if (!inv || inv.status === 'draft' || inv.status === 'void') return { ok: false, error: 'Only issued invoices can be marked sent.' };
      const next = { ...inv, sentAt: inv.sentAt ?? at };
      replace(next);
      return { ok: true, value: next };
    }),

    recordPayment: (opKey, invoiceId, payment) => once(opKey, { invoiceId, payment }, () => {
      const inv = find(invoiceId);
      if (!inv) return { ok: false, error: 'Invoice not found.' };
      const totalMinor = storedToMinor(inv.total, inv.currency);
      const check = checkPayment({ ...inv, totalMinor }, payment.amountMinor, inv.currency);
      if ('error' in check) return { ok: false, error: check.error };
      const record: PaymentRecord = {
        id: `payment-${++seq}-${opKey.slice(0, 8)}`, invoiceId, amountMinor: payment.amountMinor, currency: inv.currency,
        receivedOn: payment.receivedOn, reference: payment.reference, createdAt: store.now(),
      };
      const payments = [...(inv.payments ?? []), record];
      const s = standing({ ...inv, totalMinor, payments }, payment.receivedOn);
      const next: Invoice = { ...inv, payments, status: s.kind === 'paid' ? 'paid' : 'invoiced', paidAt: s.kind === 'paid' ? `${payment.receivedOn}T12:00:00.000Z` : null };
      replace(next);
      return { ok: true, value: next };
    }),

    reversePayment: (opKey, invoiceId, paymentId, reason) => once(opKey, { invoiceId, paymentId, reason }, () => {
      const inv = find(invoiceId);
      if (!inv) return { ok: false, error: 'Invoice not found.' };
      const check = checkReversal(inv.payments ?? [], paymentId);
      if ('error' in check) return { ok: false, error: check.error };
      if (!reason.trim()) return { ok: false, error: 'Add a reason for the reversal.' };
      const original = inv.payments!.find(p => p.id === paymentId)!;
      const record: PaymentRecord = { ...original, id: `reversal-${++seq}`, reverses: paymentId, reason, createdAt: store.now() };
      const next: Invoice = { ...inv, payments: [...inv.payments!, record], status: 'invoiced', paidAt: null };
      replace(next);
      return { ok: true, value: next };
    }),

    voidInvoice: (opKey, invoiceId) => once(opKey, { invoiceId }, () => {
      const inv = find(invoiceId);
      if (!inv || inv.status === 'draft') return { ok: false, error: 'Only issued invoices can be voided.' };
      if (inv.status === 'void') return { ok: true, value: inv };
      if ((inv.payments ?? []).reduce((s, p) => s + (p.reverses ? -p.amountMinor : p.amountMinor), 0) > 0) {
        return { ok: false, error: 'Reverse its payments before voiding this invoice.' };
      }
      // The number and document stay in history; its work becomes available once.
      const next: Invoice = { ...inv, status: 'void' };
      replace(next);
      return { ok: true, value: next };
    }),
  };
}

/** Until the ledger migration is verified, production cannot store the new records. */
export const unavailableRepository: BillingRepository = {
  available: false,
  saveDraft: async () => ({ ok: false, error: 'Saving drafts arrives with the billing update.' }),
  discardDraft: async () => ({ ok: true, value: undefined }),
  issue: async () => ({ ok: false, error: 'Issuing from this screen arrives with the billing update.' }),
  markSent: async () => ({ ok: false, error: 'Marking sent arrives with the billing update.' }),
  recordPayment: async () => ({ ok: false, error: 'Recording payments arrives with the billing update.' }),
  reversePayment: async () => ({ ok: false, error: 'Recording payments arrives with the billing update.' }),
  voidInvoice: async () => ({ ok: false, error: 'Voiding arrives with the billing update.' }),
};

let activeRepository: BillingRepository = unavailableRepository;
/** The repository the Billing screen writes through (the sample installs its in-memory one). */
export function getBillingRepository() { return activeRepository; }
export function setBillingRepository(repository: BillingRepository) { activeRepository = repository; }
