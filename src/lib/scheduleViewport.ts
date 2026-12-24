/** Desktop has a dedicated timeline scrollport. Mobile keeps page scrolling.
 * Use the supplied element's own scrollport when available, never the rail.
 */
export function getTimelineScrollContainer(element?: HTMLElement | null): HTMLElement | null {
  const port = element
    ? element.closest<HTMLElement>('[data-timeline-scroll]')
    : document.querySelector<HTMLElement>('[data-timeline-scroll]');
  return port && port.clientHeight > 0 ? port : null;
}

export function getTimelineScrollTop(container = getTimelineScrollContainer()): number {
  return container ? container.scrollTop : window.scrollY;
}

/** Content origin in the coordinate system used by focal-point zoom. */
export function getTimelineContentTop(element: HTMLElement | null): number {
  return element ? element.getBoundingClientRect().top + getTimelineScrollTop(getTimelineScrollContainer(element)) : 0;
}

export function scrollTimelineTo(top: number, container = getTimelineScrollContainer()) {
  if (container) container.scrollTop = Math.max(0, top);
  else window.scrollTo({ top: Math.max(0, top), behavior: 'auto' });
}

export function scrollTimelineBy(top: number, container = getTimelineScrollContainer()) {
  if (container) container.scrollTop += top;
  else window.scrollBy({ top, behavior: 'auto' });
}

/** Continue projecting the dragged time just inside the scrollport while the
 * pointer briefly overshoots it. The actual pointer is still used for drop
 * validation, so releasing over the sidebar/header never places a task. */
export function clampTimelineDragPreviewY(x: number, y: number): number {
  const port = getTimelineScrollContainer();
  if (!port) return y;
  const rect = port.getBoundingClientRect();
  if (x < rect.left || x > rect.right) return y;
  if (y >= rect.top - 56 && y < rect.top) return rect.top + 1;
  if (y <= rect.bottom + 56 && y > rect.bottom) return rect.bottom - 1;
  return y;
}

/** A column's full rect can extend behind the fixed header after scrolling. */
export function isInsideTimelineViewport(element: HTMLElement, x: number, y: number, allowOuterEdge = false): boolean {
  const pane = element.closest<HTMLElement>('[data-timeline-pane]');
  if (pane) {
    const rect = pane.getBoundingClientRect();
    const edge = allowOuterEdge ? 32 : 0;
    const top = rect.top - (pane.dataset.timelinePane === 'start' ? edge : 0);
    const bottom = rect.bottom + (pane.dataset.timelinePane === 'end' ? edge : 0);
    if (x < rect.left || x > rect.right || y < top || y > bottom) return false;
  }
  return isInsideScheduleArea(element, x, y);
}

// A drag may continue through noon in the space beyond a clipped pane,
// but it must still respect the scrollport, header and bottom navigation.
export function isInsideScheduleArea(element: HTMLElement, x: number, y: number): boolean {
  if (element.closest('[data-timeline-pane]')) {
    const header = document.querySelector<HTMLElement>('[data-schedule-header]');
    const nav = document.querySelector<HTMLElement>('.paper-bottom-nav');
    if (header && y < header.getBoundingClientRect().bottom) return false;
    const navRect = nav?.getBoundingClientRect();
    if (navRect?.height && y > navRect.top) return false;
  }
  const port = getTimelineScrollContainer(element);
  if (!port) return true;
  const rect = port.getBoundingClientRect();
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

/** The visible timeline starts below the pinned schedule header. */
export function getScheduleTopOffset(desktopFallback = 84): number {
  const port = getTimelineScrollContainer();
  if (port) return port.getBoundingClientRect().top;
  const header = document.querySelector<HTMLElement>('[data-schedule-header]');
  if (!header) return window.innerWidth >= 640 ? desktopFallback : 36;
  const pinnedTop = Number.parseFloat(getComputedStyle(header).top) || 0;
  return pinnedTop + header.getBoundingClientRect().height;
}

export function getScheduleViewportHeight(topOffset: number): number {
  const port = getTimelineScrollContainer();
  if (port) return Math.max(1, port.clientHeight);
  return Math.max(1, window.innerHeight - topOffset - (window.innerWidth < 640 ? 64 : 0));
}

/**
 * Compute the minimum hourHeight (maximum zoom-out) so the full timeline
 * stops zooming out once it fills the vertical space on the page.
 */
export function getTimelineMinScale(
  totalHours: number,
  scrollEl?: HTMLElement | null,
  maxScale = Infinity,
  fallbackMin = 28,
): number {
  if (typeof window === 'undefined' || totalHours <= 0) return fallbackMin;
  const port = getTimelineScrollContainer(scrollEl);
  if (port) return Math.min(maxScale, Math.max(fallbackMin, (port.clientHeight - 16) / totalHours));
  const bottomNav = window.innerWidth < 768
    ? document.querySelector<HTMLElement>('.paper-bottom-nav')?.getBoundingClientRect().height || 0
    : 0;
  const bottomReserve = window.innerWidth < 768 ? Math.max(72, bottomNav + 8) : 16;
  let gridDocTop = 0;
  if (scrollEl) {
    const rect = scrollEl.getBoundingClientRect();
    if (rect.height > 0 || rect.top !== 0) {
      gridDocTop = rect.top + window.scrollY;
    }
  }
  if (gridDocTop <= 0) {
    const header = document.querySelector<HTMLElement>('[data-schedule-header]');
    if (!header) return Math.min(maxScale, fallbackMin);
    gridDocTop = getScheduleTopOffset();
  }
  const availableHeight = window.innerHeight - gridDocTop - bottomReserve;
  if (availableHeight <= 0) return Math.min(maxScale, fallbackMin);
  return Math.min(maxScale, Math.max(fallbackMin, availableHeight / totalHours));
}
