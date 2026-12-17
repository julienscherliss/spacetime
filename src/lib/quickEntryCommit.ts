import { toast } from 'sonner';
import {
  libraryTitleFields,
  finishLibraryCapture,
  taskTitleFields,
  finishTaskCapture,
} from '@/lib/titleCapture';
import { formatTimeBadge } from '@/lib/titleMeta';
import { useLibraryStore, type LibraryDraft } from '@/store/libraryStore';
import { useTaskStore } from '@/store/taskStore';
import { getTodayInTz, useTimezoneStore } from '@/store/timezoneStore';
import { useLibraryDuePrompt } from '@/components/LibraryDueDatePrompt';

interface CommitQuickEntryArgs {
  title: string;
  fields: Omit<LibraryDraft, 'title' | 'category' | 'dueDate'>;
  category?: string;
  dueDate: string;
  /** "hide until Friday": saved straight to the Library, hidden until that day. */
  hiddenUntil?: string;
  scheduledTime?: string;
  durationTouched: boolean;
  parsedDuration?: number;
  expanded: boolean;
  anchor: HTMLElement | null;
  promptSide: 'top' | 'bottom';
  onScheduled?: () => void;
  onLibrarySaved?: () => void;
  onDuePromptOpened?: () => void;
}

/**
 * Commit a Quick Add / Library capture. When a scheduled start time is present,
 * schedules onto the timeline directly; otherwise stores in Library (or hands
 * off to the due-date prompt when neither a due date nor expanded details exist).
 */
export function commitQuickEntry({
  title,
  fields,
  category,
  dueDate,
  hiddenUntil,
  scheduledTime,
  durationTouched,
  parsedDuration,
  expanded,
  anchor,
  promptSide,
  onScheduled,
  onLibrarySaved,
  onDuePromptOpened,
}: CommitQuickEntryArgs): void {
  const duration = !durationTouched && parsedDuration ? parsedDuration : fields.duration;

  if (scheduledTime) {
    const tz = useTimezoneStore.getState().timezone;
    const targetDate = dueDate || getTodayInTz(tz);
    const captured = taskTitleFields(title, fields.note);
    const id = useTaskStore.getState().addTask({
      ...captured,
      date: targetDate,
      time: scheduledTime,
      duration,
      priority: 0,
      type: 'one-time',
      category: category || undefined,
      subtasks: fields.subtasks.length ? fields.subtasks : undefined,
    });
    void finishTaskCapture(id);
    if (duration <= 15 && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('timeline:zoom-slot', { detail: { date: targetDate, time: scheduledTime, duration } }));
    }
    toast.success(`Scheduled "${captured.title}" at ${formatTimeBadge(scheduledTime)}`);
    onScheduled?.();
    return;
  }

  const captured = libraryTitleFields(title, fields.note);
  const libraryDraft = { ...fields, duration, ...captured, category: category || undefined };
  if (dueDate || expanded || hiddenUntil) {
    // A task hidden until later needs no due-date prompt now.
    const id = useLibraryStore.getState().addFromSchedule({ ...libraryDraft, dueDate: dueDate || null, ...(hiddenUntil ? { hiddenUntil } : {}) });
    void finishLibraryCapture(id);
    onLibrarySaved?.();
  } else {
    onDuePromptOpened?.();
    useLibraryDuePrompt.getState().request({
      ...libraryDraft,
      onCommit: finishLibraryCapture,
      anchor,
      side: promptSide,
      align: 'start',
    });
  }
}
