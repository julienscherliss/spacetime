/*
 * What an existing account's invoice history says about its projects, so the
 * redesign opens already organized: who a project was invoiced to, and which
 * tags were billed before. Reads only; nothing here is saved.
 */
import { attribute, type ProjectSettings } from './work';

export interface HistoryInvoice {
  clientId: string | null;
  clientName: string;
  status: string;
  items: { tagValue: string }[];
}

export interface KnownClient { id: string; name: string }

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

/**
 * Who an earlier invoice went to: its client record, or (for a client that
 * was never saved as one) the name printed on it, with id ''. null when it
 * can't be told: no client, a deleted record with no name, or a name shared
 * by several records.
 */
function resolveClient(inv: HistoryInvoice, clients: KnownClient[]): KnownClient | null {
  const name = norm(inv.clientName);
  if (inv.clientId) {
    const record = clients.find(c => c.id === inv.clientId);
    if (record) return record;
  }
  if (!name) return null;
  const named = clients.filter(c => norm(c.name) === name);
  if (named.length > 1) return null;
  return named[0] ?? { id: '', name: inv.clientName.trim() };
}

const clientKey = (c: KnownClient) => c.id || `name:${norm(c.name)}`;

/**
 * A billable project saved without a client takes the client its earlier
 * invoices went to, when that is unambiguous: every earlier invoice with a line
 * for the project went to one client (a saved one, or one only named on the
 * invoices). Several clients, or an invoice whose client can't be told, leave
 * the project without one.
 */
export function inferredClients<T extends ProjectSettings>(settings: T[], invoices: HistoryInvoice[], clients: KnownClient[]) {
  const byTag = new Map(settings.map(s => [s.tagValue, s]));
  const seen = new Map<string, { client: KnownClient | null; ambiguous: boolean }>();
  for (const inv of invoices) {
    if (inv.status === 'draft' || inv.status === 'void') continue;
    const projects = new Set<string>();
    for (const it of inv.items) {
      if (!it.tagValue) continue;
      const a = attribute(it.tagValue, byTag);
      if (a.kind === 'project' && !a.project.clientId && !a.project.clientName.trim()) projects.add(a.project.id);
    }
    if (!projects.size) continue;
    const client = resolveClient(inv, clients);
    for (const id of projects) {
      const prev = seen.get(id);
      if (!prev) seen.set(id, { client, ambiguous: !client });
      else if (!client || !prev.client || clientKey(prev.client) !== clientKey(client)) prev.ambiguous = true;
    }
  }
  const out = new Map<string, KnownClient>();
  for (const [id, v] of seen) if (!v.ambiguous && v.client) out.set(id, v.client);
  return out;
}

/** Settings with clients filled in from history (display and grouping only). */
export function withHistoryClients<T extends ProjectSettings>(settings: T[], invoices: HistoryInvoice[], clients: KnownClient[]): T[] {
  const found = inferredClients(settings, invoices, clients);
  if (!found.size) return settings;
  return settings.map(s => {
    const c = found.get(s.id);
    return c ? { ...s, clientId: c.id || null, clientName: c.name } : s;
  });
}

/**
 * The last day each tag appeared on an earlier invoice. Work under a grouping
 * folder up to that day is history, not unfinished billing setup.
 */
export function invoicedThrough(invoices: { status: string; issuedAt: string; items: { tagValue: string }[] }[]) {
  const out = new Map<string, string>();
  for (const inv of invoices) {
    if (inv.status === 'draft' || inv.status === 'void') continue;
    const day = inv.issuedAt.slice(0, 10);
    for (const it of inv.items) {
      if (!it.tagValue) continue;
      if ((out.get(it.tagValue) ?? '') < day) out.set(it.tagValue, day);
    }
  }
  return out;
}

/** The latest invoice day for a tag or anything beneath it. */
export function lastInvoicedFor(tag: string, through: Map<string, string>) {
  let last: string | null = null;
  for (const [t, day] of through) if ((t === tag || t.startsWith(`${tag}/`)) && (!last || day > last)) last = day;
  return last;
}
