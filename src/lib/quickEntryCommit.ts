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

interface CommitQuickEntryArgs {
  title: string;
  fields: Omit<LibraryDraft, 'title' | 'category' | 'dueDate'>;
  category?: string;
  dueDate: string;
  hiddenUntil?: string;
  scheduledTime?: string;
  durationTouched: boolean;
  parsedDuration?: number;
  onScheduled?: () => void;
  onLibrarySaved?: () => void;
}

// A new capture is committed on Enter. Date prompts are reserved for
// transfers, where cancelling leaves the original task in place.
export function commitQuickEntry({
  title,
  fields,
  category,
  dueDate,
  hiddenUntil,
  scheduledTime,
  durationTouched,
  parsedDuration,
  onScheduled,
  onLibrarySaved,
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
  const id = useLibraryStore.getState().addFromSchedule({
    ...libraryDraft, dueDate: dueDate || null, ...(hiddenUntil ? { hiddenUntil } : {}),
  });
  void finishLibraryCapture(id);
  onLibrarySaved?.();
}
