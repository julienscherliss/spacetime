/*
 * Earlier invoices: invoices recorded before task-level billing, and the work
 * they might cover.
 *
 * An earlier invoice line is evidence that something was charged. Its hours,
 * rate or dates alone never prove which tasks it covered, so this module never
 * infers a match from an exact sum, a shared latest date, a similar text or
 * oldest-first selection. Instead each open line *holds* the work it could
 * plausibly cover until the owner decides:
 *
 * - match: exact task minutes or charge quantities assigned to a line;
 * - line-without-work: part of a line confirmed to have no task behind it;
 * - close: one reviewed set of work for a project is excluded from future
 *   billing (it says nothing about which invoice paid for it);
 * - release / exclude: one source made available or excluded explicitly.
 *
 * Every completed source splits into disjoint buckets:
 *   completed = billed + reserved + excluded + held + available
 * and every fixed charge into billed + reserved + excluded + held + ready + upcoming.
 * Holds are unioned at the source, so a minute is held once however many
 * lines might cover it. Draft reservations never resolve a hold; a
 * reservation on held work is reported as a conflict. Excess hours on an old
 * line are reported and never become credit for later work.
 *
 * Pure and synchronous: the same calculation runs in the app, the sample, the
 * tests and the offline report.
 */
import { isSupportedCurrency, quantityAmount, toMinor, type MinorUnits } from './money';
import { reconcileFlatQuantity } from './units';
import { eligibleWork, workMinutes, type ProjectSettings, type WorkTask } from './work';

export const EARLIER_RULES_VERSION = 'earlier-work/1';

// ── Normalized earlier invoices ─────────────────────────────────────────────

export interface EarlierInvoiceLine {
  id: string;
  /** Original order when known; otherwise the stable fallback (id order). */
  position: number;
  /** The tag recorded on the line, frozen; '' for a line with no project. */
  tagValue: string;
  kind: 'hourly' | 'flat' | 'manual';
  description: string;
  /** Recorded hours (hourly lines), kept as recorded. */
  hours: number | null;
  /** Recorded minutes, rounded from hours; see roundingMinutes. */
  minutes: number;
  /** Recorded hours × 60 − minutes (e.g. 0.33 h → 20 min, delta −0.2). */
  roundingMinutes: number;
  /** Recorded quantity of a fixed-fee line (older lines kept it in the hours field); null for time. */
  quantity: number | null;
  /** True when flat quantity reconciled with rate × quantity = amount (or had an explicit item unit). */
  quantityReliable?: boolean;
  /** Tracked hours preserved when an older flat-fee line stored tracked time in `hours`. */
  trackedHours?: number | null;
  /** Recorded rate in minor units; null when the line did not record one (never derived from the total). */
  rateMinor: MinorUnits | null;
  amountMinor: MinorUnits;
}

export interface EarlierInvoice {
  id: string;
  version: 1;
  invoiceNumber: string;
  clientId: string | null;
  clientName: string;
  currency: string;
  /** Recorded service dates (yyyy-MM-dd), when the invoice kept them. */
  serviceStart: string | null;
  serviceEnd: string | null;
  issuedAt: string;
  issueDay: string;
  status: string;
  paidAt: string | null;
  subtotalMinor: MinorUnits;
  totalMinor: MinorUnits;
  lines: EarlierInvoiceLine[];
}

/** The fields this module reads from a stored invoice; matches billingStore's Invoice. */
export interface StoredInvoiceLike {
  id: string;
  invoiceNumber: string;
  clientName: string;
  clientId: string | null;
  status: string;
  currency: string;
  subtotal: number;
  total: number;
  rangeStart: string | null;
  rangeEnd: string | null;
  issuedAt: string;
  paidAt: string | null;
  items: { id: string; tagValue: string; description: string; rateType: string; hours: number; amount: number; rate?: number | null; position?: number; unit?: string }[];
  allocations?: unknown[];
  ledgerVersion?: 1 | 2 | null;
}

export type NormalizedHistory = {
  earlier: EarlierInvoice[];
  /** Ledger (v2) invoice ids. */
  ledgerIds: string[];
  /** Invoices whose version could not be established: writes stay blocked. */
  incomplete: string[];
};

/**
 * Split stored invoices into earlier (v1) and ledger (v2) records.
 *
 * `sourceSchema` says what the loaded table can contain. 'pre-ledger' means
 * the source predates the ledger, so every row is v1. With 'ledger', a row is
 * v1 only when it says so; a v2 invoice can have no time allocations, so a
 * missing version is never read as v1.
 */
export function normalizeHistory(invoices: StoredInvoiceLike[], sourceSchema: 'pre-ledger' | 'ledger'): NormalizedHistory {
  const out: NormalizedHistory = { earlier: [], ledgerIds: [], incomplete: [] };
  for (const inv of invoices) {
    const version = sourceSchema === 'pre-ledger' ? 1 : inv.ledgerVersion ?? null;
    if (version === 2) { out.ledgerIds.push(inv.id); continue; }
    if (version !== 1) { out.incomplete.push(inv.id); continue; }
    out.earlier.push(normalizeEarlierInvoice(inv));
  }
  return out;
}

const dayOf = (value: string | null) => (value && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null);

export function normalizeEarlierInvoice(inv: StoredInvoiceLike): EarlierInvoice {
  const currency = (inv.currency || '').toUpperCase();
  const money = (v: number) => (isSupportedCurrency(currency) ? toMinor(Number(v) || 0, currency) : Math.round((Number(v) || 0) * 100));
  const ordered = [...inv.items].sort((a, b) =>
    (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id));
  return {
    id: inv.id, version: 1, invoiceNumber: inv.invoiceNumber,
    clientId: inv.clientId, clientName: (inv.clientName || '').trim(), currency,
    serviceStart: dayOf(inv.rangeStart), serviceEnd: dayOf(inv.rangeEnd),
    issuedAt: inv.issuedAt, issueDay: dayOf(inv.issuedAt) ?? '', status: inv.status, paidAt: inv.paidAt,
    subtotalMinor: money(inv.subtotal), totalMinor: money(inv.total),
    lines: ordered.map((it, i) => {
      const tag = (it.tagValue || '').trim();
      const kind: EarlierInvoiceLine['kind'] = !tag ? 'manual' : it.rateType === 'flat' ? 'flat' : 'hourly';
      const hours = kind === 'hourly' ? Number(it.hours) || 0 : null;
      const exact = hours === null ? 0 : hours * 60;
      const minutes = Math.round(exact);
      const rate = it.rate === null || it.rate === undefined || !Number.isFinite(Number(it.rate)) ? null : Number(it.rate);
      const flat = kind === 'flat' ? reconcileFlatQuantity({ hours: it.hours, rate, amount: it.amount, unit: it.unit }) : null;
      return {
        id: it.id, position: it.position ?? i, tagValue: tag, kind, description: (it.description || '').trim(),
        hours, minutes, roundingMinutes: Math.round((exact - minutes) * 100) / 100,
        quantity: flat ? flat.quantity : null,
        ...(flat ? { quantityReliable: flat.reliable, ...(flat.trackedHours !== null ? { trackedHours: flat.trackedHours } : {}) } : {}),
        rateMinor: rate === null ? null : money(rate),
        amountMinor: money(it.amount),
      };
    }),
  };
}

// ── Owner decisions ─────────────────────────────────────────────────────────

interface DecisionBase { id: string; at?: string; actor?: string; revoked?: boolean }
export type EarlierDecision =
  | DecisionBase & { kind: 'match'; lineId: string; taskId: string; minutes: number }
  | DecisionBase & { kind: 'match-charge'; lineId: string; chargeId: string; quantity: number }
  | DecisionBase & { kind: 'line-without-work'; lineId: string; minutes?: number; amountMinor?: MinorUnits }
  | DecisionBase & {
    kind: 'close';
    projectTag: string;
    /** Last calendar day reviewed. Not a rule: only the listed set is closed. */
    through: string;
    /** The reviewed work, with each task's completed minutes at review. */
    tasks: { taskId: string; minutes: number }[];
    charges: { chargeId: string; quantity: number }[];
    /** Work in scope the owner kept to invoice (the exceptions). */
    keepTasks: string[];
    keepCharges: string[];
    /** Earlier lines this close answers. */
    lineIds: string[];
  }
  | DecisionBase & { kind: 'release'; taskId?: string; chargeId?: string }
  | DecisionBase & { kind: 'exclude'; taskId?: string; minutes?: number; chargeId?: string; quantity?: number };

// ── Analysis ────────────────────────────────────────────────────────────────

export type HoldReason =
  | 'earlier-line'          // an open earlier line could cover it
  | 'identity-unconfirmed'  // the line's client is missing; possible match needs confirmation
  | 'dates-missing'         // no service dates on the line: issue day used as a hint only
  | 'changed-since-review'  // a closed set changed after it was reviewed
  | 'added-after-review';   // dated inside a closed period, but not part of the reviewed set

export interface SourceBuckets {
  taskId: string;
  date: string;
  tag: string;
  completed: number;
  billed: number;
  reserved: number;
  excluded: number;
  held: number;
  available: number;
  /** Claims beyond completed minutes. */
  overclaimed: number;
  durationAssumed: boolean;
  holdReasons: HoldReason[];
  heldBy: string[];
}

export interface ChargeBuckets {
  chargeId: string;
  projectTag: string;
  /** When it was marked ready; null = upcoming; undefined = older charge (ready). */
  readyAt: string | null | undefined;
  unitMinor: MinorUnits;
  quantity: number;
  billed: number;
  reserved: number;
  excluded: number;
  held: number;
  ready: number;
  upcoming: number;
  overclaimed: number;
  holdReasons: HoldReason[];
  heldBy: string[];
}

export type LineStatus = 'open' | 'resolved' | 'identity-conflict' | 'no-project' | 'invoice-void';

export interface EarlierLineState {
  lineId: string;
  invoiceId: string;
  invoiceNumber: string;
  kind: EarlierInvoiceLine['kind'];
  tag: string;
  /** Today's project for the line's tag (display only; history stays on the line). */
  projectTag: string | null;
  status: LineStatus;
  recordedMinutes: number;
  matchedMinutes: number;
  withoutWorkMinutes: number;
  remainderMinutes: number;
  recordedMinor: MinorUnits;
  matchedMinor: MinorUnits;
  withoutWorkMinor: MinorUnits;
  remainderMinor: MinorUnits;
  candidateTaskIds: string[];
  candidateMinutes: number;
  candidateChargeIds: string[];
  /** Recorded minutes no candidate can explain. Never credit for later work. */
  excessMinutes: number;
  notes: string[];
}

export interface EarlierReviewItem {
  key: string;
  clientKey: string;
  clientName: string;
  projectTag: string;
  currency: string;
  invoiceIds: string[];
  invoiceNumbers: string[];
  openLines: number;
  /** Time under review, counted before draft reservations (a reservation never resolves it). */
  reviewMinutes: number;
  /** Part of reviewMinutes already reserved in drafts: a conflict to resolve. */
  reservedMinutes: number;
  heldMinutes: number;
  heldMinor: MinorUnits;
  excessMinutes: number;
  reasons: string[];
}

export type EarlierConflict =
  | { kind: 'identity-conflict'; lineId: string; invoiceId: string; taskIds: string[]; detail: 'client' | 'currency' | 'client-and-currency' }
  | { kind: 'reservation-on-held-work'; taskId?: string; chargeId?: string; reserved: number }
  | { kind: 'claimed-after-close'; taskId?: string; chargeId?: string; claimed: number }
  | { kind: 'overclaimed'; taskId?: string; chargeId?: string; amount: number }
  | { kind: 'decision-invalid'; decisionId: string; reason: string };

export interface EarlierAnalysis {
  rules: string;
  sources: Map<string, SourceBuckets>;
  charges: Map<string, ChargeBuckets>;
  lines: EarlierLineState[];
  review: EarlierReviewItem[];
  conflicts: EarlierConflict[];
}

export interface ClaimLedger {
  work: { invoiceId: string; taskId: string; minutes: number; state: 'issued' | 'draft' }[];
  charges: { invoiceId: string; chargeId: string; quantity: number; state: 'issued' | 'draft' }[];
}

export interface EarlierInput {
  tasks: WorkTask[];
  settings: ProjectSettings[];
  claims: ClaimLedger;
  earlier: EarlierInvoice[];
  decisions: EarlierDecision[];
  /** A saved draft being edited: its own reservations do not count against it. */
  excludeInvoiceId?: string;
}

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();
const within = (tag: string, lineTag: string) => tag === lineTag || tag.startsWith(lineTag + '/');

/** Nearest settings row at or above a tag (display ownership only). */
function ownerOf(tag: string, byTag: Map<string, ProjectSettings>): ProjectSettings | null {
  const parts = tag.split('/');
  for (let i = parts.length; i >= 1; i--) {
    const s = byTag.get(parts.slice(0, i).join('/'));
    if (s?.billable) return s;
  }
  return null;
}

/** Fixed charges of a project with stable ids and when each became ready (null = upcoming, undefined = older, ready). */
export function chargeList(p: ProjectSettings) {
  if (!isSupportedCurrency(p.currency)) return [];
  const own = p.rateType === 'flat' ? p.flatItems : p.flatItems.filter(it => 'readyAt' in it);
  const items = own.length > 0 ? own
    : p.rateType === 'flat' && p.flatRate > 0 ? [{ description: '', amount: p.flatRate, quantity: 1 } as ProjectSettings['flatItems'][number]] : [];
  return items.map((it, i) => ({
    id: it.id || `${p.id}:charge:${i}`,
    description: (it.description || '').trim(),
    quantity: it.quantity === null || it.quantity === undefined ? 1 : Math.max(0, Number(it.quantity) || 0),
    unitMinor: toMinor(Number(it.amount) || 0, p.currency),
    readyAt: 'readyAt' in it ? it.readyAt ?? null : undefined,
  })).filter(c => c.description !== '' || c.unitMinor !== 0);
}

export type Identity = 'same' | 'plausible' | 'client' | 'currency' | 'client-and-currency';
/** Whether an earlier invoice can belong to a project: same client (id first, then a unique name) and currency. */
export function identity(inv: EarlierInvoice, p: ProjectSettings | null): Identity {
  if (!p) return 'plausible';
  const currencyOk = inv.currency === (p.currency || '').toUpperCase();
  let client: 'same' | 'plausible' | 'conflict';
  if (inv.clientId && p.clientId) client = inv.clientId === p.clientId ? 'same' : 'conflict';
  else if (!norm(inv.clientName)) client = 'plausible';
  else if (!norm(p.clientName)) client = 'plausible';
  else client = norm(inv.clientName) === norm(p.clientName) ? 'plausible' : 'conflict';
  if (client === 'conflict' && !currencyOk) return 'client-and-currency';
  if (client === 'conflict') return 'client';
  if (!currencyOk) return 'currency';
  return client;
}

export function invoiceClientKey(inv: Pick<EarlierInvoice, 'clientId' | 'clientName'>) {
  if (inv.clientId) return `id:${inv.clientId}`;
  const name = norm(inv.clientName);
  return name ? `name:${name}` : 'none';
}

export function analyzeEarlierWork(input: EarlierInput): EarlierAnalysis {
  const { tasks, settings, claims, earlier } = input;
  const byTag = new Map(settings.map(s => [s.tagValue, s]));
  const decisions = input.decisions.filter(d => !d.revoked);
  const conflicts: EarlierConflict[] = [];
  const taskById = new Map(tasks.map(t => [t.id, t]));

  // Every completed, tagged source, under its own tag (not today's owner).
  const sources = new Map<string, SourceBuckets>();
  for (const w of eligibleWork(tasks)) {
    const t = taskById.get(w.taskId);
    sources.set(w.taskId, {
      taskId: w.taskId, date: w.date, tag: w.tag, completed: w.minutes,
      billed: 0, reserved: 0, excluded: 0, held: 0, available: 0, overclaimed: 0,
      durationAssumed: !!t && (t.duration === null || t.duration === undefined) && workMinutes(t) > 0,
      holdReasons: [], heldBy: [],
    });
  }
  const charges = new Map<string, ChargeBuckets>();
  for (const p of settings) {
    if (!p.billable) continue;
    for (const c of chargeList(p)) {
      charges.set(c.id, {
        chargeId: c.id, projectTag: p.tagValue, quantity: c.quantity, unitMinor: c.unitMinor, readyAt: c.readyAt,
        billed: 0, reserved: 0, excluded: 0, held: 0, ready: 0, upcoming: 0, overclaimed: 0, holdReasons: [], heldBy: [],
      });
    }
  }

  // Ledger (v2) claims.
  const counted = (invoiceId: string) => invoiceId !== input.excludeInvoiceId;
  for (const a of claims.work) {
    const s = sources.get(a.taskId);
    if (!s || !counted(a.invoiceId)) continue;
    if (a.state === 'issued') s.billed += a.minutes; else s.reserved += a.minutes;
  }
  for (const a of claims.charges) {
    const c = charges.get(a.chargeId);
    if (!c || !counted(a.invoiceId)) continue;
    if (a.state === 'issued') c.billed += a.quantity; else c.reserved += a.quantity;
  }

  // Confirmed earlier matches count once, as billed.
  const lineById = new Map<string, { line: EarlierInvoiceLine; inv: EarlierInvoice }>();
  for (const inv of earlier) for (const line of inv.lines) lineById.set(line.id, { line, inv });
  const matched = new Map<string, { minutes: number; minor: MinorUnits; withoutMinutes: number; withoutMinor: MinorUnits }>();
  const lineTotals = (lineId: string) => {
    const e = matched.get(lineId) ?? { minutes: 0, minor: 0, withoutMinutes: 0, withoutMinor: 0 };
    matched.set(lineId, e);
    return e;
  };
  for (const d of decisions) {
    if (d.kind !== 'match' && d.kind !== 'match-charge' && d.kind !== 'line-without-work') continue;
    const ref = lineById.get(d.lineId);
    if (!ref) { conflicts.push({ kind: 'decision-invalid', decisionId: d.id, reason: 'line-not-found' }); continue; }
    if (ref.inv.status === 'void') { conflicts.push({ kind: 'decision-invalid', decisionId: d.id, reason: 'invoice-void' }); continue; }
    const totals = lineTotals(d.lineId);
    if (d.kind === 'match') {
      const s = sources.get(d.taskId);
      if (!s || !within(s.tag, ref.line.tagValue) || ref.line.kind !== 'hourly' || !(d.minutes > 0)) {
        conflicts.push({ kind: 'decision-invalid', decisionId: d.id, reason: !s ? 'task-not-completed' : 'task-not-on-line' });
        continue;
      }
      s.billed += d.minutes;
      totals.minutes += d.minutes;
    } else if (d.kind === 'match-charge') {
      const c = charges.get(d.chargeId);
      if (!c || ref.line.kind !== 'flat' || !(d.quantity > 0)) {
        conflicts.push({ kind: 'decision-invalid', decisionId: d.id, reason: !c ? 'charge-not-found' : 'charge-not-on-line' });
        continue;
      }
      c.billed += d.quantity;
      totals.minor += quantityAmount(c.unitMinor, d.quantity);
    } else {
      totals.withoutMinutes += d.minutes ?? 0;
      totals.withoutMinor += d.amountMinor ?? 0;
    }
  }

  // Close, release and exclude decisions, per source.
  const explicit = new Map<string, 'available' | 'excluded'>();
  const explicitCharge = new Map<string, 'available' | 'excluded'>();
  const closeHold = new Map<string, HoldReason>();
  const closeHoldCharge = new Map<string, HoldReason>();
  const closedLines = new Set<string>();
  const closedChargeIds = new Set<string>();
  for (const d of decisions) {
    if (d.kind === 'release') {
      if (d.taskId) explicit.set(d.taskId, 'available');
      if (d.chargeId) explicitCharge.set(d.chargeId, 'available');
    } else if (d.kind === 'exclude') {
      if (d.taskId) {
        const s = sources.get(d.taskId);
        if (s && d.minutes !== undefined && d.minutes !== s.completed) closeHold.set(d.taskId, 'changed-since-review');
        else explicit.set(d.taskId, 'excluded');
      }
      if (d.chargeId) {
        const c = charges.get(d.chargeId);
        if (c && d.quantity !== undefined && d.quantity !== c.quantity) closeHoldCharge.set(d.chargeId, 'changed-since-review');
        else explicitCharge.set(d.chargeId, 'excluded');
      }
    } else if (d.kind === 'close') {
      for (const id of d.lineIds) closedLines.add(id);
      const reviewed = new Map(d.tasks.map(t => [t.taskId, t.minutes]));
      const keep = new Set(d.keepTasks);
      for (const s of sources.values()) {
        if (ownerOf(s.tag, byTag)?.tagValue !== d.projectTag) continue;
        if (keep.has(s.taskId)) { explicit.set(s.taskId, 'available'); continue; }
        if (reviewed.has(s.taskId)) {
          if (reviewed.get(s.taskId) === s.completed) explicit.set(s.taskId, 'excluded');
          else closeHold.set(s.taskId, 'changed-since-review');
        } else if (s.date <= d.through) {
          // Backdated or synced late into a closed period: quarantine, never close silently.
          closeHold.set(s.taskId, 'added-after-review');
        }
      }
      for (const t of d.tasks) if (!sources.has(t.taskId)) conflicts.push({ kind: 'decision-invalid', decisionId: d.id, reason: 'reviewed-task-missing' });
      const reviewedCharges = new Map(d.charges.map(c => [c.chargeId, c.quantity]));
      for (const id of d.keepCharges) { explicitCharge.set(id, 'available'); closedChargeIds.add(id); }
      for (const c of d.charges) closedChargeIds.add(c.chargeId);
      for (const [id, qty] of reviewedCharges) {
        const c = charges.get(id);
        if (!c) { conflicts.push({ kind: 'decision-invalid', decisionId: d.id, reason: 'reviewed-charge-missing' }); continue; }
        if (c.quantity === qty) explicitCharge.set(id, 'excluded'); else closeHoldCharge.set(id, 'changed-since-review');
      }
    }
  }

  // Open lines hold their plausible work.
  const lines: EarlierLineState[] = [];
  const holdTask = (taskId: string, lineId: string, reason: HoldReason) => {
    const s = sources.get(taskId)!;
    if (!s.heldBy.includes(lineId)) s.heldBy.push(lineId);
    if (!s.holdReasons.includes(reason)) s.holdReasons.push(reason);
  };
  for (const inv of earlier) {
    for (const line of inv.lines) {
      const owner = line.tagValue ? ownerOf(line.tagValue, byTag) : null;
      const totals = matched.get(line.id) ?? { minutes: 0, minor: 0, withoutMinutes: 0, withoutMinor: 0 };
      const state: EarlierLineState = {
        lineId: line.id, invoiceId: inv.id, invoiceNumber: inv.invoiceNumber, kind: line.kind, tag: line.tagValue,
        projectTag: owner?.tagValue ?? null, status: 'open',
        recordedMinutes: line.minutes, matchedMinutes: totals.minutes, withoutWorkMinutes: totals.withoutMinutes,
        remainderMinutes: 0, recordedMinor: line.amountMinor, matchedMinor: totals.minor, withoutWorkMinor: totals.withoutMinor,
        remainderMinor: 0, candidateTaskIds: [], candidateMinutes: 0, candidateChargeIds: [], excessMinutes: 0, notes: [],
      };
      lines.push(state);
      if (line.roundingMinutes) state.notes.push('hours-rounded');
      if (inv.status === 'void') { state.status = 'invoice-void'; continue; }
      if (line.kind === 'manual' || !line.tagValue) { state.status = 'no-project'; continue; }

      state.remainderMinutes = line.kind === 'hourly' ? Math.max(0, line.minutes - totals.minutes - totals.withoutMinutes) : 0;
      state.remainderMinor = line.kind === 'flat' ? Math.max(0, line.amountMinor - totals.minor - totals.withoutMinor) : 0;
      if (line.kind === 'hourly' && totals.minutes + totals.withoutMinutes > line.minutes) state.notes.push('matched-beyond-line');
      const open = line.kind === 'hourly' ? state.remainderMinutes > 0 : state.remainderMinor > 0;
      if (!open || (closedLines.has(line.id) && line.kind === 'hourly')) { state.status = 'resolved'; continue; }

      const datesKnown = !!(inv.serviceStart && inv.serviceEnd);
      const inPeriod = (day: string) => datesKnown ? day >= inv.serviceStart! && day <= inv.serviceEnd! : day <= inv.issueDay;
      if (!datesKnown) state.notes.push('dates-missing');

      if (line.kind === 'hourly') {
        const plausible: string[] = [];
        const rejected: string[] = [];
        let identityHit: Identity = 'same';
        for (const s of sources.values()) {
          if (!within(s.tag, line.tagValue) || !inPeriod(s.date)) continue;
          const id = identity(inv, ownerOf(s.tag, byTag));
          if (id === 'same' || id === 'plausible') {
            plausible.push(s.taskId);
            if (id === 'plausible') identityHit = 'plausible';
          } else { rejected.push(s.taskId); identityHit = id; }
        }
        // With no work in range, still check the line's own project for identity.
        if (!plausible.length && !rejected.length) {
          const id = identity(inv, owner);
          if (id !== 'same' && id !== 'plausible') identityHit = id;
        }
        if (identityHit === 'client' || identityHit === 'currency' || identityHit === 'client-and-currency') {
          conflicts.push({ kind: 'identity-conflict', lineId: line.id, invoiceId: inv.id, taskIds: rejected, detail: identityHit });
          state.notes.push('possible-tag-reuse');
          if (!plausible.length) { state.status = 'identity-conflict'; continue; }
        }
        // Candidate minutes exclude other confirmed billing, never draft reservations.
        state.candidateTaskIds = plausible;
        state.candidateMinutes = plausible.reduce((sum, id) => {
          const s = sources.get(id)!;
          return sum + Math.max(0, s.completed - s.billed);
        }, 0);
        state.excessMinutes = Math.max(0, state.remainderMinutes - state.candidateMinutes);
        if (state.excessMinutes > 0) state.notes.push('excess-hours');
        for (const id of plausible) {
          holdTask(id, line.id, datesKnown ? 'earlier-line' : 'dates-missing');
          if (identityHit === 'plausible' && !inv.clientId && !norm(inv.clientName)) holdTask(id, line.id, 'identity-unconfirmed');
        }
      } else {
        const id = identity(inv, owner);
        if (id === 'client' || id === 'currency' || id === 'client-and-currency') {
          conflicts.push({ kind: 'identity-conflict', lineId: line.id, invoiceId: inv.id, taskIds: [], detail: id });
          state.status = 'identity-conflict';
          state.notes.push('possible-tag-reuse');
          continue;
        }
        // A fixed fee could only have been billed if it was ready by the invoice
        // (older charges have no ready date, so they stay plausible).
        const candidates = [...charges.values()].filter(c => owner && c.projectTag === owner.tagValue
          && (c.readyAt === undefined || (c.readyAt !== null && c.readyAt.slice(0, 10) <= inv.issueDay)));
        // Closing a period answers a fixed-fee line only when every fee it could cover was chosen.
        if (closedLines.has(line.id) && candidates.every(c => closedChargeIds.has(c.chargeId))) { state.status = 'resolved'; continue; }
        if (closedLines.has(line.id)) state.notes.push('fees-not-chosen');
        for (const c of candidates) {
          state.candidateChargeIds.push(c.chargeId);
          if (!c.heldBy.includes(line.id)) c.heldBy.push(line.id);
          if (!c.holdReasons.includes('earlier-line')) c.holdReasons.push('earlier-line');
        }
      }
    }
  }

  // Split each source into disjoint buckets.
  for (const s of sources.values()) {
    const claimed = s.billed + s.reserved;
    if (claimed > s.completed) {
      s.overclaimed = claimed - s.completed;
      conflicts.push({ kind: 'overclaimed', taskId: s.taskId, amount: s.overclaimed });
    }
    const rest = Math.max(0, s.completed - claimed);
    const decided = explicit.get(s.taskId);
    const quarantine = closeHold.get(s.taskId);
    if (quarantine) {
      s.held = rest;
      if (!s.holdReasons.includes(quarantine)) s.holdReasons.push(quarantine);
    } else if (decided === 'excluded') {
      s.excluded = rest;
      if (s.reserved > 0) conflicts.push({ kind: 'claimed-after-close', taskId: s.taskId, claimed: s.reserved });
    } else if (decided === 'available') {
      s.available = rest;
    } else if (s.heldBy.length) {
      s.held = rest;
      if (s.reserved > 0) conflicts.push({ kind: 'reservation-on-held-work', taskId: s.taskId, reserved: s.reserved });
    } else {
      s.available = rest;
    }
    if (!s.held) { s.heldBy = s.heldBy.filter(() => false); s.holdReasons = []; }
  }
  for (const c of charges.values()) {
    const claimed = c.billed + c.reserved;
    if (claimed > c.quantity) {
      c.overclaimed = claimed - c.quantity;
      conflicts.push({ kind: 'overclaimed', chargeId: c.chargeId, amount: c.overclaimed });
    }
    const rest = Math.max(0, c.quantity - claimed);
    const decided = explicitCharge.get(c.chargeId);
    const quarantine = closeHoldCharge.get(c.chargeId);
    const isReady = c.readyAt === undefined || !!c.readyAt;
    if (quarantine) { c.held = rest; c.holdReasons = [quarantine]; }
    else if (decided === 'excluded') c.excluded = rest;
    else if (decided === 'available') { if (isReady) c.ready = rest; else c.upcoming = rest; }
    else if (c.heldBy.length && isReady) {
      c.held = rest;
      if (c.reserved > 0) conflicts.push({ kind: 'reservation-on-held-work', chargeId: c.chargeId, reserved: c.reserved });
    } else if (isReady) c.ready = rest;
    else c.upcoming = rest;
    if (!c.held) { c.heldBy = []; c.holdReasons = []; }
  }

  // One quiet review row per client, project and currency.
  const review = new Map<string, EarlierReviewItem & { held: Set<string>; heldCharges: Set<string> }>();
  for (const st of lines) {
    if (st.status !== 'open' && st.status !== 'identity-conflict') continue;
    const inv = earlier.find(i => i.id === st.invoiceId)!;
    const clientKey = invoiceClientKey(inv);
    const projectTag = st.projectTag ?? st.tag;
    const key = `${clientKey}|${projectTag}|${inv.currency}`;
    const item = review.get(key) ?? {
      key, clientKey, clientName: inv.clientName, projectTag, currency: inv.currency,
      invoiceIds: [], invoiceNumbers: [], openLines: 0, reviewMinutes: 0, reservedMinutes: 0, heldMinutes: 0, heldMinor: 0, excessMinutes: 0, reasons: [],
      held: new Set<string>(), heldCharges: new Set<string>(),
    };
    if (!item.invoiceIds.includes(inv.id)) { item.invoiceIds.push(inv.id); item.invoiceNumbers.push(inv.invoiceNumber); }
    item.openLines += 1;
    item.excessMinutes += st.excessMinutes;
    for (const id of st.candidateTaskIds) item.held.add(id);
    for (const id of st.candidateChargeIds) item.heldCharges.add(id);
    for (const n of [st.status === 'identity-conflict' ? 'identity-conflict' : 'earlier-line', ...st.notes]) {
      if (!item.reasons.includes(n)) item.reasons.push(n);
    }
    review.set(key, item);
  }
  // Quarantined sources from closes also need a row.
  for (const s of sources.values()) {
    if (!s.held || !s.holdReasons.some(r => r === 'changed-since-review' || r === 'added-after-review')) continue;
    const owner = ownerOf(s.tag, byTag);
    const clientKey = owner ? (owner.clientId ? `id:${owner.clientId}` : norm(owner.clientName) ? `name:${norm(owner.clientName)}` : 'none') : 'none';
    const currency = (owner?.currency || '').toUpperCase();
    const key = `${clientKey}|${owner?.tagValue ?? s.tag}|${currency}`;
    const item = review.get(key) ?? {
      key, clientKey, clientName: owner?.clientName ?? '', projectTag: owner?.tagValue ?? s.tag, currency,
      invoiceIds: [], invoiceNumbers: [], openLines: 0, reviewMinutes: 0, reservedMinutes: 0, heldMinutes: 0, heldMinor: 0, excessMinutes: 0, reasons: [],
      held: new Set<string>(), heldCharges: new Set<string>(),
    };
    item.held.add(s.taskId);
    for (const r of s.holdReasons) if (!item.reasons.includes(r)) item.reasons.push(r);
    review.set(key, item);
  }
  const reviewItems: EarlierReviewItem[] = [...review.values()].map(({ held, heldCharges, ...item }) => ({
    ...item,
    heldMinutes: [...held].reduce((sum, id) => sum + (sources.get(id)?.held ?? 0), 0),
    reviewMinutes: [...held].reduce((sum, id) => {
      const s = sources.get(id);
      return sum + (s && !s.excluded && !s.available ? Math.max(0, s.completed - s.billed) : 0);
    }, 0),
    reservedMinutes: [...held].reduce((sum, id) => {
      const s = sources.get(id);
      return sum + (s && !s.excluded && !s.available ? s.reserved : 0);
    }, 0),
    heldMinor: [...heldCharges].reduce((sum, id) => {
      const c = charges.get(id);
      return sum + (c ? quantityAmount(c.unitMinor, c.held) : 0);
    }, 0),
  })).sort((a, b) => a.key.localeCompare(b.key));

  return { rules: EARLIER_RULES_VERSION, sources, charges, lines, review: reviewItems, conflicts };
}

/**
 * What one decision would change, without applying it: before/after buckets
 * per source and charge. Undo is the same preview with the decision revoked.
 */
export function previewDecision(input: EarlierInput, decision: EarlierDecision) {
  const before = analyzeEarlierWork(input);
  const after = analyzeEarlierWork({ ...input, decisions: [...input.decisions, decision] });
  const sourceChanges: { taskId: string; from: SourceBuckets; to: SourceBuckets }[] = [];
  for (const [id, a] of after.sources) {
    const b = before.sources.get(id)!;
    if (b.available !== a.available || b.held !== a.held || b.excluded !== a.excluded || b.billed !== a.billed) {
      sourceChanges.push({ taskId: id, from: b, to: a });
    }
  }
  const chargeChanges: { chargeId: string; from: ChargeBuckets; to: ChargeBuckets }[] = [];
  for (const [id, a] of after.charges) {
    const b = before.charges.get(id)!;
    if (b.ready !== a.ready || b.held !== a.held || b.excluded !== a.excluded || b.billed !== a.billed || b.upcoming !== a.upcoming) {
      chargeChanges.push({ chargeId: id, from: b, to: a });
    }
  }
  return { before, after, sourceChanges, chargeChanges };
}

/**
 * Everything a one-step close would cover for a project through a day: the
 * exact reviewed set, before the owner removes exceptions.
 */
export function closeScope(input: EarlierInput, projectTag: string, through: string) {
  const analysis = analyzeEarlierWork(input);
  const byTag = new Map(input.settings.map(s => [s.tagValue, s]));
  const tasks = [...analysis.sources.values()]
    .filter(s => ownerOf(s.tag, byTag)?.tagValue === projectTag && s.date <= through && (s.held > 0 || s.available > 0))
    .sort((a, b) => a.date.localeCompare(b.date) || a.taskId.localeCompare(b.taskId));
  const charges = [...analysis.charges.values()].filter(c => c.projectTag === projectTag
    && (c.held > 0 || (c.ready > 0 && (c.readyAt === undefined || (!!c.readyAt && c.readyAt.slice(0, 10) <= through)))));
  const lineIds = analysis.lines
    .filter(l => l.status === 'open' && (l.projectTag === projectTag) && (input.earlier.find(i => i.id === l.invoiceId)?.issueDay ?? '') <= through)
    .map(l => l.lineId);
  return { tasks, charges, lineIds };
}
