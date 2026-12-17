import { timeToMinutes } from '@/hooks/useCurrentTime';

export interface TimelineWindowRange {
  startHour: number;
  endHour: number;
}

export interface TimelineTaskLike {
  time?: string;
  duration?: number;
  groupId?: string;
}

export interface ActiveDragBoundsInput {
  minutes: number | null;
  duration: number;
  expandedStartHour?: number | null;
  expandedEndHour?: number | null;
}

/**
 * Compute the rendered timeline hour range `[startHour, endHour]` that starts
 * from the configured Day window and expands to accommodate any visible tasks
 * or active drag gesture extending outside it.
 */
export function computeEffectiveTimelineWindow(
  dayStartHour: number,
  dayEndHour: number,
  tasks: TimelineTaskLike[],
  activeDrag?: ActiveDragBoundsInput | null,
): TimelineWindowRange {
  let startHour = Math.max(0, Math.min(23, Math.floor(dayStartHour)));
  let endHour = Math.max(startHour + 1, Math.min(24, Math.floor(dayEndHour)));

  for (const t of tasks) {
    if (!t.time || t.groupId) continue;
    const startMin = timeToMinutes(t.time);
    const dur = Math.max(15, t.duration || 30);
    const endMin = startMin + dur;
    startHour = Math.min(startHour, Math.max(0, Math.floor(startMin / 60)));
    endHour = Math.max(endHour, Math.min(24, Math.ceil(endMin / 60)));
  }

  if (activeDrag) {
    if (activeDrag.expandedStartHour != null) {
      startHour = Math.min(startHour, Math.max(0, Math.floor(activeDrag.expandedStartHour)));
    }
    if (activeDrag.expandedEndHour != null) {
      endHour = Math.max(endHour, Math.min(24, Math.floor(activeDrag.expandedEndHour)));
    }
    if (activeDrag.minutes !== null) {
      const dur = Math.max(15, activeDrag.duration || 30);
      startHour = Math.min(startHour, Math.max(0, Math.floor(activeDrag.minutes / 60)));
      endHour = Math.max(endHour, Math.min(24, Math.ceil((activeDrag.minutes + dur) / 60)));
    }
  }

  endHour = Math.max(startHour + 1, Math.min(24, endHour));
  return { startHour, endHour };
}

/** True when any part of `[startMin, startMin + duration]` falls outside `[dayStartHour, dayEndHour]`. */
export function isOutsideDayWindow(
  startMin: number,
  duration: number,
  dayStartHour: number,
  dayEndHour: number,
): boolean {
  const dur = Math.max(15, duration || 30);
  return startMin < dayStartHour * 60 || startMin + dur > dayEndHour * 60;
}

/** Format an integer hour `0..24` cleanly for prompt labels, e.g. `8 AM`, `6 PM`, `12 AM`. */
export function formatDayWindowHour(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h === 0) return '12 AM';
  if (h === 12) return '12 PM';
  return h < 12 ? `${h} AM` : `${h - 12} PM`;
}
