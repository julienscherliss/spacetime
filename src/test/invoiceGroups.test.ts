import { describe, expect, it } from 'vitest';
import { groupByProject, groupTagOf, groupedRows } from '@/lib/billing';

/* Invoices are organized by project; subtags sit under their project; grouping never changes amounts. */

const projects = ['coast', 'coast/prep', 'dead-mans-tales'];
const lines = [
  { id: 'a', tag: 'coast', description: 'Cinematography', amount: 150_000 },
  { id: 'b', tag: 'dead-mans-tales', description: 'Dead racoon', amount: 2_000 },
  { id: 'c', tag: 'coast/prep', description: 'Preproduction', amount: 30_000 },
  { id: 'd', tag: 'dead-mans-tales', description: 'Potato', amount: 10_000 },
  { id: 'e', tag: '', description: 'Courier', amount: 4_000 },
];
const opts = {
  tagOf: (l: typeof lines[number]) => l.tag, descriptionOf: (l: typeof lines[number]) => l.description,
  amountOf: (l: typeof lines[number]) => l.amount, projectTags: projects,
  labelOf: (t: string) => ({ coast: 'Coast', 'dead-mans-tales': 'Dead Mans Tales' } as Record<string, string>)[t] ?? t,
};

describe('project groups', () => {
  it('puts a subtag under its outermost project', () => {
    expect(groupTagOf('coast/prep', projects)).toBe('coast');
    expect(groupTagOf('coast', projects)).toBe('coast');
    expect(groupTagOf('mix', projects)).toBe('mix');
    expect(groupTagOf('', projects)).toBe('');
    expect(groupTagOf('coastal', projects)).toBe('coastal');
  });

  it('keeps projects in first-seen order, with lines outside projects last', () => {
    const groups = groupByProject(lines, l => l.tag, projects);
    expect(groups.map(g => [g.tag, g.items.map(i => i.id)])).toEqual([
      ['coast', ['a', 'c']], ['dead-mans-tales', ['b', 'd']], ['', ['e']],
    ]);
  });

  it('heads each project with its subtotal when there are several', () => {
    const rows = groupedRows(lines, opts);
    expect(rows.map(r => (r.kind === 'group' ? `# ${r.label} ${r.amount}` : `  ${r.item.id}`))).toEqual([
      '# Coast 180000', '  a', '  c', '# Dead Mans Tales 12000', '  b', '  d', '# Other 4000', '  e',
    ]);
    const subtotals = rows.flatMap(r => (r.kind === 'group' ? [r.amount ?? 0] : []));
    expect(subtotals.reduce((s, x) => s + x, 0)).toBe(lines.reduce((s, l) => s + l.amount, 0));
  });

  it('names a single project once, without a subtotal', () => {
    const coastOnly = lines.filter(l => l.tag.startsWith('coast'));
    const rows = groupedRows(coastOnly, opts);
    expect(rows[0]).toMatchObject({ kind: 'group', label: 'Coast', amount: null });
    expect(rows).toHaveLength(3);
  });

  it('shows a project whose only line is itself as one row', () => {
    const rows = groupedRows([
      { id: 'x', tag: 'dog-food', description: 'Dog Food', amount: 50_000 },
      { id: 'y', tag: 'coast', description: 'Cinematography', amount: 150_000 },
    ], { ...opts, projectTags: ['dog-food', 'coast'], labelOf: (t: string) => (t === 'dog-food' ? 'Dog Food' : 'Coast') });
    expect(rows[0]).toMatchObject({ kind: 'item', indent: false, label: 'Dog Food' });
    expect(rows[1]).toMatchObject({ kind: 'group', label: 'Coast', amount: 150_000 });
  });

  it('leaves invoices without projects as plain lines', () => {
    const rows = groupedRows([{ id: 'm', tag: '', description: 'Consulting', amount: 1_000 }], opts);
    expect(rows).toEqual([{ kind: 'item', item: { id: 'm', tag: '', description: 'Consulting', amount: 1_000 }, indent: false }]);
  });
});
