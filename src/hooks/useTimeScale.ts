import { useState, useCallback, useEffect, useLayoutEffect, useRef, type MutableRefObject } from 'react';
import { START_HOUR } from '@/components/TimelineColumn';
import { useTimezoneStore } from '@/store/timezoneStore';
import { useTaskStore } from '@/store/taskStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useCalendarStore } from '@/store/calendarStore';
import { useQuickAddStore } from '@/store/quickAddStore';
import { getScheduleTopOffset, getScheduleViewportHeight, getTimelineScrollContainer, getTimelineScrollTop, scrollTimelineTo } from '@/lib/scheduleViewport';

export const SCALE_MIN = 28;
export const SCALE_DEFAULT = 56;
export const SCALE_MAX = 120;
export const SCALE_MAX_COMFORT = 168;
export const HOTKEY_ZOOM_STEP = 16;

const SCROLL_SENSITIVITY = 0.4;
const STORAGE_KEY_PREFIX = 'do-timescale-';

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v));
}

export function getEffectiveMax(): number {
  return useTimezoneStore.getState().comfortMode ? SCALE_MAX_COMFORT : SCALE_MAX;
}

function loadScale(view: string): number {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PREFIX + view);
    if (raw) return clamp(Number(raw), SCALE_MIN, getEffectiveMax());
  } catch {}
  return SCALE_DEFAULT;
}

function saveScale(view: string, scale: number) {
  try {
    localStorage.setItem(STORAGE_KEY_PREFIX + view, String(scale));
  } catch {}
}

/**
 * Shared animated zoom that uses the EXACT same focal-point math as pinch gestures.
 *
 * Pinch math (from bindPinchZoom):
 *   timePos = (scrollTop + focalViewportY) / oldScale
 *   newScrollTop = timePos * newScale - focalViewportY
 *
 * This function animates scale from A→B and on every frame recomputes scroll
 * using the same formula, keeping focalMin pinned at focalViewportY.
 *
 * Returns a cancel function.
 */
export function animatePinchZoom(opts: {
  fromScale: number;
  toScale: number;
  /** The time (minutes from midnight) to keep visually pinned */
  focalMin: number;
  /** The viewport-Y coordinate where focalMin should stay */
  focalViewportY: number;
  /** Content origin (viewport top + active scroll position) */
  timelineDocTop: number;
  /** Animation duration in ms */
  duration: number;
  /** Scale setter — called every frame */
  setScale: (v: number) => void;
  /** Optional dynamic minimum hourHeight override */
  minScale?: number;
  /** Called once when animation completes */
  onComplete?: () => void;
}): () => void {
  const { fromScale, toScale: rawTo, focalMin, focalViewportY, timelineDocTop, duration, setScale, minScale, onComplete } = opts;
  const scrollContainer = getTimelineScrollContainer();
  const effectiveMax = getEffectiveMax();
  const effectiveMin = Math.min(effectiveMax, Math.max(SCALE_MIN, minScale ?? SCALE_MIN));
  const toScale = clamp(rawTo, effectiveMin, effectiveMax);
  const startTime = performance.now();
  let cancelled = false;

  // Pinch easing — same feel as a quick physical pinch
  function easeOut(t: number) {
    return 1 - Math.pow(1 - t, 3);
  }

  // Convert focalMin to the timeline-relative pixel offset (independent of scale)
  // At any given scale s: docY = timelineDocTop + ((focalMin - START_HOUR*60) / 60) * s
  // We want: active scrollTop = docY - focalViewportY
  const focalTimeHours = (focalMin - START_HOUR * 60) / 60;

  function tick(now: number) {
    if (cancelled) return;
    const elapsed = Math.max(0, now - startTime);
    const progress = Math.min(1, elapsed / duration);
    const eased = easeOut(progress);

    const currentScale = fromScale + (toScale - fromScale) * eased;
    setScale(currentScale);

    // Exact pinch focal-point scroll: keep focalMin at focalViewportY
    const docY = timelineDocTop + focalTimeHours * currentScale;
    const targetScroll = Math.max(0, docY - focalViewportY);
    scrollTimelineTo(targetScroll, scrollContainer);

    if (progress < 1) {
      requestAnimationFrame(tick);
    } else {
      onComplete?.();
    }
  }

  requestAnimationFrame(tick);

  return () => { cancelled = true; };
}

export function useTimeScale(view: 'day' | 'week', getMinScale?: () => number, effectiveHoursCount?: number, timelineRef?: React.RefObject<HTMLElement | null>) {
  const comfortMode = useTimezoneStore((s) => s.comfortMode);
  const dayStartHour = useTaskStore((s) => s.dayStartHour);
  const dayEndHour = useTaskStore((s) => s.dayEndHour);
  const effectiveMax = comfortMode ? SCALE_MAX_COMFORT : SCALE_MAX;
  const getMinScaleRef = useRef(getMinScale);
  getMinScaleRef.current = getMinScale;

  const resolveBounds = useCallback(() => {
    const max = getEffectiveMax();
    const rawMin = getMinScaleRef.current?.() ?? SCALE_MIN;
    const min = Math.min(max, Math.max(SCALE_MIN, rawMin));
    return { min, max };
  }, []);

  const [minScale, setMinScale] = useState(() => Math.min(effectiveMax, Math.max(SCALE_MIN, getMinScale?.() ?? SCALE_MIN)));
  const [hourHeight, setHourHeight] = useState(() => loadScale(view));
  const hourHeightRef = useRef(hourHeight);
  hourHeightRef.current = hourHeight;
  const boundsRef = useRef({ min: minScale, max: effectiveMax });
  boundsRef.current = { min: minScale, max: effectiveMax };
  const isDraggingRef = useRef(false);

  const syncBoundsAndClamp = useCallback((baseScale?: number) => {
    const { min, max } = resolveBounds();
    boundsRef.current = { min, max };
    setMinScale((prev) => (Math.abs(prev - min) > 0.01 ? min : prev));
    setHourHeight((h) => clamp(baseScale ?? h, min, max));
  }, [resolveBounds]);

  useLayoutEffect(() => {
    syncBoundsAndClamp(loadScale(view));
  }, [view, syncBoundsAndClamp]);

  useLayoutEffect(() => {
    syncBoundsAndClamp();
  }, [comfortMode, dayStartHour, dayEndHour, effectiveHoursCount, syncBoundsAndClamp]);

  useEffect(() => {
    const handleResize = () => syncBoundsAndClamp();
    window.addEventListener('resize', handleResize);
    // All-day rows or mobile headers may expand asynchronously without a window resize.
    const port = timelineRef?.current?.closest('.paper-timeline-scroll');
    const header = document.querySelector<HTMLElement>('[data-schedule-header]');
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
    if (port && observer) observer.observe(port);
    if (!port && header && observer) observer.observe(header);
    return () => { window.removeEventListener('resize', handleResize); observer?.disconnect(); };
  }, [syncBoundsAndClamp, timelineRef]);

  useEffect(() => {
    saveScale(view, hourHeight);
  }, [hourHeight, view]);

  const setScale = useCallback((v: number) => {
    const { min, max } = resolveBounds();
    boundsRef.current = { min, max };
    setHourHeight(clamp(v, min, max));
  }, [resolveBounds]);

  const zoomIn = useCallback(() => {
    const { min, max } = resolveBounds();
    boundsRef.current = { min, max };
    setHourHeight(h => clamp(h + 4, min, max));
  }, [resolveBounds]);

  const zoomOut = useCallback(() => {
    const { min, max } = resolveBounds();
    boundsRef.current = { min, max };
    setHourHeight(h => clamp(h - 4, min, max));
  }, [resolveBounds]);

  const resetZoom = useCallback(() => {
    const { min, max } = resolveBounds();
    boundsRef.current = { min, max };
    setHourHeight(clamp(SCALE_DEFAULT, min, max));
  }, [resolveBounds]);

  const setDragging = useCallback((v: boolean) => {
    isDraggingRef.current = v;
  }, []);

  const bindScrollZoom = useCallback((container: HTMLElement | null) => {
    if (!container) return;
    const handler = (e: WheelEvent) => {
      if (isDraggingRef.current) return;
      if (!e.altKey && !e.ctrlKey) return;
      e.preventDefault();
      const { min, max } = resolveBounds();
      boundsRef.current = { min, max };
      setMinScale((prev) => (Math.abs(prev - min) > 0.01 ? min : prev));
      const sensitivity = e.ctrlKey ? SCROLL_SENSITIVITY * 2.5 : SCROLL_SENSITIVITY;
      const delta = -e.deltaY * sensitivity;
      setHourHeight(h => clamp(h + delta, min, max));
    };
    container.addEventListener('wheel', handler, { passive: false });
    return () => container.removeEventListener('wheel', handler);
  }, [resolveBounds]);

  const bindPinchZoom = useCallback((container: HTMLElement | null) => {
    if (!container) return;
    let initialDistance = 0;
    let initialScale = SCALE_DEFAULT;
    let initialScrollTop = 0;
    let gestureMidY = 0;

    const getDistance = (touches: TouchList) => {
      if (touches.length < 2) return 0;
      const dx = touches[0].clientX - touches[1].clientX;
      const dy = touches[0].clientY - touches[1].clientY;
      return Math.sqrt(dx * dx + dy * dy);
    };

    const getMidY = (touches: TouchList) => {
      if (touches.length < 2) return 0;
      return (touches[0].clientY + touches[1].clientY) / 2;
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        const { min, max } = resolveBounds();
        boundsRef.current = { min, max };
        initialDistance = getDistance(e.touches);
        initialScale = clamp(hourHeightRef.current, min, max);
        initialScrollTop = container.scrollTop;
        const rect = container.getBoundingClientRect();
        gestureMidY = getMidY(e.touches) - rect.top;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 2 || isDraggingRef.current || initialDistance <= 0) return;
      e.preventDefault();
      const { min, max } = resolveBounds();
      boundsRef.current = { min, max };
      setMinScale((prev) => (Math.abs(prev - min) > 0.01 ? min : prev));
      const dist = getDistance(e.touches);
      const ratio = dist / initialDistance;
      const newScale = clamp(initialScale * ratio, min, max);

      const timePos = (initialScrollTop + gestureMidY) / initialScale;

      setHourHeight(newScale);

      container.scrollTop = timePos * newScale - gestureMidY;
    };

    container.addEventListener('touchstart', onTouchStart, { passive: true });
    container.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => {
      container.removeEventListener('touchstart', onTouchStart);
      container.removeEventListener('touchmove', onTouchMove);
    };
  }, [resolveBounds]);

  const span = Math.max(1, effectiveMax - minScale);
  const zoomPercent = Math.round(((hourHeight - minScale) / span) * 100);

  return {
    hourHeight,
    minScale,
    setScale,
    zoomIn,
    zoomOut,
    resetZoom,
    setDragging,
    bindScrollZoom,
    bindPinchZoom,
    zoomPercent,
    isMin: hourHeight <= minScale + 0.5,
    isMax: hourHeight >= effectiveMax,
    isDefault: hourHeight === SCALE_DEFAULT,
  };
}

function getShortTaskZoomScale(): number {
  const max = getEffectiveMax();
  const preferred = useTimezoneStore.getState().comfortMode ? 144 : SCALE_MAX;
  return Math.min(max, preferred);
}

export function isTimelineHotkeyBlocked(hasModifier: boolean): boolean {
  if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return true;
  if (useLibraryStore.getState().panelOpen) return true;
  if (useCalendarStore.getState().panelOpen) return true;
  if (useQuickAddStore.getState().open) return true;
  if (useTaskStore.getState().editingTaskId) return true;
  if (!hasModifier) {
    const ae = document.activeElement as HTMLElement | null;
    if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable)) {
      return true;
    }
  }
  return false;
}

/**
 * Shared timeline zoom helpers for Day and Week views: auto-zooms in when
 * creating a <= 15m block and binds keyboard shortcuts (+/-/0 and Cmd/Ctrl + +/-/0).
 */
export function useTimelineZoomActions({
  hourHeight,
  minScale,
  setScale,
  getTimelineDocTop,
  visibleDates,
  zoomCancelRef,
  enabled = true,
}: {
  hourHeight: number;
  minScale: number;
  setScale: (v: number) => void;
  getTimelineDocTop: () => number;
  visibleDates: string[];
  zoomCancelRef: MutableRefObject<(() => void) | null>;
  enabled?: boolean;
}) {
  const hourHeightRef = useRef(hourHeight);
  hourHeightRef.current = hourHeight;
  const minScaleRef = useRef(minScale);
  minScaleRef.current = minScale;
  const visibleDatesRef = useRef(visibleDates);
  visibleDatesRef.current = visibleDates;
  const hotkeyTargetRef = useRef<number | null>(null);

  const handleZoomToSlot = useCallback((time: string, duration: number, explicitTargetScale?: number) => {
    if (!enabled || (explicitTargetScale === undefined && duration > 15)) return;
    const [h, m] = time.split(':').map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return;
    const startMin = h * 60 + m;
    const targetScale = explicitTargetScale !== undefined
      ? clamp(explicitTargetScale, SCALE_MIN, getEffectiveMax())
      : getShortTaskZoomScale();
    const current = hourHeightRef.current;
    if (current >= targetScale - 0.5) return;

    zoomCancelRef.current?.();
    hotkeyTargetRef.current = targetScale;

    const stickyOffset = getScheduleTopOffset();
    const viewportH = getScheduleViewportHeight(stickyOffset);
    const timelineDocTop = getTimelineDocTop();
    const slotViewportY = timelineDocTop + ((startMin - START_HOUR * 60) / 60) * current - getTimelineScrollTop();
    const minFocalY = stickyOffset + 48;
    const maxFocalY = Math.max(minFocalY, stickyOffset + viewportH - 80);
    const focalViewportY = clamp(slotViewportY, minFocalY, maxFocalY);

    zoomCancelRef.current = animatePinchZoom({
      fromScale: current,
      toScale: targetScale,
      focalMin: startMin,
      focalViewportY,
      timelineDocTop,
      duration: 220,
      setScale,
      minScale: minScaleRef.current,
      onComplete: () => {
        zoomCancelRef.current = null;
        hotkeyTargetRef.current = null;
      },
    });
  }, [enabled, getTimelineDocTop, setScale, zoomCancelRef]);

  useEffect(() => {
    if (!enabled) return;
    const onZoomSlot = (e: Event) => {
      const detail = (e as CustomEvent<{ date?: string; time?: string; duration?: number }>).detail;
      if (!detail?.date || !detail.time || typeof detail.duration !== 'number') return;
      if (!visibleDatesRef.current.includes(detail.date)) return;
      handleZoomToSlot(detail.time, detail.duration);
    };
    window.addEventListener('timeline:zoom-slot', onZoomSlot);
    return () => window.removeEventListener('timeline:zoom-slot', onZoomSlot);
  }, [enabled, handleZoomToSlot]);

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented || e.altKey) return;
      const isZoomIn = e.key === '=' || e.key === '+';
      const isZoomOut = e.key === '-' || e.key === '_';
      const isReset = e.key === '0';
      if (!isZoomIn && !isZoomOut && !isReset) return;

      const hasModifier = e.metaKey || e.ctrlKey;
      if (isTimelineHotkeyBlocked(hasModifier)) return;

      // Capture-phase preventDefault stops browser zoom (Cmd/Ctrl + +/-/0) and global quick-add.
      e.preventDefault();

      const max = getEffectiveMax();
      const min = Math.min(max, Math.max(SCALE_MIN, minScaleRef.current));
      const current = hourHeightRef.current;
      const base = hotkeyTargetRef.current ?? current;
      const next = isReset
        ? clamp(SCALE_DEFAULT, min, max)
        : clamp(base + (isZoomIn ? HOTKEY_ZOOM_STEP : -HOTKEY_ZOOM_STEP), min, max);

      if (Math.abs(next - current) < 0.1 && Math.abs(base - next) < 0.1) return;

      zoomCancelRef.current?.();
      hotkeyTargetRef.current = next;

      const stickyOffset = getScheduleTopOffset();
      const viewportH = getScheduleViewportHeight(stickyOffset);
      const focalViewportY = stickyOffset + viewportH / 2;
      const timelineDocTop = getTimelineDocTop();
      const centerDocY = getTimelineScrollTop() + focalViewportY;
      const focalMin = START_HOUR * 60 + ((centerDocY - timelineDocTop) / current) * 60;

      zoomCancelRef.current = animatePinchZoom({
        fromScale: current,
        toScale: next,
        focalMin,
        focalViewportY,
        timelineDocTop,
        duration: 160,
        setScale,
        minScale: min,
        onComplete: () => {
          zoomCancelRef.current = null;
          hotkeyTargetRef.current = null;
        },
      });
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [enabled, getTimelineDocTop, setScale, zoomCancelRef]);

  return { handleZoomToSlot };
}
