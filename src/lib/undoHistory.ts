import { toast } from 'sonner';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useLibraryStore, type LibraryTask, type CategoryDef } from '@/store/libraryStore';
import { useCheckInsStore } from '@/store/checkInsStore';
import { useTutorialStore, type LessonPlacement } from '@/tutorial/tutorialStore';

/*
 * Ctrl+Z / ⌘Z undo for tasks, Library items and tags.
 *
 * Every local change to those stores is recorded per row (before and after),
 * and changes that land within a short window become one step, so a drag or a
 * multi-field save undoes in one press. Undo writes the earlier rows back
 * through the store, so the normal per-row sync saves them. A row that did not
 * exist before is archived rather than removed, because the app never
 * hard-deletes. Loads from the server (sign-in, another device's change) run
 * without recording and clear the history, so undo never overwrites work that
 * arrived from elsewhere.
 */

type Change<T> = { id: string; before?: T; after?: T };
interface Step {
  label?: string;
  noticeClass?: string;
  placements?: LessonPlacement[];
  tasks: Change<Task>[];
  items: Change<LibraryTask>[];
  categories: Change<CategoryDef>[];
  at: number;
}

const LIMIT = 100;
const MERGE_MS = 600;
const undoStack: Step[] = [];
const redoStack: Step[] = [];
let quiet = 0;

/** Apply a state change that must not become an undo step, such as a server load. */
export function withoutHistory<T>(apply: () => T): T {
  quiet++;
  try {
    return apply();
  } finally {
    quiet--;
  }
}

export function clearHistory() {
  undoStack.length = 0;
  redoStack.length = 0;
}

export function canUndo() {
  return undoStack.length > 0;
}

/** Isolate one synchronous command from typing/drag coalescing on both sides.
 * A toast from this command must never undo a subsequent edit. */
export function separateUndoStep(label: string, commit: () => void, noticeClass?: string) {
  const previous = undoStack[undoStack.length - 1];
  if (previous) previous.at = -Infinity;
  commit();
  const step = undoStack[undoStack.length - 1];
  if (!step || step === previous) return;
  step.label = label;
  step.noticeClass = noticeClass;
  step.at = -Infinity;
  return () => undoStack[undoStack.length - 1] === step && undo();
}

// Associate only with the exact creation already captured by the task
// subscriber. A later resize, edit or completion must not revive the lesson.
export function recordLessonPlacement(placement: LessonPlacement) {
  const step = undoStack[undoStack.length - 1];
  if (quiet || !step?.tasks.some(c => c.id === placement.taskId && !c.before && c.after)) return;
  (step.placements ??= []).push(placement);
}

function diff<T>(prev: T[], next: T[], key: (row: T) => string): Change<T>[] {
  if (prev === next) return [];
  const before = new Map(prev.map((row) => [key(row), row]));
  const changes: Change<T>[] = [];
  for (const row of next) {
    const id = key(row);
    const old = before.get(id);
    if (old !== row) changes.push({ id, before: old, after: row });
    before.delete(id);
  }
  for (const [id, old] of before) changes.push({ id, before: old, after: undefined });
  return changes;
}

function merge<T>(into: Change<T>[], more: Change<T>[]) {
  for (const change of more) {
    const existing = into.find((c) => c.id === change.id);
    if (existing) existing.after = change.after;
    else into.push(change);
  }
}

function record(part: Partial<Pick<Step, 'tasks' | 'items' | 'categories'>>) {
  if (quiet) return;
  const now = Date.now();
  const last = undoStack[undoStack.length - 1];
  if (last && now - last.at < MERGE_MS) {
    merge(last.tasks, part.tasks ?? []);
    merge(last.items, part.items ?? []);
    merge(last.categories, part.categories ?? []);
    last.at = now;
  } else {
    undoStack.push({ tasks: part.tasks ?? [], items: part.items ?? [], categories: part.categories ?? [], at: now });
    if (undoStack.length > LIMIT) undoStack.shift();
  }
  redoStack.length = 0;
}

useTaskStore.subscribe((state, prev) => {
  if (state.tasks === prev.tasks) return;
  const tasks = diff(prev.tasks, state.tasks, (t) => t.id);
  if (tasks.length) record({ tasks });
});

useLibraryStore.subscribe((state, prev) => {
  if (state.items === prev.items && state.categories === prev.categories) return;
  const items = diff(prev.items, state.items, (i) => i.id);
  const categories = diff(prev.categories, state.categories, (c) => c.value);
  if (items.length || categories.length) record({ items, categories });
});

/** Put each row back to `side` of the change. New rows are archived, not removed. */
function restore<T>(rows: T[], changes: Change<T>[], side: 'before' | 'after', key: (row: T) => string, retire: (row: T) => T | undefined): T[] {
  let next = rows;
  for (const change of changes) {
    const target = change[side];
    const index = next.findIndex((row) => key(row) === change.id);
    if (target) {
      next = index < 0 ? [...next, target] : next.map((row, i) => (i === index ? target : row));
    } else if (index >= 0) {
      const retired = retire(next[index]);
      next = retired ? next.map((row, i) => (i === index ? retired : row)) : next.filter((_, i) => i !== index);
    }
  }
  return next;
}

function apply(step: Step, side: 'before' | 'after') {
  const archived = new Date().toISOString();
  withoutHistory(() => {
    if (step.tasks.length) {
      useTaskStore.setState((s) => ({
        tasks: restore(s.tasks, step.tasks, side, (t) => t.id,
          (t) => ({ ...t, archivedAt: archived, archiveReason: 'deleted' as const })),
        editingTaskId: null,
      }));
    }
    if (step.items.length || step.categories.length) {
      useLibraryStore.setState((s) => ({
        items: restore(s.items, step.items, side, (i) => i.id, (i) => ({ ...i, deletedAt: archived })),
        categories: restore(s.categories, step.categories, side, (c) => c.value, (c) => ({ ...c, archived: true })),
      }));
    }
    for (const placement of step.placements ?? []) {
      useTutorialStore.getState().applyPlacement(placement, side === 'after');
    }
  });
}

function describe(step: Step) {
  if (step.label) return step.label;
  const count = step.tasks.length + step.items.length + step.categories.length;
  const first = step.tasks[0]?.before ?? step.tasks[0]?.after ?? step.items[0]?.before ?? step.items[0]?.after;
  return count === 1 && first?.title ? `“${first.title}”` : `${count} changes`;
}

export function undo() {
  const step = undoStack.pop();
  if (!step) return false;
  const revertedLaterMoveIds = step.tasks
    .filter((c) => c.before && c.after && c.after.date > c.before.date)
    .map((c) => c.before!.logicalTaskId || c.before!.id);
  apply(step, 'before');
  if (revertedLaterMoveIds.length > 0) {
    useCheckInsStore.getState().revertCycleMoveOnUndo(revertedLaterMoveIds);
  }
  redoStack.push(step);
  toast(`Undid ${describe(step)}`, { className: step.noticeClass, action: { label: 'Redo', onClick: () => redo() }, duration: 3500 });
  return true;
}

export function redo() {
  const step = redoStack.pop();
  if (!step) return false;
  apply(step, 'after');
  undoStack.push({ ...step, at: 0 });
  toast(`Redid ${describe(step)}`, { className: step.noticeClass, duration: 2500 });
  return true;
}

const typing = (target: EventTarget | null) => {
  const el = target as HTMLElement | null;
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
};

/** ⌘Z / Ctrl+Z undo, ⇧⌘Z / Ctrl+Shift+Z / Ctrl+Y redo. Text fields keep their own undo. */
export function installUndoShortcuts() {
  const onKey = (event: KeyboardEvent) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey || typing(event.target)) return;
    const key = event.key.toLowerCase();
    const isRedo = (key === 'z' && event.shiftKey) || (key === 'y' && event.ctrlKey && !event.metaKey);
    const isUndo = key === 'z' && !event.shiftKey;
    if (!isUndo && !isRedo) return;
    if (isUndo ? undo() : redo()) event.preventDefault();
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}
