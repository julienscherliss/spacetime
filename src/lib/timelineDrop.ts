import { getTimelineScrollContainer, isInsideScheduleArea, isInsideTimelineViewport } from './scheduleViewport';
import { wouldOverlap, type TimeSlot } from '@/utils/collisionDetection';

// Only an ongoing gesture can cross the inner edge of a pane. The outer
// day edges, divider, sidebar and ordinary clicks retain strict hit testing.
export function noonOverflow(grid: Element, x: number, y: number) {
  for (const pane of grid.querySelectorAll<HTMLElement>('[data-timeline-pane]')) {
    const rect = pane.getBoundingClientRect();
    if (!rect.height || x < rect.left || x > rect.right) continue;
    const morning = pane.dataset.timelinePane === 'start';
    const distance = morning ? y - rect.bottom : rect.top - y;
    if (distance <= 0 || !isInsideScheduleArea(pane, x, y)) return null;
    const other = grid.querySelector<HTMLElement>(morning ? '[data-timeline-pane="end"]' : '[data-timeline-pane="start"]');
    const element = other?.querySelector<HTMLElement>('[data-timeline-column]');
    if (!element || !other || !element.dataset.columnDate) return null;
    const otherRect = other.getBoundingClientRect();
    // The reverse gesture uses the space occupied by the split headings.
    const heading = grid.parentElement?.querySelector('.split-day-head')?.getBoundingClientRect();
    const limit = morning ? Math.max(rect.bottom + 32, otherRect.bottom) : rect.top - (heading?.height || 60);
    if (morning ? y > limit : y < limit) return null;
    const port = getTimelineScrollContainer(pane)?.getBoundingClientRect();
    const nav = document.querySelector('.paper-bottom-nav')?.getBoundingClientRect();
    const bottom = port?.bottom ?? (nav?.height ? nav.top : window.innerHeight);
    const edge = morning ? Math.min(limit, bottom) - y : y - Math.max(limit, port?.top ?? 0);
    return { element, date: element.dataset.columnDate, wrap: {
      atEdge: edge <= 16,
      direction: morning ? 1 : -1, distance, available: otherRect.height,
    } };
  }
  return null;
}

export type NoonWrap = NonNullable<ReturnType<typeof noonOverflow>>['wrap'];

export function wrappedMinute(wrap: NoonWrap, hourHeight: number, extra = 0) {
  // A fitted day may have just 12px below noon. Allow one grid step
  // there even at high zoom, with a small dead zone for an exact noon end.
  const distance = wrap.distance < 4 ? 0 : Math.max(15, wrap.distance * 60 / hourHeight);
  return 720 + wrap.direction * Math.min(wrap.available * 60 / hourHeight, distance + extra);
}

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
      return { date, element, wrap: null };
    }
  }
  const grid = document.querySelector('.split-day-grid');
  return grid ? noonOverflow(grid, x, y) : null;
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
