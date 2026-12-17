/*
 * Invoices are organized by project: a client can hire you for unrelated
 * productions in the same month, and each reads as its own block.
 *
 *   Coast                                   $2,750
 *     Cinematography   2 days   $750       $1,500
 *     Preproduction    4 hours   $75         $300
 *   Dead Mans Tales                           $140
 *     ...
 *
 * A line belongs to the outermost billing project above its tag, so a priced
 * subtag (coast/prep) sits under its project (coast). Lines with no project
 * (manual lines added outside a project) gather under "Other", last.
 *
 * Grouping never changes an amount: it only orders and labels lines.
 */

export interface LineGroup<T> {
  /** The project's tag; '' for lines outside any project. */
  tag: string;
  items: T[];
}

/** The outermost project in `projectTags` that is `tag` or above it; the tag itself when none is. */
export function groupTagOf(tag: string | undefined | null, projectTags: Iterable<string>): string {
  if (!tag) return '';
  let best = '';
  for (const p of projectTags) {
    if (!p) continue;
    if ((tag === p || tag.startsWith(`${p}/`)) && (!best || p.length < best.length)) best = p;
  }
  return best || tag;
}

/** Items in project groups, in the order projects first appear; lines outside projects last. */
export function groupByProject<T>(items: T[], tagOf: (item: T) => string | undefined | null, projectTags: Iterable<string>): LineGroup<T>[] {
  const tags = [...projectTags];
  const groups = new Map<string, LineGroup<T>>();
  for (const item of items) {
    const tag = groupTagOf(tagOf(item), tags);
    const g = groups.get(tag) ?? { tag, items: [] };
    g.items.push(item);
    groups.set(tag, g);
  }
  const ordered = [...groups.values()];
  return [...ordered.filter(g => g.tag !== ''), ...ordered.filter(g => g.tag === '')];
}

export interface GroupHeaderRow { kind: 'group'; key: string; tag: string; label: string; /** Subtotal, or null when there is only one project. */ amount: number | null }
export interface GroupItemRow<T> { kind: 'item'; item: T; /** Shown under a project heading. */ indent: boolean; /** Replaces the item's description, e.g. a project shown as one line. */ label?: string }
export type GroupedRow<T> = GroupHeaderRow | GroupItemRow<T>;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Rows for a grouped invoice table.
 * - Several projects: a heading with its subtotal, then its lines.
 * - One project: its name once, no subtotal (the total says it).
 * - A project whose only line is the project itself ("Dog Food", $500) is one
 *   row with the project's name, not a heading over a copy of itself.
 * - Invoices with no projects at all read as before: lines only.
 */
export function groupedRows<T>(
  items: T[],
  opts: { tagOf: (item: T) => string | undefined | null; descriptionOf: (item: T) => string; amountOf: (item: T) => number; projectTags: Iterable<string>; labelOf: (tag: string) => string },
): GroupedRow<T>[] {
  const groups = groupByProject(items, opts.tagOf, opts.projectTags);
  if (groups.length === 1 && groups[0].tag === '') return groups[0].items.map(item => ({ kind: 'item' as const, item, indent: false }));
  const many = groups.length > 1;
  const rows: GroupedRow<T>[] = [];
  for (const g of groups) {
    const label = g.tag ? opts.labelOf(g.tag) : 'Other';
    if (g.items.length === 1 && g.tag && same(opts.descriptionOf(g.items[0]), label)) {
      rows.push({ kind: 'item', item: g.items[0], indent: false, label });
      continue;
    }
    const amount = many ? g.items.reduce((s, it) => s + opts.amountOf(it), 0) : null;
    rows.push({ kind: 'group', key: `group:${g.tag}`, tag: g.tag, label, amount });
    for (const item of g.items) rows.push({ kind: 'item', item, indent: true });
  }
  return rows;
}
