/*
 * Work, as a virtual folder over the existing tags.
 *
 * Nothing about a tag's identity changes. A tag is part of Work when it, or
 * one of its parents, has billing settings of any kind: billable (a project),
 * non-billable (work that is never invoiced, like Administration) or a
 * grouping tag. Making a tag billable anywhere puts it in Work; moving a tag
 * into Work gives it non-billable settings. Inside Work, projects sit under
 * their client; work without a client sits directly in Work.
 *
 *   Work
 *     Alder Films › Coast › Preproduction
 *     Field Studio › Mix
 *     Administration
 */
import { attribute, type ProjectSettings } from './work';
import { slashTagSpans } from '@/lib/tagShortcut';

import { tagHierarchy, type TagNode } from '@/lib/tagHierarchy';

export type TagDef = TagNode;
export interface ClientDef { id: string; name: string; archived?: boolean }

export interface WorkTree {
  /** Every tag value inside Work, including subtags. */
  tags: Set<string>;
  /** Clients in Work, each with its top-level projects (tag values). */
  clients: { client: ClientDef; projects: string[] }[];
  /** Top-level Work tags with no client. */
  loose: string[];
}

export function settingsKey(settings: ProjectSettings[]) {
  return new Map(settings.map(s => [s.tagValue, s]));
}

/** The tag's own settings or the nearest parent's: the row that puts it in Work. */
export function workAnchor(tag: string, byTag: Map<string, ProjectSettings>) {
  if (!tag) return undefined;
  const parts = tag.split('/');
  for (let i = parts.length; i >= 1; i--) {
    const s = byTag.get(parts.slice(0, i).join('/'));
    if (s) return s;
  }
  return undefined;
}

export function isWorkTag(tag: string | undefined, byTag: Map<string, ProjectSettings>) {
  return !!tag && !!workAnchor(tag, byTag);
}

export function buildWorkTree(tags: TagDef[], settings: ProjectSettings[], clients: ClientDef[]): WorkTree {
  const hierarchy = tagHierarchy(tags);
  const byTag = settingsKey(settings);
  const live = tags.filter(t => !t.archived);
  // A tag already called "Work" belongs in the Work folder, with its subtags.
  const named = live.find(t => !hierarchy.parent(t.value) && t.label.trim().toLowerCase() === 'work')?.value;
  const inWork = new Set(live.filter(t => isWorkTag(t.value, byTag) || hierarchy.path(t.value).some(v => v === named || byTag.has(v))).map(t => t.value));
  // Settings can exist for a tag the Library does not list yet; keep it findable.
  const archived = new Set(tags.filter(t => t.archived).map(t => t.value));
  for (const s of settings) if (!archived.has(s.tagValue)) inWork.add(s.tagValue);

  // A Work tag is "top" when no parent is in Work.
  const top = [...inWork].filter(v => !inWork.has(hierarchy.parent(v)));
  const clientOf = (tag: string) => {
    const s = workAnchor(tag, byTag);
    if (!s) return null;
    if (s.clientId) return clients.find(c => c.id === s.clientId) ?? null;
    const name = s.clientName.trim().toLowerCase();
    return name ? clients.find(c => c.name.trim().toLowerCase() === name) ?? null : null;
  };
  const byClient = new Map<string, string[]>();
  const loose: string[] = [];
  for (const v of top) {
    const c = clientOf(v);
    if (c) byClient.set(c.id, [...(byClient.get(c.id) ?? []), v]);
    else loose.push(v);
  }
  return {
    tags: inWork,
    clients: clients.filter(c => !c.archived).map(client => ({ client, projects: (byClient.get(client.id) ?? []).sort() }))
      .sort((a, b) => a.client.name.localeCompare(b.client.name)),
    loose: loose.sort(),
  };
}

export type TimeKind = 'billable' | 'work' | 'personal' | 'untagged';

/** How a task's time counts: billable work, other work, personal, or untagged. */
export function timeKind(tag: string | undefined, byTag: Map<string, ProjectSettings>, workTags?: Set<string>): TimeKind {
  if (!tag) return 'untagged';
  if (attribute(tag, byTag).kind === 'project') return 'billable';
  return isWorkTag(tag, byTag) || workTags?.has(tag) ? 'work' : 'personal';
}

/* ── Making tags from the pickers ─────────────────────────────────────────
 * Every picker asks this first, so a name never quietly changes a tag that
 * already exists: an existing tag in the right place is reused as it is, and a
 * tag anywhere else (a personal tag, another client's project, a non-billable
 * Work tag) is refused with a reason. Only brand-new tags get settings.
 */

/** A project whose price is not set yet: billable, nothing charged until priced. */
export const DECIDE_LATER: Partial<ProjectSettings> = { billable: true, parentOnly: false, rateType: 'flat', hourlyRate: 0, flatItems: [] };

/**
 * A tag typed at the end of a title, when the title is saved without picking
 * from the suggestions: "Edit #coast". An exact match is used; anything else
 * stays in the title as typed, so nothing is silently dropped.
 */
export function splitTrailingTag(text: string, tags: TagDef[]): { title: string; category?: string } {
  // // permits multi-word names and ends at a double space or explicit shortcut.
  const shortcuts = slashTagSpans(text);
  const slash = shortcuts[shortcuts.length - 1];
  if (slash) {
    const q = slash.query.trim().toLowerCase();
    const hit = q && tags.filter(t => !t.archived).find(t =>
      t.label.trim().toLowerCase() === q || lastPart(t.label).toLowerCase() === q || t.value.toLowerCase() === q);
    if (hit) return { title: (text.slice(0, slash.start) + ' ' + text.slice(slash.end)).trim().replace(/\s+/g, ' '), category: hit.value };
  }
  const m = text.match(/(^|\s)(#)([^#@]*)$/);
  if (!m) return { title: text.trim() };
  const q = m[3].trim().toLowerCase();
  const live = tags.filter(t => !t.archived);
  const hit = q ? live.find(t => t.label.trim().toLowerCase() === q) ?? live.find(t => lastPart(t.label).toLowerCase() === q) ?? live.find(t => t.value === q) : undefined;
  if (!hit) return { title: text.trim() };
  return { title: text.slice(0, (m.index ?? 0) + m[1].length).trim(), category: hit.value };
}

export type NewTagPlace = null | { kind: 'work' } | { kind: 'client'; id: string } | { kind: 'tag'; value: string };
export type NewTagPlan =
  | { kind: 'use'; value: string }
  | { kind: 'create'; value: string; label: string; settings?: Partial<ProjectSettings> }
  | { kind: 'conflict'; message: string };

export const tagSlug = (text: string) => text.trim().toLowerCase().replace(/\s+/g, '-');
const lastPart = (label: string) => label.split('/').pop()!.trim();

/** A tag value nobody uses yet: archived tags and leftover settings rows included. */
export function uniqueTagValue(base: string, tags: TagDef[], settings: ProjectSettings[] = []) {
  const taken = new Set([...tags.map(t => t.value), ...settings.map(s => s.tagValue)]);
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

export function planNewTag(place: NewTagPlace, name: string, tags: TagDef[], settings: ProjectSettings[], clients: ClientDef[], currency: string): NewTagPlan {
  const text = name.trim().replace(/\s*\/\s*/g, ' ');
  if (!text) return { kind: 'conflict', message: 'Name the tag first.' };
  const live = tags.filter(t => !t.archived);
  const lower = text.toLowerCase();
  const hierarchy = tagHierarchy(tags);

  if (place?.kind === 'tag') {
    if (hierarchy.depth(place.value) >= 4) return { kind: 'conflict', message: 'Tags can have up to four levels.' };
    const parentLabel = live.find(t => t.value === place.value)?.label ?? place.value;
    const sibling = live.find(t => hierarchy.parent(t.value) === place.value
      && lastPart(t.label).toLowerCase() === lower);
    if (sibling) return { kind: 'use', value: sibling.value };
    return { kind: 'create', value: uniqueTagValue(`${place.value}/${tagSlug(text)}`, tags, settings), label: `${parentLabel} / ${text}` };
  }

  const tree = buildWorkTree(tags, settings, clients);
  const same = live.find(t => !hierarchy.parent(t.value) && t.label.trim().toLowerCase() === lower);
  const value = uniqueTagValue(tagSlug(text), tags, settings);
  const ownerOf = (tag: string) => tree.clients.find(c => c.projects.includes(tag))?.client;
  const personal = (label: string) => `${label} is a personal tag. Move it to Work from Space, or choose another name.`;

  if (place === null) return same ? { kind: 'use', value: same.value } : { kind: 'create', value, label: text };

  if (place.kind === 'work') {
    if (same) return tree.tags.has(same.value) ? { kind: 'use', value: same.value } : { kind: 'conflict', message: personal(same.label) };
    return { kind: 'create', value, label: text, settings: { billable: false, parentOnly: false } };
  }

  const client = clients.find(c => c.id === place.id && !c.archived);
  if (!client) return { kind: 'conflict', message: 'This client is no longer available.' };
  if (same) {
    const owner = ownerOf(same.value);
    if (owner?.id === client.id) return { kind: 'use', value: same.value };
    if (owner) return { kind: 'conflict', message: `${same.label} is already a project for ${owner.name}. Choose another name.` };
    if (tree.tags.has(same.value)) return { kind: 'conflict', message: `${same.label} is already a Work tag. Set it up for ${client.name} in Billing, or choose another name.` };
    return { kind: 'conflict', message: personal(same.label) };
  }
  // A new project starts as "Decide later": time is tracked, nothing is priced,
  // and Billing asks for a price once work exists.
  return { kind: 'create', value, label: text, settings: { ...DECIDE_LATER, clientId: client.id, clientName: client.name, currency } };
}

/**
 * Whether a top-level tag can leave Work: nothing in it is billed, and it is
 * in Work through its own settings (not a tag called "Work").
 */
export function canMoveToPersonal(tag: string, settings: ProjectSettings[], tags: TagDef[] = []) {
  const hierarchy = tagHierarchy(tags);
  if (hierarchy.parent(tag)) return false;
  // Clearing a project's settings also affects IDs originally billed through
  // that project. Never clear links outside the visible branch.
  if (tags.some(c => c.value.startsWith(tag + '/') && !hierarchy.contains(tag, c.value))) return false;
  const own = settings.find(s => s.tagValue === tag);
  if (!own) return false;
  return !settings.some(s => (hierarchy.contains(tag, s.tagValue) || s.tagValue.startsWith(tag + '/')) && (s.billable || s.parentOnly));
}

/** The settings rows to remove when a tag leaves Work: its own and its subtags'. */
export function workRowsOf(tag: string, settings: ProjectSettings[], tags: TagDef[] = []) {
  const hierarchy = tagHierarchy(tags);
  return settings.filter(s => hierarchy.contains(tag, s.tagValue)).map(s => s.tagValue);
}

/* ── One search for every tag field ───────────────────────────────────────
 * The pickers, #tag and //tag all use this. A leading # or // is ignored.
 * A tag matches on any part of its path, and a client's name finds every
 * project and subtag of that client. Tags keep the order given (callers pass
 * them most-used first); closer matches come first.
 */
export interface TagMatch { value: string; label: string; context: string }

export function tagSearchQuery(raw: string) {
  return raw.trim().replace(/^(#|\/\/)/, '').trim().toLowerCase();
}

export function searchTags(raw: string, tags: TagDef[], tree: WorkTree): TagMatch[] {
  const q = tagSearchQuery(raw);
  if (!q) return [];
  const hierarchy = tagHierarchy(tags);
  const ownerOf = (value: string) => tree.clients.find(c => c.projects.some(p => hierarchy.contains(p, value)))?.client;
  const scored: { m: TagMatch; rank: number; i: number }[] = [];
  tags.filter(t => !t.archived).forEach((t, i) => {
    const path = t.label.split('/').map(s => s.trim()).filter(Boolean);
    const last = (path[path.length - 1] ?? t.label).toLowerCase();
    const owner = ownerOf(t.value);
    const rank = last.startsWith(q) ? 0
      : last.includes(q) ? 1
      : path.slice(0, -1).some(p => p.toLowerCase().includes(q)) ? 2
      // By client name: the projects first, then their subtags.
      : owner?.name.toLowerCase().includes(q) ? 3 + path.length / 100
      : t.value.split('/').pop()!.includes(q) ? 4 : -1;
    if (rank < 0) return;
    // "Alder Films · Coast": the client, then the parents. Work itself goes unsaid.
    const context = [owner?.name ?? '', ...path.slice(0, -1)].filter(Boolean).join(' · ');
    scored.push({ m: { value: t.value, label: path[path.length - 1] ?? t.label, context }, rank, i });
  });
  return scored.sort((a, b) => a.rank - b.rank || a.i - b.i).map(s => s.m);
}
