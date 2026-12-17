import type { Invoice, InvoiceItem } from '@/store/billingStore';
import { formatCurrency } from '@/lib/billingFormat';
import { cleanUnit, isLegacyUnit, isPlainCharge, reconcileFlatQuantity, unitText } from '@/lib/billing/units';

export type FormattableLine = Pick<InvoiceItem, 'rateType' | 'hours'>
  & Partial<Pick<InvoiceItem, 'rate' | 'amount'>>
  & { unit?: string };

/** Effective quantity for a line: hourly uses recorded hours; flat reconciles qty × rate vs amount. */
function effectiveLineQuantity(it: FormattableLine) {
  if (it.rateType !== 'flat') return Number(it.hours) || 0;
  return reconcileFlatQuantity(it).quantity;
}

/** One fixed charge with no unit (including legacy flat lines whose hours held tracked time): printed as its amount alone. */
export function isPlainLine(it: FormattableLine) {
  return it.rateType === 'flat' && (!reconcileFlatQuantity(it).reliable || isPlainCharge(effectiveLineQuantity(it), it.unit));
}

/*
 * One way to print an invoice line in every template. Fixed charges store
 * their quantity in `hours` and their price per unit in `rate`, so a
 * two-day charge prints 2 × $750, never 1. Older flat-fee lines that recorded
 * tracked hours instead of a billable quantity read as a plain charge, so
 * "3.5 × $600 = $600" never appears. Hourly rates keep their "/h".
 */

/**
 * The quantity column. Printed invoices show the number alone ("2", "1.5")
 * when the description and rate already say what it counts: tracked hours,
 * and lines saved with one of the older unit codes, which print exactly as
 * they always have. A unit someone typed is part of the wording, so it
 * prints as written ("3 Rounds", "2 Half days"). In the app, `{ units: true }`
 * adds the word to every line ("2 days", "1.5 hours").
 */
export function itemQuantity(it: FormattableLine, opts: { units?: boolean } = {}) {
  const q = effectiveLineQuantity(it);
  // A plain charge (one, no unit) is just its amount: no "1", no repeated price.
  if (!opts.units && isPlainLine(it)) return '';
  const n = String(Math.round(q * 100) / 100);
  const unit = it.unit ? it.unit : it.rateType === 'hourly' ? 'hour' : '';
  const typed = it.rateType !== 'hourly' && !!cleanUnit(unit) && !isLegacyUnit(cleanUnit(unit));
  if (!opts.units && !typed) return n;
  const words = unitText(unit, q);
  return words ? `${n} ${words}` : n;
}

export function itemRate(it: Pick<InvoiceItem, 'rateType' | 'rate'> & Partial<Pick<InvoiceItem, 'hours' | 'amount'>> & { unit?: string }, currency: string) {
  if (it.hours !== undefined && isPlainLine(it as FormattableLine)) return '';
  return it.rateType === 'hourly' ? `${formatCurrency(it.rate, currency)}/h` : formatCurrency(it.rate, currency);
}

/**
 * The client's address as issued. Invoices saved before documents were kept
 * have no record of it, so a reconstructed copy leaves it out rather than
 * showing today's address as if it had been on the invoice.
 */
export function useIssuedClientAddress(invoice: Invoice) {
  return invoice.snapshot ? invoice.snapshot.clientAddress : '';
}
