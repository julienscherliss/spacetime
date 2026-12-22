import { useEffect, useMemo } from 'react';
import { toast } from 'sonner';
import { startOfDay, startOfWeek, startOfMonth, endOfMonth, format, parseISO, addDays } from 'date-fns';
import { tagMatches, taskTotals } from '@/lib/analytics';
import { useAnalyticsTasks } from './useAnalyticsData';
import { useCurrentTime } from './useCurrentTime';
import { useLibraryStore } from '@/store/libraryStore';
import { useGoalsStore, type Goal, type GoalPeriod } from '@/store/goalsStore';

export interface GoalProgress {
  goal: Goal;
  current: number;
  target: number;
  pct: number;
  reached: boolean;
  periodLabel: string;
  periodKey: string;
  tagLabel: string;
}

function periodRange(period: GoalPeriod, ref: Date, weekStart?: string): { start: Date; end: Date; key: string; label: string } {
  if (period === 'daily') {
    const d = startOfDay(ref);
    return { start: d, end: d, key: format(d, 'yyyy-MM-dd'), label: 'TODAY' };
  }
  if (period === 'weekly') {
    const start = weekStart ? parseISO(weekStart) : startOfWeek(ref, { weekStartsOn: 1 });
    const end = addDays(start, 6);
    return { start, end, key: `W-${format(start, 'yyyy-MM-dd')}`, label: 'THIS WEEK' };
  }
  const start = startOfMonth(ref);
  const end = endOfMonth(ref);
  return { start, end, key: `M-${format(start, 'yyyy-MM')}`, label: 'THIS MONTH' };
}

export function useGoalsProgress(weekStart?: string): GoalProgress[] {
  const tasks = useAnalyticsTasks();
  const { dateStr } = useCurrentTime();
  const goals = useGoalsStore((s) => s.goals);
  const categories = useLibraryStore((s) => s.categories);

  return useMemo(() => {
    const ref = parseISO(dateStr);
    const visibleGoals = weekStart
      ? goals.filter(g => g.metric === 'scheduled-minutes' && g.period === 'weekly')
      : goals;
    return visibleGoals.map((goal) => {
      const { start, end, key, label } = periodRange(goal.period, ref, weekStart);
      const first = format(start, 'yyyy-MM-dd');
      const last = format(end, 'yyyy-MM-dd');
      const inRange = tasks.filter(t => t.date >= first && t.date <= last && tagMatches(t.category, goal.tag, categories));

      const totals = taskTotals(inRange);
      const current = goal.metric === 'completed-tasks' ? totals.completedCount
        : goal.metric === 'scheduled-minutes' ? totals.scheduledMinutes : totals.completedMinutes;

      const tagLabel =
        goal.tag === '' ? 'UNTAGGED' : (categories.find((c) => c.value === goal.tag)?.label || goal.tag);

      const pct = goal.target > 0 ? Math.min(1, current / goal.target) : 0;
      return {
        goal,
        current,
        target: goal.target,
        pct,
        reached: goal.mode !== 'limit' && current >= goal.target && goal.target > 0,
        periodLabel: label,
        periodKey: key,
        tagLabel,
      };
    });
  }, [goals, tasks, categories, dateStr, weekStart]);
}

/** Mount once at the app/Analytics level — fires a single toast per period when a goal is hit. */
export function useGoalCelebrationWatcher() {
  const progress = useGoalsProgress();
  const markCelebrated = useGoalsStore((s) => s.markCelebrated);

  useEffect(() => {
    const { lastCelebrated } = useGoalsStore.getState();
    progress.forEach((p) => {
      if (!p.reached) return;
      if (lastCelebrated[p.goal.id] === p.periodKey) return;
      const metricLabel =
        p.goal.metric === 'completed-tasks'
          ? `${p.target} task${p.target === 1 ? '' : 's'} completed`
          : p.goal.metric === 'scheduled-minutes'
            ? `${p.target} min scheduled`
            : `${p.target} min completed`;
      toast.success(`Goal reached — ${p.tagLabel}`, {
        description: `${metricLabel} · ${p.periodLabel.toLowerCase()}. Nice work.`,
        duration: 6000,
      });
      markCelebrated(p.goal.id, p.periodKey);
    });
  }, [progress, markCelebrated]);
}