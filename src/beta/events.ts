import type { Task } from '@/store/taskStore';
import { isLessonCopy } from '@/tutorial/spaceLessons';
import type { Kind } from './model';

// Only committed user actions call this. Never infer behavior from sync, timestamps or rendering.
let receiver: ((kind:Kind)=>void) | undefined;
export function listenBeta(fn:(kind:Kind)=>void) {
  receiver = fn;
  return () => { if (receiver===fn) receiver=undefined; };
}
export function milestone(kind:Kind) { receiver?.(kind); }

export function taskMilestone(task:Task, action:'create'|'edit'|'complete', before?:Task) {
  if (!receiver || !task.title?.trim() || task.id?.startsWith('practice:') ||
    isLessonCopy(task.title,task.description) || task.sourceCalendarId || task.sourceCalendarEventId ||
    task.isRecurrenceInstance || task.recurrenceParentId || task.type==='group') return;
  if (task.isRoutine || task.type==='recurring' || task.recurrence) {
    if (task.isRoutine && (action==='create' || (action==='edit' && !before?.isRoutine))) milestone('routines');
    return;
  }
  if (action==='complete') {
    if (task.time && !task.completed && !task.inWaitingRoom && !task.archivedAt) milestone('completed');
    return;
  }
  if (task.completed || task.archivedAt) return;
  const created = action==='create' || (before && !before.title?.trim());
  if (created) milestone('created');
  if (task.time && !task.inWaitingRoom && (created || before?.time!==task.time || before?.date!==task.date || before?.inWaitingRoom))
    milestone('scheduled');
  if (task.category && task.category!==before?.category) milestone('tags');
  if (task.reminders?.length && task.reminders!==before?.reminders) milestone('reminders');
}
