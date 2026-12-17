import { formatTime12h, snapTo15, timeToMinutes } from '@/hooks/useCurrentTime';
import { getAppClock, scheduledWindow } from '@/lib/appEntryDestination';
import { calendarEventKey, convertedCalendarEventKeys } from '@/lib/calendarConversion';
import { useCalendarStore } from '@/store/calendarStore';
import { libraryFieldsFromTask, useLibraryStore } from '@/store/libraryStore';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useTimezoneStore } from '@/store/timezoneStore';
import { useCheckInsStore } from '@/store/checkInsStore';
import { getOccupiedSlots, slotsOverlap, wouldOverlap } from '@/utils/collisionDetection';

export const FOCUS_GRACE_MINUTES = 5;

export function canAdjustFocusTask(task: Task) {
  const checkInsRollout = useTimezoneStore.getState().checkInsRollout;
  return task.type === 'one-time' && !task.completed && !task.archivedAt && !task.archiveReason &&
    !task.inWaitingRoom && !task.groupId && !task.linked && !task.linkedGroupId &&
    !task.isRoutine && !task.recurrence && !task.seriesId && !task.recurrenceParentId &&
    !task.isRecurrenceInstance && !task.sourceCalendarId && !task.sourceCalendarEventId &&
    (checkInsRollout || task.priority !== 3) && !!scheduledWindow(task);
}

const changed = 'The session changed. Check the time and try again.';

// Re-read both the selected time zone and the task on commit. In particular,
// a calendar fetch or an open confirmation can outlive the current session.
function liveSession(task: Task) {
  const { minutes, date } = getAppClock(new Date(), useTimezoneStore.getState().timezone);
  const window = scheduledWindow(task);
  if (!window || date !== task.date || !canAdjustFocusTask(task) ||
      !useTaskStore.getState().tasks.includes(task) ||
      minutes < window.start || minutes >= window.end + FOCUS_GRACE_MINUTES) return null;
  return { ...window, remaining: window.end - minutes };
}

export function getContinueLaterSplit(duration: number, remaining: number) {
  if (remaining <= 0 || remaining >= duration) return null;
  const elapsed = Math.min(duration, snapTo15(duration - remaining));
  return { elapsed, remaining: duration - elapsed };
}

export function continueLater(task: Task, previewMinutes: number) {
  const session = liveSession(task);
  const split = session && getContinueLaterSplit(session.end - session.start, session.remaining);
  if (!split || split.remaining !== previewMinutes) return changed;

  // Save the unfinished work before shortening the original.
  if (split.remaining > 0) {
    const library = useLibraryStore.getState();
    const linkedParent = task.linkedParentLibraryId
      ? library.items.find((i) => i.id === task.linkedParentLibraryId && !i.deletedAt)
      : undefined;
    if (linkedParent) {
      library.updateItem(linkedParent.id, {
        defaultDuration: linkedParent.defaultDuration + split.remaining,
        subtasks: (linkedParent.subtasks || []).map((st) =>
          st.id === task.linkedSubtaskId ? { ...st, scheduledTaskId: undefined } : st,
        ),
      });
    } else {
      library.addFromSchedule({
        ...libraryFieldsFromTask(task), duration: split.remaining,
      });
    }
  }
  useTaskStore.getState().completeTask(task.id, split.elapsed);
  if (split.elapsed > 0) {
    useCheckInsStore.getState().recordMeaningfulProgress(task.logicalTaskId || task.id);
  }
  return null;
}

export async function extendFocusTask(task: Task) {
  const calendar = useCalendarStore.getState();
  const unavailable = 'Could not check your calendar. Try again when it is synced.';
  if (calendar.connected) {
    try {
      await calendar.fetchEvents(task.date, task.date);
    } catch {
      return unavailable;
    }
  }

  const session = liveSession(task);
  if (!session) return changed;
  const { tasks, routinesEnabled, dayEndHour, resizeTask } = useTaskStore.getState();
  const { calendars, events, deletedEventIds, connected, lastFetchedRange, lastFetchedAt,
    lastFetchSignature, loading } = useCalendarStore.getState();
  const visible = calendars.filter(c => c.visible).map(c => c.google_calendar_id).sort();
  // fetchEvents resolves even after a failed refresh. Require coverage from
  // its five-minute cache for this exact set of calendars and selected zone.
  const signature = useTimezoneStore.getState().timezone + '::' + visible.join('|');
  if (loading || connected !== calendar.connected || (connected && (!calendars.length ||
      (visible.length && (lastFetchSignature !== signature || !lastFetchedAt ||
      Date.now() - lastFetchedAt >= 300_000 || !lastFetchedRange ||
      lastFetchedRange.startDate > task.date || lastFetchedRange.endDate < task.date))))) {
    return unavailable;
  }

  const startMin = session.end;
  const endMin = startMin + 15;
  if (endMin > dayEndHour * 60) return 'The extra 15 minutes would go past the end of your day.';
  if (wouldOverlap(startMin, 15, getOccupiedSlots(tasks, task.date, task.id, routinesEnabled))) {
    return 'Another task needs that time.';
  }

  const converted = convertedCalendarEventKeys(tasks);
  const conflict = events.some(event => {
    if (event.isAllDay || !event.time || event.date > task.date ||
        (calendars.length && !visible.includes(event.calendarId)) ||
        deletedEventIds.includes(event.id) || converted.has(calendarEventKey(event))) return false;
    // Timed Google events carry the full duration, including overnight spans.
    const offset = (Date.parse(event.date) - Date.parse(task.date)) / 60_000;
    const start = offset + timeToMinutes(event.time);
    return slotsOverlap({ startMin, endMin }, { startMin: start, endMin: start + (event.duration || 30) });
  });
  if (conflict) return 'A calendar event starts before ' + formatTime12h(endMin % 1440) + '.';
  resizeTask(task.id, task.time!, endMin - session.start);
  return null;
}
