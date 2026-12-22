import { useTutorialStore } from '@/tutorial/tutorialStore';
import { isLesson, spaceLessons } from '@/tutorial/spaceLessons';
import { tomorrowInApp } from '@/tutorial/dates';
import { showTimelineTask } from '@/lib/timelineMotion';
import { recordLessonPlacement } from '@/lib/undoHistory';
import { isHiddenFromLibrary, taskFieldsFromLibrary, useLibraryStore } from '@/store/libraryStore';
import { useTaskStore } from '@/store/taskStore';

/** All drop paths read the current library record, never just the drag preview. */
export function scheduleLibraryItem(id: string, date: string, time: string, duration: number, groupId?: string, onScheduled?: (taskId: string) => void) {
  const library = useLibraryStore.getState();
  const guide = useTutorialStore.getState();
  const lesson = isLesson(id);
  const item = lesson
    ? spaceLessons(guide.lessons).find(i => i.id === id && !isHiddenFromLibrary(i))
    : library.items.find(i => i.id === id && !i.deletedAt && !i.completed);
  if (!item) return false;

  const tasks = useTaskStore.getState();
  const taskId = tasks.addTask({
    // Only an explicit drop turns a tutorial into a normal calendar task.
    // Leave its suggested date and local template ID behind.
    ...(lesson ? { title: item.title, description: item.note } : taskFieldsFromLibrary(item)),
    date, time, duration, priority: 0, type: 'one-time',
  });
  if (groupId && !tasks.addTaskToGroup(taskId, groupId)) {
    tasks.deleteTask(taskId);
    return false;
  }
  const fromGuide = guide.active && guide.step === 2;
  const tomorrow = fromGuide && date === tomorrowInApp();
  if (lesson && guide.lessons) {
    const placement = { id, taskId, duration, accountKey: guide.key, start: guide.lessons.start,
      replay: guide.replay, guided: fromGuide && !tomorrow };
    guide.applyPlacement(placement, true);
    recordLessonPlacement(placement);
  } else library.removeItem(item.id);
  showTimelineTask(taskId, 'space');
  if (fromGuide) {
    if (!lesson || tomorrow) guide.scheduledFromSpace(tomorrow);
    library.setPanelOpen(false);
  }
  onScheduled?.(taskId);
  return true;
}
