import type { NotificationLevel } from '@/utils/notificationService';
import { formatTime12h } from '@/hooks/useCurrentTime';
import type { Task } from '@/store/taskStore';
import { planReminderMinutes } from '../../shared/taskReminderPlan';

// Explicit times replace legacy end alarms. Moving a task never changes
// reminder eligibility when the device uses the Selected setting.
export function automaticEndAlert(task: Task, level: NotificationLevel, checkIns: boolean) {
  return level === 'all' || (level === 'important' && (task.priority >= 2 || (checkIns && !!task.dueDate)));
}

// Keep wall-clock conversion, DST, parent eligibility and allowed offsets in
// sync with the push planner. Only materialized tasks can own local alerts.
export function localReminderSlots(tasks: Task[], timezone: string, routinesEnabled: boolean, now: number) {
  const day = 86_400_000;
  const from = now - 15_000;
  const through = now + 7 * day;
  const first = new Date(from - day).toISOString().slice(0, 10);
  const last = new Date(through + 2 * day).toISOString().slice(0, 10);
  const candidates = tasks.filter(t => t.date >= first && t.date <= last &&
    (t.reminders?.length || t.type === 'group'));
  if (!candidates.length) return [];
  const byId = new Map(candidates.map(t => [t.id, t]));
  return planReminderMinutes(candidates, { timezone, routinesEnabled, mode: 'minimal', headsUpMinutes: 0 },
    { from, through }).flatMap(minute => minute.events.map(event => {
      const task = byId.get(event.taskId)!;
      return { task, fireAt: event.fireAt, message: event.kind === 'start' ? 'Starting now'
        : 'Starts at ' + formatTime12h(task.time!) };
    }));
}
