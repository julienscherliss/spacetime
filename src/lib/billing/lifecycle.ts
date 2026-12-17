/*
 * Invoice states after issue: payments, balance, due dates and overdue.
 * Everything here is derived from recorded facts, never stored separately,
 * so a reversal or void always leaves a consistent picture.
 */
import { differenceInCalendarDays, parseISO, addDays, format } from 'date-fns';
import type { MinorUnits } from './money';

export interface PaymentRecord {
  id: string;
  invoiceId: string;
  amountMinor: MinorUnits;
  currency: string;
  /** yyyy-MM-dd, the day the money arrived. */
  receivedOn: string;
  reference?: string;
  /** Set on a reversal: the payment it cancels. */
  reverses?: string;
  reason?: string;
  createdAt: string;
}

export type Terms = 'receipt' | 'net15' | 'net30' | 'custom';

export const TERMS_LABELS: Record<Terms, string> = {
  receipt: 'Due on receipt', net15: 'Net 15', net30: 'Net 30', custom: 'Custom date',
};

/** Calendar arithmetic on yyyy-MM-dd strings, so time zones and DST never shift a day. */
export function dueDateFor(terms: Terms, issueDate: string, custom?: string) {
  if (terms === 'custom') return custom || issueDate;
  const days = terms === 'receipt' ? 0 : terms === 'net15' ? 15 : 30;
  return format(addDays(parseISO(issueDate), days), 'yyyy-MM-dd');
}

export function netPaid(payments: PaymentRecord[]): MinorUnits {
  return payments.reduce((s, p) => s + (p.reverses ? -p.amountMinor : p.amountMinor), 0);
}

export type Standing =
  | { kind: 'draft' }
  | { kind: 'void' }
  | { kind: 'paid'; paidOn: string | null }
  | { kind: 'outstanding'; balanceMinor: MinorUnits; paidMinor: MinorUnits; dueDate: string | null; overdueDays: number };

export interface StandingInput {
  status: string;
  totalMinor: MinorUnits;
  dueDate?: string | null;
  payments?: PaymentRecord[];
  /** Older invoices recorded paid with a date but no payment rows. */
  paidAt?: string | null;
}

/** Where an invoice stands on a given local calendar day. Due today is still on time. */
export function standing(inv: StandingInput, today: string): Standing {
  if (inv.status === 'draft') return { kind: 'draft' };
  if (inv.status === 'void') return { kind: 'void' };
  const payments = inv.payments ?? [];
  if (payments.length === 0 && inv.status === 'paid') return { kind: 'paid', paidOn: inv.paidAt ? inv.paidAt.slice(0, 10) : null };
  const paid = netPaid(payments);
  const balance = inv.totalMinor - paid;
  if (balance <= 0) {
    const last = payments.filter(p => !p.reverses).map(p => p.receivedOn).sort().pop() ?? null;
    return { kind: 'paid', paidOn: last };
  }
  // Older invoices have no due date: never call them overdue.
  const due = inv.dueDate ?? null;
  const overdueDays = due ? Math.max(0, differenceInCalendarDays(parseISO(today), parseISO(due))) : 0;
  return { kind: 'outstanding', balanceMinor: balance, paidMinor: paid, dueDate: due, overdueDays };
}

export function dueText(s: Extract<Standing, { kind: 'outstanding' }>, today: string) {
  if (!s.dueDate) return 'No due date';
  if (s.overdueDays > 0) return `${s.overdueDays} ${s.overdueDays === 1 ? 'day' : 'days'} overdue`;
  if (s.dueDate === today) return 'Due today';
  return `Due ${format(parseISO(s.dueDate), 'MMM d')}`;
}

export type PaymentCheck = { ok: true } | { ok: false; error: string };

/** A payment may not exceed the balance, and must be in the invoice's currency. */
export function checkPayment(inv: StandingInput & { currency: string }, amountMinor: MinorUnits, currency: string): PaymentCheck {
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) return { ok: false, error: 'Enter an amount greater than zero.' };
  if (currency !== inv.currency) return { ok: false, error: `This invoice is in ${inv.currency}.` };
  if (inv.status === 'void' || inv.status === 'draft') return { ok: false, error: 'Payments can only be recorded on issued invoices.' };
  const balance = inv.totalMinor - netPaid(inv.payments ?? []);
  if (amountMinor > balance) return { ok: false, error: 'That is more than the balance. Overpayments are not supported yet.' };
  return { ok: true };
}

export function checkReversal(payments: PaymentRecord[], paymentId: string): PaymentCheck {
  const original = payments.find(p => p.id === paymentId && !p.reverses);
  if (!original) return { ok: false, error: 'That payment was not found.' };
  if (payments.some(p => p.reverses === paymentId)) return { ok: false, error: 'That payment is already reversed.' };
  if (netPaid(payments) - original.amountMinor < 0) return { ok: false, error: 'Reversing this would leave a negative balance.' };
  return { ok: true };
}
