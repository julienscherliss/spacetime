/*
 * Offline report of earlier (pre-ledger) invoices and the work they might cover.
 *
 *   node scripts/reconcile-legacy-invoices.mjs <snapshot.json> <new-private-report.json> [--summary <new-summary.json>]
 *   node scripts/reconcile-legacy-invoices.mjs --write-sample <new-synthetic-snapshot.json>
 *
 * Reads a snapshot file (scripts/data-snapshot.mjs format) and never opens a
 * connection or reads credentials. Writes two new files, refusing to overwrite:
 *
 * - the private report: source ids, reason codes, original values, evidence,
 *   candidate overlaps and before/after availability per project;
 * - the shareable summary: counts and grouped amounts only, with owners,
 *   clients and projects replaced by ordinal labels. No names, task text,
 *   invoice numbers or raw ids.
 *
 * Coverage uses the same calculation as the app (src/lib/billing, transpiled
 * in memory). Tables a snapshot did not capture make coverage "unavailable";
 * a missing table is never read as containing no claims.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const REPORT_RULES = 'legacy-report/2';
export const TIMEZONE_POLICY = 'Calendar days as stored (task date, invoice range_start/range_end); issue day is the UTC date of issued_at. No time zone conversion.';
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LEDGER_TABLES = ['invoice_drafts', 'invoice_work_allocations', 'invoice_charge_allocations', 'invoice_payments', 'billing_legacy_reviews'];
const BASE_TABLES = ['invoices', 'invoice_items', 'clients', 'tag_billing_settings'];
const COVERAGE_TABLES = ['tasks'];

// ── Money (exact decimals at the boundary) ──────────────────────────────────

function minorUnits(value, digits) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(value));
  if (!match || (match[3] ?? '').slice(digits).replace(/0/g, '')) return null;
  const fraction = (match[3] ?? '').padEnd(digits, '0').slice(0, digits);
  const amount = BigInt(match[2]) * 10n ** BigInt(digits) + BigInt(fraction || '0');
  return match[1] ? -amount : amount;
}

function currencyDigits(currency) {
  if (!/^[A-Z]{3}$/.test(currency ?? '')) return null;
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
  } catch {
    return null;
  }
}

// ── Canonical output ────────────────────────────────────────────────────────

export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().filter(k => value[k] !== undefined).map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(typeof value === 'bigint' ? value.toString() : value);
}
const digest = value => createHash('sha256').update(canonical(value)).digest('hex');

// ── The app's billing calculation, loaded without a build ──────────────────

let billingModules = null;
/** Transpile src/lib/billing (and the synthetic cases) to a private temp dir and import them. */
export async function loadBilling(files = ['lib/billing/money.ts', 'lib/billing/units.ts', 'lib/billing/work.ts', 'lib/billing/earlier.ts', 'lib/billing/feeReconcile.ts', 'lib/billing/continuity.ts', 'lib/billing/labels.ts', 'lib/billing/history.ts', 'lib/billing/projects.ts']) {
  const key = files.join('|');
  if (billingModules?.key === key) return billingModules.mods;
  const require = createRequire(join(REPO, 'package.json'));
  const ts = require('typescript');
  const dir = mkdtempSync(join(tmpdir(), 'spacetime-billing-'));
  try {
    for (const file of files) {
      const source = readFileSync(join(REPO, 'src', file), 'utf8');
      const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
      const out = join(dir, file.replace(/\.ts$/, '.mjs'));
      mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
      writeFileSync(out, outputText.replace(/(from\s+['"])(\.{1,2}\/[^'"]+)(['"])/g, '$1$2.mjs$3'), { mode: 0o600 });
    }
    const mods = {};
    for (const file of files) Object.assign(mods, await import(pathToFileURL(join(dir, file.replace(/\.ts$/, '.mjs'))).href));
    billingModules = { key, mods };
    return mods;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ── Snapshot shape ──────────────────────────────────────────────────────────

/**
 * Array: captured in full. null: the snapshot tool confirmed the table does
 * not exist in the source. undefined: not captured; never treated as empty.
 */
function tableState(snapshot, table) {
  const rows = snapshot.tables?.[table];
  if (Array.isArray(rows)) return 'loaded';
  if (rows === null) return 'absent-in-source';
  return 'not-captured';
}

export function completeness(snapshot) {
  const tables = {};
  for (const t of [...BASE_TABLES, ...COVERAGE_TABLES, 'library_categories', ...LEDGER_TABLES]) tables[t] = tableState(snapshot, t);
  const ledgerStates = LEDGER_TABLES.map(t => tables[t]);
  const invoiceHasVersion = (snapshot.tables?.invoices ?? []).some(r => 'ledger_version' in r);
  let sourceSchema;
  if (ledgerStates.every(s => s === 'absent-in-source') && !invoiceHasVersion) sourceSchema = 'pre-ledger';
  else if (ledgerStates.every(s => s === 'loaded')) sourceSchema = 'ledger';
  else sourceSchema = 'unknown';
  const reasons = [];
  for (const t of COVERAGE_TABLES) if (tables[t] !== 'loaded') reasons.push(`${t}-${tables[t]}`);
  if (sourceSchema === 'unknown') reasons.push('ledger-tables-incomplete');
  return { tables, sourceSchema, coverage: reasons.length ? 'unavailable' : 'complete', reasons };
}

// ── Row mapping ─────────────────────────────────────────────────────────────

const num = v => (v === null || v === undefined || v === '' ? null : Number(v));
const mapTask = r => ({
  id: r.id, date: r.date, duration: num(r.duration), completed: !!r.completed, category: r.category ?? undefined,
  archiveReason: r.archive_reason ?? undefined, inWaitingRoom: !!r.in_waiting_room, groupId: r.group_id ?? undefined,
});
const mapSettings = r => ({
  id: r.id, tagValue: r.tag_value, billable: !!r.billable, parentOnly: !!r.parent_only, rateType: r.rate_type,
  hourlyRate: Number(r.hourly_rate) || 0, flatRate: Number(r.flat_rate) || 0,
  flatItems: Array.isArray(r.flat_items) ? r.flat_items : [], clientName: r.client_name ?? '', clientId: r.client_id ?? null,
  currency: (r.currency ?? 'USD').toUpperCase(),
});
const mapInvoice = (r, items) => ({
  id: r.id, invoiceNumber: r.invoice_number, clientName: r.client_name ?? '', clientId: r.client_id ?? null, status: r.status,
  currency: (r.currency ?? '').toUpperCase(), subtotal: Number(r.subtotal) || 0, total: Number(r.total) || 0,
  rangeStart: r.range_start ?? null, rangeEnd: r.range_end ?? null, issuedAt: r.issued_at, paidAt: r.paid_at ?? null,
  ledgerVersion: r.ledger_version ?? null,
  items: items.map(it => ({
    id: it.id, tagValue: it.tag_value ?? '', description: it.description ?? '', rateType: it.rate_type,
    hours: Number(it.hours) || 0, amount: Number(it.amount) || 0, position: it.position ?? undefined,
    // The recorded rate, kept as recorded; null when the row has none (never derived from the total).
    rate: it.rate === null || it.rate === undefined || it.rate === '' ? null : Number(it.rate),
  })),
});

// ── Evidence checks (unchanged rules, extended) ─────────────────────────────

function evidence(snapshot) {
  const { invoices, invoice_items: items, clients, tag_billing_settings: settings } = snapshot.tables;
  const invoiceById = new Map(invoices.map(row => [row.id, row]));
  const clientById = new Map(clients.map(row => [row.id, row]));
  const clientNames = new Map();
  for (const client of clients) {
    const key = JSON.stringify([client.user_id, (client.name ?? '').trim().toLowerCase()]);
    clientNames.set(key, (clientNames.get(key) ?? 0) + 1);
  }
  const tags = new Set(settings.map(row => JSON.stringify([row.user_id, row.tag_value])));
  const issues = [];
  const linesByInvoice = new Map();
  for (const line of items) {
    const invoice = invoiceById.get(line.invoice_id);
    if (!invoice || invoice.user_id !== line.user_id) {
      issues.push({ kind: 'orphan-or-owner-mismatch', lineId: line.id, invoiceId: line.invoice_id });
      continue;
    }
    const lines = linesByInvoice.get(line.invoice_id) ?? [];
    lines.push(line);
    linesByInvoice.set(line.invoice_id, lines);
  }
  for (const lines of linesByInvoice.values()) {
    lines.sort((a, b) => (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER) || String(a.id).localeCompare(String(b.id)));
  }
  const totals = new Map();
  const numbers = new Map();
  const legacy = invoices.filter(row => row.ledger_version === 1 || row.ledger_version == null);
  for (const invoice of [...legacy].sort((a, b) => String(a.id).localeCompare(String(b.id)))) {
    const report = (kind, details = {}) => issues.push({ kind, invoiceId: invoice.id, ...details });
    const lines = linesByInvoice.get(invoice.id) ?? [];
    const name = (invoice.client_name ?? '').trim().toLowerCase();
    const client = invoice.client_id ? clientById.get(invoice.client_id) : null;
    if (invoice.client_id && client?.user_id !== invoice.user_id) report('missing-or-mismatched-client');
    if (!invoice.client_id && (clientNames.get(JSON.stringify([invoice.user_id, name])) ?? 0) > 1) report('ambiguous-client-name');
    if (!invoice.client_id) report('unlinked-client');
    const clientKey = invoice.client_id ?? `name:${name}`;
    const numberKey = JSON.stringify([invoice.user_id, clientKey, invoice.invoice_number]);
    const prior = numbers.get(numberKey);
    if (prior) report('duplicate-invoice-number', { otherInvoiceId: prior });
    else numbers.set(numberKey, invoice.id);
    if (!lines.length) report('missing-lines');
    if (invoice.status === 'paid' && !invoice.paid_at) report('paid-date-unknown');
    if (invoice.ledger_version == null && 'ledger_version' in invoice) report('ledger-version-missing');
    const projectTags = [...new Set(lines.map(line => line.tag_value).filter(Boolean))].sort();
    for (const tag of projectTags) {
      if (!tags.has(JSON.stringify([invoice.user_id, tag]))) report('missing-project-settings', { tag });
    }
    const seen = new Map();
    for (const line of lines) {
      const k = canonical([line.tag_value, line.description, line.rate_type, String(line.hours), String(line.amount)]);
      if (seen.has(k)) report('duplicated-line', { lineId: line.id, otherLineId: seen.get(k) });
      else seen.set(k, line.id);
      if (line.rate_type === 'hourly' && String(line.hours).includes('.') && (Number(line.hours) * 60) % 1 !== 0) {
        report('decimal-hours-rounded', { lineId: line.id, hours: String(line.hours) });
      }
    }

    const currency = (invoice.currency ?? '').toUpperCase();
    const digits = currencyDigits(currency);
    if (digits !== null && digits > 2) report('currency-precision-unsupported-in-app', { currency });
    const total = digits === null ? null : minorUnits(invoice.total, digits);
    const subtotal = digits === null ? null : minorUnits(invoice.subtotal, digits);
    if (total === null || subtotal === null) {
      report('invalid-amount-or-currency');
      continue;
    }
    const amounts = lines.map(line => minorUnits(line.amount, digits));
    if (amounts.some(amount => amount === null)) report('invalid-line-amount');
    else if (lines.length && amounts.reduce((sum, amount) => sum + amount, 0n) !== subtotal) {
      report('line-subtotal-mismatch', { linesMinor: amounts.reduce((s, a) => s + a, 0n).toString(), subtotalMinor: subtotal.toString() });
    }
    if (subtotal !== total) report('header-total-differs-from-subtotal', { subtotalMinor: subtotal.toString(), totalMinor: total.toString() });
    if (total <= 0n && invoice.status !== 'void') report('zero-or-negative-balance');
    const groupKey = JSON.stringify([invoice.user_id, clientKey, currency, invoice.status]);
    const group = totals.get(groupKey) ?? {
      owner: invoice.user_id, clientKey, currency, status: invoice.status, count: 0, subtotalMinor: 0n, totalMinor: 0n,
    };
    group.count += 1;
    group.subtotalMinor += subtotal;
    group.totalMinor += total;
    totals.set(groupKey, group);
  }
  issues.sort((a, b) => a.kind.localeCompare(b.kind) || String(a.invoiceId ?? '').localeCompare(String(b.invoiceId ?? '')) || String(a.lineId ?? '').localeCompare(String(b.lineId ?? '')));
  return {
    legacy, linesByInvoice, issues,
    totals: [...totals.values()]
      .sort((a, b) => canonical([a.owner, a.clientKey, a.currency, a.status]).localeCompare(canonical([b.owner, b.clientKey, b.currency, b.status])))
      .map(group => ({ ...group, subtotalMinor: group.subtotalMinor.toString(), totalMinor: group.totalMinor.toString() })),
  };
}

// ── Coverage: before (pooled) and after (earlier-work model) ────────────────

// ── Release 30 reference (code-derived from 48ae5e7d, never run) ──────────
//
// useBillingData: a project's own completed minutes (nearest billable anchor,
// duration || 30, deleted excluded) minus every invoice line's hours on the
// exact same tag, all invoices and statuses, flat lines included; a fixed fee
// is zero once anything was invoiced on the tag. The generator differs: it
// rolls subtags into each tag and, with a date filter, subtracts nothing.
export function release30Reference(tasks, settings, stored) {
  const byTag = new Map(settings.map(s => [s.tagValue, s]));
  const anchorOf = tag => {
    const parts = tag.split('/');
    for (let i = parts.length; i >= 1; i--) {
      const s = byTag.get(parts.slice(0, i).join('/'));
      if (s) return s.billable || s.parentOnly ? s : null;
    }
    return null;
  };
  const own = new Map();
  const rolled = new Map();
  for (const t of tasks) {
    if (t.archiveReason === 'deleted' || !t.completed || !t.category) continue;
    const mins = t.duration || 30;
    const anchor = anchorOf(t.category);
    if (anchor?.billable) own.set(anchor.tagValue, (own.get(anchor.tagValue) ?? 0) + mins);
    const parts = t.category.split('/');
    for (let i = 1; i <= parts.length; i++) rolled.set(parts.slice(0, i).join('/'), (rolled.get(parts.slice(0, i).join('/')) ?? 0) + mins);
  }
  const invoiced = new Map();
  for (const inv of stored) for (const it of inv.items) invoiced.set(it.tagValue, (invoiced.get(it.tagValue) ?? 0) + (Number(it.hours) || 0) * 60);
  const out = {};
  for (const s of settings) {
    if (!s.billable) continue;
    const used = invoiced.get(s.tagValue) ?? 0;
    const dashboard = Math.max(0, (own.get(s.tagValue) ?? 0) - used);
    const generator = Math.max(0, (rolled.get(s.tagValue) ?? 0) - used);
    const flatTotal = (s.flatItems ?? []).reduce((sum, it) => sum + (Number(it.amount) || 0) * (it.quantity ?? 1), 0) || Number(s.flatRate) || 0;
    out[s.tagValue] = {
      availableMinutes: s.rateType === 'hourly' ? dashboard : 0,
      generatorMinutes: s.rateType === 'hourly' ? generator : 0,
      // Decimal dollars as release 30 computed them (not minor units).
      amount: s.rateType === 'hourly' ? Math.round((dashboard / 60) * s.hourlyRate * 100) / 100 : used > 0 ? 0 : flatTotal,
    };
  }
  return out;
}

function projectSnapshot(p) {
  const sum = key => p.work.reduce((s, w) => s + (w[key] ?? 0), 0);
  return {
    completedMinutes: p.completedMinutes, availableMinutes: p.availableMinutes, heldMinutes: p.heldMinutes,
    billedMinutes: sum('billedMinutes'), reservedMinutes: sum('reservedMinutes'), excludedMinutes: sum('excludedMinutes'),
    readyMinor: p.amountMinor, upcomingMinor: p.waitingMinor,
    heldChargeMinor: p.charges.reduce((s, c) => s + (c.held ? Math.round(c.unitMinor * c.held) : 0), 0),
    charges: p.charges.map(c => ({ chargeId: c.id, quantity: c.quantity, ready: c.remaining, upcoming: c.waiting, held: c.held ?? 0 })),
  };
}

async function coverage(snapshot, ev, complete) {
  if (complete.coverage !== 'complete') return { status: 'unavailable', reasons: complete.reasons, owners: [] };
  const lib = await loadBilling();
  const t = snapshot.tables;
  const owners = [...new Set([...t.invoices.map(r => r.user_id), ...t.tag_billing_settings.map(r => r.user_id)])].sort();
  const out = [];
  for (const owner of owners) {
    const tasks = t.tasks.filter(r => r.user_id === owner).map(mapTask);
    const settings = t.tag_billing_settings.filter(r => r.user_id === owner).map(mapSettings);
    const stored = t.invoices.filter(r => r.user_id === owner).map(r => mapInvoice(r, ev.linesByInvoice.get(r.id) ?? []));
    const history = lib.normalizeHistory(stored, complete.sourceSchema);
    const work = [];
    const charges = [];
    if (complete.sourceSchema === 'ledger') {
      for (const a of t.invoice_work_allocations.filter(r => r.user_id === owner && r.state !== 'released')) {
        work.push({ invoiceId: a.invoice_id ?? a.draft_id, taskId: a.task_id, minutes: Number(a.minutes), state: a.state === 'issued' ? 'issued' : 'draft' });
      }
      for (const a of t.invoice_charge_allocations.filter(r => r.user_id === owner && r.state !== 'released')) {
        charges.push({ invoiceId: a.invoice_id ?? a.draft_id, chargeId: a.charge_id, quantity: Number(a.quantity), state: a.state === 'issued' ? 'issued' : 'draft' });
      }
    }
    const legacy = history.earlier.map(inv => ({
      id: inv.id, invoiceNumber: inv.invoiceNumber, issuedAt: inv.issuedAt, status: inv.status,
      items: stored.find(s => s.id === inv.id).items.filter(it => it.tagValue).map(it => ({ tagValue: it.tagValue, rateType: it.rateType === 'flat' ? 'flat' : 'hourly', hours: it.hours, amount: it.amount })),
    })).filter(inv => inv.status !== 'void');
    const ledger = { work, charges, legacy };
    const before = lib.summarizeProjects(tasks, settings, ledger);
    const after = lib.summarizeProjects(tasks, settings, ledger, { earlier: { invoices: history.earlier, decisions: [] } });
    const analysis = after.earlier;
    const automatic = lib.summarizeProjects(tasks, settings, ledger, { continuity: { invoices: history.earlier }, historyUnavailable: history.incomplete.length > 0 });
    const r30 = release30Reference(tasks, settings, stored.filter(i => i.status !== 'draft'));
    const projects = after.projects.map(p => {
      const b = before.projects.find(x => x.tag === p.tag);
      const from = projectSnapshot(b);
      const to = projectSnapshot(p);
      const linesHolding = analysis.lines.filter(l => l.projectTag === p.tag && l.status === 'open');
      const timeReasons = new Set();
      const feeReasons = new Set();
      for (const l of linesHolding) {
        const set = l.kind === 'flat' ? feeReasons : timeReasons;
        set.add(l.kind === 'flat' ? 'held-by-open-earlier-fee-line' : 'held-by-open-earlier-line');
        for (const n of l.notes) set.add(n);
      }
      for (const c of analysis.conflicts) if (c.kind === 'identity-conflict') {
        const line = analysis.lines.find(l => l.lineId === c.lineId);
        if (line?.projectTag === p.tag) timeReasons.add('identity-conflict-not-offset');
      }
      if (b?.issues.some(i => i.kind === 'legacy-review') || (b && from.availableMinutes + from.heldMinutes < to.availableMinutes + to.heldMinutes)) {
        timeReasons.add('pooled-hour-subtraction-removed');
      }
      if (b && from.charges.every(c => c.ready === 0 && c.upcoming === 0) && to.charges.some(c => c.ready > 0 || c.upcoming > 0 || c.held > 0)) {
        feeReasons.add('earlier-flat-line-no-longer-zeroes-every-fee');
      }
      const changes = [];
      for (const field of ['availableMinutes', 'heldMinutes', 'readyMinor', 'upcomingMinor', 'heldChargeMinor']) {
        if (from[field] === to[field]) continue;
        const reasons = field.endsWith('Minutes') ? timeReasons
          : field === 'readyMinor' && from.availableMinutes !== to.availableMinutes ? new Set([...timeReasons, ...feeReasons]) : feeReasons;
        changes.push({ field, from: from[field], to: to[field], reasons: reasons.size ? [...reasons].sort() : ['unexplained'] });
      }
      // The buckets must add up; an imbalance stops conversion.
      const balanced = to.completedMinutes === to.billedMinutes + to.reservedMinutes + to.excludedMinutes + to.heldMinutes + to.availableMinutes;
      const a = automatic.projects.find(x => x.tag === p.tag);
      return {
        tag: p.tag, settingsId: p.settingsId, clientKey: p.clientKey, currency: p.currency,
        before: from, after: to, changes, balanced,
        release30: r30[p.tag] ?? null,
        automatic: a ? {
          availableMinutes: a.availableMinutes, readyMinor: a.amountMinor, upcomingMinor: a.waitingMinor, heldFeeMinor: a.heldFeeMinor ?? 0,
          earlier: a.earlier ?? null,
        } : null,
      };
    });
    out.push({
      owner,
      versions: { earlier: history.earlier.length, ledger: history.ledgerIds.length, incomplete: history.incomplete },
      projects,
      lines: analysis.lines,
      review: analysis.review,
      conflicts: analysis.conflicts,
      uncoveredLines: analysis.lines.filter(l => l.excessMinutes > 0).map(l => ({ lineId: l.lineId, invoiceId: l.invoiceId, excessMinutes: l.excessMinutes })),
      decisionsApplied: 0,
      continuity: {
        rules: lib.CONTINUITY_RULES,
        pools: automatic.continuity.pools,
        questions: automatic.continuity.questions.map(q => ({ id: q.id, kind: q.kind, projectTag: q.projectTag, currency: q.currency, heldMinor: q.heldMinor, heldMinutes: q.heldMinutes })),
        fees: automatic.continuity.fees,
        notes: automatic.continuity.notes,
      },
      reviewRows: complete.sourceSchema === 'ledger' ? t.billing_legacy_reviews.filter(r => r.user_id === owner).length : 0,
    });
  }
  return { status: 'complete', rules: lib.EARLIER_RULES_VERSION, owners: out };
}

// ── Public entry points ─────────────────────────────────────────────────────

/**
 * The original evidence report (legacy-report/1), kept unchanged as the
 * comparison baseline; the private Postgres rehearsal compares its output
 * before and after the ledger migration.
 */
export function reconcileLegacyInvoices(snapshot) {
  const required = ['invoices', 'invoice_items', 'clients', 'tag_billing_settings'];
  for (const table of required) {
    if (!Array.isArray(snapshot.tables?.[table])) throw new Error(`Snapshot lacks a complete ${table} table.`);
  }
  const { invoices, invoice_items: items, clients, tag_billing_settings: settings } = snapshot.tables;
  const invoiceById = new Map(invoices.map(row => [row.id, row]));
  const clientById = new Map(clients.map(row => [row.id, row]));
  const clientNames = new Map();
  for (const client of clients) {
    const key = JSON.stringify([client.user_id, client.name.trim().toLowerCase()]);
    clientNames.set(key, (clientNames.get(key) ?? 0) + 1);
  }
  const tags = new Set(settings.map(row => JSON.stringify([row.user_id, row.tag_value])));
  const issues = [];
  const linesByInvoice = new Map();
  for (const line of items) {
    const invoice = invoiceById.get(line.invoice_id);
    if (!invoice || invoice.user_id !== line.user_id) {
      issues.push({ kind: 'orphan-or-owner-mismatch', lineId: line.id, invoiceId: line.invoice_id });
      continue;
    }
    const lines = linesByInvoice.get(line.invoice_id) ?? [];
    lines.push(line);
    linesByInvoice.set(line.invoice_id, lines);
  }
  const totals = new Map();
  const numbers = new Map();
  const legacy = invoices.filter(row => row.ledger_version === 1 || row.ledger_version == null);
  for (const invoice of legacy) {
    const report = (kind, details = {}) => issues.push({ kind, invoiceId: invoice.id, ...details });
    const lines = linesByInvoice.get(invoice.id) ?? [];
    const name = (invoice.client_name ?? '').trim().toLowerCase();
    const client = invoice.client_id ? clientById.get(invoice.client_id) : null;
    if (invoice.client_id && client?.user_id !== invoice.user_id) report('missing-or-mismatched-client');
    if (!invoice.client_id && (clientNames.get(JSON.stringify([invoice.user_id, name])) ?? 0) > 1) {
      report('ambiguous-client-name');
    }
    const clientKey = invoice.client_id ?? `name:${name}`;
    const numberKey = JSON.stringify([invoice.user_id, clientKey, invoice.invoice_number]);
    const prior = numbers.get(numberKey);
    if (prior) report('duplicate-invoice-number', { otherInvoiceId: prior });
    else numbers.set(numberKey, invoice.id);
    if (!lines.length) report('missing-lines');
    if (invoice.status === 'paid' && !invoice.paid_at) report('paid-date-unknown');
    const projectTags = [...new Set(lines.map(line => line.tag_value).filter(Boolean))].sort();
    for (const tag of projectTags) {
      if (!tags.has(JSON.stringify([invoice.user_id, tag]))) report('missing-project-settings', { tag });
    }
    if (projectTags.length) report('legacy-work-needs-review', { projectTags });

    const digits = currencyDigits(invoice.currency);
    const total = digits === null ? null : minorUnits(invoice.total, digits);
    const subtotal = digits === null ? null : minorUnits(invoice.subtotal, digits);
    if (total === null || subtotal === null) {
      report('invalid-amount-or-currency');
      continue;
    }
    const amounts = lines.map(line => minorUnits(line.amount, digits));
    if (amounts.some(amount => amount === null)) report('invalid-line-amount');
    else if (lines.length && amounts.reduce((sum, amount) => sum + amount, 0n) !== subtotal) {
      report('line-subtotal-mismatch');
    }
    if (subtotal !== total) report('header-total-differs-from-subtotal');
    const groupKey = JSON.stringify([invoice.user_id, clientKey, invoice.currency, invoice.status]);
    const group = totals.get(groupKey) ?? {
      owner: invoice.user_id, clientKey, currency: invoice.currency, status: invoice.status,
      count: 0, subtotalMinor: 0n, totalMinor: 0n,
    };
    group.count += 1;
    group.subtotalMinor += subtotal;
    group.totalMinor += total;
    totals.set(groupKey, group);
  }
  return {
    legacyInvoiceCount: legacy.length,
    totals: [...totals.values()].map(group => ({
      ...group,
      subtotalMinor: group.subtotalMinor.toString(),
      totalMinor: group.totalMinor.toString(),
    })),
    issues,
  };
}

/** Evidence, completeness and work coverage from an existing snapshot, with no database connection. */
export async function reportEarlierWork(snapshot, { now = new Date() } = {}) {
  for (const table of BASE_TABLES) {
    if (!Array.isArray(snapshot.tables?.[table])) throw new Error(`Snapshot lacks a complete ${table} table.`);
  }
  const complete = completeness(snapshot);
  const ev = evidence(snapshot);
  const used = {};
  for (const tname of [...BASE_TABLES, ...COVERAGE_TABLES, ...LEDGER_TABLES]) used[tname] = snapshot.tables?.[tname] ?? null;
  return {
    generatedAt: now.toISOString(),
    rules: REPORT_RULES,
    sourceDigest: digest(used),
    snapshotCutoff: snapshot.capturedAt ?? null,
    timezonePolicy: TIMEZONE_POLICY,
    completeness: complete,
    legacyInvoiceCount: ev.legacy.length,
    totals: ev.totals,
    issues: ev.issues,
    coverage: await coverage(snapshot, ev, complete),
  };
}

/** Counts and grouped amounts only: no names, numbers, tags or raw ids. */
export function shareableSummary(report) {
  const ownerLabel = new Map();
  const clientLabel = new Map();
  const projectLabel = new Map();
  const label = (map, prefix, key) => {
    if (!map.has(key)) map.set(key, `${prefix}-${map.size + 1}`);
    return map.get(key);
  };
  for (const g of report.totals) label(ownerLabel, 'owner', g.owner);
  const issueCounts = {};
  for (const issue of report.issues) issueCounts[issue.kind] = (issueCounts[issue.kind] ?? 0) + 1;
  const sum = (rows, key) => rows.reduce((s, r) => s + r[key], 0);
  return {
    generatedAt: report.generatedAt,
    rules: report.rules,
    sourceDigest: report.sourceDigest,
    snapshotCutoff: report.snapshotCutoff,
    timezonePolicy: report.timezonePolicy,
    completeness: { sourceSchema: report.completeness.sourceSchema, coverage: report.completeness.coverage, reasons: report.completeness.reasons },
    legacyInvoices: report.legacyInvoiceCount,
    issueCounts: Object.fromEntries(Object.entries(issueCounts).sort()),
    totals: report.totals.map(g => ({
      owner: label(ownerLabel, 'owner', g.owner), client: label(clientLabel, 'client', `${g.owner}|${g.clientKey}`),
      currency: g.currency, status: g.status, count: g.count, subtotalMinor: g.subtotalMinor, totalMinor: g.totalMinor,
    })),
    coverage: report.coverage.status !== 'complete' ? { status: report.coverage.status, reasons: report.coverage.reasons } : {
      status: 'complete',
      owners: report.coverage.owners.map(o => ({
        owner: label(ownerLabel, 'owner', o.owner),
        versions: { earlier: o.versions.earlier, ledger: o.versions.ledger, incomplete: o.versions.incomplete.length },
        reviewRows: o.review.length,
        reviewMinutes: sum(o.review, 'reviewMinutes'),
        excessMinutes: sum(o.review, 'excessMinutes'),
        uncoveredLines: o.uncoveredLines.length,
        conflicts: Object.fromEntries(Object.entries(o.conflicts.reduce((m, c) => ({ ...m, [c.kind]: (m[c.kind] ?? 0) + 1 }), {})).sort()),
        unbalancedProjects: o.projects.filter(p => !p.balanced).length,
        projects: o.projects.map(p => ({
          project: label(projectLabel, 'project', `${o.owner}|${p.tag}`), currency: p.currency,
          before: { availableMinutes: p.before.availableMinutes, heldMinutes: p.before.heldMinutes, readyMinor: p.before.readyMinor, upcomingMinor: p.before.upcomingMinor },
          after: {
            availableMinutes: p.after.availableMinutes, heldMinutes: p.after.heldMinutes, billedMinutes: p.after.billedMinutes,
            reservedMinutes: p.after.reservedMinutes, excludedMinutes: p.after.excludedMinutes,
            readyMinor: p.after.readyMinor, upcomingMinor: p.after.upcomingMinor, heldChargeMinor: p.after.heldChargeMinor,
          },
          changeReasons: [...new Set(p.changes.flatMap(c => c.reasons))].sort(),
          release30: p.release30 ? { availableMinutes: p.release30.availableMinutes, generatorMinutes: p.release30.generatorMinutes, amount: p.release30.amount } : null,
          automatic: p.automatic ? {
            availableMinutes: p.automatic.availableMinutes, readyMinor: p.automatic.readyMinor, upcomingMinor: p.automatic.upcomingMinor, heldFeeMinor: p.automatic.heldFeeMinor,
            previouslyInvoicedMinutes: p.automatic.earlier?.previouslyInvoicedMinutes ?? 0, earlierBalanceMinutes: p.automatic.earlier?.availableMinutes ?? 0,
            unresolvedMinutes: p.automatic.earlier?.unresolvedMinutes ?? 0, excessMinutes: p.automatic.earlier?.excessMinutes ?? 0, status: p.automatic.earlier?.status ?? 'no-earlier-invoices',
          } : null,
        })),
        automaticQuestions: Object.fromEntries(Object.entries(o.continuity.questions.reduce((m, q) => ({ ...m, [q.kind]: (m[q.kind] ?? 0) + 1 }), {})).sort()),
      })),
    },
  };
}

const CASE_FILES = ['lib/billing/money.ts', 'lib/billing/units.ts', 'lib/billing/work.ts', 'lib/billing/earlier.ts', 'lib/billing/feeReconcile.ts', 'lib/billing/continuity.ts', 'lib/billing/labels.ts', 'lib/billing/history.ts', 'lib/billing/projects.ts', 'sample/earlierInvoicesCases.ts', 'sample/continuityCases.ts'];

/**
 * Release 30, the current redesign and the automatic result side by side on
 * the synthetic continuity accounts (fictional). Markdown, for the docs.
 */
export async function compareCases() {
  const lib = await loadBilling(CASE_FILES);
  const h = m => (m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`).replace(/^0h /, '');
  const rows = ['| Account · project | Currency | Release 30 (dashboard / generator) | Current redesign | Automatic | Why it differs |', '|---|---|---|---|---|---|'];
  const summary = [];
  for (const [name, acc] of [['Clean', lib.cleanAccount()], ['Exceptions', lib.exceptionsAccount()]]) {
    const ctx = { categories: acc.categories, projectTags: acc.settings.filter(s => s.billable && !s.parentOnly).map(s => s.tagValue) };
    const names = tag => lib.generatedNames(tag, ctx);
    const legacy = acc.earlier.map(inv => ({ id: inv.id, invoiceNumber: inv.invoiceNumber, issuedAt: inv.issuedAt, status: inv.status,
      items: acc.stored.find(s => s.id === inv.id).items.filter(it => it.tagValue).map(it => ({ tagValue: it.tagValue, rateType: it.rateType === 'flat' ? 'flat' : 'hourly', hours: it.hours, amount: it.amount })) }));
    const ledger = { work: acc.claims.work, charges: acc.claims.charges, legacy };
    const base = lib.summarizeProjects(acc.tasks, acc.settings, ledger);
    const auto = lib.summarizeProjects(acc.tasks, acc.settings, ledger, { continuity: { invoices: acc.earlier, generatedNames: names } });
    const r30 = release30Reference(acc.tasks, acc.settings, acc.stored);
    for (const a of auto.projects) {
      const b = base.projects.find(x => x.tag === a.tag);
      const r = r30[a.tag];
      const money = m => lib.formatMinor(m, a.currency);
      const r30Money = r ? lib.formatMinor(lib.storedToMinor(r.amount, a.currency), a.currency) : '—';
      const pool = auto.continuity.pools.find(x => x.projectTag === a.tag);
      const why = [];
      const lineIds = new Set(acc.stored.flatMap(inv => inv.items.filter(it => it.tagValue === a.tag).map(it => it.id)));
      const noteFor = kind => auto.continuity.notes.some(n => n.kind === kind && lineIds.has(n.lineId));
      if (a.rateType === 'hourly' && r && r.availableMinutes !== a.availableMinutes) {
        if (noteFor('identity-conflict')) why.push('release 30 also subtracted an invoice in another currency or for another client');
        if (acc.stored.some(inv => inv.items.some(it => it.tagValue === a.tag && it.rateType === 'flat'))) why.push('release 30 counted a fee line\'s quantity as hours');
        if (pool?.excessMinutes && a.availableMinutes > r.availableMinutes) why.push('release 30 took the excess hours from later work');
        if (r.generatorMinutes !== r.availableMinutes) why.push('release 30\'s generator also counted subtag time');
      }
      if (a.rateType === 'flat' && r && r.amount === 0 && a.amountMinor + a.waitingMinor > 0) why.push('release 30 and the redesign zeroed every fee once one fee was invoiced; automatic matches the one fee it was');
      if (b && b.availableMinutes !== a.availableMinutes && a.rateType === 'hourly') why.push(b.heldMinutes ? `redesign held ${h(b.heldMinutes)} for review` : 'redesign pooled hours against today\'s projects');
      if (pool?.excessMinutes) why.push(`${h(pool.excessMinutes)} more invoiced than recorded; not taken from later work`);
      if (pool?.unresolvedMinutes) why.push(`${h(pool.unresolvedMinutes)} waits for an answer`);
      if (a.heldFeeMinor) why.push(`${money(a.heldFeeMinor)} in fees waits for an answer`);
      const label = lib.billingPath(a.tag, ctx);
      rows.push(`| ${name} · ${label} | ${a.currency} | ${r ? `${a.rateType === 'hourly' ? `${h(r.availableMinutes)} / ${h(r.generatorMinutes)}, ` : ''}${r30Money}` : '—'} | ${b ? `${a.rateType === 'hourly' ? `${h(b.availableMinutes)} available${b.heldMinutes ? `, ${h(b.heldMinutes)} held` : ''}, ` : ''}${money(b.amountMinor)} ready${b.waitingMinor ? `, ${money(b.waitingMinor)} upcoming` : ''}` : '—'} | ${a.rateType === 'hourly' ? `${h(a.availableMinutes)} available, ` : ''}${money(a.amountMinor)} ready${a.waitingMinor ? `, ${money(a.waitingMinor)} upcoming` : ''}${a.heldFeeMinor ? `, ${money(a.heldFeeMinor)} held` : ''} | ${why.join('; ') || 'same'} |`);
    }
    const questions = auto.continuity.questions;
    summary.push({ name, projects: auto.projects.length, resolved: auto.projects.filter(p => !questions.some(q => q.projectTag === p.tag)).length, questions: questions.map(q => `${q.reason} ${q.text}`) });
  }
  return { table: rows.join('\n'), summary };
}

/** A synthetic snapshot (fictional data) built from src/sample/earlierInvoicesCases.ts, with a second owner reusing names and tags. */
export async function syntheticSnapshot() {
  const lib = await loadBilling(CASE_FILES);
  const acc = lib.earlierAccount();
  const rows = { tasks: [], clients: [], tag_billing_settings: [], invoices: [], invoice_items: [] };
  const add = (owner, prefix, data) => {
    const id = v => (v ? `${prefix}${v}` : v);
    for (const t of data.tasks) rows.tasks.push({
      id: id(t.id), user_id: owner, date: t.date, duration: t.duration ?? null, completed: t.completed, category: t.category ?? null,
      archive_reason: t.archiveReason ?? null, in_waiting_room: false, group_id: null,
    });
    for (const s of data.settings) rows.tag_billing_settings.push({
      id: id(s.id), user_id: owner, tag_value: s.tagValue, billable: s.billable, parent_only: s.parentOnly, rate_type: s.rateType,
      hourly_rate: String(s.hourlyRate), flat_rate: String(s.flatRate), flat_items: s.flatItems, client_name: s.clientName,
      client_id: id(s.clientId), currency: s.currency,
    });
    for (const inv of data.stored) {
      rows.invoices.push({
        id: id(inv.id), user_id: owner, invoice_number: inv.invoiceNumber, client_name: inv.clientName, client_id: id(inv.clientId),
        status: inv.status, currency: inv.currency, subtotal: inv.subtotal.toFixed(2), total: inv.total.toFixed(2),
        range_start: inv.rangeStart, range_end: inv.rangeEnd, issued_at: inv.issuedAt, paid_at: inv.paidAt,
      });
      inv.items.forEach(it => rows.invoice_items.push({
        id: id(it.id), invoice_id: id(inv.id), user_id: owner, tag_value: it.tagValue, description: it.description,
        rate_type: it.rateType, hours: String(it.hours), rate: it.rate === undefined || it.rate === null ? null : String(it.rate), amount: it.amount.toFixed(2),
      }));
    }
  };
  add('owner-a', '', { tasks: acc.tasks, settings: acc.settings, stored: acc.stored });
  rows.clients.push({ id: 'c-alder', user_id: 'owner-a', name: 'Alder Films' });
  // Edge rows for owner A: an invoice with no lines and a duplicated number.
  rows.invoices.push({ id: 'e-007', user_id: 'owner-a', invoice_number: 'INV-2026-003', client_name: 'Alder Films', client_id: 'c-alder',
    status: 'invoiced', currency: 'USD', subtotal: '0.00', total: '0.00', range_start: null, range_end: null, issued_at: '2026-06-02T17:00:00Z', paid_at: null });
  // Owner B reuses the same client name and tag; nothing crosses owners.
  add('owner-b', 'b-', {
    tasks: [lib.task('t1', '2026-04-02', 'barn', 60)],
    settings: [lib.project('barn', { clientId: 'c-alder' })],
    stored: [lib.storedInvoice('inv1', 'INV-2026-001', '2026-04-30T17:00:00Z', [lib.hourlyLine('ln1', 1)])],
  });
  rows.clients.push({ id: 'b-c-alder', user_id: 'owner-b', name: 'Alder Films' });
  const tables = { ...rows };
  for (const t of LEDGER_TABLES) tables[t] = null; // a pre-ledger source
  return { label: 'synthetic-earlier-invoices', capturedAt: '2026-12-16T00:00:00.000Z', target: 'synthetic', tables, storage: {} };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const opt = name => { const i = args.indexOf(name); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, 2); return v; };
  try {
    const sample = opt('--write-sample');
    const compare = opt('--compare-cases');
    if (compare) {
      const { table, summary } = await compareCases();
      await writeFile(compare, `${table}\n\n${summary.map(s => `${s.name}: ${s.resolved} of ${s.projects} projects resolved automatically${s.questions.length ? `; questions: ${s.questions.join(' / ')}` : ''}`).join('\n')}\n`, { flag: 'wx' });
      console.log(`Wrote the synthetic comparison to ${compare}`);
    } else if (sample) {
      await writeFile(sample, JSON.stringify(await syntheticSnapshot(), null, 2) + '\n', { mode: 0o600, flag: 'wx' });
      console.log(`Wrote a synthetic snapshot (fictional data) to ${sample}`);
    } else {
      const summaryPath = opt('--summary');
      const [input, reportPath] = args;
      if (!input || !reportPath) throw new Error('Usage: node scripts/reconcile-legacy-invoices.mjs <snapshot.json> <new-private-report.json> [--summary <new-summary.json>]');
      const report = await reportEarlierWork(JSON.parse(await readFile(input, 'utf8')));
      await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
      const summary = shareableSummary(report);
      const out = summaryPath ?? reportPath.replace(/(\.json)?$/, '.summary.json');
      await writeFile(out, JSON.stringify(summary, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
      console.log(JSON.stringify({ legacyInvoices: summary.legacyInvoices, coverage: summary.completeness.coverage, issueCounts: summary.issueCounts }));
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
