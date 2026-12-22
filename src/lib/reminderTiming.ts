import type { Task } from '@/store/taskStore';
import { formatTime12h, timeToMinutes } from '@/hooks/useCurrentTime';

export type Defaults = Record<string, number[]>;

export function reminderTimes(task: Pick<Task, 'reminders' | 'remindersMuted' | 'category'>, defaults: Defaults) {
  if (task.remindersMuted) return [];
  if (task.reminders?.length) return task.reminders;
  const value = task.category && defaults[task.category];
  return Array.isArray(value) ? value : [];
}

export function when(time: string | undefined, minutes: number) {
  if (!time) return '';
  const t = timeToMinutes(time) - minutes;
  return (t < 0 ? 'Prev day · ' : '') + formatTime12h((1440 + t) % 1440);
}
