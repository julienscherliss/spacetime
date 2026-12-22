import type { Task } from '@/store/taskStore';
import { tomorrowInApp } from './dates';
import { useTutorialStore } from './tutorialStore';

// Observe committed local actions only. Hydration, undo and sync can also
// replace the task array, but none of them should finish the guide.
export function noteLocalSchedule(task: Task, previous?: Task) {
  const guide = useTutorialStore.getState();
  if (!guide.active || guide.step !== 3 || !task.time || task.type !== 'one-time' ||
      task.completed || task.archivedAt || task.inWaitingRoom || task.recurrence ||
      task.recurrenceParentId || task.isRoutine || task.date !== tomorrowInApp()) return;
  if (!previous || previous.date !== task.date || previous.time !== task.time || previous.inWaitingRoom) {
    guide.plannedTomorrow();
  }
}
