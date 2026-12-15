import { taskFieldsFromLibrary, useLibraryStore } from '@/store/libraryStore';
import { useTaskStore } from '@/store/taskStore';

/** All drop paths read the current library record, never just the drag preview. */
export function scheduleLibraryItem(id: string, date: string, time: string, duration: number, groupId?: string) {
  const library = useLibraryStore.getState();
  const item = library.items.find(i => i.id === id && !i.deletedAt && !i.completed);
  if (!item) return false;

  const tasks = useTaskStore.getState();
  const taskId = tasks.addTask({
    ...taskFieldsFromLibrary(item),
    date, time, duration, priority: 0, type: 'one-time',
  });
  if (groupId && !tasks.addTaskToGroup(taskId, groupId)) {
    tasks.deleteTask(taskId);
    return false;
  }
  library.removeItem(item.id);
  return true;
}
