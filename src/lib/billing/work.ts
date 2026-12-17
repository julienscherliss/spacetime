/*
 * Which completed work exists, and which billing project owns it.
 *
 * Each completed task occurrence counts once, by its own id. Group containers
 * that hold children are skipped (the children count), matching Insights.
 * Deleted, unfinished and unscheduled work never counts. An explicit zero
 * duration stays zero: "Continue later" after one minute bills nothing now.
 */

export interface WorkTask {
  id: string;
  date: string;
  duration?: number | null;
  completed: boolean;
  category?: string;
  archiveReason?: 'completed' | 'deleted' | 'archived';
  inWaitingRoom?: boolean;
  groupId?: string;
  type?: string;
}

/** The billing settings fields this module reads; matches TagBillingSettings. */
export interface ProjectSettings {
  id: string;
  tagValue: string;
  billable: boolean;
  parentOnly: boolean;
  rateType: 'hourly' | 'flat';
  hourlyRate: number;
  flatRate: number;
  /**
   * readyAt: when a fixed charge was marked ready to invoice. null means not yet
   * ready (it is not unbilled until then); a missing value is an older charge,
   * which stays ready as before.
   */
  flatItems: { id?: string; description: string; amount: number; quantity?: number | null; unit?: string; readyAt?: string | null }[];
  clientName: string;
  clientId: string | null;
  currency: string;
}

/** The fallback used across Spacetime when a task has no duration at all. */
export const MISSING_DURATION_MINUTES = 30;

export function workMinutes(task: Pick<WorkTask, 'duration'>): number {
  if (task.duration === null || task.duration === undefined) return MISSING_DURATION_MINUTES;
  return Number.isFinite(task.duration) && task.duration > 0 ? Math.round(task.duration) : 0;
}

export interface WorkItem {
  taskId: string;
  date: string;
  minutes: number;
  tag: string;
}

/** Completed, non-deleted, scheduled task occurrences with a tag; each exactly once. */
export function eligibleWork(tasks: WorkTask[]): WorkItem[] {
  const containers = new Set<string>();
  for (const t of tasks) if (t.groupId) containers.add(t.groupId);
  const seen = new Set<string>();
  const out: WorkItem[] = [];
  for (const t of tasks) {
    if (!t.completed || t.archiveReason === 'deleted' || t.archiveReason === 'archived' || t.inWaitingRoom) continue;
    if (!t.category || containers.has(t.id) || seen.has(t.id)) continue;
    seen.add(t.id);
    out.push({ taskId: t.id, date: t.date, minutes: workMinutes(t), tag: t.category });
  }
  return out;
}

export type Attribution =
  | { kind: 'project'; project: ProjectSettings }
  | { kind: 'review'; reason: 'missing-settings'; tag: string; anchor: ProjectSettings }
  | { kind: 'none' };

/**
 * Walk from the task's tag to the root. An explicitly billable tag owns its
 * time; an explicit opt-out blocks inheritance; otherwise the nearest billable
 * ancestor owns it. A parent-only tag is a container: work beneath it belongs
 * to its child on the path, and if that child has no settings the work needs
 * review rather than a guessed rate.
 */
export function attribute(tag: string, byTag: Map<string, ProjectSettings>): Attribution {
  if (!tag) return { kind: 'none' };
  const parts = tag.split('/');
  for (let i = parts.length; i >= 1; i--) {
    const path = parts.slice(0, i).join('/');
    const s = byTag.get(path);
    if (!s) continue;
    if (s.billable) return { kind: 'project', project: s };
    if (s.parentOnly) {
      // Work on the container itself is not billable.
      if (i === parts.length) return { kind: 'none' };
      // Beneath it, nothing billable sits between the task and the container.
      return { kind: 'review', reason: 'missing-settings', tag: parts.slice(0, i + 1).join('/'), anchor: s };
    }
    return { kind: 'none' }; // explicit opt-out
  }
  return { kind: 'none' };
}

export interface AttributedWork extends WorkItem {
  projectTag: string;
}

export interface WorkResolution {
  byProject: Map<string, AttributedWork[]>;
  /** Work under a parent-only container whose child tag has no billing settings. */
  review: { tag: string; anchorTag: string; items: WorkItem[] }[];
}

export function resolveWork(tasks: WorkTask[], settings: ProjectSettings[], range?: DateRange): WorkResolution {
  const byTag = new Map(settings.map(s => [s.tagValue, s]));
  const byProject = new Map<string, AttributedWork[]>();
  const review = new Map<string, { tag: string; anchorTag: string; items: WorkItem[] }>();
  for (const item of eligibleWork(tasks)) {
    if (range && !inRange(item.date, range)) continue;
    const a = attribute(item.tag, byTag);
    if (a.kind === 'project') {
      const list = byProject.get(a.project.tagValue) ?? [];
      list.push({ ...item, projectTag: a.project.tagValue });
      byProject.set(a.project.tagValue, list);
    } else if (a.kind === 'review') {
      const entry = review.get(a.tag) ?? { tag: a.tag, anchorTag: a.anchor.tagValue, items: [] };
      entry.items.push(item);
      review.set(a.tag, entry);
    }
  }
  return { byProject, review: [...review.values()] };
}

/** Inclusive calendar dates as yyyy-MM-dd strings in the app's time zone. */
export interface DateRange { start: string; end: string }

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export type RangeState =
  | { kind: 'all' }
  | { kind: 'range'; range: DateRange }
  | { kind: 'incomplete'; message: string };

/** Interpret the date filter. Half-entered or reversed ranges block issuing. */
export function readRange(enabled: boolean, start: string, end: string): RangeState {
  if (!enabled) return { kind: 'all' };
  if (!DAY.test(start) || !DAY.test(end)) return { kind: 'incomplete', message: 'Choose both dates to limit the work.' };
  if (start > end) return { kind: 'incomplete', message: 'The start date is after the end date.' };
  return { kind: 'range', range: { start, end } };
}

export function inRange(date: string, range: DateRange) {
  return date >= range.start && date <= range.end;
}
