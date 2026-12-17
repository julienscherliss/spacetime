import { toast } from 'sonner';
import { getTodayInTz, useTimezoneStore } from '@/store/timezoneStore';
import { libraryFieldsFromTask, useLibraryStore, type LibrarySubtask } from '@/store/libraryStore';
import { useTaskStore } from '@/store/taskStore';
import { useCheckInsStore } from '@/store/checkInsStore';
import { undo, withoutHistory } from '@/lib/undoHistory';
import { timeToMinutes } from '@/hooks/useCurrentTime';
import { getOccupiedSlots, wouldOverlap } from '@/utils/collisionDetection';
import {
  CHECK_IN_POLICY,
  computeDueInDays,
  isEligibleTaskForCheckIn,
  isValidDeferralDueDate,
  isValidStepSplit,
} from './policy';
import type {
  CheckInActionId,
  CheckInActionResult,
  FirstStepParams,
} from './types';

function resolveLogicalId(taskId: string, explicit?: string): string {
  const task = useTaskStore.getState().tasks.find((t) => t.id === taskId);
  return explicit || task?.logicalTaskId || taskId;
}

/**
 * In-memory implementation of the Phase B/C Check-in action contract.
 * Re-reads current task revision and eligibility before committing any change;
 * leaves the already-moved task intact when an operation fails or is stale.
 */
export function executeCheckInAction(
  taskId: string,
  actionId: CheckInActionId,
  params?: {
    expectedRevision?: number;
    firstStep?: FirstStepParams;
    newDueDate?: string | null;
    customRevisitDate?: string;
  },
): CheckInActionResult {
  const checkIns = useCheckInsStore.getState();
  const prompt = checkIns.activePrompt;
  const taskStore = useTaskStore.getState();
  const libraryStore = useLibraryStore.getState();
  const task = taskStore.tasks.find((t) => t.id === taskId);

  // Guard against stale prompts after another edit/drag/restore
  if (!task || !isEligibleTaskForCheckIn(task)) {
    checkIns.closeActivePrompt('stale');
    return { ok: false, error: 'That task changed before this check-in ran. No changes were overwritten.' };
  }
  const currentRev = checkIns.revisions[taskId] ?? 0;
  if (params?.expectedRevision !== undefined && params.expectedRevision !== currentRev) {
    checkIns.closeActivePrompt('stale');
    return { ok: false, error: 'Newer edits happened after this check-in opened.' };
  }

  if (actionId === 'keep') {
    checkIns.completePromptWithOutcome(taskId, 'keep', 'kept');
    return { ok: true };
  }

  // Simulated failure hook for Phase B sample testing & automated recovery tests.
  // Fails cleanly BEFORE mutating task or Library state.
  if (checkIns.simulateSaveFailure) {
    const msg = 'Could not save that change right now. Your moved task is still in place.';
    checkIns.setPromptError(msg);
    return { ok: false, error: msg };
  }

  const logicalId = resolveLogicalId(taskId, prompt?.logicalTaskId);
  const todayDate = getTodayInTz(useTimezoneStore.getState().timezone);
  const originalDuration = task.duration ?? 30;

  if (actionId === 'choose_first_step' || actionId === 'schedule_next_step' || actionId === 'start_15m') {
    const defaultTitle =
      actionId === 'schedule_next_step'
        ? (params?.firstStep?.stepTitle || task.subtasks?.find((s) => !s.completed && !s.scheduledTaskId)?.title || task.title)
        : actionId === 'start_15m'
          ? task.title
          : (params?.firstStep?.stepTitle || '');
    const trimmedStepTitle = defaultTitle.trim();
    if (!trimmedStepTitle) {
      return { ok: false, error: 'Enter a short first step title.' };
    }

    const stepDuration = params?.firstStep?.stepDuration ?? CHECK_IN_POLICY.minStepDurationMinutes;
    if (!isValidStepSplit(originalDuration, stepDuration)) {
      return { ok: false, error: 'Choose a shorter step so at least 15 minutes remain in Library.' };
    }
    if (task.time) {
      const slots = getOccupiedSlots(taskStore.tasks, task.date, task.id, taskStore.routinesEnabled);
      if (wouldOverlap(timeToMinutes(task.time), stepDuration, slots)) {
        return { ok: false, error: 'That time slot no longer has space for the step.' };
      }
    }

    const remainder = originalDuration - stepDuration;
    const existingSubtasks: LibrarySubtask[] = (task.subtasks || []).map((s) => ({ ...s }));
    let chosenSubtaskId = params?.firstStep?.subtaskId;
    if (!chosenSubtaskId) {
      const matched = existingSubtasks.find(
        (s) => !s.completed && !s.scheduledTaskId && s.title.trim().toLowerCase() === trimmedStepTitle.toLowerCase(),
      );
      if (matched) {
        chosenSubtaskId = matched.id;
      } else {
        chosenSubtaskId = crypto.randomUUID();
        existingSubtasks.push({ id: chosenSubtaskId, title: trimmedStepTitle, completed: false });
      }
    }

    // Atomic-guarded in-memory transfer: snapshot current rows before mutating so an
    // interrupted step restores the original moved block cleanly (Phase C moves this
    // to a single server transaction).
    const prevTasksSnapshot = taskStore.tasks;
    const prevLibraryItemsSnapshot = libraryStore.items;
    const prevLibraryCatsSnapshot = libraryStore.categories;

    try {
      // Replace the original scheduled block first so the step lands at the exact resolved slot time.
      taskStore.deleteTask(task.id);

      const stepTaskId = useTaskStore.getState().addTask({
        title: trimmedStepTitle,
        category: task.category,
        description: undefined,
        type: 'one-time',
        priority: 0,
        date: task.date,
        time: task.time,
        duration: stepDuration,
        subtasks: [],
        dueDate: undefined,
        reminders: undefined,
        attachments: undefined,
        icon: task.icon,
        logicalTaskId: `${logicalId}::step::${chosenSubtaskId}`,
        linkedSubtaskId: chosenSubtaskId,
        parentDueDate: task.dueDate ?? null,
      });

      const linkedSubtasks = existingSubtasks.map((s) =>
        s.id === chosenSubtaskId ? { ...s, scheduledTaskId: stepTaskId } : s,
      );

      let parentLibraryId: string;
      if (task.linkedParentLibraryId) {
        // Returning/splitting from an existing linked parent stays canonical without creating a second parent.
        parentLibraryId = task.linkedParentLibraryId;
        const existingParent = libraryStore.items.find((i) => i.id === parentLibraryId && !i.deletedAt);
        if (existingParent) {
          libraryStore.updateItem(parentLibraryId, {
            defaultDuration: existingParent.defaultDuration + remainder,
            subtasks: (existingParent.subtasks || []).map((s) =>
              s.id === chosenSubtaskId ? { ...s, scheduledTaskId: stepTaskId } : s,
            ),
          });
        }
      } else {
        parentLibraryId = libraryStore.addFromSchedule(
          {
            ...libraryFieldsFromTask(task),
            duration: remainder,
            logicalTaskId: logicalId,
            subtasks: linkedSubtasks,
          },
          remainder,
        );
      }

      // Attach parentLibraryId to the scheduled step now that parentLibraryId exists.
      useTaskStore.getState().updateTask(stepTaskId, { linkedParentLibraryId: parentLibraryId });

      checkIns.registerLinkedStep({
        parentLibraryId,
        subtaskId: chosenSubtaskId,
        scheduledTaskId: stepTaskId,
        parentTitle: task.title,
        parentDueDate: task.dueDate ?? null,
        reservedDuration: stepDuration,
      });
      checkIns.markPausedInLibrary(logicalId, false);
      checkIns.completePromptWithOutcome(taskId, actionId, 'acted');

      if (actionId === 'start_15m') {
        toast(`${stepDuration}m scheduled · ${remainder}m returned to Library`, {
          action: { label: 'Undo', onClick: () => undo() },
          duration: 5000,
        });
      }
      return { ok: true };
    } catch {
      withoutHistory(() => {
        useTaskStore.setState({ tasks: prevTasksSnapshot });
        useLibraryStore.setState({ items: prevLibraryItemsSnapshot, categories: prevLibraryCatsSnapshot });
      });
      const msg = 'Could not save that split right now. Your moved task is still in place.';
      checkIns.setPromptError(msg);
      return { ok: false, error: msg };
    }
  }

  if (actionId === 'return_to_library' || actionId === 'return_and_clear_due') {
    const clearDue = actionId === 'return_and_clear_due';
    // If this task is itself an unfinished linked step, return its minutes to the canonical Library parent.
    if (task.linkedParentLibraryId) {
      const parent = libraryStore.items.find((i) => i.id === task.linkedParentLibraryId && !i.deletedAt);
      if (parent) {
        libraryStore.updateItem(parent.id, {
          defaultDuration: parent.defaultDuration + originalDuration,
          ...(clearDue ? { dueDate: null } : {}),
          subtasks: (parent.subtasks || []).map((s) =>
            s.id === task.linkedSubtaskId ? { ...s, scheduledTaskId: undefined } : s,
          ),
        });
        checkIns.unregisterLinkedStep(task.id);
        taskStore.deleteTask(task.id);
        checkIns.markPausedInLibrary(logicalId, true);
        checkIns.completePromptWithOutcome(taskId, actionId, 'acted');
        return { ok: true };
      }
    }

    libraryStore.addFromSchedule(
      {
        ...libraryFieldsFromTask(task),
        duration: originalDuration,
        dueDate: clearDue ? null : (task.dueDate ?? null),
        logicalTaskId: logicalId,
      },
      originalDuration,
    );
    taskStore.deleteTask(task.id);
    checkIns.markPausedInLibrary(logicalId, true);
    checkIns.completePromptWithOutcome(taskId, actionId, 'acted');
    return { ok: true };
  }

  if (actionId === 'revisit_next_week' || actionId === 'revisit_next_month') {
    if (task.dueDate) {
      const msg = 'Existing deadlines are preserved; use Change due date or Return to Library.';
      checkIns.setPromptError(msg);
      return { ok: false, error: msg };
    }
    const targetDate = params?.customRevisitDate ?? (
      actionId === 'revisit_next_week'
        ? computeDueInDays(todayDate, 7)
        : computeDueInDays(todayDate, 30)
    );
    if (!isValidDeferralDueDate(targetDate, task.date)) {
      const msg = 'Pick a due date later than the scheduled day.';
      checkIns.setPromptError(msg);
      return { ok: false, error: msg };
    }

    libraryStore.addFromSchedule(
      {
        ...libraryFieldsFromTask(task),
        duration: originalDuration,
        dueDate: targetDate,
        logicalTaskId: logicalId,
      },
      originalDuration,
    );
    taskStore.deleteTask(task.id);
    checkIns.markPausedInLibrary(logicalId, true);
    checkIns.completePromptWithOutcome(taskId, actionId, 'acted');
    return { ok: true };
  }

  if (actionId === 'change_due_date') {
    taskStore.updateTask(task.id, { dueDate: params?.newDueDate ?? undefined });
    checkIns.completePromptWithOutcome(taskId, 'change_due_date', 'acted');
    return { ok: true };
  }

  if (actionId === 'archive_task') {
    taskStore.archiveTask(task.id, 'archived');
    checkIns.markPausedInLibrary(logicalId, true);
    checkIns.completePromptWithOutcome(taskId, 'archive_task', 'acted');
    toast(`Archived “${task.title}”`, {
      action: { label: 'Undo', onClick: () => undo() },
      duration: 4500,
    });
    return { ok: true };
  }

  return { ok: false, error: 'Unsupported check-in action.' };
}
