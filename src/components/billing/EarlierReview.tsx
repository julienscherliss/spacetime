import { useMemo, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { useTaskStore } from '@/store/taskStore';
import { useBillingOverview, useEarlierContext } from '@/hooks/useBillingData';
import { useEarlierWorkStore } from '@/store/earlierWorkStore';
import { useBillingLabels } from '@/hooks/useBillingLabels';
import { formatMinutes } from '@/lib/analytics';
import {
  analyzeEarlierWork, closeScope, formatMinor, quantityAmount, summarizeProjects,
  type EarlierDecision, type EarlierInput, type EarlierInvoice, type EarlierLineState, type ProjectSummary,
} from '@/lib/billing';

/*
 * Review previous billing for one client, project and currency.
 *
 * Earlier invoices recorded hours per tag, not which tasks they covered. The
 * work they might cover is held until the owner decides, in one of three ways:
 *   Close earlier work  exclude one reviewed set, keeping exceptions to invoice
 *   Match work          assign exact minutes to an earlier line
 *   Decide later        leave it held; everything else stays usable
 * This version previews each decision and its effect; nothing is saved.
 */

type Path = 'close' | 'match' | 'later';

const PREVIEW_ONLY = 'Preview only. Decisions are not saved in this version, and billing stays view-only.';

export function EarlierReview({ reviewKey, onDone }: { reviewKey: string; onDone: () => void }) {
  if (reviewKey.startsWith('auto:')) return <ContinuityDetails projectTag={reviewKey.slice(5)} onDone={onDone} />;
  return <ManualReview reviewKey={reviewKey} onDone={onDone} />;
}

/**
 * Review details for the automatic comparison: the same calculation and the
 * same numbers as the Billing overview, the earlier invoices as recorded, the
 * earlier work, and only the questions whose answers change money.
 */
function ContinuityDetails({ projectTag, onDone }: { projectTag: string; onDone: () => void }) {
  const overview = useBillingOverview();
  const tasks = useTaskStore(s => s.tasks);
  const ctx = useEarlierContext();
  const labelOf = useBillingLabels().path;
  const p = overview.projects.find(x => x.tag === projectTag);
  const pool = overview.continuity?.pools.find(x => x.projectTag === projectTag);
  const questions = overview.continuity?.questions.filter(q => q.projectTag === projectTag) ?? [];
  const answered = overview.continuity?.answered.filter(a => a.projectTag === projectTag) ?? [];
  const titleOf = (id: string) => tasks.find(t => t.id === id)?.title ?? 'Task no longer on the schedule';
  const answer = (questionId: string, choice: string) => useEarlierWorkStore.setState(s => ({ answers: [...s.answers.filter(a => a.questionId !== questionId), { questionId, choice }] }));
  if (!p) return <section className="paper-section"><p className="paper-billing-meta">This project is no longer billable.</p></section>;
  const lineIds = new Set([...(pool?.lineIds ?? []), ...(overview.continuity?.fees.filter(f => f.projectTag === projectTag).map(f => f.lineId) ?? [])]);
  const invoices = ctx.earlier.filter(i => i.lines.some(l => lineIds.has(l.id))).sort((a, b) => a.issuedAt.localeCompare(b.issuedAt));
  const earlierWork = p.work.filter(w => w.earlier).sort((a, b) => a.date.localeCompare(b.date));
  return (
    <div className="paper-earlier">
      <section className="paper-section">
        <h2 className="paper-earlier-title">{p.clientName || 'No client'} · {labelOf(p.tag)}</h2>
        {pool && (
          <p className="paper-billing-meta">
            Earlier invoices recorded hours for this project, not which tasks they covered. Up to {format(parseISO(pool.cutoff), 'MMM d, yyyy')}:
            {' '}{formatMinutes(pool.completedMinutes)} completed − {formatMinutes(pool.invoicedMinutes)} on earlier invoices
            {pool.issuedMinutes + pool.reservedMinutes ? ` − ${formatMinutes(pool.issuedMinutes + pool.reservedMinutes)} on newer invoices and drafts` : ''}
            {' '}= {formatMinutes(pool.openingMinutes + pool.unresolvedMinutes)} remaining{pool.unresolvedMinutes ? `, of which ${formatMinutes(pool.unresolvedMinutes)} waits for your answer` : ''}.
            {pool.excessMinutes ? ` The earlier invoices list ${formatMinutes(pool.excessMinutes)} more than the recorded work; it is not taken from later work.` : ''}
          </p>
        )}
        {p.earlier && <EarlierSummary p={p} />}
      </section>

      {(questions.length > 0 || answered.length > 0) && (
        <section className="paper-section" aria-label="Questions">
          <h3 className="paper-section-title">{questions.length ? 'To decide' : 'Your answers'}</h3>
          <ul className="paper-billing-review">
            {questions.map(q => (
              <li key={q.id}>
                <span>{q.reason}</span>
                {q.evidence?.length ? (
                  <ul className="paper-billing-work">
                    {q.evidence.map(e => (
                      <li key={e.taskId}><span>{format(parseISO(e.date), 'MMM d')}</span><span>{titleOf(e.taskId)}</span><span className="paper-num">{formatMinutes(e.minutes)}</span></li>
                    ))}
                  </ul>
                ) : null}
                <span className="paper-billing-question-text">{q.text}</span>
                <span className="paper-billing-actions paper-billing-question">
                  {q.options.map(o => (
                    <button key={o.id} type="button" onClick={() => answer(q.id, o.id)}>
                      {o.label}{o.detail ? <span className="paper-billing-meta"> · {o.detail}</span> : null}
                    </button>
                  ))}
                </span>
              </li>
            ))}
            {answered.map(a => (
              <li key={a.id}>
                <span>{a.text}: {a.choiceLabel}.</span>
                <span><button type="button" className="paper-billing-inline-link" onClick={() => useEarlierWorkStore.setState(s => ({ answers: s.answers.filter(x => x.questionId !== a.id) }))}>Change</button></span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="paper-section" aria-label="Earlier invoices">
        <h3 className="paper-section-title">Earlier invoices</h3>
        <ul className="paper-billing-rows">
          {invoices.map(inv => (
            <li key={inv.id} className="paper-billing-row">
              <div className="paper-billing-main">
                <span className="paper-billing-name">{inv.invoiceNumber}</span>
                <span className="paper-billing-meta">Issued {format(parseISO(inv.issuedAt), 'MMM d, yyyy')} · {inv.status === 'paid' ? (inv.paidAt ? `Paid ${format(parseISO(inv.paidAt), 'MMM d, yyyy')}` : 'Paid · date not recorded') : inv.status === 'void' ? 'Void' : 'Outstanding'}</span>
              </div>
              <span className="paper-billing-amount paper-num">{formatMinor(inv.totalMinor, inv.currency)}</span>
              <div className="paper-billing-detail">
                <ul className="paper-billing-lines">
                  {inv.lines.filter(l => lineIds.has(l.id)).map(l => (
                    <li key={l.id} className="paper-billing-line">
                      <span>{l.description || labelOf(l.tagValue)}</span>
                      <span>{l.kind === 'hourly' ? `${formatMinutes(l.minutes)} recorded` : ''}</span>
                      <span className="paper-num">{formatMinor(l.amountMinor, inv.currency)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {earlierWork.length > 0 && (
        <section className="paper-section" aria-label="Earlier work">
          <h3 className="paper-section-title">Earlier work · {formatMinutes(earlierWork.reduce((s, w) => s + w.minutes, 0))}</h3>
          <ul className="paper-billing-work">
            {earlierWork.map(w => (
              <li key={w.taskId} data-done><span>{format(parseISO(w.date), 'MMM d')}</span><span>{titleOf(w.taskId)}</span><span className="paper-num">{formatMinutes(w.minutes)}</span></li>
            ))}
          </ul>
        </section>
      )}
      <p className="paper-billing-actions"><button type="button" onClick={onDone}>Back to Billing</button></p>
    </div>
  );
}

/**
 * A project's earlier invoices, compared automatically:
 *   Completed 40h · Previously invoiced 32h · Available 8h
 * Every row is part of the same completed time, so the arithmetic checks out.
 */
export function EarlierSummary({ p, filtered = false }: { p: ProjectSummary; filtered?: boolean }) {
  const e = p.earlier!;
  const others = e.invoicedClients.filter(c => c.name.trim().toLowerCase() !== p.clientName.trim().toLowerCase());
  const history = others.length > 0 && (
    <p className="paper-billing-meta">
      Earlier invoices went to {e.invoicedClients.map(c => `${c.name || 'no client'} (${formatMinutes(c.minutes)})`).join(' and ')}. All of them count for this project.
    </p>
  );
  if (filtered) {
    // A date filter shows only dated work. The earlier balance has no dates of its own,
    // so it is left out here and from the total above: the two always agree.
    const opening = p.openingMinutes ?? 0;
    return (
      <div className="paper-billing-earlier" aria-label="Earlier invoices">
        <div className="paper-billing-earlier-row"><span>Completed in these dates</span><span className="paper-num">{formatMinutes(p.completedMinutes)}</span></div>
        <div className="paper-billing-earlier-row" data-total><span>Available in these dates</span><span className="paper-num">{formatMinutes(p.availableMinutes)}</span></div>
        {e.availableMinutes > opening && (
          <p className="paper-billing-meta">The earlier balance of {formatMinutes(e.availableMinutes)} has no dates, so it shows with All dates.</p>
        )}
        {history}
      </div>
    );
  }
  const rows: [string, number][] = [
    ['Completed', p.completedMinutes],
    ['Previously invoiced', e.previouslyInvoicedMinutes],
    ...(e.invoicedSinceMinutes ? [['Invoiced since', e.invoicedSinceMinutes] as [string, number]] : []),
    ...(e.reservedMinutes ? [['Reserved in a draft', e.reservedMinutes] as [string, number]] : []),
    ...(e.accountedMinutes ? [['Already accounted for', e.accountedMinutes] as [string, number]] : []),
    ...(e.unresolvedMinutes ? [['Waiting for your answer', e.unresolvedMinutes] as [string, number]] : []),
    // The same number the total uses.
    ['Available', p.availableMinutes],
  ];
  return (
    <div className="paper-billing-earlier" aria-label="Earlier invoices">
      {rows.map(([label, minutes]) => (
        <div key={label} className="paper-billing-earlier-row" data-total={label === 'Available' || undefined}>
          <span>{label}</span><span className="paper-num">{formatMinutes(minutes)}</span>
        </div>
      ))}
      {e.excessMinutes > 0 && (
        <p className="paper-billing-meta">Earlier invoices list {formatMinutes(e.excessMinutes)} more than the recorded work. It is not taken from later work.</p>
      )}
      {history}
    </div>
  );
}


function ManualReview({ reviewKey, onDone }: { reviewKey: string; onDone: () => void }) {
  const ctx = useEarlierContext();
  const tasks = useTaskStore(s => s.tasks);
  const [path, setPath] = useState<Path>('close');

  const input: EarlierInput = useMemo(() => ({
    tasks: ctx.tasks, settings: ctx.settings, claims: { work: ctx.ledger.work, charges: ctx.ledger.charges },
    earlier: ctx.earlier, decisions: ctx.decisions,
  }), [ctx]);
  const analysis = useMemo(() => analyzeEarlierWork(input), [input]);
  const row = analysis.review.find(r => r.key === reviewKey);

  const labelOf = useBillingLabels().path;
  const titleOf = (id: string) => tasks.find(t => t.id === id)?.title ?? 'Task no longer on the schedule';

  if (!row) {
    return (
      <section className="paper-section paper-earlier">
        <p className="paper-billing-meta">Nothing from earlier invoices is waiting for review here.</p>
        <p className="paper-billing-actions"><button type="button" onClick={onDone}>Back to Billing</button></p>
      </section>
    );
  }

  const invoices = ctx.earlier.filter(i => row.invoiceIds.includes(i.id)).sort((a, b) => a.issuedAt.localeCompare(b.issuedAt));
  const lines = analysis.lines.filter(l => row.invoiceIds.includes(l.invoiceId) && (l.projectTag ?? l.tag) === row.projectTag);
  const heldTasks = [...analysis.sources.values()]
    .filter(s => lines.some(l => l.candidateTaskIds.includes(s.taskId)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.taskId.localeCompare(b.taskId));
  const recorded = lines.filter(l => l.kind === 'hourly' && l.status !== 'identity-conflict').reduce((s, l) => s + l.recordedMinutes, 0);
  // One scope for every number: work under these lines' tag, up to the last day they could cover.
  const cutoff = invoices.reduce((d, i) => {
    const end = i.serviceEnd ?? i.issueDay;
    return end > d ? end : d;
  }, '');
  const scoped = [...analysis.sources.values()].filter(s => s.tag === row.projectTag || s.tag.startsWith(`${row.projectTag}/`));
  const before = scoped.filter(s => s.date <= cutoff).reduce((sum, s) => sum + s.completed, 0);
  const after = scoped.filter(s => s.date > cutoff).reduce((sum, s) => sum + s.completed, 0);
  const difference = before - recorded;
  const conflict = lines.some(l => l.status === 'identity-conflict');

  return (
    <div className="paper-earlier">
      <section className="paper-section">
        <h2 className="paper-earlier-title">{row.clientName || 'No client'} · {labelOf(row.projectTag)}</h2>
        <p className="paper-earlier-question">Is there anything from this period you still need to invoice?</p>
        {cutoff && (
          <p className="paper-billing-meta">
            Up to {format(parseISO(cutoff), 'MMM d, yyyy')}: {formatMinutes(before)} completed − {formatMinutes(recorded)} on earlier invoices
            = {difference >= 0 ? `${formatMinutes(difference)} not on them` : `${formatMinutes(-difference)} more invoiced than recorded`}.
            {after > 0 ? ` After that: ${formatMinutes(after)} of newer work, not on these invoices.` : ''}
          </p>
        )}
        <p className="paper-billing-meta">
          The earlier invoices recorded hours, not which tasks they covered, so this work is held instead of being billed twice.
          Their balances are unchanged: an unpaid invoice stays outstanding whatever you decide here.
        </p>
        {row.reservedMinutes > 0 && (
          <p className="paper-billing-meta" data-warn>{formatMinutes(row.reservedMinutes)} of it is also in a saved draft. A draft cannot settle this; review it before issuing that draft.</p>
        )}
        {conflict && <p className="paper-billing-meta" data-warn>An invoice here names a different client or currency, so it is not matched to this work. The tag may have been reused.</p>}
      </section>

      <section className="paper-section" aria-label="Earlier invoices">
        <h3 className="paper-section-title">Earlier invoices</h3>
        <ul className="paper-billing-rows">
          {invoices.map(inv => (
            <EarlierInvoiceRow key={inv.id} inv={inv} lines={lines.filter(l => l.invoiceId === inv.id)} labelOf={labelOf}
              others={inv.lines.length - lines.filter(l => l.invoiceId === inv.id).length} />
          ))}
        </ul>
      </section>

      {heldTasks.length > 0 && (
        <section className="paper-section" aria-label="Work that may be on them">
          <h3 className="paper-section-title">Work that may be on them</h3>
          <ul className="paper-billing-work">
            {heldTasks.map(s => (
              <li key={s.taskId}>
                <span>{format(parseISO(s.date), 'MMM d')}</span>
                <span>{titleOf(s.taskId)}{s.durationAssumed ? ' · no duration, counted as 30m' : ''}</span>
                <span className="paper-num">{formatMinutes(s.completed)}{s.reserved ? ` · ${formatMinutes(s.reserved)} in a draft` : ''}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="paper-section" aria-label="Review previous billing">
        <div className="paper-earlier-paths" role="tablist" aria-label="How to review">
          {([['close', 'Close earlier work'], ['match', 'Match work'], ['later', 'Decide later']] as const).map(([k, label]) => (
            <button key={k} type="button" role="tab" className="paper-tabtext is-small" aria-selected={path === k} aria-pressed={path === k} onClick={() => setPath(k)}>{label}</button>
          ))}
        </div>
        {path === 'close' && <ClosePath input={input} ctx={ctx} projectTag={row.projectTag} invoices={invoices} titleOf={titleOf} />}
        {path === 'match' && <MatchPath input={input} lines={lines} titleOf={titleOf} labelOf={labelOf} />}
        {path === 'later' && (
          <div className="paper-earlier-path">
            <p className="paper-billing-meta">This work stays out of invoicing until you review it. Other projects, and new work after these invoices, stay available. Closing this page or dismissing a notice changes nothing.</p>
            <p className="paper-billing-actions"><button type="button" onClick={onDone}>Back to Billing</button></p>
          </div>
        )}
      </section>
    </div>
  );
}

function EarlierInvoiceRow({ inv, lines, labelOf, others }: { inv: EarlierInvoice; lines: EarlierLineState[]; labelOf: (t: string) => string; others: number }) {
  const status = inv.status === 'paid' ? (inv.paidAt ? `Paid ${format(parseISO(inv.paidAt), 'MMM d, yyyy')}` : 'Paid · date not recorded')
    : inv.status === 'void' ? 'Void' : 'Outstanding';
  const dates = inv.serviceStart && inv.serviceEnd
    ? `Work ${format(parseISO(inv.serviceStart), 'MMM d')} – ${format(parseISO(inv.serviceEnd), 'MMM d')}`
    : 'No work dates recorded';
  return (
    <li className="paper-billing-row">
      <div className="paper-billing-main">
        <span className="paper-billing-name">{inv.invoiceNumber} · Earlier invoice</span>
        <span className="paper-billing-meta">Issued {format(parseISO(inv.issuedAt), 'MMM d, yyyy')} · {dates} · {status}</span>
      </div>
      <span className="paper-billing-amount paper-num">{formatMinor(inv.totalMinor, inv.currency)}</span>
      <div className="paper-billing-detail">
        <ul className="paper-billing-lines">
          {lines.map(l => (
            <li key={l.lineId}>
              <div className="paper-billing-line">
                <span>{l.tag ? labelOf(l.tag) : 'No project'}{l.kind === 'flat' ? ' · fee' : ''}</span>
                <span>{l.kind === 'hourly' ? `${formatMinutes(l.recordedMinutes)} recorded` : ''}</span>
                <span className="paper-num">{formatMinor(l.recordedMinor, inv.currency)}</span>
              </div>
              <p className="paper-earlier-note">{lineNote(l)}</p>
            </li>
          ))}
        </ul>
        {others > 0 && <p className="paper-earlier-note">{others === 1 ? 'One more line' : `${others} more lines`} on this invoice {others === 1 ? 'belongs' : 'belong'} to other projects and {others === 1 ? 'is' : 'are'} reviewed there. The total is as issued.</p>}
      </div>
    </li>
  );
}

function lineNote(l: EarlierLineState): string {
  if (l.status === 'identity-conflict') return 'Different client or currency: not matched to this work.';
  if (l.status === 'resolved') return 'Reviewed.';
  if (l.status === 'invoice-void') return 'Void: holds nothing.';
  if (l.status === 'no-project') return 'No project: kept as recorded money only.';
  const notes: string[] = [];
  if (l.kind === 'hourly') {
    notes.push(`Could cover ${formatMinutes(l.candidateMinutes)} of work${l.notes.includes('dates-missing') ? ' up to the issue date' : ' in its dates'}.`);
    if (l.matchedMinutes) notes.push(`${formatMinutes(l.matchedMinutes)} matched, ${formatMinutes(l.remainderMinutes)} left.`);
    if (l.excessMinutes) notes.push(`${formatMinutes(l.excessMinutes)} more than the work found; never counted against later work.`);
    if (l.notes.includes('hours-rounded')) notes.push('Recorded in decimal hours; rounded to the minute.');
  } else {
    notes.push(l.candidateChargeIds.length ? 'Could cover fees that were ready by this invoice.' : 'No fee on this project was ready by this invoice.');
    if (l.notes.includes('fees-not-chosen')) notes.push('A closed period skipped its fees, so they stay under review.');
  }
  return notes.join(' ');
}

type Ctx = ReturnType<typeof useEarlierContext>;

function projectTotals(ctx: Ctx, tag: string, decisions: EarlierDecision[]) {
  const o = summarizeProjects(ctx.tasks, ctx.settings, ctx.ledger, { earlier: { invoices: ctx.earlier, decisions } });
  return o.projects.find(p => p.tag === tag);
}

function ClosePath({ input, ctx, projectTag, invoices, titleOf }: {
  input: EarlierInput; ctx: Ctx; projectTag: string; invoices: EarlierInvoice[]; titleOf: (id: string) => string;
}) {
  const labels = useBillingLabels();
  const lastIssue = invoices.reduce((d, i) => (i.issueDay > d ? i.issueDay : d), '');
  const [through, setThrough] = useState(lastIssue);
  const [keep, setKeep] = useState<Set<string>>(new Set());
  const [fees, setFees] = useState<Set<string>>(new Set());
  const scope = useMemo(() => closeScope(input, projectTag, through), [input, projectTag, through]);
  const project = ctx.settings.find(s => s.tagValue === projectTag);

  if (!project) {
    return <p className="paper-billing-meta paper-earlier-path">This tag has no billing project today (it may have been renamed), so there is no work to close. Use Match work to confirm what the line covered.</p>;
  }
  const decision: EarlierDecision = {
    id: 'preview-close', kind: 'close', projectTag, through,
    tasks: scope.tasks.filter(t => !keep.has(t.taskId)).map(t => ({ taskId: t.taskId, minutes: t.completed })),
    charges: scope.charges.filter(c => fees.has(c.chargeId)).map(c => ({ chargeId: c.chargeId, quantity: c.quantity })),
    keepTasks: [...keep], keepCharges: scope.charges.filter(c => !fees.has(c.chargeId) && c.held === 0).map(c => c.chargeId),
    lineIds: scope.lineIds,
  };
  const before = projectTotals(ctx, projectTag, input.decisions);
  const after = projectTotals(ctx, projectTag, [...input.decisions, decision]);
  const closed = analyzeEarlierWork({ ...input, decisions: [...input.decisions, decision] });
  const excluded = decision.tasks.reduce((s, t) => s + (closed.sources.get(t.taskId)?.excluded ?? 0), 0);
  const currency = project.currency;
  const toggle = (set: Set<string>, id: string, fn: (s: Set<string>) => void) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); fn(n); };

  return (
    <div className="paper-earlier-path">
      <p className="paper-billing-meta">Close the work up to a date in one step. Tick anything you still need to invoice; it stays available. Closing records that you excluded this work. It says nothing about which invoice paid for which task.</p>
      <label className="paper-earlier-date">Work through <input type="date" value={through} onChange={e => setThrough(e.target.value)} /></label>
      {scope.tasks.length === 0 ? <p className="paper-billing-meta">No work on or before this date.</p> : (
        <ul className="paper-earlier-choices" aria-label="Work in this period">
          {scope.tasks.map(t => (
            <li key={t.taskId}>
              <label>
                <input type="checkbox" checked={keep.has(t.taskId)} onChange={() => toggle(keep, t.taskId, setKeep)} />
                <span>{format(parseISO(t.date), 'MMM d')}</span>
                <span>{titleOf(t.taskId)}</span>
                <span className="paper-num">{formatMinutes(t.completed)}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {scope.charges.length > 0 && (
        <>
          <p className="paper-billing-meta">Fees are never closed with the time. Tick a fee only if an earlier invoice already billed it.</p>
          <ul className="paper-earlier-choices" aria-label="Fees in this period">
            {scope.charges.map(c => (
              <li key={c.chargeId}>
                <label>
                  <input type="checkbox" checked={fees.has(c.chargeId)} onChange={() => toggle(fees, c.chargeId, setFees)} />
                  <span>Fee</span>
                  <span>{labels.line(project.flatItems.find(f => f.id === c.chargeId)?.description || '', project.tagValue) || 'Fixed fee'}{c.held ? ' · may be on an earlier invoice' : ''}</span>
                  <span className="paper-num">{formatMinor(quantityAmount(c.unitMinor, c.quantity), currency)}</span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      <Impact before={before} after={after} currency={currency}
        note={`${keep.size ? `${keep.size} kept to invoice. ` : ''}Undo: reopening this later returns ${formatMinutes(excluded)} to review.`} />
    </div>
  );
}

function MatchPath({ input, lines, titleOf, labelOf }: {
  input: EarlierInput; lines: EarlierLineState[]; titleOf: (id: string) => string; labelOf: (t: string) => string;
}) {
  const open = lines.filter(l => l.status === 'open' && l.kind === 'hourly');
  const [lineId, setLineId] = useState(open[0]?.lineId ?? '');
  const [minutes, setMinutes] = useState<Record<string, string>>({});
  const [without, setWithout] = useState('');
  const line = open.find(l => l.lineId === lineId);
  const base = useMemo(() => analyzeEarlierWork(input), [input]);
  if (!line) return <p className="paper-billing-meta paper-earlier-path">No hourly line is open here. Fees are matched from the project once fee matching is available.</p>;

  const parse = (v: string) => Math.max(0, Math.round(Number(v) || 0));
  const drafts: EarlierDecision[] = [
    ...Object.entries(minutes).filter(([, v]) => parse(v) > 0)
      .map(([taskId, v], i) => ({ id: `preview-match-${i}`, kind: 'match' as const, lineId, taskId, minutes: parse(v) })),
    ...(parse(without) > 0 ? [{ id: 'preview-without', kind: 'line-without-work' as const, lineId, minutes: parse(without) }] : []),
  ];
  const after = analyzeEarlierWork({ ...input, decisions: [...input.decisions, ...drafts] });
  const afterLine = after.lines.find(l => l.lineId === lineId)!;
  const assigned = drafts.reduce((s, d) => s + (d.kind === 'match' ? d.minutes : d.kind === 'line-without-work' ? d.minutes ?? 0 : 0), 0);
  const over = assigned > line.remainderMinutes;
  const tooMuch = drafts.filter(d => d.kind === 'match').filter(d => {
    const s = base.sources.get((d as { taskId: string }).taskId);
    return !s || (d as { minutes: number }).minutes > s.completed - s.billed;
  });

  return (
    <div className="paper-earlier-path">
      <p className="paper-billing-meta">If you know which tasks an earlier line covered, assign their minutes. Matching one invoice never settles another.</p>
      {open.length > 1 && (
        <ul className="paper-earlier-choices" aria-label="Earlier line">
          {open.map(l => (
            <li key={l.lineId}>
              <label>
                <input type="radio" name="earlier-line" checked={l.lineId === lineId} onChange={() => { setLineId(l.lineId); setMinutes({}); setWithout(''); }} />
                <span>{l.invoiceNumber}</span>
                <span>{labelOf(l.tag)}</span>
                <span className="paper-num">{formatMinutes(l.recordedMinutes)}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <p className="paper-billing-meta">
        {line.invoiceNumber}: {formatMinutes(line.recordedMinutes)} recorded · {formatMinutes(line.recordedMinutes - afterLine.remainderMinutes)} assigned · {formatMinutes(afterLine.remainderMinutes)} left
      </p>
      <ul className="paper-earlier-choices" aria-label="Minutes from each task">
        {line.candidateTaskIds.map(id => {
          const s = base.sources.get(id)!;
          return (
            <li key={id}>
              <label>
                <span>{format(parseISO(s.date), 'MMM d')}</span>
                <span>{titleOf(id)} · {formatMinutes(Math.max(0, s.completed - s.billed))} not yet matched</span>
                <input type="number" min={0} step={15} inputMode="numeric" className="paper-earlier-minutes" aria-label={`Minutes from ${titleOf(id)}`}
                  placeholder="min" value={minutes[id] ?? ''} onChange={e => setMinutes(m => ({ ...m, [id]: e.target.value }))} />
              </label>
            </li>
          );
        })}
        <li>
          <label>
            <span />
            <span>Part of this line had no task here</span>
            <input type="number" min={0} step={15} inputMode="numeric" className="paper-earlier-minutes" aria-label="Minutes with no task"
              placeholder="min" value={without} onChange={e => setWithout(e.target.value)} />
          </label>
        </li>
      </ul>
      {over && <p className="paper-billing-meta" data-warn>That is more than the line has left.</p>}
      {tooMuch.length > 0 && <p className="paper-billing-meta" data-warn>A task cannot give more minutes than it has left.</p>}
      <p className="paper-billing-meta">
        After this: {afterLine.status === 'resolved' ? 'the line is settled; work it no longer holds becomes available unless another invoice holds it.' : `${formatMinutes(afterLine.remainderMinutes)} of the line stays open and keeps its work held.`}
      </p>
      <p className="paper-billing-meta paper-earlier-preview">{PREVIEW_ONLY}</p>
      <p className="paper-billing-actions"><button type="button" className="is-primary" disabled>Save match</button></p>
    </div>
  );
}

function Impact({ before, after, currency, note }: {
  before: ReturnType<typeof projectTotals>; after: ReturnType<typeof projectTotals>; currency: string; note: string;
}) {
  if (!before || !after) return null;
  const excluded = after.work.reduce((s, w) => s + (w.excludedMinutes ?? 0), 0);
  const heldFees = (p: NonNullable<typeof after>) => p.charges.reduce((s, c) => s + quantityAmount(c.unitMinor, c.held ?? 0), 0);
  const fees = (p: NonNullable<typeof after>) => (heldFees(p) ? ` · ${formatMinor(heldFees(p), currency)} in fees held` : '');
  return (
    <div className="paper-earlier-impact" aria-label="Effect">
      <div className="paper-billing-line"><span>Before</span><span>{formatMinutes(before.availableMinutes)} available · {formatMinutes(before.heldMinutes)} held{fees(before)}</span><span className="paper-num">{formatMinor(before.amountMinor, currency)}</span></div>
      <div className="paper-billing-line"><span>After</span><span>{formatMinutes(after.availableMinutes)} available · {formatMinutes(excluded)} closed · {formatMinutes(after.heldMinutes)} held{fees(after)}</span><span className="paper-num">{formatMinor(after.amountMinor, currency)}</span></div>
      <p className="paper-billing-meta">{note}</p>
      <p className="paper-billing-meta paper-earlier-preview">{PREVIEW_ONLY}</p>
      <p className="paper-billing-actions"><button type="button" className="is-primary" disabled>Close earlier work</button></p>
    </div>
  );
}
