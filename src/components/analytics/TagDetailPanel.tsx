import { useMemo, useState, type ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ChevronLeft, MoreHorizontal } from 'lucide-react';
import { addDays, endOfWeek, format, parseISO, startOfWeek, subWeeks } from 'date-fns';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useBillingStore } from '@/store/billingStore';
import { useAnalyticsTasks } from '@/hooks/useAnalyticsData';
import { useGoalsProgress } from '@/hooks/useGoalsProgress';
import { useCurrentTime } from '@/hooks/useCurrentTime';
import { TagPickerMenu } from '@/components/TagPickerMenu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { GoalsModule } from '@/components/analytics/GoalsModule';
import { TagBillingEditor } from '@/components/analytics/TagBillingEditor';
import { TagNotesEditor } from '@/components/analytics/TagNotesEditor';
import { TaskHistory, clockLabel, type HistoryEntry } from '@/components/history/TaskHistory';
import { formatCurrency } from '@/lib/billingFormat';
import { DIRECT_TAG_SUFFIX, formatMinutes, tagMatches, taskTotals } from '@/lib/analytics';

/*
 * One tag, inside Insights: its name, the period, what was scheduled and
 * completed, a restrained look at recent weeks, goals, the tasks themselves
 * in order, and private notes. Billing and retagging live in the ••• menu.
 */

interface Props {
  tag: string;
  tasks: Task[];
  rangeLabel: string;
  onClose: () => void;
  /** The same tag's tasks in the previous equivalent period, for a quiet comparison. */
  previousTasks?: Task[];
  previousLabel?: string;
  /** Previous / next period controls, shared with the overview. */
  nav?: ReactNode;
  /** Opens Archive narrowed to this tag and period. */
  onShowInArchive?: () => void;
}

export function TagDetailPanel({ tag, tasks, rangeLabel, onClose, previousTasks, previousLabel = 'the period before', nav, onShowInArchive }: Props) {
  const setEditingTask = useTaskStore(s => s.setEditingTask);
  const updateTask = useTaskStore(s => s.updateTask);
  const allTasks = useTaskStore(s => s.tasks);
  const categories = useLibraryStore(s => s.categories);
  const billingSettings = useBillingStore(s => s.settings.find(x => x.tagValue === tag));
  const allInvoices = useBillingStore(s => s.invoices);
  const analyticsTasks = useAnalyticsTasks();
  const goals = useGoalsProgress().filter(p => p.goal.tag === tag);
  const { dateStr: today } = useCurrentTime();
  const reduce = useReducedMotion();

  const isUntagged = tag === 'untagged';
  const isDirect = tag.endsWith(DIRECT_TAG_SUFFIX);
  const parentTag = isDirect ? tag.slice(0, -DIRECT_TAG_SUFFIX.length) : tag;
  const realTag = !isUntagged && !isDirect;
  const labelOf = (value: string) => value.split('/').map((part, i, path) => {
    const label = categories.find(c => c.value === path.slice(0, i + 1).join('/'))?.label;
    return label?.split('/').pop()?.trim() || part;
  }).join(' / ');
  const label = isUntagged ? 'Untagged' : isDirect ? `${labelOf(parentTag)} without a subtag` : labelOf(tag);

  const [menuOpen, setMenuOpen] = useState(false);
  const [showBilling, setShowBilling] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pickerOpen, setPickerOpen] = useState(false);

  const matches = (t: Task) => isDirect ? t.category === parentTag : tagMatches(t.category, isUntagged ? '' : tag);
  const tagTasks = useMemo(() => tasks.filter(matches)
    .sort((a, b) => b.date.localeCompare(a.date) || (b.time || '').localeCompare(a.time || '')),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tasks, tag]);
  const totals = taskTotals(tagTasks);
  const before = previousTasks ? taskTotals(previousTasks.filter(matches)) : undefined;
  const ahead = tagTasks.filter(t => !t.completed && t.date >= today).reduce((s, t) => s + (t.duration || 30), 0);

  // Recent weeks, ending with the week this period ends in. Planned time, not tracked time.
  const weeks = useMemo(() => {
    const end = tagTasks[0]?.date ? parseISO(tagTasks[0].date) : parseISO(today);
    const last = startOfWeek(end, { weekStartsOn: 1 });
    return Array.from({ length: 8 }, (_, i) => {
      const start = subWeeks(last, 7 - i);
      const from = format(start, 'yyyy-MM-dd');
      const to = format(endOfWeek(start, { weekStartsOn: 1 }), 'yyyy-MM-dd');
      const inWeek = analyticsTasks.filter(t => t.date >= from && t.date <= to && matches(t));
      return { start, ...taskTotals(inWeek) };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analyticsTasks, tagTasks, tag, today]);
  const weekMax = Math.max(1, ...weeks.map(w => w.scheduledMinutes));
  const [hoverWeek, setHoverWeek] = useState<number | null>(null);

  // Billing for this exact tag across all time, as before.
  const billing = useMemo(() => {
    if (!billingSettings?.billable || !realTag) return null;
    const items = allInvoices.flatMap(inv => inv.items.filter(it => it.tagValue === tag).map(it => ({ ...it, currency: inv.currency })));
    const billed = items.reduce((s, it) => s + Number(it.amount || 0), 0);
    const invoicedHours = items.reduce((s, it) => s + Number(it.hours || 0), 0);
    const completed = allTasks.filter(t => t.completed && t.archiveReason !== 'deleted' && t.category === tag)
      .sort((a, b) => a.date.localeCompare(b.date));
    const unbilledHours = Math.max(0, taskTotals(completed).completedMinutes / 60 - invoicedHours);
    const unbilled = billingSettings.rateType === 'hourly'
      ? unbilledHours * (billingSettings.hourlyRate || 0)
      : unbilledHours > 0 ? (billingSettings.flatRate || 0) : 0;
    const ids = new Set<string>();
    let remaining = invoicedHours;
    for (const t of completed) {
      if (remaining <= 0.0001) break;
      ids.add(t.id);
      remaining -= (t.duration || 30) / 60;
    }
    return { billed, unbilled, unbilledHours, ids, currency: billingSettings.currency || items[0]?.currency || 'USD' };
  }, [billingSettings, allInvoices, allTasks, tag, realTag]);

  const entries: HistoryEntry[] = tagTasks.map(t => {
    const status = t.completed ? 'completed' : 'open';
    const when = t.time ? ` at ${clockLabel(t.time)}` : '';
    const day = format(parseISO(t.date), 'EEE, MMM d');
    const notes: string[] = [];
    if (billing?.ids.has(t.id)) notes.push('invoiced');
    if (t.id.startsWith('cal-')) notes.push('calendar');
    const stamp = t.completed
      ? `Completed · scheduled ${day}${when}.`
      : t.date >= today ? `Scheduled for ${day}${when}.` : `Scheduled ${day}${when}, not marked done.`;
    return {
      id: t.id, title: t.title, day: t.date, time: clockLabel(t.time), duration: t.duration || 30, status,
      tagLabel: t.category && t.category !== tag ? labelOf(t.category) : undefined, notes,
      description: t.description || undefined,
      subtasks: t.subtasks?.map(s => ({ title: s.title, completed: s.completed })), stamp,
      readOnly: t.id.startsWith('cal-'),
    };
  });

  const change = before && before.scheduledMinutes !== totals.scheduledMinutes
    ? before.scheduledMinutes === 0 ? `nothing scheduled ${previousLabel}`
      : `${formatMinutes(Math.abs(totals.scheduledMinutes - before.scheduledMinutes))} ${totals.scheduledMinutes > before.scheduledMinutes ? 'more' : 'less'} than ${previousLabel}`
    : '';

  const finishSelecting = () => { setSelecting(false); setSelected(new Set()); setPickerOpen(false); };

  return (
    <motion.div className="paper-tag-detail"
      initial={reduce ? false : { opacity: 0, x: 18 }} animate={{ opacity: 1, x: 0 }} exit={reduce ? { opacity: 0 } : { opacity: 0, x: 18 }}
      transition={{ duration: 0.2, ease: [0.25, 0.1, 0.25, 1] }}>
      <header className="paper-column-head">
        <button type="button" className="paper-back" aria-label="Close tag details" onClick={onClose}>
          <ChevronLeft size={18} strokeWidth={1.5} aria-hidden /> Insights
        </button>
        {!selecting && (
          <Popover open={menuOpen} onOpenChange={setMenuOpen}>
            <PopoverTrigger asChild>
              <button type="button" className="paper-icon-button" aria-label={`More for ${label}`}><MoreHorizontal size={18} strokeWidth={1.5} /></button>
            </PopoverTrigger>
            <PopoverContent align="end" className="paper-pop paper-menu-pop w-60 p-1.5 z-[70]">
              {onShowInArchive && <button type="button" className="paper-pop-option" onClick={() => { setMenuOpen(false); onShowInArchive(); }}>Show completed in Archive</button>}
              <button type="button" className="paper-pop-option" disabled={!tagTasks.some(t => !t.id.startsWith('cal-'))}
                onClick={() => { setMenuOpen(false); setSelecting(true); }}>Change tag on tasks…</button>
              {realTag && <button type="button" className="paper-pop-option" onClick={() => { setMenuOpen(false); setShowBilling(v => !v); }}>
                {showBilling ? 'Hide billing settings' : 'Billing settings'}</button>}
            </PopoverContent>
          </Popover>
        )}
      </header>

      <h2 className="paper-tag-heading">{label}</h2>
      <div className="paper-tag-range">
        <span>{rangeLabel}</span>
        {nav}
      </div>

      <div className="paper-summary">
        <p><span className="paper-summary-num">{formatMinutes(totals.scheduledMinutes)}</span> scheduled</p>
        <p data-dim><span className="paper-summary-num">{formatMinutes(totals.completedMinutes)}</span> completed</p>
      </div>
      <p className="paper-summary-sub">
        {[
          totals.taskCount ? `${totals.completedCount} of ${totals.taskCount} ${totals.taskCount === 1 ? 'task' : 'tasks'} done` : 'No tasks in this period',
          ahead > 0 ? `${formatMinutes(ahead)} still ahead` : '',
          change,
        ].filter(Boolean).join(' · ')}
      </p>

      {billing && (
        <p className="paper-summary-sub">
          {formatCurrency(billing.billed, billing.currency)} billed
          {billing.unbilled > 0 ? ` · ${formatCurrency(billing.unbilled, billing.currency)} not yet invoiced (${billing.unbilledHours.toFixed(1)}h)` : ''}
          {' '}· all time, this tag only
        </p>
      )}

      {weeks.some(w => w.scheduledMinutes > 0) && (
        <section className="paper-section" aria-label="Recent weeks">
          <h3 className="paper-section-title">Recent weeks</h3>
          <div className="paper-weeks" onMouseLeave={() => setHoverWeek(null)}>
            {weeks.map((w, i) => (
              <div key={i} className="paper-weeks-col" onMouseEnter={() => setHoverWeek(i)}
                aria-label={`Week of ${format(w.start, 'MMM d')}: ${formatMinutes(w.completedMinutes)} completed of ${formatMinutes(w.scheduledMinutes)} scheduled`} role="img">
                <span className="paper-weeks-bar" style={{ height: `${(w.scheduledMinutes / weekMax) * 100}%` }}>
                  <span style={{ height: w.scheduledMinutes ? `${(w.completedMinutes / w.scheduledMinutes) * 100}%` : 0 }} />
                </span>
                <span className="paper-weeks-label">{i === 0 || i === 7 || w.start.getDate() <= 7 ? format(w.start, 'MMM d') : ''}</span>
              </div>
            ))}
          </div>
          <p className="paper-chart-caption" aria-hidden>
            {hoverWeek !== null
              ? `${format(weeks[hoverWeek].start, 'MMM d')} – ${format(addDays(weeks[hoverWeek].start, 6), 'MMM d')} · ${formatMinutes(weeks[hoverWeek].completedMinutes)} completed of ${formatMinutes(weeks[hoverWeek].scheduledMinutes)} scheduled`
              : 'Scheduled each week, with the completed part darker'}
          </p>
        </section>
      )}

      {realTag && (
        <section className="paper-section" aria-label="Goals and limits">
          {goals.length > 0 && <h3 className="paper-section-title">Goals and limits</h3>}
          <GoalsModule tag={tag} />
        </section>
      )}

      {showBilling && realTag && (
        <section className="paper-section">
          <h3 className="paper-section-title">Billing</h3>
          <TagBillingEditor tag={tag} tagLabel={label} />
        </section>
      )}

      <section className="paper-section" aria-label="Tasks">
        <div className="paper-section-head">
          <h3 className="paper-section-title">Tasks</h3>
          {selecting ? (
            <span className="paper-section-actions">
              <span>{selected.size} selected</span>
              <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
                <PopoverTrigger asChild>
                  <button type="button" disabled={selected.size === 0}>Change tag</button>
                </PopoverTrigger>
                <PopoverContent className="w-48 p-1 z-[70]" align="end">
                  <TagPickerMenu value="" onClose={() => setPickerOpen(false)} onChange={value => {
                    selected.forEach(id => { if (!id.startsWith('cal-')) updateTask(id, { category: value }); });
                    finishSelecting();
                  }} />
                </PopoverContent>
              </Popover>
              <button type="button" onClick={finishSelecting}>Cancel</button>
            </span>
          ) : onShowInArchive && totals.completedCount > 0 && (
            <button type="button" className="paper-quiet-button" onClick={onShowInArchive}>Show in Archive</button>
          )}
        </div>
        <TaskHistory
          entries={entries}
          showTag
          emptyText={<p>Nothing with this tag in this period.</p>}
          onOpen={entry => setEditingTask(entry.id)}
          selection={selecting ? {
            selected,
            toggle: id => setSelected(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; }),
          } : undefined}
        />
      </section>

      {realTag && (
        <section className="paper-section">
          <TagNotesEditor tag={tag} />
        </section>
      )}
    </motion.div>
  );
}
