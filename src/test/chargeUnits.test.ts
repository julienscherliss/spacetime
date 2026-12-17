import { describe, expect, it } from 'vitest';
import {
  draftItems, groupByClient, isPlainCharge, lineAmount, projectCharges, projectLines, quantityText, startDraft, suggestUnits,
  summarizeProjects, unitDisplay, unitKey, unitText, validateDraft, validateUnit,
  type Ledger, type ProjectSettings,
} from '@/lib/billing';

/*
 * Custom units on fixed charges: free text, kept as written, never part of
 * the money. Older codes (hour, day, rental, item, fee) read as before.
 */

const empty: Ledger = { work: [], charges: [], legacy: [] };
const project = (flatItems: ProjectSettings['flatItems']): ProjectSettings => ({
  id: 's-harbor', tagValue: 'harbor', billable: true, parentOnly: false, rateType: 'flat', hourlyRate: 0,
  flatRate: 0, flatItems, clientName: 'Field Studio', clientId: 'c-field', currency: 'USD',
});

describe('unit wording', () => {
  it('inflects only known words, keeping the casing they were typed in', () => {
    expect(unitText('day', 2)).toBe('days');
    expect(unitText('Day', 2)).toBe('Days');
    expect(unitText('Half day', 2)).toBe('Half days');
    expect(unitText('Days', 1)).toBe('Day');
  });

  it('never adds a guessed plural to a custom unit', () => {
    expect(unitText('Session', 3)).toBe('Session');
    expect(unitText('Rounds', 1)).toBe('Rounds');
    expect(unitText('Deliverable', 2)).toBe('Deliverable');
    expect(unitText('Mile', 120)).toBe('Mile');
  });

  it('shows older lowercase codes like typed units in the app', () => {
    expect(unitDisplay('day', 2)).toBe('Days');
    expect(unitDisplay('rental', 1)).toBe('Rental');
    expect(unitDisplay('Rounds', 3)).toBe('Rounds');
  });

  it('treats capitals, spaces and known plurals as one unit', () => {
    expect(unitKey(' Days ')).toBe('day');
    expect(unitKey('day')).toBe('day');
    expect(unitKey('Half  Day')).toBe('half day');
    expect(unitKey('Rounds')).toBe('rounds');
  });

  it('validates free text', () => {
    expect(validateUnit('  Half   day ')).toEqual({ unit: 'Half day' });
    expect(validateUnit('')).toEqual({ unit: '' });
    expect('error' in validateUnit('123')).toBe(true);
    expect('error' in validateUnit('<b>')).toBe(true);
    expect('error' in validateUnit('A very long unit name that goes on')).toBe(true);
  });

  it('reads one charge with no unit, or one older fee or item, as a plain charge', () => {
    expect(isPlainCharge(1, '')).toBe(true);
    expect(isPlainCharge(1, 'fee')).toBe(true);
    expect(isPlainCharge(1, 'item')).toBe(true);
    expect(isPlainCharge(1, 'Item')).toBe(false);
    expect(isPlainCharge(2, '')).toBe(false);
    expect(isPlainCharge(1, 'Day')).toBe(false);
  });
});

describe('unit suggestions', () => {
  it('starts with universal words only', () => {
    expect(suggestUnits([])).toEqual(['Hour', 'Day', 'Item']);
  });

  it('ranks by use, then recency, with no duplicates from capitals, spaces or plurals', () => {
    const uses = [
      { unit: 'Session', at: '2026-12-01' }, { unit: 'session ', at: '2026-12-02' },
      { unit: 'Mile' }, { unit: 'day' }, { unit: 'Days' }, { unit: 'Days' },
    ];
    expect(suggestUnits(uses)).toEqual(['Day', 'Session', 'Mile', 'Hour', 'Item']);
  });

  it('matches the start of any word', () => {
    expect(suggestUnits([{ unit: 'Half day' }], 'da')).toEqual(['Half day', 'Day']);
    expect(suggestUnits([{ unit: 'Rounds' }], 'rou')).toEqual(['Rounds']);
  });
});

describe('custom units through billing', () => {
  const items = [
    { id: 'scout', description: 'Location scout', amount: 400, quantity: 2, unit: 'Half day', readyAt: '2026-12-16' },
    { id: 'travel', description: 'Travel', amount: 0.7, quantity: 120, unit: 'Mile', readyAt: '2026-12-16' },
    { id: 'edit', description: 'Edit sessions', amount: 150, quantity: 3, unit: 'Session', readyAt: '2026-12-16' },
    { id: 'files', description: 'Final files', amount: 200, quantity: 2, unit: 'Deliverable', readyAt: '2026-12-16' },
    { id: 'gear', description: 'Equipment', amount: 450, quantity: 1, readyAt: '2026-12-16' },
  ];

  it('keeps each unit on the project’s charges, and none where none was given', () => {
    expect(projectCharges(project(items)).map(c => c.unit)).toEqual(['Half day', 'Mile', 'Session', 'Deliverable', '']);
  });

  it('never lets a unit change an amount', () => {
    const a = summarizeProjects([], [project(items)], empty, {}).projects[0];
    const relabelled = summarizeProjects([], [project(items.map(i => ({ ...i, unit: 'Anything' })))], empty, {}).projects[0];
    expect(a.amountMinor).toBe(80_000 + 8_400 + 45_000 + 40_000 + 45_000);
    expect(relabelled.amountMinor).toBe(a.amountMinor);
  });

  it('carries units into the draft, its wording and the stored invoice lines', () => {
    const p = summarizeProjects([], [project(items)], empty, {}).projects[0];
    const lines = projectLines(p, 'Harbor');
    expect(lines.map(quantityText)).toEqual(['2 Half days', '120 Mile', '3 Session', '2 Deliverable', '1']);
    const group = groupByClient([p])[0];
    const draft = startDraft(group, () => 'Harbor');
    const stored = draftItems(draft, 'inv-1');
    expect(stored.map(i => i.unit)).toEqual(['Half day', 'Mile', 'Session', 'Deliverable', undefined]);
    expect(stored.map(i => i.amount)).toEqual(lines.map(l => lineAmount(l) / 100));
  });

  it('keeps older codes as they were', () => {
    const p = summarizeProjects([], [project([{ id: 'd', description: 'Shoot', amount: 750, quantity: 2, unit: 'day' }])], empty, {}).projects[0];
    expect(p.charges[0].unit).toBe('day');
    expect(quantityText(projectLines(p, 'Harbor')[0])).toBe('2 days');
  });

  it('flags a unit that cannot be saved', () => {
    const p = summarizeProjects([], [project(items)], empty, {}).projects[0];
    const draft = startDraft(groupByClient([p])[0], () => 'Harbor');
    draft.lines[0] = { ...draft.lines[0], unit: '12345' };
    const problems = validateDraft(draft, { projects: [p], range: { kind: 'all' }, historyLoaded: true });
    expect(problems.some(x => x.lineId === draft.lines[0].id && /letter/.test(x.message))).toBe(true);
  });
});
