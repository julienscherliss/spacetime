/*
 * Billing continuity: what earlier invoices already covered, worked out
 * automatically, so an upgraded account opens with familiar balances.
 *
 * Three questions stay separate:
 *   What was invoiced?   every earlier invoice as recorded (History; untouched)
 *   What is still owed?  its own balance; covering work never changes it
 *   What is available?   completed work and fees, less established coverage
 *
 * Earlier invoices recorded hours per tag, not tasks. For each project this
 * compares the recorded hours with the project's completed work up to the
 * last earlier invoice (its cutoff). The difference is an aggregate *opening
 * balance*: the project knows how much remains without knowing which task it
 * is, and never assigns one. Work after the cutoff stays available as usual.
 *
 *   Completed 40h · Previously invoiced 32h · Available 8h
 *
 * The original project tag, currency and exact recorded fee totals establish
 * legacy coverage even if descriptions were edited or charges were combined.
 * A question is asked only when its answer changes what can be invoiced: two
 * fees that could be the same earlier line, or a remaining balance that rests
 * on estimated durations. Excess earlier hours are explained, never deducted
 * from later work. A different client or currency is never matched.
 *
 * Pure and read-only. The same calculation runs in the app, the sample, the
 * tests and the offline report.
 */
import { formatMinor, quantityAmount, type MinorUnits } from './money';
import { attribute, eligibleWork, workMinutes, type ProjectSettings, type WorkTask } from './work';
import { chargeList, identity, invoiceClientKey, type ClaimLedger, type EarlierInvoice, type EarlierInvoiceLine } from './earlier';
import { feeItemText, matchingFeeQuantity, sameFeeText } from './feeReconcile';

export const CONTINUITY_RULES = 'continuity/2';

/** The stable id of a project's earlier balance: one per project and currency. */
export function poolKey(projectTag: string, currency: string) {
  return `earlier:${projectTag}|${(currency || '').toUpperCase()}`;
}

/** A draft or issued invoice's claim on an earlier balance (no task links). */
export interface OpeningClaim { invoiceId: string; key: string; minutes: number; state: 'issued' | 'draft' }

export type ContinuityAnswer = { questionId: string; choice: string };

/** A pool's result as established earlier (kept by a future persistent version); lets later edits be flagged instead of absorbed. */
export interface EstablishedPool { key: string; cutoff: string; completedMinutes: number; taskIds: string[] }

export interface ContinuityInput {
  tasks: WorkTask[];
  settings: ProjectSettings[];
  claims: ClaimLedger & { openings?: OpeningClaim[] };
  earlier: EarlierInvoice[];
  answers?: ContinuityAnswer[];
  established?: EstablishedPool[];
  /** A saved draft being edited: its own reservations do not count against it. */
  excludeInvoiceId?: string;
  /** Verifies generated "Name | Item" fee wording against the project's own name (optional). */
  generatedNames?: (tag: string) => string[];
}

export type PoolStatus = 'balanced' | 'partial' | 'over-invoiced' | 'attention';

export interface ContinuityPool {
  /** `${projectTag}|${clientKey}|${currency}`. */
  key: string;
  projectTag: string;
  clientKey: string;
  clientName: string;
  currency: string;
  status: PoolStatus;
  /** Last day the earlier invoices could cover: latest service end, else latest issue day. */
  cutoff: string;
  basis: 'service-dates' | 'through-cutoff';
  /** Completed work up to the cutoff, owned by this project. */
  completedMinutes: number;
  /** Earlier hours counted against it (never more than the work). */
  invoicedMinutes: number;
  /** Newer, task-level claims on that same work. */
  issuedMinutes: number;
  reservedMinutes: number;
  /** Reliable remaining balance, not linked to tasks. */
  openingMinutes: number;
  /** Remaining time that needs an answer before it counts as available; kept out of ready totals. */
  unresolvedMinutes: number;
  /** Answered "already accounted for". */
  accountedMinutes: number;
  /** Earlier hours beyond the recorded work. Explained, never taken from later work. */
  excessMinutes: number;
  /** Part of the work whose duration was missing and counted as 30 minutes. */
  estimatedMinutes: number;
  taskIds: string[];
  lineIds: string[];
  invoiceIds: string[];
  /** Distinct recorded hourly rates (minor units) on its lines; informational. */
  rates: MinorUnits[];
  /** Who the earlier invoices went to, as recorded (a project can change clients). */
  invoicedClients: { key: string; name: string; minutes: number }[];
  notes: string[];
}

export interface FeeMatch {
  lineId: string;
  invoiceId: string;
  projectTag: string;
  chargeId: string | null;
  quantity: number;
  status: 'matched' | 'question' | 'answered' | 'unmatched';
}

export interface ContinuityQuestion {
  id: string;
  /** Why it is uncertain, shown before the question. */
  reason: string;
  /** The tasks behind a time question (titles are the app's to show). */
  evidence?: { taskId: string; date: string; minutes: number }[];
  kind: 'which-charge' | 'was-charge' | 'still-billable';
  projectTag: string;
  clientName: string;
  currency: string;
  text: string;
  /** What is held until it is answered. */
  heldMinor: MinorUnits;
  heldMinutes: number;
  options: { id: string; label: string; detail?: string }[];
  invoiceNumber?: string;
}

export interface ContinuityResult {
  rules: string;
  /** Questions already answered (sample memory), so an answer can be changed. */
  answered: { id: string; projectTag: string; clientName: string; text: string; choice: string; choiceLabel: string }[];
  pools: ContinuityPool[];
  fees: FeeMatch[];
  questions: ContinuityQuestion[];
  /** Tasks inside an established pool: shown under Earlier work, never individually available. */
  earlierTaskIds: Set<string>;
  /** Fixed-fee quantity already invoiced on earlier lines, by charge. */
  chargeBilled: Map<string, number>;
  /** Fixed-fee quantity held by an open question, by charge. */
  chargeHeld: Map<string, number>;
  /** Kept as recorded and listed in the report; changes no amount. */
  notes: { kind: string; invoiceId?: string; lineId?: string; detail?: string }[];
}

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

/** Distinct recipients of earlier invoices, merging an id and a name-only invoice to the same client name. */
export function invoicedClients(entries: { inv: Pick<EarlierInvoice, 'clientId' | 'clientName'>; minutes: number }[]) {
  const out: { key: string; name: string; minutes: number }[] = [];
  for (const { inv, minutes } of entries) {
    const name = (inv.clientName ?? '').trim();
    const key = invoiceClientKey(inv);
    const hit = out.find(c => c.key === key || (!!name && norm(c.name) === norm(name)));
    if (hit) { hit.minutes += minutes; if (!hit.key.startsWith('id:') && key.startsWith('id:')) hit.key = key; if (!hit.name) hit.name = name; }
    else out.push({ key, name, minutes });
  }
  return out;
}

export function analyzeContinuity(input: ContinuityInput): ContinuityResult {
  const { tasks, settings, claims, earlier } = input;
  const byTag = new Map(settings.map(s => [s.tagValue, s]));
  const answers = new Map((input.answers ?? []).map(a => [a.questionId, a.choice]));
  const taskById = new Map(tasks.map(t => [t.id, t]));
  const notes: ContinuityResult['notes'] = [];
  const counted = (invoiceId: string) => invoiceId !== input.excludeInvoiceId;

  // Completed work, by its billing project today (nearest billable ownership).
  const work = eligibleWork(tasks).map(w => {
    const a = attribute(w.tag, byTag);
    const t = taskById.get(w.taskId);
    return { ...w, project: a.kind === 'project' ? a.project.tagValue : '', estimated: !!t && (t.duration === null || t.duration === undefined) && workMinutes(t) > 0 };
  });
  const issued = new Map<string, number>();
  const reserved = new Map<string, number>();
  for (const c of claims.work) {
    if (!counted(c.invoiceId)) continue;
    const m = c.state === 'issued' ? issued : reserved;
    m.set(c.taskId, (m.get(c.taskId) ?? 0) + c.minutes);
  }

  // Earlier lines, each with the project it belongs to today and a verified identity.
  type Line = { line: EarlierInvoiceLine; inv: EarlierInvoice; project: ProjectSettings; identity: ReturnType<typeof identity> };
  const hourly = new Map<string, Line[]>();
  const flat: Line[] = [];
  for (const inv of [...earlier].sort((a, b) => a.issuedAt.localeCompare(b.issuedAt) || a.id.localeCompare(b.id))) {
    if (inv.status === 'void') continue;
    for (const line of inv.lines) {
      if (line.kind === 'manual' || !line.tagValue) { notes.push({ kind: 'line-without-project', invoiceId: inv.id, lineId: line.id }); continue; }
      const a = attribute(line.tagValue, byTag);
      if (a.kind !== 'project') { notes.push({ kind: 'no-current-project', invoiceId: inv.id, lineId: line.id, detail: line.tagValue }); continue; }
      // The line's tag says which project it billed. A project that changed
      // clients (or currency) keeps its history: those hours were invoiced
      // once already, whoever the invoice went to. Noted, never dropped.
      const id = identity(inv, a.project);
      if (id !== 'same' && id !== 'plausible') notes.push({ kind: id === 'currency' ? 'other-currency' : 'other-client', invoiceId: inv.id, lineId: line.id, detail: id });
      if (line.roundingMinutes) notes.push({ kind: 'hours-rounded', invoiceId: inv.id, lineId: line.id, detail: String(line.hours) });
      const entry = { line, inv, project: a.project, identity: id };
      if (line.kind === 'flat') flat.push(entry);
      else if (a.project.rateType === 'flat') notes.push({ kind: 'hours-on-fixed-project', invoiceId: inv.id, lineId: line.id });
      else {
        // One pool per project: a name-only invoice and an id invoice for the same
        // client are compared together against the same work, never twice.
        const key = poolKey(a.project.tagValue, a.project.currency);
        hourly.set(key, [...(hourly.get(key) ?? []), entry]);
      }
    }
  }

  // ── Hourly pools ──────────────────────────────────────────────────────────
  const pools: ContinuityPool[] = [];
  const questions: ContinuityQuestion[] = [];
  const answered: ContinuityResult['answered'] = [];
  const earlierTaskIds = new Set<string>();
  for (const [key, lines] of [...hourly.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const project = lines[0].project;
    const inv0 = lines[0].inv;
    const dated = lines.every(l => l.inv.serviceStart && l.inv.serviceEnd);
    const cutoff = lines.reduce((d, l) => {
      const end = dated ? l.inv.serviceEnd! : l.inv.issueDay;
      return end > d ? end : d;
    }, '');
    const inScope = (date: string) => dated
      ? lines.some(l => date >= l.inv.serviceStart! && date <= l.inv.serviceEnd!)
      : date <= cutoff;
    const sources = work.filter(w => w.project === project.tagValue && inScope(w.date));
    const completed = sources.reduce((s, w) => s + w.minutes, 0);
    const recorded = lines.reduce((s, l) => s + l.line.minutes, 0);
    const openingClaims = (claims.openings ?? []).filter(c => c.key === key && counted(c.invoiceId));
    const issuedMin = sources.reduce((s, w) => s + (issued.get(w.taskId) ?? 0), 0)
      + openingClaims.filter(c => c.state === 'issued').reduce((s, c) => s + c.minutes, 0);
    const reservedMin = sources.reduce((s, w) => s + (reserved.get(w.taskId) ?? 0), 0)
      + openingClaims.filter(c => c.state === 'draft').reduce((s, c) => s + c.minutes, 0);
    const estimated = sources.filter(w => w.estimated).reduce((s, w) => s + w.minutes, 0);
    const pool: ContinuityPool = {
      key, projectTag: project.tagValue, clientKey: project.clientId ? `id:${project.clientId}` : invoiceClientKey(inv0),
      clientName: project.clientName || inv0.clientName, currency: (project.currency || inv0.currency).toUpperCase(), status: 'balanced', cutoff, basis: dated ? 'service-dates' : 'through-cutoff',
      completedMinutes: completed, invoicedMinutes: Math.min(recorded, completed), issuedMinutes: issuedMin, reservedMinutes: reservedMin,
      openingMinutes: 0, unresolvedMinutes: 0, accountedMinutes: 0, excessMinutes: Math.max(0, recorded - completed),
      estimatedMinutes: estimated, taskIds: sources.map(w => w.taskId).sort(), lineIds: lines.map(l => l.line.id),
      invoiceIds: [...new Set(lines.map(l => l.inv.id))], rates: [...new Set(lines.map(l => l.line.rateMinor).filter((r): r is number => r !== null))].sort((a, b) => a - b),
      invoicedClients: invoicedClients(lines.map(l => ({ inv: l.inv, minutes: l.line.minutes }))),
      notes: [],
    };
    for (const id of pool.taskIds) earlierTaskIds.add(id);
    if (pool.rates.length > 1) pool.notes.push('rates-changed');
    if (pool.invoicedClients.length > 1 || (pool.invoicedClients.length === 1 && project.clientId && pool.invoicedClients[0].key !== `id:${project.clientId}`
      && norm(pool.invoicedClients[0].name) !== norm(project.clientName))) pool.notes.push('clients-changed');
    if (!dated && lines.some(l => l.inv.serviceStart && l.inv.serviceEnd)) pool.notes.push('some-dates-missing');

    // Dated lines each check their own period: one line billing more than its
    // period holds is a difference only someone can explain.
    if (dated) {
      for (const l of lines) {
        const inRange = work.filter(w => w.project === project.tagValue && w.date >= l.inv.serviceStart! && w.date <= l.inv.serviceEnd!)
          .reduce((s, w) => s + w.minutes, 0);
        if (l.line.minutes > inRange) pool.notes.push('period-overbilled');
      }
      const overlapping = lines.some((a, i) => lines.some((b, j) => j > i && a.inv.serviceStart! <= b.inv.serviceEnd! && b.inv.serviceStart! <= a.inv.serviceEnd!));
      if (overlapping) pool.notes.push('periods-overlap');
    }

    const remaining = completed - recorded - issuedMin - reservedMin;
    if (recorded > completed) {
      // More earlier hours than recorded work: all of it is covered; the rest is explained, not carried forward.
      pool.status = 'over-invoiced';
      pool.notes.push('more-invoiced-than-recorded');
      if (issuedMin + reservedMin > 0) { pool.status = 'attention'; pool.notes.push('newer-claims-on-covered-work'); }
    } else if (remaining < 0) {
      pool.status = 'attention';
      pool.notes.push('newer-claims-on-covered-work');
    } else if (remaining > 0) {
      pool.status = 'partial';
      // A balance that rests on estimated durations, or on periods that disagree, needs an answer.
      const weak = pool.notes.includes('period-overbilled') || pool.notes.includes('periods-overlap')
        ? remaining : Math.min(estimated, remaining);
      pool.openingMinutes = remaining - weak;
      pool.unresolvedMinutes = weak;
    }

    // An established result is not recomputed away by later edits.
    const before = input.established?.find(e => e.key === key);
    if (before) {
      const added = pool.taskIds.filter(id => !before.taskIds.includes(id));
      const removed = before.taskIds.filter(id => !pool.taskIds.includes(id));
      const changed = completed - before.completedMinutes;
      if (added.length || removed.length || changed !== 0) {
        pool.notes.push('changed-since-established');
        const addedMinutes = sources.filter(w => added.includes(w.taskId)).reduce((s, w) => s + w.minutes, 0);
        const shift = Math.min(pool.openingMinutes, Math.max(addedMinutes, changed, 0));
        pool.openingMinutes -= shift;
        pool.unresolvedMinutes += shift;
        if (pool.status === 'balanced') pool.status = 'attention';
      }
    }

    if (pool.unresolvedMinutes > 0) {
      const id = `hours:${key}`;
      const answer = answers.get(id);
      if (answer === 'billable' || answer === 'accounted') {
        const minutes = pool.unresolvedMinutes;
        answered.push({ id, projectTag: project.tagValue, clientName: pool.clientName, text: `${minutes === 60 ? '1 hour' : `${+(minutes / 60).toFixed(2)} hours`} of earlier work`, choice: answer, choiceLabel: answer === 'billable' ? 'Still to invoice' : 'Already accounted for' });
        if (answer === 'billable') pool.openingMinutes += minutes; else pool.accountedMinutes = minutes;
        pool.unresolvedMinutes = 0;
      } else {
        const hours = pool.unresolvedMinutes / 60;
        const estimatedTasks = sources.filter(w => w.estimated);
        const n = estimatedTasks.length;
        const reason = pool.notes.includes('changed-since-established')
          ? 'Work dated before the last earlier invoice was added or changed after billing was set up.'
          : pool.notes.includes('period-overbilled') || pool.notes.includes('periods-overlap')
            ? 'An earlier invoice lists more hours than its own dates hold, so which period this balance belongs to is unclear.'
            : `${n === 1 ? 'One task has' : `${n} tasks have`} no recorded duration and ${n === 1 ? 'was' : 'were'} counted as 30m${n === 1 ? '' : ' each'}, so this part of the balance is an estimate.`;
        questions.push({
          id, reason, evidence: estimatedTasks.map(w => ({ taskId: w.taskId, date: w.date, minutes: w.minutes })), kind: 'still-billable', projectTag: project.tagValue, clientName: pool.clientName, currency: pool.currency,
          text: hours === 1 ? 'Is this hour still billable?' : `Are these ${Number.isInteger(hours) ? hours : hours.toFixed(1)} hours still billable?`,
          heldMinor: 0, heldMinutes: pool.unresolvedMinutes,
          options: [
            { id: 'billable', label: 'Yes, still to invoice' },
            { id: 'accounted', label: 'Already accounted for' },
            { id: 'later', label: 'Decide later' },
          ],
        });
      }
    }
    pools.push(pool);
  }

  // ── Fixed fees ────────────────────────────────────────────────────────────
  const day = (iso: string) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso.slice(0, 10)}T12:00:00Z`));
  // Each earlier fee line matches at most one charge quantity, and each
  // charge quantity at most once. The amount alone never decides it.
  const chargeBilled = new Map<string, number>();
  const chargeHeld = new Map<string, number>();
  const fees: FeeMatch[] = [];
  const left = new Map<string, number>();
  for (const p of settings) if (p.billable) for (const c of chargeList(p)) left.set(c.id, c.quantity);
  const preResolved = new Map<string, { chargeId: string | null; qty: number; status: FeeMatch['status'] }>();
  const recordFee = (line: EarlierInvoiceLine, inv: EarlierInvoice, project: ProjectSettings, chargeId: string | null, qty: number, status: FeeMatch['status']) => {
    fees.push({ lineId: line.id, invoiceId: inv.id, projectTag: project.tagValue, chargeId, quantity: qty, status });
    if (chargeId && (status === 'matched' || status === 'answered')) {
      chargeBilled.set(chargeId, (chargeBilled.get(chargeId) ?? 0) + qty);
      left.set(chargeId, (left.get(chargeId) ?? 0) - qty);
    }
  };
  const feeCandidates = (line: EarlierInvoiceLine, inv: EarlierInvoice, project: ProjectSettings, qty: number) => {
    const item = feeItemText(line.description, project.tagValue, input.generatedNames);
    const open = chargeList(project).filter(c => c.readyAt !== null && (left.get(c.id) ?? 0) >= qty - 1e-9);
    const readyByInvoice = (c: typeof open[number]) => (c.readyAt ? c.readyAt.slice(0, 10) <= inv.issueDay : c.readyAt === undefined);
    const sameText = (c: typeof open[number]) => sameFeeText(line.description, c.description, project.tagValue, input.generatedNames);
    const quantities = new Map(open.map(c => [c.id, matchingFeeQuantity(line, c, left.get(c.id) ?? 0)]));
    const quantity = (c: typeof open[number]) => quantities.get(c.id) ?? qty;
    const samePrice = (c: typeof open[number]) => quantities.get(c.id) !== null;
    const charges = open.filter(readyByInvoice);
    const priced = charges.filter(samePrice);
    const described = priced.filter(sameText);
    const late = open.filter(c => !readyByInvoice(c) && sameText(c) && samePrice(c));
    const repriced = open.filter(c => sameText(c) && !samePrice(c));
    const candidates = [...new Set(described.length ? [...described, ...late, ...repriced] : [...priced, ...late, ...repriced])];
    return { item, described, late, repriced, candidates, quantity };
  };

  // Honor explicit owner choices before automatic matches.
  for (const { line, inv, project, identity: who } of flat) {
    if (who === 'currency' || who === 'client-and-currency') continue;
    const qty = line.quantity ?? 1;
    const id = `fee:${line.id}`;
    const answer = answers.get(id);
    if (!answer || answer === 'later') continue;
    const { candidates, quantity } = feeCandidates(line, inv, project, qty);
    const chosen = candidates.find(c => c.id === answer);
    // A stale choice isn't the same as the owner saying "not invoiced".
    if (!chosen && answer !== 'none') continue;
    const status: FeeMatch['status'] = chosen ? 'answered' : 'unmatched';
    const chosenQty = chosen ? quantity(chosen) : qty;
    if (chosen) left.set(chosen.id, Math.max(0, (left.get(chosen.id) ?? 0) - chosenQty));
    preResolved.set(line.id, { chargeId: chosen ? chosen.id : null, qty: chosenQty, status });
    answered.push({ id, projectTag: project.tagValue, clientName: inv.clientName || project.clientName, text: `${formatMinor(line.amountMinor, inv.currency)} fee on ${inv.invoiceNumber}`,
      choice: answer, choiceLabel: chosen ? `${chosen.description || 'Fixed fee'} already invoiced` : 'Still to invoice' });
  }

  // Settle clear matches before asking about remaining price-only matches.
  // Each pass is linear in lines × charges, with no search through permutations.
  for (const { line, inv, project, identity: who } of flat) {
    if (preResolved.has(line.id) || (who !== 'same' && who !== 'plausible')) continue;
    const { described, late, repriced, quantity } = feeCandidates(line, inv, project, line.quantity ?? 1);
    if (described.length !== 1 || late.length || repriced.length) continue;
    const chosen = described[0];
    const qty = quantity(chosen);
    left.set(chosen.id, Math.max(0, (left.get(chosen.id) ?? 0) - qty));
    preResolved.set(line.id, { chargeId: chosen.id, qty, status: 'matched' });
  }
  // Older invoices allowed users to replace generated descriptions and to
  // combine multiple charges into a single fee. For the exact same stored
  // project and compatible client/currency, reconcile the remaining legacy
  // amount against the entire set of still-unmatched legacy charges. We do
  // not guess individual assignments for a combined invoice or run a subset
  // search. Explicitly new/upcoming charges are never included here.
  const remainingByProject = new Map<string, Line[]>();
  const exactLegacyScope = (entry: Line) =>
    entry.line.tagValue === entry.project.tagValue &&
    (entry.identity === 'same' || entry.identity === 'plausible') &&
    entry.line.amountMinor > 0;
  for (const entry of flat) {
    if (preResolved.has(entry.line.id) || !exactLegacyScope(entry)) continue;
    const key = entry.project.tagValue;
    remainingByProject.set(key, [...(remainingByProject.get(key) ?? []), entry]);
  }
  for (const entries of remainingByProject.values()) {
    const project = entries[0].project;
    const latestDay = entries.reduce((latest, e) => e.inv.issueDay > latest ? e.inv.issueDay : latest, '');
    const openCharges = chargeList(project).filter(c => (left.get(c.id) ?? 0) > 0 && c.unitMinor > 0);
    const legacyCharges = openCharges.filter(c => c.readyAt === undefined);
    if (!legacyCharges.length) continue;
    // A dated charge that could already have been invoiced, or a competing
    // unresolved invoice from a different owner, is real ambiguity.
    if (openCharges.some(c => c.readyAt && c.readyAt.slice(0, 10) <= latestDay)) continue;
    if (flat.some(e => e.project.tagValue === project.tagValue &&
      !preResolved.has(e.line.id) && !exactLegacyScope(e))) continue;
    const recorded = entries.reduce((sum, e) => sum + e.line.amountMinor, 0);
    const configured = legacyCharges.reduce((sum, c) => sum + quantityAmount(c.unitMinor, left.get(c.id) ?? 0), 0);
    if (recorded !== configured) continue;
    if (legacyCharges.length === 1 && entries.length === 1) {
      const c = legacyCharges[0];
      preResolved.set(entries[0].line.id, { chargeId: c.id, qty: left.get(c.id) ?? 0, status: 'matched' });
      left.set(c.id, 0);
      continue;
    }
    for (const c of legacyCharges) {
      const qty = left.get(c.id) ?? 0;
      chargeBilled.set(c.id, (chargeBilled.get(c.id) ?? 0) + qty);
      left.set(c.id, 0);
    }
    // The balance is proven in aggregate; don't pretend to know which line
    // paid for which charge. Original invoice lines remain untouched.
    for (const { line, inv } of entries) {
      preResolved.set(line.id, { chargeId: null, qty: line.quantity ?? 1, status: 'matched' });
      notes.push({ kind: 'fee-total-matched', invoiceId: inv.id, lineId: line.id, detail: project.tagValue });
    }
  }
  // If an old line has exactly one remaining legacy candidate at the recorded
  // price, its description is not needed to identify it. Preserve genuine
  // ambiguity about repriced, dated, differently-owned, or competing charges.
  for (const entry of flat) {
    const { line, inv, project } = entry;
    if (preResolved.has(line.id) || !exactLegacyScope(entry)) continue;
    const { candidates, late, repriced, quantity } = feeCandidates(line, inv, project, line.quantity ?? 1);
    if (candidates.length !== 1 || late.length || repriced.length || candidates[0].readyAt !== undefined) continue;
    const chosen = candidates[0];
    const qty = quantity(chosen);
    if (flat.some(e => e !== entry && e.project.tagValue === project.tagValue &&
      !preResolved.has(e.line.id) && e.identity !== 'currency' && e.identity !== 'client-and-currency' &&
      feeCandidates(e.line, e.inv, project, e.line.quantity ?? 1).candidates.some(c => c.id === chosen.id))) continue;
    left.set(chosen.id, Math.max(0, (left.get(chosen.id) ?? 0) - qty));
    preResolved.set(line.id, { chargeId: chosen.id, qty, status: 'matched' });
  }
  for (const { line, inv, project, identity: who } of flat) {
    const preAns = preResolved.get(line.id);
    if (preAns) {
      fees.push({ lineId: line.id, invoiceId: inv.id, projectTag: project.tagValue, chargeId: preAns.chargeId, quantity: preAns.qty, status: preAns.status });
      if (preAns.chargeId && (preAns.status === 'answered' || preAns.status === 'matched')) chargeBilled.set(preAns.chargeId, (chargeBilled.get(preAns.chargeId) ?? 0) + preAns.qty);
      continue;
    }
    const qty = line.quantity ?? 1;
    // Money is stricter than hours: a fee in another currency is never this
    // project's charge (€500 is not $500), and one billed to another client
    // is only a possibility to ask about, never matched on its own.
    if (who === 'currency' || who === 'client-and-currency') {
      fees.push({ lineId: line.id, invoiceId: inv.id, projectTag: project.tagValue, chargeId: null, quantity: qty, status: 'unmatched' });
      notes.push({ kind: 'fee-other-currency', invoiceId: inv.id, lineId: line.id, detail: inv.currency });
      continue;
    }
    const otherClient = who === 'client';
    const { item, described, late, repriced, candidates, quantity } = feeCandidates(line, inv, project, qty);
    const id = `fee:${line.id}`;
    const record = (chargeId: string | null, status: FeeMatch['status']) => recordFee(line, inv, project, chargeId, qty, status);
    if (described.length === 1 && !late.length && !repriced.length && !otherClient) {
      recordFee(line, inv, project, described[0].id, quantity(described[0]), 'matched'); continue;
    }
    if (!candidates.length) { record(null, 'unmatched'); notes.push({ kind: 'fee-line-unmatched', invoiceId: inv.id, lineId: line.id }); continue; }
    // Ask once; hold only the candidates until answered.
    record(null, 'question');
    for (const c of candidates) chargeHeld.set(c.id, Math.min(left.get(c.id) ?? 0, (chargeHeld.get(c.id) ?? 0) + quantity(c)));
    const money = formatMinor(line.amountMinor, inv.currency);
    const issuedDay = day(inv.issueDay);
    const c0 = candidates[0];
    const what = item ?? 'a fee';
    const reason = otherClient
      ? `${inv.invoiceNumber} (${issuedDay}) billed ${money} for ${what} to ${inv.clientName || 'another client'}, not ${project.clientName || 'this project\'s client'}.`
      : candidates.length > 1
      ? `${inv.invoiceNumber} (${issuedDay}) billed ${money} for ${what}, and ${candidates.length === 2 ? 'both' : 'several'} of these fees fit it.`
      : repriced.includes(c0)
        ? `${inv.invoiceNumber} (${issuedDay}) billed ${money} for ${what}. ${c0.description || 'This fee'} is ${formatMinor(quantityAmount(c0.unitMinor, quantity(c0)), inv.currency)} now.`
        : late.includes(c0)
          ? `${inv.invoiceNumber} (${issuedDay}) billed ${money} for ${what}. ${c0.description || 'This fee'} was marked ready later, on ${day(c0.readyAt!)}.`
          : `${inv.invoiceNumber} (${issuedDay}) billed ${money}, and ${c0.description || 'this fee'} has the same price but a different description.`;
    const readyDay = (c: typeof candidates[number]) => (c.readyAt ? `ready ${day(c.readyAt)}` : 'ready before ready dates were kept');
    questions.push(candidates.length > 1 ? {
      id, reason, kind: 'which-charge', projectTag: project.tagValue, clientName: inv.clientName || project.clientName, currency: inv.currency,
      text: 'Which one was invoiced?',
      heldMinor: candidates.reduce((s, c) => s + quantityAmount(c.unitMinor, Math.min(quantity(c), c.quantity)), 0), heldMinutes: 0, invoiceNumber: inv.invoiceNumber,
      options: [...candidates.map(c => ({ id: c.id, label: c.description || 'Fixed fee', detail: readyDay(c) })), { id: 'none', label: 'Neither' }, { id: 'later', label: 'Decide later' }],
    } : {
      id, reason, kind: 'was-charge', projectTag: project.tagValue, clientName: inv.clientName || project.clientName, currency: inv.currency,
      text: `Is ${c0.description || 'this fee'} already invoiced?`,
      heldMinor: quantityAmount(c0.unitMinor, Math.min(quantity(c0), c0.quantity)), heldMinutes: 0, invoiceNumber: inv.invoiceNumber,
      options: [{ id: candidates[0].id, label: 'Yes, already invoiced' }, { id: 'none', label: 'No, still to invoice' }, { id: 'later', label: 'Decide later' }],
    });
  }

  return { rules: CONTINUITY_RULES, answered, pools, fees, questions, earlierTaskIds, chargeBilled, chargeHeld, notes };
}

