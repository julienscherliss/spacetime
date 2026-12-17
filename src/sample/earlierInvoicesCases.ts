/*
 * Synthetic earlier-invoice cases (fictional people, numbers and dates).
 * Used by the comparison script, the tests and the sample's
 * &scenario=earlier-invoices. Never real account data; never shipped in a release.
 */
import { normalizeEarlierInvoice, type EarlierDecision, type EarlierInvoice, type StoredInvoiceLike } from '../lib/billing/earlier';
import type { ProjectSettings, WorkTask } from '../lib/billing/work';

export interface EarlierCase {
  id: string;
  title: string;
  /** What the owner should see once the case is handled correctly. */
  required: string;
  tasks: WorkTask[];
  settings: ProjectSettings[];
  claims: {
    work: { invoiceId: string; taskId: string; minutes: number; state: 'issued' | 'draft' }[];
    charges: { invoiceId: string; chargeId: string; quantity: number; state: 'issued' | 'draft' }[];
  };
  stored: StoredInvoiceLike[];
  decisions: EarlierDecision[];
}

export const ALDER = 'c-alder';
export const OTHER = 'c-other';

export const project = (tagValue: string, patch: Partial<ProjectSettings> = {}): ProjectSettings => ({
  id: `s-${tagValue.replace(/\//g, '-')}`, tagValue, billable: true, parentOnly: false, rateType: 'hourly', hourlyRate: 100,
  flatRate: 0, flatItems: [], clientName: 'Alder Films', clientId: ALDER, currency: 'USD', ...patch,
});
export const task = (id: string, date: string, category = 'barn', duration: number | null = 60, patch: Partial<WorkTask> = {}): WorkTask =>
  ({ id, date, duration, completed: true, category, ...patch });

/** Three one-hour tasks at $100/h: April 1, April 18, May 1. */
const threeHours = () => [task('t-apr01', '2026-04-01'), task('t-apr18', '2026-04-18'), task('t-may01', '2026-05-01')];

export function storedInvoice(id: string, number: string, issuedAt: string, items: StoredInvoiceLike['items'], patch: Partial<StoredInvoiceLike> = {}): StoredInvoiceLike {
  const total = items.reduce((s, it) => s + it.amount, 0);
  return {
    id, invoiceNumber: number, clientName: 'Alder Films', clientId: ALDER, status: 'invoiced', currency: 'USD',
    subtotal: total, total, rangeStart: null, rangeEnd: null, issuedAt, paidAt: null, items, ...patch,
  };
}
export const hourlyLine = (id: string, hours: number, tagValue = 'barn', rate = 100) =>
  ({ id, tagValue, description: tagValue, rateType: 'hourly', hours, rate, amount: Math.round(hours * rate * 100) / 100 });
export const flatLine = (id: string, amount: number, tagValue = 'barn', description = 'Fee', quantity = 1) =>
  ({ id, tagValue, description, rateType: 'flat', hours: quantity, rate: Math.round((amount / quantity) * 100) / 100, amount });

const empty = () => ({ work: [], charges: [] });

export const EARLIER_CASES: EarlierCase[] = [
  {
    id: 'two-hours', title: 'Two earlier hours, dated April 30',
    required: 'Hold the plausible April overlap pending review. May stays available.',
    tasks: threeHours(), settings: [project('barn')], claims: empty(),
    stored: [storedInvoice('inv-a', 'INV-2026-A', '2026-04-30T17:00:00Z', [hourlyLine('ln-a1', 2)])], decisions: [],
  },
  {
    id: 'seven-hours', title: 'Seven earlier hours, dated April 30',
    required: 'Hold April, expose five excess hours, never carry excess into May.',
    tasks: threeHours(), settings: [project('barn')], claims: empty(),
    stored: [storedInvoice('inv-b', 'INV-2026-B', '2026-04-30T17:00:00Z', [hourlyLine('ln-b1', 7)])], decisions: [],
  },
  {
    id: 'one-hour-reserved', title: 'One earlier hour; April 18 then reserved in a draft',
    required: 'Both April hours stay under review; the reservation is flagged, not used to resolve it.',
    tasks: threeHours(), settings: [project('barn')],
    claims: { work: [{ invoiceId: 'draft-1', taskId: 't-apr18', minutes: 60, state: 'draft' }], charges: [] },
    stored: [storedInvoice('inv-c', 'INV-2026-C', '2026-04-30T17:00:00Z', [hourlyLine('ln-c1', 1)])], decisions: [],
  },
  {
    id: 'other-client', title: 'Two hours for another client, in EUR, April 25–26',
    required: 'Reject the match, report the identity conflict, keep April available. No offset across clients or currencies.',
    tasks: threeHours(), settings: [project('barn')], claims: empty(),
    stored: [storedInvoice('inv-d', 'INV-2026-D', '2026-04-30T17:00:00Z', [hourlyLine('ln-d1', 2)],
      { clientId: OTHER, clientName: 'Other Co', currency: 'EUR', rangeStart: '2026-04-25', rangeEnd: '2026-04-26' })],
    decisions: [],
  },
  {
    id: 'later-flat-line', title: 'Two hours on April 30, then a flat line on May 10',
    required: 'The flat line does not move the hourly boundary: April held, May available.',
    tasks: threeHours(), settings: [project('barn')], claims: empty(),
    stored: [
      storedInvoice('inv-e', 'INV-2026-E', '2026-04-30T17:00:00Z', [hourlyLine('ln-e1', 2)]),
      storedInvoice('inv-f', 'INV-2026-F', '2026-05-10T17:00:00Z', [flatLine('ln-f1', 500, 'barn', 'Permit')]),
    ],
    decisions: [],
  },
  {
    id: 'deposit-confirmed', title: 'An earlier $100 deposit, confirmed against the deposit charge',
    required: 'After confirming just the deposit: $700 ready and $300 upcoming. No implied status for another fee.',
    tasks: [],
    settings: [project('studio', {
      rateType: 'flat', flatItems: [
        { id: 'ch-deposit', description: 'Deposit', amount: 100, quantity: 1 },
        { id: 'ch-balance', description: 'Balance', amount: 700, quantity: 1 },
        { id: 'ch-final', description: 'Final delivery', amount: 300, quantity: 1, readyAt: null },
      ],
    })],
    claims: empty(),
    stored: [storedInvoice('inv-g', 'INV-2026-G', '2026-03-15T17:00:00Z', [flatLine('ln-g1', 100, 'studio', 'Deposit')])],
    decisions: [{ id: 'd-g1', kind: 'match-charge', lineId: 'ln-g1', chargeId: 'ch-deposit', quantity: 1 }],
  },
];

export const normalized = (c: EarlierCase): EarlierInvoice[] => c.stored.map(normalizeEarlierInvoice);

/**
 * A fuller synthetic account for the sample and the report: two clients, a
 * name-only client, nested projects, a renamed project, a split fee, a
 * draft, a void, a paid invoice with no paid date, overlapping service
 * periods, decimal hours, missing and zero durations, a deleted task, JPY and
 * a manual line.
 */
export function earlierAccount() {
  const tasks: WorkTask[] = [
    // Barn build (Alder Films): long list of work, partly on earlier invoices.
    ...Array.from({ length: 12 }, (_, i) => task(`barn-${i + 1}`, `2026-0${3 + Math.floor(i / 4)}-${String(3 + (i % 4) * 7).padStart(2, '0')}`, 'barn', 120)),
    task('barn-zero', '2026-04-09', 'barn', 0),
    task('barn-noduration', '2026-04-11', 'barn', null),
    task('barn-deleted', '2026-04-12', 'barn', 60, { archiveReason: 'deleted' }),
    task('barn-framing-1', '2026-04-14', 'barn/framing', 90),
    task('barn-new', '2026-06-20', 'barn', 60),
    // Harbor (Field Studio, name-only client): a partial claim already in a draft.
    task('harbor-1', '2026-05-04', 'harbor', 60),
    // Tokyo shoot in JPY.
    task('tokyo-1', '2026-05-12', 'tokyo', 120),
  ];
  const settings: ProjectSettings[] = [
    project('barn', { flatItems: [
      { id: 'ch-barn-deposit', description: 'Deposit', amount: 500, quantity: 1, readyAt: '2026-03-01T00:00:00Z' },
      { id: 'ch-barn-permit', description: 'Permit', amount: 250, quantity: 2, readyAt: '2026-06-01T00:00:00Z' },
      { id: 'ch-barn-final', description: 'Final walkthrough', amount: 400, quantity: 1, readyAt: null },
    ] }),
    project('barn/framing', { hourlyRate: 120 }),
    project('harbor', { clientId: null, clientName: 'Field Studio', hourlyRate: 90 }),
    project('tokyo', { clientId: null, clientName: 'Kumo Pictures', currency: 'JPY', hourlyRate: 12000 }),
  ];
  const stored: StoredInvoiceLike[] = [
    storedInvoice('e-001', 'INV-2026-001', '2026-03-31T17:00:00Z', [
      hourlyLine('e-001-1', 6), { ...flatLine('e-001-2', 500, 'barn', 'Deposit') },
    ], { status: 'paid', paidAt: '2026-04-12T17:00:00Z', rangeStart: '2026-03-01', rangeEnd: '2026-03-31' }),
    storedInvoice('e-002', 'INV-2026-002', '2026-04-30T17:00:00Z', [
      hourlyLine('e-002-1', 7.33), hourlyLine('e-002-2', 1.5, 'barn/framing', 120),
    ], { status: 'paid', paidAt: null }),
    storedInvoice('e-003', 'INV-2026-003', '2026-05-31T17:00:00Z', [hourlyLine('e-003-1', 4)],
      { rangeStart: '2026-05-01', rangeEnd: '2026-05-31' }),
    // A void invoice never holds work.
    storedInvoice('e-004', 'INV-2026-004', '2026-05-31T18:00:00Z', [hourlyLine('e-004-1', 4)], { status: 'void' }),
    // Name-only client, manual line with no project.
    storedInvoice('e-005', 'INV-2026-005', '2026-04-20T17:00:00Z', [
      { id: 'e-005-1', tagValue: '', description: 'Travel', rateType: 'flat', hours: 0, amount: 85 },
    ], { clientId: null, clientName: 'Field Studio' }),
    // Renamed project: the line keeps its recorded tag.
    storedInvoice('e-006', 'INV-2026-006', '2026-02-27T17:00:00Z', [hourlyLine('e-006-1', 3, 'barn-old')]),
  ];
  const claims = {
    work: [{ invoiceId: 'draft-h', taskId: 'harbor-1', minutes: 45, state: 'draft' as const }],
    charges: [],
  };
  return { tasks, settings, stored, earlier: stored.map(normalizeEarlierInvoice), claims };
}
