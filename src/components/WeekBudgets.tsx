import { useMemo, useState } from 'react';
import { ChevronDown, Plus } from 'lucide-react';
import { useGoalsProgress } from '@/hooks/useGoalsProgress';
import { useBudgetPulseStore, type BudgetPulseMode } from '@/store/budgetPulseStore';
import { useLibraryDragStore } from '@/store/libraryDragStore';
import { useScheduledDragStore } from '@/store/scheduledDragStore';
import { useTaskStore } from '@/store/taskStore';
import { useGoalsStore } from '@/store/goalsStore';
import { getOverBudgetGoalIdsForPlacement } from '@/lib/budgetCheck';
import { getWeekBounds } from '@/hooks/useCurrentTime';
import { GoalForm } from './analytics/GoalForm';
import { GoalRow } from './analytics/GoalRow';

export function WeekBudgets({ weekStart }: { weekStart: string }) {
  const budgets = useGoalsProgress(weekStart);
  const [expanded, setExpanded] = useState(true);
  const [editing, setEditing] = useState<string | null>(null);
  const empty = budgets.length === 0;

  const tasks = useTaskStore((s) => s.tasks);
  const goals = useGoalsStore((s) => s.goals);
  const previewPulse = useBudgetPulseStore((s) => s.previewPulse);
  const libDragActive = useLibraryDragStore((s) => s.active);
  const libDragItem = useLibraryDragStore((s) => s.item);
  const libDragDate = useLibraryDragStore((s) => s.targetDate);
  const scheduledDragActive = useScheduledDragStore((s) => s.active);
  const scheduledDragTaskId = useScheduledDragStore((s) => s.taskId);
  const scheduledDragDate = useScheduledDragStore((s) => s.targetDate);
  const scheduledDragDuration = useScheduledDragStore((s) => s.duration);
  const scheduledDragCopyMode = useScheduledDragStore((s) => s.copyMode);

  const activeGoalIds = useMemo(() => {
    const ids = new Set<string>();
    if (previewPulse && previewPulse.weekStart === weekStart) {
      previewPulse.goalIds.forEach((id) => ids.add(id));
    }
    if (libDragActive && libDragItem && libDragDate && getWeekBounds(libDragDate).start === weekStart) {
      getOverBudgetGoalIdsForPlacement({
        tasks,
        goals,
        date: libDragDate,
        category: libDragItem.category,
        duration: libDragItem.duration,
      }).forEach((id) => ids.add(id));
    }
    if (scheduledDragActive && scheduledDragTaskId && scheduledDragDate && getWeekBounds(scheduledDragDate).start === weekStart) {
      const draggedTask = tasks.find((t) => t.id === scheduledDragTaskId);
      if (draggedTask) {
        getOverBudgetGoalIdsForPlacement({
          tasks,
          goals,
          date: scheduledDragDate,
          category: draggedTask.category,
          duration: scheduledDragDuration || draggedTask.duration || 30,
          excludeTaskId: scheduledDragCopyMode ? undefined : draggedTask.id,
        }).forEach((id) => ids.add(id));
      }
    }
    return ids;
  }, [
    weekStart,
    previewPulse,
    libDragActive,
    libDragItem,
    libDragDate,
    scheduledDragActive,
    scheduledDragTaskId,
    scheduledDragDate,
    scheduledDragDuration,
    scheduledDragCopyMode,
    tasks,
    goals,
  ]);

  const titlePulseMode: BudgetPulseMode | null = activeGoalIds.size > 0 ? 'active' : null;

  function add() {
    setExpanded(true);
    setEditing('new');
  }

  return (
    <section aria-label="Weekly budgets" className="min-w-0 border-t border-foreground/10 py-2 text-foreground">
      <div className="flex items-center justify-between">
        <button type="button" aria-expanded={empty ? editing === 'new' : expanded}
          data-budget-title-pulse={titlePulseMode || undefined}
          className="flex flex-1 items-center gap-1 py-1 text-[13px] font-medium text-foreground/75 hover:text-foreground"
          onClick={() => {
            if (empty) setEditing(editing ? null : 'new');
            else setExpanded(!expanded);
          }}>
          {empty ? <Plus size={13} /> : <ChevronDown size={13} className={expanded ? '' : '-rotate-90'} />}
          {empty ? 'Set weekly budget' : 'Weekly budgets'}
        </button>
        {!empty && (
          <button type="button" aria-label="Add weekly budget" className="p-1 text-foreground/75 hover:text-foreground" onClick={add}>
            <Plus size={14} />
          </button>
        )}
      </div>
      {expanded && budgets.map(p => {
        const goalPulse: BudgetPulseMode | null = activeGoalIds.has(p.goal.id) ? 'active' : null;
        return editing === p.goal.id
          ? <GoalForm key={p.goal.id} goal={p.goal} weeklyOnly onClose={() => setEditing(null)} />
          : <GoalRow key={p.goal.id} progress={p} compact pulseMode={goalPulse} onEdit={() => setEditing(p.goal.id)} />;
      })}
      {expanded && editing === 'new' && <GoalForm weeklyOnly onClose={() => setEditing(null)} />}
    </section>
  );
}
