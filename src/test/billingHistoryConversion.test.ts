import { describe, expect, it } from 'vitest';
import { normalizeEarlierInvoice } from '@/lib/billing/earlier';
import { summarizeProjects } from '@/lib/billing/projects';
import { weekly } from '@/sample/continuityCases';
import { hourlyLine, project, storedInvoice, task } from '@/sample/earlierInvoicesCases';

/*
 * Conversion of an existing account's history (Dec 17 real-account review).
 * Figures are the reviewer's; names and ids are synthetic.
 */
const H = 60;
const hm = (h: number, m: number) => h * H + m;

describe('a project that changed clients keeps its billing history', () => {
  // 340h 35m of work; 100h 35m invoiced to the previous client, 146h 15m to the current one, at $30/h.
  const tasks = [...weekly('bb', 'barn', '2024-01-01', 136, 150).tasks, task('bb-last', '2026-08-20', 'barn', 35)];
  const settings = [project('barn', { hourlyRate: 30 })]; // current client: Alder Films (c-alder)
  const stored = [
    storedInvoice('prev', 'INV-0101', '2025-06-02T17:00:00Z', [hourlyLine('prev-1', 6035 / 60, 'barn', 30)], { clientId: 'c-harbor', clientName: 'Harbor Partners', status: 'paid' }),
    storedInvoice('curr', 'INV-0207', '2026-09-01T17:00:00Z', [hourlyLine('curr-1', 146.25, 'barn', 30)], { status: 'paid' }),
  ];
  const run = () => summarizeProjects(tasks, settings, { work: [], charges: [], legacy: [] }, { continuity: { invoices: stored.map(normalizeEarlierInvoice) } });

  it('both earlier invoices count: 246h 50m invoiced, 93h 45m and $2,812.50 left, as before the redesign', () => {
    const o = run();
    const barn = o.projects.find(p => p.tag === 'barn')!;
    expect(barn.completedMinutes).toBe(hm(340, 35));
    expect(barn.earlier).toMatchObject({ previouslyInvoicedMinutes: hm(246, 50), availableMinutes: hm(93, 45) });
    expect(barn).toMatchObject({ availableMinutes: hm(93, 45), amountMinor: 281_250 });
    expect(barn.amountMinor === 583_000).toBe(false); // the double-billed figure
  });

  it('records who each earlier invoice went to and asks nothing', () => {
    const o = run();
    const pool = o.continuity!.pools.find(p => p.projectTag === 'barn')!;
    expect(pool.invoicedClients.map(c => c.name)).toEqual(['Harbor Partners', 'Alder Films']);
    expect(pool.notes).toContain('clients-changed');
    expect(o.continuity!.questions).toEqual([]);
  });

  it('leaves the original invoices exactly as recorded', () => {
    const before = JSON.stringify(stored);
    run();
    expect(JSON.stringify(stored)).toBe(before);
  });
});

// ── Clients and grouping folders from history ──────────────────────────────
import { inferredClients, invoicedThrough, withHistoryClients } from '@/lib/billing/history';
import { billingDisplay } from '@/lib/billing/labels';

const clients = [{ id: 'c-alder', name: 'Alder Films' }, { id: 'c-harbor', name: 'Harbor Partners' }];
const inv = (client: { clientId: string | null; clientName: string }, tag: string, status = 'paid', issuedAt = '2026-04-30T17:00:00Z') =>
  ({ ...client, status, issuedAt, items: [{ tagValue: tag, rateType: 'hourly', hours: 2 }] });

describe('a project saved without a client', () => {
  const settings = [project('trailer', { clientId: null, clientName: '' }), project('barn')];

  it('takes the one client its earlier invoices went to, by id or by name', () => {
    const found = inferredClients(settings, [
      inv({ clientId: 'c-alder', clientName: 'Alder Films' }, 'trailer'),
      inv({ clientId: null, clientName: ' alder films' }, 'trailer/edit'),
    ], clients);
    expect([...found.entries()].map(([id, c]) => `${id}:${c.name}`)).toEqual([`${settings[0].id}:Alder Films`]);
    const out = withHistoryClients(settings, [inv({ clientId: 'c-alder', clientName: 'Alder Films' }, 'trailer')], clients);
    expect(out[0]).toMatchObject({ clientId: 'c-alder', clientName: 'Alder Films' });
    expect(out[1]).toBe(settings[1]); // a saved client is never touched
  });

  it('stays without one when history names two clients, or one it cannot identify', () => {
    expect(inferredClients(settings, [
      inv({ clientId: 'c-alder', clientName: 'Alder Films' }, 'trailer'),
      inv({ clientId: 'c-harbor', clientName: 'Harbor Partners' }, 'trailer'),
    ], clients).size).toBe(0);
    expect(inferredClients(settings, [inv({ clientId: null, clientName: '' }, 'trailer')], clients).size).toBe(0);
    expect(inferredClients(settings, [inv({ clientId: 'c-alder', clientName: 'Alder Films' }, 'trailer', 'void')], clients).size).toBe(0);
  });
});

describe('a client named on earlier invoices but never saved as a client', () => {
  it('is still the project\'s client, by name', () => {
    const settings = [project('prelight', { clientId: null, clientName: '' })];
    const out = withHistoryClients(settings, [inv({ clientId: null, clientName: 'Gritworks' }, 'prelight')], clients);
    expect(out[0]).toMatchObject({ clientId: null, clientName: 'Gritworks' });
    // A deleted client record still has its name on the invoice.
    const gone = withHistoryClients(settings, [inv({ clientId: 'c-deleted', clientName: 'Gritworks' }, 'prelight')], clients);
    expect(gone[0]).toMatchObject({ clientId: null, clientName: 'Gritworks' });
    // Two different names: left without a client.
    expect(inferredClients(settings, [inv({ clientId: null, clientName: 'Gritworks' }, 'prelight'), inv({ clientId: null, clientName: 'Other' }, 'prelight')], clients).size).toBe(0);
  });
});

describe('work under a grouping folder', () => {
  const settings = [{ ...project('projects'), billable: false, parentOnly: true }];
  const tasks = [task('a1', '2026-03-02', 'projects/affirma', 120), task('a2', '2026-04-20', 'projects/affirma', 60), task('a3', '2026-06-01', 'projects/affirma', 90),
    task('n1', '2026-05-01', 'projects/new-thing', 45)];
  const through = invoicedThrough([inv({ clientId: 'c-alder', clientName: 'Alder Films' }, 'projects/affirma', 'paid', '2026-04-30T17:00:00Z')]);
  const o = summarizeProjects(tasks, settings, { work: [], charges: [], legacy: [] }, { continuity: { invoices: [] }, invoicedThrough: through });

  it('is history up to its last invoice; only newer work can be waiting for a price', () => {
    const affirma = o.review.find(r => r.tag === 'projects/affirma')!;
    expect(affirma).toMatchObject({ minutes: 270, invoicedThrough: '2026-04-30', newerMinutes: 90 });
    expect(o.review.find(r => r.tag === 'projects/new-thing')).toMatchObject({ invoicedThrough: null, newerMinutes: 45 });
  });

  it('reads without the folder name', () => {
    const ctx = { categories: [{ value: 'projects', label: 'Projects' }, { value: 'projects/affirma', label: 'Affirma' }], projectTags: [], containers: ['projects'] };
    expect(billingDisplay('projects/affirma', ctx).path).toBe('Affirma');
    expect(billingDisplay('projects/affirma', { ...ctx, containers: [] }).path).toBe('Projects / Affirma');
  });
});

// ── Fixed fees: money matches only in the same currency ────────────────────
import { flatLine } from '@/sample/earlierInvoicesCases';

describe('an earlier fee only covers a charge in the same currency, for the same client', () => {
  const settings = [project('coast', { rateType: 'flat', flatItems: [{ id: 'ch-dep', description: 'Deposit', amount: 500, quantity: 1, readyAt: '2026-02-01T00:00:00Z' }] })];
  const run = (patch: Parameters<typeof storedInvoice>[4], amount = 500) => summarizeProjects([], settings, { work: [], charges: [], legacy: [] },
    { continuity: { invoices: [storedInvoice('d1', 'INV-0301', '2026-03-01T17:00:00Z', [flatLine('d1-1', amount, 'coast', 'Deposit')], patch)].map(normalizeEarlierInvoice) } });
  const deposit = (o: ReturnType<typeof run>) => o.projects[0].charges.find(c => c.id === 'ch-dep')!;

  it('the same $500 deposit to the same client is already invoiced', () => {
    const o = run({});
    expect(deposit(o)).toMatchObject({ remaining: 0, held: 0 });
    expect(o.continuity!.questions).toEqual([]);
  });

  it('a €500 or ¥50,000 deposit never makes the $500 deposit look invoiced', () => {
    for (const [currency, amount] of [['EUR', 500], ['JPY', 50_000]] as const) {
      const o = run({ currency }, amount);
      expect(deposit(o)).toMatchObject({ remaining: 1, held: 0, amountMinor: 50_000 });
      expect(o.projects[0].amountMinor).toBe(50_000);
      expect(o.continuity!.notes.map(n => n.kind)).toContain('fee-other-currency');
      expect(o.continuity!.questions).toEqual([]);
    }
  });

  it('a $500 deposit billed to another client is held and asked about, never matched on its own', () => {
    const o = run({ clientId: 'c-harbor', clientName: 'Harbor Partners' });
    expect(deposit(o)).toMatchObject({ remaining: 0, held: 1 });
    expect(o.projects[0].amountMinor).toBe(0);
    expect(o.continuity!.questions.map(q => q.kind)).toEqual(['was-charge']);
    expect(o.continuity!.questions[0].reason).toContain('Harbor Partners');
  });
});
