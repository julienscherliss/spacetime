import { isInsideTimelineViewport } from './scheduleViewport';
import { wouldOverlap, type TimeSlot } from '@/utils/collisionDetection';

export function findColumnAtPoint(x: number, y: number, preview = false, expansion?: { expandedStartHour: number | null; expandedEndHour: number | null }) {
  for (const element of document.querySelectorAll<HTMLElement>('[data-timeline-column]')) {
    if (!isInsideTimelineViewport(element, x, y, preview)) continue;
    const rect = element.getBoundingClientRect();
    const date = element.dataset.columnDate;
    // The timeline can grow under the pointer before its DOM rect catches up.
    // Only allow a small overshoot on the expanding edge, never in a split pane.
    const growing = expansion && !element.closest('[data-timeline-pane]');
    const top = rect.top - (growing && expansion.expandedStartHour != null ? 32 : 0);
    const bottom = rect.bottom + (growing && expansion.expandedEndHour != null ? 32 : 0);
    if (date && x >= rect.left && x <= rect.right && (preview || (y >= top && y <= bottom))) {
      return { date, element };
    }
  }
  return null;
}

// Keep the preview visible through the narrow gutter, but require the
// actual release to land in a pane.
export function isSplitDivider(x: number, y: number) {
  const grid = document.querySelector('.split-day-grid');
  const left = grid?.querySelector('[data-timeline-pane="start"]')?.getBoundingClientRect();
  const right = grid?.querySelector('[data-timeline-pane="end"]')?.getBoundingClientRect();
  return !!left && !!right && x > left.right && x < right.left &&
    y >= Math.max(left.top, right.top) && y <= Math.min(left.bottom, right.bottom);
}

// Preserve the grab offset on a task already spanning noon. When crossing
// panes, anchor a new afternoon start at noon or later. Morning tasks can
// still extend through noon.
export function paneStart(element: HTMLElement, minutes: number, originalMinutes: number, duration: number) {
  const pane = element.closest<HTMLElement>('[data-timeline-pane]')?.dataset.timelinePane;
  if (pane === 'start') return Math.min(minutes, 705);
  if (pane === 'end' && !(originalMinutes < 720 && originalMinutes + duration > 720)) return Math.max(minutes, 720);
  return minutes;
}

// Only nudge a conflicting time by one grid step. A suggested gap across
// noon or far down the schedule is never a substitute for a blocked slot.
export function localPlacement(element: HTMLElement, minutes: number, duration: number, occupied: TimeSlot[], from: number, until: number) {
  const pane = element.closest<HTMLElement>('[data-timeline-pane]')?.dataset.timelinePane;
  const start = pane === 'end' && minutes >= 720 ? Math.max(from, 720) : from;
  const end = pane === 'start' ? Math.min(until, 705 + duration) : until;
  for (const candidate of [minutes, minutes - 15, minutes + 15]) {
    if (candidate < start || candidate + duration > end) continue;
    if (!wouldOverlap(candidate, duration, occupied)) return { startMin: candidate, blocked: false };
  }
  return { startMin: minutes, blocked: true };
}
