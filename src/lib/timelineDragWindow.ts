import { timeToMinutes } from '@/hooks/useCurrentTime';
import { useScheduledDragStore } from '@/store/scheduledDragStore';
import type { TimelineWindowRange } from '@/lib/timelineWindow';

interface DragWindowInput extends TimelineWindowRange {
  rawMinutes: number;
  duration: number;
  hourHeight: number;
  previousMinutes: number;
  now: number;
  expandedStartHour: number | null;
  expandedEndHour: number | null;
  lastTopExpandAt: number;
}

/**
 * Leave roughly 32px (10–30 minutes) of runway before the task reaches
 * the day edge. Expand only while approaching an edge, or when a fast
 * movement already crossed it. Never retract temporary hours mid-drag.
 */
export function getDragWindow(input: DragWindowInput): TimelineWindowRange & { minutes: number } {
  const { rawMinutes, duration, previousMinutes, hourHeight, now, lastTopExpandAt } = input;
  const runway = Math.min(30, Math.max(10, 32 * 60 / Math.max(hourHeight, 1)));
  let startHour = Math.min(input.startHour, input.expandedStartHour ?? input.startHour);
  let endHour = Math.max(input.endHour, input.expandedEndHour ?? input.endHour);
  const snapped = Math.max(0, Math.min(1440 - duration, Math.round(rawMinutes / 15) * 15));
  const nearStart = rawMinutes < previousMinutes && rawMinutes <= startHour * 60 + runway;
  const pastStart = snapped < startHour * 60;
  if (startHour > 0 && (pastStart || nearStart) && now - lastTopExpandAt >= 400) {
    startHour = Math.max(0, startHour - 1);
  }
  const taskEnd = Math.max(rawMinutes, snapped) + duration;
  const nearEnd = rawMinutes > previousMinutes && taskEnd >= endHour * 60 - runway;
  const pastEnd = snapped + duration > endHour * 60;
  if (endHour < 24 && (pastEnd || nearEnd)) {
    endHour = Math.min(24, Math.max(endHour + 1, Math.ceil((snapped + duration) / 60)));
  }
  return { startHour, endHour, minutes: Math.max(startHour * 60, Math.min(endHour * 60 - duration, snapped)) };
}

/** Atomically request the surrounding hours before publishing the drag preview. */
export function expandTimelineForDrag(rawMinutes: number, duration: number, hourHeight: number, startHour: number, endHour: number) {
  const drag = useScheduledDragStore.getState();
  const bounds = getDragWindow({
    rawMinutes, duration, hourHeight, startHour, endHour,
    previousMinutes: drag.currentMinutes ?? timeToMinutes(drag.originalTime || '09:00'),
    now: Date.now(), lastTopExpandAt: drag.lastTopExpandAt,
    expandedStartHour: drag.expandedStartHour, expandedEndHour: drag.expandedEndHour,
  });
  if (bounds.startHour < Math.min(startHour, drag.expandedStartHour ?? startHour)) drag.setExpandedStartHour(bounds.startHour);
  if (bounds.endHour > Math.max(endHour, drag.expandedEndHour ?? endHour)) {
    drag.setExpandedEndHour(bounds.endHour);
  }
  return bounds;
}
