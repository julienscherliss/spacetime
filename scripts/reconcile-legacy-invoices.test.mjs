import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonical, completeness, reconcileLegacyInvoices, reportEarlierWork, shareableSummary, syntheticSnapshot } from './reconcile-legacy-invoices.mjs';

const fixed = { now: new Date('2026-12-16T00:00:00Z') };
const withoutTime = r => canonical({ ...r, generatedAt: undefined });

test('the synthetic snapshot reports evidence and complete coverage', async () => {
  const report = await reportEarlierWork(await syntheticSnapshot(), fixed);
  assert.equal(report.completeness.sourceSchema, 'pre-ledger');
  assert.equal(report.coverage.status, 'complete');
  const kinds = new Set(report.issues.map(i => i.kind));
  for (const k of ['duplicate-invoice-number', 'missing-lines', 'paid-date-unknown', 'missing-project-settings', 'decimal-hours-rounded', 'unlinked-client']) {
    assert.ok(kinds.has(k), k);
  }
});

test('runs twice on identical input with identical results', async () => {
  const snap = await syntheticSnapshot();
  const a = await reportEarlierWork(snap, fixed);
  const b = await reportEarlierWork(JSON.parse(JSON.stringify(snap)), { now: new Date('2027-01-01T00:00:00Z') });
  assert.equal(withoutTime(a), withoutTime(b));
});

test('every project balances: completed = billed + reserved + excluded + held + available', async () => {
  const report = await reportEarlierWork(await syntheticSnapshot(), fixed);
  for (const o of report.coverage.owners) for (const p of o.projects) assert.ok(p.balanced, `${o.owner} ${p.tag}`);
});

test('every availability change carries a reason', async () => {
  const report = await reportEarlierWork(await syntheticSnapshot(), fixed);
  for (const o of report.coverage.owners) for (const p of o.projects) for (const c of p.changes) {
    assert.ok(c.reasons.length && !c.reasons.includes('unexplained'), `${p.tag} ${c.field}`);
  }
});

test('owners never share holds, even with the same names and tags', async () => {
  const report = await reportEarlierWork(await syntheticSnapshot(), fixed);
  const a = report.coverage.owners.find(o => o.owner === 'owner-a');
  const b = report.coverage.owners.find(o => o.owner === 'owner-b');
  assert.ok(b.lines.every(l => l.candidateTaskIds.every(id => id.startsWith('b-'))));
  assert.ok(a.lines.every(l => l.candidateTaskIds.every(id => !id.startsWith('b-'))));
});

test('excess hours are counted separately and never credited', async () => {
  const report = await reportEarlierWork(await syntheticSnapshot(), fixed);
  const a = report.coverage.owners.find(o => o.owner === 'owner-a');
  assert.deepEqual(a.uncoveredLines.map(l => [l.lineId, l.excessMinutes]), [['e-006-1', 180]]);
});

test('the shareable summary carries no names, numbers, tags or raw ids', async () => {
  const snap = await syntheticSnapshot();
  const text = JSON.stringify(shareableSummary(await reportEarlierWork(snap, fixed)));
  for (const secret of ['Alder', 'Field Studio', 'Kumo', 'INV-', 'barn', 'harbor', 'owner-a', 'c-alder', 'e-00', 'Travel']) {
    assert.ok(!text.includes(secret), secret);
  }
});

test('missing tasks make coverage unavailable instead of empty', async () => {
  const snap = await syntheticSnapshot();
  delete snap.tables.tasks;
  const report = await reportEarlierWork(snap, fixed);
  assert.equal(report.coverage.status, 'unavailable');
  assert.deepEqual(report.coverage.reasons, ['tasks-not-captured']);
  assert.ok(report.issues.length > 0); // evidence checks still run
});

test('a partly captured ledger schema is not read as pre-ledger', async () => {
  const snap = await syntheticSnapshot();
  snap.tables.invoice_work_allocations = [];
  assert.equal(completeness(snap).sourceSchema, 'unknown');
  delete snap.tables.invoice_drafts;
  assert.equal(completeness(snap).coverage, 'unavailable');
});

test('a ledger schema without a version on a row blocks that row', async () => {
  const snap = await syntheticSnapshot();
  for (const t of ['invoice_drafts', 'invoice_work_allocations', 'invoice_charge_allocations', 'invoice_payments', 'billing_legacy_reviews']) snap.tables[t] = [];
  snap.tables.invoices = snap.tables.invoices.map(r => ({ ...r, ledger_version: r.id === 'e-001' ? null : 1 }));
  const report = await reportEarlierWork(snap, fixed);
  const a = report.coverage.owners.find(o => o.owner === 'owner-a');
  assert.deepEqual(a.versions.incomplete, ['e-001']);
  assert.ok(report.issues.some(i => i.kind === 'ledger-version-missing' && i.invoiceId === 'e-001'));
});

test('still requires the evidence tables', async () => {
  await assert.rejects(reportEarlierWork({ tables: { invoices: [] } }), /invoice_items/);
  assert.throws(() => reconcileLegacyInvoices({ tables: { invoices: [] } }), /invoice_items/);
});

test('keeps the original report unchanged as the baseline', async () => {
  const old = reconcileLegacyInvoices(await syntheticSnapshot());
  assert.equal(old.legacyInvoiceCount, 8);
  assert.ok(old.issues.some(i => i.kind === 'legacy-work-needs-review'));
  assert.deepEqual(Object.keys(old).sort(), ['issues', 'legacyInvoiceCount', 'totals']);
});

test('carries recorded rates through the synthetic snapshot and normalization', async () => {
  const snap = await syntheticSnapshot();
  assert.ok(snap.tables.invoice_items.every(r => r.rate !== '0'), 'no zero placeholder rates');
  const report = await reportEarlierWork(snap, fixed);
  const a = report.coverage.owners.find(o => o.owner === 'owner-a');
  assert.ok(a.continuity.pools.every(p => p.rates.length >= 1));
});

test('adds the automatic result and the release 30 reference per project', async () => {
  const report = await reportEarlierWork(await syntheticSnapshot(), fixed);
  const a = report.coverage.owners.find(o => o.owner === 'owner-a');
  const barn = a.projects.find(p => p.tag === 'barn');
  assert.ok(barn.automatic && barn.release30);
  assert.equal(a.continuity.rules, 'continuity/2');
});

test('compares release 30, the redesign and the automatic result on the synthetic accounts', async () => {
  const { compareCases } = await import('./reconcile-legacy-invoices.mjs');
  const one = await compareCases();
  const two = await compareCases();
  assert.equal(one.table, two.table);
  assert.match(one.table, /Clean · BarnBuild \| USD \| 8h \/ 8h, \$800 \| .* \| 8h available, \$800 ready \|/);
  const clean = one.summary.find(s => s.name === 'Clean');
  assert.equal(clean.resolved, clean.projects);
  assert.deepEqual(clean.questions, []);
  assert.equal(one.summary.find(s => s.name === 'Exceptions').questions.length, 2);
});

test('the shareable summary carries release 30 and the automatic result without names', async () => {
  const summary = shareableSummary(await reportEarlierWork(await syntheticSnapshot(), fixed));
  const projects = summary.coverage.owners.flatMap(o => o.projects);
  assert.ok(projects.every(p => p.automatic && 'earlierBalanceMinutes' in p.automatic));
  assert.ok(projects.some(p => p.release30));
  assert.ok(!JSON.stringify(summary).includes('barn'));
});
