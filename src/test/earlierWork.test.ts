import { describe, expect, it } from 'vitest';
import {
  analyzeEarlierWork, closeScope, normalizeEarlierInvoice, normalizeHistory, previewDecision,
  type EarlierDecision, type EarlierInput,
} from '../lib/billing/earlier';
import { EARLIER_CASES, earlierAccount, normalized, project, storedInvoice, hourlyLine, task } from '../sample/earlierInvoicesCases';

const caseInput = (id: string, extra: EarlierDecision[] = []): EarlierInput => {
  const c = EARLIER_CASES.find(x => x.id === id)!;
  return { tasks: c.tasks, settings: c.settings, claims: c.claims, earlier: normalized(c), decisions: [...c.decisions, ...extra] };
};
const bucket = (input: EarlierInput, taskId: string) => analyzeEarlierWork(input).sources.get(taskId)!;

describe('earlier invoices: the reproduced cases', () => {
  it('two earlier hours hold the April overlap; May stays available', () => {
    const input = caseInput('two-hours');
    expect(bucket(input, 't-apr01')).toMatchObject({ held: 60, available: 0 });
    expect(bucket(input, 't-apr18')).toMatchObject({ held: 60, available: 0 });
    expect(bucket(input, 't-may01')).toMatchObject({ held: 0, available: 60 });
    const [row] = analyzeEarlierWork(input).review;
    expect(row).toMatchObject({ reviewMinutes: 120, excessMinutes: 0, invoiceNumbers: ['INV-2026-A'] });
  });

  it('seven earlier hours expose five excess hours and never reach May', () => {
    const a = analyzeEarlierWork(caseInput('seven-hours'));
    expect(a.sources.get('t-may01')).toMatchObject({ available: 60, held: 0 });
    expect(a.review[0]).toMatchObject({ reviewMinutes: 120, excessMinutes: 300 });
  });

  it('a draft reservation never resolves a historical question', () => {
    const a = analyzeEarlierWork(caseInput('one-hour-reserved'));
    expect(a.review[0]).toMatchObject({ reviewMinutes: 120, reservedMinutes: 60 });
    expect(a.conflicts).toContainEqual({ kind: 'reservation-on-held-work', taskId: 't-apr18', reserved: 60 });
    expect(a.sources.get('t-apr01')).toMatchObject({ held: 60 });
  });

  it('another client in another currency is rejected and reported, not offset', () => {
    const a = analyzeEarlierWork(caseInput('other-client'));
    for (const id of ['t-apr01', 't-apr18', 't-may01']) expect(a.sources.get(id)).toMatchObject({ available: 60, held: 0 });
    expect(a.conflicts[0]).toMatchObject({ kind: 'identity-conflict', lineId: 'ln-d1', detail: 'client-and-currency' });
    expect(a.lines[0].status).toBe('identity-conflict');
  });

  it('a later fixed line does not move the hourly boundary', () => {
    const input = caseInput('later-flat-line');
    expect(bucket(input, 't-may01')).toMatchObject({ available: 60, held: 0 });
    expect(bucket(input, 't-apr18')).toMatchObject({ held: 60 });
  });

  it('confirming just the deposit leaves $700 ready and $300 upcoming', () => {
    const a = analyzeEarlierWork(caseInput('deposit-confirmed'));
    expect(a.charges.get('ch-deposit')).toMatchObject({ billed: 1, ready: 0, held: 0 });
    expect(a.charges.get('ch-balance')).toMatchObject({ ready: 1, held: 0 });
    expect(a.charges.get('ch-final')).toMatchObject({ upcoming: 1, ready: 0 });
  });

  it('before confirming, the deposit line holds ready fees but never an upcoming one', () => {
    const c = EARLIER_CASES.find(x => x.id === 'deposit-confirmed')!;
    const a = analyzeEarlierWork({ ...caseInput('deposit-confirmed'), decisions: [] });
    expect(a.charges.get('ch-deposit')).toMatchObject({ held: 1, ready: 0 });
    expect(a.charges.get('ch-balance')).toMatchObject({ held: 1, ready: 0 });
    expect(a.charges.get('ch-final')).toMatchObject({ upcoming: 1, held: 0 });
    expect(c.decisions).toHaveLength(1);
  });
});

describe('earlier invoices: buckets and decisions', () => {
  const acc = earlierAccount();
  const base: EarlierInput = { tasks: acc.tasks, settings: acc.settings, claims: acc.claims, earlier: acc.earlier, decisions: [] };

  it('splits every source into disjoint buckets that add up to completed time', () => {
    for (const s of analyzeEarlierWork(base).sources.values()) {
      expect(s.billed + s.reserved + s.excluded + s.held + s.available).toBe(s.completed);
    }
  });

  it('keeps an explicit zero at zero and flags an assumed duration', () => {
    const a = analyzeEarlierWork(base);
    expect(a.sources.get('barn-zero')).toMatchObject({ completed: 0, held: 0, available: 0 });
    expect(a.sources.get('barn-noduration')).toMatchObject({ completed: 30, durationAssumed: true });
    expect(a.sources.has('barn-deleted')).toBe(false);
  });

  it('shows a partial claim as completed and available', () => {
    expect(analyzeEarlierWork(base).sources.get('harbor-1')).toMatchObject({ completed: 60, reserved: 45, available: 15 });
  });

  it('ignores void invoices and keeps a manual line as money only', () => {
    const lines = analyzeEarlierWork(base).lines;
    expect(lines.find(l => l.lineId === 'e-004-1')!.status).toBe('invoice-void');
    expect(lines.find(l => l.lineId === 'e-005-1')!.status).toBe('no-project');
  });

  it('keeps recorded decimal hours and explains the rounding', () => {
    const line = acc.earlier.find(i => i.id === 'e-002')!.lines[0];
    expect(line).toMatchObject({ hours: 7.33, minutes: 440, roundingMinutes: -0.2 });
  });

  it('reports a renamed project as excess hours, never as a claim on other work', () => {
    const row = analyzeEarlierWork(base).review.find(r => r.projectTag === 'barn-old')!;
    expect(row).toMatchObject({ excessMinutes: 180, reviewMinutes: 0 });
  });

  it('respects recorded service periods', () => {
    const line = analyzeEarlierWork(base).lines.find(l => l.lineId === 'e-003-1')!;
    expect(line.candidateTaskIds.sort()).toEqual(['barn-10', 'barn-11', 'barn-12', 'barn-9']);
  });

  it('closes a reviewed period with two exceptions, and previews the undo', () => {
    const scope = closeScope(base, 'barn', '2026-04-30');
    expect(scope.tasks.some(t => t.taskId === 'barn-framing-1')).toBe(false); // nested project keeps its own review
    const keep = ['barn-8', 'barn-noduration'];
    const close: EarlierDecision = {
      id: 'close-1', kind: 'close', projectTag: 'barn', through: '2026-04-30',
      tasks: scope.tasks.filter(t => !keep.includes(t.taskId)).map(t => ({ taskId: t.taskId, minutes: t.completed })),
      charges: scope.charges.map(c => ({ chargeId: c.chargeId, quantity: c.quantity })), keepTasks: keep, keepCharges: [], lineIds: scope.lineIds,
    };
    const p = previewDecision(base, close);
    expect(p.after.sources.get('barn-1')).toMatchObject({ excluded: 120, held: 0 });
    expect(p.after.sources.get('barn-8')).toMatchObject({ available: 120, excluded: 0 });
    expect(p.after.sources.get('barn-9')).toMatchObject({ held: 120 }); // May stays under its own invoice
    expect(p.after.charges.get('ch-barn-deposit')).toMatchObject({ excluded: 1, ready: 0 });
    expect(p.after.charges.get('ch-barn-permit')).toMatchObject({ ready: 2 }); // ready after the period
    const undo = previewDecision({ ...base, decisions: [close] }, { ...close, id: 'undo', revoked: true });
    expect(undo.after.sources.get('barn-1')!.excluded).toBe(120); // revoking a copy changes nothing
    const reopened = analyzeEarlierWork({ ...base, decisions: [{ ...close, revoked: true }] });
    expect(reopened.sources.get('barn-1')).toMatchObject({ held: 120, excluded: 0 });
  });

  it('a close that skips a fee leaves that fee under review', () => {
    const scope = closeScope(base, 'barn', '2026-04-30');
    const a = analyzeEarlierWork({ ...base, decisions: [{
      id: 'close-2', kind: 'close', projectTag: 'barn', through: '2026-04-30',
      tasks: scope.tasks.map(t => ({ taskId: t.taskId, minutes: t.completed })), charges: [], keepTasks: [], keepCharges: [], lineIds: scope.lineIds,
    }] });
    expect(a.charges.get('ch-barn-deposit')).toMatchObject({ held: 1, ready: 0 });
  });

  it('quarantines changes after a close instead of closing or rebilling them', () => {
    const scope = closeScope(base, 'barn', '2026-04-30');
    const close: EarlierDecision = {
      id: 'close-3', kind: 'close', projectTag: 'barn', through: '2026-04-30',
      tasks: scope.tasks.map(t => ({ taskId: t.taskId, minutes: t.completed })), charges: [], keepTasks: [], keepCharges: [], lineIds: scope.lineIds,
    };
    const tasks = [
      ...base.tasks.map(t => (t.id === 'barn-2' ? { ...t, duration: 150 } : t)),
      task('barn-backdated', '2026-04-15', 'barn', 60),
    ];
    const a = analyzeEarlierWork({ ...base, tasks, decisions: [close] });
    expect(a.sources.get('barn-2')).toMatchObject({ held: 150, holdReasons: ['changed-since-review'] });
    expect(a.sources.get('barn-backdated')).toMatchObject({ held: 60, holdReasons: ['added-after-review'] });
    expect(a.sources.get('barn-new')).toMatchObject({ available: 60 }); // ordinary new work
  });

  it('a partial match keeps the rest of the line under review', () => {
    const input = caseInput('two-hours', [{ id: 'm1', kind: 'match', lineId: 'ln-a1', taskId: 't-apr01', minutes: 60 }]);
    const a = analyzeEarlierWork(input);
    expect(a.sources.get('t-apr01')).toMatchObject({ billed: 60, held: 0 });
    expect(a.sources.get('t-apr18')).toMatchObject({ held: 60 });
    expect(a.lines[0]).toMatchObject({ matchedMinutes: 60, remainderMinutes: 60 });
  });

  it('matching one invoice never clears another invoice’s hold', () => {
    const c = EARLIER_CASES.find(x => x.id === 'two-hours')!;
    const second = normalizeEarlierInvoice(storedInvoice('inv-z', 'INV-2026-Z', '2026-04-30T18:00:00Z', [hourlyLine('ln-z1', 1)]));
    const a = analyzeEarlierWork({ ...caseInput('two-hours'), earlier: [...normalized(c), second], decisions: [
      { id: 'm1', kind: 'match', lineId: 'ln-a1', taskId: 't-apr01', minutes: 60 },
      { id: 'm2', kind: 'match', lineId: 'ln-a1', taskId: 't-apr18', minutes: 60 },
    ] });
    expect(a.lines.find(l => l.lineId === 'ln-a1')!.status).toBe('resolved');
    expect(a.lines.find(l => l.lineId === 'ln-z1')).toMatchObject({ status: 'open', excessMinutes: 60 });
  });

  it('a confirmed line without work resolves it without touching tasks', () => {
    const a = analyzeEarlierWork(caseInput('two-hours', [{ id: 'w1', kind: 'line-without-work', lineId: 'ln-a1', minutes: 120 }]));
    expect(a.lines[0].status).toBe('resolved');
    expect(a.sources.get('t-apr01')).toMatchObject({ available: 60, billed: 0 });
  });

  it('rejects a match on a task outside the line', () => {
    const a = analyzeEarlierWork(caseInput('two-hours', [{ id: 'bad', kind: 'match', lineId: 'ln-a1', taskId: 'nope', minutes: 60 }]));
    expect(a.conflicts).toContainEqual({ kind: 'decision-invalid', decisionId: 'bad', reason: 'task-not-completed' });
  });

  it('uses currency decimals, including zero-decimal currencies', () => {
    const jpy = normalizeEarlierInvoice(storedInvoice('j', 'INV-J', '2026-05-31T00:00:00Z', [hourlyLine('j1', 2, 'tokyo', 12000)], { currency: 'jpy', clientId: null, clientName: 'Kumo Pictures' }));
    expect(jpy).toMatchObject({ currency: 'JPY', totalMinor: 24000 });
    expect(jpy.lines[0].amountMinor).toBe(24000);
  });

  it('never reads a missing version as v1 once the source has the ledger', () => {
    const inv = { ...storedInvoice('x', 'INV-X', '2026-05-01T00:00:00Z', [hourlyLine('x1', 1)]) };
    expect(normalizeHistory([inv], 'ledger')).toMatchObject({ earlier: [], incomplete: ['x'] });
    expect(normalizeHistory([{ ...inv, ledgerVersion: 2 }], 'ledger')).toMatchObject({ ledgerIds: ['x'] });
    expect(normalizeHistory([inv], 'pre-ledger').earlier).toHaveLength(1);
  });

  it('gives identical results on identical input', () => {
    const once = JSON.stringify([...analyzeEarlierWork(base).sources.values()]);
    expect(JSON.stringify([...analyzeEarlierWork(base).sources.values()])).toBe(once);
  });

  it('keeps names matching only as a hint: a different client name conflicts', () => {
    const tasks = [task('h1', '2026-04-01', 'harbor', 60)];
    const settings = [project('harbor', { clientId: null, clientName: 'Field Studio' })];
    const inv = normalizeEarlierInvoice(storedInvoice('n', 'INV-N', '2026-04-30T00:00:00Z', [hourlyLine('n1', 1, 'harbor')], { clientId: null, clientName: 'Field Studios Ltd' }));
    const a = analyzeEarlierWork({ tasks, settings, claims: { work: [], charges: [] }, earlier: [inv], decisions: [] });
    expect(a.conflicts[0]).toMatchObject({ kind: 'identity-conflict', detail: 'client' });
    expect(a.sources.get('h1')).toMatchObject({ available: 60 });
  });
});
