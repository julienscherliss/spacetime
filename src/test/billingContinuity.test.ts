import { describe, expect, it } from 'vitest';
import { analyzeContinuity, type ContinuityInput } from '@/lib/billing/continuity';
import { normalizeEarlierInvoice } from '@/lib/billing/earlier';
import { generatedNames, type LabelContext } from '@/lib/billing/labels';
import { summarizeProjects, type Ledger } from '@/lib/billing/projects';
import { cleanAccount, exceptionsAccount, weekly } from '@/sample/continuityCases';
import { flatLine, hourlyLine, project, storedInvoice, task } from '@/sample/earlierInvoicesCases';
import type { ProjectSettings, WorkTask } from '@/lib/billing/work';

const H = 60;
const none = { work: [], charges: [] };
function run(tasks: WorkTask[], settings: ProjectSettings[], stored: ReturnType<typeof storedInvoice>[], extra: Partial<ContinuityInput> = {},
  claims: Ledger['work'] = [], categories: LabelContext['categories'] = []) {
  const earlier = stored.map(normalizeEarlierInvoice);
  const ctx: LabelContext = { categories, projectTags: settings.filter(s => s.billable).map(s => s.tagValue) };
  const names = (tag: string) => generatedNames(tag, ctx);
  const ledger: Ledger = { work: claims, charges: [], legacy: [] };
  const overview = summarizeProjects(tasks, settings, ledger, { continuity: { invoices: earlier, answers: extra.answers, established: extra.established, generatedNames: names } });
  return { overview, result: overview.continuity!, project: (tag: string) => overview.projects.find(p => p.tag === tag)! };
}
const forty = () => weekly('t', 'barn', '2026-03-02', 20, 120).tasks; // 40h, Mar 2 – Jul 13
const barn = () => [project('barn', { hourlyRate: 100 })];

describe('billing continuity: required cases', () => {
  it('40h completed and 40h invoiced: nothing available, no review, no task links', () => {
    const { project: p, result } = run(forty(), barn(), [storedInvoice('i1', 'INV-1', '2026-07-20T17:00:00Z', [hourlyLine('l1', 40)])]);
    expect(p('barn')).toMatchObject({ availableMinutes: 0, amountMinor: 0, earlier: { status: 'balanced', previouslyInvoicedMinutes: 40 * H } });
    expect(result.questions).toHaveLength(0);
    expect(p('barn').work.every(w => w.earlier && w.remaining === 0)).toBe(true);
  });

  it('40h completed and 32h invoiced: 8h aggregate remaining, $800 shown once, no task picked', () => {
    const { project: p, result } = run(forty(), barn(), [storedInvoice('i1', 'INV-1', '2026-07-20T17:00:00Z', [hourlyLine('l1', 32)])]);
    expect(p('barn')).toMatchObject({ availableMinutes: 8 * H, amountMinor: 80_000, earlier: { status: 'partial', availableMinutes: 8 * H } });
    expect(p('barn').work.filter(w => w.remaining > 0)).toHaveLength(0);
    expect(result.questions).toHaveLength(0);
  });

  it('with 2h reserved from that balance: 6h available, 2h reserved; discarding restores 8h once', () => {
    const tasks = forty();
    const stored = [storedInvoice('i1', 'INV-1', '2026-07-20T17:00:00Z', [hourlyLine('l1', 32)])];
    const reserved = run(tasks, barn(), stored, {}, [{ invoiceId: 'draft-1', taskId: 't-3', minutes: 2 * H, state: 'draft' }]);
    expect(reserved.project('barn')).toMatchObject({ availableMinutes: 6 * H, earlier: { reservedMinutes: 2 * H } });
    const discarded = run(tasks, barn(), stored);
    expect(discarded.project('barn').availableMinutes).toBe(8 * H);
  });

  it('a failed history load never reads as "nothing invoiced"', () => {
    const o = summarizeProjects(forty(), barn(), { work: [], charges: [], legacy: [] }, { continuity: { invoices: [] }, historyUnavailable: true });
    expect(o.projects[0]).toMatchObject({ availableMinutes: 0, amountMinor: 0, issues: [{ kind: 'history-unavailable' }] });
  });

  it('40h completed with no earlier invoices: all 40h available', () => {
    const { project: p } = run(forty(), barn(), []);
    expect(p('barn')).toMatchObject({ availableMinutes: 40 * H, amountMinor: 400_000 });
    expect(p('barn').earlier).toBeUndefined();
  });

  it('40h completed and 45h invoiced: covered, 5h explained, never taken from later work', () => {
    const tasks = [...weekly('t', 'barn', '2026-03-02', 20, 120).tasks.map(t => ({ ...t, date: t.date < '2026-05-01' ? t.date : '2026-04-30' })), task('may', '2026-05-12', 'barn', 60)];
    const { project: p, result } = run(tasks, barn(), [storedInvoice('i1', 'INV-1', '2026-04-30T17:00:00Z', [hourlyLine('l1', 45)])]);
    expect(p('barn')).toMatchObject({ availableMinutes: 60, earlier: { status: 'over-invoiced', excessMinutes: 5 * H, availableMinutes: 0 } });
    expect(result.pools[0].notes).toContain('more-invoiced-than-recorded');
  });

  it('April fully covered and 1h new in May: May stays available; a later flat fee changes nothing', () => {
    const april = [task('a1', '2026-04-01', 'barn', 60), task('a2', '2026-04-18', 'barn', 60), task('may', '2026-05-01', 'barn', 60)];
    const stored = [
      storedInvoice('i1', 'INV-1', '2026-04-30T17:00:00Z', [hourlyLine('l1', 2)]),
      storedInvoice('i2', 'INV-2', '2026-05-10T17:00:00Z', [flatLine('l2', 500, 'barn', 'Permit')]),
    ];
    const { project: p } = run(april, barn(), stored);
    expect(p('barn')).toMatchObject({ availableMinutes: 60, amountMinor: 10_000, earlier: { status: 'balanced' } });
  });

  it('$100 deposit invoiced, $700 ready, $300 upcoming: the deposit is identified once', () => {
    const settings = [project('studio', { rateType: 'flat', flatItems: [
      { id: 'dep', description: 'Deposit', amount: 100, quantity: 1 },
      { id: 'bal', description: 'Balance', amount: 700, quantity: 1 },
      { id: 'fin', description: 'Final delivery', amount: 300, quantity: 1, readyAt: null },
    ] })];
    const stored = [storedInvoice('i1', 'INV-1', '2026-03-15T17:00:00Z', [flatLine('l1', 100, 'studio', 'Studio | Deposit')])];
    const { project: p, result } = run([], settings, stored, {}, [], [{ value: 'studio', label: 'Studio' }]);
    expect(p('studio')).toMatchObject({ amountMinor: 70_000, waitingMinor: 30_000 });
    expect(result.fees).toEqual([{ lineId: 'l1', invoiceId: 'i1', projectTag: 'studio', chargeId: 'dep', quantity: 1, status: 'matched' }]);
    expect(result.questions).toHaveLength(0);
  });

  it('two indistinguishable deposits: one targeted question; unrelated hourly work stays available', () => {
    const acc = exceptionsAccount();
    const out = summarizeProjects(acc.tasks, acc.settings, { work: [], charges: [], legacy: [] }, { continuity: { invoices: acc.earlier } });
    const qs = out.continuity!.questions.filter(q => q.kind === 'which-charge');
    expect(qs).toHaveLength(1);
    expect(qs[0].options.map(o => o.id)).toEqual(['ch-mill-dep-a', 'ch-mill-dep-b', 'none', 'later']);
    const mill = out.projects.find(p => p.tag === 'mill')!;
    expect(mill.heldFeeMinor).toBe(100_000);
    expect(mill.charges.every(c => c.remaining === 0)).toBe(true);
    // Answering releases the other deposit as ready, once.
    const answered = summarizeProjects(acc.tasks, acc.settings, { work: [], charges: [], legacy: [] }, { continuity: { invoices: acc.earlier, answers: [{ questionId: qs[0].id, choice: 'ch-mill-dep-a' }] } });
    const m2 = answered.projects.find(p => p.tag === 'mill')!;
    expect(m2.charges.find(c => c.id === 'ch-mill-dep-b')!.remaining).toBe(1);
    expect(m2.charges.find(c => c.id === 'ch-mill-dep-a')!.remaining).toBe(0);
  });

  it('an invoice to another client or in another currency still covers that project\'s hours, noted', () => {
    const tasks = [task('a1', '2026-04-01', 'barn', 60)];
    const { project: p, result } = run(tasks, barn(), [
      storedInvoice('e1', 'INV-E', '2026-04-30T17:00:00Z', [hourlyLine('l1', 1)], { currency: 'EUR' }),
      storedInvoice('o1', 'INV-O', '2026-04-30T17:00:00Z', [hourlyLine('l2', 1)], { clientId: 'c-other', clientName: 'Other Co' }),
    ]);
    // 1h of work, 2h invoiced across both: covered, the extra hour explained and never taken from later work.
    expect(p('barn')).toMatchObject({ availableMinutes: 0, earlier: { status: 'over-invoiced', previouslyInvoicedMinutes: 60, excessMinutes: 60 } });
    expect(result.notes.filter(n => n.kind.startsWith('other-')).map(n => `${n.kind}:${n.lineId}`)).toEqual(['other-currency:l1', 'other-client:l2']);
    expect(result.pools[0].notes).toContain('clients-changed');
  });

  it('a parent fee with included time and a priced child: the fee and the child hours count once', () => {
    const acc = cleanAccount();
    const ctx: LabelContext = { categories: acc.categories, projectTags: acc.settings.map(s => s.tagValue) };
    const out = summarizeProjects(acc.tasks, acc.settings, { work: [], charges: [], legacy: [] },
      { continuity: { invoices: acc.earlier, generatedNames: t => generatedNames(t, ctx) } });
    const coast = out.projects.find(p => p.tag === 'work/alder/coast')!;
    const prep = out.projects.find(p => p.tag === 'work/alder/coast/prep')!;
    expect(coast).toMatchObject({ amountMinor: 250_000, waitingMinor: 75_000 });
    expect(coast.completedMinutes).toBe(16 * H); // shoot days stay visible, never billed by the hour
    expect(prep).toMatchObject({ availableMinutes: 0, earlier: { status: 'balanced', previouslyInvoicedMinutes: 4 * H } });
    expect(out.continuity!.questions).toHaveLength(0);
  });

  it('the clean account resolves without a single question', () => {
    const acc = cleanAccount();
    const ctx: LabelContext = { categories: acc.categories, projectTags: acc.settings.map(s => s.tagValue) };
    const out = summarizeProjects(acc.tasks, acc.settings, { work: [], charges: [], legacy: [] },
      { continuity: { invoices: acc.earlier, generatedNames: t => generatedNames(t, ctx) } });
    const barnP = out.projects.find(p => p.tag === 'projects/barnbuild')!;
    expect(barnP).toMatchObject({ completedMinutes: 40 * H, availableMinutes: 8 * H, amountMinor: 80_000, earlier: { previouslyInvoicedMinutes: 32 * H } });
    expect(out.projects.find(p => p.tag === 'tokyo')).toMatchObject({ availableMinutes: 60, amountMinor: 12_000 });
    expect(out.continuity!.questions).toEqual([]);
  });

  it('keeps an unpaid earlier invoice and a paid one with no date exactly as recorded', () => {
    const acc = cleanAccount();
    const before = JSON.stringify(acc.earlier);
    summarizeProjects(acc.tasks, acc.settings, { work: [], charges: [], legacy: [] }, { continuity: { invoices: acc.earlier } });
    expect(JSON.stringify(acc.earlier)).toBe(before);
    expect(acc.earlier.find(i => i.id === 'c-102')).toMatchObject({ status: 'invoiced', paidAt: null, totalMinor: 140_000 });
    expect(acc.earlier.find(i => i.id === 'c-101')).toMatchObject({ status: 'paid', paidAt: null });
  });

  it('keeps every original by id: renamed project, other currency and a duplicate number', () => {
    const acc = exceptionsAccount();
    const r = analyzeContinuity({ tasks: acc.tasks, settings: acc.settings, claims: none, earlier: acc.earlier });
    expect(r.notes.map(n => `${n.kind}:${n.lineId}`)).toEqual(expect.arrayContaining(['no-current-project:x-204-1', 'other-currency:x-203-1']));
    const pier = r.pools.find(p => p.projectTag === 'pier')!;
    expect(pier.invoiceIds).toEqual(['x-203', 'x-205']); // INV-2026-202 twice: both kept, never merged by number
    expect(r.pools.find(p => p.projectTag === 'dock')!.invoiceIds).toEqual(['x-202']);
  });
});

describe('billing continuity: evidence', () => {
  it('asks once when a balance rests on missing durations, and answers move it', () => {
    const acc = exceptionsAccount();
    const base = { tasks: acc.tasks, settings: acc.settings, claims: none, earlier: acc.earlier };
    const mill = analyzeContinuity(base).pools.find(p => p.projectTag === 'mill')!;
    expect(mill).toMatchObject({ completedMinutes: 9 * H, invoicedMinutes: 6 * H, openingMinutes: 2 * H, unresolvedMinutes: H, estimatedMinutes: H });
    const q = analyzeContinuity(base).questions.find(x => x.kind === 'still-billable')!;
    expect(q.text).toBe('Is this hour still billable?');
    expect(analyzeContinuity({ ...base, answers: [{ questionId: q.id, choice: 'billable' }] }).pools.find(p => p.projectTag === 'mill')!.openingMinutes).toBe(3 * H);
    expect(analyzeContinuity({ ...base, answers: [{ questionId: q.id, choice: 'accounted' }] }).pools.find(p => p.projectTag === 'mill')).toMatchObject({ openingMinutes: 2 * H, accountedMinutes: H });
  });

  it('flags backdated work after a result was established instead of absorbing it', () => {
    const tasks = forty();
    const stored = [storedInvoice('i1', 'INV-1', '2026-07-20T17:00:00Z', [hourlyLine('l1', 32)])];
    const first = run(tasks, barn(), stored).result.pools[0];
    const established = [{ key: first.key, cutoff: first.cutoff, completedMinutes: first.completedMinutes, taskIds: first.taskIds }];
    const later = run([...tasks, task('backdated', '2026-04-15', 'barn', 120)], barn(), stored, { established });
    expect(later.result.pools[0]).toMatchObject({ openingMinutes: 8 * H, unresolvedMinutes: 2 * H, notes: expect.arrayContaining(['changed-since-established']) });
    expect(later.project('barn').availableMinutes).toBe(8 * H);
  });

  it('a date filter never recreates or splits the earlier balance', () => {
    const earlier = [storedInvoice('i1', 'INV-1', '2026-07-20T17:00:00Z', [hourlyLine('l1', 32)])].map(normalizeEarlierInvoice);
    const o = summarizeProjects(forty(), barn(), { work: [], charges: [], legacy: [] }, { range: { start: '2026-03-01', end: '2026-03-31' }, continuity: { invoices: earlier } });
    expect(o.projects[0]).toMatchObject({ availableMinutes: 0, earlier: { availableMinutes: 8 * H } });
  });

  it('excludes check-in archived, deleted and unfinished work, and keeps an explicit zero', () => {
    const tasks = [
      task('done', '2026-04-01', 'barn', 60), task('zero', '2026-04-02', 'barn', 0),
      { ...task('archived', '2026-04-03', 'barn', 60), completed: false, archiveReason: 'archived' as const },
      { ...task('archived-done', '2026-04-03', 'barn', 60), archiveReason: 'archived' as const },
      { ...task('deleted', '2026-04-04', 'barn', 60), archiveReason: 'deleted' as const },
    ];
    const r = run(tasks, barn(), [storedInvoice('i1', 'INV-1', '2026-04-30T17:00:00Z', [hourlyLine('l1', 1)])]).result.pools[0];
    expect(r).toMatchObject({ completedMinutes: 60, taskIds: ['done', 'zero'], status: 'balanced' });
  });

  it('compares decimal hours in minutes and notes the rounding', () => {
    const tasks = [task('a', '2026-04-01', 'barn', 440)];
    const r = run(tasks, barn(), [storedInvoice('i1', 'INV-1', '2026-04-30T17:00:00Z', [hourlyLine('l1', 7.33)])]).result;
    expect(r.pools[0]).toMatchObject({ status: 'balanced', invoicedMinutes: 440 });
    expect(r.notes).toContainEqual({ kind: 'hours-rounded', invoiceId: 'i1', lineId: 'l1', detail: '7.33' });
  });

  it('checks dated lines period by period', () => {
    const tasks = [task('a', '2026-03-05', 'barn', 120), task('b', '2026-04-05', 'barn', 60)];
    const r = run(tasks, barn(), [
      storedInvoice('i1', 'INV-1', '2026-03-31T17:00:00Z', [hourlyLine('l1', 2)], { rangeStart: '2026-03-01', rangeEnd: '2026-03-31' }),
      storedInvoice('i2', 'INV-2', '2026-04-30T17:00:00Z', [hourlyLine('l2', 2)], { rangeStart: '2026-04-01', rangeEnd: '2026-04-30' }),
    ]).result.pools[0];
    expect(r.notes).toContain('period-overbilled');
    expect(r).toMatchObject({ basis: 'service-dates', excessMinutes: 60, status: 'over-invoiced' });
  });

  it('gives identical results on identical input', () => {
    const acc = exceptionsAccount();
    const once = () => JSON.stringify(analyzeContinuity({ tasks: acc.tasks, settings: acc.settings, claims: none, earlier: acc.earlier }), (_k, v) => (v instanceof Set || v instanceof Map ? [...v] : v));
    expect(once()).toBe(once());
  });
});

describe('stored amounts in their own currency', () => {
  it('reads yen without inventing cents', async () => {
    const { storedToMinor, minorToStored } = await import('@/lib/billing/money');
    expect(storedToMinor(72000, 'JPY')).toBe(72000);
    expect(storedToMinor(72.5, 'USD')).toBe(7250);
    expect(minorToStored(72000, 'JPY')).toBe(72000);
    expect(minorToStored(7250, 'USD')).toBe(72.5);
  });
});

// ── Regressions from the Dec 17 review ─────────────────────────────────────
import { draftTotal, startDraft, validateDraft } from '@/lib/billing/draft';
import { groupByClient } from '@/lib/billing/projects';
import { readRange } from '@/lib/billing/work';

describe('review regression 1: a name-only earlier invoice never counts work twice', () => {
  it('BarnBuild with one invoice missing its client id stays at $800', () => {
    const stored = [
      storedInvoice('i1', 'INV-1', '2026-04-01T17:00:00Z', [hourlyLine('l1', 18)], { clientId: null, clientName: 'Alder Films' }),
      storedInvoice('i2', 'INV-2', '2026-07-20T17:00:00Z', [hourlyLine('l2', 14)]),
    ];
    const { project: p, result } = run(forty(), barn(), stored);
    expect(p('barn')).toMatchObject({ availableMinutes: 8 * H, amountMinor: 80_000 });
    expect(result.pools).toHaveLength(1);
  });

  it('a small project with one name-only and one id invoice stays at $400', () => {
    const tasks = weekly('s', 'barn', '2026-03-02', 4, 120).tasks; // 8h
    const stored = [
      storedInvoice('i1', 'INV-1', '2026-03-20T17:00:00Z', [hourlyLine('l1', 2)], { clientId: null, clientName: 'alder films ' }),
      storedInvoice('i2', 'INV-2', '2026-04-01T17:00:00Z', [hourlyLine('l2', 2)]),
    ];
    expect(run(tasks, barn(), stored).project('barn')).toMatchObject({ availableMinutes: 4 * H, amountMinor: 40_000 });
  });
});

describe('review regression 2: everything shown as available can be drafted, exactly', () => {
  const draftFor = (o: ReturnType<typeof summarizeProjects>, range = readRange(false, '', '')) => {
    const group = groupByClient(o.projects).find(g => g.amountMinor > 0)!;
    const draft = startDraft(group, t => t);
    return { draft, group, problems: validateDraft(draft, { projects: o.projects, range, historyLoaded: true }) };
  };
  const stored = [storedInvoice('i1', 'INV-1', '2026-07-01T17:00:00Z', [hourlyLine('l1', 32)])];
  const earlier = stored.map(normalizeEarlierInvoice);
  const ledger: Ledger = { work: [], charges: [], legacy: [] };

  it('BarnBuild: $800 shown, $800 drafted (4h earlier balance + 4h of July tasks)', () => {
    const o = summarizeProjects(forty(), barn(), ledger, { continuity: { invoices: earlier } });
    const { draft, group, problems } = draftFor(o);
    expect(group.amountMinor).toBe(80_000);
    expect(draftTotal(draft)).toBe(80_000);
    expect(draft.lines[0].opening).toEqual({ key: 'earlier:barn|USD', minutes: 4 * H });
    expect(draft.lines[0].sources.reduce((s, x) => s + x.minutes, 0)).toBe(4 * H);
    expect(problems).toEqual([]);
  });

  it('BarnBuild, July only: $400 shown, $400 drafted from July tasks, no earlier balance', () => {
    const range = readRange(true, '2026-07-01', '2026-07-31');
    const o = summarizeProjects(forty(), barn(), ledger, { range: range.kind === 'range' ? range.range : undefined, continuity: { invoices: earlier } });
    const { draft, group, problems } = draftFor(o, range);
    expect(group.amountMinor).toBe(40_000);
    expect(draftTotal(draft)).toBe(40_000);
    expect(draft.lines[0].opening).toBeUndefined();
    expect(problems).toEqual([]);
  });

  it('Mill and Pier: earlier balances with no newer tasks are drafted from their keys', () => {
    const acc = exceptionsAccount();
    const o = summarizeProjects(acc.tasks, acc.settings, ledger, { continuity: { invoices: acc.earlier } });
    const group = groupByClient(o.projects)[0];
    const draft = startDraft(group, t => t);
    const line = (tag: string) => draft.lines.find(l => l.projectTag === tag && l.kind === 'time')!;
    expect(line('mill')).toMatchObject({ minutes: 2 * H, opening: { key: 'earlier:mill|USD', minutes: 2 * H }, sources: [] });
    // 4h of Pier work; 3h on earlier invoices (one in EUR still billed these hours): 1h left.
    expect(line('pier')).toMatchObject({ minutes: 1 * H, opening: { key: 'earlier:pier|USD', minutes: 1 * H } });
    expect(validateDraft(draft, { projects: o.projects, range: readRange(false, '', ''), historyLoaded: true })).toEqual([]);
  });

  it('a draft reserving 2h of the balance leaves 6h; issuing counts once; discarding restores 8h', () => {
    const reserved = summarizeProjects(forty(), barn(), { ...ledger, openings: [{ invoiceId: 'd1', key: 'earlier:barn|USD', minutes: 2 * H, state: 'draft' }] }, { continuity: { invoices: earlier } });
    expect(reserved.projects[0]).toMatchObject({ availableMinutes: 6 * H, earlier: { reservedMinutes: 2 * H } });
    const issued = summarizeProjects(forty(), barn(), { ...ledger, openings: [{ invoiceId: 'i9', key: 'earlier:barn|USD', minutes: 2 * H, state: 'issued' }] }, { continuity: { invoices: earlier } });
    expect(issued.projects[0]).toMatchObject({ availableMinutes: 6 * H, earlier: { invoicedSinceMinutes: 2 * H } });
    expect(summarizeProjects(forty(), barn(), ledger, { continuity: { invoices: earlier } }).projects[0].availableMinutes).toBe(8 * H);
  });

  it('never drafts more of the balance than remains', () => {
    const o = summarizeProjects(forty(), barn(), ledger, { continuity: { invoices: earlier } });
    const { draft } = draftFor(o);
    const greedy = { ...draft, lines: draft.lines.map(l => ({ ...l, minutes: l.minutes + 60, opening: { key: l.opening!.key, minutes: l.opening!.minutes + 60 } })) };
    expect(validateDraft(greedy, { projects: o.projects, range: readRange(false, '', ''), historyLoaded: true }).map(p => p.message))
      .toContain('More of the earlier balance than remains. It may already be on another invoice.');
  });
});

describe('review regression 3: uncertain fee matches ask first', () => {
  const studio = (items: ProjectSettings['flatItems']) => [project('studio', { rateType: 'flat', flatItems: items })];
  const march = [storedInvoice('i1', 'INV-1', '2026-03-15T17:00:00Z', [flatLine('l1', 500, 'studio', 'Deposit')])];

  it('a deposit marked ready in May is not assumed to be March’s deposit', () => {
    const { project: p, result } = run([], studio([{ id: 'dep', description: 'Deposit', amount: 500, quantity: 1, readyAt: '2026-05-03T00:00:00Z' }]), march);
    expect(result.fees[0]).toMatchObject({ status: 'question', chargeId: null });
    expect(result.questions[0]).toMatchObject({ kind: 'was-charge', heldMinor: 50_000 });
    expect(result.questions[0].reason).toMatch(/marked ready later, on May 3, 2026/);
    expect(p('studio')).toMatchObject({ amountMinor: 0, heldFeeMinor: 50_000 });
  });

  it('a deposit now $600 asks before making $600 available', () => {
    const { project: p, result } = run([], studio([{ id: 'dep', description: 'Deposit', amount: 600, quantity: 1 }]), march);
    expect(result.questions[0].reason).toMatch(/billed \$500 for Deposit\. Deposit is \$600 now/);
    expect(p('studio')).toMatchObject({ amountMinor: 0, heldFeeMinor: 60_000 });
    const yes = run([], studio([{ id: 'dep', description: 'Deposit', amount: 600, quantity: 1 }]), march, { answers: [{ questionId: 'fee:l1', choice: 'dep' }] });
    expect(yes.project('studio').amountMinor).toBe(0);
    const no = run([], studio([{ id: 'dep', description: 'Deposit', amount: 600, quantity: 1 }]), march, { answers: [{ questionId: 'fee:l1', choice: 'none' }] });
    expect(no.project('studio').amountMinor).toBe(60_000);
    expect(no.result.answered).toMatchObject([{ id: 'fee:l1', choiceLabel: 'Still to invoice' }]);
  });

  it('an untouched, uninvoiced fee stays available with no question', () => {
    const { project: p, result } = run([], studio([
      { id: 'dep', description: 'Deposit', amount: 500, quantity: 1, readyAt: '2026-03-01T00:00:00Z' },
      { id: 'bal', description: 'Balance', amount: 700, quantity: 1, readyAt: '2026-04-01T00:00:00Z' },
    ]), march);
    expect(result.questions).toEqual([]);
    expect(p('studio').amountMinor).toBe(70_000);
  });

  it('explains a time question before asking it, with the tasks behind it', () => {
    const acc = exceptionsAccount();
    const q = analyzeContinuity({ tasks: acc.tasks, settings: acc.settings, claims: none, earlier: acc.earlier }).questions.find(x => x.kind === 'still-billable')!;
    expect(q.reason).toBe('2 tasks have no recorded duration and were counted as 30m each, so this part of the balance is an estimate.');
    expect(q.evidence!.map(e => e.taskId)).toEqual(['mill-est', 'mill-est-2']);
  });
});

describe('legacy flat fees: straightforward conversion', () => {
  const studio = (items: ProjectSettings['flatItems']) => [project('studio', { rateType: 'flat', flatItems: items })];
  const day = '2026-03-15T17:00:00Z';

  it('recognizes an older project prefix and treats logged hours as time, not fee quantity', () => {
    const old = { ...flatLine('l1', 500, 'studio', 'Old name | Tripod'), hours: 8, rate: 500 };
    const stored = [storedInvoice('i1', 'INV-1', day, [old])];
    const line = normalizeEarlierInvoice(stored[0]).lines[0];
    expect(line).toMatchObject({ quantity: 1, quantityReliable: false, trackedHours: 8, amountMinor: 50_000 });
    const { project: p, result } = run([], studio([
      { id: 'tripod', description: 'Tripod', amount: 500, quantity: 1 },
      { id: 'new', description: 'New charge', amount: 200, quantity: 1 },
    ]), stored);
    expect(result.questions).toEqual([]);
    expect(result.fees[0]).toMatchObject({ status: 'matched', chargeId: 'tripod', quantity: 1 });
    expect(p('studio').amountMinor).toBe(20_000);
  });

  it('uses the project tag and exact total for a renamed undated fee, without asking', () => {
    const invoice = storedInvoice('i1', 'INV-1', day, [flatLine('l1', 500, 'studio', 'Shoot')]);
    const { result, project: p } = run([], studio([{ id: 'old', description: 'DP + equipment', amount: 500, quantity: 1 }]), [invoice]);
    expect(result.questions).toEqual([]);
    expect(result.fees[0]).toMatchObject({ status: 'matched', chargeId: 'old' });
    expect(p('studio')).toMatchObject({ amountMinor: 0, heldFeeMinor: 0 });
  });

  it('reconciles a paid combined fee against its separately configured legacy charges', () => {
    const items = [
      { id: 'dp', description: 'Studio | DP', amount: 1000, quantity: 1 },
      { id: 'gear', description: 'Studio| Gear Rental', amount: 200, quantity: 1 },
      { id: 'new', description: 'Later work', amount: 500, quantity: 1, readyAt: '2026-06-01' },
      { id: 'future', description: 'Upcoming', amount: 300, quantity: 1, readyAt: null },
    ];
    const invoice = storedInvoice('i1', 'INV-1', day, [flatLine('l1', 1200, 'studio', 'DP + Gear')], { status: 'paid' });
    const { project: p, result } = run([], studio(items), [invoice]);
    expect(result.questions).toEqual([]);
    expect(result.chargeBilled.get('dp')).toBe(1);
    expect(result.chargeBilled.get('gear')).toBe(1);
    expect(p('studio')).toMatchObject({ amountMinor: 50_000, waitingMinor: 30_000, heldFeeMinor: 0 });
    expect(p('studio').charges.filter(c => ['dp', 'gear'].includes(c.id)).every(c => c.remaining === 0)).toBe(true);
  });

  it('automatically covers a full set of repeated legacy charges without guessing a line assignment', () => {
    const items = Array.from({length: 14}, (_, i) => ({ id: `c${i}`, description: 'Deposit', amount: 500, quantity: 1 }));
    const lines = Array.from({length: 14}, (_, i) => flatLine(`l${i}`, 500, 'studio', 'Deposit'));
    const { result, project: p } = run([], studio(items), [storedInvoice('i1', 'INV-1', day, lines)]);
    expect(result.questions).toHaveLength(0);
    expect(result.chargeBilled.size).toBe(14);
    expect(p('studio')).toMatchObject({ amountMinor: 0, heldFeeMinor: 0 });
  });

  it('matches the only remaining old fee with the same price even when other legacy charges remain', () => {
    const invoice = storedInvoice('i1', 'INV-1', day, [flatLine('l1', 500, 'studio', 'Shoot')]);
    const { result, project: p } = run([], studio([
      { id: 'dp', description: 'Production', amount: 500, quantity: 1 },
      { id: 'new', description: 'Delivery', amount: 800, quantity: 1 },
    ]), [invoice]);
    expect(result.questions).toEqual([]);
    expect(result.fees[0]).toMatchObject({ status: 'matched', chargeId: 'dp' });
    expect(p('studio').amountMinor).toBe(80_000);
  });

  it('still asks for a dated charge with a different description and the same price', () => {
    const invoice = storedInvoice('i1', 'INV-1', day, [flatLine('l1', 500, 'studio', 'Editing')]);
    const { result, project: p } = run([], studio([{ id: 'new', description: 'Equipment', amount: 500, quantity: 1, readyAt: '2026-03-02' }]), [invoice]);
    expect(result.fees[0].status).toBe('question');
    expect(p('studio')).toMatchObject({ amountMinor: 0, heldFeeMinor: 50_000 });
  });

  it('does not match a combined legacy total across currencies or clients', () => {
    const items = [
      { id: 'dp', description: 'DP', amount: 1000 },
      { id: 'gear', description: 'Gear', amount: 200 },
    ];
    for (const identity of [{ currency: 'EUR' }, { clientId: 'other', clientName: 'Other' }]) {
      const invoice = storedInvoice('i1', 'INV-1', day, [flatLine('l1', 1200, 'studio', 'DP + Gear')], identity);
      const { result } = run([], studio(items), [invoice]);
      expect(result.chargeBilled.size).toBe(0);
    }
  });

  it('holds two uncertain units of one repriced charge, not just one', () => {
    const lines = [flatLine('l1', 200, 'studio', 'Tripod'), flatLine('l2', 200, 'studio', 'Tripod')];
    const { result, project: p } = run([], studio([{ id: 'tripod', description: 'Tripod', amount: 250, quantity: 2 }]), [storedInvoice('i1', 'INV-1', day, lines)]);
    expect(result.questions).toHaveLength(2);
    expect(p('studio')).toMatchObject({ amountMinor: 0, heldFeeMinor: 50_000 });
  });
});
