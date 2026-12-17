import { act, renderHook } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { getTimelineMinScale } from '@/lib/scheduleViewport';
import { SCALE_MIN, SCALE_DEFAULT, SCALE_MAX, HOTKEY_ZOOM_STEP, useTimeScale, useTimelineZoomActions } from '@/hooks/useTimeScale';

describe('timeline zoom-out fill-page bounds', () => {
  const originalInnerHeight = window.innerHeight;
  const originalInnerWidth = window.innerWidth;

  beforeEach(() => {
    localStorage.clear();
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true, writable: true });
    Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true, writable: true });
  });

  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', { value: originalInnerWidth, configurable: true, writable: true });
    Object.defineProperty(window, 'innerHeight', { value: originalInnerHeight, configurable: true, writable: true });
  });

  it('computes a page-fill min scale above SCALE_MIN when fewer hours would leave empty space', () => {
    const scrollEl = document.createElement('div');
    scrollEl.getBoundingClientRect = () => ({ top: 184, height: 400 } as DOMRect);

    // 10 visible hours inside 900 - 184 - 16 = 700px -> 70 px/hr
    expect(getTimelineMinScale(10, scrollEl, SCALE_MAX)).toBeCloseTo(70, 5);
    // Small viewport keeps SCALE_MIN floor
    Object.defineProperty(window, 'innerHeight', { value: 420, configurable: true, writable: true });
    expect(getTimelineMinScale(15, scrollEl, SCALE_MAX)).toBe(SCALE_MIN);
    // Tiny hour count never exceeds maxScale
    Object.defineProperty(window, 'innerHeight', { value: 1200, configurable: true, writable: true });
    expect(getTimelineMinScale(2, scrollEl, SCALE_MAX)).toBe(SCALE_MAX);
  });

  it('prevents zoomOut, setScale, resetZoom, and wheel zoom from zooming out past minScale', () => {
    localStorage.setItem('do-timescale-week', String(SCALE_MIN));
    const scrollEl = document.createElement('div');
    scrollEl.getBoundingClientRect = () => ({ top: 184, height: 500 } as DOMRect);
    const getMin = () => getTimelineMinScale(10, scrollEl, SCALE_MAX); // 70

    const { result } = renderHook(() => useTimeScale('week', getMin));
    expect(result.current.minScale).toBeCloseTo(70, 5);
    expect(result.current.hourHeight).toBeCloseTo(70, 5);
    expect(result.current.isMin).toBe(true);

    act(() => result.current.setScale(32));
    expect(result.current.hourHeight).toBeCloseTo(70, 5);

    act(() => result.current.setScale(95));
    expect(result.current.hourHeight).toBe(95);

    const container = document.createElement('div');
    let cleanup: (() => void) | undefined;
    act(() => {
      cleanup = result.current.bindScrollZoom(container);
    });
    act(() => {
      container.dispatchEvent(new WheelEvent('wheel', { deltaY: 500, ctrlKey: true, cancelable: true }));
    });
    expect(result.current.hourHeight).toBeCloseTo(70, 5);

    act(() => result.current.zoomOut());
    expect(result.current.hourHeight).toBeCloseTo(70, 5);

    act(() => result.current.resetZoom());
    expect(result.current.hourHeight).toBeCloseTo(70, 5);

    // Growing window raises minScale and clamps automatically
    Object.defineProperty(window, 'innerHeight', { value: 1000, configurable: true, writable: true });
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(result.current.hourHeight).toBeCloseTo(80, 5);
    cleanup?.();
  });

  it('supports keyboard zoom in/out/reset hotkeys and zooms immediately for 15-minute tasks', () => {
    vi.useFakeTimers();
    const scrollSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    try {
      const cancelRef = { current: null as (() => void) | null };
      const { result } = renderHook(() => {
        const scale = useTimeScale('day');
        const actions = useTimelineZoomActions({
          hourHeight: scale.hourHeight,
          minScale: scale.minScale,
          setScale: scale.setScale,
          getTimelineDocTop: () => 0,
          visibleDates: ['2026-12-16'],
          zoomCancelRef: cancelRef,
        });
        return { ...scale, ...actions };
      });

      expect(result.current.hourHeight).toBe(SCALE_DEFAULT);

      // Zoom in with '='
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '=', cancelable: true }));
        vi.advanceTimersByTime(250);
      });
      expect(result.current.hourHeight).toBeCloseTo(SCALE_DEFAULT + HOTKEY_ZOOM_STEP, 3);

      // Zoom out with Cmd+'-'
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '-', metaKey: true, cancelable: true }));
        vi.advanceTimersByTime(250);
      });
      expect(result.current.hourHeight).toBeCloseTo(SCALE_DEFAULT, 3);

      // Bare keys inside an input should not zoom
      const input = document.createElement('input');
      document.body.appendChild(input);
      input.focus();
      act(() => {
        const ev = new KeyboardEvent('keydown', { key: '=', cancelable: true });
        window.dispatchEvent(ev);
        expect(ev.defaultPrevented).toBe(false);
        vi.advanceTimersByTime(250);
      });
      expect(result.current.hourHeight).toBeCloseTo(SCALE_DEFAULT, 3);
      document.body.removeChild(input);

      // Reset with '0' after zooming out
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '-', cancelable: true }));
        vi.advanceTimersByTime(250);
      });
      expect(result.current.hourHeight).toBeCloseTo(SCALE_DEFAULT - HOTKEY_ZOOM_STEP, 3);
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '0', cancelable: true }));
        vi.advanceTimersByTime(250);
      });
      expect(result.current.hourHeight).toBeCloseTo(SCALE_DEFAULT, 3);

      // 15-minute task creation event immediately zooms in on matching visible date
      act(() => {
        window.dispatchEvent(new CustomEvent('timeline:zoom-slot', { detail: { date: '2026-12-16', time: '09:00', duration: 15 } }));
        vi.advanceTimersByTime(300);
      });
      expect(result.current.hourHeight).toBeCloseTo(SCALE_MAX, 3);
    } finally {
      cancelHooksSafe();
      scrollSpy.mockRestore();
      vi.useRealTimers();
    }
  });
});

function cancelHooksSafe() {
  // no-op placeholder for symmetry
}
