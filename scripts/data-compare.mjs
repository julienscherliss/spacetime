#!/usr/bin/env node
/*
 * Compare two data snapshots (from scripts/data-snapshot.mjs), read-only.
 *
 *   node scripts/data-compare.mjs before.json after.json [--expect expected.json] [--detail private-detail.json]
 *
 * For each table and owner: row counts, IDs added and removed, rows whose
 * content changed (and which fields, by name only), owner changes, and, for
 * invoices, totals in minor units by client and currency. A matching count can
 * hide a replaced or overwritten row, so every row is compared by a canonical
 * hash. Volatile columns are listed in VOLATILE and excluded explicitly.
 *
 * `--expect` lists intended changes ({ "tasks": { "added": 1, "changed": ["<id>"] } }).
 * Anything else is unexplained, and the exit code is 1. The printed summary
 * holds no field values; `--detail` writes a private file (mode 600) with them.
 */
import { readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { createHash } from 'node:crypto';

/** Timestamps that legitimately move without a user edit. */
export const VOLATILE = {
  '*': ['updated_at'],
  live_activity_devices: ['last_seen_at'],
  live_activity_device_plans: ['last_dispatched_at', 'last_dispatch_event', 'last_dispatched_signature', 'last_dispatch_error'],
  storage: ['updated_at'],
};
const OWNER = ['user_id', 'owner_id'];
const MONEY = { invoices: ['subtotal', 'total'], invoice_items: ['amount', 'rate'], tag_billing_settings: ['hourly_rate', 'flat_rate'], invoice_payments: ['amount'] };

/** Stable JSON: keys sorted, so key order never reads as a change. */
export function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}
const digest = v => createHash('sha256').update(canonical(v)).digest('hex');
const minor = v => (v === null || v === undefined || v === '' ? null : Math.round(Number(v) * 100));

function keyOf(row) { return row.id ?? row.user_id ?? canonical(row); }
function ownerOf(row) { for (const k of OWNER) if (row[k]) return row[k]; return '(none)'; }
function comparable(table, row) {
  const skip = new Set([...(VOLATILE['*'] ?? []), ...(VOLATILE[table] ?? [])]);
  const out = {};
  for (const [k, v] of Object.entries(row)) if (!skip.has(k)) out[k] = MONEY[table]?.includes(k) ? minor(v) : v;
  return out;
}

export function compareTable(table, before, after) {
  const b = new Map((before ?? []).map(r => [keyOf(r), r]));
  const a = new Map((after ?? []).map(r => [keyOf(r), r]));
  const result = { table, before: before?.length ?? null, after: after?.length ?? null, added: [], removed: [], changed: [], ownerChanged: [], fields: {}, fieldsById: {} };
  for (const [id, row] of b) {
    if (!a.has(id)) { result.removed.push(id); continue; }
    const next = a.get(id);
    if (ownerOf(row) !== ownerOf(next)) result.ownerChanged.push(id);
    const x = comparable(table, row), y = comparable(table, next);
    if (digest(x) !== digest(y)) {
      result.changed.push(id);
      result.fieldsById[id] = [];
      for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
        if (canonical(x[k]) === canonical(y[k])) continue;
        result.fields[k] = (result.fields[k] ?? 0) + 1;
        result.fieldsById[id].push(k);
      }
    }
  }
  for (const id of a.keys()) if (!b.has(id)) result.added.push(id);
  return result;
}

/** Invoice totals in minor units, by owner, client and currency. */
export function invoiceTotals(rows) {
  const t = {};
  for (const r of rows ?? []) {
    const k = `${ownerOf(r)}|${r.client_id ?? r.client_name ?? ''}|${r.currency}|${r.status}`;
    t[k] = (t[k] ?? 0) + (minor(r.total) ?? 0);
  }
  return t;
}

export function compareSnapshots(before, after, expect = {}) {
  const tables = [...new Set([...Object.keys(before.tables), ...Object.keys(after.tables)])];
  const results = tables.map(t => compareTable(t, before.tables[t], after.tables[t]));
  const storage = Object.keys({ ...before.storage, ...after.storage }).map(bucket => {
    const asRows = list => (Array.isArray(list) ? list.map(o => ({ id: o.path, ...o })) : []);
    return compareTable(`storage:${bucket}`, asRows(before.storage?.[bucket]), asRows(after.storage?.[bucket]));
  });
  const money = { before: invoiceTotals(before.tables.invoices), after: invoiceTotals(after.tables.invoices) };
  const moneyChanged = [...new Set([...Object.keys(money.before), ...Object.keys(money.after)])]
    .filter(k => (money.before[k] ?? 0) !== (money.after[k] ?? 0));

  const unexplained = [];
  for (const r of [...results, ...storage]) {
    const e = expect[r.table] ?? {};
    const allow = new Set(e.changed ?? []);
    if (r.added.length !== (e.added ?? 0)) unexplained.push(`${r.table}: ${r.added.length} added, expected ${e.added ?? 0}`);
    if (r.removed.length !== (e.removed ?? 0)) unexplained.push(`${r.table}: ${r.removed.length} removed, expected ${e.removed ?? 0}`);
    const surprise = r.changed.filter(id => !allow.has(id));
    const fields = [...new Set(surprise.flatMap(id => r.fieldsById[id] ?? []))].sort();
    if (surprise.length) unexplained.push(`${r.table}: ${surprise.length} changed unexpectedly (fields: ${fields.join(', ')})`);
    if (r.ownerChanged.length) unexplained.push(`${r.table}: ${r.ownerChanged.length} changed owner`);
  }
  if (moneyChanged.length && !expect.invoiceTotals) unexplained.push(`invoices: totals changed for ${moneyChanged.length} owner/client/currency/status group(s)`);
  return { results, storage, moneyChanged, unexplained };
}

function main() {
  const args = process.argv.slice(2);
  const [beforePath, afterPath] = args.filter(a => !a.startsWith('--'));
  const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  if (!beforePath || !afterPath) { console.error('Usage: node scripts/data-compare.mjs before.json after.json [--expect expected.json] [--detail private.json]'); process.exit(2); }
  const before = JSON.parse(readFileSync(beforePath, 'utf8'));
  const after = JSON.parse(readFileSync(afterPath, 'utf8'));
  const expect = opt('--expect') ? JSON.parse(readFileSync(opt('--expect'), 'utf8')) : {};
  const report = compareSnapshots(before, after, expect);
  console.log(`Comparing "${before.label}" (${before.capturedAt}) with "${after.label}" (${after.capturedAt})`);
  for (const r of [...report.results, ...report.storage]) {
    if (r.before === null && r.after === null) continue;
    const delta = r.added.length || r.removed.length || r.changed.length || r.ownerChanged.length;
    console.log(`${delta ? '≠' : '='} ${r.table}: ${r.before ?? 'absent'} → ${r.after ?? 'absent'} rows; +${r.added.length} −${r.removed.length} ~${r.changed.length}${r.ownerChanged.length ? ` owner×${r.ownerChanged.length}` : ''}`);
  }
  console.log(report.unexplained.length ? `UNEXPLAINED (${report.unexplained.length}):\n  ${report.unexplained.join('\n  ')}` : 'No unexplained differences.');
  if (opt('--detail')) { writeFileSync(opt('--detail'), JSON.stringify(report, null, 2)); chmodSync(opt('--detail'), 0o600); }
  process.exit(report.unexplained.length ? 1 : 0);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
