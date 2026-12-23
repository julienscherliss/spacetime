import type { Task } from '@/store/taskStore';
import { minutesToTime, timeToMinutes } from '@/hooks/useCurrentTime';
import { MOVE, practiceTitles, useTutorialStore, WELCOME } from './tutorialStore';

// Practice blocks live only in the Day renderer. Sync, reminders, Insights,
// undo and billing only ever see the person's own work.
export function usePracticeBlock(date: string, today: string, start: number, end: number, tasks: Task[]) {
  const step = useTutorialStore(s => s.active && !s.hoursPending ? s.step : -1);
  const movedTo = useTutorialStore(s => s.movedTo);
  if (date !== today || (step !== 0 && step !== 1)) return null;
  const id = step === 0 ? WELCOME : MOVE;
  const duration = 60;
  const first = Math.min(end - 1, Math.max(9, start + 1));
  let time = movedTo;
  for (let i = 0; !time && i < end - start; i++) {
    const minute = (start + (first - start + i) % (end - start)) * 60;
    if (!tasks.some(t => t.time && timeToMinutes(t.time) < minute + duration &&
      timeToMinutes(t.time) + (t.duration || 30) > minute)) time = minutesToTime(minute);
  }
  if (!time) return null;
  return {
    id, title: practiceTitles[id], time, date, duration, priority: 0, originalPriority: 0,
    type: 'one-time', moveCount: 0, completed: false, createdAt: date + 'T00:00:00Z',
  } satisfies Task;
}
