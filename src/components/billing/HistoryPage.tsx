import { useMemo, useState } from 'react';
import { storedToMinor } from '@/lib/billing/money';
import { Search, X } from 'lucide-react';
import { addMonths, format, parseISO, startOfMonth, startOfYear } from 'date-fns';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { MenuOption } from '@/components/PaperMenuOption';
import { useBillingStore, type Invoice } from '@/store/billingStore';
import { useInvoiceStyleStore } from '@/store/invoiceStyleStore';
import { useCurrentTime } from '@/hooks/useCurrentTime';
import { generateInvoicePdf } from '@/lib/renderInvoicePdf';
import { isPlainLine, itemQuantity } from '@/components/analytics/invoice-templates/lineFormat';
import { useInvoiceRows } from '@/components/analytics/invoice-templates/invoiceRows';
import { clientKeyOf, dueText, formatMinor, getBillingRepository, newOpKey, parseMoney, standing, type Standing } from '@/lib/billing';

/*
 * History: every issued invoice, newest first, in the Archive's language.
 * Client in the main type, number and date beneath, one status in words
 * (overdue in warm red), the amount. A row opens the invoice and its actions.
 */

const toMinor = storedToMinor;

export function invoiceStanding(inv: Invoice, today: string) {
  return standing({ ...inv, totalMinor: toMinor(inv.total, inv.currency) }, today);
}

export function StatusText({ s, today }: { s: Standing; today: string }) {
  if (s.kind === 'void') return <span>Voided</span>;
  if (s.kind === 'draft') return <span>Draft</span>;
  if (s.kind === 'paid') return <span>{s.paidOn ? `Paid ${format(parseISO(s.paidOn), 'MMM d')}` : 'Paid'}</span>;
  return <span data-overdue={s.overdueDays > 0 || undefined}>{dueText(s, today)}</span>;
}

const presets: { key: string; label: string; from: (today: Date) => Date }[] = [
  { key: 'month', label: 'This month', from: t => startOfMonth(t) },
  { key: 'quarter', label: 'Last three months', from: t => startOfMonth(addMonths(t, -2)) },
  { key: 'year', label: 'This year', from: t => startOfYear(t) },
];

export function HistoryPage({ clientKey, clientName, onClearClient, onOpen }: {
  clientKey?: string; clientName?: string; onClearClient: () => void; onOpen: (invoiceId: string) => void;
}) {
  const invoices = useBillingStore(s => s.invoices);
  const { dateStr: today } = useCurrentTime();
  const [query, setQuery] = useState('');
  const [range, setRange] = useState<{ start: string; end: string } | null>(null);
  const [rangeOpen, setRangeOpen] = useState(false);

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return invoices
      .filter(inv => inv.status !== 'draft')
      .filter(inv => !clientKey || clientKeyOf(inv.clientId, inv.clientName) === clientKey)
      .filter(inv => {
        const day = (inv.snapshot?.issueDate ?? inv.issuedAt).slice(0, 10);
        return !range || (day >= range.start && day <= range.end);
      })
      .filter(inv => !needle || [inv.clientName, inv.invoiceNumber, inv.notes, ...inv.items.map(i => i.description)]
        .join('\n').toLowerCase().includes(needle))
      .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
  }, [invoices, clientKey, range, query]);

  const label = range ? `${format(parseISO(range.start), 'MMM d')} – ${format(parseISO(range.end), 'MMM d')}` : 'All dates';

  return (
    <>
      <div className="paper-billing-tools">
        <label className="paper-search">
          <Search size={16} strokeWidth={1.5} aria-hidden />
          <input autoComplete="off" data-1p-ignore data-lpignore="true" type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search invoices" aria-label="Search invoices" />
          {query && <button type="button" aria-label="Clear search" onClick={() => setQuery('')}><X size={14} /></button>}
        </label>
        <Popover open={rangeOpen} onOpenChange={setRangeOpen}>
          <PopoverTrigger asChild><button type="button" className="paper-quiet-button" data-active={range ? true : undefined}>{label}</button></PopoverTrigger>
          <PopoverContent align="end" className="paper-pop paper-menu-pop w-72 p-1.5 z-[70]">
            <MenuOption checked={!range} onClick={() => setRange(null)}>All dates</MenuOption>
            {presets.map(p => {
              const value = { start: format(p.from(parseISO(today)), 'yyyy-MM-dd'), end: today };
              return <MenuOption key={p.key} checked={range?.start === value.start && range?.end === value.end} onClick={() => setRange(value)}>{p.label}</MenuOption>;
            })}
            <div className="paper-pop-dates">
              <label>From<input autoComplete="off" data-1p-ignore data-lpignore="true" type="date" value={range?.start ?? ''} onChange={e => e.target.value && setRange(r => ({ start: e.target.value, end: r?.end ?? today }))} /></label>
              <label>To<input autoComplete="off" data-1p-ignore data-lpignore="true" type="date" value={range?.end ?? ''} onChange={e => e.target.value && setRange(r => ({ start: r?.start ?? e.target.value, end: e.target.value }))} /></label>
            </div>
          </PopoverContent>
        </Popover>
      </div>
      {clientKey && (
        <p className="paper-column-note">{clientName ?? 'One client'}<button type="button" onClick={onClearClient}>Show all clients</button></p>
      )}
      {rows.length === 0 ? (
        <div className="paper-history-empty">
          {invoices.some(i => i.status !== 'draft')
            ? <><p>No invoices match</p><button type="button" onClick={() => { setQuery(''); setRange(null); onClearClient(); }}>Clear search and filters</button></>
            : <><p>No invoices yet</p><p>Invoices you issue appear here.</p></>}
        </div>
      ) : (
        <ul className="paper-billing-rows paper-history-list paper-htable">
          <li className="paper-htable-head" aria-hidden="true">
            <span>Client</span><span>Invoice</span><span>Issued</span><span>Status</span><span>Amount</span>
          </li>
          {rows.map(inv => {
            const s = invoiceStanding(inv, today);
            const issued = inv.snapshot?.issueDate ?? inv.issuedAt.slice(0, 10);
            const amount = s.kind === 'outstanding' ? s.balanceMinor : toMinor(inv.total, inv.currency);
            return (
              <li key={inv.id} className="paper-htable-row">
                <button type="button" className="paper-htable-button" onClick={() => onOpen(inv.id)}
                  aria-label={`${inv.clientName || 'No client'}, ${inv.invoiceNumber}, ${formatMinor(amount, inv.currency)}`}>
                  <span className="paper-ht-client">{inv.clientName || 'No client'}</span>
                  <span className="paper-ht-meta">
                    <span className="paper-ht-number">{inv.invoiceNumber}</span>
                    <span className="paper-ht-date">{format(parseISO(issued), 'MMM d, yyyy')}</span>
                  </span>
                  <span className="paper-ht-status"><StatusText s={s} today={today} /></span>
                  <span className="paper-ht-amount paper-num" data-void={s.kind === 'void' || undefined}>{formatMinor(amount, inv.currency)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

/** One invoice with what can be done to it. */
export function InvoiceDetail({ invoiceId, onMessage }: { invoiceId: string; onMessage: (m: string) => void }) {
  const inv = useBillingStore(s => s.invoices.find(i => i.id === invoiceId));
  const invoices = useBillingStore(s => s.invoices);
  const loaded = useBillingStore(s => s.loaded);
  const loadError = useBillingStore(s => s.loadError);
  const style = useInvoiceStyleStore(s => s.style);
  const { dateStr: today } = useCurrentTime();
  const [paying, setPaying] = useState(false);
  const [downloadFailed, setDownloadFailed] = useState(false);
  const repo = getBillingRepository();

  if (!inv) return <div className="paper-history-empty"><p>This invoice is no longer available</p></div>;
  const s = invoiceStanding(inv, today);
  const issued = inv.snapshot?.issueDate ?? inv.issuedAt.slice(0, 10);
  const blocked = !repo.available || !loaded || !!loadError;
  const repeated = invoices.filter(i => i.id !== inv.id && i.status !== 'draft' && i.invoiceNumber === inv.invoiceNumber).length;
  const download = async () => {
    try { await generateInvoicePdf(inv, style); setDownloadFailed(false); } catch { setDownloadFailed(true); }
  };

  return (
    <>
      <h2 className="paper-tag-heading">{inv.clientName || 'No client'}</h2>
      <p className="paper-summary-sub">
        {inv.invoiceNumber} · issued {format(parseISO(issued), 'MMM d, yyyy')} · <StatusText s={s} today={today} />
        {inv.sentAt ? ` · sent ${format(parseISO(inv.sentAt), 'MMM d')}` : ''}
        {!inv.snapshot ? ' · earlier invoice' : ''}
        {repeated ? ` · ${repeated === 1 ? 'another invoice has' : `${repeated} other invoices have`} the same number; each keeps it as issued` : ''}
        {inv.status === 'paid' && !inv.paidAt && !inv.payments?.length ? ' · payment date not recorded' : ''}
      </p>
      <div className="paper-summary">
        <p><span className="paper-summary-num">{formatMinor(s.kind === 'outstanding' ? s.balanceMinor : toMinor(inv.total, inv.currency), inv.currency)}</span> {s.kind === 'outstanding' ? 'outstanding' : s.kind === 'void' ? 'voided' : 'total'}</p>
        {s.kind === 'outstanding' && s.paidMinor > 0 && <p data-dim><span className="paper-summary-num">{formatMinor(s.paidMinor, inv.currency)}</span> received</p>}
      </div>

      <section className="paper-section" aria-label="Lines">
        <InvoiceLines inv={inv} />
        <p className="paper-invoice-total"><span>Total</span><span className="paper-num">{formatMinor(toMinor(inv.total, inv.currency), inv.currency)}</span></p>
      </section>

      {downloadFailed && <p className="paper-billing-alert" role="alert">The download did not finish. The invoice itself is unchanged.</p>}
      <p className="paper-billing-actions">
        <button type="button" onClick={download}>{inv.snapshot ? (downloadFailed ? 'Download again' : 'Download') : 'Download reconstructed copy'}</button>
        {s.kind === 'outstanding' && <button type="button" disabled={blocked} onClick={() => setPaying(v => !v)}>Record payment</button>}
        {s.kind !== 'void' && !inv.sentAt && inv.snapshot && (
          <button type="button" disabled={blocked} onClick={async () => {
            const r = await repo.markSent(newOpKey(), inv.id, new Date().toISOString());
            onMessage('error' in r ? r.error : `${inv.invoiceNumber} marked sent.`);
          }}>Mark sent</button>
        )}
        {inv.allocations && s.kind === 'outstanding' && s.paidMinor === 0 && (
          <VoidButton disabled={blocked} onConfirm={async () => {
            const r = await repo.voidInvoice(newOpKey(), inv.id);
            onMessage('error' in r ? r.error : `${inv.invoiceNumber} voided. Its work is available to invoice again.`);
          }} />
        )}
      </p>
      {!repo.available && <p className="paper-billing-meta">Payments, sent and void arrive with the billing update.</p>}
      {paying && s.kind === 'outstanding' && (
        <PaymentForm balanceMinor={s.balanceMinor} currency={inv.currency} today={today}
          onSubmit={async (amountMinor, receivedOn, reference) => {
            const r = await repo.recordPayment(newOpKey(), inv.id, { amountMinor, receivedOn, reference });
            if ('error' in r) return r.error;
            setPaying(false);
            onMessage(`${formatMinor(amountMinor, inv.currency)} recorded on ${inv.invoiceNumber}.`);
            return null;
          }} />
      )}
      <Payments inv={inv} disabled={blocked} onReverse={async (paymentId, reason) => {
        const r = await repo.reversePayment(newOpKey(), inv.id, paymentId, reason);
        onMessage('error' in r ? r.error : 'Payment reversed.');
      }} />
    </>
  );
}

export function InvoiceLines({ inv }: { inv: Invoice }) {
  // Organized by project, like the invoice itself.
  const rows = useInvoiceRows(inv);
  return (
    <ul className="paper-billing-lines">
      {rows.map(row => row.kind === 'group' ? (
        <li key={row.key} className="paper-billing-line-group">
          <div className="paper-billing-line">
            <span>{row.label}</span><span />
            <span className="paper-num">{row.amount === null ? '' : formatMinor(row.amount, inv.currency)}</span>
          </div>
        </li>
      ) : (
        <li key={row.item.id} data-indent={row.indent || undefined}>
          <div className="paper-billing-line">
            <span>{row.label ?? (row.item.description || 'Untitled line')}</span>
            {/* A plain charge (one, no unit, or legacy tracked-hours flat line) is just its amount. */}
            <span>{isPlainLine(row.item) ? ''
              : `${itemQuantity(row.item, { units: true })} × ${formatMinor(toMinor(row.item.rate, inv.currency), inv.currency)}${row.item.rateType === 'hourly' ? '/h' : ''}`}</span>
            <span className="paper-num">{formatMinor(toMinor(row.item.amount, inv.currency), inv.currency)}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

function Payments({ inv, disabled, onReverse }: { inv: Invoice; disabled: boolean; onReverse: (id: string, reason: string) => void }) {
  const [reversing, setReversing] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const payments = inv.payments ?? [];
  if (!payments.length) return null;
  const reversed = new Set(payments.filter(p => p.reverses).map(p => p.reverses));
  return (
    <section className="paper-section" aria-label="Payments">
      <h3 className="paper-section-title">Payments</h3>
      <ul className="paper-billing-payments">
        {payments.map(p => (
          <li key={p.id}>
            <span>{p.reverses ? `Reversed · ${p.reason}` : `Received ${format(parseISO(p.receivedOn), 'MMM d, yyyy')}${p.reference ? ` · ${p.reference}` : ''}`}</span>
            <span className="paper-num">{p.reverses ? '−' : ''}{formatMinor(p.amountMinor, p.currency)}</span>
            {!p.reverses && !reversed.has(p.id) && !disabled && (reversing === p.id ? (
              <span className="paper-billing-inline">
                <input autoComplete="off" data-1p-ignore data-lpignore="true" aria-label="Reason for reversal" value={reason} onChange={e => setReason(e.target.value)} placeholder="Reason" />
                <button type="button" disabled={!reason.trim()} onClick={() => { onReverse(p.id, reason); setReversing(null); setReason(''); }}>Reverse</button>
              </span>
            ) : <button type="button" onClick={() => setReversing(p.id)}>Reverse…</button>)}
          </li>
        ))}
      </ul>
    </section>
  );
}

function PaymentForm({ balanceMinor, currency, today, onSubmit }: {
  balanceMinor: number; currency: string; today: string; onSubmit: (amountMinor: number, receivedOn: string, reference?: string) => Promise<string | null>;
}) {
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today);
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form className="paper-billing-form" onSubmit={async e => {
      e.preventDefault();
      const parsed = parseMoney(amount, currency);
      if ('error' in parsed) { setError(parsed.error); return; }
      setBusy(true);
      const err = await onSubmit(parsed.minor, date, reference.trim() || undefined);
      setBusy(false);
      setError(err);
    }}>
      <label>Amount<input autoComplete="off" data-1p-ignore data-lpignore="true" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} placeholder={(balanceMinor / 100).toFixed(2)} autoFocus /></label>
      <label>Received<input autoComplete="off" data-1p-ignore data-lpignore="true" type="date" value={date} max={today} onChange={e => setDate(e.target.value)} /></label>
      <label>Reference<input autoComplete="off" data-1p-ignore data-lpignore="true" value={reference} onChange={e => setReference(e.target.value)} placeholder="Optional" /></label>
      <button type="submit" className="is-primary" disabled={busy || !amount}>Record</button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

function VoidButton({ onConfirm, disabled }: { onConfirm: () => void; disabled?: boolean }) {
  const [confirming, setConfirming] = useState(false);
  return confirming
    ? <span className="paper-billing-inline">Voiding keeps the number in history and releases its work. <button type="button" onClick={() => { setConfirming(false); onConfirm(); }}>Void invoice</button> <button type="button" onClick={() => setConfirming(false)}>Cancel</button></span>
    : <button type="button" disabled={disabled} onClick={() => setConfirming(true)}>Void…</button>;
}

