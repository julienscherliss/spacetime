import { describe, expect, it } from 'vitest';
import {
  attribute, blankManualLine, draftTotal, eligibleWork, flatTotalMinor, formatMinor, groupByClient,
  hourlyAmount, isSupportedCurrency, lineAmount, parseMoney, projectLines, quantityText, readRange, splitLine,
  splitMinor, startDraft, summarizeProjects, validateDraft, workMinutes,
  type Ledger, type ProjectSettings, type WorkTask,
} from '@/lib/billing';
import { ALDER_ID, FIELD_ID, FIELD_TOTAL, REFERENCE_TOTAL, billingSettings, billingTasks } from '@/sample/billingFixture';

const empty: Ledger = { work: [], charges: [], legacy: [] };
const label = (tag: string) => tag;

const settings = (tagValue: string, patch: Partial<ProjectSettings> = {}): ProjectSettings => ({
  id: `s-${tagValue}`, tagValue, billable: true, parentOnly: false, rateType: 'hourly', hourlyRate: 100,
  flatRate: 0, flatItems: [], clientName: 'Client', clientId: 'c1', currency: 'USD', ...patch,
});
const done = (id: string, category: string, duration: number | undefined, date = '2026-12-10', patch: Partial<WorkTask> = {}): WorkTask =>
  ({ id, date, duration, completed: true, category, ...patch });

function overview(tasks: WorkTask[], s: ProjectSettings[], ledger = empty, range?: { start: string; end: string }) {
  return summarizeProjects(tasks, s, ledger, { range });
}

describe('reference project: Alder Films · Coast', () => {
  const { projects } = overview(billingTasks, billingSettings);
  const groups = groupByClient(projects);
  const alder = groups.find(g => g.clientId === ALDER_ID)!;

  it('totals $2,750 from four lines, with the shoot billed as two days', () => {
    expect(alder.amountMinor).toBe(REFERENCE_TOTAL);
    const draft = startDraft(alder, label);
    expect(draftTotal(draft)).toBe(REFERENCE_TOTAL);
    const rows = draft.lines.map(l => [l.description, quantityText(l), lineAmount(l)]);
    expect(rows).toEqual(expect.arrayContaining([
      ['Cinematography', '2 days', 150_000],
      ['coast/prep', '4 hours', 30_000],
      ['Equipment rental', '1 rental', 45_000],
      ['Color grade', '1 day', 50_000],
    ]));
    expect(draft.lines).toHaveLength(4);
  });

  it('keeps the 16 shoot hours as project time, never as an hourly charge', () => {
    const coast = projects.find(p => p.tag === 'coast')!;
    expect(coast.completedMinutes).toBe(960 + 360);
    expect(coast.amountMinor).toBe(245_000);
  });

  it('keeps the second client separate', () => {
    const field = groups.find(g => g.clientId === FIELD_ID)!;
    expect(field.amountMinor).toBe(FIELD_TOTAL);
    expect(startDraft(alder, label).lines.every(l => l.projectTag?.startsWith('coast'))).toBe(true);
  });

  it('starts each draft fresh with only the requested projects', () => {
    const a = startDraft(alder, label, ['coast/prep']);
    const b = startDraft(alder, label, ['coast/prep']);
    expect(a.id).not.toBe(b.id);
    expect(a.lines.map(l => l.id)).not.toEqual(b.lines.map(l => l.id));
    expect(a.lines).toHaveLength(1);
    expect(a.lines[0].description).toBe('coast/prep');
  });
});

describe('work is attributed exactly once', () => {
  it('nested billable tags: overview and draft both show $300', () => {
    const s = [settings('film'), settings('film/edit')];
    const tasks = [done('a', 'film', 60), done('b', 'film/edit', 120)];
    const { projects } = overview(tasks, s);
    expect(projects.find(p => p.tag === 'film')!.availableMinutes).toBe(60);
    expect(projects.find(p => p.tag === 'film/edit')!.availableMinutes).toBe(120);
    const [group] = groupByClient(projects);
    expect(group.amountMinor).toBe(30_000);
    expect(draftTotal(startDraft(group, label))).toBe(30_000);
  });

  it('walks leaf to root, honours opt-outs and treats parent-only tags as containers', () => {
    const s = [
      settings('a'), settings('a/b', { billable: false }), settings('a/d', { rateType: 'flat', flatItems: [] }),
      settings('p', { billable: false, parentOnly: true }), settings('p/x', { hourlyRate: 50 }),
    ];
    const byTag = new Map(s.map(x => [x.tagValue, x]));
    expect(attribute('a/c/deep', byTag)).toMatchObject({ kind: 'project', project: { tagValue: 'a' } });
    expect(attribute('a/b/c', byTag)).toEqual({ kind: 'none' });
    expect(attribute('p/x/y', byTag)).toMatchObject({ kind: 'project', project: { tagValue: 'p/x' } });
    expect(attribute('p/y/z', byTag)).toMatchObject({ kind: 'review', tag: 'p/y' });
    // Work on the container itself is not billable and needs no review.
    expect(attribute('p', byTag)).toEqual({ kind: 'none' });
    const result = overview([done('1', 'p/y/z', 60), done('2', 'a/b', 60), done('3', 'a/d', 60)], s);
    // No invoice history given: all of it is newer work.
    expect(result.review).toEqual([{ tag: 'p/y', anchorTag: 'p', minutes: 60, newerMinutes: 60 }]);
    expect(result.projects.find(p => p.tag === 'p')).toBeUndefined();
    // A flat subtag never inherits its parent's charges.
    expect(result.projects.find(p => p.tag === 'a/d')!.amountMinor).toBe(0);
    expect(result.projects.find(p => p.tag === 'a')!.availableMinutes).toBe(0);
  });

  it('counts group children, not their container, and each recurring occurrence once', () => {
    const tasks: WorkTask[] = [
      done('group', 'film', 120, '2026-12-10', { type: 'group' }),
      done('child-1', 'film', 60, '2026-12-10', { groupId: 'group' }),
      done('child-2', 'film', 60, '2026-12-10', { groupId: 'group' }),
      done('series-1', 'film', 30, '2026-12-01'), done('series-2', 'film', 30, '2026-12-08'),
      done('series-2', 'film', 30, '2026-12-08'), // a duplicate row must not count twice
    ];
    expect(eligibleWork(tasks).map(w => w.taskId)).toEqual(['child-1', 'child-2', 'series-1', 'series-2']);
  });

  it('keeps explicit zero, uses 30 only when duration is missing, and skips unfinished or deleted work', () => {
    expect(workMinutes({ duration: 0 })).toBe(0);
    expect(workMinutes({ duration: 15 })).toBe(15);
    expect(workMinutes({ duration: undefined })).toBe(30);
    const tasks: WorkTask[] = [
      done('continued-after-1', 'film', 0), done('continued-after-13', 'film', 15),
      done('open', 'film', 60, '2026-12-10', { completed: false }),
      done('deleted', 'film', 60, '2026-12-10', { archiveReason: 'deleted' }),
      done('limbo', 'film', 60, '2026-12-10', { inWaitingRoom: true }),
    ];
    const { projects } = overview(tasks, [settings('film')]);
    expect(projects[0].availableMinutes).toBe(15);
  });
});

describe('period accounting and allocations', () => {
  const s = [settings('film')];
  const nov = [1, 2, 3, 4].map(i => done(`nov-${i}`, 'film', 60, `2026-11-0${i}`));
  const dec = [1, 2, 3].map(i => done(`dec-${i}`, 'film', 60, `2026-12-0${i}`));

  it('four hours billed in November do not hide three new hours in December', () => {
    const ledger: Ledger = { ...empty, work: nov.map(t => ({ invoiceId: 'inv-nov', taskId: t.id, minutes: 60, state: 'issued' as const })) };
    expect(overview([...nov, ...dec], s, ledger).projects[0].availableMinutes).toBe(180);
  });

  it('a December filter subtracts December billing and never resets history', () => {
    const five = [1, 2, 3, 4, 5].map(i => done(`d${i}`, 'film', 60, `2026-12-1${i}`));
    const ledger: Ledger = { ...empty, work: [{ invoiceId: 'inv-jan', taskId: 'd1', minutes: 60, state: 'issued' }, { invoiceId: 'inv-jan', taskId: 'd2', minutes: 60, state: 'issued' }] };
    const result = overview([...nov, ...five], s, ledger, { start: '2026-12-01', end: '2026-12-31' });
    expect(result.projects[0].availableMinutes).toBe(180);
  });

  it('bills 90 of 120 minutes, reserves and releases the remaining 30 exactly', () => {
    const t = [done('long', 'film', 120)];
    const issued: Ledger = { ...empty, work: [{ invoiceId: 'inv-1', taskId: 'long', minutes: 90, state: 'issued' }] };
    expect(overview(t, s, issued).projects[0].availableMinutes).toBe(30);
    const reserved: Ledger = { ...issued, work: [...issued.work, { invoiceId: 'draft-1', taskId: 'long', minutes: 30, state: 'draft' }] };
    expect(overview(t, s, reserved).projects[0].availableMinutes).toBe(0);
    expect(summarizeProjects(t, s, reserved, { excludeInvoiceId: 'draft-1' }).projects[0].availableMinutes).toBe(30);
    // Discarding the draft removes its reservation.
    expect(overview(t, s, issued).projects[0].availableMinutes).toBe(30);
  });

  it('flags work whose billed minutes now exceed its duration instead of inventing a balance', () => {
    const ledger: Ledger = { ...empty, work: [{ invoiceId: 'inv', taskId: 'x', minutes: 120, state: 'issued' }] };
    const p = overview([done('x', 'film', 60)], s, ledger).projects[0];
    expect(p.availableMinutes).toBe(0);
    expect(p.issues).toContainEqual({ kind: 'over-allocated', taskIds: ['x'] });
  });

  it('older tag-level invoices cover earlier work without guessing which tasks', () => {
    const covered: Ledger = { ...empty, legacy: [{ id: 'old', invoiceNumber: 'INV-2026-001', issuedAt: '2026-11-30T12:00:00Z', status: 'paid',
      items: [{ tagValue: 'film', rateType: 'hourly', hours: 4, amount: 400 }] }] };
    const p = overview([...nov, ...dec], s, covered).projects[0];
    expect(p.availableMinutes).toBe(180);
    expect(p.issues).toEqual([]);
  });

  it('holds earlier work for review when an older invoice covers only part of it', () => {
    const partial: Ledger = { ...empty, legacy: [{ id: 'old', invoiceNumber: 'INV-2026-001', issuedAt: '2026-11-30T12:00:00Z', status: 'invoiced',
      items: [{ tagValue: 'film', rateType: 'hourly', hours: 2, amount: 200 }] }] };
    const p = overview([...nov, ...dec], s, partial).projects[0];
    expect(p.availableMinutes).toBe(180);
    expect(p.heldMinutes).toBe(240);
    expect(p.issues).toContainEqual({ kind: 'legacy-review', minutes: 240, coveredMinutes: 120, invoiceNumbers: ['INV-2026-001'] });
  });
});

describe('fixed charges and quantities', () => {
  const flat = settings('shoot', { rateType: 'flat', flatItems: [{ description: 'Shoot day', amount: 750, quantity: 2, unit: 'day' }] });

  it('2 × $750 is $1,500 on every surface', () => {
    expect(flatTotalMinor(flat)).toBe(150_000);
    const { projects } = overview([], [flat]);
    expect(projects[0].amountMinor).toBe(150_000);
    const draft = startDraft(groupByClient(projects)[0], label);
    expect(draft.lines[0]).toMatchObject({ quantity: 2, rateMinor: 75_000 });
    expect(draftTotal(draft)).toBe(150_000);
  });

  it('a blank row adds nothing and a typed zero stays zero', () => {
    const withBlank = { ...flat, flatItems: [...flat.flatItems, { description: '', amount: 0, quantity: 0 }] };
    expect(flatTotalMinor(withBlank)).toBe(150_000);
    const zeroQty = { ...flat, flatItems: [{ description: 'Second unit', amount: 750, quantity: 0 }] };
    expect(flatTotalMinor(zeroQty)).toBe(0);
    const draft = startDraft(groupByClient(overview([], [flat]).projects)[0], label);
    draft.lines.push(blankManualLine(75_000));
    expect(draftTotal(draft)).toBe(150_000);
  });

  it('does not bill the same fixed charge twice', () => {
    const ledger: Ledger = { ...empty, charges: [{ invoiceId: 'inv', chargeId: 's-shoot:charge:0', quantity: 2, state: 'issued' }] };
    expect(overview([], [flat], ledger).projects[0].amountMinor).toBe(0);
  });
});

describe('currency and rounding', () => {
  it('rounds once per line: 20 minutes at $100/h is $33.33', () => {
    expect(hourlyAmount(10_000, 20)).toBe(3_333);
    expect(formatMinor(3_333, 'USD')).toBe('$33.33');
  });

  it('splitting a line for descriptions keeps the total', () => {
    const { projects } = overview([done('t', 'film', 20)], [settings('film')]);
    const draft = startDraft(groupByClient(projects)[0], label);
    const [a, b] = splitLine(draft.lines[0]);
    expect(lineAmount(a) + lineAmount(b)).toBe(3_333);
    expect(a.minutes + b.minutes).toBe(20);
    expect(splitMinor(100, [1, 1, 1])).toEqual([34, 33, 33]);
  });

  it('parses amounts strictly and rejects precision the database cannot store', () => {
    expect(parseMoney('1,500.50', 'USD')).toEqual({ ok: true, minor: 150_050 });
    expect(parseMoney('1.005', 'USD').ok).toBe(false);
    expect(parseMoney('-5', 'USD').ok).toBe(false);
    expect(parseMoney('12', 'JPY')).toEqual({ ok: true, minor: 12 });
    expect(isSupportedCurrency('CAD')).toBe(true);
    expect(isSupportedCurrency('KWD')).toBe(false);
  });

  it('keeps USD and EUR work in separate groups', () => {
    const s = [settings('us'), settings('eu', { currency: 'EUR' })];
    const groups = groupByClient(overview([done('1', 'us', 60), done('2', 'eu', 60)], s).projects);
    expect(groups.map(g => g.currency).sort()).toEqual(['EUR', 'USD']);
  });
});

describe('issuing rules', () => {
  const s = [settings('us', { clientId: 'c1' }), settings('eu', { clientId: 'c1', currency: 'EUR' }), settings('other', { clientId: 'c2', clientName: 'Other' })];
  const tasks = [done('1', 'us', 60), done('2', 'eu', 60), done('3', 'other', 60)];
  const { projects } = overview(tasks, s);
  const groups = groupByClient(projects);
  const ctx = { projects, range: readRange(false, '', ''), historyLoaded: true };

  it('rejects lines from another client or currency', () => {
    const usd = groups.find(g => g.clientId === 'c1' && g.currency === 'USD')!;
    const draft = startDraft(usd, label);
    expect(validateDraft(draft, ctx)).toEqual([]);
    const other = startDraft(groups.find(g => g.clientId === 'c2')!, label).lines[0];
    const eur = startDraft(groups.find(g => g.currency === 'EUR')!, label).lines[0];
    const mixed = { ...draft, lines: [...draft.lines, other, eur] };
    const messages = validateDraft(mixed, ctx).map(p => p.message);
    expect(messages.some(m => m.includes('another client'))).toBe(true);
    expect(messages.some(m => m.includes('EUR'))).toBe(true);
  });

  it('blocks issue while history is missing or the date range is half entered', () => {
    const draft = startDraft(groups[0], label);
    expect(validateDraft(draft, { ...ctx, historyLoaded: false })[0].message).toMatch(/did not load/);
    expect(readRange(true, '2026-12-01', '')).toMatchObject({ kind: 'incomplete' });
    expect(readRange(true, '2026-12-05', '2026-12-01')).toMatchObject({ kind: 'incomplete' });
    expect(validateDraft(draft, { ...ctx, range: readRange(true, '2026-12-01', '') }).length).toBeGreaterThan(0);
  });

  it('requires a rate or an explicit zero for time', () => {
    const free = [settings('pro-bono', { hourlyRate: 0 })];
    const o = overview([done('1', 'pro-bono', 60)], free);
    expect(o.projects[0].issues).toContainEqual({ kind: 'missing-rate' });
    const draft = startDraft(groupByClient(o.projects)[0], label);
    const c = { projects: o.projects, range: readRange(false, '', ''), historyLoaded: true };
    expect(validateDraft(draft, c).some(p => p.message.includes('hourly rate'))).toBe(true);
    draft.lines[0].zeroRateConfirmed = true;
    expect(validateDraft(draft, c)).toEqual([]);
  });

  it('refuses to bill more minutes than remain', () => {
    const draft = startDraft(groups.find(g => g.currency === 'USD' && g.clientId === 'c1')!, label);
    const doubled = { ...draft, lines: [...draft.lines, { ...draft.lines[0], id: 'copy' }] };
    expect(validateDraft(doubled, ctx).some(p => p.message.includes('already been billed'))).toBe(true);
  });
});

describe('projects in Billing', () => {
  it('reads tags as fixed fee, hourly, included or non-billable', async () => {
    const { arrangementOf } = await import('@/lib/billing');
    expect(arrangementOf('coast', billingSettings).kind).toBe('fixed');
    expect(arrangementOf('coast/prep', billingSettings).kind).toBe('hourly');
    expect(arrangementOf('coast/shoot', billingSettings)).toMatchObject({ kind: 'included', owner: { tagValue: 'coast' } });
    expect(arrangementOf('other', billingSettings).kind).toBe('none');
    const optOut = [...billingSettings, settings('coast/bts', { billable: false })];
    expect(arrangementOf('coast/bts', optOut).kind).toBe('none');
  });

  it('every editor totals Coast at $2,450: quantity × price', async () => {
    const { flatItemsTotal } = await import('@/store/billingStore');
    expect(flatItemsTotal(billingSettings[0].flatItems)).toBe(2450);
  });
});

describe('fixed fees are unbilled once marked ready to invoice', () => {
  const fee = (readyAt: string | null | undefined) => settings('prod', {
    rateType: 'flat', hourlyRate: 0, flatRate: 5000, clientId: 'c1',
    flatItems: [
      { id: 'dep', description: 'Deposit', amount: 2500, quantity: 1, unit: 'fee', ...(readyAt === undefined ? {} : { readyAt }) },
      { id: 'bal', description: 'Balance', amount: 2500, quantity: 1, unit: 'fee', readyAt: null },
    ],
  });
  const work = [done('t1', 'prod', 600)];

  it('counts nothing while the fee is only booked, however much work is done', () => {
    const p = overview(work, [fee(null)]).projects[0];
    expect(p.amountMinor).toBe(0);
    expect(p.waitingMinor).toBe(500_000);
    expect(projectLines(p, 'Prod')).toEqual([]);
  });

  it('counts the part marked ready, for a deposit or milestone', () => {
    const p = overview(work, [fee('2026-12-15')]).projects[0];
    expect(p.amountMinor).toBe(250_000);
    expect(p.waitingMinor).toBe(250_000);
  });

  it('keeps older charges, saved before this existed, ready as they were', () => {
    expect(overview(work, [fee(undefined)]).projects[0].amountMinor).toBe(250_000);
  });
});

describe('a project can mix fixed charges and hourly time', () => {
  const rental = { id: 'gear', description: 'Gear rental', amount: 450, quantity: 1, unit: 'rental', readyAt: '2026-12-15' };
  const work = [done('t1', 'mixed', 120), done('t2', 'mixed/color', 60)];
  const mixed = [
    settings('mixed', { rateType: 'hourly', hourlyRate: 75, clientId: 'c1', flatItems: [rental] }),
    settings('mixed/color', { rateType: 'hourly', hourlyRate: 90, clientId: 'c1' }),
  ];

  it('adds the project time, the ready charge and the subtag rate, each minute once', () => {
    const { projects } = overview(work, mixed);
    const own = projects.find(p => p.tag === 'mixed')!;
    expect(own.amountMinor).toBe(15_000 + 45_000);
    expect(projects.find(p => p.tag === 'mixed/color')!.amountMinor).toBe(9_000);
    expect(projectLines(own, 'Mixed').map(l => [l.kind, l.description])).toEqual([['time', 'Mixed'], ['charge', 'Gear rental']]);
  });

  it('ignores items an hourly row kept from an old type switch', () => {
    const stale = [settings('old', { rateType: 'hourly', hourlyRate: 50, clientId: 'c1', flatItems: [{ id: 'x', description: 'Old fee', amount: 900, quantity: 1 }] })];
    const p = overview([done('t3', 'old', 60)], stale).projects[0];
    expect(p.charges).toEqual([]);
    expect(p.amountMinor).toBe(5_000);
  });
});

describe('Decide later projects', () => {
  const later = settings('winter', { rateType: 'flat', hourlyRate: 0, flatRate: 0, flatItems: [], clientId: 'c1' });
  it('ask for a price once work exists, and bill nothing until then', () => {
    expect(overview([], [later]).projects[0].issues).toEqual([]);
    const p = overview([done('w1', 'winter', 90)], [later]).projects[0];
    expect(p.amountMinor).toBe(0);
    expect(p.issues).toEqual([{ kind: 'needs-price', minutes: 90 }]);
  });
});
