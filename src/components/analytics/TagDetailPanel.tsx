import { useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { X, Clock, CheckCircle, Calendar, TrendingUp, Tag as TagIcon, CheckCircle2, DollarSign, Receipt } from 'lucide-react';
import { useTaskStore, type Task } from '@/store/taskStore';

import { useLibraryStore } from '@/store/libraryStore';
import { TagPickerMenu } from '@/components/TagPickerMenu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { TagGoalEditor } from '@/components/analytics/TagGoalEditor';
import { TagBillingEditor } from '@/components/analytics/TagBillingEditor';
import { TagNotesEditor } from '@/components/analytics/TagNotesEditor';
import { useBillingStore } from '@/store/billingStore';
import { formatCurrency } from '@/lib/billingFormat';
import { DIRECT_TAG_SUFFIX, formatMinutes as formatTime, tagMatches, taskTotals } from '@/lib/analytics';
import { parseISO } from 'date-fns';

interface Props {
  tag: string;
  tasks: Task[];
  rangeLabel: string;
  onClose: () => void;
}

export function TagDetailPanel({ tag, tasks, rangeLabel, onClose }: Props) {
  const allTasks = useTaskStore(s => s.tasks);
  const setEditingTask = useTaskStore(s => s.setEditingTask);
  const updateTask = useTaskStore(s => s.updateTask);
  const categories = useLibraryStore(s => s.categories);
  const billingSettings = useBillingStore(s => s.settings.find(x => x.tagValue === tag));
  const allInvoices = useBillingStore(s => s.invoices);
  const isUntagged = tag === 'untagged';
  const isUncategorizedDirect = tag.endsWith(DIRECT_TAG_SUFFIX);
  const parentTag = tag.slice(0, -DIRECT_TAG_SUFFIX.length);
  const label = isUntagged
    ? 'UNTAGGED'
    : isUncategorizedDirect
      ? `${(categories.find(c => c.value === parentTag)?.label || parentTag)!.toUpperCase()} / UNCATEGORIZED`
      : (categories.find(c => c.value === tag)?.label || tag);

  const PAGE_SIZE = 20;
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showTagPicker, setShowTagPicker] = useState(false);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressFired = useRef(false);

  const startLongPress = (taskId: string) => {
    longPressFired.current = false;
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
    longPressTimer.current = setTimeout(() => {
      longPressFired.current = true;
      setBatchMode(true);
      setSelectedIds(prev => {
        const next = new Set(prev);
        next.add(taskId);
        return next;
      });
    }, 450);
  };
  const cancelLongPress = () => {
    if (longPressTimer.current) { clearTimeout(longPressTimer.current); longPressTimer.current = null; }
  };

  const toggleSelected = (taskId: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId); else next.add(taskId);
      return next;
    });
  };

  const exitBatchMode = () => {
    setBatchMode(false);
    setSelectedIds(new Set());
    setShowTagPicker(false);
  };

  const applyTagToSelected = (newTag: string) => {
    selectedIds.forEach(id => {
      // Skip synthetic calendar entries (id prefixed with cal-)
      if (id.startsWith('cal-')) return;
      updateTask(id, { category: newTag });
    });
    exitBatchMode();
  };

  const stats = useMemo(() => {
    const tagTasks = tasks.filter(t => isUncategorizedDirect
      ? t.category === parentTag
      : tagMatches(t.category, isUntagged ? '' : tag));

    // Top days
    const dayMap = new Map<string, number>();
    tagTasks.forEach(t => {
      const dow = parseISO(t.date).toLocaleDateString('en', { weekday: 'short' });
      dayMap.set(dow, (dayMap.get(dow) || 0) + (t.duration || 30));
    });
    const topDays = [...dayMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);

    return {
      ...taskTotals(tagTasks),
      topDays,
      recentTasks: tagTasks.sort((a, b) => b.date.localeCompare(a.date)),
    };
  }, [tasks, tag, isUntagged, isUncategorizedDirect, parentTag]);

  // Billing roll-up for this exact tag (does not roll up children — matches BillingModule)
  const billing = useMemo(() => {
    if (!billingSettings?.billable || isUntagged || isUncategorizedDirect) return null;
    const tagInvoices = allInvoices.filter(inv => inv.items.some(it => it.tagValue === tag));
    const billed = tagInvoices.reduce((sum, inv) => {
      return sum + inv.items
        .filter(it => it.tagValue === tag)
        .reduce((s, it) => s + Number(it.amount || 0), 0);
    }, 0);
    const invoicedHours = tagInvoices.reduce((sum, inv) => {
      return sum + inv.items
        .filter(it => it.tagValue === tag)
        .reduce((s, it) => s + Number(it.hours || 0), 0);
    }, 0);
    // Invoices cover all dates and the exact tag, independently of chart filters.
    const completed = allTasks.filter(t => t.completed && t.archiveReason !== 'deleted' && t.category === tag)
      .sort((a, b) => a.date.localeCompare(b.date));
    const completedHours = taskTotals(completed).completedMinutes / 60;
    const unbilledHours = Math.max(0, completedHours - invoicedHours);
    const unbilled = billingSettings.rateType === 'hourly'
      ? unbilledHours * (billingSettings.hourlyRate || 0)
      : unbilledHours > 0 ? (billingSettings.flatRate || 0) : 0;
    const currency = billingSettings.currency || tagInvoices[0]?.currency || 'USD';
    return { billed, unbilled, invoicedHours, unbilledHours, currency, completed };
  }, [billingSettings, allInvoices, tag, allTasks, isUntagged, isUncategorizedDirect]);

  // Allocate invoiced hours chronologically (oldest completed task first) to determine which tasks are "invoiced"
  const invoicedTaskIds = useMemo(() => {
    if (!billing) return new Set<string>();
    const ids = new Set<string>();
    let remaining = billing.invoicedHours;
    for (const t of billing.completed) {
      if (remaining <= 0.0001) break;
      ids.add(t.id);
      remaining -= (t.duration || 30) / 60;
    }
    return ids;
  }, [billing]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 20 }}
      transition={{ duration: 0.2 }}
      className="fixed inset-0 z-50 bg-background/95 backdrop-blur-sm overflow-y-auto"
    >
      <div className="max-w-lg mx-auto px-4 py-6">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div>
            <h2 className="font-display text-lg font-bold text-foreground tracking-tight">{label.toUpperCase()}</h2>
            <p className="text-[9px] font-mono text-foreground/70 tracking-wide mt-0.5">
              {batchMode ? `${selectedIds.size} SELECTED` : rangeLabel}
            </p>
          </div>
          <div className="flex items-center gap-1">
            {batchMode && (
              <>
                <Popover open={showTagPicker} onOpenChange={setShowTagPicker}>
                  <PopoverTrigger asChild>
                    <button
                      disabled={selectedIds.size === 0}
                      className="px-2.5 py-1.5 rounded-md text-[10px] font-mono tracking-[0.12em] border border-primary/40 text-primary hover:bg-primary/10 transition-colors flex items-center gap-1.5 disabled:opacity-40"
                    >
                      <TagIcon size={11} /> ASSIGN TAG
                    </button>
                  </PopoverTrigger>
                  <PopoverContent className="w-44 p-1 z-[70]" align="end">
                    <TagPickerMenu
                      value=""
                      onChange={(v) => applyTagToSelected(v)}
                      onClose={() => setShowTagPicker(false)}
                    />
                  </PopoverContent>
                </Popover>
                <button
                  onClick={exitBatchMode}
                  className="px-2.5 py-1.5 rounded-md text-[10px] font-mono tracking-[0.12em] text-muted-foreground hover:text-foreground hover:bg-muted/40 transition-colors"
                >
                  CANCEL
                </button>
              </>
            )}
            {!batchMode && (
              <button aria-label="Close tag details" onClick={onClose} className="p-2 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted/40 transition-colors">
                <X size={18} />
              </button>
            )}
          </div>
        </div>

        {/* Summary cards */}
        <div className="grid grid-cols-2 gap-3 mb-6">
          {[
            { icon: Clock, label: 'TOTAL SCHEDULED', value: formatTime(stats.scheduledMinutes) },
            { icon: CheckCircle, label: 'TOTAL COMPLETED', value: formatTime(stats.completedMinutes) },
            { icon: Calendar, label: 'TASKS', value: stats.taskCount },
            { icon: TrendingUp, label: 'COMPLETION', value: `${stats.completionRate}%` },
          ].map(card => (
            <div key={card.label} className="border border-border/30 rounded-md p-3 bg-card/50">
              <div className="flex items-center gap-1.5 mb-1">
                <card.icon size={10} className="text-muted-foreground/40" />
                <span className="text-[10px] font-mono text-foreground/70 tracking-wide">{card.label}</span>
              </div>
              <span className="text-base font-display font-bold text-foreground">{card.value}</span>
            </div>
          ))}
        </div>

        {/* Billing roll-up — only when this tag is billable */}
        {billing && (
          <div className="grid grid-cols-2 gap-3 mb-6">
            <div className="border border-border/30 rounded-md p-3 bg-card/50">
              <div className="flex items-center gap-1.5 mb-1">
                <Receipt size={10} className="text-muted-foreground/40" />
                <span className="text-[10px] font-mono text-foreground/70 tracking-wide">BILLED · EXACT TAG · ALL TIME</span>
              </div>
              <span className="text-base font-display font-bold text-foreground tabular-nums">
                {formatCurrency(billing.billed, billing.currency)}
              </span>
              <span className="text-[9px] font-mono text-muted-foreground/40 block mt-0.5 tabular-nums">
                {billing.invoicedHours.toFixed(2)}h invoiced
              </span>
            </div>
            <div className={`border rounded-md p-3 ${billing.unbilled > 0 ? 'border-primary/40 bg-primary/5' : 'border-border/30 bg-card/50'}`}>
              <div className="flex items-center gap-1.5 mb-1">
                <DollarSign size={10} className={billing.unbilled > 0 ? 'text-primary/70' : 'text-muted-foreground/40'} />
                <span className={`text-[8px] font-mono tracking-[0.12em] ${billing.unbilled > 0 ? 'text-primary/80' : 'text-muted-foreground/40'}`}>UNBILLED · EXACT TAG · ALL TIME</span>
              </div>
              <span className={`text-base font-display font-bold tabular-nums ${billing.unbilled > 0 ? 'text-primary' : 'text-foreground'}`}>
                {formatCurrency(billing.unbilled, billing.currency)}
              </span>
              <span className="text-[9px] font-mono text-muted-foreground/40 block mt-0.5 tabular-nums">
                {billing.unbilledHours.toFixed(2)}h pending
              </span>
            </div>
          </div>
        )}

        {/* Top days */}
        {stats.topDays.length > 0 && (
          <div className="mb-6">
            <h3 className="text-[9px] font-mono text-foreground/70 tracking-[0.15em] mb-2">TOP DAYS</h3>
            <div className="flex gap-2">
              {stats.topDays.map(([day, mins]) => (
                <div key={day} className="border border-border/30 rounded px-3 py-2 bg-card/30 flex-1 text-center">
                  <span className="text-[11px] font-mono text-foreground/80 block">{day}</span>
                  <span className="text-[9px] font-mono text-muted-foreground/50">{formatTime(mins)}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Goals — only for real tags (not the synthetic untagged / uncategorized buckets) */}
        {!isUntagged && !isUncategorizedDirect && (
          <>
            <TagBillingEditor tag={tag} tagLabel={label} />
            <TagGoalEditor tag={tag} />
            <TagNotesEditor tag={tag} />
          </>
        )}

        {/* Recent tasks */}
        <div>
          <h3 className="text-[9px] font-mono text-foreground/70 tracking-[0.15em] mb-2">
            RECENT TASKS <span className="text-muted-foreground/30">({stats.recentTasks.length})</span>
          </h3>
          {batchMode ? (
            <p className="text-[9px] font-mono text-primary/70 mb-2 leading-relaxed">
              Tap tasks to select, then ASSIGN TAG. Long-press already enabled batch mode.
            </p>
          ) : (isUntagged || isUncategorizedDirect) && stats.recentTasks.length > 0 && (
            <p className="text-[9px] font-mono text-muted-foreground/50 mb-2 leading-relaxed">
              Click a task to open it. Long-press to batch-assign a tag to multiple tasks.
            </p>
          )}
          <div className="space-y-1">
            {stats.recentTasks.slice(0, visibleCount).map(t => {
              const isSynthetic = t.id.startsWith('cal-');
              const selected = selectedIds.has(t.id);
              return (
                <button
                  key={t.id}
                  disabled={isSynthetic}
                  onPointerDown={() => { if (!isSynthetic) startLongPress(t.id); }}
                  onPointerUp={cancelLongPress}
                  onPointerLeave={cancelLongPress}
                  onPointerCancel={cancelLongPress}
                  onClick={() => {
                    if (longPressFired.current) { longPressFired.current = false; return; }
                    if (batchMode) {
                      if (!isSynthetic) toggleSelected(t.id);
                    } else {
                      setEditingTask(t.id);
                    }
                  }}
                  onContextMenu={(e) => {
                    if (isSynthetic) return;
                    e.preventDefault();
                    setBatchMode(true);
                    setSelectedIds(prev => { const n = new Set(prev); n.add(t.id); return n; });
                  }}
                  className={`w-full flex items-center gap-2 py-1.5 px-2 rounded border transition-colors text-left cursor-pointer select-none ${
                    selected
                      ? 'border-primary/50 bg-primary/10'
                      : 'border-border/20 bg-card/30 hover:bg-card/60'
                  } ${isSynthetic ? 'cursor-default' : ''}`}
                >
                  {batchMode && (
                    <div className={`w-3 h-3 rounded-sm border shrink-0 flex items-center justify-center ${
                      selected ? 'bg-primary border-primary' : 'border-muted-foreground/40'
                    }`}>
                      {selected && <div className="w-1.5 h-1.5 bg-primary-foreground rounded-[1px]" />}
                    </div>
                  )}
                  <div className={`w-1.5 h-1.5 rounded-full ${t.completed ? 'bg-green-500/60' : 'bg-muted-foreground/30'}`} />
                  <span className="text-[10px] font-mono text-foreground/70 flex-1 truncate flex items-center gap-1.5">
                    <span className="truncate">{t.title}</span>
                    {invoicedTaskIds.has(t.id) && (
                      <CheckCircle2
                        size={10}
                        className="text-primary/70 shrink-0"
                        aria-label="Invoiced"
                      />
                    )}
                  </span>
                  <span className="text-[8px] font-mono text-foreground/70 shrink-0">{t.date}</span>
                  <span className="text-[8px] font-mono text-muted-foreground/60 tabular-nums shrink-0 ml-1 min-w-[28px] text-right">
                    {formatTime(t.duration || 30)}
                  </span>
                </button>
              );
            })}
            {stats.recentTasks.length === 0 && (
              <p className="text-[10px] font-mono text-muted-foreground/40 text-center py-4">NO TASKS</p>
            )}
          </div>
          {visibleCount < stats.recentTasks.length && (
            <button
              onClick={() => setVisibleCount(c => c + PAGE_SIZE)}
              className="w-full mt-3 py-2 text-[9px] font-mono text-muted-foreground/60 hover:text-foreground tracking-[0.15em] border border-border/30 rounded hover:bg-muted/40 transition-colors"
            >
              LOAD MORE ({stats.recentTasks.length - visibleCount} REMAINING)
            </button>
          )}
        </div>
      </div>
    </motion.div>
  );
}
