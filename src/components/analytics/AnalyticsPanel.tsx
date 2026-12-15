import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, BarChart3 } from 'lucide-react';
import { AnalyticsFilterBar } from './AnalyticsFilterBar';
import { TagAllocationChart } from './TagAllocationChart';
import { TimeOverTimeChart } from './TimeOverTimeChart';
import { ActivityHeatmap } from './ActivityHeatmap';
import { formatMinutes } from '@/lib/analytics';
import { NeglectedTags } from './NeglectedTags';
import { ReflectionInsights } from './ReflectionInsights';
import { TagDetailPanel } from './TagDetailPanel';
import { GoalsModule } from './GoalsModule';
import { useGoalCelebrationWatcher } from '@/hooks/useGoalsProgress';
import { useAnalyticsData, defaultFilters, type AnalyticsFilters } from '@/hooks/useAnalyticsData';
import { format } from 'date-fns';

interface Props {
  open: boolean;
  onClose: () => void;
}

function ModuleCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="paper-insights-module">
      <h2>{title}</h2>
      <div>{children}</div>
    </section>
  );
}

export function AnalyticsPanel({ open, onClose }: Props) {
  const [filters, setFilters] = useState<AnalyticsFilters>(defaultFilters);
  const [detailTag, setDetailTag] = useState<string | null>(null);

  const data = useAnalyticsData(filters);
  useGoalCelebrationWatcher();

  const updateFilters = (patch: Partial<AnalyticsFilters>) => {
    setFilters(f => ({ ...f, ...patch }));
  };

  const rangeLabel = `${format(data.range.start, 'MMM d')} – ${format(data.range.end, 'MMM d')}`;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="paper-library fixed inset-0 z-50 bg-background overflow-y-auto"
        >
          <div className="paper-insights max-w-3xl mx-auto px-5 py-6">
            {/* Header */}
            <div className="flex items-start justify-between mb-4">
              <div>
                <h1 className="paper-library-heading">Insights</h1>
                <p className="paper-insights-range">{rangeLabel}</p>
              </div>
              <button
                aria-label="Close insights"
                onClick={onClose}
                className="p-2 rounded-md text-muted-foreground/50 hover:text-foreground hover:bg-muted/40 transition-colors"
              >
                <X size={18} />
              </button>
            </div>

            {/* Filters */}
            <div className="mb-5">
              <AnalyticsFilterBar filters={filters} onChange={updateFilters} />
            </div>

            {/* One sentence instead of four totals: hours first, then the task rate. */}
            <p className="paper-insights-lead">
              <strong>{formatMinutes(data.totals.completedMinutes)}</strong> completed of {formatMinutes(data.totals.scheduledMinutes)} scheduled
            </p>
            <p className="paper-insights-sub">
              {data.totals.completedCount} of {data.totals.taskCount} {data.totals.taskCount === 1 ? 'task' : 'tasks'} done
              {data.totals.taskCount > 0 && ` · ${Math.round(data.totals.completionRate)}% of tasks`}
            </p>

            {/* Modules */}
            <div className="space-y-4">
              <ModuleCard title="Time by tag">
                <TagAllocationChart
                  data={data.tagBreakdown}
                  dataType={filters.dataType}
                  onTagClick={setDetailTag}
                />
              </ModuleCard>

              <ModuleCard title="Goals and limits">
                <GoalsModule />
              </ModuleCard>

              <ModuleCard title="Trend">
                <TimeOverTimeChart
                  data={data.dayBreakdown}
                  prevData={data.prevDayBreakdown}
                  dataType={filters.dataType}
                  compareMode={filters.compareMode}
                />
              </ModuleCard>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <ModuleCard title="Activity · 12 weeks">
                  <ActivityHeatmap data={data.heatmap} />
                </ModuleCard>

                <ModuleCard title="Signals">
                  <NeglectedTags />
                </ModuleCard>
              </div>

              <ModuleCard title="Reflection · fixed tasks you moved">
                <ReflectionInsights range={data.range} />
              </ModuleCard>
            </div>

            {/* Empty state */}
            {data.totals.taskCount === 0 && (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <BarChart3 size={32} className="text-muted-foreground/15 mb-3" />
                <p className="text-[11px] font-mono text-muted-foreground/40 tracking-wide">
                  Nothing scheduled in this period
                </p>
                <p className="text-[9px] font-mono text-muted-foreground/25 mt-1">
                  Try another range or clear the filters
                </p>
              </div>
            )}

            {/* Bottom spacer */}
            <div className="h-16" />
          </div>

          {/* Tag detail drill-down */}
          <AnimatePresence>
            {detailTag && (
              <TagDetailPanel tag={detailTag} tasks={data.tasks} rangeLabel={rangeLabel} onClose={() => setDetailTag(null)} />
            )}
          </AnimatePresence>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
