import { create } from 'zustand';
import { eligibleTodayTasks, getAppClock, type FocusEntryPanel } from '@/lib/appEntryDestination';
import { persist, createJSONStorage } from 'zustand/middleware';
import { accountCacheStorage } from '@/lib/ownedDeviceCache';
import { getWeekBounds } from '@/hooks/useCurrentTime';
import type { Subtask } from '@/components/SubtaskList';
import { getTodayInTz, useTimezoneStore } from '@/store/timezoneStore';
import { cancelNotificationsForTask } from '@/utils/notificationService';
import { cancelWebNotificationsForTask } from '@/utils/webNotificationService';
import { playUISound } from '@/utils/soundEngine';
import { getOccupiedSlots, findValidPosition, wouldOverlap } from '@/utils/collisionDetection';
import { timeToMinutes, minutesToTime } from '@/hooks/useCurrentTime';
import { rebalanceGroup as computeRebalance, MIN_CHILD_DURATION } from '@/utils/groupRebalance';
import { toast } from 'sonner';
import { logAudit } from '@/utils/auditLog';
import { useCheckInsStore } from '@/store/checkInsStore';
import { libraryFieldsFromTask, useLibraryStore } from '@/store/libraryStore';
import type { MoveTriggerSource } from '@/lib/checkIns/types';
// Reflection prompt is now triggered from drop handlers (constraint violations),
// not from inside taskStore. See src/store/reflectionStore.ts.

export type Priority = 0 | 1 | 2 | 3;
export type TaskType = 'one-time' | 'recurring' | 'group';
export type ViewMode = 'focus' | 'day' | 'week' | 'calendar';
export type DaySubMode = 'timeline' | 'list' | 'sequencer';
export type WeekSubMode = 'timeline' | 'list';
/** Which alternate view the DAY tab toggles to when re-tapped. */
export type DayToggleTarget = 'list' | 'sequencer';

export const DEFAULT_TASK_PREFERENCES = {
  viewMode: 'day' as ViewMode,
  daySubMode: 'timeline' as DaySubMode,
  weekSubMode: 'timeline' as WeekSubMode,
  dayToggleTarget: 'sequencer' as DayToggleTarget,
  hasInitializedSubModes: false,
  dayStartHour: 6,
  dayEndHour: 21,
  routinesEnabled: true,
};

/** Clamp and validate persisted task-store UI preferences from cached storage. */
export function normalizeTaskPreferences(raw: unknown): typeof DEFAULT_TASK_PREFERENCES {
  const s = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const hasHours =
    typeof s.dayStartHour === 'number' && Number.isFinite(s.dayStartHour) &&
    typeof s.dayEndHour === 'number' && Number.isFinite(s.dayEndHour);
  const dayStartHour = hasHours
    ? Math.max(0, Math.min(23, Math.floor(s.dayStartHour as number)))
    : DEFAULT_TASK_PREFERENCES.dayStartHour;
  const dayEndHour = hasHours
    ? Math.max(dayStartHour + 1, Math.min(24, Math.floor(s.dayEndHour as number)))
    : DEFAULT_TASK_PREFERENCES.dayEndHour;
  const viewMode: ViewMode =
    s.viewMode === 'focus' || s.viewMode === 'day' || s.viewMode === 'week' || s.viewMode === 'calendar'
      ? s.viewMode
      : DEFAULT_TASK_PREFERENCES.viewMode;
  const daySubMode: DaySubMode =
    s.daySubMode === 'timeline' || s.daySubMode === 'list' || s.daySubMode === 'sequencer'
      ? s.daySubMode
      : DEFAULT_TASK_PREFERENCES.daySubMode;
  const weekSubMode: WeekSubMode =
    s.weekSubMode === 'timeline' || s.weekSubMode === 'list'
      ? s.weekSubMode
      : DEFAULT_TASK_PREFERENCES.weekSubMode;
  const dayToggleTarget: DayToggleTarget =
    s.dayToggleTarget === 'list' || s.dayToggleTarget === 'sequencer'
      ? s.dayToggleTarget
      : DEFAULT_TASK_PREFERENCES.dayToggleTarget;
  const hasInitializedSubModes =
    typeof s.hasInitializedSubModes === 'boolean'
      ? s.hasInitializedSubModes
      : DEFAULT_TASK_PREFERENCES.hasInitializedSubModes;
  const routinesEnabled =
    typeof s.routinesEnabled === 'boolean'
      ? s.routinesEnabled
      : DEFAULT_TASK_PREFERENCES.routinesEnabled;
  return {
    viewMode,
    daySubMode,
    weekSubMode,
    dayToggleTarget,
    hasInitializedSubModes,
    dayStartHour,
    dayEndHour,
    routinesEnabled,
  };
}

export type CustomUnit = 'days' | 'weeks' | 'months' | 'years';

/** Position-in-month for "Nth weekday" recurrence. -1 = last. */
export type NthWeek = 1 | 2 | 3 | 4 | -1;
export interface NthWeekday {
  week: NthWeek;
  day: number; // 0 (Sun) – 6 (Sat)
}

export type RecurrencePattern =
  | { type: 'daily' }
  | { type: 'weekly'; days: number[] }
  | { type: 'monthly'; dayOfMonth: number }
  | { type: 'monthlyNth'; positions: NthWeekday[] }
  | { type: 'yearly'; month: number; dayOfMonth: number }
  | { type: 'weekdays' }
  | { type: 'custom'; interval: number; unit: CustomUnit; days?: number[] };

export interface Task {
  id: string;
  title: string;
  category?: string;
  description?: string;
  subtasks?: Subtask[];
  type: TaskType;
  priority: Priority;
  originalPriority: Priority;
  date: string;
  time?: string;
  duration?: number;
  completed: boolean;
  createdAt: string;
  moveCount: number;
  recurrence?: RecurrencePattern;
  recurrenceParentId?: string;
  isRecurrenceInstance?: boolean;
  isRoutine?: boolean;
  linked?: boolean;
  seriesId?: string;
  linkedGroupId?: string;
  detachedFromSeries?: boolean;
  inWaitingRoom?: boolean;
  waitingRoomCount?: number;
  dueDate?: string;
  archivedAt?: string;
  archiveReason?: 'completed' | 'deleted' | 'archived';
  /** Stable logical work identity preserved across Library <-> Schedule transfers. */
  logicalTaskId?: string;
  /** Linked canonical Library parent ID when this task is a scheduled first step. */
  linkedParentLibraryId?: string;
  /** Linked subtask ID inside the canonical Library parent. */
  linkedSubtaskId?: string;
  /** Cached parent due date shown for context on a scheduled first step without creating duplicate alarms. */
  parentDueDate?: string | null;
  attachments?: { name: string; url: string; type: string }[];
  reminders?: number[];
  /** Optional Lucide icon name override; falls back to the tag's icon. */
  icon?: string;
  /** ID of the parent Group container (if this task lives inside a Group). */
  groupId?: string;
  /** Original duration captured when the task entered a Group; drives squeeze. */
  preferredDuration?: number;
  /** Position of this task inside its parent Group (0-indexed). */
  groupOrder?: number;
  /** For instances generated from a recurrence pattern: the date the pattern
   *  originally scheduled this occurrence for. Preserved even if the user moves
   *  the task to a new date, so we can mark the slot as consumed on the parent
   *  when the occurrence is detached. */
  sourceCalendarId?: string;
  sourceCalendarEventId?: string;
  originalDate?: string;
  /** On recurring parents: dates that should NOT be regenerated because the
   *  occurrence has been detached / unlinked. Prevents duplicate instances. */
  recurrenceExceptions?: string[];
}

export interface DailyStats {
  completed: number;
  total: number;
  pushed: number;
}

export type MoveValidation =
  | { allowed: true }
  | { allowed: false; reason: string };

export interface MoveExecutionOptions {
  actionId?: string;
  source?: MoveTriggerSource;
  isPlacementFromInventory?: boolean;
  skipCheckIn?: boolean;
}

export interface ListReturnZoom {
  taskTime: string;
  taskDuration: number;
}

interface TaskState {
  tasks: Task[];
  viewMode: ViewMode;
  daySubMode: DaySubMode;
  weekSubMode: WeekSubMode;
  dayToggleTarget: DayToggleTarget;
  /** Hour of day (0–23) the timeline/sequencer starts at. Default 6 (6am). */
  dayStartHour: number;
  /** Hour of day (0–23) the timeline/sequencer ends at. Default 21 (9pm). */
  dayEndHour: number;
  routinesEnabled: boolean;
  focusTaskId: string | null;
  focusEntryPanel: FocusEntryPanel | null;
  editingTaskId: string | null;
  showCompletionStats: boolean;
  dailyStats: DailyStats | null;
  navigateToDate: string | null;
  currentDate: string | null;
  listReturnZoom: ListReturnZoom | null;
  showListReturn: boolean;

  setViewMode: (mode: ViewMode) => void;
  setDaySubMode: (mode: DaySubMode) => void;
  setWeekSubMode: (mode: WeekSubMode) => void;
  setDayToggleTarget: (target: DayToggleTarget) => void;
  /** First-run flag for sub-mode defaults (week timeline on desktop, list on mobile). */
  hasInitializedSubModes: boolean;
  setHasInitializedSubModes: (v: boolean) => void;
  setDayHours: (startHour: number, endHour: number) => void;
  setNavigateToDate: (date: string | null) => void;
  setCurrentDate: (date: string | null) => void;
  setListReturnZoom: (zoom: ListReturnZoom | null) => void;
  setShowListReturn: (show: boolean) => void;
  toggleRoutines: () => void;
  addTask: (task: Omit<Task, 'id' | 'createdAt' | 'completed' | 'moveCount' | 'originalPriority'> & { isRoutine?: boolean }) => string;
  updateTask: (id: string, updates: Partial<Task>) => void;
  updateFutureInstances: (taskId: string, fromDate: string, updates: Partial<Task>) => void;
  updateLinkedSeries: (taskId: string, updates: Partial<Task>) => void;
  completeTask: (id: string, elapsedMinutes?: number) => void;
  uncompleteTask: (id: string) => void;
  deleteTask: (id: string) => void;
  archiveTask: (id: string, reason: 'completed' | 'deleted' | 'archived') => void;
  restoreTask: (id: string) => void;
  getArchivedTasks: () => Task[];
  deleteFutureInstances: (parentId: string, fromDate: string) => void;
  removeInstances: (parentId: string) => void;
  deleteRecurrenceSeries: (parentId: string) => void;
  canMoveTask: (id: string, newDate: string, newTime?: string) => MoveValidation;
  moveTask: (id: string, newDate: string, newTime?: string, duration?: number, options?: MoveExecutionOptions) => { blocked: boolean };
  /** Bypasses canMoveTask checks. Used by Reflection flow after the user
   *  acknowledges a constraint violation. Still resolves collisions. */
  forceMoveTask: (id: string, newDate: string, newTime?: string, duration?: number, options?: MoveExecutionOptions) => { blocked: boolean };
  resizeTask: (id: string, newTime: string, newDuration: number) => void;
  reorderTask: (id: string, newTime: string, duration?: number) => void;
  skipFocusTask: () => void;
  setFocusTask: (id: string | null) => void;
  setEditingTask: (id: string | null) => void;
  getTasksForDate: (date: string) => Task[];
  getCurrentFocusTask: () => Task | undefined;
  getNextTask: (currentId: string) => Task | undefined;
  getDailyStats: () => DailyStats;
  dismissCompletionStats: () => void;
  generateRecurringInstances: (startDate: string, endDate: string) => void;
  moveOverdueToWaitingRoom: () => void;
  linkSeriesFromDate: (taskId: string, fromDate: string, linked: boolean) => void;

  // ─── Groups (compound tasks) ──────────────────────────
  /** Convert an existing task into a Group. The original task becomes the first
   *  child of the new Group. Returns the new Group's id, or null on failure. */
  convertTaskToGroup: (taskId: string, groupName: string) => string | null;
  /** Create a Group by bundling 2+ existing scheduled tasks sequentially. */
  createGroupFromTasks: (taskIds: string[], name: string) => string | null;
  /** Create an empty Group container at the given slot. */
  createEmptyGroup: (params: { name: string; date: string; time: string; duration: number }) => string;
  /** Move an existing scheduled task into a Group. Returns false if rejected. */
  addTaskToGroup: (taskId: string, groupId: string) => boolean;
  /** Add a task to a Group and expand the Group duration if adjacent space allows. */
  bundleTaskIntoGroup: (taskId: string, groupId: string) => boolean;
  /** Pull a child task back out of its Group onto the main timeline. */
  removeTaskFromGroup: (taskId: string, dropDate: string, dropTime: string) => void;
  /**
   * Detach a child from its Group and pick it up into "inventory" (carry mode)
   * so the user can choose where to place it next. Removes the task from the
   * timeline (no date/time) and rebalances remaining siblings.
   */
  pickupFromGroup: (taskId: string) => void;
  /** Re-run the proportional-squeeze layout for a Group's children. */
  rebalanceGroupChildren: (groupId: string) => void;
  /** Shift a child task's duration inside its Group (using slack or borrowing from siblings). */
  adjustChildAllocation: (childId: string, deltaMinutes: number) => void;
  /** Reorder a child task to targetIndex within its Group and re-flow times. */
  reorderGroupChild: (childId: string, targetIndex: number) => void;
  /** Mark a Group + every child complete. */
  completeGroup: (groupId: string) => void;
  /** Mark one child complete; auto-completes the parent Group when last child finishes. */
  completeChild: (taskId: string) => void;
  renameGroup: (groupId: string, name: string) => void;
  /** All non-archived children of a Group, sorted by groupOrder. */
  getGroupChildren: (groupId: string) => Task[];
  /** The child currently active in a Group at the given moment (for focus mode). */
  getActiveChildInGroup: (groupId: string, atDate?: Date) => Task | undefined;
}

const generateId = () => crypto.randomUUID();

function deriveType(recurrence?: RecurrencePattern): TaskType {
  return recurrence ? 'recurring' : 'one-time';
}

function isRoutineArchiveCandidate(task: Task, tasksById: Map<string, Task>): boolean {
  const selfIsRoutineSeries = task.isRoutine === true && (
    task.type === 'recurring' ||
    !!task.recurrence ||
    task.isRecurrenceInstance === true ||
    !!task.recurrenceParentId
  );

  if (selfIsRoutineSeries) return true;

  if (!task.groupId) return false;

  const parentGroup = tasksById.get(task.groupId);
  if (!parentGroup) return false;

  return parentGroup.isRoutine === true && (
    !!parentGroup.recurrence ||
    parentGroup.isRecurrenceInstance === true ||
    !!parentGroup.recurrenceParentId
  );
}

function getLinkedScheduleTargetIds(tasks: Task[], activeTask: Task): Set<string> {
  const targetIds = new Set<string>([activeTask.id]);

  if (activeTask.linked !== true || !activeTask.linkedGroupId) {
    return targetIds;
  }

  const groupId = activeTask.linkedGroupId;
  tasks.forEach((candidate) => {
    if (candidate.id === activeTask.id) return;
    if (candidate.completed) return;
    if (candidate.linked !== true) return;
    if (candidate.linkedGroupId !== groupId) return;
    targetIds.add(candidate.id);
  });

  return targetIds;
}

function getTaskSeriesId(task: Task): string {
  return task.seriesId || task.recurrenceParentId || task.id;
}

function isTaskInSameSeries(candidate: Task, seriesId: string): boolean {
  return (
    candidate.id === seriesId ||
    candidate.seriesId === seriesId ||
    candidate.recurrenceParentId === seriesId
  );
}

export function isTaskStillRecurring(task: Task): boolean {
  if (task.detachedFromSeries) return false;
  return !!task.recurrence || task.isRecurrenceInstance === true || !!task.recurrenceParentId;
}

function sortTasksBySeriesOrder(tasks: Task[]): Task[] {
  return [...tasks].sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.createdAt.localeCompare(b.createdAt);
  });
}

function todayInApp() {
  return getTodayInTz(useTimezoneStore.getState().timezone);
}

function focusQueue(state: TaskState) {
  return eligibleTodayTasks(state.tasks, todayInApp(), state.routinesEnabled)
    .sort((a, b) => (a.time || '').localeCompare(b.time || ''));
}

/** Convert a scheduled wall time to an instant before adding elapsed grace hours. */
function scheduledStartMs(date: string, time: string, timezone: string) {
  const wall = Date.parse(date) + timeToMinutes(time) * 60_000;
  if (!Number.isFinite(wall)) return NaN;
  const offsetAt = (ms: number) => {
    const clock = getAppClock(new Date(ms), timezone);
    return Date.parse(clock.date) + clock.minutes * 60_000 - ms;
  };
  // Start from the pre-transition offset. Prefer the first repeated hour
  // in autumn and advance skipped times through the spring gap.
  const first = wall - offsetAt(wall - 86_400_000);
  const corrected = wall - offsetAt(first);
  return corrected === first || corrected + offsetAt(corrected) !== wall ? first : corrected;
}

function computeEffectivePriority(task: Task, today: string): Priority {
  const { mobilityMode, checkInsRollout } = useTimezoneStore.getState();
  // Check-ins rollout disables legacy priority auto-escalation while leaving stored priority untouched.
  if (checkInsRollout || mobilityMode !== 'elite') return task.priority;
  if (!task.dueDate) return task.priority;

  let minPriority = task.priority;

  if (task.dueDate <= today) {
    minPriority = Math.max(minPriority, 2) as Priority;
  } else {
    const weekBounds = getWeekBounds(today);
    if (task.dueDate <= weekBounds.end) {
      minPriority = Math.max(minPriority, 1) as Priority;
    }
  }

  return minPriority as Priority;
}

function resolveGeneratedLinkState(seriesTasks: Task[], occurrenceDate: string): { linked: boolean; linkedGroupId?: string } {
  let activeLinkedGroupId: string | undefined;

  for (const task of sortTasksBySeriesOrder(seriesTasks)) {
    if (task.date > occurrenceDate) break;
    if (task.linked === true && task.linkedGroupId) {
      activeLinkedGroupId = task.linkedGroupId;
    }
  }

  return {
    linked: !!activeLinkedGroupId,
    linkedGroupId: activeLinkedGroupId,
  };
}

// Checklist structure is shared, but checked items belong to one occurrence.
// Without an existing target (a new repeat), every item starts unchecked.
function copyOccurrenceSubtasks(template: Subtask[], existing?: Subtask[]): Subtask[] {
  const progress = new Map(existing?.map(st => [st.id, st.completed]));
  return template.map(st => ({ ...st, completed: progress.get(st.id) ?? false }));
}

/**
 * INVARIANT: a task with `recurrence` set must always be `linked: true`.
 * The only way for a recurring task to become "unlinked" is to stop repeating
 * (recurrence stripped, type → 'one-time'). This prevents zombie series where
 * the parent doesn't propagate edits but instances keep generating.
 *
 * Detached single occurrences (`detachedFromSeries: true`) are exempt — they
 * are no longer part of the series at all.
 */
function enforceRecurringLinkInvariant(task: Task): Task {
  if (!task.recurrence) return task;
  if (task.detachedFromSeries) return task;
  if (task.linked === true && task.linkedGroupId) return task;

  const seriesId = task.seriesId || task.recurrenceParentId || task.id;
  return {
    ...task,
    linked: true,
    linkedGroupId: task.linkedGroupId || seriesId,
    seriesId,
  };
}

function normalizeAllTasks(tasks: Task[]): Task[] {
  // First pass: ensure every recurring parent/instance has a stable linkedGroupId.
  // Second pass: propagate that group id to all members of the same series.
  // Completed scheduled tasks must remain visible with "Show completed".
  // Active overdue tasks legitimately retain their old date/time in Limbo;
  // hydration must not silently place them back on the schedule.
  const normalized = tasks.map((t) => {
    const next = enforceRecurringLinkInvariant(t);
    if (next.inWaitingRoom && next.completed && next.date && next.time) {
      return { ...next, inWaitingRoom: false };
    }
    return next;
  });
  const seriesGroupIds = new Map<string, string>();
  for (const t of normalized) {
    if (!t.recurrence || t.detachedFromSeries) continue;
    const seriesId = t.seriesId || t.recurrenceParentId || t.id;
    if (t.linkedGroupId && !seriesGroupIds.has(seriesId)) {
      seriesGroupIds.set(seriesId, t.linkedGroupId);
    }
  }
  return normalized.map((t) => {
    if (!t.recurrence || t.detachedFromSeries) return t;
    const seriesId = t.seriesId || t.recurrenceParentId || t.id;
    const groupId = seriesGroupIds.get(seriesId) || t.linkedGroupId || seriesId;
    if (t.linked === true && t.linkedGroupId === groupId) return t;
    return { ...t, linked: true, linkedGroupId: groupId, seriesId };
  });
}

function addDays(dateStr: string, n: number): string {
  const d = new Date(dateStr);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().split('T')[0];
}

function addMonths(dateStr: string, n: number, dayOfMonth: number): string {
  const d = new Date(dateStr);
  d.setUTCMonth(d.getUTCMonth() + n + 1, 0);
  d.setUTCDate(Math.min(dayOfMonth, d.getUTCDate()));
  return d.toISOString().slice(0, 10);
}

function addYears(dateStr: string, n: number, month: number, dayOfMonth: number): string {
  const d = new Date(dateStr);
  d.setUTCFullYear(d.getUTCFullYear() + n, month + 1, 0);
  d.setUTCDate(Math.min(dayOfMonth, d.getUTCDate()));
  return d.toISOString().slice(0, 10);
}

function getDayOfWeek(dateStr: string): number {
  return new Date(dateStr + 'T12:00:00').getDay();
}

function nthWeekdayOfMonth(year: number, month: number, week: NthWeek, day: number): string | null {
  if (week === -1) {
    // Last occurrence of `day` in month
    const lastDay = new Date(year, month + 1, 0).getDate();
    for (let d = lastDay; d >= 1; d--) {
      const dt = new Date(year, month, d);
      if (dt.getDay() === day) {
        return `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      }
    }
    return null;
  }
  // 1st-4th
  let count = 0;
  const lastDay = new Date(year, month + 1, 0).getDate();
  for (let d = 1; d <= lastDay; d++) {
    const dt = new Date(year, month, d);
    if (dt.getDay() === day) {
      count++;
      if (count === week) {
        return `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      }
    }
  }
  return null;
}

function getAllOccurrences(
  pattern: RecurrencePattern,
  startDate: string,
  rangeStart: string,
  rangeEnd: string
): string[] {
  const dates: string[] = [];
  const limit = 200;

  switch (pattern.type) {
    case 'daily': {
      let cur = startDate;
      for (let i = 0; i < limit; i++) {
        if (cur > rangeEnd) break;
        if (cur >= rangeStart) dates.push(cur);
        cur = addDays(cur, 1);
      }
      break;
    }
    case 'weekdays': {
      let cur = startDate;
      for (let i = 0; i < limit; i++) {
        if (cur > rangeEnd) break;
        const dow = getDayOfWeek(cur);
        if (dow >= 1 && dow <= 5 && cur >= rangeStart) dates.push(cur);
        cur = addDays(cur, 1);
      }
      break;
    }
    case 'weekly': {
      let cur = startDate;
      for (let i = 0; i < limit; i++) {
        if (cur > rangeEnd) break;
        if (pattern.days.includes(getDayOfWeek(cur)) && cur >= rangeStart) {
          dates.push(cur);
        }
        cur = addDays(cur, 1);
      }
      break;
    }
    case 'monthly': {
      let cur = startDate;
      for (let i = 0; i < limit; i++) {
        if (cur > rangeEnd) break;
        if (cur >= rangeStart) dates.push(cur);
        cur = addMonths(cur, 1, pattern.dayOfMonth);
      }
      break;
    }
    case 'monthlyNth': {
      // Walk month by month from startDate; emit every Nth-weekday match in range.
      const sd = new Date(startDate + 'T12:00:00');
      let year = sd.getFullYear();
      let month = sd.getMonth();
      for (let i = 0; i < limit; i++) {
        const matchesThisMonth: string[] = [];
        for (const pos of pattern.positions) {
          const dStr = nthWeekdayOfMonth(year, month, pos.week, pos.day);
          if (dStr && dStr >= startDate && dStr >= rangeStart && dStr <= rangeEnd) {
            matchesThisMonth.push(dStr);
          }
        }
        matchesThisMonth.sort();
        for (const m of matchesThisMonth) dates.push(m);
        // Advance to next month
        month++;
        if (month > 11) { month = 0; year++; }
        // Stop if next month start exceeds rangeEnd
        const nextMonthStart = `${year}-${String(month + 1).padStart(2, '0')}-01`;
        if (nextMonthStart > rangeEnd) break;
      }
      break;
    }
    case 'yearly': {
      let cur = startDate;
      for (let i = 0; i < limit; i++) {
        if (cur > rangeEnd) break;
        if (cur >= rangeStart) dates.push(cur);
        cur = addYears(cur, 1, pattern.month, pattern.dayOfMonth);
      }
      break;
    }
    case 'custom': {
      const { interval, unit, days: customDays } = pattern;
      if (unit === 'days') {
        let cur = startDate;
        for (let i = 0; i < limit; i++) {
          if (cur > rangeEnd) break;
          if (cur >= rangeStart) dates.push(cur);
          cur = addDays(cur, interval);
        }
      } else if (unit === 'weeks') {
        const targetDays = customDays && customDays.length > 0 ? customDays : [getDayOfWeek(startDate)];
        const startDow = getDayOfWeek(startDate);
        let cur = addDays(startDate, -startDow);
        for (let w = 0; w < limit; w++) {
          for (const dow of targetDays) {
            const day = addDays(cur, dow);
            if (day >= startDate && day <= rangeEnd && day >= rangeStart) {
              dates.push(day);
            }
          }
          cur = addDays(cur, 7 * interval);
          if (cur > rangeEnd) break;
        }
        const unique = [...new Set(dates)].sort();
        dates.length = 0;
        dates.push(...unique);
      } else if (unit === 'months') {
        const dayOfMonth = new Date(startDate + 'T12:00:00').getDate();
        let cur = startDate;
        for (let i = 0; i < limit; i++) {
          if (cur > rangeEnd) break;
          if (cur >= rangeStart) dates.push(cur);
          cur = addMonths(cur, interval, dayOfMonth);
        }
      } else if (unit === 'years') {
        const sd = new Date(startDate + 'T12:00:00');
        let cur = startDate;
        for (let i = 0; i < limit; i++) {
          if (cur > rangeEnd) break;
          if (cur >= rangeStart) dates.push(cur);
          cur = addYears(cur, interval, sd.getMonth(), sd.getDate());
        }
      }
      break;
    }
  }

  return dates;
}

export const useTaskStore = create<TaskState>()(
  persist(
    (set, get) => ({
      tasks: [],
      ...DEFAULT_TASK_PREFERENCES,
      focusTaskId: null,
      focusEntryPanel: null,
      editingTaskId: null,
      showCompletionStats: false,
      dailyStats: null,
      navigateToDate: null,
      currentDate: null,
      listReturnZoom: null,
      showListReturn: false,

      setViewMode: (mode) => {
        const prev = get().viewMode;
        if (mode === 'focus' && prev !== 'focus') playUISound('swell');
        set({ viewMode: mode, focusEntryPanel: null, ...(mode === 'week' && prev !== 'week' ? { weekSubMode: 'timeline' as const } : {}) });
      },
      setDaySubMode: (mode) => set({ daySubMode: mode }),
      setWeekSubMode: (mode) => set({ weekSubMode: mode }),
      setDayToggleTarget: (target) => set({ dayToggleTarget: target }),
      setHasInitializedSubModes: (v) => set({ hasInitializedSubModes: v }),
      setDayHours: (startHour, endHour) => {
        const s = Math.max(0, Math.min(23, Math.floor(startHour)));
        const e = Math.max(s + 1, Math.min(24, Math.floor(endHour)));
        set({ dayStartHour: s, dayEndHour: e });
      },
      setNavigateToDate: (date) => set({ navigateToDate: date }),
      setCurrentDate: (date) => set({ currentDate: date }),
      setListReturnZoom: (zoom) => set({ listReturnZoom: zoom }),
      setShowListReturn: (show) => set({ showListReturn: show }),
      toggleRoutines: () => set((s) => ({ routinesEnabled: !s.routinesEnabled })),

      addTask: (taskData) => {
        let task: Task = {
          ...taskData,
          id: generateId(),
          originalPriority: taskData.priority,
          completed: false,
          createdAt: new Date().toISOString(),
          moveCount: 0,
        };
        // Resolve overlap if task has a scheduled time
        if (task.time) {
          const slots = getOccupiedSlots(get().tasks, task.date, task.id, get().routinesEnabled);
          const { startMin: resolved } = findValidPosition(timeToMinutes(task.time), task.duration || 30, slots);
          task.time = minutesToTime(resolved);
        }
        task = enforceRecurringLinkInvariant(task);
        set((s) => ({ tasks: [...s.tasks, task] }));
        logAudit({
          action: task.isRoutine ? 'routine.toggled' : 'task.created',
          objectType: task.isRoutine ? 'routine' : 'task',
          objectId: task.id,
          next: { title: task.title, date: task.date, time: task.time, duration: task.duration, priority: task.priority },
        });
        return task.id;
      },


      updateTask: (id, updates) => {
        // Resolve overlap when time, date, or duration changes
        if ('time' in updates || 'date' in updates || 'duration' in updates) {
          const task = get().tasks.find((t) => t.id === id);
          if (task) {
            const nd = (updates as any).date ?? task.date;
            const nt = (updates as any).time ?? task.time;
            const ndur = (updates as any).duration ?? task.duration ?? 30;
            if (nt) {
              const slots = getOccupiedSlots(get().tasks, nd, id, get().routinesEnabled);
              const { startMin: resolved } = findValidPosition(timeToMinutes(nt), ndur, slots);
              (updates as any).time = minutesToTime(resolved);
            }
          }
        }
        if ('time' in updates || 'date' in updates || 'completed' in updates) {
          void cancelNotificationsForTask(id);
        cancelWebNotificationsForTask(id);
        }
        const targetTask = get().tasks.find((t) => t.id === id);
        set((s) => {
          const sourceTask = s.tasks.find((t) => t.id === id);
          // Determine linked-group propagation fields
          const linkedFields: Partial<Task> = {};
          if (sourceTask?.linked && sourceTask.linkedGroupId) {
            if ('description' in updates) linkedFields.description = updates.description;
            if ('subtasks' in updates && updates.subtasks) {
              // Sync subtask titles/order but preserve each task's own completion state
              linkedFields.subtasks = updates.subtasks;
            }
          }
          const hasLinkedUpdates = Object.keys(linkedFields).length > 0;

          return {
            tasks: s.tasks.map((t) => {
              // Propagate description/subtasks to linked group members
              if (hasLinkedUpdates && t.id !== id && t.linked && t.linkedGroupId === sourceTask!.linkedGroupId && !t.completed) {
                const merged: Partial<Task> = { ...linkedFields };
                // Preserve the target task's own subtask completion states
                if (merged.subtasks) {
                  merged.subtasks = copyOccurrenceSubtasks(merged.subtasks, t.subtasks);
                }
                return { ...t, ...merged };
              }
              if (t.id !== id) return t;
              const { mobilityMode, checkInsRollout } = useTimezoneStore.getState();
              let merged = { ...t, ...updates };
              if (t.groupId && 'duration' in updates && updates.duration !== undefined) {
                const nextDur = Math.max(MIN_CHILD_DURATION, updates.duration);
                merged.duration = nextDur;
                merged.preferredDuration = nextDur;
              }
              if ('date' in updates && updates.date !== t.date &&
                  (t.recurrence || t.isRecurrenceInstance) && !t.detachedFromSeries) {
                merged.originalDate = t.originalDate || t.date;
              }
              if ('recurrence' in updates) {
                merged.type = t.type === 'group' ? 'group' : deriveType(merged.recurrence);
              }
              if (!checkInsRollout && mobilityMode === 'elite' && 'priority' in updates && updates.priority !== undefined) {
                const today = todayInApp();
                const effectiveMin = computeEffectivePriority(t, today);
                if ((updates.priority as number) < effectiveMin) {
                  merged.priority = effectiveMin;
                }
              }
              // Only rescheduling/completing removes a task from Limbo. Editing
              // its title, notes or priority must preserve its existing status.
              const rescheduling = 'date' in updates || 'time' in updates;
              if (merged.time && merged.date && merged.inWaitingRoom && (rescheduling || merged.completed)
                && updates.inWaitingRoom !== true) {
                merged.inWaitingRoom = false;
              }
              return enforceRecurringLinkInvariant(merged);
            }),
          };
        });
        if (targetTask?.groupId && 'duration' in updates && updates.duration !== undefined) {
          const parentGroup = get().tasks.find((t) => t.id === targetTask.groupId && t.type === 'group');
          if (parentGroup) {
            const groupChildren = get().tasks.filter((c) => c.groupId === parentGroup.id && !c.archivedAt);
            const needed = groupChildren.reduce((sum, c) => sum + Math.max(MIN_CHILD_DURATION, c.preferredDuration ?? c.duration ?? 15), 0);
            if (needed > (parentGroup.duration ?? 30) && parentGroup.time) {
              const nonMembers = get().tasks.filter((t) => t.id !== parentGroup.id && t.groupId !== parentGroup.id);
              const slots = getOccupiedSlots(nonMembers, parentGroup.date, undefined, get().routinesEnabled);
              if (!wouldOverlap(timeToMinutes(parentGroup.time), needed, slots)) {
                set((s) => ({
                  tasks: s.tasks.map((t) => (t.id === parentGroup.id ? { ...t, duration: needed } : t)),
                }));
              }
            }
            get().rebalanceGroupChildren(parentGroup.id);
          }
        } else if (targetTask?.type === 'group' && ('duration' in updates || 'time' in updates || 'date' in updates)) {
          get().rebalanceGroupChildren(targetTask.id);
        }
      },

      updateFutureInstances: (taskId, fromDate, updates) => {
        const sourceTask = get().tasks.find((t) => t.id === taskId);
        if (!sourceTask) return;
        const seriesId = getTaskSeriesId(sourceTask);
        const resolvedUpdates = { ...updates };
        if ('recurrence' in updates) {
          resolvedUpdates.type = sourceTask.type === 'group' ? 'group' : deriveType(updates.recurrence);
        }

        set((s) => ({
          tasks: s.tasks.map((t) => {
            if (!isTaskInSameSeries(t, seriesId)) return t;
            if (t.date < fromDate && t.id !== taskId) return t;

            if (t.id === taskId || t.date >= fromDate) {
              const instanceUpdates = t.id !== taskId && resolvedUpdates.subtasks
                ? { ...resolvedUpdates, subtasks: copyOccurrenceSubtasks(resolvedUpdates.subtasks, t.subtasks) }
                : resolvedUpdates;
              return enforceRecurringLinkInvariant({ ...t, ...instanceUpdates });
            }

            return t;
          }),
        }));
      },

      // Apply a partial update to EVERY task in the same linked series
      // (past, present, and future). Used for changes like reminders that
      // should propagate across the entire recurring chain when linked.
      updateLinkedSeries: (taskId, updates) => {
        const sourceTask = get().tasks.find((t) => t.id === taskId);
        if (!sourceTask) return;
        const seriesId = getTaskSeriesId(sourceTask);
        set((s) => ({
          tasks: s.tasks.map((t) => {
            if (!isTaskInSameSeries(t, seriesId)) return t;
            // Respect detached/unlinked instances — never overwrite their fields.
            if (t.id !== taskId && t.detachedFromSeries) return t;
            const instanceUpdates = t.id !== taskId && updates.subtasks
              ? { ...updates, subtasks: copyOccurrenceSubtasks(updates.subtasks, t.subtasks) }
              : updates;
            return enforceRecurringLinkInvariant({ ...t, ...instanceUpdates });
          }),
        }));
      },

      completeTask: (id, elapsedMinutes) => {
        // If this task is a child of a Group, route through completeChild so the
        // parent Group cascades to "complete" once every child is done.
        const target = get().tasks.find((t) => t.id === id);
        if (target?.groupId) {
          get().completeChild(id);
          return;
        }
        const now = new Date().toISOString();
        playUISound('tapeClick');
        set((s) => ({
          tasks: s.tasks.map((t) =>
            t.id === id ? {
              ...t,
              ...(elapsedMinutes !== undefined && elapsedMinutes >= 0 && Number.isFinite(elapsedMinutes)
                ? {
                    preferredDuration: t.preferredDuration ?? t.duration ?? 30,
                    duration: elapsedMinutes,
                  }
                : {}),
              completed: true, inWaitingRoom: false, archivedAt: now, archiveReason: 'completed' as const,
            } : t
          ),
          editingTaskId: s.editingTaskId === id ? null : s.editingTaskId,
        }));
        void cancelNotificationsForTask(id);
        cancelWebNotificationsForTask(id);
        logAudit({ action: 'task.completed', objectType: 'task', objectId: id });
        if (target?.linkedParentLibraryId && target.linkedSubtaskId) {
          const libStore = useLibraryStore.getState();
          const parent = libStore.items.find((i) => i.id === target.linkedParentLibraryId);
          if (parent) {
            libStore.updateItem(parent.id, {
              subtasks: (parent.subtasks || []).map((st) =>
                st.id === target.linkedSubtaskId
                  ? { ...st, completed: true, scheduledTaskId: undefined }
                  : st,
              ),
            });
            useCheckInsStore.getState().recordMeaningfulProgress(parent.logicalTaskId || parent.id);
          }
          useCheckInsStore.getState().unregisterLinkedStep(id);
        } else if (target && (elapsedMinutes === undefined || elapsedMinutes > 0)) {
          useCheckInsStore.getState().recordMeaningfulProgress(target.logicalTaskId || target.id);
        }
        const state = get();
        const today = todayInApp();
        const todayTasks = state.tasks.filter((t) => t.date === today && !t.archivedAt);
        const allDone = todayTasks.length > 0 && todayTasks.every((t) => t.completed);
        if (allDone) {
          playUISound('swell');
          set({ showCompletionStats: true, dailyStats: get().getDailyStats() });
        }
      },
      uncompleteTask: (id) => {
        const target = get().tasks.find((t) => t.id === id);
        set((s) => ({
          tasks: s.tasks.map((t) =>
            t.id === id
              ? {
                  ...t,
                  completed: false,
                  archivedAt: null,
                  archiveReason: null,
                  ...(!t.groupId && t.preferredDuration !== undefined
                    ? { duration: t.preferredDuration, preferredDuration: undefined }
                    : {}),
                }
              : t
          ),
        }));
        if (target?.linkedParentLibraryId && target.linkedSubtaskId) {
          const libStore = useLibraryStore.getState();
          const parent = libStore.items.find((i) => i.id === target.linkedParentLibraryId);
          if (parent) {
            libStore.updateItem(parent.id, {
              subtasks: (parent.subtasks || []).map((st) =>
                st.id === target.linkedSubtaskId ? { ...st, completed: false } : st,
              ),
            });
          }
        }
        logAudit({ action: 'task.uncompleted', objectType: 'task', objectId: id });
      },

      deleteTask: (id) => {
        const now = new Date().toISOString();
        const prev = get().tasks.find((t) => t.id === id);
        set((s) => ({
          tasks: s.tasks.map((t) =>
            t.id === id ? { ...t, archivedAt: now, archiveReason: 'deleted' as const } : t
          ),
          editingTaskId: s.editingTaskId === id ? null : s.editingTaskId,
        }));
        void cancelNotificationsForTask(id);
        cancelWebNotificationsForTask(id);
        logAudit({
          action: 'task.deleted',
          objectType: 'task',
          objectId: id,
          prev: prev ? { title: prev.title, date: prev.date, time: prev.time, priority: prev.priority } : undefined,
        });
      },

      archiveTask: (id, reason) => {
        const now = new Date().toISOString();
        set((s) => ({
          tasks: s.tasks.map((t) =>
            t.id === id
              ? {
                  ...t,
                  archivedAt: now,
                  archiveReason: reason,
                  completed: reason === 'completed' ? true : reason === 'archived' ? false : t.completed,
                }
              : t
          ),
          editingTaskId: s.editingTaskId === id ? null : s.editingTaskId,
        }));
        void cancelNotificationsForTask(id);
        cancelWebNotificationsForTask(id);
      },

      restoreTask: (id) =>
      {
        const target = get().tasks.find((t) => t.id === id);
        if (target?.archiveReason === 'archived') {
          const today = todayInApp();
          const inPast = !target.date || target.date < today;
          const occupied = Boolean(
            target.time &&
            wouldOverlap(
              timeToMinutes(target.time),
              target.duration ?? 30,
              getOccupiedSlots(get().tasks, target.date, target.id, get().routinesEnabled),
            ),
          );
          if (inPast || occupied) {
            useLibraryStore.getState().addFromSchedule(
              libraryFieldsFromTask(target),
              target.duration ?? 30,
            );
            set((s) => ({
              tasks: s.tasks.map((t) => (t.id === id ? { ...t, archiveReason: 'deleted' as const } : t)),
            }));
            logAudit({ action: 'task.restored', objectType: 'task', objectId: id });
            return;
          }
        }
        set((s) => ({
          tasks: s.tasks.map((t) =>
            t.id === id ? { ...t, archivedAt: undefined, archiveReason: undefined, completed: false, inWaitingRoom: false } : t
          ),
        }));
        logAudit({ action: 'task.restored', objectType: 'task', objectId: id });
      },

      getArchivedTasks: () => get().tasks.filter((t) => !!t.archivedAt),

      // SAFETY: these previously hard-removed tasks from the local store,
      // which then triggered server DELETEs via the sync diff. The app no
      // longer hard-deletes user data — recurrence removal now archives
      // the matching tasks (archivedAt + archiveReason='deleted'). All
      // schedule views already filter out archived tasks. The DB also
      // enforces this via a trigger that blocks non-service-role deletes.
      deleteFutureInstances: (parentId, fromDate) => {
        const now = new Date().toISOString();
        set((s) => ({
          tasks: s.tasks.map((t) => {
            if (t.id === parentId)
              return { ...t, archivedAt: now, archiveReason: 'deleted' as const };
            if (t.recurrenceParentId === parentId && t.date >= fromDate)
              return { ...t, archivedAt: now, archiveReason: 'deleted' as const };
            return t;
          }),
          editingTaskId: null,
        }));
      },

      removeInstances: (parentId) => {
        const now = new Date().toISOString();
        set((s) => ({
          tasks: s.tasks.map((t) =>
            t.recurrenceParentId === parentId
              ? { ...t, archivedAt: now, archiveReason: 'deleted' as const }
              : t
          ),
        }));
      },

      deleteRecurrenceSeries: (parentId) => {
        const now = new Date().toISOString();
        set((s) => ({
          tasks: s.tasks.map((t) =>
            t.id === parentId || t.recurrenceParentId === parentId
              ? { ...t, archivedAt: now, archiveReason: 'deleted' as const }
              : t
          ),
          editingTaskId: null,
        }));
      },

      canMoveTask: (id, newDate, newTime) => {
        const task = get().tasks.find((t) => t.id === id);
        if (!task) return { allowed: false, reason: 'Task not found' };
        const { mobilityMode, checkInsRollout } = useTimezoneStore.getState();
        // Check-ins mode & disabled mobility mode allow free movement without constraint prompts.
        if (checkInsRollout || mobilityMode === 'disabled') {
          return { allowed: true };
        }
        const today = todayInApp();
        const pri = computeEffectivePriority(task, today);
        // Moving a task EARLIER (closer to now / sooner in the day) is never
        // treated as a delay — locked / fixed / semi prompts only apply when
        // the move pushes the task later in time. Same-day earlier reorders
        // and earlier-day moves skip the constraint prompt entirely.
        const isEarlierMove = (() => {
          if (newDate < task.date) return true;
          if (newDate > task.date) return false;
          // Same day — compare times when both available
          if (!newTime || !task.time) return false;
          return newTime < task.time;
        })();
        if (task.date === newDate) {
          if (pri >= 3) {
            if (isEarlierMove) return { allowed: true };
            return { allowed: false, reason: 'Task is marked as “Locked” — why would you like to move it?' };
          }
          return { allowed: true };
        }

        if (pri >= 3) {
          if (isEarlierMove) return { allowed: true };
          return { allowed: false, reason: 'Task is marked as “Locked” — why would you like to move it?' };
        }
        if (pri >= 2) {
          if (isEarlierMove) return { allowed: true };
          return { allowed: false, reason: 'Task is marked as “Fixed” — why would you like to move it?' };
        }
        if (pri >= 1) {
          const srcWeek = getWeekBounds(task.date);
          if (newDate < srcWeek.start || newDate > srcWeek.end) {
            if (isEarlierMove) return { allowed: true };
            return { allowed: false, reason: 'Task is marked as “Semi-flexible” — why would you like to move it?' };
          }
        }
        return { allowed: true };
      },

      moveTask: (id, newDate, newTime, duration, options) => {
        if (!get().tasks.some(t => t.id === id)) return { blocked: false };
        if (!get().canMoveTask(id, newDate, newTime).allowed) return { blocked: true };
        return get().forceMoveTask(id, newDate, newTime, duration, options);
      },

      forceMoveTask: (id, newDate, newTime, duration, options) => {
        const task = get().tasks.find((t) => t.id === id);
        if (!task) return { blocked: false };
        const prevDate = task.date;
        const prevTime = task.time;
        const wasInWaitingRoom = Boolean(task.inWaitingRoom);

        // Resolve overlap at destination, but don't enforce priority constraints.
        let finalTime = newTime ?? task.time;
        if (finalTime) {
          const slots = getOccupiedSlots(get().tasks, newDate, id, get().routinesEnabled);
          const { startMin: resolved, blocked } = findValidPosition(timeToMinutes(finalTime), duration ?? task.duration ?? 30, slots);
          if (blocked) return { blocked: true };
          finalTime = minutesToTime(resolved);
        }

        const delayed = newDate > task.date;
        const { mobilityMode, checkInsRollout } = useTimezoneStore.getState();
        // Legacy flow escalates priority on later-day push; Check-ins flow never mutates priority.
        const newPriority = (!checkInsRollout && delayed && mobilityMode !== 'disabled')
          ? Math.min(3, task.priority + 1) as Priority
          : task.priority;
        const targetIds = getLinkedScheduleTargetIds(get().tasks, task);

        set((s) => ({
          tasks: s.tasks.map((t) => {
            if (t.id === id) {
              return enforceRecurringLinkInvariant({
                ...t,
                originalDate: (t.recurrence || t.isRecurrenceInstance) && !t.detachedFromSeries
                  ? t.originalDate || t.date : t.originalDate,
                date: newDate,
                time: finalTime ?? t.time,
                ...(duration !== undefined ? { duration } : {}),
                priority: newPriority,
                moveCount: delayed ? t.moveCount + 1 : t.moveCount,
                inWaitingRoom: false,
              });
            }
            if (targetIds.has(t.id)) {
              return enforceRecurringLinkInvariant({
                ...t,
                time: finalTime ?? t.time,
              });
            }
            return t;
          }),
        }));
        Array.from(targetIds).forEach((tid) => {
          void cancelNotificationsForTask(tid);
          cancelWebNotificationsForTask(tid);
        });
        if (task.type === 'group') {
          get().rebalanceGroupChildren(task.id);
        }
        if (checkInsRollout && !options?.skipCheckIn) {
          const committedTask = get().tasks.find((t) => t.id === id);
          const actionId = options?.actionId ?? `move:${id}:${newDate}:${finalTime ?? ''}:${crypto.randomUUID()}`;
          useCheckInsStore.getState().recordCommittedMove(
            {
              actionId,
              ownerId: 'local',
              taskId: id,
              logicalTaskId: committedTask?.logicalTaskId || id,
              fromDate: prevDate,
              fromTime: prevTime,
              toDate: newDate,
              toTime: finalTime,
              duration: committedTask?.duration ?? duration ?? 30,
              source: options?.source ?? 'timeline-drag',
              revision: 0,
              isPlacementFromInventory: Boolean(options?.isPlacementFromInventory || wasInWaitingRoom),
              isDuplicate: false,
              isUndoOrSync: false,
            },
            committedTask,
          );
        }
        return { blocked: false };
      },

      resizeTask: (id, newTime, newDuration) => {
        const task = get().tasks.find((t) => t.id === id);
        if (!task) return;

        if (task.groupId) {
          const parentGroup = get().tasks.find((t) => t.id === task.groupId && t.type === 'group');
          if (parentGroup) {
            const clampedDur = Math.max(MIN_CHILD_DURATION, newDuration);
            const groupChildren = get().getGroupChildren(parentGroup.id);
            const nextPreferredById = new Map<string, number>();
            for (const c of groupChildren) {
              nextPreferredById.set(c.id, c.id === id ? clampedDur : Math.max(MIN_CHILD_DURATION, c.duration ?? c.preferredDuration ?? 15));
            }
            const needed = Array.from(nextPreferredById.values()).reduce((a, b) => a + b, 0);
            const nonMembers = get().tasks.filter((t) => t.id !== parentGroup.id && t.groupId !== parentGroup.id);
            const slots = getOccupiedSlots(nonMembers, parentGroup.date, undefined, get().routinesEnabled);
            const isFirstChild = groupChildren[0]?.id === id;
            const desiredGroupStart = isFirstChild && task.time && newTime !== task.time
              ? timeToMinutes(newTime)
              : timeToMinutes(parentGroup.time ?? newTime);
            const nextGroupDur = Math.max(parentGroup.duration ?? 30, needed);
            const groupCanGrow = !wouldOverlap(desiredGroupStart, nextGroupDur, slots);

            set((s) => ({
              tasks: s.tasks.map((t) => {
                if (t.id === parentGroup.id && groupCanGrow) {
                  return { ...t, time: minutesToTime(desiredGroupStart), duration: nextGroupDur };
                }
                if (nextPreferredById.has(t.id)) {
                  return { ...t, preferredDuration: nextPreferredById.get(t.id)! };
                }
                return t;
              }),
            }));
            get().rebalanceGroupChildren(parentGroup.id);
            return;
          }
        }

        const targetIds = getLinkedScheduleTargetIds(get().tasks, task);

        set((s) => ({
          tasks: s.tasks.map((t) =>
            targetIds.has(t.id)
              ? enforceRecurringLinkInvariant({ ...t, time: newTime, duration: Math.max(15, newDuration) })
              : t
          ),
        }));

        Array.from(targetIds).forEach((taskId) => {
          void cancelNotificationsForTask(taskId);
        cancelWebNotificationsForTask(taskId);
        });

        // If we resized a Group container, re-flow its children to fit the new span.
        if (task.type === 'group') {
          get().rebalanceGroupChildren(task.id);
        }
      },

      reorderTask: (id, newTime, duration) => {
        const task = get().tasks.find((t) => t.id === id);
        if (!task) return;
        const { mobilityMode, checkInsRollout } = useTimezoneStore.getState();
        // LOCK same-day reorder → route through Reflection prompt in legacy mobility mode only.
        const isEarlierSameDay = !!task.time && newTime < task.time;
        if (!checkInsRollout && task.priority >= 3 && mobilityMode !== 'disabled' && !isEarlierSameDay) {
          import('@/store/reflectionStore').then(({ requestPendingMove }) => {
            requestPendingMove({
              taskId: id,
              newDate: task.date,
              newTime,
              newDuration: duration,
              violation: 'Task is marked as “Locked” — why would you like to move it?',
            });
          });
          return;
        }
        // Resolve overlap
        const slots = getOccupiedSlots(get().tasks, task.date, id, get().routinesEnabled);
        const resolvedMin = findValidPosition(timeToMinutes(newTime), duration ?? task.duration ?? 30, slots).startMin;
        newTime = minutesToTime(resolvedMin);
        const targetIds = getLinkedScheduleTargetIds(get().tasks, task);

        set((s) => ({
          tasks: s.tasks.map((t) =>
            targetIds.has(t.id) ? enforceRecurringLinkInvariant({ ...t, time: newTime, ...(t.id === id && duration !== undefined ? { duration } : {}) }) : t
          ),
        }));

        Array.from(targetIds).forEach((taskId) => {
          void cancelNotificationsForTask(taskId);
        cancelWebNotificationsForTask(taskId);
        });
        if (task.type === 'group') {
          get().rebalanceGroupChildren(task.id);
        }
        if (checkInsRollout) {
          // Close any open prompt for this task if user moved/reordered it again cleanly.
          const active = useCheckInsStore.getState().activePrompt;
          if (active?.taskId === id) {
            useCheckInsStore.getState().closeActivePrompt('drag-replaced');
          }
        }
      },

      skipFocusTask: () => {
        const state = get();
        const todayTasks = focusQueue(state);
        const currentIdx = todayTasks.findIndex((t) => t.id === state.focusTaskId);
        const nextTask = todayTasks[currentIdx + 1] || todayTasks[0];
        set({ focusTaskId: nextTask?.id || null });
      },

      setFocusTask: (id) => set({ focusTaskId: id }),
      setEditingTask: (id) => set({ editingTaskId: id }),

      getTasksForDate: (date) => {
        const state = get();
        const today = todayInApp();
        return state.tasks
          .filter((t) => t.date === date && !t.completed && !t.inWaitingRoom && !t.archivedAt &&
            !t.groupId && // hide Group children from main timeline — they live inside the Group block
            !(!state.routinesEnabled && t.isRoutine !== false && t.type === 'recurring'))
          .map((t) => {
            const ePri = computeEffectivePriority(t, today);
            return ePri !== t.priority ? { ...t, priority: ePri } : t;
          });
      },

      getCurrentFocusTask: () => {
        const state = get();
        const todayTasks = focusQueue(state);
        return todayTasks.find(t => t.id === state.focusTaskId) ?? todayTasks[0];
      },

      getNextTask: (currentId) => {
        const todayTasks = focusQueue(get());
        const idx = todayTasks.findIndex((t) => t.id === currentId);
        return todayTasks[idx + 1];
      },

      getDailyStats: () => {
        const today = todayInApp();
        const todayTasks = get().tasks.filter((t) => t.date === today && t.archiveReason !== 'deleted' && t.archiveReason !== 'archived');
        return {
          completed: todayTasks.filter((t) => t.completed).length,
          total: todayTasks.length,
          pushed: todayTasks.filter((t) => t.moveCount > 0).length,
        };
      },

      dismissCompletionStats: () => set({ showCompletionStats: false }),

      moveOverdueToWaitingRoom: () => {
        const now = new Date();
        const nowMs = now.getTime();
        const timezone = useTimezoneStore.getState().timezone;
        const todayStr = getAppClock(now, timezone).date;

        set((s) => {
          const tasksById = new Map(s.tasks.map((task) => [task.id, task]));

          return {
            tasks: s.tasks.map((t) => {
            if (t.completed || t.inWaitingRoom || t.archivedAt) return t;

            // Routine tasks — including recurring groups and their child tasks —
            // never go to limbo. They auto-archive as deleted after 24h.
            const isRoutineTask = isRoutineArchiveCandidate(t, tasksById);

            // Past-day tasks without a time — sweep immediately
            if (!t.time) {
              if (t.date < todayStr) {
                if (isRoutineTask) {
                  return {
                    ...t,
                    archivedAt: new Date().toISOString(),
                    archiveReason: 'deleted' as const,
                  };
                }
                return {
                  ...t,
                  inWaitingRoom: true,
                  waitingRoomCount: (t.waitingRoomCount || 0) + 1,
                };
              }
              return t;
            }

            // Don't sweep future tasks
            if (t.date > todayStr) return t;

            const end = scheduledStartMs(t.date, t.time, timezone) + (t.duration || 30) * 60_000;
            const gracePeriodMs = isRoutineTask
              ? 24 * 60 * 60 * 1000 // routines: 24h then auto-delete
              : 12 * 60 * 60 * 1000; // others: 12h then limbo

            if (nowMs > end + gracePeriodMs) {
              if (isRoutineTask) {
                return {
                  ...t,
                  archivedAt: new Date().toISOString(),
                  archiveReason: 'deleted' as const,
                };
              }
              return {
                ...t,
                inWaitingRoom: true,
                waitingRoomCount: (t.waitingRoomCount || 0) + 1,
              };
            }

            return t;
            }),
          };
        });
      },

      generateRecurringInstances: (startDate, endDate) => {
          const s = get();
          const nextTasks = [...s.tasks];
          const recurringParents = nextTasks.filter((task) => !!task.recurrence && !task.isRecurrenceInstance);

          for (const parent of recurringParents) {
            const seriesId = getTaskSeriesId(parent);
            const existingSeriesTasks = nextTasks.filter((task) => isTaskInSameSeries(task, seriesId));
            // An occurrence consumes its original slot even after it is moved.
            // Destination dates do not consume a different day's occurrence.
            const existingDates = new Set(existingSeriesTasks.map((task) => task.originalDate || task.date));
            const occurrences = getAllOccurrences(parent.recurrence!, parent.originalDate || parent.date, startDate, endDate);

            // For Group parents, snapshot the current child template once.
            const isGroupParent = parent.type === 'group';
            const childTemplate = isGroupParent
              ? nextTasks.filter((t) => t.groupId === parent.id && !t.archivedAt)
              : [];

            for (const occurrenceDate of occurrences) {
              if (existingDates.has(occurrenceDate)) continue;
              if (parent.recurrenceExceptions?.includes(occurrenceDate)) continue;

              const linkState = resolveGeneratedLinkState(
                nextTasks.filter((task) => isTaskInSameSeries(task, seriesId)),
                occurrenceDate,
              );

              const newGroupOrTaskId = generateId();

              nextTasks.push(enforceRecurringLinkInvariant({
                ...parent,
                sourceCalendarId: undefined,
                sourceCalendarEventId: undefined,
                id: newGroupOrTaskId,
                date: occurrenceDate,
                originalDate: occurrenceDate,
                completed: false,
                subtasks: parent.subtasks && copyOccurrenceSubtasks(parent.subtasks),
                createdAt: new Date().toISOString(),
                archivedAt: undefined,
                archiveReason: undefined,
                inWaitingRoom: false,
                waitingRoomCount: 0,
                isRecurrenceInstance: true,
                recurrenceParentId: parent.id,
                detachedFromSeries: false,
                type: isGroupParent ? 'group' : deriveType(parent.recurrence),
                linked: linkState.linked,
                linkedGroupId: linkState.linkedGroupId,
              }));

              // Clone children for the new Group occurrence (live template).
              if (isGroupParent && childTemplate.length > 0) {
                for (const child of childTemplate) {
                  // Idempotency: if this child template already materialized an
                  // instance on this date (e.g. the parent occurrence row was
                  // removed but its children survived), adopt the orphan instead
                  // of cloning a duplicate.
                  const existingChildIndex = nextTasks.findIndex((t) =>
                    t.recurrenceParentId === child.id &&
                    t.isRecurrenceInstance === true &&
                    (t.originalDate || t.date) === occurrenceDate &&
                    t.archiveReason !== 'deleted',
                  );
                  if (existingChildIndex !== -1) {
                    nextTasks[existingChildIndex] = {
                      ...nextTasks[existingChildIndex],
                      groupId: newGroupOrTaskId,
                    };
                    continue;
                  }

                  nextTasks.push({
                    ...child,
                    sourceCalendarId: undefined,
                    sourceCalendarEventId: undefined,
                    id: generateId(),
                    date: occurrenceDate,
                    originalDate: occurrenceDate,
                    completed: false,
                    subtasks: child.subtasks && copyOccurrenceSubtasks(child.subtasks),
                    createdAt: new Date().toISOString(),
                    archivedAt: undefined,
                    archiveReason: undefined,
                    inWaitingRoom: false,
                    waitingRoomCount: 0,
                    isRecurrenceInstance: true,
                    recurrenceParentId: child.id,
                    groupId: newGroupOrTaskId,
                    detachedFromSeries: false,
                  });
                }
              }

              existingDates.add(occurrenceDate);
            }
          }

          if (nextTasks.length !== s.tasks.length || nextTasks.some((task, i) => task !== s.tasks[i])) {
            set({ tasks: nextTasks });
          }
        },

      linkSeriesFromDate: (taskId, fromDate, linked) =>
        set((s) => {
          const sourceTask = s.tasks.find((task) => task.id === taskId);
          if (!sourceTask) return s;

          const seriesId = getTaskSeriesId(sourceTask);

          // Unlinking a recurring task is no longer "leave it as a zombie series".
          // It means: stop repeating from this occurrence forward. The selected
          // task becomes a one-time event; future generated instances are removed.
          if (!linked) {
            // Collect the dates that must never be regenerated by the parent's
            // recurrence pattern (the source occurrence + any future instances
            // we're about to drop). Prefer originalDate (the slot the pattern
            // scheduled) over task.date (which may have been user-moved).
            const exceptionDates = new Set<string>();
            for (const task of s.tasks) {
              if (!isTaskInSameSeries(task, seriesId)) continue;
              if (task.id === taskId) {
                exceptionDates.add(task.originalDate || task.date);
              } else if (task.date >= fromDate) {
                exceptionDates.add(task.originalDate || task.date);
              }
            }

            const remaining: Task[] = [];
            for (const task of s.tasks) {
              if (!isTaskInSameSeries(task, seriesId)) { remaining.push(task); continue; }
              // Drop future occurrences of this series (other than the selected task)
              if (task.id !== taskId && task.date >= fromDate) continue;
              if (task.id === taskId) {
                remaining.push({
                  ...task,
                  recurrence: undefined,
                  type: task.type === 'group' ? 'group' : 'one-time',
                  isRecurrenceInstance: false,
                  recurrenceParentId: undefined,
                  seriesId: undefined,
                  linked: false,
                  linkedGroupId: undefined,
                  detachedFromSeries: true,
                  isRoutine: false,
                  originalDate: undefined,
                });
              } else {
                // Parent (or past instance) — record exceptions on the parent
                // so future regeneration doesn't recreate the dropped slots.
                const isParent = !task.isRecurrenceInstance && !!task.recurrence;
                if (isParent && exceptionDates.size > 0) {
                  const prev = new Set(task.recurrenceExceptions || []);
                  for (const d of exceptionDates) prev.add(d);
                  remaining.push({ ...task, recurrenceExceptions: Array.from(prev).sort() });
                } else {
                  remaining.push(task);
                }
              }
            }
            return { tasks: remaining };
          }

          const nextGroupId = sourceTask.linkedGroupId || sourceTask.id;
          return {
            tasks: s.tasks.map((task) => {
              if (!isTaskInSameSeries(task, seriesId)) return task;
              if (task.date < fromDate && task.id !== taskId) return task;
              return enforceRecurringLinkInvariant({
                ...task,
                linked: true,
                linkedGroupId: nextGroupId,
              });
            }),
          };
        }),

      // ─── Groups (compound tasks) ────────────────────────────
      convertTaskToGroup: (taskId, groupName) => {
        const original = get().tasks.find((t) => t.id === taskId);
        if (!original) return null;
        if (original.type === 'group') {
          toast.error('This task is already a Group');
          return null;
        }
        if (original.groupId) {
          toast.error('This task is already inside a Group');
          return null;
        }
        if (!original.time || !original.duration) {
          toast.error('Only scheduled tasks can be converted to a Group');
          return null;
        }
        if (isTaskStillRecurring(original)) {
          toast.error('Repeating tasks can\u2019t be turned into a Group. Convert it to a one-time task first.');
          return null;
        }

        const groupId = generateId();
        const now = new Date().toISOString();
        const groupTask: Task = {
          id: groupId,
          title: groupName.trim() || 'Group',
          type: 'group',
          priority: original.priority,
          originalPriority: original.originalPriority,
          date: original.date,
          time: original.time,
          duration: original.duration,
          completed: false,
          createdAt: now,
          moveCount: 0,
        };

        // Original task becomes the first child of the new Group, filling its full span.
        set((s) => ({
          tasks: [
            ...s.tasks.map((t) =>
              t.id === taskId
                ? {
                    ...t,
                    groupId,
                    groupOrder: 0,
                    preferredDuration: t.duration ?? 30,
                    time: groupTask.time,
                    duration: groupTask.duration,
                  }
                : t,
            ),
            groupTask,
          ],
        }));

        return groupId;
      },

      createGroupFromTasks: (taskIds, name) => {
        const wanted = new Set(taskIds);
        const state = get();
        const eligible = state.tasks
          .filter(
            (t) =>
              wanted.has(t.id) &&
              !t.archivedAt &&
              t.type !== 'group' &&
              !t.groupId &&
              !!t.time &&
              !isTaskStillRecurring(t),
          )
          .sort((a, b) => timeToMinutes(a.time!) - timeToMinutes(b.time!));
        if (eligible.length < 2) return null;

        const targetDate = eligible[0].date;
        const targets = eligible.filter((t) => t.date === targetDate);
        if (targets.length < 2) return null;

        const memberIds = new Set(targets.map((t) => t.id));
        const desiredStart = timeToMinutes(targets[0].time!);
        const childDurations = targets.map((t) => Math.max(MIN_CHILD_DURATION, t.duration || 15));
        const totalDuration = childDurations.reduce((sum, d) => sum + d, 0);
        const nonMemberTasks = state.tasks.filter((t) => !memberIds.has(t.id));
        const slots = getOccupiedSlots(nonMemberTasks, targetDate, undefined, state.routinesEnabled);
        const { startMin: resolvedStart, blocked } = findValidPosition(desiredStart, totalDuration, slots);
        if (blocked) {
          toast.error('Not enough contiguous space to group those tasks');
          return null;
        }

        const groupId = generateId();
        const now = new Date().toISOString();
        const groupTask: Task = {
          id: groupId,
          title: name.trim() || 'Group',
          type: 'group',
          priority: Math.max(...targets.map((t) => t.priority ?? 0)) as Task['priority'],
          originalPriority: Math.max(...targets.map((t) => t.originalPriority ?? t.priority ?? 0)) as Task['priority'],
          date: targetDate,
          time: minutesToTime(resolvedStart),
          duration: totalDuration,
          completed: targets.every((t) => t.completed),
          createdAt: now,
          moveCount: 0,
        };

        const patchById = new Map<string, Partial<Task>>();
        let cursor = resolvedStart;
        targets.forEach((t, idx) => {
          const childDur = childDurations[idx];
          patchById.set(t.id, {
            groupId,
            groupOrder: idx,
            preferredDuration: childDur,
            date: targetDate,
            time: minutesToTime(cursor),
            duration: childDur,
          });
          cursor += childDur;
        });

        set((s) => ({
          tasks: [
            ...s.tasks.map((t) => (patchById.has(t.id) ? { ...t, ...patchById.get(t.id)! } : t)),
            groupTask,
          ],
        }));

        return groupId;
      },

      createEmptyGroup: ({ name, date, time, duration }) => {
        const groupId = generateId();
        const groupTask: Task = {
          id: groupId,
          title: name.trim() || 'Group',
          type: 'group',
          priority: 0,
          originalPriority: 0,
          date,
          time,
          duration,
          completed: false,
          createdAt: new Date().toISOString(),
          moveCount: 0,
        };

        const slots = getOccupiedSlots(get().tasks, date, groupId, get().routinesEnabled);
        const { startMin: resolved } = findValidPosition(timeToMinutes(time), duration, slots);
        groupTask.time = minutesToTime(resolved);

        set((s) => ({ tasks: [...s.tasks, groupTask] }));
        return groupId;
      },

      addTaskToGroup: (taskId, groupId) => {
        const state = get();
        const task = state.tasks.find((t) => t.id === taskId);
        const group = state.tasks.find((t) => t.id === groupId);
        if (!task || !group) return false;
        if (group.type !== 'group') {
          toast.error('Target is not a Group');
          return false;
        }
        if (task.type === 'group') {
          toast.error('Groups cannot be nested');
          return false;
        }
        if (isTaskStillRecurring(task)) {
          toast.error('Repeating tasks can\u2019t be added to a Group.');
          return false;
        }
        if (task.groupId === groupId) return true;

        const existingChildren = state.tasks.filter(
          (t) => t.groupId === groupId && !t.archivedAt && t.id !== taskId,
        );
        const groupDuration = group.duration ?? 30;

        if (groupDuration < MIN_CHILD_DURATION * (existingChildren.length + 1)) {
          toast.error(`Group is too short to fit ${existingChildren.length + 1} tasks`);
          return false;
        }

        const nextOrder = existingChildren.reduce((max, c) => Math.max(max, c.groupOrder ?? 0), -1) + 1;
        const preferred = task.preferredDuration ?? task.duration ?? 30;

        set((s) => ({
          tasks: s.tasks.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  groupId,
                  groupOrder: nextOrder,
                  preferredDuration: preferred,
                  date: group.date,
                }
              : t,
          ),
        }));
        get().rebalanceGroupChildren(groupId);
        return true;
      },

      bundleTaskIntoGroup: (taskId, groupId) => {
        const state = get();
        const task = state.tasks.find((t) => t.id === taskId);
        const group = state.tasks.find((t) => t.id === groupId);
        if (!task || !group || group.type !== 'group' || task.type === 'group') return false;
        if (isTaskStillRecurring(task)) {
          toast.error('Repeating tasks can\u2019t be added to a Group.');
          return false;
        }
        if (task.groupId === groupId) return true;

        const existingChildren = state.tasks.filter(
          (t) => t.groupId === groupId && !t.archivedAt && t.id !== taskId,
        );
        const childDur = Math.max(MIN_CHILD_DURATION, task.preferredDuration ?? task.duration ?? 15);
        const existingSum = existingChildren.reduce(
          (sum, c) => sum + Math.max(MIN_CHILD_DURATION, c.duration || 15),
          0,
        );
        const neededDuration = Math.max(group.duration ?? 30, existingSum + childDur);
        const groupStartMin = timeToMinutes(group.time ?? '09:00');
        const otherTasks = state.tasks.filter((t) => t.id !== taskId && t.id !== groupId && t.groupId !== groupId);
        const slots = getOccupiedSlots(otherTasks, group.date, undefined, state.routinesEnabled);

        if (!wouldOverlap(groupStartMin, neededDuration, slots)) {
          set((s) => ({
            tasks: s.tasks.map((t) =>
              t.id === groupId
                ? { ...t, duration: neededDuration, completed: false }
                : t,
            ),
          }));
          return get().addTaskToGroup(taskId, groupId);
        }

        const { startMin: shiftedStart, blocked } = findValidPosition(groupStartMin, neededDuration, slots);
        if (!blocked) {
          set((s) => ({
            tasks: s.tasks.map((t) =>
              t.id === groupId
                ? { ...t, time: minutesToTime(shiftedStart), duration: neededDuration, completed: false }
                : t,
            ),
          }));
          return get().addTaskToGroup(taskId, groupId);
        }

        return get().addTaskToGroup(taskId, groupId);
      },

      removeTaskFromGroup: (taskId, dropDate, dropTime) => {
        const state = get();
        const task = state.tasks.find((t) => t.id === taskId);
        if (!task || !task.groupId) return;
        const sourceGroupId = task.groupId;

        const restoredDuration = task.preferredDuration ?? task.duration ?? 30;
        const slots = getOccupiedSlots(state.tasks, dropDate, taskId, state.routinesEnabled);
        const { startMin: resolved } = findValidPosition(timeToMinutes(dropTime), restoredDuration, slots);
        const finalTime = minutesToTime(resolved);

        set((s) => ({
          tasks: s.tasks.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  groupId: undefined,
                  groupOrder: undefined,
                  preferredDuration: undefined,
                  date: dropDate,
                  time: finalTime,
                  duration: restoredDuration,
                }
              : t,
          ),
        }));
        get().rebalanceGroupChildren(sourceGroupId);
      },

      pickupFromGroup: (taskId) => {
        const state = get();
        const task = state.tasks.find((t) => t.id === taskId);
        if (!task || !task.groupId) return;
        const sourceGroupId = task.groupId;

        // Restore the child's preferred duration before sending it to inventory
        // so it lands at its "true" size (rounded to 15-min on drop).
        const restoredDuration = task.preferredDuration ?? task.duration ?? 30;
        const fromDate = task.date;
        const fromTime = task.time;

        // Detach the task from the group AND remove it from the timeline —
        // it now lives only in the carry/inventory layer until the user drops it.
        set((s) => ({
          tasks: s.tasks.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  groupId: undefined,
                  groupOrder: undefined,
                  preferredDuration: undefined,
                  duration: restoredDuration,
                  time: undefined,
                }
              : t,
          ),
          editingTaskId: s.editingTaskId === taskId ? null : s.editingTaskId,
        }));

        get().rebalanceGroupChildren(sourceGroupId);

        // Lazy-import to avoid circular dep with carryStore.
        import('@/store/carryStore').then(({ useCarryStore }) => {
          useCarryStore.getState().pickup({
            taskId,
            title: task.title,
            duration: restoredDuration,
            fromDate,
            fromTime,
            pickedUpAt: Date.now(),
          });
        });
      },

      rebalanceGroupChildren: (groupId) => {
        const state = get();
        const group = state.tasks.find((t) => t.id === groupId);
        if (!group || group.type !== 'group') return;
        const children = state.tasks.filter((t) => t.groupId === groupId && !t.archivedAt);
        if (children.length === 0) return;

        const layout = computeRebalance(
          children.map((c, i) => ({
            id: c.id,
            preferredDuration: c.preferredDuration ?? c.duration ?? 30,
            groupOrder: c.groupOrder ?? i,
          })),
          group.duration ?? 30,
        );
        if (!layout) return;

        const groupStartMin = timeToMinutes(group.time ?? '09:00');
        const layoutById = new Map(layout.map((l) => [l.id, l]));

        set((s) => ({
          tasks: s.tasks.map((t) => {
            const lay = layoutById.get(t.id);
            if (!lay) return t;
            return {
              ...t,
              date: group.date,
              time: minutesToTime(groupStartMin + lay.offsetMinutes),
              duration: lay.duration,
            };
          }),
        }));
      },

      adjustChildAllocation: (childId, deltaMinutes) => {
        const state = get();
        const child = state.tasks.find((t) => t.id === childId);
        if (!child?.groupId) return;
        const group = state.tasks.find((t) => t.id === child.groupId && t.type === 'group');
        if (!group) return;

        const children = state.getGroupChildren(group.id);
        const idx = children.findIndex((c) => c.id === childId);
        if (idx === -1) return;

        const durs = children.map((c) => Math.max(MIN_CHILD_DURATION, c.duration ?? c.preferredDuration ?? 15));
        const nextDurs = [...durs];
        const nextTargetDur = Math.max(MIN_CHILD_DURATION, durs[idx] + deltaMinutes);
        const actualDelta = nextTargetDur - durs[idx];
        if (actualDelta === 0) return;

        nextDurs[idx] = nextTargetDur;
        const groupDuration = group.duration ?? 30;
        const usedSum = durs.reduce((a, b) => a + b, 0);

        if (actualDelta > 0) {
          const slack = Math.max(0, groupDuration - usedSum);
          let needToBorrow = Math.max(0, actualDelta - slack);
          while (needToBorrow >= 5) {
            const donors = children
              .map((_, j) => j)
              .filter((j) => j !== idx && nextDurs[j] - 5 >= MIN_CHILD_DURATION)
              .sort((a, b) => {
                const da = (a - idx + children.length) % children.length;
                const db = (b - idx + children.length) % children.length;
                return nextDurs[b] !== nextDurs[a] ? nextDurs[b] - nextDurs[a] : da - db;
              });
            if (donors.length === 0) break;
            const take = Math.min(5, needToBorrow);
            nextDurs[donors[0]] -= take;
            needToBorrow -= take;
          }
          if (needToBorrow > 0 && group.time) {
            const expandedDur = groupDuration + needToBorrow;
            const nonMembers = state.tasks.filter((t) => t.id !== group.id && t.groupId !== group.id);
            const slots = getOccupiedSlots(nonMembers, group.date, undefined, state.routinesEnabled);
            if (!wouldOverlap(timeToMinutes(group.time), expandedDur, slots)) {
              set((s) => ({
                tasks: s.tasks.map((t) => (t.id === group.id ? { ...t, duration: expandedDur } : t)),
              }));
            }
          }
        }

        const orderAndPref = new Map(children.map((c, i) => [c.id, { groupOrder: i, preferredDuration: nextDurs[i] }]));
        set((s) => ({
          tasks: s.tasks.map((t) => (orderAndPref.has(t.id) ? { ...t, ...orderAndPref.get(t.id)! } : t)),
        }));
        get().rebalanceGroupChildren(group.id);
      },

      reorderGroupChild: (childId, targetIndex) => {
        const state = get();
        const child = state.tasks.find((t) => t.id === childId);
        if (!child?.groupId) return;
        const groupId = child.groupId;
        const children = state.getGroupChildren(groupId);
        const fromIdx = children.findIndex((c) => c.id === childId);
        if (fromIdx === -1) return;

        const clampedIdx = Math.max(0, Math.min(children.length - 1, targetIndex));
        if (fromIdx === clampedIdx) return;

        const reordered = [...children];
        const [moved] = reordered.splice(fromIdx, 1);
        reordered.splice(clampedIdx, 0, moved);
        const orderById = new Map(reordered.map((c, i) => [c.id, i]));

        set((s) => ({
          tasks: s.tasks.map((t) => (orderById.has(t.id) ? { ...t, groupOrder: orderById.get(t.id)! } : t)),
        }));
        get().rebalanceGroupChildren(groupId);
      },

      completeGroup: (groupId) => {
        const now = new Date().toISOString();
        playUISound('tapeClick');
        set((s) => ({
          tasks: s.tasks.map((t) => {
            if (t.id === groupId || t.groupId === groupId) {
              return { ...t, completed: true, archivedAt: now, archiveReason: 'completed' as const };
            }
            return t;
          }),
          editingTaskId: s.editingTaskId === groupId ? null : s.editingTaskId,
        }));
        const affected = get().tasks.filter((t) => t.id === groupId || t.groupId === groupId);
        affected.forEach((t) => {
          void cancelNotificationsForTask(t.id);
          cancelWebNotificationsForTask(t.id);
        });
      },

      completeChild: (taskId) => {
        const task = get().tasks.find((t) => t.id === taskId);
        if (!task || !task.groupId) {
          get().completeTask(taskId);
          return;
        }
        const groupId = task.groupId;
        const now = new Date().toISOString();
        playUISound('tapeClick');

        set((s) => ({
          tasks: s.tasks.map((t) =>
            t.id === taskId
              ? { ...t, completed: true }
              : t,
          ),
        }));
        void cancelNotificationsForTask(taskId);
        cancelWebNotificationsForTask(taskId);

        const after = get().tasks;
        const siblings = after.filter((t) => t.groupId === groupId);
        if (siblings.length > 0 && siblings.every((t) => t.completed)) {
          set((s) => ({
            tasks: s.tasks.map((t) =>
              t.id === groupId
                ? { ...t, completed: true, archivedAt: now, archiveReason: 'completed' as const }
                : t,
            ),
          }));
          void cancelNotificationsForTask(groupId);
          cancelWebNotificationsForTask(groupId);
        }
      },

      renameGroup: (groupId, name) => {
        set((s) => ({
          tasks: s.tasks.map((t) =>
            t.id === groupId && t.type === 'group' ? { ...t, title: name.trim() || t.title } : t,
          ),
        }));
      },

      getGroupChildren: (groupId) => {
        return get()
          .tasks.filter((t) => t.groupId === groupId && !t.archivedAt)
          .sort((a, b) => (a.groupOrder ?? 0) - (b.groupOrder ?? 0));
      },

      getActiveChildInGroup: (groupId, atDate = new Date()) => {
        const state = get();
        const group = state.tasks.find((t) => t.id === groupId);
        if (!group) return undefined;
        const { minutes: nowMin, date: todayStr } = getAppClock(atDate, useTimezoneStore.getState().timezone);
        if (group.date !== todayStr) return undefined;

        const children = state.getGroupChildren(groupId).filter((c) => !c.completed);
        for (const c of children) {
          if (!c.time || !c.duration) continue;
          const start = timeToMinutes(c.time);
          const end = start + c.duration;
          if (nowMin >= start && nowMin < end) return c;
        }
        return undefined;
      },
    }),
    {
      name: 'task-storage', storage: createJSONStorage(() => accountCacheStorage),
      // Editor/navigation state is transient; changing it must not save all tasks.
      partialize: (state) => ({ tasks: state.tasks, viewMode: state.viewMode,
        daySubMode: state.daySubMode, weekSubMode: state.weekSubMode,
        dayToggleTarget: state.dayToggleTarget, hasInitializedSubModes: state.hasInitializedSubModes,
        dayStartHour: state.dayStartHour, dayEndHour: state.dayEndHour, routinesEnabled: state.routinesEnabled }),
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        // Backfill: any recurring task left "unlinked" by legacy code paths
        // is normalized to be linked (recurring => linked is now an invariant).
        state.tasks = normalizeAllTasks(state.tasks);
        state.editingTaskId = null; state.focusTaskId = null;
        state.focusEntryPanel = null;
        state.navigateToDate = null; state.currentDate = null;
        state.listReturnZoom = null; state.showListReturn = false;
        state.showCompletionStats = false; state.dailyStats = null;
      },
    }
  )
);
