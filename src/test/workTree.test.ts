import { describe, expect, it } from 'vitest';
import { buildWorkTree, canMoveToPersonal, planNewTag, searchTags, settingsKey, splitTrailingTag, timeKind, type ProjectSettings } from '@/lib/billing';

const settings = (tagValue: string, patch: Partial<ProjectSettings> = {}): ProjectSettings => ({
  id: `s-${tagValue}`, tagValue, billable: true, parentOnly: false, rateType: 'hourly', hourlyRate: 100,
  flatRate: 0, flatItems: [], clientName: '', clientId: null, currency: 'USD', ...patch,
});

const tags = [
  { value: 'coast', label: 'Coast' },
  { value: 'coast/prep', label: 'Coast/Preproduction' },
  { value: 'mix', label: 'Mix' },
  { value: 'admin', label: 'Administration' },
  { value: 'travel', label: 'Travel' },
  { value: 'old', label: 'Old', archived: true },
];
const clients = [{ id: 'alder', name: 'Alder Films' }, { id: 'field', name: 'Field Studio' }, { id: 'gone', name: 'Gone', archived: true }];
const rows = [
  settings('coast', { clientId: 'alder', clientName: 'Alder Films' }),
  settings('mix', { clientId: null, clientName: 'field studio' }),
  settings('admin', { billable: false }),
  settings('old', { clientId: 'alder' }),
];

describe('Work virtual folder', () => {
  const tree = buildWorkTree(tags, rows, clients);

  it('puts every tag with billing settings, and its subtags, in Work', () => {
    expect([...tree.tags].sort()).toEqual(['admin', 'coast', 'coast/prep', 'mix']);
    expect(tree.tags.has('travel')).toBe(false);
  });

  it('groups projects under their client by id or by name, and keeps the rest loose', () => {
    expect(tree.clients.map(c => [c.client.name, c.projects])).toEqual([['Alder Films', ['coast']], ['Field Studio', ['mix']]]);
    expect(tree.loose).toEqual(['admin']);
  });

  it('leaves archived tags and clients out', () => {
    expect(tree.tags.has('old')).toBe(false);
    expect(tree.clients.some(c => c.client.id === 'gone')).toBe(false);
  });

  it('treats an existing top-level tag called Work as part of the folder', () => {
    const t = buildWorkTree([...tags, { value: 'work', label: 'Work' }, { value: 'work/email', label: 'Work/Email' }], rows, clients);
    expect(t.tags.has('work')).toBe(true);
    expect(t.tags.has('work/email')).toBe(true);
    expect(t.loose).toContain('work');
  });

  it('classifies time as billable, non-billable work, personal or untagged', () => {
    const byTag = settingsKey([...rows, settings('coast/prep/notes', { billable: false })]);
    expect(timeKind('coast', byTag, tree.tags)).toBe('billable');
    expect(timeKind('coast/prep', byTag, tree.tags)).toBe('billable');
    expect(timeKind('coast/prep/notes', byTag, tree.tags)).toBe('work');
    expect(timeKind('admin', byTag, tree.tags)).toBe('work');
    expect(timeKind('travel', byTag, tree.tags)).toBe('personal');
    expect(timeKind(undefined, byTag, tree.tags)).toBe('untagged');
  });

  it('does not make Work billable: a Work tag without a rate is never invoiced', () => {
    expect(timeKind('admin', settingsKey(rows))).not.toBe('billable');
  });
});

describe('making tags from the pickers never changes an existing one', () => {
  const allTags = [...tags, { value: 'gone', label: 'Gone', archived: true }];
  const plan = (place: Parameters<typeof planNewTag>[0], name: string) => planNewTag(place, name, allTags, rows, clients, 'USD');

  it("reuses a client's own project instead of resetting it", () => {
    expect(plan({ kind: 'client', id: 'alder' }, 'coast')).toEqual({ kind: 'use', value: 'coast' });
  });

  it("refuses another client's project rather than reassigning it", () => {
    const p = plan({ kind: 'client', id: 'field' }, 'Coast');
    expect(p.kind).toBe('conflict');
    expect(p.kind === 'conflict' && p.message).toMatch(/already a project for Alder Films/);
  });

  it('refuses to turn a personal tag into a project or a Work tag', () => {
    expect(plan({ kind: 'client', id: 'alder' }, 'Travel').kind).toBe('conflict');
    expect(plan({ kind: 'work' }, 'travel').kind).toBe('conflict');
  });

  it('refuses to bill a non-billable Work tag from the picker', () => {
    expect(plan({ kind: 'client', id: 'alder' }, 'Administration').kind).toBe('conflict');
    expect(plan({ kind: 'work' }, 'Administration')).toEqual({ kind: 'use', value: 'admin' });
  });

  it('gives new tags a value no tag or settings row uses, archived ones included', () => {
    const p = plan({ kind: 'client', id: 'alder' }, 'Old');
    expect(p).toMatchObject({ kind: 'create', value: 'old-2', settings: { billable: true, hourlyRate: 0, clientId: 'alder' } });
    expect(plan(null, 'Gone')).toMatchObject({ kind: 'create', value: 'gone-2' });
  });

  it('makes a new non-billable Work tag, and a plain personal tag at the top', () => {
    expect(plan({ kind: 'work' }, 'Email')).toMatchObject({ kind: 'create', value: 'email', settings: { billable: false } });
    expect(plan(null, 'Garden')).toEqual({ kind: 'create', value: 'garden', label: 'Garden' });
    expect(plan(null, 'travel')).toEqual({ kind: 'use', value: 'travel' });
  });

  it('reuses or creates subtags by name', () => {
    expect(plan({ kind: 'tag', value: 'coast' }, 'preproduction')).toEqual({ kind: 'use', value: 'coast/prep' });
    expect(plan({ kind: 'tag', value: 'coast' }, 'Edit')).toMatchObject({ kind: 'create', value: 'coast/edit', label: 'Coast / Edit' });
  });
});

describe('leaving Work', () => {
  it('is allowed after billing ends, even when a client is still recorded', () => {
    const ended = [settings('coast', { billable: false, clientId: 'alder', clientName: 'Alder Films' })];
    expect(canMoveToPersonal('coast', ended)).toBe(true);
  });
  it('is refused while anything in the tag is billed', () => {
    expect(canMoveToPersonal('coast', rows)).toBe(false);
    expect(canMoveToPersonal('admin', [...rows, settings('admin/client-calls')])).toBe(false);
    expect(canMoveToPersonal('admin', rows)).toBe(true);
  });
});

describe('one search for every tag field', () => {
  const tree = buildWorkTree(tags, rows, clients);
  it('finds subtags, ignores # and //, and finds projects by client name', () => {
    for (const q of ['prepro', '#prepro', '//prepro']) expect(searchTags(q, tags, tree).map(m => m.value)).toEqual(['coast/prep']);
    expect(searchTags('alder', tags, tree).map(m => m.value)).toEqual(['coast', 'coast/prep']);
    expect(searchTags('prepro', tags, tree)[0].context).toBe('Alder Films · Coast');
  });
});

describe('a tag typed at the end of a title and saved without picking', () => {
  it('uses an exact name, multiword included', () => {
    expect(splitTrailingTag('Edit #coast', tags)).toEqual({ title: 'Edit', category: 'coast' });
    expect(splitTrailingTag('Edit #Coast/Preproduction', tags)).toEqual({ title: 'Edit', category: 'coast/prep' });
    expect(splitTrailingTag('Edit //preproduction', tags)).toEqual({ title: 'Edit', category: 'coast/prep' });
  });
  it('keeps anything else in the title instead of dropping it', () => {
    expect(splitTrailingTag('Location scout #Winter Campaign', tags)).toEqual({ title: 'Location scout #Winter Campaign' });
    expect(splitTrailingTag('Learn C# basics', tags)).toEqual({ title: 'Learn C# basics' });
  });
});

describe('new projects start as Decide later', () => {
  it('are billable with no price, so nothing is charged until one is set', () => {
    const p = planNewTag({ kind: 'client', id: 'alder' }, 'Winter', tags, rows, clients, 'USD');
    expect(p).toMatchObject({ kind: 'create', settings: { billable: true, rateType: 'flat', hourlyRate: 0, flatItems: [], clientId: 'alder' } });
  });
});
