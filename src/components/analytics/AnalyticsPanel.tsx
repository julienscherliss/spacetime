import { tagHierarchy } from '@/lib/tagHierarchy';
import { useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { useLibraryStore } from '@/store/libraryStore';
import { useGoalsStore } from '@/store/goalsStore';
import { useCurrentTime } from '@/hooks/useCurrentTime';
import { useGoalCelebrationWatcher } from '@/hooks/useGoalsProgress';
import { useAnalyticsData, defaultFilters, type AnalyticsFilters, type DataType } from '@/hooks/useAnalyticsData';
import { DIRECT_TAG_SUFFIX, formatMinutes, progressPercent } from '@/lib/analytics';
import { MenuOption } from '@/components/PaperMenuOption';
import { TagAllocationChart } from './TagAllocationChart';
import { TagDetailPanel } from './TagDetailPanel';
import { GoalsModule } from './GoalsModule';
import { ActivityHeatmap, DailyDistribution, Reflection, usePeriodObservation } from './InsightsCharts';
import { WorkBreakdown } from './WorkBreakdown';
import {
  currentWeek, periodDates, periodFilters, periodName, previousName, resolvePeriod, unitLabels,
  type InsightsPeriod, type PeriodUnit,
} from './insightsPeriod';

/*
 * The overview leads with the selected period and time by tag. The activity
 * history and daily distribution sit alongside them on wide screens.
 * Tag details open in place, with the overview's filters and scroll restored
 * when the user returns.
 */

interface Props {
  open: boolean;
  onClose: () => void;
}

const measures: { value: DataType; label: string }[] = [
  { value: 'scheduled-time', label: 'Time scheduled' },
  { value: 'completed-time', label: 'Time completed' },
  { value: 'task-count', label: 'Number of tasks' },
  { value: 'completion-rate', label: 'Share of tasks done' },
];

const includes = [
  { key: 'completedOnly', label: 'Completed tasks only' },
  { key: 'incompleteOnly', label: 'Unfinished tasks only' },
  { key: 'routinesOnly', label: 'Routines only' },
  { key: 'recurringOnly', label: 'Recurring tasks only' },
] as const;

export function AnalyticsPanel({ open, onClose }: Props) {
  const { dateStr } = useCurrentTime();
  const today = useMemo(() => parseISO(dateStr), [dateStr]);
  const categories = useLibraryStore(s => s.categories);
  const goals = useGoalsStore(s => s.goals);

  const [period, setPeriod] = useState<InsightsPeriod>(currentWeek);
  const [filters, setFilters] = useState<AnalyticsFilters>({ ...defaultFilters, compareMode: 'previous-period' });
  const [detailTag, setDetailTag] = useState<string | null>(null);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [unitOpen, setUnitOpen] = useState(false);
  const [goalsOpen, setGoalsOpen] = useState(false);
  const optionsButton = useRef<HTMLButtonElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const overviewScroll = useRef(0);
  const top = useRef(0);

  const merged = useMemo(() => ({ ...filters, ...periodFilters(period, today) }), [filters, period, today]);
  const data = useAnalyticsData(merged);
  // The previous equivalent period, with the same filters, for quiet comparisons.
  const previous = useAnalyticsData(useMemo(() => merged.compareStart
    ? { ...merged, customStart: merged.compareStart, customEnd: merged.compareEnd }
    // All time has nothing before it; keep the second pass empty and cheap.
    : { ...merged, timeRange: 'custom' as const, customStart: '1900-01-01', customEnd: '1900-01-01' }, [merged]));
  useGoalCelebrationWatcher();

  const comparing = filters.compareMode !== 'none' && period.unit !== 'all';
  const name = periodName(period, today);
  const firstDay = data.tasks.reduce<string | undefined>((m, t) => !m || t.date < m ? t.date : m, undefined);
  const dates = periodDates(period, today, firstDay);
  const before = previousName(period);

  const openTag = (tag: string) => {
    overviewScroll.current = scroller.current?.scrollTop ?? 0;
    setDetailTag(tag);
  };

  const step = (by: number) => setPeriod(p => ({ ...p, offset: p.offset + by }));
  const setUnit = (unit: PeriodUnit) => {
    setUnitOpen(false);
    if (unit === 'custom') {
      const { start, end } = resolvePeriod(period, today);
      setPeriod({ unit, offset: 0, start: format(start, 'yyyy-MM-dd'), end: format(end > today ? today : end, 'yyyy-MM-dd') });
    } else setPeriod({ unit, offset: 0 });
  };

  const activeFilters = [
    ...filters.tags.map(t => categories.find(c => c.value === t)?.label || t),
    ...includes.filter(i => filters[i.key]).map(i => i.label.replace(/ only$/, '').toLowerCase()),
  ];
  const clearFilters = () => setFilters(f => ({ ...f, tags: [], completedOnly: false, incompleteOnly: false, routinesOnly: false, recurringOnly: false }));

  // Work still ahead is not "missed": it is simply not done yet.
  const ahead = data.tasks.filter(t => !t.completed && t.date >= dateStr).reduce((s, t) => s + (t.duration || 30), 0);
  const notDone = data.tasks.filter(t => !t.completed && t.date < dateStr).reduce((s, t) => s + (t.duration || 30), 0);
  const { totals } = data;
  const prevTotals = previous.totals;

  const change = (() => {
    if (!comparing || prevTotals.taskCount === 0) return '';
    if (filters.dataType === 'task-count' || filters.dataType === 'completion-rate') {
      const diff = totals.taskCount - prevTotals.taskCount;
      return diff ? `${Math.abs(diff)} ${Math.abs(diff) === 1 ? 'task' : 'tasks'} ${diff > 0 ? 'more' : 'fewer'} than ${before}` : `Same number of tasks as ${before}`;
    }
    const key = filters.dataType === 'completed-time' ? 'completedMinutes' : 'scheduledMinutes';
    const diff = totals[key] - prevTotals[key];
    const word = key === 'completedMinutes' ? 'completed' : 'scheduled';
    return diff ? `${formatMinutes(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} ${word} than ${before}` : `The same as ${before}`;
  })();

  const time = filters.dataType === 'scheduled-time' || filters.dataType === 'completed-time';
  const observation = usePeriodObservation(
    data.tagBreakdown, comparing && filters.dataType === 'scheduled-time' ? previous.tagBreakdown : undefined, before,
  ) || change || (ahead > 0 ? `${formatMinutes(ahead)} still ahead` : notDone > 0 ? `${formatMinutes(notDone)} not marked done` : '');
  const goalPeriod = { day: 'daily', week: 'weekly', month: 'monthly', all: null, custom: null } as const;
  const chartGoals = activeFilters.length === 0 ? goals.filter(g => g.period === goalPeriod[period.unit]) : [];

  const rangeArchive = () => {
    const { start, end } = data.range;
    window.dispatchEvent(new CustomEvent('open-archive', { detail: {
      tag: detailTag === 'untagged' ? '' : detailTag?.replace(DIRECT_TAG_SUFFIX, ''),
      start: format(start, 'yyyy-MM-dd'), end: format(end, 'yyyy-MM-dd'), view: 'completed',
    } }));
  };

  const arrows = (
    <span className="paper-list-nav paper-period-arrows">
      <button type="button" aria-label={`Previous ${period.unit === 'custom' ? 'period' : unitLabels[period.unit].toLowerCase()}`}
        disabled={period.unit === 'all'} onClick={() => step(-1)}><ChevronLeft size={18} strokeWidth={1.5} /></button>
      <button type="button" aria-label={`Next ${period.unit === 'custom' ? 'period' : unitLabels[period.unit].toLowerCase()}`}
        disabled={period.unit === 'all' || period.unit === 'custom'} onClick={() => step(1)}><ChevronRight size={18} strokeWidth={1.5} /></button>
    </span>
  );

  const periodControls = (
    <div className="paper-period">
      <div className="min-w-0">
        <h2 className="paper-list-range">{name}</h2>
        {dates && <p className="paper-period-dates">{dates}</p>}
      </div>
      <div className="paper-list-nav paper-period-nav">
        {period.unit !== 'all' && period.unit !== 'custom' &&
          <button type="button" aria-label={`Previous ${unitLabels[period.unit].toLowerCase()}`} onClick={() => step(-1)}><ChevronLeft size={18} strokeWidth={1.5} /></button>}
        <Popover open={unitOpen} onOpenChange={setUnitOpen}>
          <PopoverTrigger asChild>
            <button type="button" aria-label={`Period: ${unitLabels[period.unit]}. Change period`}>{unitLabels[period.unit]}</button>
          </PopoverTrigger>
          <PopoverContent align="end" className="paper-pop paper-menu-pop w-56 p-1.5 z-[70]">
            {(['day', 'week', 'month', 'all', 'custom'] as PeriodUnit[]).map(u => (
              <MenuOption key={u} checked={period.unit === u} onClick={() => setUnit(u)}>{u === 'custom' ? 'Custom range…' : unitLabels[u]}</MenuOption>
            ))}
            {period.offset !== 0 && period.unit !== 'custom' && period.unit !== 'all' && (
              <>
                <div className="paper-menu-sep" />
                <button type="button" className="paper-pop-option" onClick={() => { setUnitOpen(false); setPeriod(p => ({ ...p, offset: 0 })); }}>
                  Back to {periodName({ ...period, offset: 0 }, today).toLowerCase()}
                </button>
              </>
            )}
          </PopoverContent>
        </Popover>
        {period.unit !== 'all' && period.unit !== 'custom' &&
          <button type="button" aria-label={`Next ${unitLabels[period.unit].toLowerCase()}`} onClick={() => step(1)}><ChevronRight size={18} strokeWidth={1.5} /></button>}
      </div>
      {period.unit === 'custom' && (
        <div className="paper-pop-dates paper-period-custom">
          <label>From<input type="date" value={period.start} max={period.end}
            onChange={e => e.target.value && setPeriod(p => ({ ...p, start: e.target.value }))} /></label>
          <label>To<input type="date" value={period.end} min={period.start}
            onChange={e => e.target.value && setPeriod(p => ({ ...p, end: e.target.value }))} /></label>
        </div>
      )}
    </div>
  );

  const options = (
    <Popover open={optionsOpen} onOpenChange={setOptionsOpen}>
      <PopoverTrigger asChild>
        <button ref={optionsButton} type="button" className="paper-quiet-button" data-active={activeFilters.length > 0 || undefined}>
          Options{activeFilters.length > 0 ? ` · ${activeFilters.length}` : ''}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="paper-pop paper-menu-pop w-[min(300px,calc(100vw-24px))] p-1.5 z-[70]">
        <div className="paper-pop-scroll">
          <p className="paper-pop-label">Measure</p>
          {measures.map(m => (
            <MenuOption key={m.value} checked={filters.dataType === m.value} onClick={() => setFilters(f => ({ ...f, dataType: m.value }))}>{m.label}</MenuOption>
          ))}
          <p className="paper-pop-label">Compare</p>
          <MenuOption checked={filters.compareMode !== 'none'}
            onClick={() => setFilters(f => ({ ...f, compareMode: f.compareMode === 'none' ? 'previous-period' : 'none' }))}>
            With the period before
          </MenuOption>
          <p className="paper-pop-label">Include</p>
          {includes.map(i => (
            <MenuOption key={i.key} checked={filters[i.key]} onClick={() => setFilters(f => ({
              ...f, [i.key]: !f[i.key],
              ...(i.key === 'completedOnly' && { incompleteOnly: false }),
              ...(i.key === 'incompleteOnly' && { completedOnly: false }),
            }))}>{i.label}</MenuOption>
          ))}
          {categories.some(c => !c.archived) && <p className="paper-pop-label">Tags</p>}
          {categories.filter(c => !c.archived).map(c => (
            <MenuOption key={c.value} checked={filters.tags.includes(c.value)} depth={tagHierarchy(categories).depth(c.value) - 1}
              onClick={() => setFilters(f => ({ ...f, tags: f.tags.includes(c.value) ? f.tags.filter(t => t !== c.value) : [...f.tags, c.value] }))}>
              {c.label.split('/').pop()?.trim()}
            </MenuOption>
          ))}
          <div className="paper-menu-sep" />
          <button type="button" className="paper-pop-option" onClick={() => { setOptionsOpen(false); setGoalsOpen(true); }}>Goals and limits…</button>
          {activeFilters.length > 0 && <button type="button" className="paper-pop-option" onClick={clearFilters}>Clear filters</button>}
        </div>
      </PopoverContent>
    </Popover>
  );

  const empty = totals.taskCount === 0;

  return (
    <AnimatePresence>
      {open && (
        <motion.div ref={scroller} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}
          className="paper-library paper-insights fixed inset-0 z-50 overflow-y-auto">
            <AnimatePresence mode="wait" initial={false}>
              {detailTag ? (
                <motion.div key={`tag-${detailTag}`} className="paper-column" exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                <RestoreScroll scroller={scroller} to={top} />
                <TagDetailPanel tag={detailTag} tasks={data.tasks}
                  rangeLabel={[name, dates].filter(Boolean).join(' · ')}
                  previousTasks={comparing ? previous.tasks : undefined} previousLabel={before}
                  nav={period.unit === 'all' || period.unit === 'custom' ? undefined : arrows}
                  onShowInArchive={rangeArchive}
                  onClose={() => setDetailTag(null)} />
                </motion.div>
              ) : (
                <motion.div key="overview" className="paper-column paper-insights-overview"
                  initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }}
                  transition={{ duration: 0.18 }}>
                  <RestoreScroll scroller={scroller} to={overviewScroll} />
                  <header className="paper-column-head">
                    <h1 className="paper-library-heading">Insights</h1>
                    <div className="flex items-center gap-1">
                      {options}
                      <button type="button" aria-label="Close insights" onClick={onClose} className="paper-icon-button"><X size={18} strokeWidth={1.5} /></button>
                    </div>
                  </header>

                  <div className="paper-insights-content">
                    <div className="paper-insights-summary">
                      {periodControls}
                      {activeFilters.length > 0 && (
                        <p className="paper-column-note">
                          Showing {activeFilters.join(', ')}
                          <button type="button" onClick={clearFilters}>Clear</button>
                        </p>
                      )}

                      {!empty && (
                        <>
                          <div className="paper-summary">
                            {time ? (
                              <>
                                <p><span className="paper-summary-num">{formatMinutes(totals.scheduledMinutes)}</span>{' '}<span>scheduled</span></p>
                                <p data-dim><span className="paper-summary-num">{formatMinutes(totals.completedMinutes)}</span>{' '}<span>completed</span></p>
                              </>
                            ) : filters.dataType === 'task-count' ? (
                              <>
                                <p><span className="paper-summary-num">{totals.taskCount}</span>{' '}<span>{totals.taskCount === 1 ? 'task' : 'tasks'} scheduled</span></p>
                                <p data-dim><span className="paper-summary-num">{totals.completedCount}</span>{' '}<span>done</span></p>
                              </>
                            ) : (
                              <>
                                <p><span className="paper-summary-num">{progressPercent(totals.completedCount, totals.taskCount)}%</span>{' '}<span>of tasks done</span></p>
                                <p data-dim><span className="paper-summary-num">{totals.completedCount}</span>{' '}<span>of {totals.taskCount}</span></p>
                              </>
                            )}
                          </div>
                          {observation && <p className="paper-summary-sub">{observation}</p>}
                        </>
                      )}
                    </div>

                    {empty ? (
                      <div className="paper-history-empty paper-insights-empty">
                        <p>Nothing scheduled {period.unit === 'day' ? 'on this day' : 'in this period'}</p>
                        {activeFilters.length > 0
                          ? <button type="button" onClick={clearFilters}>Clear filters</button>
                          : <p>Planned time appears here as you schedule tasks.</p>}
                      </div>
                    ) : (
                      <>
                        <section className="paper-section paper-insights-tags" aria-label="By tag">
                          <h2 className="paper-section-title">By tag</h2>
                          <TagAllocationChart data={data.tagBreakdown} dataType={filters.dataType} goals={chartGoals}
                            previous={comparing ? previous.tagBreakdown : undefined} onTagClick={openTag} />
                          <WorkBreakdown tasks={data.tasks} />
                        </section>
                        {period.unit !== 'day' && <DailyDistribution days={data.dayBreakdown} today={dateStr} />}
                        <ActivityHeatmap data={data.heatmap} today={dateStr} />
                      </>
                    )}
                  </div>

                  <Reflection key={`${period.unit}-${period.offset}-${period.start}-${period.end}`} range={data.range} />
                  {totals.completedCount > 0 && (
                    <p className="paper-column-foot">
                      <button type="button" onClick={rangeArchive}>Completed tasks in Archive</button>
                    </p>
                  )}

                  <Dialog open={goalsOpen} onOpenChange={setGoalsOpen}>
                    <DialogContent aria-describedby={undefined}
                      className="paper-library max-h-[85dvh] w-[calc(100%-2rem)] max-w-[480px] overflow-y-auto rounded-lg"
                      onCloseAutoFocus={e => { e.preventDefault(); optionsButton.current?.focus(); }}>
                      <DialogTitle className="paper-section-title">Goals and limits</DialogTitle>
                      <GoalsModule />
                    </DialogContent>
                  </Dialog>
                </motion.div>
              )}
            </AnimatePresence>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Coming back from a tag puts the overview where it was. */
function RestoreScroll({ scroller, to }: { scroller: MutableRefObject<HTMLDivElement | null>; to: MutableRefObject<number> }) {
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = to.current;
  }, [scroller, to]);
  return null;
}
