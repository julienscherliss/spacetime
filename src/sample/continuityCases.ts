/*
 * Synthetic accounts for billing continuity (fictional names and amounts).
 * The clean account is what most people have: projects billed by the hour
 * with tidy earlier invoices. The exceptions account holds the cases that
 * still need a person. Never real data; never shipped in a release.
 */
import { normalizeEarlierInvoice, type EarlierInvoice, type StoredInvoiceLike } from '../lib/billing/earlier';
import type { ProjectSettings, WorkTask } from '../lib/billing/work';
import { ALDER, flatLine, hourlyLine, project, storedInvoice, task } from './earlierInvoicesCases';

export interface ContinuityAccount {
  tasks: WorkTask[];
  settings: ProjectSettings[];
  stored: StoredInvoiceLike[];
  earlier: EarlierInvoice[];
  claims: {
    work: { invoiceId: string; taskId: string; minutes: number; state: 'issued' | 'draft' }[];
    charges: { invoiceId: string; chargeId: string; quantity: number; state: 'issued' | 'draft' }[];
  };
  categories: { value: string; label: string }[];
  titles: Record<string, string>;
}

/** n two-hour tasks under a tag, one a week from a start date. */
export function weekly(prefix: string, tag: string, start: string, n: number, minutes = 120, titles: string[] = []): { tasks: WorkTask[]; titles: Record<string, string> } {
  const out: WorkTask[] = [];
  const names: Record<string, string> = {};
  const d = new Date(`${start}T12:00:00Z`);
  for (let i = 0; i < n; i++) {
    const id = `${prefix}-${i + 1}`;
    out.push(task(id, d.toISOString().slice(0, 10), tag, minutes));
    if (titles[i]) names[id] = titles[i];
    d.setUTCDate(d.getUTCDate() + 7);
  }
  return { tasks: out, titles: names };
}

const account = (a: Omit<ContinuityAccount, 'earlier'>): ContinuityAccount => ({ ...a, earlier: a.stored.map(normalizeEarlierInvoice) });

/**
 * The everyday case. BarnBuild: 40h completed, 32h on two earlier invoices
 * (one still unpaid, one paid without a recorded date) → 8h, $800, available.
 * Coast: a fixed fee already invoiced, a ready balance and an upcoming
 * delivery fee, included shoot time and a separately priced Preproduction.
 * Kumo: fully invoiced in yen, then new work.
 */
export function cleanAccount(): ContinuityAccount {
  const barn = weekly('barn', 'projects/barnbuild', '2026-03-02', 20, 120,
    ['Site walk', 'Foundation forms', 'Pour footings', 'Sill plates', 'Floor joists', 'Subfloor', 'Wall layout', 'Wall framing', 'Rafters', 'Ridge beam',
      'Sheathing', 'Roofing', 'Windows', 'Doors', 'Siding', 'Trim', 'Electrical rough-in', 'Insulation', 'Drywall', 'Paint']);
  const shoot = weekly('coast-shoot', 'work/alder/coast', '2026-04-06', 2, 480, ['Shoot day 1', 'Shoot day 2']);
  const prep = weekly('coast-prep', 'work/alder/coast/prep', '2026-03-23', 2, 120, ['Location scout', 'Shot list']);
  const kumo = weekly('kumo', 'tokyo', '2026-05-04', 3, 120, ['Grade review', 'Conform', 'Final grade']);
  const kumoNew = [task('kumo-new', '2026-06-15', 'tokyo', 60)];
  const settings: ProjectSettings[] = [
    project('projects/barnbuild', { id: 's-barnbuild', hourlyRate: 100 }),
    project('work/alder/coast', {
      id: 's-coast', rateType: 'flat', flatItems: [
        { id: 'ch-coast-deposit', description: 'Deposit', amount: 1000, quantity: 1 },
        { id: 'ch-coast-balance', description: 'Production balance', amount: 2500, quantity: 1, readyAt: '2026-05-01T00:00:00Z' },
        { id: 'ch-coast-delivery', description: 'Final delivery', amount: 750, quantity: 1, readyAt: null },
      ],
    }),
    project('work/alder/coast/prep', { id: 's-coast-prep', hourlyRate: 75 }),
    project('tokyo', { id: 's-tokyo', clientId: null, clientName: 'Kumo Pictures', currency: 'JPY', hourlyRate: 12000 }),
  ];
  const stored: StoredInvoiceLike[] = [
    storedInvoice('c-101', 'INV-2026-101', '2026-04-01T17:00:00Z', [hourlyLine('c-101-1', 18, 'projects/barnbuild')], { status: 'paid', paidAt: null }),
    storedInvoice('c-102', 'INV-2026-102', '2026-07-01T17:00:00Z', [hourlyLine('c-102-1', 14, 'projects/barnbuild')]),
    storedInvoice('c-103', 'INV-2026-103', '2026-04-01T17:00:00Z', [
      flatLine('c-103-1', 1000, 'work/alder/coast', 'Coast | Deposit'),
      hourlyLine('c-103-2', 4, 'work/alder/coast/prep', 75),
    ], { status: 'paid', paidAt: '2026-04-10T17:00:00Z' }),
    storedInvoice('c-104', 'INV-2026-104', '2026-05-31T17:00:00Z', [hourlyLine('c-104-1', 6, 'tokyo', 12000)],
      { clientId: null, clientName: 'Kumo Pictures', currency: 'JPY', status: 'paid', paidAt: '2026-06-10T00:00:00Z' }),
  ];
  return account({
    tasks: [...barn.tasks, ...shoot.tasks, ...prep.tasks, ...kumo.tasks, ...kumoNew], settings, stored,
    claims: { work: [], charges: [] },
    categories: [
      { value: 'projects', label: '// Projects' }, { value: 'projects/barnbuild', label: '// Projects / BarnBuild' },
      { value: 'work', label: 'Work' }, { value: 'work/alder', label: 'Work / Alder Films' },
      { value: 'work/alder/coast', label: 'Work / Alder Films / Coast' }, { value: 'work/alder/coast/prep', label: 'Work / Alder Films / Coast / Preproduction' },
      { value: 'tokyo', label: 'Tokyo' },
    ],
    titles: { ...barn.titles, ...shoot.titles, ...prep.titles, ...kumo.titles, 'kumo-new': 'Trailer grade' },
  });
}

/**
 * The cases a person still needs to see: two identical deposits, a balance
 * that rests on missing durations, more hours invoiced than recorded, an
 * invoice in another currency, a renamed project and a duplicate number.
 */
export function exceptionsAccount(): ContinuityAccount {
  const mill = weekly('mill', 'mill', '2026-03-02', 4, 120, ['Survey', 'Drawings', 'Permit set', 'Bid review']);
  const millEstimated = [task('mill-est', '2026-03-30', 'mill', null), task('mill-est-2', '2026-03-31', 'mill', null)];
  const dock = weekly('dock', 'dock', '2026-03-02', 4, 120, ['Pilings', 'Decking', 'Rails', 'Lights']);
  const dockMay = [task('dock-may', '2026-05-05', 'dock', 60)];
  const pier = weekly('pier', 'pier', '2026-03-02', 2, 120, ['Pier survey', 'Pier repairs']);
  const settings: ProjectSettings[] = [
    project('mill', { id: 's-mill', hourlyRate: 100, flatItems: [
      { id: 'ch-mill-dep-a', description: 'Deposit', amount: 500, quantity: 1, readyAt: '2026-02-20T00:00:00Z' },
      { id: 'ch-mill-dep-b', description: 'Deposit', amount: 500, quantity: 1, readyAt: '2026-03-01T00:00:00Z' },
    ] }),
    project('dock', { id: 's-dock', hourlyRate: 100 }),
    project('pier', { id: 's-pier', hourlyRate: 100 }),
  ];
  const stored: StoredInvoiceLike[] = [
    storedInvoice('x-201', 'INV-2026-201', '2026-03-31T17:00:00Z', [hourlyLine('x-201-1', 6, 'mill'), flatLine('x-201-2', 500, 'mill', 'Mill | Deposit')]),
    storedInvoice('x-202', 'INV-2026-202', '2026-04-15T17:00:00Z', [hourlyLine('x-202-1', 10, 'dock')], { status: 'paid', paidAt: '2026-04-30T00:00:00Z' }),
    storedInvoice('x-203', 'INV-2026-203', '2026-04-15T17:00:00Z', [hourlyLine('x-203-1', 2, 'pier')], { currency: 'EUR' }),
    storedInvoice('x-204', 'INV-2026-204', '2026-02-27T17:00:00Z', [hourlyLine('x-204-1', 3, 'old-shed')]),
    storedInvoice('x-205', 'INV-2026-202', '2026-04-16T17:00:00Z', [hourlyLine('x-205-1', 1, 'pier')], { status: 'paid', paidAt: null }),
  ];
  return account({
    tasks: [...mill.tasks, ...millEstimated, ...dock.tasks, ...dockMay, ...pier.tasks], settings, stored,
    claims: { work: [], charges: [] },
    categories: [{ value: 'mill', label: 'Mill' }, { value: 'dock', label: 'Dock' }, { value: 'pier', label: 'Pier' }],
    titles: { ...mill.titles, ...dock.titles, ...pier.titles, 'mill-est': 'Client walkthrough', 'mill-est-2': 'Punch list', 'dock-may': 'Dock lights fix' },
  });
}

export { ALDER };
