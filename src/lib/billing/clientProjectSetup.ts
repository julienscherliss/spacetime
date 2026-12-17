import type { TagDef } from './workTree';
import type { TagBillingSettings, Invoice } from '@/store/billingStore';
import type { Client } from '@/store/clientStore';
import { withHistoryClients } from './history';
import { segmentNames } from './labels';

export type ClientProjectOption = { value: string; label: string; kind: 'project' | 'tag' };
const ancestor = (parent: string, child: string) => child.startsWith(`${parent}/`);
const related = (a: string, b: string) => a === b || ancestor(a, b) || ancestor(b, a);

/** Explicit choices only. Don't turn a grouping tag or a priced subtag into
 * an independent project, or move work already identified with a client. */
export function clientProjectOptions(tags: TagDef[], settings: TagBillingSettings[], invoices: Invoice[], clients: Client[]): ClientProjectOption[] {
  const effective = withHistoryClients(settings, invoices, clients);
  const byTag = new Map(effective.map(s => [s.tagValue, s]));
  const archived = new Set(tags.filter(t => t.archived).map(t => t.value));
  const values = new Set([...tags.map(t => t.value), ...settings.map(s => s.tagValue)]);
  const issued = invoices.filter(i => i.status !== 'draft' && i.status !== 'void').flatMap(i => i.items.map(it => it.tagValue));
  const out: ClientProjectOption[] = [];
  for (const value of values) {
    if (archived.has(value)) continue;
    const own = byTag.get(value);
    if (own?.clientId || own?.clientName.trim() || own?.parentOnly) continue;
    // Independently priced descendants and billable ancestors are kept intact.
    if (effective.some(s => s.tagValue !== value && related(s.tagValue, value) && (s.billable || s.clientId || s.clientName.trim()))) continue;
    const label = segmentNames(value, tags).join(' / ');
    if (own?.billable) out.push({ value, label, kind: 'project' });
    else if (tags.some(t => t.value === value) && !issued.some(t => t && related(t, value)) &&
      (!own || (!own.flatRate && !own.hourlyRate && own.flatItems.length === 0))) out.push({ value, label, kind: 'tag' });
  }
  return out.sort((a, b) => a.kind === b.kind ? a.label.localeCompare(b.label) : a.kind === 'project' ? -1 : 1);
}

export type ClientProjectInput = {
  tagValue: string; clientId: string; mode: 'new' | 'tag' | 'project';
  pricing?: { kind: 'later' } | { kind: 'fixed' | 'hourly'; amount: number; currency: string };
};

/** Validate at the write boundary, not just in the picker. */
export function validateClientProjectSetup(input: ClientProjectInput, tags: TagDef[], settings: TagBillingSettings[], invoices: Invoice[], clients: Client[]): string | null {
  if (!clients.some(c => c.id === input.clientId && !c.archived)) return 'This client is no longer available.';
  if (!input.tagValue.trim()) return 'Name the project.';
  if (input.mode === 'new') {
    if (tags.some(t => related(t.value, input.tagValue)) || settings.some(s => related(s.tagValue, input.tagValue)) ||
      invoices.some(i => i.items.some(it => it.tagValue && related(it.tagValue, input.tagValue)))) return 'That tag already exists. Select it from the list instead.';
  } else if (!clientProjectOptions(tags, settings, invoices, clients).some(o => o.value === input.tagValue && o.kind === input.mode)) {
    return 'This tag already has billing history, belongs to a client or is part of another project. It cannot be reassigned here.';
  }
  if (input.mode !== 'project' && (!input.pricing || (input.pricing.kind !== 'later' && (!Number.isFinite(input.pricing.amount) || input.pricing.amount <= 0)))) return 'Choose pricing or decide later.';
  return null;
}
