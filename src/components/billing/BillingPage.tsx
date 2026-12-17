import { useEffect, useMemo, useRef, useState } from 'react';
import { storedToMinor } from '@/lib/billing/money';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { OutArrow } from '@/components/OutArrow';
import { format, parseISO } from 'date-fns';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { MenuOption } from '@/components/PaperMenuOption';
import { useBillingStore, type Invoice } from '@/store/billingStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useTaskStore } from '@/store/taskStore';
import { useInvoiceStyleStore } from '@/store/invoiceStyleStore';
import { useClientStore } from '@/store/clientStore';
import { useCurrentTime } from '@/hooks/useCurrentTime';
import { useBillingOverview, useBillingSettings } from '@/hooks/useBillingData';
import { useBillingLabels } from '@/hooks/useBillingLabels';
import { formatMinutes } from '@/lib/analytics';
import {
  billingMode, invoiceWritesAllowed, clientSetupAllowed, formatMinor, groupByProject, hourlyAmount, isPlainCharge, readRange, totalsByCurrency, unitLabel,
  type ClientGroup, type ProjectIssue, type ProjectSummary,
} from '@/lib/billing';
import { InvoiceSheet, type SheetRequest } from './InvoiceSheet';
import { useBillingNavStore } from '@/store/billingNavStore';
import { useEarlierWorkStore } from '@/store/earlierWorkStore';
import { ClientDetail, ClientsPage, NAMED_CLIENT, NO_CLIENT } from './ClientsPage';
import { HistoryPage, InvoiceDetail, StatusText, invoiceStanding } from './HistoryPage';
import { InvoiceStyler } from '@/components/analytics/InvoiceStyler';
import { EarlierReview, EarlierSummary } from './EarlierReview';

/*
 * Billing has three destinations, each filling the same page:
 *   Billing  what to invoice, and who owes me
 *   Clients  who I work for and what I charge
 *   History  what I invoiced and received
 * A client, an invoice or the invoice editor open in place with a way back.
 * Invoice appearance and business details live under Options.
 */

type View =
  | { kind: 'billing'; open?: string }
  | { kind: 'clients' }
  | { kind: 'client'; id: string; tag?: string }
  | { kind: 'history'; clientKey?: string; clientName?: string }
  | { kind: 'invoice'; id: string; back: View }
  /** Review previous billing for one client, project and currency. */
  | { kind: 'earlier'; key: string }
  | { kind: 'sheet'; request: SheetRequest };

const toMinor = storedToMinor;

/** Shown in the style editor before any invoice exists. Fictional. */
const EXAMPLE_INVOICE: Invoice = {
  id: 'example', invoiceNumber: 'INV-2026-001', clientName: 'Example client', clientId: null, status: 'invoiced', currency: 'USD',
  subtotal: 1800, total: 1800, notes: '', rangeStart: null, rangeEnd: null, issuedAt: '2026-12-15T12:00:00.000Z', paidAt: null,
  items: [
    { id: 'a', invoiceId: 'example', tagValue: '', description: 'Shoot day', rateType: 'flat', hours: 2, rate: 750, amount: 1500 },
    { id: 'b', invoiceId: 'example', tagValue: '', description: 'Preproduction', rateType: 'hourly', hours: 4, rate: 75, amount: 300 },
  ],
};


export function BillingOverlay({ open, onClose }: { open: boolean; onClose: () => void }) {
  useBillingLoad(open);
  const [view, setView] = useState<View>({ kind: 'billing' });
  const [message, setMessage] = useState<string | null>(null);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [stylerOpen, setStylerOpen] = useState(false);
  const invoices = useBillingStore(s => s.invoices);
  useBillingStore(s => s.ledgerAvailable);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => { if (!open) { setView({ kind: 'billing' }); setMessage(null); } }, [open]);
  // Opened from a tag's "Billing settings": go straight to its client and project.
  const pending = useBillingNavStore(s => s.request);
  const effective = useBillingSettings();
  useEffect(() => {
    if (!open || !pending) return;
    const r = useBillingNavStore.getState().take();
    if (!r) return;
    // The client the project shows under (a saved one, or the one its earlier invoices went to).
    const shown = r.tag ? effective.find(s => s.tagValue === r.tag) : undefined;
    const clientId = r.clientId ?? shown?.clientId ?? null;
    const named = shown?.clientName.trim();
    setView(clientId ? { kind: 'client', id: clientId, tag: r.tag }
      : r.tag ? { kind: 'client', id: named ? NAMED_CLIENT + named : NO_CLIENT, tag: r.tag } : { kind: 'clients' });
  }, [open, pending, effective]);
  const go = (next: View) => guard(() => { setView(next); setMessage(null); scroller.current?.scrollTo({ top: 0 }); });

  // Unsaved pricing edits are never dropped silently: leaving asks first.
  const unsaved = useBillingNavStore(s => s.unsaved);
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  function guard(fn: () => void) {
    if (useBillingNavStore.getState().unsaved.length > 0) setLeaving(() => fn);
    else fn();
  }
  const close = () => guard(onClose);

  const section = view.kind === 'clients' || view.kind === 'client' ? 'clients'
    : view.kind === 'history' || (view.kind === 'invoice' && view.back.kind === 'history') ? 'history'
      : view.kind === 'invoice' && view.back.kind === 'client' ? 'clients' : 'billing';
  const back: { label: string; to: View } | null =
    // The Billing tab is right there; back from a client always means the client list.
    view.kind === 'client' ? { label: 'Clients', to: { kind: 'clients' } }
      : view.kind === 'earlier' ? { label: 'Billing', to: { kind: 'billing' } }
      : view.kind === 'invoice' ? { label: view.back.kind === 'history' ? 'History' : view.back.kind === 'client' ? 'Client' : 'Billing', to: view.back }
        : null;

  return (
    <AnimatePresence>
      {open && (
        <motion.div ref={scroller} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}
          className="paper-library paper-billing fixed inset-0 z-50 overflow-y-auto">
          {view.kind === 'sheet' ? (
            <InvoiceSheet request={view.request} range={readRange(false, '', '')}
              onClose={note => { go({ kind: 'billing' }); if (note) setMessage(note); }} />
          ) : (
            <div className="paper-column paper-billing-page">
              <header className="paper-column-head paper-billing-head">
                {back ? (
                  <button type="button" className="paper-back" onClick={() => go(back.to)}><ChevronLeft size={18} strokeWidth={1.5} aria-hidden /> {back.label}</button>
                ) : (
                  <h1 className="paper-library-heading">{section === 'clients' ? 'Clients' : section === 'history' ? 'History' : 'Billing'}</h1>
                )}
                <nav className="paper-billing-nav" aria-label="Billing">
                  {(['billing', 'clients', 'history'] as const).map(k => (
                    <button key={k} type="button" className="paper-tabtext is-small" aria-current={section === k ? 'page' : undefined}
                      aria-pressed={section === k} onClick={() => go({ kind: k } as View)}>
                      {k === 'billing' ? 'Billing' : k === 'clients' ? 'Clients' : 'History'}
                    </button>
                  ))}
                  <Popover open={optionsOpen} onOpenChange={setOptionsOpen}>
                    <PopoverTrigger asChild><button type="button" className="paper-tabtext is-small">Options</button></PopoverTrigger>
                    <PopoverContent align="end" className="paper-pop paper-menu-pop w-64 p-1.5 z-[70]">
                      <button type="button" className="paper-pop-option" onClick={() => { setOptionsOpen(false); setStylerOpen(true); }}>Invoice appearance and business details</button>
                      <button type="button" className="paper-pop-option" onClick={() => { setOptionsOpen(false); window.dispatchEvent(new CustomEvent('toggle-archive')); }}>Archive</button>
                    </PopoverContent>
                  </Popover>
                  <button type="button" aria-label="Close billing" onClick={close} className="paper-icon-button"><X size={18} strokeWidth={1.5} /></button>
                </nav>
              </header>

              {billingMode() === 'read-only' && (
                <p className="paper-billing-viewonly" role="note">{clientSetupAllowed() ? "Client and project setup is available. Existing pricing and invoicing are paused for now." : "View only. Billing changes and invoicing are paused in this version while the invoice update is tested; everything shown is your current billing."}</p>
              )}
              {billingMode() === 'editing' && <p className="paper-billing-viewonly" role="note">Projects, pricing and charges are editable. Invoice issuing is paused until the ledger is connected.</p>}
              {leaving && unsaved.length > 0 && (
                <div className="paper-billing-alert" role="alertdialog" aria-label="Unsaved pricing">
                  <p>{unsaved.join(', ')} {unsaved.length === 1 ? 'has' : 'have'} pricing changes that are not saved.</p>
                  <p className="paper-billing-actions">
                    <button type="button" className="is-primary" onClick={() => setLeaving(null)}>Keep editing</button>
                    <button type="button" onClick={() => {
                      const fn = leaving; setLeaving(null);
                      useBillingNavStore.setState({ unsaved: [] });
                      fn();
                    }}>Discard changes</button>
                  </p>
                </div>
              )}
              {message && <p className="paper-column-note" role="status">{message}<button type="button" onClick={() => setMessage(null)}>Dismiss</button></p>}

              {view.kind === 'billing' && (
                <BillingHome key={view.open ?? 'home'} initialOpen={view.open} onCreate={request => go({ kind: 'sheet', request })}
                  onOpenInvoice={id => go({ kind: 'invoice', id, back: { kind: 'billing' } })}
                  onClients={() => go({ kind: 'clients' })}
                  onReviewEarlier={key => go({ kind: 'earlier', key })}
                  // A project without a client opens on that list, at the project, never the generic Clients page.
                  onOpenProject={(clientId, tag, clientName) => go({ kind: 'client', id: clientId ?? (clientName?.trim() ? NAMED_CLIENT + clientName.trim() : NO_CLIENT), tag })} />
              )}
              {view.kind === 'clients' && <ClientsPage onOpen={id => go({ kind: 'client', id })} />}
              {view.kind === 'client' && (
                <ClientDetail key={`${view.id}:${view.tag ?? ''}`} clientId={view.id} initialTag={view.tag} onMessage={setMessage}
                  onHistory={(clientKey, clientName) => go({ kind: 'history', clientKey, clientName })}
                  onOpenInvoice={id => go({ kind: 'invoice', id, back: view })}
                  onUnbilled={clientKey => go({ kind: 'billing', open: clientKey })}
                  onCreateInvoice={(clientKey, currency) => go({ kind: 'sheet', request: { kind: 'new', clientKey, currency } })} />
              )}
              {view.kind === 'history' && (
                <HistoryPage clientKey={view.clientKey} clientName={view.clientName}
                  onClearClient={() => go({ kind: 'history' })}
                  onOpen={id => go({ kind: 'invoice', id, back: view })} />
              )}
              {view.kind === 'invoice' && <InvoiceDetail invoiceId={view.id} onMessage={setMessage} />}
              {view.kind === 'earlier' && <EarlierReview reviewKey={view.key} onDone={() => go({ kind: 'billing' })} />}
            </div>
          )}
          <InvoiceStyler open={stylerOpen} onClose={() => setStylerOpen(false)}
            previewInvoice={invoices.find(i => i.status !== 'draft') ?? EXAMPLE_INVOICE} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function BillingHome({ initialOpen, onCreate, onOpenInvoice, onClients, onOpenProject, onReviewEarlier }: {
  initialOpen?: string; onCreate: (request: SheetRequest) => void; onOpenInvoice: (id: string) => void; onClients: () => void;
  onOpenProject: (clientId: string | null, tag: string, clientName?: string) => void; onReviewEarlier: (key: string) => void;
}) {
  const loaded = useBillingStore(s => s.loaded);
  const loading = useBillingStore(s => s.loading);
  const loadError = useBillingStore(s => s.loadError);
  const load = useBillingStore(s => s.load);
  const invoices = useBillingStore(s => s.invoices);
  useBillingStore(s => s.ledgerAvailable);
  const categories = useLibraryStore(s => s.categories);
  const tasks = useTaskStore(s => s.tasks);
  const style = useInvoiceStyleStore(s => s.style);
  const { dateStr: today } = useCurrentTime();

  const [rangeOn, setRangeOn] = useState(false);
  const [rangeStart, setRangeStart] = useState('');
  const [rangeEnd, setRangeEnd] = useState('');
  const range = readRange(rangeOn, rangeStart, rangeEnd);
  const overview = useBillingOverview({ range: range.kind === 'range' ? range.range : undefined });
  // Arriving from a client's Unbilled amount opens that client's work.
  const [open, setOpen] = useState<Set<string>>(() => new Set(initialOpen
    ? overview.groups.filter(g => g.clientKey === initialOpen).map(g => g.clientKey + g.currency) : []));

  const labels = useBillingLabels();
  const labelOf = labels.path;
  const taskTitle = (id: string) => tasks.find(t => t.id === id)?.title ?? 'Task no longer on the schedule';

  const unbilled = overview.groups.filter(g => g.amountMinor > 0 && g.clientKey !== 'none');
  const drafts = invoices.filter(i => i.status === 'draft');
  const outstanding = invoices.filter(i => i.status !== 'draft' && i.status !== 'void')
    .map(inv => ({ inv, s: invoiceStanding(inv, today) }))
    .filter(x => x.s.kind === 'outstanding')
    .sort((a, b) => (a.s.kind === 'outstanding' && b.s.kind === 'outstanding'
      ? (b.s.overdueDays - a.s.overdueDays) || (a.s.dueDate ?? '9').localeCompare(b.s.dueDate ?? '9') : 0));

  const unbilledTotals = totalsByCurrency(unbilled.map(g => ({ currency: g.currency, amountMinor: g.amountMinor })));
  const outstandingTotals = totalsByCurrency(outstanding.map(x => ({ currency: x.inv.currency, amountMinor: x.s.kind === 'outstanding' ? x.s.balanceMinor : 0 })));

  const answers = useEarlierWorkStore(s => s.answers);
  const answer = (questionId: string, choice: string) => useEarlierWorkStore.setState(s => ({
    answers: [...s.answers.filter(a => a.questionId !== questionId), { questionId, choice }],
  }));
  const review = useMemo(() => {
    const out: { key: string; title: string; reason: string; open?: () => void; setup?: boolean; question?: NonNullable<typeof overview.continuity>['questions'][number] }[] = [];
    // Automatic comparison: one targeted question only where the answer changes what can be invoiced.
    const answered = new Set(answers.filter(a => a.choice === 'later').map(a => a.questionId));
    for (const q of overview.continuity?.questions ?? []) {
      if (answered.has(q.id)) continue;
      // Why first, then the question.
      out.push({ key: `q:${q.id}`, title: `${q.clientName || 'No client'} · ${labelOf(q.projectTag)}`, reason: q.reason, question: q });
    }
    if (overview.projects.some(p => p.issues.some(i => i.kind === 'history-unavailable'))) {
      out.push({ key: 'history-unavailable', title: 'Billing history', reason: 'Not everything loaded, so no work is offered as available yet. Nothing was changed.' });
    }
    // Work under a grouping folder: what was invoiced before is history, not setup. Only
    // newer work on a tag that was billed before can be money waiting for a price.
    for (const r of overview.review) {
      if (r.invoicedThrough === undefined) {
        // Baseline model: unchanged.
        out.push({ key: `tag:${r.tag}`, title: labelOf(r.tag), reason: `${formatMinutes(r.minutes)} of work has no rate or client yet.`, setup: true });
      } else if (r.invoicedThrough && r.newerMinutes > 0) {
        out.push({ key: `tag:${r.tag}`, title: labelOf(r.tag), reason: `${formatMinutes(r.newerMinutes)} since its last invoice · Missing price`, setup: true });
      }
    }
    // Earlier invoices: one quiet row per client, project and currency, opening its review.
    for (const r of overview.earlier?.review ?? []) {
      out.push({ key: `earlier:${r.key}`, title: `${r.clientName || 'No client'} · ${labelOf(r.projectTag)}`, reason: earlierText(r), open: () => onReviewEarlier(r.key) });
    }
    // One row per project, only where something keeps money from being invoiced:
    // "Color · 5h 15m · Missing client and rate". Never part of the Unbilled total.
    for (const p of overview.projects) {
      const issues = p.issues.filter(issue => issue.kind !== 'earlier-review' && issue.kind !== 'history-unavailable' && affectsMoney(issue, p));
      if (!issues.length) continue;
      const missing = issues.flatMap(i => (i.kind === 'missing-client' ? ['client'] : i.kind === 'missing-rate' ? ['rate'] : i.kind === 'needs-price' ? ['price'] : []));
      const other = issues.filter(i => i.kind !== 'missing-client' && i.kind !== 'missing-rate' && i.kind !== 'needs-price').map(i => issueText(i, p)).filter((t): t is string => !!t);
      const amount = p.amountMinor + p.waitingMinor;
      const what = amount > 0 ? formatMinor(amount, p.currency) : p.availableMinutes > 0 ? formatMinutes(p.availableMinutes) : '';
      const parts = [
        ...(missing.length ? [`${what ? `${what} · ` : ''}Missing ${missing.join(' and ')}`] : []),
        ...other,
      ];
      out.push({ key: `project:${p.tag}`, title: labelOf(p.tag), reason: parts.join(' '), open: () => onOpenProject(p.clientId, p.tag, p.clientName), setup: true });
    }
    return out;
    // labelOf reads the current tag names.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overview, labels, answers]);

  const toggle = (key: string) => setOpen(prev => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const blocked = !loaded || !!loadError;

  return (
    <>
      {loadError && (
        <div className="paper-billing-alert" role="alert">
          <p>Billing history did not load, so amounts may be incomplete and invoicing is paused.</p>
          <button type="button" onClick={() => load()} disabled={loading}>{loading ? 'Retrying…' : 'Retry'}</button>
        </div>
      )}

      {/* Two columns on a desktop: each total heads its own list. */}
      <div className="paper-billing-columns">
        <section className="paper-billing-col" aria-label="Unbilled">
          <p className="paper-billing-total">{(unbilledTotals.length ? unbilledTotals : [{ currency: style.defaultCurrency || 'USD', amountMinor: 0 }]).map(t => formatMinor(t.amountMinor, t.currency)).join(' + ')}</p>
          <div className="paper-section-head">
            <h2 className="paper-section-title">Unbilled{range.kind === 'range' ? ` · ${shortRange(range.range.start, range.range.end)}` : ''}</h2>
            <RangeControl on={rangeOn} start={rangeStart} end={rangeEnd}
              onChange={(on, s, e) => { setRangeOn(on); setRangeStart(s); setRangeEnd(e); }} />
          </div>
          {range.kind === 'incomplete' && <p className="paper-column-note">{range.message}</p>}
          {unbilled.length === 0 ? (
            <div className="paper-history-empty">
              {overview.projects.length === 0
                ? <><p>No billable work yet</p><p>Add a client and a project to see what each client owes.</p>
                    <button type="button" onClick={onClients}>Set up billing</button>
                    {import.meta.env.MODE === 'sample' && !location.search.includes('preview=billing') && (
                      <button type="button" onClick={() => { location.search = '?preview=billing'; }}>Open the billing sample</button>
                    )}</>
                : <><p>Nothing unbilled{range.kind === 'range' ? ' in these dates' : ''}</p><p>Completed billable work appears here.</p></>}
            </div>
          ) : (
            <ul className="paper-billing-rows">
              {unbilled.map(g => (
                <ClientRow key={`${g.clientKey}|${g.currency}`} group={g} open={open.has(g.clientKey + g.currency)}
                  onToggle={() => toggle(g.clientKey + g.currency)} labelOf={labelOf} taskTitle={taskTitle}
                  blocked={blocked || range.kind === 'incomplete'} filtered={range.kind === 'range'}
                  onCreate={() => onCreate({ kind: 'new', clientKey: g.clientKey, currency: g.currency })}
                  onOpenProject={tag => onOpenProject(g.clientId, tag, g.clientName)} />
              ))}
            </ul>
          )}
        </section>

        <section className="paper-billing-col" aria-label="Outstanding">
          <p className="paper-billing-total">{(outstandingTotals.length ? outstandingTotals : [{ currency: style.defaultCurrency || 'USD', amountMinor: 0 }]).map(t => formatMinor(t.amountMinor, t.currency)).join(' + ')}</p>
          <div className="paper-section-head"><h2 className="paper-section-title">Outstanding</h2></div>
          {outstanding.length === 0 ? (
            <p className="paper-billing-meta">Nothing outstanding. Issued invoices appear here until they are paid.</p>
          ) : (
            <ul className="paper-billing-rows">
              {outstanding.map(({ inv, s }) => (
                <OutstandingRow key={inv.id} inv={inv} today={today} balance={s.kind === 'outstanding' ? s.balanceMinor : 0} onOpen={() => onOpenInvoice(inv.id)} />
              ))}
            </ul>
          )}
        </section>
      </div>

      {(review.length > 0 || (overview.continuity?.answered.length ?? 0) > 0) && (
        <section className="paper-section" aria-label="Needs review">
          <div className="paper-section-head">
            <h2 className="paper-section-title">{review.length ? 'Needs review' : 'Your answers'}</h2>
            {review.some(r => r.setup) && billingMode() !== 'read-only' && <button type="button" className="paper-quiet-button" onClick={onClients}>Set up in Clients</button>}
          </div>
          <ul className="paper-billing-review">
            {review.map(r => (
              <li key={r.key}>
                {r.open
                  ? <button type="button" className="paper-billing-project-link" onClick={r.open}>{r.title}</button>
                  : <span>{r.title}</span>}
                <span>{r.reason}</span>
                {r.question && (
                  <span className="paper-billing-question-text">
                    {r.question.text} {r.question.heldMinor ? `${formatMinor(r.question.heldMinor, r.question.currency)}` : formatMinutes(r.question.heldMinutes)} waits for your answer and is not counted as unbilled.
                  </span>
                )}
                {r.question && (
                  <span className="paper-billing-actions paper-billing-question">
                    {r.question.options.map(o => (
                      <button key={o.id} type="button" onClick={() => answer(r.question!.id, o.id)}>
                        {o.label}{o.detail ? <span className="paper-billing-meta"> · {o.detail}</span> : null}
                      </button>
                    ))}
                    <button type="button" onClick={() => onReviewEarlier(`auto:${r.question!.projectTag}`)}>Review details</button>
                  </span>
                )}
              </li>
            ))}
          </ul>
          {(overview.continuity?.answered.length ?? 0) > 0 && (
            <ul className="paper-billing-review paper-billing-answered" aria-label="Your answers">
              {overview.continuity!.answered.map(a => (
                <li key={a.id}>
                  <span>{a.clientName || 'No client'} · {labelOf(a.projectTag)}</span>
                  <span>{a.text}: {a.choiceLabel}. <button type="button" className="paper-billing-inline-link" onClick={() => useEarlierWorkStore.setState(s => ({ answers: s.answers.filter(x => x.questionId !== a.id) }))}>Change</button></span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {drafts.length > 0 && (
        <section className="paper-section" aria-label="Drafts">
          <h2 className="paper-section-title">Drafts</h2>
          <ul className="paper-billing-rows">
            {drafts.map(d => (
              <li key={d.id} className="paper-billing-row">
                <button type="button" className="paper-billing-main" onClick={() => onCreate({ kind: 'resume', invoiceId: d.id })}>
                  <span className="paper-billing-name">Resume draft · {d.clientName}</span>
                  <span className="paper-billing-meta">Saved {format(parseISO(d.issuedAt), 'MMM d')} · not counted as unbilled or outstanding</span>
                </button>
                <span className="paper-billing-amount paper-num">{formatMinor(toMinor(d.total, d.currency), d.currency)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

    </>
  );
}

function OutstandingRow({ inv, today, balance, onOpen }: { inv: Invoice; today: string; balance: number; onOpen: () => void }) {
  const s = invoiceStanding(inv, today);
  return (
    <li className="paper-billing-row is-history">
      <button type="button" className="paper-billing-main" onClick={onOpen}>
        <span className="paper-billing-name">{inv.clientName || 'No client'}</span>
        <span className="paper-billing-meta">{inv.invoiceNumber}{s.kind === 'outstanding' && s.paidMinor > 0 ? ` · ${formatMinor(s.paidMinor, inv.currency)} received` : ''}</span>
      </button>
      <span className="paper-billing-status"><StatusText s={s} today={today} /></span>
      <span className="paper-billing-amount paper-num">{formatMinor(balance, inv.currency)}</span>
    </li>
  );
}

/** Setup gaps matter only when they keep an amount from being invoiced. */
function affectsMoney(issue: ProjectIssue, p: ProjectSummary) {
  const money = p.amountMinor > 0 || p.waitingMinor > 0 || p.availableMinutes > 0;
  switch (issue.kind) {
    case 'missing-client': return money;
    case 'missing-rate': return p.availableMinutes > 0;
    default: return true;
  }
}

function issueText(issue: ProjectIssue, p: ProjectSummary) {
  const viewOnly = billingMode() === 'read-only';
  switch (issue.kind) {
    case 'missing-client': {
      const amount = p.amountMinor + p.waitingMinor;
      const what = amount > 0 ? formatMinor(amount, p.currency) : `${formatMinutes(p.availableMinutes)} of work`;
      return viewOnly ? `${what} is waiting for a client.` : `${what} is waiting for a client. Choose one before invoicing.`;
    }
    case 'missing-rate': return `${formatMinutes(p.availableMinutes)} of work has no hourly rate.`;
    case 'needs-price': return `${formatMinutes(issue.minutes)} of work and no price yet. Set a fixed fee or an hourly rate.`;
    case 'unsupported-currency': return `${p.currency} is not supported for invoices.`;
    case 'legacy-review': return `${formatMinutes(issue.minutes)} of earlier work may already be on ${issue.invoiceNumbers.join(', ')} (${formatMinutes(issue.coveredMinutes)} billed). It is held until you review it.`;
    case 'over-allocated': return 'A task was shortened after it was billed. Check the billed time.';
    case 'earlier-review': return `${formatMinutes(issue.reviewMinutes)} of earlier work to review.`;
    case 'history-unavailable': return 'Billing history did not load completely.';
  }
}

function earlierText(r: { reviewMinutes: number; reservedMinutes: number; excessMinutes: number; heldMinor: number; currency: string; invoiceNumbers: string[]; reasons: string[] }) {
  const parts: string[] = [];
  if (r.reasons.includes('identity-conflict') && r.reviewMinutes === 0) parts.push('An earlier invoice names a different client or currency; it is not matched to this work');
  else if (r.reviewMinutes > 0) parts.push(`${formatMinutes(r.reviewMinutes)} may already be on ${r.invoiceNumbers.join(', ')}`);
  else parts.push(`${r.invoiceNumbers.join(', ')} recorded hours with no matching work`);
  if (r.heldMinor > 0) parts.push(`${formatMinor(r.heldMinor, r.currency)} in fees held`);
  if (r.excessMinutes > 0) parts.push(`${formatMinutes(r.excessMinutes)} more than the work found`);
  if (r.reservedMinutes > 0) parts.push(`${formatMinutes(r.reservedMinutes)} also in a draft`);
  return `${parts.join(' · ')}.`;
}

function shortRange(start: string, end: string) {
  return `${format(parseISO(start), 'MMM d')} – ${format(parseISO(end), 'MMM d')}`;
}

/**
 * A client in Unbilled: client, then its projects, then each project's charges.
 *
 *   Alder Films                 $2,890
 *     › Coast                   $2,750
 *     › Dead Mans Tales           $140
 *     Create invoice
 *
 * Priced subtags count toward their project (Preproduction is part of Coast).
 * Opening a project shows its lines and completed work, with a way to its pricing.
 */
function ClientRow({ group, open, onToggle, labelOf, taskTitle, onCreate, onOpenProject, blocked, filtered }: {
  group: ClientGroup; open: boolean; onToggle: () => void; labelOf: (t: string) => string; filtered: boolean;
  taskTitle: (id: string) => string; onCreate: () => void; onOpenProject: (tag: string) => void; blocked: boolean;
}) {
  const [projectOpen, setProjectOpen] = useState<string | null>(null);
  const lineOf = useBillingLabels().line;
  const [workOpen, setWorkOpen] = useState<string | null>(null);
  const projects = group.projects.filter(p => p.amountMinor > 0);
  const sections = groupByProject(projects, p => p.tag, group.projects.map(p => p.tag));
  const nameOf = (tag: string) => labelOf(tag).split(' / ').pop() || tag;
  /** A member's own name inside its project: "Preproduction" under Coast, "Time" for the project itself. */
  const within = (project: string, tag: string) => (tag === project ? '' : labelOf(tag).split(' / ').slice(labelOf(project).split(' / ').length).join(' / '));
  return (
    <li className="paper-billing-row" data-open={open || undefined}>
      <button type="button" className="paper-billing-main" aria-expanded={open} onClick={onToggle}>
        <span className="paper-billing-name">{group.clientName}</span>
        <span className="paper-billing-meta">{rootNames(sections.map(s => nameOf(s.tag)))}{group.currency !== 'USD' ? ` · ${group.currency}` : ''}</span>
      </button>
      <span className="paper-billing-amount paper-num">{formatMinor(group.amountMinor, group.currency)}</span>
      {open && (
        <div className="paper-billing-detail">
          <ul className="paper-billing-projects">
            {sections.map(section => {
              const amount = section.items.reduce((s, p) => s + p.amountMinor, 0);
              const expanded = projectOpen === section.tag;
              // One line under the project: the project's amount already says it.
              const single = section.items.reduce((n, p) => n + (p.rateType === 'hourly' && p.availableMinutes > 0 ? 1 : 0) + p.charges.filter(c => c.remaining > 0).length, 0) === 1;
              return (
                <li key={section.tag} data-open={expanded || undefined}>
                  <button type="button" className="paper-billing-project" aria-expanded={expanded} onClick={() => setProjectOpen(expanded ? null : section.tag)}>
                    <ChevronRight size={14} strokeWidth={1.5} aria-hidden className="paper-billing-project-chevron" />
                    <span>{nameOf(section.tag)}</span>
                    {sections.length > 1 && <span className="paper-num">{formatMinor(amount, group.currency)}</span>}
                  </button>
                  {expanded && (
                    <div className="paper-billing-project-detail">
                      <ul className="paper-billing-lines">
                        {section.items.map(p => {
                          const own = within(section.tag, p.tag);
                          return (
                            <li key={p.tag}>
                              {/* Its hourly time, then its fixed charges. */}
                              {p.rateType === 'hourly' && p.availableMinutes > 0 && (
                                <div className="paper-billing-line">
                                  <span>{own || 'Time'}</span>
                                  <span>{formatMinutes(p.availableMinutes)} × {formatMinor(p.rateMinor, p.currency)}/h</span>
                                  <span className="paper-num">{single ? '' : formatMinor(hourlyAmount(p.rateMinor, p.availableMinutes), p.currency)}</span>
                                </div>
                              )}
                              {p.charges.filter(c => c.remaining > 0).map(c => (
                                <div key={c.id} className="paper-billing-line">
                                  <span>{(c.description && lineOf(c.description, p.tag)) || own || 'Fixed fee'}</span>
                                  <span>{isPlainCharge(c.remaining, c.unit) ? '' : `${c.remaining} ${unitLabel(c.unit, c.remaining)} × ${formatMinor(c.unitMinor, p.currency)}`.replace(/\s+×/, ' ×')}</span>
                                  <span className="paper-num">{single ? '' : formatMinor(c.amountMinor, p.currency)}</span>
                                </div>
                              ))}
                              {p.earlier && p.rateType === 'hourly' && <EarlierSummary p={p} filtered={filtered} />}
                              {p.work.some(w => w.earlier) && (
                                <button type="button" className="paper-billing-work-toggle" aria-expanded={workOpen === `${p.tag}:earlier`}
                                  onClick={() => setWorkOpen(workOpen === `${p.tag}:earlier` ? null : `${p.tag}:earlier`)}>
                                  Earlier work · {formatMinutes(p.work.filter(w => w.earlier).reduce((s, w) => s + w.minutes, 0))}
                                </button>
                              )}
                              {workOpen === `${p.tag}:earlier` && (
                                <ul className="paper-billing-work">
                                  {p.work.filter(w => w.earlier).sort((a, b) => a.date.localeCompare(b.date)).map(w => (
                                    <li key={w.taskId} data-done>
                                      <span>{format(parseISO(w.date), 'MMM d')}</span>
                                      <span>{taskTitle(w.taskId)}</span>
                                      <span className="paper-num">{formatMinutes(w.minutes)}</span>
                                    </li>
                                  ))}
                                </ul>
                              )}
                              {p.work.some(w => !w.earlier) && (
                                <button type="button" className="paper-billing-work-toggle" aria-expanded={workOpen === p.tag}
                                  onClick={() => setWorkOpen(workOpen === p.tag ? null : p.tag)}>
                                  {p.rateType === 'hourly' ? `${p.earlier ? 'Newer work' : 'Completed work'}${own ? ` · ${own}` : ''}` : `${formatMinutes(p.completedMinutes)} of completed work under this fee`}
                                </button>
                              )}
                              {workOpen === p.tag && (
                                <ul className="paper-billing-work">
                                  {[...p.work].filter(w => !w.earlier).sort((a, b) => a.date.localeCompare(b.date)).map(w => (
                                    <li key={w.taskId} data-done={w.remaining === 0 || undefined}>
                                      <span>{format(parseISO(w.date), 'MMM d')}</span>
                                      <span>{taskTitle(w.taskId)}</span>
                                      <span className="paper-num">{w.held ? 'held' : w.remaining < w.minutes ? `${formatMinutes(w.minutes)} completed · ${formatMinutes(w.remaining)} available` : formatMinutes(w.minutes)}</span>
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                      <button type="button" className="paper-quiet-button paper-billing-pricing-link" onClick={() => onOpenProject(section.tag)}>
                        {billingMode() === 'read-only' ? `${nameOf(section.tag)} in Clients` : `Edit ${nameOf(section.tag)} pricing`}<OutArrow />
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {invoiceWritesAllowed() && (
            <p className="paper-billing-actions">
              <button type="button" className="is-primary" disabled={blocked} onClick={onCreate}>Create invoice</button>
            </p>
          )}
        </div>
      )}
    </li>
  );
}

function rootNames(labels: string[]) {
  return [...new Set(labels.map(l => l.split(' / ')[0]))].join(', ');
}


function RangeControl({ on, start, end, onChange }: { on: boolean; start: string; end: string; onChange: (on: boolean, start: string, end: string) => void }) {
  const [openPop, setOpenPop] = useState(false);
  return (
    <Popover open={openPop} onOpenChange={setOpenPop}>
      <PopoverTrigger asChild>
        <button type="button" className="paper-quiet-button" data-active={on || undefined}>{on && start && end ? shortRange(start, end) : on ? 'Choose dates' : 'All dates'}</button>
      </PopoverTrigger>
      <PopoverContent align="end" className="paper-pop paper-menu-pop w-72 p-1.5 z-[70]">
        <MenuOption checked={!on} onClick={() => onChange(false, start, end)}>All completed work</MenuOption>
        <MenuOption checked={on} onClick={() => onChange(true, start, end)}>Work between dates</MenuOption>
        {on && (
          <div className="paper-pop-dates">
            <label>From<input type="date" value={start} onChange={e => onChange(true, e.target.value, end)} /></label>
            <label>To<input type="date" value={end} onChange={e => onChange(true, start, e.target.value)} /></label>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}


export function useBillingLoad(open: boolean) {
  const loaded = useBillingStore(s => s.loaded);
  const loading = useBillingStore(s => s.loading);
  const loadError = useBillingStore(s => s.loadError);
  const load = useBillingStore(s => s.load);
  const styleLoaded = useInvoiceStyleStore(s => s.loaded);
  const loadStyle = useInvoiceStyleStore(s => s.load);
  const clientsLoaded = useClientStore(s => s.loaded);
  const loadClients = useClientStore(s => s.load);
  useEffect(() => { if (open && !loaded && !loading && !loadError) load(); }, [open, loaded, loading, loadError, load]);
  useEffect(() => { if (open && !styleLoaded) loadStyle(); }, [open, styleLoaded, loadStyle]);
  useEffect(() => { if (open && !clientsLoaded) loadClients(); }, [open, clientsLoaded, loadClients]);
}


