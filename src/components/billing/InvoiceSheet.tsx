import { useEffect, useMemo, useRef, useState } from 'react';
import { minorToStored, storedToMinor } from '@/lib/billing/money';
import { ChevronLeft } from 'lucide-react';
import { useBillingStore, type Invoice } from '@/store/billingStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useInvoiceStyleStore, type InvoiceStyle } from '@/store/invoiceStyleStore';
import { useClientStore } from '@/store/clientStore';
import { useCurrentTime } from '@/hooks/useCurrentTime';
import { useBillingOverview } from '@/hooks/useBillingData';
import { generateInvoicePdf } from '@/lib/renderInvoicePdf';
import { formatMinutes } from '@/lib/analytics';
import { useBillingLabels } from '@/hooks/useBillingLabels';
import { InvoiceRender } from '@/components/analytics/invoice-templates/InvoiceRender';
import { UnitField } from './UnitField';
import { measureKeepBlocks, pageGeometry, planPages } from '@/lib/invoicePages';
import {
  READ_ONLY_REASON, INVOICE_EDITING_REASON, invoiceWritesAllowed, TERMS_LABELS, billingMode, blankManualLine, draftItems, draftTotal, dueDateFor, formatMinor, getBillingRepository, groupByProject, groupTagOf, isBlankLine,
  lineAmount, newOpKey, parseMoney, setLineMinutes, splitLine, startDraft, validateDraft,
  type Draft, type DraftLine, type ProjectSummary, type RangeState, type Terms,
} from '@/lib/billing';

/*
 * The invoice editor: one client, one currency, lines organized by project
 * (subtags sit under their project), a total. Every eligible project is
 * included; untick one to leave it unbilled for a later invoice. Lines can be
 * added inside a project, or outside any under "Other". The project sections
 * carry through to the preview, the PDF and History.
 * Review invoice shows the exact document; Issue & download is the only step
 * that fixes a number. Closing never issues or marks anything sent.
 */

export type SheetRequest =
  | { kind: 'new'; clientKey: string; currency: string; projectTags?: string[] }
  | { kind: 'resume'; invoiceId: string };

type Step = 'edit' | 'review' | 'issued';


export function InvoiceSheet({ request, range, onClose }: { request: SheetRequest; range: RangeState; onClose: (note?: string) => void }) {
  const invoices = useBillingStore(s => s.invoices);
  const loaded = useBillingStore(s => s.loaded);
  const loadError = useBillingStore(s => s.loadError);
  const createInvoice = useBillingStore(s => s.createInvoice);
  const nextInvoiceNumber = useBillingStore(s => s.nextInvoiceNumber);
  const categories = useLibraryStore(s => s.categories);
  const style = useInvoiceStyleStore(s => s.style);
  const clients = useClientStore(s => s.clients);
  const { dateStr: today } = useCurrentTime();
  const repo = getBillingRepository();

  const saved = request.kind === 'resume' ? invoices.find(i => i.id === request.invoiceId) : undefined;
  const overview = useBillingOverview({ range: range.kind === 'range' ? range.range : undefined, excludeInvoiceId: saved?.id });
  const labels = useBillingLabels();
  const labelOf = labels.path;

  // A new session per request: never carry a previous client's lines or notes.
  const [draft, setDraft] = useState<Draft | null>(() => {
    if (request.kind === 'resume') {
      return saved ? { id: saved.id, revision: saved.revision ?? 1, clientKey: saved.clientId ? `id:${saved.clientId}` : `name:${saved.clientName.toLowerCase()}`,
        clientId: saved.clientId, clientName: saved.clientName, currency: saved.currency, lines: saved.draftLines ?? [] } : null;
    }
    const group = overview.groups.find(g => g.clientKey === request.clientKey && g.currency === request.currency);
    // A line reads as its name within its project ("Preproduction" under Coast); edited text is kept verbatim.
    return group ? startDraft(group, tag => labels.display(tag).label, request.projectTags) : null;
  });
  const initial = useRef(JSON.stringify(draft));
  const [notes, setNotes] = useState(saved?.notes ?? '');
  const [number, setNumber] = useState(() => draft ? nextInvoiceNumber({ clientId: draft.clientId, clientName: draft.clientName }) : '');
  const [issueDate, setIssueDate] = useState(today);
  const [terms, setTerms] = useState<Terms>('net30');
  const [customDue, setCustomDue] = useState('');
  const [step, setStep] = useState<Step>('edit');
  const [confirmClose, setConfirmClose] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<Invoice | null>(null);
  const [pdfFailed, setPdfFailed] = useState(false);
  // One key per intended action: a double click or retry cannot issue twice.
  const issueKey = useRef(newOpKey());
  const saveKey = useRef(newOpKey());

  const projectsByTag = useMemo(() => new Map(overview.projects.map(p => [p.tag, p])), [overview.projects]);
  // Projects organize the invoice. A priced subtag (coast/prep) belongs to its project (coast).
  const projectTags = useMemo(() => overview.projects.map(p => p.tag), [overview.projects]);
  const groupOf = (l: DraftLine) => groupTagOf(l.projectTag, projectTags);
  const groupLabel = (tag: string) => (tag ? labelOf(tag).split(' / ').pop() || tag : 'Other');
  // Projects left off this invoice stay unbilled, ready for another one.
  const [excluded, setExcluded] = useState<Set<string>>(() => new Set());
  const active: Draft | null = draft ? { ...draft, lines: draft.lines.filter(l => !excluded.has(groupOf(l))) } : null;
  const dueDate = dueDateFor(terms, issueDate, customDue);
  const client = draft?.clientId ? clients.find(c => c.id === draft.clientId) : undefined;
  const problems = active ? validateDraft(active, { projects: overview.projects, range, historyLoaded: loaded && !loadError }) : [];
  // What was last saved, so a saved draft (note included) no longer counts as changed.
  const savedNotes = useRef(saved?.notes ?? '');
  const dirty = JSON.stringify(active) !== initial.current || notes !== savedNotes.current;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      if (step === 'review') setStep('edit');
      else attemptClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  if (!draft || !active) {
    return (
      <div className="paper-column">
        <header className="paper-column-head"><BackButton onClick={() => onClose()} /></header>
        <div className="paper-history-empty"><p>This invoice is no longer available</p><p>The work may already be billed, or the draft was discarded elsewhere.</p></div>
      </div>
    );
  }

  const update = (fn: (d: Draft) => Draft) => { setDraft(d => (d ? fn(d) : d)); saveKey.current = newOpKey(); issueKey.current = newOpKey(); };
  const updateLine = (id: string, patch: (l: DraftLine) => DraftLine) => update(d => ({ ...d, lines: d.lines.map(l => (l.id === id ? patch(l) : l)) }));

  function attemptClose() {
    if (step === 'issued' || !dirty) { onClose(); return; }
    setConfirmClose(true);
  }

  const groups = groupByProject(active.lines.filter(l => !isBlankLine(l)), l => l.projectTag, projectTags);
  const snapshot = {
    clientName: draft.clientName, clientEmail: client?.email ?? '', clientAddress: client?.address ?? '', style, templateVersion: 1,
    // Project names as they are now, so the issued invoice keeps its sections.
    groups: groups.filter(g => g.tag).map(g => ({ tag: g.tag, label: groupLabel(g.tag) })),
  };
  const preview: Invoice = {
    id: active.id, invoiceNumber: number || 'Draft', clientName: active.clientName, clientId: active.clientId, status: 'invoiced',
    currency: active.currency, subtotal: minorToStored(draftTotal(active), active.currency), total: minorToStored(draftTotal(active), active.currency), notes, rangeStart: null, rangeEnd: null,
    issuedAt: `${issueDate}T12:00:00.000Z`, paidAt: null, items: draftItems(active, active.id), dueDate,
    snapshot: { ...snapshot, issueDate },
  };

  const saveDraft = async () => {
    setBusy(true); setError(null);
    const r = await repo.saveDraft(saveKey.current, active, notes);
    setBusy(false);
    if ('error' in r) { setError(r.error); return false; }
    initial.current = JSON.stringify({ ...active, revision: r.value.revision ?? active.revision + 1 });
    savedNotes.current = notes;
    // That save is done; the next one is a new action with its own key.
    saveKey.current = newOpKey();
    setDraft(d => (d ? { ...d, revision: r.value.revision ?? d.revision + 1 } : d));
    return true;
  };

  const issue = async () => {
    if (problems.length) { setError(problems[0].message); return; }
    setBusy(true); setError(null);
    let invoice: Invoice | null = null;
    // One route per build (src/lib/billing/mode.ts): the ledger, or explicitly the
    // original tables. A failed or unsupported ledger request never falls through.
    const mode = billingMode();
    if (!invoiceWritesAllowed()) { setBusy(false); setError(mode === 'editing' ? INVOICE_EDITING_REASON : READ_ONLY_REASON); return; }
    if (mode === 'ledger') {
      const r = await repo.issue(issueKey.current, { draft: active, invoiceNumber: number, issueDate, dueDate, notes, snapshot },
        { projects: overview.projects, range, historyLoaded: loaded && !loadError });
      if ('error' in r) { setBusy(false); setError(r.error); return; }
      invoice = r.value;
    } else {
      // Legacy mode, chosen explicitly for this build: the existing invoice tables, as release 30.
      // Older tables read a tagged flat line as an older fixed-fee invoice for that project, so
      // manual lines stay untagged here (they show under "Other" in History until the ledger is live).
      const manual = new Set(active.lines.filter(l => l.kind === 'manual').map(l => l.id));
      const items = draftItems(active, active.id).map(({ id, tagValue, description, rateType, hours, rate, amount }) => ({ tagValue: manual.has(id) ? '' : tagValue, description, rateType, hours, rate, amount }));
      invoice = await createInvoice({ clientName: active.clientName, clientId: active.clientId, currency: active.currency, notes,
        rangeStart: range.kind === 'range' ? range.range.start : null, rangeEnd: range.kind === 'range' ? range.range.end : null,
        items, invoiceNumber: number });
      if (!invoice) { setBusy(false); setError('The invoice was not saved. Nothing was created; your lines are still here.'); return; }
    }
    setBusy(false);
    setIssued(invoice);
    setStep('issued');
    try { await generateInvoicePdf(invoice, style); setPdfFailed(false); } catch { setPdfFailed(true); }
  };

  if (step === 'issued' && issued) {
    return (
      <div className="paper-column">
        <header className="paper-column-head"><BackButton onClick={() => onClose(`${issued.invoiceNumber} issued to ${issued.clientName}.`)} label="Billing" /></header>
        <h2 className="paper-tag-heading">{issued.invoiceNumber}</h2>
        <p className="paper-summary-sub">Issued to {issued.clientName} · {formatMinor(storedToMinor(issued.total, issued.currency), issued.currency, { exact: true })} · due {dueDate}</p>
        {pdfFailed && <p className="paper-billing-alert" role="alert">The invoice is saved, but the download did not finish.</p>}
        <p className="paper-billing-actions">
          <button type="button" className="is-primary" onClick={async () => { try { await generateInvoicePdf(issued, style); setPdfFailed(false); } catch { setPdfFailed(true); } }}>Download again</button>
          {repo.available && <button type="button" onClick={async () => { await repo.markSent(newOpKey(), issued.id, new Date().toISOString()); onClose(`${issued.invoiceNumber} marked sent.`); }}>Mark sent</button>}
          <button type="button" onClick={() => onClose(`${issued.invoiceNumber} issued to ${issued.clientName}.`)}>Done</button>
        </p>
      </div>
    );
  }

  if (step === 'review') {
    return (
      <div className="paper-column paper-invoice-review">
        <header className="paper-column-head"><BackButton onClick={() => setStep('edit')} label="Edit" /></header>
        <div className="paper-invoice-paper" aria-label="Invoice preview">
          <InvoiceRender invoice={preview} style={style} />
        </div>
        <PageCount invoice={preview} style={style} />
        {error && <p className="paper-billing-alert" role="alert">{error}</p>}
        <p className="paper-billing-actions paper-invoice-bar">
          <span>{formatMinor(draftTotal(active), active.currency, { exact: true })} · {TERMS_LABELS[terms]}</span>
          <button type="button" onClick={() => setStep('edit')}>Back to editing</button>
          {!invoiceWritesAllowed()
            ? <span className="paper-invoice-pages">{billingMode() === 'editing' ? INVOICE_EDITING_REASON : READ_ONLY_REASON}</span>
            : <button type="button" className="is-primary" disabled={busy || problems.length > 0} onClick={issue}>{busy ? 'Issuing…' : 'Issue & download'}</button>}
        </p>
      </div>
    );
  }

  const total = draftTotal(active);
  // Every project with lines, included or not, in the order they first appear.
  const sections = groupByProject(draft.lines, l => l.projectTag, projectTags);
  const several = sections.length > 1;
  const toggleProject = (tag: string) => {
    setExcluded(prev => { const n = new Set(prev); if (n.has(tag)) n.delete(tag); else n.add(tag); return n; });
    saveKey.current = newOpKey(); issueKey.current = newOpKey();
  };
  const addLine = (tag: string) => update(d => {
    const line = { ...blankManualLine(), ...(tag ? { projectTag: tag } : {}) };
    // New lines go at the end of their project.
    const last = d.lines.map(l => groupOf(l)).lastIndexOf(tag);
    const at = tag && last >= 0 ? last + 1 : d.lines.length;
    return { ...d, lines: [...d.lines.slice(0, at), line, ...d.lines.slice(at)] };
  });
  const renderLine = (line: DraftLine) => (
    <LineRow key={line.id} line={line} currency={draft.currency} project={line.projectTag ? projectsByTag.get(line.projectTag) : undefined}
      problems={problems.filter(p => p.lineId === line.id).map(p => p.message)}
      onChange={patch => updateLine(line.id, patch)}
      onSplit={() => update(d => ({ ...d, lines: d.lines.flatMap(l => (l.id === line.id ? splitLine(l) : [l])) }))}
      onRemove={() => update(d => ({ ...d, lines: d.lines.filter(l => l.id !== line.id) }))} />
  );
  return (
    <div className="paper-column paper-invoice-sheet">
      <header className="paper-column-head">
        <BackButton onClick={attemptClose} label="Billing" />
        {repo.available && <button type="button" className="paper-quiet-button" disabled={busy || !dirty} onClick={saveDraft}>Save draft</button>}
      </header>

      <h2 className="paper-tag-heading">{draft.clientName}</h2>
      <p className="paper-summary-sub">
        {draft.currency}{range.kind === 'range' ? ` · work ${range.range.start} to ${range.range.end}` : ' · all unbilled work'}
        {client?.email ? ` · ${client.email}` : ''}
      </p>

      {confirmClose && (
        <div className="paper-billing-alert" role="alertdialog" aria-label="Unsaved invoice">
          <p>This invoice has changes that are not saved.</p>
          <p className="paper-billing-actions">
            {repo.available && <button type="button" onClick={async () => { if (await saveDraft()) onClose('Draft saved.'); }}>Save draft</button>}
            <button type="button" onClick={() => onClose()}>Discard</button>
            <button type="button" className="is-primary" onClick={() => setConfirmClose(false)}>Keep editing</button>
          </p>
        </div>
      )}

      <div className="paper-invoice-fields">
        <label>Invoice number<input autoComplete="off" data-1p-ignore value={number} onChange={e => setNumber(e.target.value)} /></label>
        <label>Issue date<input type="date" value={issueDate} onChange={e => e.target.value && setIssueDate(e.target.value)} /></label>
        <label>Terms
          <select value={terms} onChange={e => setTerms(e.target.value as Terms)}>
            {(Object.keys(TERMS_LABELS) as Terms[]).map(t => <option key={t} value={t}>{TERMS_LABELS[t]}</option>)}
          </select>
        </label>
        {terms === 'custom'
          ? <label>Due date<input type="date" value={customDue} min={issueDate} onChange={e => setCustomDue(e.target.value)} /></label>
          : <label>Due date<output>{dueDate}</output></label>}
      </div>

      <section className="paper-section" aria-label="Lines">
        <div className="paper-invoice-lines" role="table" aria-label="Invoice lines">
          <div className="paper-invoice-line is-head" role="row">
            <span role="columnheader">Description</span><span role="columnheader">Quantity</span><span role="columnheader">Rate</span><span role="columnheader">Amount</span><span />
          </div>
          {sections.map(section => {
            const off = excluded.has(section.tag);
            const subtotal = section.items.reduce((s, l) => s + lineAmount(l), 0);
            // Lines with no project read as before when they are all there is.
            if (!section.tag && !several) return section.items.map(renderLine);
            return (
              <div key={section.tag || 'other'} className="paper-invoice-project" role="rowgroup" data-off={off || undefined}>
                <div className="paper-invoice-project-head" role="row">
                  {several && section.tag ? (
                    <label className="paper-invoice-project-name">
                      <input type="checkbox" checked={!off} onChange={() => toggleProject(section.tag)} aria-label={`Include ${groupLabel(section.tag)} on this invoice`} />
                      <span>{groupLabel(section.tag)}</span>
                    </label>
                  ) : <span className="paper-invoice-project-name"><span>{groupLabel(section.tag)}</span></span>}
                  {/* One project: its name once, no subtotal (the total below is the same). */}
                  {several && <span className="paper-num">{off ? 'Not on this invoice' : formatMinor(subtotal, draft.currency, { exact: true })}</span>}
                </div>
                {!off && section.items.map(renderLine)}
                {!off && section.tag && (
                  <button type="button" className="paper-quiet-button paper-invoice-project-add" onClick={() => addLine(section.tag)}>Add line to {groupLabel(section.tag)}</button>
                )}
              </div>
            );
          })}
        </div>
        <button type="button" className="paper-quiet-button" onClick={() => addLine('')}>{sections.some(s => s.tag) ? 'Add line outside projects' : 'Add line'}</button>
        {excluded.size > 0 && <p className="paper-column-note">{[...excluded].map(groupLabel).join(', ')} {excluded.size === 1 ? 'stays' : 'stay'} unbilled for a later invoice.</p>}
        <p className="paper-invoice-total"><span>Total</span><span className="paper-num">{formatMinor(total, draft.currency, { exact: true })}</span></p>
      </section>

      <section className="paper-section">
        <label className="paper-invoice-notes">Note to client<textarea value={notes} rows={3} onChange={e => setNotes(e.target.value)} placeholder="Shown on the invoice" /></label>
      </section>

      {error && <p className="paper-billing-alert" role="alert">{error}</p>}
      {problems.filter(p => !p.lineId).length > 0 && (
        <ul className="paper-billing-problems">{problems.filter(p => !p.lineId).map(p => <li key={p.message}>{p.message}</li>)}</ul>
      )}
      <p className="paper-billing-actions paper-invoice-bar">
        <span>{formatMinor(total, draft.currency, { exact: true })}</span>
        <button type="button" className="is-primary" disabled={problems.length > 0} onClick={() => { setError(null); setStep('review'); }}>Review invoice</button>
      </p>
    </div>
  );
}

function BackButton({ onClick, label = 'Back' }: { onClick: () => void; label?: string }) {
  return <button type="button" className="paper-back" onClick={onClick}><ChevronLeft size={18} strokeWidth={1.5} aria-hidden /> {label}</button>;
}

/** One editable line. Text inputs keep what is typed; valid values update the draft. */
function LineRow({ line, currency, project, problems, onChange, onSplit, onRemove }: {
  line: DraftLine; currency: string; project?: ProjectSummary; problems: string[];
  onChange: (patch: (l: DraftLine) => DraftLine) => void; onSplit: () => void; onRemove: () => void;
}) {
  const [qty, setQty] = useState(() => String(line.kind === 'time' ? Math.round((line.minutes / 60) * 100) / 100 : line.quantity));
  const [rate, setRate] = useState(() => String(minorToStored(line.rateMinor, currency)));
  const [rateError, setRateError] = useState<string | null>(null);
  const available = project && line.kind === 'time' ? project.availableMinutes : undefined;
  const left = available !== undefined ? Math.max(0, available - line.minutes) : 0;
  const blank = isBlankLine(line);

  return (
    <div className="paper-invoice-line" role="row" data-blank={blank || undefined}>
      <input role="cell" aria-label="Description" value={line.description} placeholder="Description"
        onChange={e => { const v = e.target.value; onChange(l => ({ ...l, description: v })); }} />
      <span role="cell" className="paper-invoice-qty">
        <input aria-label={line.kind === 'time' ? 'Hours' : 'Quantity'} inputMode="decimal" value={qty}
          onChange={e => {
            setQty(e.target.value);
            const n = Number(e.target.value);
            if (!Number.isFinite(n) || n < 0 || e.target.value.trim() === '') return;
            if (line.kind === 'time') onChange(l => setLineMinutes(l, n * 60, project));
            else onChange(l => ({ ...l, quantity: Math.round(n * 100) / 100 }));
          }} />
        {line.kind === 'time' ? <span>hours</span> : (
          <UnitField className="paper-invoice-unit" label="Unit" value={line.unit} quantity={line.quantity}
            onChange={u => onChange(l => ({ ...l, unit: u }))} />
        )}
      </span>
      <span role="cell" className="paper-invoice-rate">
        <input aria-label={line.kind === 'time' ? 'Rate per hour' : 'Rate per unit'} inputMode="decimal" value={rate}
          onChange={e => {
            setRate(e.target.value);
            const parsed = parseMoney(e.target.value, currency);
            if ('error' in parsed) { setRateError(parsed.error); return; }
            setRateError(null);
            onChange(l => ({ ...l, rateMinor: parsed.minor }));
          }} />
      </span>
      <span role="cell" className="paper-num paper-invoice-amount">{blank ? '—' : formatMinor(lineAmount(line), currency, { exact: true })}</span>
      <span role="cell" className="paper-invoice-line-actions">
        <button type="button" onClick={onSplit} aria-label={`Split ${line.description || 'line'}`} disabled={blank}>Split</button>
        <button type="button" onClick={onRemove} aria-label={`Remove ${line.description || 'line'}`}>Remove</button>
      </span>
      {(left > 0 || rateError || problems.length > 0 || blank) && (
        <p className="paper-invoice-line-note">
          {[blank ? 'Add a description to include this line.' : '', rateError ?? '', left > 0 ? `${formatMinutes(left)} stays unbilled for later.` : '', ...problems].filter(Boolean).join(' ')}
        </p>
      )}
    </div>
  );
}

/**
 * How the PDF will paginate, said before issuing. The invoice is laid out
 * offscreen at the PDF's own width (816px) and planned like the export, so
 * the count matches the download.
 */
function PageCount({ invoice, style }: { invoice: Invoice; style: InvoiceStyle }) {
  const host = useRef<HTMLDivElement>(null);
  const [plan, setPlan] = useState<{ pages: number; scale: number } | null>(null);
  const key = JSON.stringify([invoice.items, invoice.notes, invoice.snapshot?.groups, style]);
  useEffect(() => {
    let live = true;
    const measure = async () => {
      try { await document.fonts?.ready; } catch { /* measure anyway */ }
      const el = host.current;
      if (!el || !live) return;
      const p = planPages(el.offsetHeight, measureKeepBlocks(el), pageGeometry(el.offsetWidth));
      setPlan({ pages: p.slices.length, scale: p.scale });
    };
    const id = requestAnimationFrame(() => void measure());
    return () => { live = false; cancelAnimationFrame(id); };
  }, [key]);
  return (
    <>
      <div ref={host} aria-hidden="true" style={{ position: 'fixed', left: -10000, top: 0, width: 816, background: '#fff', pointerEvents: 'none' }}>
        <InvoiceRender invoice={invoice} style={style} />
      </div>
      {plan && plan.pages > 1 && (
        <p className="paper-invoice-pages" role="status">
          Runs to {plan.pages} pages. Pages break between lines, never through one, and are numbered.
        </p>
      )}
      {plan && plan.pages === 1 && plan.scale < 1 && (
        <p className="paper-invoice-pages" role="status">Slightly longer than a page, so the PDF fits it onto one page at {Math.round(plan.scale * 100)}% size.</p>
      )}
    </>
  );
}
