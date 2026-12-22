// Tag IDs are permanent references in tasks, reminders and billing. Slash-separated
// IDs encode the original location only. An explicit empty parent means top level.
export interface TagNode {
  value: string;
  label: string;
  parentValue?: string;
  archived?: boolean;
}

export const tagLeaf = (c: TagNode) => c.label.split('/').pop()!.trim();
const legacyParent = (value: string) => value.slice(0, Math.max(0, value.lastIndexOf('/')));
const cache = new WeakMap<readonly TagNode[], ReturnType<typeof build>>();

export function tagHierarchy(tags: readonly TagNode[]) {
  let index = cache.get(tags);
  if (!index) {
    index = build(tags);
    cache.set(tags, index);
  }
  return index;
}

function build(tags: readonly TagNode[]) {
  const nodes = new Map(tags.map(t => [t.value, t]));
  const paths = new Map<string, string[]>();
  function path(value: string) {
    const known = paths.get(value);
    if (known) return known;
    const result: string[] = [];
    // Concurrent edits on two devices must never make a branch unreachable.
    for (let v = value; v; v = nodes.get(v)?.parentValue ?? legacyParent(v)) {
      if (result.includes(v)) {
        result.splice(1);
        break;
      }
      result.push(v);
    }
    result.reverse();
    paths.set(value, result);
    return result;
  }
  const parent = (value: string) => path(value).at(-2) ?? '';
  const contains = (root: string, value: string) => path(value).includes(root);
  const depth = (value: string) => path(value).length;
  const label = (value: string) => path(value).map(v => {
    const node = nodes.get(v);
    return node ? tagLeaf(node) : v.split('/').pop();
  }).join(' / ');
  const siblings = new Map<string, TagNode[]>();
  const heights = new Map<string, number>();
  for (const tag of tags) {
    const owner = parent(tag.value);
    const group = siblings.get(owner) ?? [];
    group.push(tag);
    siblings.set(owner, group);
    const branch = path(tag.value);
    branch.forEach((v, i) => heights.set(v, Math.max(heights.get(v) ?? 0, branch.length - i)));
  }
  const conflict = (value: string, target: string, name: string) => siblings.get(target)?.some(c =>
    c.value !== value && tagLeaf(c).toLowerCase() === name.toLowerCase()) ?? false;
  function canMove(value: string, target: string) {
    const source = nodes.get(value);
    if (!source || source.archived || parent(value) === target || contains(value, target)) return false;
    if (target && (!nodes.has(target) || nodes.get(target)?.archived)) return false;
    if (conflict(value, target, tagLeaf(source))) return false;
    return depth(target) + (heights.get(value) ?? 1) <= 4;
  }
  return { path, parent, contains, depth, label, conflict, canMove };
}

export function updateTagBranch<T extends TagNode>(tags: T[], value: string, change: Partial<TagNode>): T[] {
  const changed = tags.map(c => c.value === value ? { ...c, ...change } : c);
  const tree = tagHierarchy(changed);
  return changed.map(c => tree.contains(value, c.value) ? { ...c, label: tree.label(c.value) } : c)
    .sort((a, b) => a.label.localeCompare(b.label));
}
