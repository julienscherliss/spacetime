import { tagHierarchy } from '@/lib/tagHierarchy';
import { useEffect, useMemo } from 'react';
import { useTaskStore } from '@/store/taskStore';
import { useCurrentTime } from '@/hooks/useCurrentTime';
import { openBillingFor } from '@/store/billingNavStore';
import { useLibraryStore, setWorkTagSource } from '@/store/libraryStore';
import { useBillingStore } from '@/store/billingStore';
import { useClientStore } from '@/store/clientStore';
import { useInvoiceStyleStore } from '@/store/invoiceStyleStore';
import { DECIDE_LATER, buildWorkTree, canMoveToPersonal, planNewTag, searchTags, settingsKey, workAnchor, workRowsOf, type NewTagPlace } from '@/lib/billing/workTree';
import { attribute, type ProjectSettings } from '@/lib/billing/work';

/*
 * The tag pickers' levels, with Work as a virtual folder: personal tags at
 * the top, Work › clients › projects › subtags inside. Typing searches every
 * tag at once (searchTags), so #coast finds Coast without walking the folders.
 */

export type TagLevel = NewTagPlace;

export interface TagLevelItem {
  key: string;
  kind: 'work' | 'client' | 'tag';
  label: string;
  /** Where this tag sits, shown when searching. */
  context?: string;
  value?: string;
  clientId?: string;
  drill: boolean;
}

const lastSegment = (label: string) => label.split('/').pop()?.trim() || label;

// The Library's Work filter reads the same folder, without importing billing.
setWorkTagSource(() => {
  const { settings } = useBillingStore.getState();
  return buildWorkTree(useLibraryStore.getState().categories, settings, useClientStore.getState().clients).tags;
});

/**
 * Work comes from billing settings and clients. Load them wherever the folder
 * is shown, not only once Billing has been opened.
 */
export function useWorkData() {
  const allCategories = useLibraryStore(s => s.categories);
  const settings = useBillingStore(s => s.settings);
  const billingLoaded = useBillingStore(s => s.loaded);
  const billingLoading = useBillingStore(s => s.loading);
  const billingError = useBillingStore(s => s.loadError);
  const loadBilling = useBillingStore(s => s.load);
  const clients = useClientStore(s => s.clients);
  const clientsLoaded = useClientStore(s => s.loaded);
  const clientsLoading = useClientStore(s => s.loading);
  const loadClients = useClientStore(s => s.load);
  useEffect(() => { if (!billingLoaded && !billingLoading && !billingError) void loadBilling(); }, [billingLoaded, billingLoading, billingError, loadBilling]);
  const clientsFailedAt = useClientStore(s => s.failedAt);
  useEffect(() => {
    // A failed load is retried at most every half minute, never in a loop.
    if (clientsLoaded || clientsLoading || (clientsFailedAt && Date.now() - clientsFailedAt < 30_000)) return;
    void loadClients();
  }, [clientsLoaded, clientsLoading, clientsFailedAt, loadClients]);

  const categories = useMemo(() => allCategories.filter(c => !c.archived), [allCategories]);
  const tree = useMemo(() => buildWorkTree(categories, settings, clients), [categories, settings, clients]);
  const byTag = useMemo(() => settingsKey(settings), [settings]);
  /** What Work shows: clients with at least one live project, then Work tags without a client. */
  const folders = useMemo(() => {
    const live = new Set(categories.map(c => c.value));
    return {
      clients: tree.clients.map(c => ({ ...c, projects: c.projects.filter(p => live.has(p)) })).filter(c => c.projects.length > 0),
      loose: tree.loose.filter(v => live.has(v)),
    };
  }, [tree, categories]);
  return { categories, allCategories, settings, clients, tree, byTag, folders, ready: billingLoaded && clientsLoaded };
}

export function useTagTree() {
  const { categories, allCategories, settings, clients, tree, byTag, folders, ready } = useWorkData();
  const addCategory = useLibraryStore(s => s.addCategory);
  const upsert = useBillingStore(s => s.upsertSettings);
  const createClient = useClientStore(s => s.createClient);
  const currency = useInvoiceStyleStore(s => s.style.defaultCurrency) || 'USD';

  const label = (value: string) => categories.find(c => c.value === value)?.label || value;
  const hierarchy = tagHierarchy(allCategories);
  const isDirectChild = (value: string, parent: string) => hierarchy.parent(value) === parent;
  const hasChildren = (value: string) => categories.some(c => isDirectChild(c.value, value));
  const tagItem = (value: string): TagLevelItem => ({ key: value, kind: 'tag', value, label: lastSegment(label(value)), drill: hasChildren(value) });
  // A client with nothing to assign stays out of the picker.
  const assignable = folders.clients;

  const items = (level: TagLevel, query: string): TagLevelItem[] => {
    if (query.trim()) {
      return searchTags(query, categories, tree).map(m => ({ key: m.value, kind: 'tag' as const, value: m.value, label: m.label, context: m.context || undefined, drill: false }));
    }
    if (level === null) {
      const personal = categories.filter(c => !hierarchy.parent(c.value) && !tree.tags.has(c.value)).map(c => tagItem(c.value));
      return [{ key: 'work', kind: 'work', label: 'Work', drill: true }, ...personal];
    }
    if (level.kind === 'work') {
      return [
        ...assignable.map(({ client }) => ({ key: `client:${client.id}`, kind: 'client' as const, clientId: client.id, label: client.name, drill: true })),
        ...folders.loose.map(tagItem),
      ];
    }
    if (level.kind === 'client') return (assignable.find(c => c.client.id === level.id)?.projects ?? []).map(tagItem);
    return categories.filter(c => isDirectChild(c.value, level.value)).map(c => tagItem(c.value));
  };

  const levelName = (level: TagLevel) => level === null ? '' : level.kind === 'work' ? 'Work'
    : level.kind === 'client' ? clients.find(c => c.id === level.id)?.name ?? 'Client' : lastSegment(label(level.value));

  /**
   * Make a tag at this level. An existing tag in the right place is reused as
   * it is; a name that belongs to another tag is refused; settings are saved
   * before the tag appears, so a failed save leaves nothing behind.
   */
  const create = async (level: TagLevel, name: string): Promise<{ value: string } | { error: string }> => {
    if (level && level.kind !== 'tag' && !ready) return { error: 'Work is still loading. Try again in a moment.' };
    const plan = planNewTag(level, name, allCategories, settings, clients, currency);
    if (plan.kind === 'conflict') return { error: plan.message };
    if (plan.kind === 'use') return { value: plan.value };
    if (plan.settings) {
      const saved = await upsert(plan.value, plan.settings);
      if ('error' in saved) return { error: `${plan.label} was not created: ${saved.error}` };
    }
    addCategory(plan.label, plan.value);
    return { value: plan.value };
  };

  const createClientFolder = async (name: string) => (await createClient({ name: name.trim() }))?.id ?? null;

  /** Where a tag sits, for a second line: "Alder Films · Coast". */
  const contextOf = (value: string) => {
    const owner = tree.clients.find(c => c.projects.some(p => hierarchy.contains(p, value)))?.client.name;
    const parents = label(value).split('/').map(x => x.trim()).filter(Boolean).slice(0, -1);
    return [owner ?? '', ...parents].filter(Boolean).join(' · ');
  };

  return { items, levelName, create, createClientFolder, label, contextOf, tree, byTag, categories, allCategories, settings, ready };
}

export function newLabelFor(level: TagLevel) {
  if (level === null) return 'New tag';
  if (level.kind === 'client') return 'New project';
  if (level.kind === 'tag') return 'New subtag';
  return 'New tag';
}

/** Move a top-level tag into Work: it gets non-billable settings, nothing else changes. */
export function useMoveToWork() {
  const upsert = useBillingStore(s => s.upsertSettings);
  return (tag: string) => upsert(tag, { billable: false, parentOnly: false });
}

/**
 * Take a tag out of Work again: its own settings and its subtags' are removed.
 * Only for tags with nothing billed (canMoveToPersonal); a client it once had
 * does not hold it back.
 */
export function useMoveToPersonal() {
  const remove = useBillingStore(s => s.removeSettings);
  return async (tag: string): Promise<{ ok: true } | { ok: false; error: string }> => {
    const { settings } = useBillingStore.getState();
    const { categories } = useLibraryStore.getState();
    if (!canMoveToPersonal(tag, settings, categories)) return { ok: false, error: 'Billing is still on for this tag. End billing first.' };
    for (const value of workRowsOf(tag, settings, categories).sort((a, b) => b.length - a.length)) {
      const r = await remove(value);
      if ('error' in r) return r;
    }
    return { ok: true };
  };
}

/**
 * The tags used most around now: this week's and next week's tasks count
 * most, older ones a little, open Library items too. Topped up with
 * top-level tags so the list is never empty.
 */
export function useRecentTags(limit = 5) {
  const tasks = useTaskStore(s => s.tasks);
  const items = useLibraryStore(s => s.items);
  const categories = useLibraryStore(s => s.categories);
  const { dateStr: today } = useCurrentTime();
  return useMemo(() => {
    const live = new Set(categories.filter(c => !c.archived).map(c => c.value));
    const now = Date.parse(today);
    const score = new Map<string, number>();
    const add = (tag: string | undefined, w: number) => { if (tag && live.has(tag)) score.set(tag, (score.get(tag) ?? 0) + w); };
    for (const t of tasks) {
      if (t.archiveReason === 'deleted') continue;
      const days = t.date ? Math.abs(Date.parse(t.date) - now) / 86_400_000 : 60;
      add(t.category, days <= 7 ? 4 : days <= 21 ? 2 : 1);
    }
    for (const i of items) if (!i.deletedAt && !i.completed) add(i.category, 1);
    const ranked = [...score.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v);
    for (const c of categories) if (!c.archived && !tagHierarchy(categories).parent(c.value) && !ranked.includes(c.value)) ranked.push(c.value);
    return ranked.slice(0, limit);
  }, [tasks, items, categories, today, limit]);
}

export type ProjectBilling =
  | { kind: 'later' } | { kind: 'fixed'; amount: number } | { kind: 'hourly'; rate: number } | { kind: 'none' };

/**
 * New project from a tag picker: name, client (existing or new) and a billing
 * choice. Decide later is a real state: time is tracked now, Billing asks for
 * a price once work exists. Settings are saved before the tag appears.
 */
export function useCreateProject() {
  const upsert = useBillingStore(s => s.upsertSettings);
  const addCategory = useLibraryStore(s => s.addCategory);
  const createClient = useClientStore(s => s.createClient);
  const currency = useInvoiceStyleStore(s => s.style.defaultCurrency) || 'USD';
  return async (input: { name: string; client: { id: string } | { newName: string }; billing: ProjectBilling }): Promise<{ value: string } | { error: string }> => {
    if (!input.name.trim()) return { error: 'Name the project.' };
    let clientId: string;
    if ('id' in input.client) clientId = input.client.id;
    else {
      const name = input.client.newName.trim();
      if (!name) return { error: 'Choose or name a client.' };
      const existing = useClientStore.getState().clients.find(c => !c.archived && c.name.trim().toLowerCase() === name.toLowerCase());
      if (!existing) {
        // Check the project name before making the client, so a refused
        // project never leaves an empty client behind.
        const trial = planNewTag({ kind: 'client', id: '__new__' }, input.name, useLibraryStore.getState().categories,
          useBillingStore.getState().settings, [...useClientStore.getState().clients, { id: '__new__', name }], currency);
        if (trial.kind === 'conflict') return { error: trial.message };
      }
      const made = existing ?? await createClient({ name });
      if (!made) return { error: 'The client was not saved. Try again.' };
      clientId = made.id;
    }
    const { categories } = useLibraryStore.getState();
    const { settings } = useBillingStore.getState();
    const { clients } = useClientStore.getState();
    const plan = planNewTag({ kind: 'client', id: clientId }, input.name, categories, settings, clients, currency);
    if (plan.kind === 'conflict') return { error: plan.message };
    if (plan.kind === 'use') return { value: plan.value };
    const b = input.billing;
    const pricing: Partial<ProjectSettings> =
      b.kind === 'fixed' ? { billable: true, parentOnly: false, rateType: 'flat', hourlyRate: 0, flatItems: [{ description: 'Project fee', amount: b.amount, quantity: 1, unit: 'fee', readyAt: null }] }
      : b.kind === 'hourly' ? { billable: true, parentOnly: false, rateType: 'hourly', hourlyRate: b.rate, flatItems: [] }
      : b.kind === 'none' ? { billable: false, parentOnly: false }
      : DECIDE_LATER;
    const saved = await upsert(plan.value, { ...plan.settings, ...pricing });
    if ('error' in saved) return { error: `${plan.label} was not created: ${saved.error}` };
    addCategory(plan.label, plan.value);
    return { value: plan.value };
  };
}

/** Open Billing at the project a tag belongs to (its client's page), if it has one. */
export function openBillingForTag(tag: string) {
  const { settings } = useBillingStore.getState();
  const byTag = settingsKey(settings);
  const a = attribute(tag, byTag);
  const owner = a.kind === 'project' ? a.project : workAnchor(tag, byTag) ?? null;
  const clients = useClientStore.getState().clients;
  const client = owner ? (owner.clientId ? clients.find(c => c.id === owner.clientId) : clients.find(c => c.name.trim().toLowerCase() === owner.clientName.trim().toLowerCase())) : undefined;
  // Billing takes over the screen: open sheets (the task editor) close through
  // their own save routine first.
  window.dispatchEvent(new CustomEvent('spacetime:close-sheets'));
  openBillingFor({ clientId: client?.id ?? null, tag: owner?.tagValue ?? tag });
}
