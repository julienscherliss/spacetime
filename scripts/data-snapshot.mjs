#!/usr/bin/env node
/*
 * Read-only data snapshot for upgrade rehearsals (rollout guide, Phase 2).
 *
 *   SNAPSHOT_URL=http://127.0.0.1:54321 SNAPSHOT_SERVICE_KEY=… \
 *     node scripts/data-snapshot.mjs --out .migration-private/snapshots/before.json [--label before]
 *
 * Captures every public table in full (paged, ordered by id), and the object
 * list of the private storage buckets, into one private JSON file (mode 600).
 * Nothing is written to the database. Secrets in rows (OAuth tokens, unsubscribe
 * tokens) are replaced by a hash, so the file can show change without holding them.
 *
 * Safety: refuses anything but a local disposable instance (localhost,
 * 127.0.0.1, ::1) unless `--allow-project <ref>` names the exact hosted
 * project. That is for a separately approved, read-only production baseline,
 * and never the default. Credentials come from the environment and are never printed.
 *
 * Account mode (`--account`) is for comparing one person's billing: it reads
 * with that person's own sign-in (public anon key + their access token), so
 * row-level security returns only their rows. It reads only the billing
 * tables, lists no storage, refuses a service key, and checks that every row
 * belongs to the signed-in owner before writing anything.
 *
 *   SNAPSHOT_URL=https://<ref>.supabase.co SNAPSHOT_ANON_KEY=… SNAPSHOT_ACCESS_TOKEN=… \
 *     node scripts/data-snapshot.mjs --account --allow-project <ref> --out .migration-private/account/<new>.json
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';
import { createClient } from '@supabase/supabase-js';

export const TABLES = [
  'tasks', 'library_items', 'library_categories', 'tag_notes', 'user_color_schemes', 'profiles', 'user_roles',
  'clients', 'tag_billing_settings', 'invoices', 'invoice_items', 'invoice_style_settings',
  'invoice_drafts', 'invoice_work_allocations', 'invoice_charge_allocations', 'invoice_payments', 'billing_operations', 'billing_legacy_reviews',
  'subscriptions', 'promo_redemptions', 'feedback', 'audit_log', 'deleted_records_recovery',
  'google_connections', 'google_calendars', 'live_activity_devices', 'live_activity_device_plans',
];
/** Tables that may not exist yet (the client-invoicing ledger is pending). */
const OPTIONAL = new Set(['invoice_drafts', 'invoice_work_allocations', 'invoice_charge_allocations', 'invoice_payments', 'billing_operations', 'billing_legacy_reviews']);
/** Columns kept only as a hash. */
export const SECRET_COLUMNS = { google_connections: ['access_token', 'refresh_token'], live_activity_devices: ['push_to_start_token', 'current_activity_token'] };
const BUCKETS = ['task-attachments', 'feedback-screenshots'];
const PAGE = 1000;
/** What a billing comparison needs, and nothing else. */
export const ACCOUNT_TABLES = [
  'tasks', 'library_categories', 'clients', 'tag_billing_settings', 'invoices', 'invoice_items',
  'invoice_drafts', 'invoice_work_allocations', 'invoice_charge_allocations', 'invoice_payments', 'billing_legacy_reviews',
];

/** The signed-in owner of an access token (its subject). The token is not verified here; the server checks it on every read. */
export function tokenOwner(token) {
  const part = String(token).split('.')[1];
  if (!part) throw new Error('SNAPSHOT_ACCESS_TOKEN is not an access token.');
  const sub = JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')).sub;
  if (!/^[0-9a-f-]{36}$/i.test(sub ?? '')) throw new Error('SNAPSHOT_ACCESS_TOKEN has no account id.');
  return sub;
}

/** Every row must belong to the owner; one foreign row stops the snapshot before anything is written. */
export function assertOwnRows(table, rows, owner) {
  const foreign = rows.filter(r => r.user_id !== owner).length;
  if (foreign) throw new Error(`${table} returned ${foreign} row(s) from another account. Nothing was written.`);
}
const PRIMARY_KEYS = {
  billing_operations: ['user_id', 'op_key'],
};

export const hash = v => createHash('sha256').update(typeof v === 'string' ? v : JSON.stringify(v)).digest('hex').slice(0, 16);

export function assertTarget(url, allowProject) {
  const host = new URL(url).hostname;
  if (['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) return 'local';
  if (allowProject && host === `${allowProject}.supabase.co`) return `project ${allowProject}`;
  throw new Error(`Refusing ${host}: snapshots run against a local disposable instance unless --allow-project names this exact project.`);
}

async function readTable(db, table) {
  return readTableBy(db, table, PRIMARY_KEYS[table] ?? ['id'], true);
}

async function readTableBy(db, table, keys, allowFallback = false) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    let query = db.from(table).select('*');
    for (const key of keys) query = query.order(key, { ascending: true });
    const { data, error } = await query.range(from, from + PAGE - 1);
    if (error) {
      if (from === 0 && OPTIONAL.has(table) && ['PGRST205', '42P01'].includes(error.code)) return null;
      if (from === 0 && allowFallback && keys.length === 1 && keys[0] === 'id' &&
          error.code === '42703' && /column .*\.id does not exist/i.test(error.message)) {
        return readTableBy(db, table, ['user_id']);
      }
      throw new Error(`${table}: ${error.message}`);
    }
    rows.push(...data);
    if (data.length < PAGE) break;
  }
  return rows;
}

async function listObjects(db, bucket, prefix = '') {
  const out = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await db.storage.from(bucket).list(prefix, { limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } });
    if (error) throw new Error(`${bucket}: ${error.message}`);
    for (const o of data) {
      const path = prefix ? `${prefix}/${o.name}` : o.name;
    if (o.id === null) out.push(...await listObjects(db, bucket, path));
      else out.push({ path, size: o.metadata?.size ?? null, etag: o.metadata?.eTag ?? null, updated_at: o.updated_at });
    }
    if (data.length < PAGE) break;
  }
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const out = opt('--out');
  const url = process.env.SNAPSHOT_URL;
  const account = args.includes('--account');
  const key = process.env.SNAPSHOT_SERVICE_KEY;
  if (account && key) {
    console.error('Account mode reads with your own sign-in only. Unset SNAPSHOT_SERVICE_KEY and try again.');
    process.exit(2);
  }
  const anon = process.env.SNAPSHOT_ANON_KEY;
  const token = process.env.SNAPSHOT_ACCESS_TOKEN;
  if (!out || !url || (account ? !anon || !token : !key)) {
    console.error(account
      ? 'Usage: SNAPSHOT_URL=… SNAPSHOT_ANON_KEY=… SNAPSHOT_ACCESS_TOKEN=… node scripts/data-snapshot.mjs --account --out <new private path> --allow-project <ref>'
      : 'Usage: SNAPSHOT_URL=… SNAPSHOT_SERVICE_KEY=… node scripts/data-snapshot.mjs --out <private path> [--label name] [--allow-project <ref>]');
    process.exit(2);
  }
  const target = assertTarget(url, opt('--allow-project'));
  const owner = account ? tokenOwner(token) : null;
  const db = account
    ? createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${token}` } } })
    : createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const snapshot = {
    label: opt('--label') ?? 'snapshot', capturedAt: new Date().toISOString(), target, tables: {}, storage: {},
    scope: account ? { mode: 'account', owner: hash(owner) } : { mode: 'full' },
  };
  for (const table of account ? ACCOUNT_TABLES : TABLES) {
    const rows = await readTable(db, table);
    if (rows === null) { snapshot.tables[table] = null; continue; }
    if (owner) assertOwnRows(table, rows, owner);
    const secrets = SECRET_COLUMNS[table] ?? [];
    snapshot.tables[table] = rows.map(r => {
      const copy = { ...r };
      for (const c of secrets) if (copy[c] != null) copy[c] = `sha256:${hash(copy[c])}`;
      return copy;
    });
  }
  if (!account) for (const bucket of BUCKETS) snapshot.storage[bucket] = await listObjects(db, bucket);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(snapshot), { mode: 0o600, flag: 'wx' });
  chmodSync(out, 0o600);
  const counts = Object.entries(snapshot.tables).map(([t, r]) => `${t}=${r === null ? 'absent' : r.length}`).join(' ');
  console.log(`Snapshot "${snapshot.label}" of ${target} at ${snapshot.capturedAt}: ${counts}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e.message); process.exit(1); });
