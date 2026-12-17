/*
 * What each billing project has available to invoice, and why.
 *
 * Work is subtracted per task occurrence: minutes already claimed by issued
 * invoices and by other saved drafts are not available again, whatever date
 * filter is applied. Older invoices only recorded hours per tag, so they
 * cannot say which tasks they covered. Work dated after a project's last such
 * invoice cannot have been on it and stays available; earlier work is covered
 * when the old invoices account for all of it, and otherwise is held for
 * review instead of being billed twice.
 */
import { hourlyAmount, isSupportedCurrency, quantityAmount, toMinor, type MinorUnits } from './money';
import { attribute, inRange, resolveWork, type AttributedWork, type DateRange, type ProjectSettings, type WorkTask } from './work';
import { cleanUnit, unitText, type ChargeUnit } from './units';
import { lastInvoicedFor } from './history';
import { analyzeEarlierWork, type EarlierAnalysis, type EarlierDecision, type EarlierInvoice } from './earlier';
import { analyzeContinuity, poolKey, type ContinuityAnswer, type ContinuityResult, type EstablishedPool, type OpeningClaim, type PoolStatus } from './continuity';

/** The unit for a quantity, as people wrote it. A label only: it never changes an amount. */
export function unitLabel(unit: ChargeUnit, quantity: number) {
  return unitText(unit, quantity);
}

/** A confirmed (issued) or reserved (saved draft) claim on a task's minutes. */
export interface WorkAllocation { invoiceId: string; taskId: string; minutes: number; state: 'issued' | 'draft' }
export interface ChargeAllocation { invoiceId: string; chargeId: string; quantity: number; state: 'issued' | 'draft' }

/** An invoice as recorded before task-level allocations existed. */
export interface LegacyInvoice {
  id: string;
  invoiceNumber: string;
  issuedAt: string;
  status: string;
  items: { tagValue: string; rateType: 'hourly' | 'flat'; hours: number; amount: number }[];
}

export interface Charge {
  id: string;
  description: string;
  unit: ChargeUnit;
  /** Quantity configured on the project. */
  quantity: number;
  /** Quantity not yet billed and ready to invoice. */
  remaining: number;
  /** Marked ready to invoice (older charges always are). */
  ready: boolean;
  /** Quantity not yet billed but not marked ready: not unbilled yet. */
  waiting: number;
  /** Quantity held because an open earlier invoice may already include it (earlier-work model only). */
  held?: number;
  unitMinor: MinorUnits;
  amountMinor: MinorUnits;
}

export type ProjectIssue =
  | { kind: 'missing-client' }
  | { kind: 'missing-rate' }
  /** "Decide later": work exists and the project has no price yet. */
  | { kind: 'needs-price'; minutes: number }
  | { kind: 'unsupported-currency' }
  | { kind: 'legacy-review'; minutes: number; coveredMinutes: number; invoiceNumbers: string[] }
  | { kind: 'over-allocated'; taskIds: string[] }
  /** Continuity model: billing history is incomplete, so nothing is offered as available. */
  | { kind: 'history-unavailable' }
  /** Earlier-work model: open earlier invoice lines hold this project's work. */
  | { kind: 'earlier-review'; reviewMinutes: number; heldMinor: MinorUnits; excessMinutes: number; invoiceNumbers: string[] };

export interface WorkLine extends AttributedWork {
  /** Minutes still available on this occurrence. */
  remaining: number;
  /** Held for review because an older invoice may already include it. */
  held: boolean;
  /** Earlier-work model: minutes billed (incl. confirmed earlier matches), reserved and excluded. */
  billedMinutes?: number;
  reservedMinutes?: number;
  excludedMinutes?: number;
  /** Continuity model: covered in aggregate by earlier invoices (listed under Earlier work, never drafted). */
  earlier?: boolean;
}

/** Continuity model: a project's earlier invoices, compared in aggregate. */
export interface EarlierCoverage {
  status: PoolStatus;
  cutoff: string;
  /** Completed work up to the cutoff. */
  completedMinutes: number;
  previouslyInvoicedMinutes: number;
  /** Newer task-level claims on that work. */
  invoicedSinceMinutes: number;
  reservedMinutes: number;
  /** Reliable remaining balance, not linked to tasks. */
  availableMinutes: number;
  unresolvedMinutes: number;
  accountedMinutes: number;
  excessMinutes: number;
  estimatedMinutes: number;
  /** Who the earlier invoices went to, as recorded (a project can change clients). */
  invoicedClients: { name: string; minutes: number }[];
}

export interface ProjectSummary {
  tag: string;
  settingsId: string;
  clientKey: string;
  clientId: string | null;
  clientName: string;
  currency: string;
  rateType: 'hourly' | 'flat';
  rateMinor: MinorUnits;
  /** Completed work owned by this project, inside the date filter. */
  work: WorkLine[];
  completedMinutes: number;
  availableMinutes: number;
  heldMinutes: number;
  charges: Charge[];
  /** Unbilled amount ready to invoice (excludes held work). */
  amountMinor: MinorUnits;
  /** Fixed fees not yet marked ready to invoice (shown as Upcoming): not unbilled. */
  waitingMinor: MinorUnits;
  issues: ProjectIssue[];
  /** Continuity model only. */
  earlier?: EarlierCoverage;
  /** Continuity model: fee amount held by an open question; kept out of amountMinor. */
  heldFeeMinor?: MinorUnits;
  /**
   * Continuity model: the part of availableMinutes that is the earlier
   * balance (no task links; 0 under a date filter), and its stable key. A
   * draft bills it from this key, never by picking tasks.
   */
  openingMinutes?: number;
  openingKey?: string;
}

export function clientKeyOf(clientId: string | null, clientName: string) {
  if (clientId) return `id:${clientId}`;
  const name = clientName.trim().toLowerCase();
  return name ? `name:${name}` : 'none';
}

/**
 * A project's fixed charges with stable ids; legacy rows without ids are keyed by position.
 *
 * A project can mix fixed charges with hourly time. rateType now only says what
 * happens to time on the project itself: 'hourly' charges it at hourlyRate,
 * 'flat' includes it. An hourly project only counts charges saved by the
 * charges editor (they carry readyAt); older hourly rows can hold leftover
 * items from a type switch, which were never billed and stay that way.
 */
export function projectCharges(p: ProjectSettings): Omit<Charge, 'remaining' | 'amountMinor' | 'waiting'>[] {
  if (!isSupportedCurrency(p.currency)) return [];
  const own = p.rateType === 'flat' ? p.flatItems : p.flatItems.filter(it => 'readyAt' in it);
  const items = own.length > 0 ? own
    : p.rateType === 'flat' && p.flatRate > 0 ? [{ description: '', amount: p.flatRate, quantity: 1 }] : [];
  return items.map((it, i) => ({
    id: it.id || `${p.id}:charge:${i}`,
    description: (it.description || '').trim(),
    // Kept as written (older codes included); '' when a charge has no unit.
    unit: cleanUnit(it.unit),
    quantity: it.quantity === null || it.quantity === undefined ? 1 : Math.max(0, Number(it.quantity) || 0),
    unitMinor: toMinor(Number(it.amount) || 0, p.currency),
    ready: !('readyAt' in it) || it.readyAt === undefined || !!it.readyAt,
  }))
    // A blank placeholder (no description, no price) is not a charge.
    .filter(c => c.description !== '' || c.unitMinor !== 0);
}

/** The configured total of a fixed-fee project: Σ quantity × unit price. */
export function flatTotalMinor(p: ProjectSettings): MinorUnits {
  return projectCharges(p).reduce((s, c) => s + quantityAmount(c.unitMinor, c.quantity), 0);
}

export interface Ledger {
  work: WorkAllocation[];
  charges: ChargeAllocation[];
  legacy: LegacyInvoice[];
  /** Claims on a project's earlier balance (continuity model). */
  openings?: OpeningClaim[];
}

export interface SummaryOptions {
  range?: DateRange;
  /** A saved draft being edited: its own reservations do not count against it. */
  excludeInvoiceId?: string;
  /**
   * Use the earlier-work model (src/lib/billing/earlier.ts) instead of the
   * pooled tag-level subtraction of ledger.legacy. Opt-in until reviewed.
   */
  earlier?: { invoices: EarlierInvoice[]; decisions: EarlierDecision[] };
  /**
   * Use the automatic continuity model (src/lib/billing/continuity.ts) for
   * earlier invoices. Sample-only until verified.
   */
  continuity?: { invoices: EarlierInvoice[]; answers?: ContinuityAnswer[]; established?: EstablishedPool[]; generatedNames?: (tag: string) => string[] };
  /**
   * History did not load completely (failed load, missing pages, a row without
   * a version). Nothing is offered as available: an empty history must never
   * read as "nothing was invoiced".
   */
  historyUnavailable?: boolean;
  /** Last earlier-invoice day per tag (src/lib/billing/history.ts): history under grouping folders. */
  invoicedThrough?: Map<string, string>;
}

export interface BillingOverview {
  projects: ProjectSummary[];
  /** Present with the earlier-work model. */
  earlier?: EarlierAnalysis;
  /** Present with the continuity model. */
  continuity?: ContinuityResult;
  /**
   * Work under a grouping folder whose tag has no billing settings. When the
   * tag was invoiced before, work up to its last invoice is history;
   * newerMinutes is what came after (all of it when never invoiced).
   */
  review: { tag: string; anchorTag: string; minutes: number; invoicedThrough?: string | null; newerMinutes: number }[];
}

export function summarizeProjects(
  tasks: WorkTask[], settings: ProjectSettings[], ledger: Ledger, options: SummaryOptions = {},
): BillingOverview {
  const byTag = new Map(settings.map(s => [s.tagValue, s]));
  // Resolve all-time work: billing history never depends on the date filter.
  const { byProject, review } = resolveWork(tasks, settings);

  const counted = (state: 'issued' | 'draft', invoiceId: string) =>
    invoiceId !== options.excludeInvoiceId && (state === 'issued' || state === 'draft');
  const claimed = new Map<string, number>();
  for (const a of ledger.work) {
    if (counted(a.state, a.invoiceId)) claimed.set(a.taskId, (claimed.get(a.taskId) ?? 0) + a.minutes);
  }
  const chargeUsed = new Map<string, number>();
  for (const a of ledger.charges) {
    if (counted(a.state, a.invoiceId)) chargeUsed.set(a.chargeId, (chargeUsed.get(a.chargeId) ?? 0) + a.quantity);
  }

  const analysis = options.earlier ? analyzeEarlierWork({
    tasks, settings, claims: { work: ledger.work, charges: ledger.charges },
    earlier: options.earlier.invoices, decisions: options.earlier.decisions, excludeInvoiceId: options.excludeInvoiceId,
  }) : null;
  const continuity = !analysis && options.continuity ? analyzeContinuity({
    tasks, settings, claims: { work: ledger.work, charges: ledger.charges, openings: ledger.openings }, earlier: options.continuity.invoices,
    answers: options.continuity.answers, established: options.continuity.established,
    generatedNames: options.continuity.generatedNames, excludeInvoiceId: options.excludeInvoiceId,
  }) : null;

  // Older tag-level invoices, mapped to today's owning project (baseline model only).
  const legacy = new Map<string, { minutes: number; flat: boolean; lastDay: string; numbers: string[] }>();
  for (const inv of analysis || continuity ? [] : ledger.legacy) {
    for (const it of inv.items) {
      const a = attribute(it.tagValue, byTag);
      const owner = a.kind === 'project' ? a.project.tagValue : it.tagValue;
      const entry = legacy.get(owner) ?? { minutes: 0, flat: false, lastDay: '', numbers: [] };
      if (it.rateType === 'flat') entry.flat = true;
      else entry.minutes += Math.round((Number(it.hours) || 0) * 60);
      const day = inv.issuedAt.slice(0, 10);
      if (day > entry.lastDay) entry.lastDay = day;
      if (!entry.numbers.includes(inv.invoiceNumber)) entry.numbers.push(inv.invoiceNumber);
      legacy.set(owner, entry);
    }
  }

  const projects: ProjectSummary[] = [];
  for (const p of settings) {
    if (!p.billable) continue;
    const supported = isSupportedCurrency(p.currency);
    const all = byProject.get(p.tagValue) ?? [];
    const issues: ProjectIssue[] = [];
    const over: string[] = [];
    const lines: WorkLine[] = all.map(w => {
      const b = analysis?.sources.get(w.taskId);
      if (b) {
        if (b.overclaimed > 0) over.push(w.taskId);
        return {
          ...w, remaining: b.held > 0 ? b.held : b.available, held: b.held > 0,
          billedMinutes: b.billed, reservedMinutes: b.reserved, excludedMinutes: b.excluded,
        };
      }
      if (continuity?.earlierTaskIds.has(w.taskId)) {
        // Counted in the project's earlier balance; never offered task by task.
        return { ...w, remaining: 0, held: false, earlier: true };
      }
      const used = claimed.get(w.taskId) ?? 0;
      if (used > w.minutes) over.push(w.taskId);
      return { ...w, remaining: Math.max(0, w.minutes - used), held: false };
    });

    const old = legacy.get(p.tagValue);
    if (old && old.minutes > 0) {
      const candidates = lines.filter(l => l.date <= old.lastDay && l.remaining > 0);
      const candidateMinutes = candidates.reduce((s, l) => s + l.remaining, 0);
      if (old.minutes >= candidateMinutes) {
        // Older invoices account for at least all of this work.
        for (const l of candidates) l.remaining = 0;
      } else {
        for (const l of candidates) l.held = true;
        issues.push({ kind: 'legacy-review', minutes: candidateMinutes, coveredMinutes: old.minutes, invoiceNumbers: old.numbers });
      }
    }
    if (analysis) {
      const rows = analysis.review.filter(r => r.projectTag === p.tagValue);
      if (rows.length) {
        issues.push({
          kind: 'earlier-review',
          reviewMinutes: rows.reduce((s, r) => s + r.reviewMinutes, 0),
          heldMinor: rows.reduce((s, r) => s + r.heldMinor, 0),
          excessMinutes: rows.reduce((s, r) => s + r.excessMinutes, 0),
          invoiceNumbers: [...new Set(rows.flatMap(r => r.invoiceNumbers))],
        });
      }
    }
    if (over.length) issues.push({ kind: 'over-allocated', taskIds: over });

    const inScope = options.range ? lines.filter(l => inRange(l.date, options.range!)) : lines;
    const pools = continuity?.pools.filter(x => x.projectTag === p.tagValue) ?? [];
    const sum = (k: 'completedMinutes' | 'invoicedMinutes' | 'issuedMinutes' | 'reservedMinutes' | 'openingMinutes' | 'unresolvedMinutes' | 'accountedMinutes' | 'excessMinutes' | 'estimatedMinutes') => pools.reduce((s, x) => s + x[k], 0);
    const coverage: EarlierCoverage | undefined = pools.length ? {
      status: pools.some(x => x.status === 'attention') ? 'attention' : pools.some(x => x.status === 'partial') ? 'partial' : pools.some(x => x.status === 'over-invoiced') ? 'over-invoiced' : 'balanced',
      cutoff: pools.reduce((d, x) => (x.cutoff > d ? x.cutoff : d), ''),
      completedMinutes: sum('completedMinutes'), previouslyInvoicedMinutes: sum('invoicedMinutes'), invoicedSinceMinutes: sum('issuedMinutes'),
      reservedMinutes: sum('reservedMinutes'), availableMinutes: sum('openingMinutes'), unresolvedMinutes: sum('unresolvedMinutes'),
      accountedMinutes: sum('accountedMinutes'), excessMinutes: sum('excessMinutes'), estimatedMinutes: sum('estimatedMinutes'),
      invoicedClients: pools.flatMap(x => x.invoicedClients).reduce<{ name: string; minutes: number }[]>((out, c) => {
        const hit = out.find(o => o.name.trim().toLowerCase() === c.name.trim().toLowerCase());
        if (hit) hit.minutes += c.minutes; else out.push({ name: c.name, minutes: c.minutes });
        return out;
      }, []),
    } : undefined;
    // The earlier balance is an aggregate with no dates of its own: a date filter never recreates or splits it.
    const opening = options.range ? 0 : coverage?.availableMinutes ?? 0;
    const available = inScope.filter(l => !l.held).reduce((s, l) => s + l.remaining, 0) + opening;
    const held = inScope.filter(l => l.held).reduce((s, l) => s + l.remaining, 0);
    const rateMinor = supported ? toMinor(p.hourlyRate, p.currency) : 0;

    const charges: Charge[] = projectCharges(p).map(c => {
      const cb = analysis?.charges.get(c.id);
      if (cb) {
        return { ...c, remaining: cb.ready, waiting: cb.upcoming, held: cb.held, amountMinor: quantityAmount(c.unitMinor, cb.ready) };
      }
      if (continuity) {
        const held = continuity.chargeHeld.get(c.id) ?? 0;
        const free = Math.max(0, c.quantity - (chargeUsed.get(c.id) ?? 0) - (continuity.chargeBilled.get(c.id) ?? 0) - held);
        const remaining = c.ready ? free : 0;
        return { ...c, remaining, waiting: c.ready ? 0 : free, held, amountMinor: quantityAmount(c.unitMinor, remaining) };
      }
      const left = old?.flat ? 0 : Math.max(0, c.quantity - (chargeUsed.get(c.id) ?? 0));
      // A fixed fee becomes unbilled when it is marked ready, not when work starts.
      const remaining = c.ready ? left : 0;
      return { ...c, remaining, waiting: c.ready ? 0 : left, amountMinor: quantityAmount(c.unitMinor, remaining) };
    });
    const waitingMinor = supported ? charges.reduce((s, c) => s + quantityAmount(c.unitMinor, c.waiting), 0) : 0;

    if (!supported) issues.push({ kind: 'unsupported-currency' });
    if (!p.clientId && !p.clientName.trim()) issues.push({ kind: 'missing-client' });
    // Decide later: no fixed charges and time not charged. (An hourly project at $0 keeps its own check.)
    const unpriced = p.rateType === 'flat' && charges.length === 0;
    const workedMinutes = inScope.reduce((s, l) => s + l.minutes, 0);
    if (unpriced && workedMinutes > 0) issues.push({ kind: 'needs-price', minutes: workedMinutes });
    else if (p.rateType === 'hourly' && rateMinor === 0 && available > 0) issues.push({ kind: 'missing-rate' });

    // Time on the project itself (when charged) plus fixed charges that are ready.
    let amountMinor = !supported ? 0
      : (p.rateType === 'hourly' ? hourlyAmount(rateMinor, available) : 0) + charges.reduce((s, c) => s + c.amountMinor, 0);
    let offered = available;
    if (options.historyUnavailable) {
      issues.push({ kind: 'history-unavailable' });
      amountMinor = 0;
      offered = 0;
    }

    projects.push({
      tag: p.tagValue, settingsId: p.id, clientKey: clientKeyOf(p.clientId, p.clientName),
      clientId: p.clientId, clientName: p.clientName.trim(), currency: (p.currency || '').toUpperCase(),
      rateType: p.rateType, rateMinor, work: inScope,
      completedMinutes: inScope.reduce((s, l) => s + l.minutes, 0),
      availableMinutes: offered, heldMinutes: held, charges, amountMinor, waitingMinor, issues,
      ...(coverage ? { earlier: coverage } : {}),
      ...(continuity ? { heldFeeMinor: supported ? charges.reduce((s, c) => s + quantityAmount(c.unitMinor, c.held ?? 0), 0) : 0 } : {}),
      ...(coverage ? { openingMinutes: options.historyUnavailable ? 0 : opening, openingKey: poolKey(p.tagValue, p.currency) } : {}),
    });
  }

  return {
    projects,
    ...(analysis ? { earlier: analysis } : {}),
    ...(continuity ? { continuity } : {}),
    review: review
      .map(r => {
        const items = r.items.filter(i => !options.range || inRange(i.date, options.range));
        // undefined: no history given (baseline); null: never invoiced.
        const through = options.invoicedThrough ? lastInvoicedFor(r.tag, options.invoicedThrough) : undefined;
        return {
          tag: r.tag, anchorTag: r.anchorTag, minutes: items.reduce((s, i) => s + i.minutes, 0), invoicedThrough: through,
          newerMinutes: items.filter(i => !through || i.date > through).reduce((s, i) => s + i.minutes, 0),
        };
      })
      .filter(r => r.minutes > 0),
  };
}

export interface ClientGroup {
  clientKey: string;
  clientId: string | null;
  clientName: string;
  currency: string;
  projects: ProjectSummary[];
  amountMinor: MinorUnits;
}

/** One row per client and currency; currencies are never added together. */
export function groupByClient(projects: ProjectSummary[]): ClientGroup[] {
  const groups = new Map<string, ClientGroup>();
  for (const p of projects) {
    const key = `${p.clientKey}|${p.currency}`;
    const g = groups.get(key) ?? { clientKey: p.clientKey, clientId: p.clientId, clientName: p.clientName, currency: p.currency, projects: [], amountMinor: 0 };
    g.projects.push(p);
    g.amountMinor += p.amountMinor;
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => b.amountMinor - a.amountMinor || a.clientName.localeCompare(b.clientName));
}

/** Totals per currency, for headline summaries. */
export function totalsByCurrency(items: { currency: string; amountMinor: MinorUnits }[]) {
  const totals = new Map<string, MinorUnits>();
  for (const i of items) totals.set(i.currency, (totals.get(i.currency) ?? 0) + i.amountMinor);
  return [...totals.entries()].map(([currency, amountMinor]) => ({ currency, amountMinor }));
}
