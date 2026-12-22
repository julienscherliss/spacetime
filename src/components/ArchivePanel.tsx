import { tagHierarchy } from '@/lib/tagHierarchy';
import { isPractice, MOVE, practiceTitles, useTutorialStore, WELCOME } from '@/tutorial/tutorialStore';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Search, X } from 'lucide-react';
import { MenuOption } from '@/components/PaperMenuOption';
import { addMonths, format, parseISO, startOfMonth, startOfWeek, subDays, subWeeks } from 'date-fns';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useLibraryStore, type LibraryTask } from '@/store/libraryStore';
import { useBillingStore } from '@/store/billingStore';
import { formatMinor, totalsByCurrency } from '@/lib/billing';
import { useBillingOverview } from '@/hooks/useBillingData';
import { formatMinutes, tagMatches } from '@/lib/analytics';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { TaskHistory, clockLabel, type HistoryEntry } from '@/components/history/TaskHistory';
import { formatRange } from '@/components/analytics/insightsPeriod';

/*
 * Archive reads like a journal: completed work by day in one centered column.
 * Completed is the default view; All, Deleted and archived Tags stay one tap
 * away. Search covers titles, details (including the original wording kept
 * when a title was shortened), subtasks and tags. One quiet Filter control
 * narrows by tag and dates, and Insights can open it already narrowed.
 */

type View = 'completed' | 'all' | 'archived' | 'deleted' | 'tags';

export interface ArchiveFocus {
  tag?: string;
  /** yyyy-MM-dd, inclusive. */
  start?: string;
  end?: string;
  view?: View;
}

interface ArchivePanelProps {
  open: boolean;
  onClose: () => void;
  /** Opens Archive already narrowed, for example from a tag in Insights. */
  focus?: ArchiveFocus | null;
}

interface Row {
  id: string;
  source: 'task' | 'library' | 'practice';
  title: string;
  description: string;
  category: string;
  duration?: number;
  time?: string;
  date?: string;
  subtasks: { title: string; completed?: boolean }[];
  archivedAt: string;
  reason: 'completed' | 'deleted' | 'archived';
}

const localDay = (iso: string) => format(new Date(iso), 'yyyy-MM-dd');

function fromTask(t: Task): Row {
  return {
    id: t.id, source: 'task', title: t.title, description: t.description || '', category: t.category || '',
    duration: t.duration, time: t.time, date: t.date,
    subtasks: (t.subtasks || []).map(s => ({ title: s.title, completed: s.completed })),
    archivedAt: t.archivedAt!, reason: t.archiveReason === 'deleted' ? 'deleted' : t.archiveReason === 'archived' ? 'archived' : 'completed',
  };
}

function fromLibrary(i: LibraryTask): Row {
  const deleted = !!i.deletedAt;
  return {
    id: `lib:${i.id}`, source: 'library', title: i.title, description: i.note || '', category: i.category || '',
    duration: i.defaultDuration || undefined,
    subtasks: (i.subtasks || []).map((s: { title: string; completed?: boolean }) => ({ title: s.title, completed: s.completed })),
    archivedAt: (deleted ? i.deletedAt : i.completedAt)!, reason: deleted ? 'deleted' : 'completed',
  };
}

const datePresets: { key: string; label: string; range: (today: Date) => [Date, Date] }[] = [
  { key: 'week', label: 'This week', range: t => [startOfWeek(t, { weekStartsOn: 1 }), t] },
  { key: 'last-week', label: 'Last week', range: t => { const s = startOfWeek(subWeeks(t, 1), { weekStartsOn: 1 }); return [s, subDays(startOfWeek(t, { weekStartsOn: 1 }), 1)]; } },
  { key: 'month', label: 'This month', range: t => [startOfMonth(t), t] },
  { key: 'quarter', label: 'Last three months', range: t => [startOfMonth(addMonths(t, -2)), t] },
];

export function ArchivePanel({ open, onClose, focus }: ArchivePanelProps) {
  const tasks = useTaskStore(s => s.tasks);
  const restoreTask = useTaskStore(s => s.restoreTask);
  const setEditingTask = useTaskStore(s => s.setEditingTask);
  const categories = useLibraryStore(s => s.categories);
  const libItems = useLibraryStore(s => s.items);
  const unarchiveCategory = useLibraryStore(s => s.unarchiveCategory);
  const uncompleteItem = useLibraryStore(s => s.uncompleteItem);
  const billingSettings = useBillingStore(s => s.settings);
  const billingInvoices = useBillingStore(s => s.invoices);
  const billingLoaded = useBillingStore(s => s.loaded);
  const loadBilling = useBillingStore(s => s.load);

  const [view, setView] = useState<View>('completed');
  const [query, setQuery] = useState('');
  const [tag, setTag] = useState<string | null>(null);
  const [range, setRange] = useState<{ start: string; end: string } | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [expandAll, setExpandAll] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    try { localStorage.setItem('archive-visited', '1'); } catch { /* storage may be unavailable */ }
  }, [open]);
  useEffect(() => { if (open && !billingLoaded) loadBilling(); }, [open, billingLoaded, loadBilling]);

  // Arriving from Insights: show exactly that tag and period.
  useEffect(() => {
    if (!open || !focus) return;
    setView(focus.view ?? 'completed');
    setTag(focus.tag ?? null);
    setRange(focus.start && focus.end ? { start: focus.start, end: focus.end } : null);
    setQuery('');
    scroller.current?.scrollTo({ top: 0 });
  }, [open, focus]);

  const hierarchy = tagHierarchy(categories);
  const labelFor = (value: string) => value ? hierarchy.label(value) : 'Untagged';

  const practice = useTutorialStore(s => s.completions);
  const rows = useMemo(() => {
    const all = [
      ...practice.map((archivedAt, i): Row => {
        const id = i === 0 ? WELCOME : MOVE;
        return { id, title: practiceTitles[id], source: 'practice', category: '', description: '',
          subtasks: [], archivedAt, reason: 'completed' };
      }),
      ...tasks.filter(t => t.archivedAt).map(fromTask),
      ...libItems.filter(i => (i.completed && i.completedAt) || i.deletedAt).map(fromLibrary),
    ];
    return all.sort((a, b) => b.archivedAt.localeCompare(a.archivedAt));
  }, [tasks, libItems, practice]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter(r => {
      if (view === 'completed' && r.reason !== 'completed') return false;
      if (view === 'archived' && r.reason !== 'archived') return false;
      if (view === 'deleted' && r.reason !== 'deleted') return false;
      if (tag !== null && !tagMatches(r.category || undefined, tag, categories)) return false;
      if (range) {
        // Completed work is filed by the day it was scheduled when there is one.
        const day = r.reason === 'completed' && r.date ? r.date : localDay(r.archivedAt);
        if (day < range.start || day > range.end) return false;
      }
      if (needle) {
        const haystack = [r.title, r.description, labelFor(r.category), r.category, ...r.subtasks.map(s => s.title)]
          .join('\n').toLowerCase();
        if (!needle.split(/\s+/).every(word => haystack.includes(word))) return false;
      }
      return true;
    });
    // labelFor depends only on categories.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, view, tag, range, query, categories]);

  // Billing, when the view is narrowed to one tag: its projects (and their
  // subtags), from the shared calculation. Only exact task claims mark a task
  // as invoiced; older tag-level invoices never guess which tasks they covered.
  const { projects: billingProjects } = useBillingOverview();
  const billing = useMemo(() => {
    if (!tag) return null;
    const inTag = (value?: string | null) => !!value && (value === tag || value.startsWith(tag + '/'));
    const projects = billingProjects.filter(p => inTag(p.tag));
    if (projects.length === 0) return null;
    const billed = totalsByCurrency(billingInvoices.filter(inv => inv.status !== 'void' && inv.status !== 'draft')
      .flatMap(inv => inv.items.filter(it => inTag(it.tagValue)).map(it => ({ currency: inv.currency, amountMinor: Math.round(it.amount * 100) }))));
    const ready = totalsByCurrency(projects.map(p => ({ currency: p.currency, amountMinor: p.amountMinor }))).filter(t => t.amountMinor > 0);
    const ids = new Set(billingInvoices.filter(inv => inv.status !== 'void' && inv.status !== 'draft')
      .flatMap(inv => inv.allocations ?? []).map(a => a.taskId));
    return { ids, billed, ready };
  }, [tag, billingProjects, billingInvoices]);


  const entries: HistoryEntry[] = useMemo(() => filtered.map(r => {
    const when = new Date(r.archivedAt);
    const notes: string[] = [];
    if (r.source === 'library') notes.push('from Space');
    if (r.source === 'practice') notes.push('practice');
    if (view === 'all' && r.reason === 'deleted') notes.push('deleted');
    if (view === 'all' && r.reason === 'archived') notes.push('archived');
    if (billing?.ids.has(r.id)) notes.push('invoiced');
    const scheduled = r.date ? `scheduled ${format(parseISO(r.date), 'EEE, MMM d')}${r.time ? ` at ${clockLabel(r.time)}` : ''}` : '';
    const verb = r.reason === 'deleted' ? 'Deleted' : r.reason === 'archived' ? 'Archived' : 'Completed';
    const stamp = `${verb} ${format(when, 'EEE, MMM d')} at ${format(when, 'h:mm a').toLowerCase()}${scheduled && r.reason !== 'completed' ? `, ${scheduled}` : ''}.`;
    return {
      id: r.id, title: r.title, status: r.reason, readOnly: r.source === 'practice',
      day: r.reason === 'completed' && r.date ? r.date : localDay(r.archivedAt),
      time: r.time ? clockLabel(r.time) : undefined,
      duration: r.duration, tagLabel: r.category ? labelFor(r.category) : undefined, notes,
      description: r.description || undefined, subtasks: r.subtasks, stamp,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }).sort((a, b) => b.day.localeCompare(a.day)), [filtered, view, billing, categories]);

  const restore = (id: string) => {
    if (id.startsWith('lib:')) uncompleteItem(id.slice(4));
    else restoreTask(id);
  };

  const archivedTags = categories.filter(c => c.archived);
  const tagCount = (value: string) =>
    tasks.filter(t => tagMatches(t.category, value, categories)).length + libItems.filter(i => tagMatches(i.category, value, categories)).length;

  // Tags that appear in the archive, with archived tags included so old work stays findable.
  const filterTags = useMemo(() => {
    const used = new Set(rows.map(r => r.category).filter(Boolean));
    const values = new Set<string>();
    used.forEach(v => hierarchy.path(v).forEach(id => values.add(id)));
    return [...values].sort((a, b) => labelFor(a).localeCompare(labelFor(b)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, categories]);

  const activeParts = [
    tag !== null ? labelFor(tag) : null,
    range ? formatRange(parseISO(range.start), parseISO(range.end)) : null,
  ].filter(Boolean) as string[];
  const narrowed = activeParts.length > 0 || query.trim() !== '';
  const clear = () => { setTag(null); setRange(null); setQuery(''); };
  const completedMinutes = entries.reduce((total, entry) =>
    total + (entry.status === 'completed' ? entry.duration ?? 0 : 0), 0);

  const views: { key: View; label: string }[] = [
    { key: 'completed', label: 'Completed' },
    { key: 'archived', label: 'Archived' },
    { key: 'all', label: 'All' },
    { key: 'deleted', label: 'Deleted' },
    { key: 'tags', label: 'Tags' },
  ];

  const empty = rows.length === 0
    ? <><p>Nothing archived yet</p><p>Completed tasks will appear here.</p></>
    : view === 'archived' && !narrowed
      ? <><p>Nothing set aside</p><p>Tasks set aside during check-ins appear here and can be restored anytime.</p></>
      : view === 'deleted' && !narrowed
        ? <><p>Nothing deleted</p><p>Deleted tasks stay here so you can restore them.</p></>
        : <><p>Nothing matches</p><button type="button" onClick={clear}>Clear search and filters</button></>;

  return (
    <AnimatePresence>
      {open && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}
          ref={scroller} className="paper-library paper-archive fixed inset-0 z-50 overflow-y-auto">
          <div className="paper-column">
            <header className="paper-column-head">
              <h1 className="paper-library-heading">Archive</h1>
              <button type="button" aria-label="Close archive" onClick={onClose} className="paper-icon-button"><X size={18} strokeWidth={1.5} /></button>
            </header>

            {view !== 'tags' && (
              <label className="paper-search">
                <Search size={16} strokeWidth={1.5} aria-hidden />
                <input type="search" value={query} onChange={e => setQuery(e.target.value)}
                  placeholder="Search titles, details and tags" aria-label="Search the archive" />
                {query && <button type="button" aria-label="Clear search" onClick={() => setQuery('')}><X size={14} /></button>}
              </label>
            )}

            <div className="paper-column-bar">
              <div role="tablist" aria-label="Show">
                {views.map(v => (
                  <button key={v.key} type="button" role="tab" aria-selected={view === v.key} aria-pressed={view === v.key}
                    className="paper-tabtext" onClick={() => setView(v.key)}>{v.label}</button>
                ))}
              </div>
              {view !== 'tags' && (
                <Popover open={filterOpen} onOpenChange={setFilterOpen}>
                  <PopoverTrigger asChild>
                    <button type="button" className="paper-quiet-button" data-active={activeParts.length > 0 || undefined}>
                      Filter{activeParts.length > 0 ? ` · ${activeParts.length}` : ''}
                    </button>
                  </PopoverTrigger>
                  <PopoverContent align="end" className="paper-pop paper-menu-pop w-[min(320px,calc(100vw-24px))] p-1.5 z-[70]">
                    <div className="paper-pop-scroll">
                      <p className="paper-pop-label">Tag</p>
                      <MenuOption checked={tag === null} onClick={() => setTag(null)}>Any tag</MenuOption>
                      <MenuOption checked={tag === ''} onClick={() => setTag('')}>Untagged</MenuOption>
                      {filterTags.map(value => (
                        <MenuOption key={value} checked={tag === value} depth={hierarchy.depth(value) - 1}
                          onClick={() => setTag(value)}>
                          {labelFor(value).split(' / ').pop()}
                          {categories.find(c => c.value === value)?.archived && <span className="paper-pop-aside">archived</span>}
                        </MenuOption>
                      ))}
                      <p className="paper-pop-label">When</p>
                      <MenuOption checked={!range} onClick={() => setRange(null)}>Any time</MenuOption>
                      {datePresets.map(p => {
                        const [s, e] = p.range(new Date());
                        const value = { start: format(s, 'yyyy-MM-dd'), end: format(e, 'yyyy-MM-dd') };
                        return (
                          <MenuOption key={p.key} checked={range?.start === value.start && range?.end === value.end}
                            onClick={() => setRange(value)}>{p.label}</MenuOption>
                        );
                      })}
                      <div className="paper-pop-dates">
                        <label>From<input type="date" value={range?.start ?? ''} max={range?.end}
                          onChange={e => e.target.value && setRange(r => ({ start: e.target.value, end: r?.end ?? format(new Date(), 'yyyy-MM-dd') }))} /></label>
                        <label>To<input type="date" value={range?.end ?? ''} min={range?.start}
                          onChange={e => e.target.value && setRange(r => ({ start: r?.start ?? e.target.value, end: e.target.value }))} /></label>
                      </div>
                    </div>
                  </PopoverContent>
                </Popover>
              )}
            </div>

            {view !== 'tags' && narrowed && (
              <p className="paper-column-note">
                {filtered.length} {filtered.length === 1 ? 'task' : 'tasks'}
                {activeParts.length > 0 && <> · {activeParts.join(' · ')}</>}
                {completedMinutes > 0 && <> · {formatMinutes(completedMinutes)} estimated</>}
                <button type="button" onClick={clear}>Clear</button>
              </p>
            )}
            {view !== 'tags' && billing && (
              <p className="paper-column-note">
                {labelFor(tag!)}: {billing.billed.length ? billing.billed.map(t => formatMinor(t.amountMinor, t.currency)).join(' + ') : 'nothing'} billed
                {billing.ready.length > 0 && <> · {billing.ready.map(t => formatMinor(t.amountMinor, t.currency)).join(' + ')} ready to invoice</>}
              </p>
            )}

            {view === 'tags' ? (
              archivedTags.length === 0
                ? <div className="paper-history-empty"><p>No archived tags</p><p>Archived tags stay on their tasks but leave the tag picker.</p></div>
                : (
                  <ul className="paper-history-rows paper-archive-tags">
                    {archivedTags.map(cat => {
                      const count = tagCount(cat.value);
                      return (
                        <li key={cat.value} className="paper-history-row">
                          <span className="paper-history-mark" />
                          <button type="button" className="paper-history-main" onClick={() => { setView('completed'); setTag(cat.value); }}
                            aria-label={`${cat.label}, ${count} ${count === 1 ? 'task' : 'tasks'} still tagged. Show its tasks`}>
                            <span className="paper-history-title">{cat.label}</span>
                            <span className="paper-history-meta">{count} {count === 1 ? 'task' : 'tasks'} still tagged</span>
                          </button>
                          <span />
                          <span className="paper-history-actions">
                            <button type="button" onClick={() => unarchiveCategory(cat.value)}>Restore</button>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )
            ) : (
              <>
                {entries.length > 0 && (
                  <div className="paper-column-tools">
                    <button type="button" className="paper-quiet-button" onClick={() => setExpandAll(v => !v)} aria-pressed={expandAll}>
                      {expandAll ? 'Hide details' : 'Show details'}
                    </button>
                  </div>
                )}
                <TaskHistory
                  entries={entries}
                  // While searching, open details so a match in the notes or subtasks is visible.
                  expandAll={expandAll || query.trim() !== ''}
                  emptyText={empty}
                  onOpen={entry => { if (!entry.id.startsWith('lib:') && !isPractice(entry.id)) setEditingTask(entry.id); }}
                  actions={entry => isPractice(entry.id) ? null : (
                    <button type="button" onClick={() => restore(entry.id)}
                      aria-label={`Restore ${entry.title}${entry.id.startsWith('lib:') ? ' to Space' : ''}`}>
                      Restore
                    </button>
                  )}
                />
              </>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
