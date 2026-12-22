import { addDays } from 'date-fns';
import { getAllOccurrences, type RecurrencePattern } from '../../shared/taskRecurrence';
import { createOccurrence, getTaskSeriesId, useTaskStore, type Task } from '@/store/taskStore';
import { useCalendarStore } from '@/store/calendarStore';
import { getTodayInTz, useTimezoneStore } from '@/store/timezoneStore';
import { calendarEventKey, convertedCalendarEventKeys } from './calendarConversion';
import { formatLocalDate, parseLocalDate } from './dateOnly';
import { scheduledWindow } from './appEntryDestination';
import { separateUndoStep } from './undoHistory';
import { slotsOverlap, taskToSlot, type TimeSlot } from '@/utils/collisionDetection';
import { timeToMinutes } from '@/hooks/useCurrentTime';

export const dayOrder = [1, 2, 3, 4, 5, 6, 0];
export const weekdays = dayOrder.slice(0, 5);
export const lookahead = 60;

export function routineCandidates(tasks: Task[], date: string) {
  return tasks.filter(t => t.date === date && t.type === 'one-time' && !t.completed &&
    !t.archivedAt && !t.archiveReason && !t.inWaitingRoom && !t.groupId &&
    !t.sourceCalendarId && !t.sourceCalendarEventId && !t.linkedParentLibraryId && !t.linkedSubtaskId &&
    !t.recurrence && !t.recurrenceParentId && !t.isRecurrenceInstance && !t.isRoutine &&
    !t.linked && !t.seriesId && t.duration !== 0 && scheduledWindow(t))
    .sort((a, b) => timeToMinutes(a.time!) - timeToMinutes(b.time!));
}

export function routinePattern(days: number[]): RecurrencePattern | null {
  const selected = dayOrder.filter(d => days.includes(d));
  if (!selected.length) return null;
  if (selected.length === 7) return { type: 'daily' };
  if (selected.length === 5 && weekdays.every(d => selected.includes(d))) return { type: 'weekdays' };
  return { type: 'weekly', days: selected };
}

type Calendar = ReturnType<typeof useCalendarStore.getState>;
type Busy = TimeSlot & { title: string };
type Conflict = { date: string; task: Task; busy: Busy };

export function routineRange(date: string) {
  const base = parseLocalDate(date);
  return { from: formatLocalDate(addDays(base, 1)), through: formatLocalDate(addDays(base, lookahead)) };
}

/** Include unexpanded series. Moved, deleted and completed instances still consume their original slots. */
function commitments(tasks: Task[], calendar: Calendar, from: string, through: string) {
  const busy = new Map<string, Busy[]>();
  function add(date: string, slot: Busy) {
    if (date < from || date > through) return;
    if (!busy.has(date)) busy.set(date, []);
    busy.get(date)!.push(slot);
  }
  const consumed = new Map<string, Set<string>>();
  for (const t of tasks) {
    const id = getTaskSeriesId(t);
    if (t.isRecurrenceInstance || t.recurrence || t.seriesId || t.recurrenceParentId) {
      if (!consumed.has(id)) consumed.set(id, new Set());
      consumed.get(id)!.add(t.originalDate || t.date);
    }
    if (t.groupId || t.completed || t.archivedAt || t.archiveReason || t.inWaitingRoom) continue;
    const slot = taskToSlot(t);
    if (slot) add(t.date, { ...slot, title: t.title });
  }
  for (const t of tasks) {
    if (!t.recurrence || t.isRecurrenceInstance || t.groupId || t.detachedFromSeries) continue;
    const slot = taskToSlot(t);
    if (!slot) continue;
    const used = consumed.get(getTaskSeriesId(t));
    for (const date of getAllOccurrences(t.recurrence, t.originalDate || t.date, from, through)) {
      if (!used?.has(date) && !t.recurrenceExceptions?.includes(date)) add(date, { ...slot, title: t.title });
    }
  }
  const visible = new Set(calendar.calendars.filter(c => c.visible).map(c => c.google_calendar_id));
  const converted = convertedCalendarEventKeys(tasks);
  for (const e of calendar.events) {
    if (!visible.has(e.calendarId) || !e.time || e.isAllDay || converted.has(calendarEventKey(e)) ||
        calendar.deletedEventIds.includes(e.id) || calendar.completedEventIds.includes(e.id)) continue;
    const start = timeToMinutes(e.time);
    const end = start + (e.duration || 30);
    for (let offset = 0; offset < end; offset += 1440) {
      const date = offset ? formatLocalDate(addDays(parseLocalDate(e.date), offset / 1440)) : e.date;
      if (date > through) break;
      add(date, { id: e.id, title: e.title, startMin: Math.max(0, start - offset), endMin: Math.min(1440, end - offset) });
    }
  }
  return busy;
}

export function planRoutine(tasks: Task[], calendar: Calendar, date: string, ids: string[], days: number[]) {
  const selected = routineCandidates(tasks, date).filter(t => ids.includes(t.id));
  const rule = routinePattern(days);
  const { from, through } = routineRange(date);
  const dates = rule ? getAllOccurrences(rule, date, from, through) : [];
  const conflicts: Conflict[] = [];
  const skips = new Map<string, string[]>();
  const busy = commitments(tasks, calendar, from, through);
  let invalid = !rule || !selected.length || selected.length !== ids.length;
  for (const task of selected) {
    const slot = taskToSlot(task)!;
    const exceptions: string[] = [];
    for (const day of dates) {
      const hit = busy.get(day)?.find(b => slotsOverlap(slot, b));
      if (hit) {
        conflicts.push({ date: day, task, busy: hit });
        exceptions.push(day);
      } else {
        if (!busy.has(day)) busy.set(day, []);
        busy.get(day)!.push({ ...slot, title: task.title });
      }
    }
    if (exceptions.length === dates.length) invalid = true;
    skips.set(task.id, exceptions);
  }
  conflicts.sort((a, b) => a.date.localeCompare(b.date));
  const next = dates.find(day => selected.some(t => !skips.get(t.id)!.includes(day)));
  return { date, selected, rule, dates, skips, conflicts, invalid, next };
}

export type RoutinePlan = ReturnType<typeof planRoutine>;

export function applyRoutine(plan: RoutinePlan, skipConflicts: boolean) {
  if (plan.invalid || !plan.rule || (!skipConflicts && plan.conflicts.length)) return;
  const { tasks } = useTaskStore.getState();
  if (plan.date < getTodayInTz(useTimezoneStore.getState().timezone)) return;
  const days = plan.rule.type === 'weekly' ? plan.rule.days : plan.rule.type === 'weekdays' ? weekdays : dayOrder;
  const fresh = planRoutine(tasks, useCalendarStore.getState(), plan.date, plan.selected.map(t => t.id), days);
  if (fresh.invalid || fresh.selected.some((t, i) => t !== plan.selected[i]) ||
      fresh.conflicts.length !== plan.conflicts.length || fresh.conflicts.some((c, i) =>
        c.date !== plan.conflicts[i].date || c.task.id !== plan.conflicts[i].task.id ||
        c.busy.id !== plan.conflicts[i].busy.id)) return;

  // Each block is a normal, independent series. A fresh lineage prevents
  // previously undone (soft-deleted) rows consuming dates on a second try.
  const instances: Task[] = [];
  const parents = tasks.map((t): Task => {
    const exceptions = fresh.skips.get(t.id);
    if (!exceptions) return t;
    const seriesId = crypto.randomUUID();
    const parent: Task = {
      ...t, type: 'recurring', isRoutine: true, recurrence: plan.rule, linked: true,
      seriesId, linkedGroupId: seriesId, detachedFromSeries: false, originalDate: t.date,
      recurrenceExceptions: exceptions,
    };
    for (const date of fresh.dates) {
      if (!exceptions.includes(date)) instances.push(createOccurrence(parent, date, parent));
    }
    return parent;
  });
  return separateUndoStep('routine creation', () => useTaskStore.setState({ tasks: [...parents, ...instances] }), 'routine-notice');
}
