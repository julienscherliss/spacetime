import { describe, expect, it } from 'vitest';
import type { Invoice } from '@/store/billingStore';
import { createMemoryRepository } from '@/lib/billing/repository';
import { draftTotal, startDraft, validateDraft } from '@/lib/billing/draft';
import { generatedNames, type LabelContext } from '@/lib/billing/labels';
import { ledgerFromInvoices } from '@/lib/billing/ledger';
import { groupByClient, summarizeProjects } from '@/lib/billing/projects';
import { readRange, type DateRange } from '@/lib/billing/work';
import { normalizeHistory } from '@/lib/billing/earlier';
import { cleanAccount, exceptionsAccount, type ContinuityAccount } from '@/sample/continuityCases';

/*
 * End to end on synthetic accounts: what Billing shows for a date filter is
 * exactly what a generated invoice bills, issuing removes exactly that from
 * what remains, voiding returns it, and earlier invoices, payments and tasks
 * never change along the way.
 */

const asInvoices = (acc: ContinuityAccount): Invoice[] => acc.stored.map(({ allocations: _a, ledgerVersion: _v, ...inv }) => ({
  ...inv, status: inv.status as Invoice['status'], notes: '',
  items: inv.items.map(it => ({ ...it, invoiceId: inv.id, rateType: it.rateType as 'hourly' | 'flat', rate: it.rate ?? 0 })),
}));

function harness(acc: ContinuityAccount) {
  let invoices = asInvoices(acc);
  const repo = createMemoryRepository({ getInvoices: () => invoices, setInvoices: f => { invoices = f(invoices); }, now: () => '2026-12-16T12:00:00.000Z' });
  const ctx: LabelContext = { categories: acc.categories, projectTags: acc.settings.filter(s => s.billable && !s.parentOnly).map(s => s.tagValue) };
  const overview = (range?: DateRange) => {
    const earlier = normalizeHistory(invoices.filter(i => !i.allocations && i.status !== 'draft'), 'pre-ledger').earlier;
    return summarizeProjects(acc.tasks, acc.settings, ledgerFromInvoices(invoices), {
      range, continuity: { invoices: earlier, generatedNames: t => generatedNames(t, ctx) },
    });
  };
  return { repo, overview, invoices: () => invoices };
}

const ranges: [string, DateRange | undefined][] = [
  ['all dates', undefined],
  ['March–April', { start: '2026-03-01', end: '2026-04-30' }],
  ['May–June', { start: '2026-05-01', end: '2026-06-30' }],
  ['July', { start: '2026-07-01', end: '2026-07-31' }],
];

const snapshotOf = { clientName: 'x', clientEmail: '', clientAddress: '', style: {} as never, templateVersion: 1 };

for (const [name, account] of [['clean', cleanAccount], ['exceptions', exceptionsAccount]] as const) {
  describe(`end to end: ${name} account`, () => {
    for (const [label, range] of ranges) {
      it(`${label}: shown = drafted = issued, and issuing removes exactly that`, async () => {
        const acc = account();
        const originalTasks = JSON.stringify(acc.tasks);
        const h = harness(acc);
        const originalEarlier = JSON.stringify(h.invoices());
        const state = readRange(!!range, range?.start ?? '', range?.end ?? '');
        const before = h.overview(range);
        const allBefore = h.overview();
        let n = 0;
        let issuedTotal = 0;
        for (const group of groupByClient(before.projects).filter(g => g.amountMinor > 0)) {
          const draft = startDraft(group, t => t);
          expect(draftTotal(draft)).toBe(group.amountMinor);
          expect(validateDraft(draft, { projects: before.projects, range: state, historyLoaded: true })).toEqual([]);
          const issued = await h.repo.issue(`op-e2e-${label}-${n}`, {
            draft, invoiceNumber: `E2E-${n}`, issueDate: '2026-12-16', dueDate: '2027-01-15', notes: '', snapshot: snapshotOf,
          }, { projects: before.projects, range: state, historyLoaded: true });
          expect(issued.ok).toBe(true);
          issuedTotal += group.amountMinor;
          n++;
          // A retry with the same key creates nothing new.
          const again = await h.repo.issue(`op-e2e-${label}-${n - 1}`, {
            draft, invoiceNumber: `E2E-${n - 1}`, issueDate: '2026-12-16', dueDate: '2027-01-15', notes: '', snapshot: snapshotOf,
          }, { projects: before.projects, range: state, historyLoaded: true });
          expect(again.ok).toBe(true);
        }
        expect(h.invoices().filter(i => i.invoiceNumber.startsWith('E2E-'))).toHaveLength(n);
        // What this filter showed is gone; everything else is exactly as before.
        const after = h.overview(range);
        expect(groupByClient(after.projects).reduce((s, g) => s + g.amountMinor, 0)).toBe(0);
        const allAfter = h.overview();
        const total = (o: ReturnType<typeof h.overview>) => groupByClient(o.projects).reduce((s, g) => s + g.amountMinor, 0);
        expect(total(allBefore) - total(allAfter)).toBe(issuedTotal);
        // Voiding every new invoice returns the totals exactly.
        for (const inv of h.invoices().filter(i => i.invoiceNumber.startsWith('E2E-'))) {
          expect((await h.repo.voidInvoice(`op-void-${inv.id}`, inv.id)).ok).toBe(true);
        }
        expect(total(h.overview())).toBe(total(allBefore));
        // Earlier invoices and tasks never changed.
        expect(JSON.stringify(h.invoices().filter(i => !i.invoiceNumber.startsWith('E2E-')))).toBe(originalEarlier);
        expect(JSON.stringify(acc.tasks)).toBe(originalTasks);
      });
    }

    it('payments on a new invoice never touch earlier invoices', async () => {
      const acc = account();
      const h = harness(acc);
      const original = JSON.stringify(h.invoices());
      const o = h.overview();
      const group = groupByClient(o.projects).find(g => g.amountMinor > 0)!;
      const draft = startDraft(group, t => t);
      const issued = await h.repo.issue('op-pay-issue', { draft, invoiceNumber: 'E2E-PAY', issueDate: '2026-12-16', dueDate: '2027-01-15', notes: '', snapshot: snapshotOf },
        { projects: o.projects, range: readRange(false, '', ''), historyLoaded: true });
      expect(issued.ok).toBe(true);
      const id = (issued as { value: Invoice }).value.id;
      expect((await h.repo.recordPayment('op-pay-1', id, { amountMinor: 1000, receivedOn: '2026-12-20' })).ok).toBe(true);
      expect(JSON.stringify(h.invoices().filter(i => i.id !== id))).toBe(original);
    });
  });
}
