/*
 * An invoice draft: one client, one currency, ordered lines with stable ids.
 *
 * Time lines consume specific task minutes; fixed charges consume charge
 * quantities; manual lines have no source. Amounts are always derived from
 * the line's own inputs, so the overview, editor, preview and export agree.
 */
import { hourlyAmount, isSupportedCurrency, quantityAmount, splitMinor, type MinorUnits } from './money';
import { unitLabel, type ClientGroup, type ProjectSummary } from './projects';
import { validateUnit, type ChargeUnit } from './units';
import type { RangeState } from './work';

export type LineKind = 'time' | 'charge' | 'manual';

export interface WorkSource { taskId: string; minutes: number }

export interface DraftLine {
  id: string;
  kind: LineKind;
  projectTag?: string;
  description: string;
  unit: ChargeUnit;
  /** Time lines: billed minutes (the quantity is minutes ÷ 60). */
  minutes: number;
  /** Charge and manual lines: billable quantity. */
  quantity: number;
  /** Per hour for time lines, per unit otherwise. */
  rateMinor: MinorUnits;
  chargeId?: string;
  sources: WorkSource[];
  /** Time billed from a project's earlier balance (no task links), by its stable key. */
  opening?: { key: string; minutes: number };
  /**
   * A deliberate price change, kept separate from the work consumed: a
   * discounted four-hour job still uses all four hours.
   */
  adjustmentMinor: MinorUnits;
  /** A time line priced at zero on purpose. */
  zeroRateConfirmed?: boolean;
}

export interface Draft {
  id: string;
  /** Saved revision; 0 until first saved. */
  revision: number;
  clientKey: string;
  clientId: string | null;
  clientName: string;
  currency: string;
  lines: DraftLine[];
}

let counter = 0;
function fallbackUuid() {
  counter += 1;
  const head = (Date.now() & 0xffffffff).toString(16).padStart(8, '0');
  const tail = counter.toString(16).padStart(12, '0');
  return `${head}-0000-4000-8000-${tail}`;
}
export function newId(prefix = 'line') {
  const uuid = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : fallbackUuid();
  return prefix === 'draft' ? uuid : `${prefix}-${uuid}`;
}

/** A row with no description is a placeholder: it adds nothing and is never issued. */
export function isBlankLine(line: DraftLine) {
  return line.kind !== 'time' && line.description.trim() === '' && line.adjustmentMinor === 0;
}

export function lineQuantity(line: DraftLine) {
  return line.kind === 'time' ? line.minutes / 60 : line.quantity;
}

export function lineAmount(line: DraftLine): MinorUnits {
  if (isBlankLine(line)) return 0;
  const base = line.kind === 'time' ? hourlyAmount(line.rateMinor, line.minutes) : quantityAmount(line.rateMinor, line.quantity);
  return base + line.adjustmentMinor;
}

export function draftTotal(draft: Pick<Draft, 'lines'>): MinorUnits {
  return draft.lines.reduce((s, l) => s + lineAmount(l), 0);
}

/** "2 days", "4 hours", "3 Rounds", or just "1" when a charge has no unit. */
export function quantityText(line: DraftLine) {
  const q = Math.round(lineQuantity(line) * 100) / 100;
  return `${q} ${unitLabel(line.unit, q)}`.trim();
}

/** Take minutes from work in date order, up to the requested amount. */
export function takeSources(work: { taskId: string; date: string; remaining: number; held?: boolean }[], minutes: number): WorkSource[] {
  const out: WorkSource[] = [];
  let left = minutes;
  for (const w of [...work].filter(w => !w.held && w.remaining > 0).sort((a, b) => a.date.localeCompare(b.date) || a.taskId.localeCompare(b.taskId))) {
    if (left <= 0) break;
    const take = Math.min(left, w.remaining);
    out.push({ taskId: w.taskId, minutes: take });
    left -= take;
  }
  return out;
}

/**
 * Available time for a time line: the project's earlier balance first (it is
 * the older work), then completed tasks by date. Never picks tasks to stand in
 * for the earlier balance.
 */
export function takeAvailable(p: Pick<ProjectSummary, 'work' | 'openingMinutes' | 'openingKey'>, minutes: number): { sources: WorkSource[]; opening?: { key: string; minutes: number } } {
  const fromOpening = p.openingKey ? Math.min(Math.max(0, minutes), p.openingMinutes ?? 0) : 0;
  return {
    sources: takeSources(p.work, minutes - fromOpening),
    ...(fromOpening > 0 ? { opening: { key: p.openingKey!, minutes: fromOpening } } : {}),
  };
}

/** Lines for one project's available work and charges. */
export function projectLines(p: ProjectSummary, label: string): DraftLine[] {
  // Everything shown as available is invoiceable: tasks by id, and an earlier
  // balance by its own key (never by picking tasks to stand in for it).
  const time: DraftLine[] = p.rateType === 'hourly' && p.availableMinutes > 0 ? [{
    id: newId(), kind: 'time', projectTag: p.tag, description: label, unit: 'hour',
    minutes: p.availableMinutes, quantity: 0, rateMinor: p.rateMinor,
    ...takeAvailable(p, p.availableMinutes), adjustmentMinor: 0,
  }] : [];
  return [...time, ...p.charges.filter(c => c.remaining > 0).map(c => ({
    id: newId(), kind: 'charge' as const, projectTag: p.tag,
    description: c.description || label, unit: c.unit, minutes: 0, quantity: c.remaining,
    rateMinor: c.unitMinor, chargeId: c.id, sources: [], adjustmentMinor: 0,
  }))];
}

/** A fresh draft for one client and currency, optionally limited to some projects. */
export function startDraft(group: ClientGroup, labels: (tag: string) => string, projectTags?: string[]): Draft {
  const projects = group.projects.filter(p => !projectTags || projectTags.includes(p.tag));
  return {
    id: newId('draft'), revision: 0, clientKey: group.clientKey, clientId: group.clientId,
    clientName: group.clientName, currency: group.currency,
    lines: projects.flatMap(p => projectLines(p, labels(p.tag))),
  };
}

/** Change the billed minutes of a time line; the rest stays available for later. */
export function setLineMinutes(line: DraftLine, minutes: number, project: ProjectSummary | undefined): DraftLine {
  const m = Math.max(0, Math.round(minutes));
  if (!project) return { ...line, minutes: m };
  const { sources, opening } = takeAvailable(project, m);
  const next = { ...line, minutes: m, sources };
  if (opening) next.opening = opening; else delete next.opening;
  return next;
}

/**
 * Split a line in two so each half can carry its own description. Minutes and
 * sources are divided; the two amounts always add up to the original amount.
 */
export function splitLine(line: DraftLine): [DraftLine, DraftLine] {
  const total = lineAmount(line);
  if (line.kind === 'time') {
    const first = Math.ceil(line.minutes / 2);
    // The earlier balance goes to the first half before any task does.
    const openingFirst = Math.min(first, line.opening?.minutes ?? 0);
    const openingRest = (line.opening?.minutes ?? 0) - openingFirst;
    const [a, b] = splitSources(line.sources, first - openingFirst);
    const withOpening = (l: DraftLine, minutes: number) => {
      const out = { ...l };
      if (line.opening && minutes > 0) out.opening = { key: line.opening.key, minutes }; else delete out.opening;
      return out;
    };
    const left = withOpening({ ...line, minutes: first, sources: a, adjustmentMinor: 0 }, openingFirst);
    const right = withOpening({ ...line, id: newId(), minutes: line.minutes - first, sources: b, adjustmentMinor: 0 }, openingRest);
    // Rounding twice can differ from rounding once by a cent: carry it on the second line.
    const [amountA] = splitMinor(total, [first, line.minutes - first]);
    left.adjustmentMinor = amountA - lineAmount(left);
    right.adjustmentMinor = total - amountA - lineAmount(right);
    return [left, right];
  }
  const half = Math.round((line.quantity / 2) * 100) / 100;
  const left = { ...line, quantity: half, adjustmentMinor: 0 };
  const right = { ...line, id: newId(), quantity: Math.round((line.quantity - half) * 100) / 100, adjustmentMinor: 0, chargeId: line.chargeId };
  const [amountA] = splitMinor(total, [half, line.quantity - half]);
  left.adjustmentMinor = amountA - lineAmount(left);
  right.adjustmentMinor = total - amountA - lineAmount(right);
  return [left, right];
}

function splitSources(sources: WorkSource[], minutes: number): [WorkSource[], WorkSource[]] {
  const a: WorkSource[] = [];
  const b: WorkSource[] = [];
  let left = minutes;
  for (const s of sources) {
    if (left >= s.minutes) { a.push(s); left -= s.minutes; }
    else if (left > 0) { a.push({ taskId: s.taskId, minutes: left }); b.push({ taskId: s.taskId, minutes: s.minutes - left }); left = 0; }
    else b.push(s);
  }
  return [a, b];
}

export function blankManualLine(rateMinor = 0): DraftLine {
  return { id: newId(), kind: 'manual', description: '', unit: '', minutes: 0, quantity: 1, rateMinor, sources: [], adjustmentMinor: 0 };
}

export interface DraftProblem { lineId?: string; message: string }

export interface ValidationContext {
  projects: ProjectSummary[];
  range: RangeState;
  /** False while billing history failed to load or is still loading. */
  historyLoaded: boolean;
}

/** Everything that must be true before a draft can be issued. */
export function validateDraft(draft: Draft, ctx: ValidationContext): DraftProblem[] {
  const problems: DraftProblem[] = [];
  if (!ctx.historyLoaded) problems.push({ message: 'Billing history did not load. Retry before issuing.' });
  if (ctx.range.kind === 'incomplete') problems.push({ message: ctx.range.message });
  if (!isSupportedCurrency(draft.currency)) problems.push({ message: `${draft.currency || 'This currency'} is not supported for invoices.` });
  if (draft.clientKey === 'none') problems.push({ message: 'Choose a client for this invoice.' });

  const byTag = new Map(ctx.projects.map(p => [p.tag, p]));
  const lines = draft.lines.filter(l => !isBlankLine(l));
  if (lines.length === 0) problems.push({ message: 'Add at least one line.' });

  const usage = new Map<string, number>();
  const chargeUse = new Map<string, number>();
  const openingUse = new Map<string, number>();
  for (const line of lines) {
    const values = [line.minutes, line.quantity, line.rateMinor, line.adjustmentMinor];
    if (values.some(v => !Number.isFinite(v))) { problems.push({ lineId: line.id, message: 'A value on this line is not a number.' }); continue; }
    if (line.minutes < 0 || line.quantity < 0 || line.rateMinor < 0) problems.push({ lineId: line.id, message: 'Quantities and rates must be zero or more.' });
    if (lineAmount(line) < 0) problems.push({ lineId: line.id, message: 'A line cannot total less than zero.' });
    if (line.kind !== 'time') { const u = validateUnit(line.unit); if ('error' in u) problems.push({ lineId: line.id, message: u.error }); }
    if (line.kind !== 'manual') {
      const p = line.projectTag ? byTag.get(line.projectTag) : undefined;
      if (!p) { problems.push({ lineId: line.id, message: 'This line’s project is no longer billable.' }); continue; }
      if (p.clientKey !== draft.clientKey) problems.push({ lineId: line.id, message: `${line.description || 'This line'} belongs to another client.` });
      if (p.currency !== draft.currency) problems.push({ lineId: line.id, message: `${line.description || 'This line'} is billed in ${p.currency}, not ${draft.currency}.` });
    }
    if (line.kind === 'time') {
      if (line.rateMinor === 0 && !line.zeroRateConfirmed && line.minutes > 0) problems.push({ lineId: line.id, message: 'Set an hourly rate, or confirm this time is free.' });
      const sourced = line.sources.reduce((s, x) => s + x.minutes, 0) + (line.opening?.minutes ?? 0);
      if (sourced !== line.minutes) problems.push({ lineId: line.id, message: 'Only completed work that is still unbilled can be invoiced.' });
      for (const s of line.sources) usage.set(s.taskId, (usage.get(s.taskId) ?? 0) + s.minutes);
      if (line.opening) {
        const p = line.projectTag ? byTag.get(line.projectTag) : undefined;
        if (!p || p.openingKey !== line.opening.key) problems.push({ lineId: line.id, message: 'This earlier balance belongs to another project.' });
        openingUse.set(line.opening.key, (openingUse.get(line.opening.key) ?? 0) + line.opening.minutes);
      }
    }
    if (line.kind === 'charge' && line.chargeId) chargeUse.set(line.chargeId, (chargeUse.get(line.chargeId) ?? 0) + line.quantity);
  }

  // A fixed charge cannot be billed beyond its remaining quantity; another
  // shoot day or rental is added deliberately as its own line.
  const chargeLeft = new Map(ctx.projects.flatMap(p => p.charges.map(c => [c.id, c.remaining] as const)));
  for (const [chargeId, quantity] of chargeUse) {
    if (quantity > (chargeLeft.get(chargeId) ?? 0) + 1e-9) problems.push({ message: 'A fixed charge is already billed. Add another as a new line if this is extra.' });
  }

  // An earlier balance is billed at most once, in total, across the draft.
  const openingLeft = new Map(ctx.projects.filter(p => p.openingKey).map(p => [p.openingKey!, p.openingMinutes ?? 0] as const));
  for (const [key, minutes] of openingUse) {
    if (minutes > (openingLeft.get(key) ?? 0)) problems.push({ message: 'More of the earlier balance than remains. It may already be on another invoice.' });
  }

  // Repeated claims on the same task are grouped before checking availability.
  const remaining = new Map(ctx.projects.flatMap(p => p.work.map(w => [w.taskId, w.held ? 0 : w.remaining] as const)));
  for (const [taskId, minutes] of usage) {
    if (minutes > (remaining.get(taskId) ?? 0)) problems.push({ message: 'Some of this work has already been billed or is held for review.' });
  }
  for (const p of ctx.projects) {
    if (!lines.some(l => l.projectTag === p.tag)) continue;
    if (p.issues.some(i => i.kind === 'unsupported-currency')) problems.push({ message: `${p.currency} is not supported for invoices.` });
  }
  return dedupe(problems);
}

function dedupe(problems: DraftProblem[]) {
  const seen = new Set<string>();
  return problems.filter(p => { const k = `${p.lineId ?? ''}|${p.message}`; if (seen.has(k)) return false; seen.add(k); return true; });
}
