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
import { TagBillingSection } from '@/components/billing/BillingSetup';
import { arrangementOf, canMoveToPersonal, isWorkTag, settingsKey } from '@/lib/billing';
import { useMoveToPersonal } from '@/components/tagTree';
import { TagNotesEditor } from '@/components/analytics/TagNotesEditor';
import { TaskHistory, clockLabel, type HistoryEntry } from '@/components/history/TaskHistory';
import { formatMinor } from '@/lib/billing';
import { segmentNames } from '@/lib/billing/labels';
import { useProjectSummary } from '@/hooks/useBillingData';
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
  const billingSettingsAll = useBillingStore(s => s.settings);
  const allInvoices = useBillingStore(s => s.invoices);
  const upsertSettings = useBillingStore(s => s.upsertSettings);
  const moveToPersonal = useMoveToPersonal();
  const analyticsTasks = useAnalyticsTasks();
  const goals = useGoalsProgress().filter(p => p.goal.tag === tag);
  const { dateStr: today } = useCurrentTime();
  const reduce = useReducedMotion();

  const isUntagged = tag === 'untagged';
  const isDirect = tag.endsWith(DIRECT_TAG_SUFFIX);
  const parentTag = isDirect ? tag.slice(0, -DIRECT_TAG_SUFFIX.length) : tag;
  const realTag = !isUntagged && !isDirect;
  const labelOf = (value: string) => segmentNames(value, categories).join(' / ');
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
  const ahead = tagTasks.filter(t => !t.completed && t.date >= today).reduce((s, t) => s + (t.duration ?? 30), 0);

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

  // Billing comes from the shared calculation: exact task claims, and older
  // invoices that cover earlier work without guessing which tasks they were.
  const project = useProjectSummary(tag);
  const billing = useMemo(() => {
    if (!billingSettings?.billable || !realTag || !project) return null;
    const billed = allInvoices.filter(inv => inv.status !== 'void' && inv.status !== 'draft')
      .flatMap(inv => inv.items.filter(it => it.tagValue === tag)).reduce((s, it) => s + Math.round(Number(it.amount || 0) * 100), 0);
    return { billed, project };
  }, [billingSettings, allInvoices, tag, realTag, project]);


  const entries: HistoryEntry[] = tagTasks.map(t => {
    const status = t.completed ? 'completed' : 'open';
    const when = t.time ? ` at ${clockLabel(t.time)}` : '';
    const day = format(parseISO(t.date), 'EEE, MMM d');
    const notes: string[] = [];
    if (t.id.startsWith('cal-')) notes.push('calendar');
    const stamp = t.completed
      ? `Completed · scheduled ${day}${when}.`
      : t.date >= today ? `Scheduled for ${day}${when}.` : `Scheduled ${day}${when}, not marked done.`;
    return {
      id: t.id, title: t.title, day: t.date, time: clockLabel(t.time), duration: t.duration ?? 30, status,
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
                {showBilling ? 'Hide billing' : arrangementOf(tag, billingSettingsAll).kind === 'none' ? 'Make billable' : 'Billing'}</button>}
              {/* Work is a virtual folder: moving a tag in gives it non-billable settings; moving it
                  out removes them again. Billable projects leave Work only by ending billing first. */}
              {realTag && !tag.includes('/') && !isWorkTag(tag, settingsKey(billingSettingsAll)) && label.trim().toLowerCase() !== 'work' && (
                <button type="button" className="paper-pop-option" onClick={() => { setMenuOpen(false); void upsertSettings(tag, { billable: false, parentOnly: false }); }}>Move to Work</button>
              )}
              {realTag && canMoveToPersonal(tag, billingSettingsAll) && (
                <button type="button" className="paper-pop-option" onClick={() => { setMenuOpen(false); void moveToPersonal(tag); }}>Move to Personal</button>
              )}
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
        <p><span className="paper-summary-num">{formatMinutes(totals.scheduledMinutes)}</span>{' '}<span>scheduled</span></p>
        <p data-dim><span className="paper-summary-num">{formatMinutes(totals.completedMinutes)}</span>{' '}<span>completed</span></p>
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
          {formatMinor(billing.billed, billing.project.currency)} billed
          {billing.project.amountMinor > 0 ? ` · ${formatMinor(billing.project.amountMinor, billing.project.currency)} ready to invoice` : ''}
          {billing.project.heldMinutes > 0 ? ` · ${formatMinutes(billing.project.heldMinutes)} to review against earlier invoices` : ''}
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
          <TagBillingSection tag={tag} onClose={() => setShowBilling(false)} />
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
