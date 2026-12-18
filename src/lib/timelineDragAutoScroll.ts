import { getTimelineScrollContainer, getTimelineScrollTop, scrollTimelineBy } from '@/lib/scheduleViewport';

const EDGE_PX = 84;
const MAX_STEP = 18;
const OVERSHOOT_PX = 56;

/** Speed increases as the pointer approaches (or slightly passes) the visible
 * edge, not the end of the full timeline content. Desktop keeps the sidebar
 * pinned; mobile follows the document while respecting its sticky chrome. */
export function getTimelineDragScrollSpeed(column: HTMLElement, x: number, y: number): number {
  const port = getTimelineScrollContainer(column);
  const pane = column.closest<HTMLElement>('[data-timeline-pane]');
  const horizontal = (pane ?? column).getBoundingClientRect();
  if (x < horizontal.left || x > horizontal.right) return 0;
  const rect = port?.getBoundingClientRect();
  const header = document.querySelector<HTMLElement>('[data-schedule-header]');
  const nav = document.querySelector<HTMLElement>('.paper-bottom-nav');
  const top = rect?.top ?? Math.max(0, header?.getBoundingClientRect().bottom ?? 0);
  const navRect = nav?.getBoundingClientRect();
  const bottom = rect?.bottom ?? (navRect?.height ? Math.min(window.innerHeight, navRect.top) : window.innerHeight);
  if (rect && (x < rect.left || x > rect.right)) return 0;
  const edge = Math.min(EDGE_PX, (bottom - top) / 3);
  if (edge <= 0 || y < top - OVERSHOOT_PX || y > bottom + OVERSHOOT_PX) return 0;
  const distance = y < top + edge ? -(top + edge - y) : y > bottom - edge ? y - (bottom - edge) : 0;
  return distance === 0 ? 0 : Math.sign(distance) * Math.max(1, Math.round(MAX_STEP * Math.min(1, Math.abs(distance) / edge)));
}

/** One animation loop for a deliberate drag, even when the pointer is still.
 * Re-evaluate the preview against the new column geometry as scrolling and
 * hour expansion happen. Never synthesize a drop or interfere with swipes. */
export function createTimelineDragAutoScroll() {
  let frame: number | null = null;
  let last: { column: HTMLElement; x: number; y: number; refresh: () => void; active: () => boolean } | null = null;
  let previousTop: number | null = null;
  let previousBottom: number | null = null;
  let previousScroll: number | null = null;
  let lastFrame: number | null = null;

  function stop() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    last = null;
    previousTop = previousBottom = previousScroll = lastFrame = null;
  }

  function tick(time: number) {
    frame = null;
    if (!last || !last.active() || !last.column.isConnected) { stop(); return; }
    const {column, x, y, refresh} = last;
    const speed = getTimelineDragScrollSpeed(column, x, y);
    if (!speed) { stop(); return; }
    const port = getTimelineScrollContainer(column);
    const before = getTimelineScrollTop(port);
    const elapsed = lastFrame === null ? 16.67 : Math.min(34, Math.max(0, time - lastFrame));
    lastFrame = time;
    scrollTimelineBy(speed * elapsed / 16.67, port);
    const after = getTimelineScrollTop(port);
    const rect = column.getBoundingClientRect();
    if (after !== before || after !== previousScroll || rect.top !== previousTop || rect.bottom !== previousBottom) {
      previousTop = rect.top;
      previousBottom = rect.bottom;
      previousScroll = after;
      refresh();
    }
    if (last && last.active()) frame = requestAnimationFrame(tick);
  }

  return {
    update(column: HTMLElement | null, x: number, y: number, refresh: () => void, active: () => boolean) {
      // A pointer can briefly overshoot the scrollport before the new hours
      // render. Keep the last column for edge scrolling only; actual drop
      // hit-testing continues to use the strict viewport rules.
      const target = column ?? last?.column;
      if (!target || !active() || !getTimelineDragScrollSpeed(target, x, y)) { stop(); return; }
      if (target !== last?.column) {
        const rect = target.getBoundingClientRect();
        previousTop = rect.top;
        previousBottom = rect.bottom;
        previousScroll = getTimelineScrollTop(getTimelineScrollContainer(target));
      }
      last = {column: target, x, y, refresh, active};
      if (frame === null) frame = requestAnimationFrame(tick);
    },
    stop,
  };
}
