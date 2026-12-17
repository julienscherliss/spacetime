/*
 * Supabase-backed BillingRepository calling the transactional SQL ledger
 * functions in supabase/migrations/20261215120000_client_invoicing_ledger.sql.
 *
 * Every mutation executes inside one Postgres transaction with an operation key,
 * then reloads billing state from Postgres so drafts, issued invoices,
 * allocations, payments, and earlier balances stay identical to server truth.
 */
import { supabase } from '@/integrations/supabase/client';
import { useBillingStore, type Invoice } from '@/store/billingStore';
import { useClientStore } from '@/store/clientStore';
import { useEarlierWorkStore } from '@/store/earlierWorkStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useTaskStore } from '@/store/taskStore';
import { checkPayment } from './lifecycle';
import { isBlankLine, validateDraft, type Draft, type DraftLine, type ValidationContext } from './draft';
import { ledgerFromInvoices } from './ledger';
import { normalizeHistory } from './earlier';
import { generatedNames } from './labels';
import { invoicedThrough, withHistoryClients } from './history';
import { fromMinor, storedToMinor } from './money';
import { summarizeProjects, type ProjectSummary } from './projects';
import { cleanUnit } from './units';
import { newOpKey, type BillingRepository, type Result } from './repository';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeUuid(id: string): string {
  const trimmed = id.trim();
  const stripped = trimmed.startsWith('draft-') ? trimmed.slice('draft-'.length) : trimmed;
  if (UUID_RE.test(stripped)) return stripped;
  return newOpKey();
}

function toDecimalString(minor: number, currency: string, signed = false): string {
  const value = fromMinor(minor, currency);
  const clamped = signed ? value : Math.max(0, value);
  return String(Number(clamped.toFixed(2)));
}

export interface ServerDraftLine {
  id: string;
  kind: 'time' | 'charge' | 'manual';
  settings_id?: string;
  project_tag: string;
  description: string;
  unit?: string;
  minutes: number;
  quantity: string;
  rate: string;
  adjustment: string;
  charge_id?: string;
  sources: { task_id: string; minutes: number }[];
  balance?: { key: string; minutes: number };
}

export function parseServerDraftLines(raw: unknown, currency: string): DraftLine[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, idx) => {
    const l = (item ?? {}) as Record<string, unknown>;
    const kind = l.kind === 'time' || l.kind === 'charge' ? l.kind : 'manual';
    const rawBalance = l.balance && typeof l.balance === 'object' ? (l.balance as Record<string, unknown>) : null;
    const rawSources = Array.isArray(l.sources) ? l.sources : [];
    return {
      id: typeof l.id === 'string' && l.id ? l.id : `line-${idx}`,
      kind,
      ...(typeof l.project_tag === 'string' && l.project_tag ? { projectTag: l.project_tag } : {}),
      description: String(l.description ?? ''),
      unit: kind === 'time' ? 'hour' : cleanUnit(typeof l.unit === 'string' ? l.unit : ''),
      minutes: kind === 'time' ? Math.max(0, Math.round(Number(l.minutes) || 0)) : 0,
      quantity: kind === 'time' ? 0 : Math.max(0, Number(l.quantity) || 0),
      rateMinor: storedToMinor(Number(l.rate) || 0, currency),
      ...(typeof l.charge_id === 'string' && l.charge_id ? { chargeId: l.charge_id } : {}),
      sources: rawSources
        .map(s => {
          const src = (s ?? {}) as Record<string, unknown>;
          return { taskId: String(src.task_id ?? ''), minutes: Math.max(0, Math.round(Number(src.minutes) || 0)) };
        })
        .filter(s => s.taskId && s.minutes > 0),
      ...(rawBalance && typeof rawBalance.key === 'string' && Number(rawBalance.minutes) > 0
        ? { opening: { key: rawBalance.key, minutes: Math.round(Number(rawBalance.minutes)) } }
        : {}),
      adjustmentMinor: storedToMinor(Number(l.adjustment) || 0, currency),
    };
  });
}

function serializeLines(draft: Draft, chargeIdsBySynthetic: Map<string, string>): { ok: true; lines: ServerDraftLine[] } | { ok: false; error: string } {
  const settings = useBillingStore.getState().settings;
  const out: ServerDraftLine[] = [];
  for (const line of draft.lines) {
    if (isBlankLine(line)) continue;
    const tag = line.projectTag ?? '';
    let settingsId: string | undefined;
    if (line.kind !== 'manual') {
      const s = settings.find(x => x.tagValue === tag);
      if (!s) return { ok: false, error: `Billing settings for ${tag || 'this project'} could not be found.` };
      settingsId = s.id;
    }
    const unit = line.kind === 'time' ? 'hour' : cleanUnit(line.unit);
    const chargeId = line.kind === 'charge'
      ? (line.chargeId && chargeIdsBySynthetic.get(line.chargeId)) ?? line.chargeId
      : undefined;
    if (line.kind === 'charge' && !chargeId) {
      return { ok: false, error: `Fixed charge "${line.description || tag}" is missing an identifier. Save project pricing and try again.` };
    }
    out.push({
      id: line.id,
      kind: line.kind,
      ...(settingsId ? { settings_id: settingsId } : {}),
      project_tag: tag,
      description: line.description.trim(),
      ...(unit ? { unit } : {}),
      minutes: line.kind === 'time' ? Math.max(0, Math.round(line.minutes)) : 0,
      quantity: line.kind === 'time' ? '0' : String(Number(Math.max(0, line.quantity).toFixed(2))),
      rate: toDecimalString(line.rateMinor, draft.currency, false),
      adjustment: toDecimalString(line.adjustmentMinor, draft.currency, true),
      ...(chargeId ? { charge_id: chargeId } : {}),
      sources: line.kind === 'time' ? line.sources.map(s => ({ task_id: s.taskId, minutes: Math.round(s.minutes) })) : [],
      ...(line.kind === 'time' && line.opening && line.opening.minutes > 0
        ? { balance: { key: line.opening.key, minutes: Math.round(line.opening.minutes) } }
        : {}),
    });
  }
  if (out.length === 0) return { ok: false, error: 'Add at least one billable line.' };
  return { ok: true, lines: out };
}

function currentProjectsFromStores(excludeInvoiceId?: string): ProjectSummary[] {
  const billing = useBillingStore.getState();
  const tasks = useTaskStore.getState().tasks;
  const categories = useLibraryStore.getState().categories;
  const clients = useClientStore.getState().clients;
  const earlier = useEarlierWorkStore.getState();
  const effectiveSettings = earlier.model === 'automatic'
    ? withHistoryClients(billing.settings, billing.invoices, clients)
    : billing.settings;
  const projectTags = effectiveSettings.filter(s => s.billable && !s.parentOnly).map(s => s.tagValue);
  const labelCtx = { categories, projectTags };
  const earlyInvoices = normalizeHistory(billing.invoices.filter(i => !i.allocations && i.status !== 'draft'), earlier.sourceSchema).earlier;
  return summarizeProjects(tasks, effectiveSettings, ledgerFromInvoices(billing.invoices), {
    excludeInvoiceId,
    continuity: earlier.model === 'automatic' ? {
      invoices: earlyInvoices,
      answers: earlier.answers,
      generatedNames: (tag: string) => generatedNames(tag, labelCtx),
    } : undefined,
    invoicedThrough: earlier.model === 'automatic' ? invoicedThrough(billing.invoices) : undefined,
  }).projects;
}

async function ensureChargeIds(draft: Draft): Promise<Result<Map<string, string>>> {
  const remapped = new Map<string, string>();
  const syntheticTags = new Set<string>();
  for (const line of draft.lines) {
    if (isBlankLine(line) || line.kind !== 'charge' || !line.chargeId) continue;
    if (line.chargeId.includes(':charge:') && line.projectTag) syntheticTags.add(line.projectTag);
  }
  for (const tag of syntheticTags) {
    const before = useBillingStore.getState().settings.find(s => s.tagValue === tag);
    if (!before) return { ok: false, error: `Billing settings for ${tag} could not be found.` };
    const r = await useBillingStore.getState().upsertSettings(tag, { flatItems: before.flatItems });
    if ('error' in r) return { ok: false, error: r.error };
    const after = useBillingStore.getState().settings.find(s => s.tagValue === tag);
    if (!after) return { ok: false, error: `Updated billing settings for ${tag} could not be loaded.` };
    before.flatItems.forEach((it, idx) => {
      const syntheticId = it.id && it.id.includes(':charge:') ? it.id : `${before.id}:charge:${idx}`;
      const persistedId = after.flatItems[idx]?.id;
      if (persistedId && !persistedId.includes(':charge:')) remapped.set(syntheticId, persistedId);
    });
  }
  return { ok: true, value: remapped };
}

async function ensureOpeningBalances(draft: Draft, ctx?: ValidationContext): Promise<Result> {
  const openingKeys = new Map<string, { projectTag: string; minMinutes: number }>();
  for (const line of draft.lines) {
    if (isBlankLine(line) || line.kind !== 'time' || !line.opening || line.opening.minutes <= 0) continue;
    const prev = openingKeys.get(line.opening.key);
    openingKeys.set(line.opening.key, {
      projectTag: line.projectTag ?? prev?.projectTag ?? '',
      minMinutes: Math.max(prev?.minMinutes ?? 0, Math.round(line.opening.minutes)),
    });
  }
  if (openingKeys.size === 0) return { ok: true, value: undefined };

  const billing = useBillingStore.getState();
  const known = new Set(billing.earlierBalances.map(b => b.balanceKey));
  const missing = [...openingKeys.entries()].filter(([key]) => !known.has(key));
  if (missing.length === 0) return { ok: true, value: undefined };

  const projects = ctx?.projects ?? currentProjectsFromStores(normalizeUuid(draft.id));
  for (const [key, req] of missing) {
    const project = projects.find(p => p.openingKey === key || p.tag === req.projectTag);
    const settings = billing.settings.find(s => s.tagValue === (project?.tag ?? req.projectTag));
    if (!project?.earlier || !settings) {
      return { ok: false, error: 'Earlier balance details could not be established. Reload Billing and try again.' };
    }
    const minutes = Math.max(req.minMinutes, Math.round(project.openingMinutes ?? req.minMinutes));
    const { data, error } = await supabase.rpc('billing_establish_balance' as never, {
      p_op_key: newOpKey(),
      p_balance: {
        key,
        settings_id: settings.id,
        cutoff: project.earlier.cutoff,
        minutes,
        evidence: {
          rulesVersion: 1,
          completedMinutes: project.earlier.completedMinutes,
          previouslyInvoicedMinutes: project.earlier.previouslyInvoicedMinutes,
          invoicedSinceMinutes: project.earlier.invoicedSinceMinutes,
        },
      },
    } as never);
    if (error) return { ok: false, error: friendlyError(error), conflict: error.code === '40001' };
    const row = (data ?? {}) as Record<string, unknown>;
    useBillingStore.setState(s => ({
      earlierBalances: [
        ...s.earlierBalances.filter(b => b.balanceKey !== key),
        {
          id: String(row.id ?? key),
          balanceKey: key,
          settingsId: settings.id,
          projectTag: settings.tagValue,
          currency: settings.currency,
          cutoff: project.earlier!.cutoff,
          minutes,
        },
      ],
    }));
  }
  return { ok: true, value: undefined };
}

function friendlyError(err: { message?: string; code?: string } | null | undefined, fallback = 'The billing action could not be saved.'): string {
  const msg = err?.message?.trim();
  if (!msg) return fallback;
  return msg;
}

function serializeDraft(draft: Draft, notes: string, lines: ServerDraftLine[]) {
  return {
    id: normalizeUuid(draft.id),
    client_id: draft.clientId,
    client_name: draft.clientName,
    client_key: draft.clientKey,
    currency: draft.currency,
    revision: draft.revision,
    notes,
    lines,
  };
}

export function createSupabaseRepository(): BillingRepository {
  async function reloadAndFind(invoiceId: string): Promise<Invoice | undefined> {
    await useBillingStore.getState().load({ force: true });
    return useBillingStore.getState().invoices.find(i => i.id === invoiceId);
  }

  return {
    get available() {
      return useBillingStore.getState().ledgerAvailable;
    },

    async saveDraft(opKey, draft, notes) {
      const chargeMap = await ensureChargeIds(draft);
      if ('error' in chargeMap) return chargeMap;
      const balanceReady = await ensureOpeningBalances(draft);
      if ('error' in balanceReady) return balanceReady;
      const serialized = serializeLines(draft, chargeMap.value);
      if ('error' in serialized) return serialized;
      const pDraft = serializeDraft(draft, notes, serialized.lines);

      const { error } = await supabase.rpc('billing_save_draft' as never, {
        p_op_key: opKey,
        p_draft: pDraft,
      } as never);
      if (error) return { ok: false, error: friendlyError(error), conflict: error.code === '40001' };

      const saved = await reloadAndFind(pDraft.id);
      if (!saved) return { ok: false, error: 'Draft saved, but updated billing records could not be reloaded.' };
      return { ok: true, value: saved };
    },

    async discardDraft(opKey, invoiceId) {
      const id = normalizeUuid(invoiceId);
      const { error } = await supabase.rpc('billing_discard_draft' as never, {
        p_op_key: opKey,
        p_draft_id: id,
      } as never);
      if (error) return { ok: false, error: friendlyError(error), conflict: error.code === '40001' };
      await useBillingStore.getState().load({ force: true });
      return { ok: true, value: undefined };
    },

    async issue(opKey, input, ctx) {
      const problems = validateDraft(input.draft, ctx);
      if (problems.length) return { ok: false, error: problems[0].message };
      const chargeMap = await ensureChargeIds(input.draft);
      if ('error' in chargeMap) return chargeMap;
      const balanceReady = await ensureOpeningBalances(input.draft, ctx);
      if ('error' in balanceReady) return balanceReady;
      const serialized = serializeLines(input.draft, chargeMap.value);
      if ('error' in serialized) return serialized;
      const pDraft = serializeDraft(input.draft, input.notes, serialized.lines);

      const { error } = await supabase.rpc('billing_issue' as never, {
        p_op_key: opKey,
        p_draft: pDraft,
        p_issue: {
          invoice_number: input.invoiceNumber.trim(),
          issue_date: input.issueDate,
          due_date: input.dueDate,
          notes: input.notes,
          snapshot: { ...input.snapshot, issueDate: input.issueDate },
        },
      } as never);
      if (error) return { ok: false, error: friendlyError(error), conflict: error.code === '40001' };

      const issued = await reloadAndFind(pDraft.id);
      if (!issued) return { ok: false, error: 'Invoice issued, but updated billing records could not be reloaded.' };
      return { ok: true, value: issued };
    },

    async markSent(opKey, invoiceId) {
      const { error } = await supabase.rpc('billing_mark_sent' as never, {
        p_op_key: opKey,
        p_invoice_id: invoiceId,
      } as never);
      if (error) return { ok: false, error: friendlyError(error), conflict: error.code === '40001' };
      const updated = await reloadAndFind(invoiceId);
      if (!updated) return { ok: false, error: 'Marked sent, but updated invoice could not be reloaded.' };
      return { ok: true, value: updated };
    },

    async recordPayment(opKey, invoiceId, payment) {
      const inv = useBillingStore.getState().invoices.find(i => i.id === invoiceId);
      if (!inv) return { ok: false, error: 'Invoice not found.' };
      const check = checkPayment({ ...inv, totalMinor: storedToMinor(inv.total, inv.currency) }, payment.amountMinor, inv.currency);
      if ('error' in check) return { ok: false, error: check.error };
      const amount = Number(toDecimalString(payment.amountMinor, inv.currency, false));

      const { error } = await supabase.rpc('billing_record_payment' as never, {
        p_op_key: opKey,
        p_invoice_id: invoiceId,
        p_amount: amount,
        p_currency: inv.currency,
        p_received_on: payment.receivedOn,
        p_reference: payment.reference?.trim() || null,
      } as never);
      if (error) return { ok: false, error: friendlyError(error), conflict: error.code === '40001' };
      const updated = await reloadAndFind(invoiceId);
      if (!updated) return { ok: false, error: 'Payment recorded, but updated invoice could not be reloaded.' };
      return { ok: true, value: updated };
    },

    async reversePayment(opKey, invoiceId, paymentId, reason) {
      if (!reason.trim()) return { ok: false, error: 'Add a reason for the reversal.' };
      const { error } = await supabase.rpc('billing_reverse_payment' as never, {
        p_op_key: opKey,
        p_payment_id: paymentId,
        p_reason: reason.trim(),
      } as never);
      if (error) return { ok: false, error: friendlyError(error), conflict: error.code === '40001' };
      const updated = await reloadAndFind(invoiceId);
      if (!updated) return { ok: false, error: 'Payment reversed, but updated invoice could not be reloaded.' };
      return { ok: true, value: updated };
    },

    async voidInvoice(opKey, invoiceId) {
      const { error } = await supabase.rpc('billing_void_invoice' as never, {
        p_op_key: opKey,
        p_invoice_id: invoiceId,
        p_reason: 'Voided',
      } as never);
      if (error) return { ok: false, error: friendlyError(error), conflict: error.code === '40001' };
      const updated = await reloadAndFind(invoiceId);
      if (!updated) return { ok: false, error: 'Invoice voided, but updated billing records could not be reloaded.' };
      return { ok: true, value: updated };
    },
  };
}
