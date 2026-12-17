/*
 * What a person reads for billing tags and lines. Display only.
 *
 * Stored identifiers (tag keys), editable text (descriptions) and shown labels
 * stay separate: this module never changes a stored value, and grouping,
 * filtering and amounts keep using raw tags and ids.
 *
 *   "// Projects / BarnBuild"                 → BarnBuild (project)
 *   "// Projects / BarnBuild / Framing"       → Framing, under BarnBuild
 *   "Work / Alder Films / Coast / Preproduction" with Coast priced
 *                                             → Coast, then Preproduction
 *   "Coast | Cinematography" generated for Coast   → Cinematography
 *   "Preproduction | Coast" from the old reversed formatter → Preproduction
 *
 * Only shapes the app itself generated are recognized, and only when they
 * match the line's own tag. Anything else ("A/B testing", "Sound | Mix",
 * URLs, "AC//DC", "#1 camera") is shown exactly as written.
 */

export interface LabelCategory { value: string; label: string }
export interface LabelContext {
  categories: LabelCategory[];
  /** Billing projects (billable, not container-only) by tag; the outermost one above a tag is its project. */
  projectTags: Iterable<string>;
  /** Grouping folders (container-only tags such as "Projects"): never part of a name below them. */
  containers?: Iterable<string>;
}

const SEPARATOR = /\s+\/\s+/;
// A tag shortcut typed into a label ("// Projects", "#Coast"); never "#1 camera".
const MARKER = /^(?:\/\/|#)\s*(?=\p{L})/u;

const humanize = (part: string) =>
  part.split('-').filter(Boolean).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') || part;

/** One display name per segment of a tag path, from the categories' labels. */
export function segmentNames(tag: string, categories: LabelCategory[]): string[] {
  if (!tag) return [];
  const byValue = new Map(categories.map(c => [c.value, c.label]));
  const path = tag.split('/');
  return path.map((part, i) => {
    const label = byValue.get(path.slice(0, i + 1).join('/'))?.trim();
    if (!label) return humanize(part);
    const parts = label.split(SEPARATOR).map(s => s.trim()).filter(Boolean);
    // A full-path label ("Work / Coast") gives its own segment; otherwise the label names this segment.
    const own = parts.length === i + 1 ? parts[i] : parts.length > 1 ? parts[parts.length - 1] : label;
    return own.replace(MARKER, '').trim() || humanize(part);
  });
}

/** The outermost billing project at or above a tag, or '' when there is none. */
export function projectRootOf(tag: string, projectTags: Iterable<string>): string {
  let best = '';
  for (const p of projectTags) {
    if (p && (tag === p || tag.startsWith(`${p}/`)) && (!best || p.length < best.length)) best = p;
  }
  return best;
}

export interface BillingDisplay {
  /** The raw tag, unchanged: use it for identity, grouping and math. */
  tag: string;
  /** Its project's raw tag ('' when it has none). */
  root: string;
  /** The project's name. */
  project: string;
  /** Path below the project ("Preproduction"), '' for the project itself. */
  within: string;
  /** What to show for this tag on its own line: within its project, or the project's name. */
  label: string;
  /** Project and path together ("Coast / Preproduction"), for places with no project heading. */
  path: string;
}

/** Display facts for a tag. Containers above the project ("Work", "Projects", a client folder) are dropped. */
export function billingDisplay(tag: string, ctx: LabelContext): BillingDisplay {
  const names = segmentNames(tag, ctx.categories);
  const root = projectRootOf(tag, ctx.projectTags);
  const depth = root ? root.split('/').length : 0;
  // With no project, drop a grouping folder above the tag ("Projects / Affirma" reads as Affirma);
  // otherwise keep every segment.
  let folder = 0;
  if (!root) for (const c of ctx.containers ?? []) if (c && tag.startsWith(`${c}/`)) folder = Math.max(folder, c.split('/').length);
  const project = root ? names[depth - 1] : names.slice(folder).join(' / ');
  const within = root ? names.slice(depth).join(' / ') : '';
  return { tag, root, project, within, label: within || project, path: within ? `${project} / ${within}` : project };
}

/** Root-relative path for a tag: what lists and headings show. */
export function billingPath(tag: string, ctx: LabelContext): string {
  return tag ? billingDisplay(tag, ctx).path : '';
}

/** The release 30 formatter: drop the first segment, reverse the rest, join with pipes. */
function oldFormat(label: string) {
  const parts = label.split(' / ').map(s => s.trim()).filter(Boolean);
  return parts.length <= 1 ? label : parts.slice(1).reverse().join(' | ');
}

/** Every description the app has generated for a tag, by any version. */
export function generatedNames(tag: string, ctx: LabelContext): string[] {
  if (!tag) return [];
  const names = segmentNames(tag, ctx.categories);
  const stored = ctx.categories.find(c => c.value === tag)?.label?.trim() ?? '';
  // Older pages built labels from each segment's last "/" part; keep that shape too.
  const slashPath = tag.split('/').map((part, i, path) => {
    const l = ctx.categories.find(c => c.value === path.slice(0, i + 1).join('/'))?.label;
    return l?.split('/').pop()?.trim() || part;
  }).join(' / ');
  const display = billingDisplay(tag, ctx);
  const out = new Set<string>();
  // Release 30 fell back to the raw tag key when a tag had no label.
  for (const s of [tag, stored, names.join(' / '), slashPath, display.path, display.label, display.project]) {
    if (!s) continue;
    out.add(s);
    out.add(oldFormat(s));
  }
  // The reversed formatter applied to shorter paths: "Preproduction | Coast" for Coast / Preproduction.
  const path = display.path.split(' / ');
  if (path.length > 1) out.add([...path].reverse().join(' | '));
  out.delete('');
  return [...out].sort((a, b) => b.length - a.length);
}

/**
 * A line's text as shown. A description the app generated from the line's own
 * tag reads as the tag's name within its project; a generated "Name | Item"
 * reads as the item. Anything a person typed is returned unchanged.
 */
export function lineText(description: string, tag: string | null | undefined, ctx: LabelContext): string {
  const text = description ?? '';
  if (!tag || !text.trim()) return text;
  const trimmed = text.trim();
  const names = generatedNames(tag, ctx);
  if (names.includes(trimmed)) return billingDisplay(tag, ctx).label;
  for (const name of names) {
    if (trimmed.startsWith(`${name} | `)) {
      const rest = trimmed.slice(name.length + 3).trim();
      if (rest) return rest;
    }
  }
  return text;
}

/**
 * Names for several tags shown together under one heading: the leaf, or the
 * shortest distinguishing parent path when two leaves read the same.
 */
export function distinctWithin(tags: string[], ctx: LabelContext): Map<string, string> {
  const out = new Map<string, string>();
  const parts = new Map(tags.map(t => {
    const d = billingDisplay(t, ctx);
    return [t, d.within ? d.within.split(' / ') : [d.project]] as const;
  }));
  for (const t of tags) {
    const mine = parts.get(t)!;
    let take = 1;
    while (take < mine.length && tags.some(o => o !== t && parts.get(o)!.slice(-take).join(' / ').toLowerCase() === mine.slice(-take).join(' / ').toLowerCase())) take++;
    out.set(t, mine.slice(-take).join(' / '));
  }
  return out;
}
