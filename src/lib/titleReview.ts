import { currentAccountEpoch } from '@/lib/accountEpoch';
import { withOriginal } from '@/lib/taskTitle';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useLibraryStore, type LibraryTask } from '@/store/libraryStore';

export type TitleReviewEntry = { kind: 'task'; item: Task } | { kind: 'library'; item: LibraryTask };
export const longTitle = (title: string) => title.trim().split(/\s+/).length > 3 || title.length > 28;
export function canReviewTask(task: Task, today: string) {
  return !task.completed && !task.archivedAt && !task.archiveReason &&
    task.type === 'one-time' && !task.recurrence && !task.recurrenceParentId &&
    !task.isRecurrenceInstance && !task.isRoutine && !task.linked && !task.seriesId &&
    !task.linkedGroupId && !task.groupId && !task.linkedParentLibraryId && !task.linkedSubtaskId &&
    !task.sourceCalendarId && !task.sourceCalendarEventId &&
    (task.date >= today || !!task.inWaitingRoom);
}
export function canReviewLibrary(item: LibraryTask) {
  return !item.completed && !item.deletedAt &&
    !useTaskStore.getState().tasks.some(task => task.linkedParentLibraryId === item.id && !task.archivedAt);
}
export function collectTitleReview(today: string): TitleReviewEntry[] {
  return [
    ...useTaskStore.getState().tasks.filter(task => canReviewTask(task, today) && longTitle(task.title))
      .map(item => ({ kind: 'task' as const, item })),
    ...useLibraryStore.getState().items.filter(item => canReviewLibrary(item) && longTitle(item.title))
      .map(item => ({ kind: 'library' as const, item })),
  ];
}

export function applyTitleReview(entry: TitleReviewEntry, proposed: string, epoch: number, today: string) {
  const { item } = entry;
  const title = proposed.trim();
  if (epoch !== currentAccountEpoch() || !title || title === item.title || title.length >= item.title.length) return false;
  if (entry.kind === 'task') {
    const store = useTaskStore.getState();
    const current = store.tasks.find(task => task.id === item.id);
    // A normal realtime refresh replaces object identity even when nothing changed.
    // Compare only the fields this operation writes; never overwrite an actual edit.
    if (!current || store.editingTaskId === item.id || current.title !== entry.item.title ||
        (current.description ?? '') !== (entry.item.description ?? '') ||
        !canReviewTask(current, today)) return false;
    const result = withOriginal(current.title, current.description ?? '', title);
    store.updateTask(item.id, { title: result.title, description: result.details });
  } else {
    const store = useLibraryStore.getState();
    const current = store.items.find(task => task.id === item.id);
    if (!current || store.editingItemId === item.id || current.title !== entry.item.title ||
        (current.note ?? '') !== (entry.item.note ?? '') || !canReviewLibrary(current)) return false;
    const result = withOriginal(current.title, current.note ?? '', title);
    store.updateItem(item.id, { title: result.title, note: result.details });
  }
  return true;
}
