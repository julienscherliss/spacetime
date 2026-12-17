import type { Invoice } from '@/store/billingStore';
import type { Ledger } from './projects';

/**
 * Billing history as the calculation needs it: task-level claims, fixed-fee
 * claims, claims on earlier balances, and older tag-level invoices. Voided
 * invoices claim nothing; drafts reserve.
 */
export function ledgerFromInvoices(invoices: Invoice[]): Ledger {
  const ledger: Ledger = { work: [], charges: [], legacy: [] };
  for (const inv of invoices) {
    if (inv.allocations) {
      if (inv.status === 'void') continue;
      const state = inv.status === 'draft' ? 'draft' as const : 'issued' as const;
      for (const a of inv.allocations) ledger.work.push({ invoiceId: inv.id, taskId: a.taskId, minutes: a.minutes, state });
      for (const c of inv.chargeAllocations ?? []) ledger.charges.push({ invoiceId: inv.id, chargeId: c.chargeId, quantity: c.quantity, state });
      for (const o of inv.openingAllocations ?? []) (ledger.openings ??= []).push({ invoiceId: inv.id, key: o.key, minutes: o.minutes, state });
    } else {
      ledger.legacy.push({ id: inv.id, invoiceNumber: inv.invoiceNumber, issuedAt: inv.issuedAt, status: inv.status, items: inv.items });
    }
  }
  return ledger;
}
