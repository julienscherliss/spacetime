import { tagHierarchy, type TagNode } from '@/lib/tagHierarchy';
import type { Task } from '@/store/taskStore';

export const DIRECT_TAG_SUFFIX = '\u0000uncategorized';

export function tagMatches(category: string | undefined, tag: string, tags?: readonly TagNode[]) {
  if (!tag) return !category;
  if (tags) return !!category && tagHierarchy(tags).contains(tag, category);
  return category === tag || !!category?.startsWith(tag + '/');
}

/** Keep 100% reserved for completed work, including on large task lists. */
export function progressPercent(done: number, total: number) {
  if (total <= 0 || done <= 0) return 0;
  if (done >= total) return 100;
  return Math.min(99, Math.round(100 * done / total));
}

export function formatMinutes(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h && m ? `${h}h ${m}m` : h ? `${h}h` : `${m}m`;
}

export function taskTotals(tasks: Task[]) {
  let scheduledMinutes = 0;
  let completedMinutes = 0;
  let completedCount = 0;
  for (const t of tasks) {
    scheduledMinutes += t.duration ?? 30;
    if (t.completed) {
      completedMinutes += t.duration ?? 30;
      completedCount++;
    }
  }
  return {
    scheduledMinutes, completedMinutes, completedCount, taskCount: tasks.length,
    completionRate: progressPercent(completedCount, tasks.length),
  };
}
