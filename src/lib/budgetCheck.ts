import { useLibraryStore } from '@/store/libraryStore';
import { getWeekBounds } from '@/hooks/useCurrentTime';
import { tagMatches } from '@/lib/analytics';
import type { Goal } from '@/store/goalsStore';
import type { Task } from '@/store/taskStore';

export function getWeeklyLimitGoals(goals: Goal[]): Goal[] {
  return goals.filter(
    (g) => g.mode === 'limit' && g.period === 'weekly' && g.metric === 'scheduled-minutes',
  );
}

export function computeWeeklyBudgetMinutes(
  tasks: Task[],
  weekStart: string,
  weekEnd: string,
  tag: string,
  excludeTaskId?: string,
): number {
  const active = tasks.filter(
    (t) =>
      !t.inWaitingRoom &&
      t.archiveReason !== 'deleted' &&
      t.archiveReason !== 'archived' &&
      t.id !== excludeTaskId,
  );
  const groupsWithChildren = new Set(active.map((t) => t.groupId).filter(Boolean));
  let total = 0;
  for (const t of active) {
    if (groupsWithChildren.has(t.id)) continue;
    if (!t.date || t.date < weekStart || t.date > weekEnd) continue;
    if (!tagMatches(t.category, tag, useLibraryStore.getState().categories)) continue;
    total += t.duration ?? 30;
  }
  return total;
}

export interface BudgetPlacementCheckInput {
  tasks: Task[];
  goals: Goal[];
  date: string;
  category?: string;
  duration: number;
  excludeTaskId?: string;
}

/**
 * Returns IDs of weekly limit goals that would be over budget when placing,
 * dragging, or resizing a task on `date` with `category` and `duration`.
 */
export function getOverBudgetGoalIdsForPlacement({
  tasks,
  goals,
  date,
  category,
  duration,
  excludeTaskId,
}: BudgetPlacementCheckInput): string[] {
  if (!date) return [];
  const limits = getWeeklyLimitGoals(goals);
  if (limits.length === 0) return [];
  const { start: weekStart, end: weekEnd } = getWeekBounds(date);
  const added = duration || 30;

  const exceeded: string[] = [];
  for (const goal of limits) {
    if (!tagMatches(category, goal.tag, useLibraryStore.getState().categories)) continue;
    const baseWithoutExcluded = computeWeeklyBudgetMinutes(
      tasks,
      weekStart,
      weekEnd,
      goal.tag,
      excludeTaskId,
    );
    const projectedTotal = baseWithoutExcluded + added;
    if (projectedTotal > goal.target) {
      exceeded.push(goal.id);
    }
  }
  return exceeded;
}
