import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clampTimelineDragPreviewY,
  getScheduleTopOffset,
  getScheduleViewportHeight,
  getTimelineContentTop,
  getTimelineMinScale,
  getTimelineScrollContainer,
  getTimelineScrollTop,
  isInsideTimelineViewport,
  scrollTimelineBy,
  scrollTimelineTo,
} from '@/lib/scheduleViewport';
import { animatePinchZoom } from '@/hooks/useTimeScale';
import { START_HOUR } from '@/components/TimelineColumn';

describe('independent schedule scrolling', () => {
  let port: HTMLDivElement;
  let content: HTMLDivElement;

  beforeEach(() => {
    port = document.createElement('div');
    port.dataset.timelineScroll = '';
    Object.defineProperty(port, 'clientHeight', { value: 500 });
    port.getBoundingClientRect = () => new DOMRect(300, 180, 800, 500);
    content = document.createElement('div');
    content.getBoundingClientRect = () => new DOMRect(300, 180 - port.scrollTop, 800, 1200);
    port.appendChild(content);
    document.body.appendChild(port);
  });

  afterEach(() => {
    port.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('measures the visible timeline below the pinned header, not the document', () => {
    port.scrollTop = 240;
    expect(getTimelineScrollContainer(content)).toBe(port);
    expect(getTimelineScrollTop()).toBe(240);
    expect(getTimelineContentTop(content)).toBe(180);
    expect(getScheduleTopOffset()).toBe(180);
    expect(getScheduleViewportHeight(180)).toBe(500);
    expect(getTimelineMinScale(10, content)).toBeCloseTo(48.4);
  });

  it('scrolls only the hourly timeline and rejects drops behind the header or below the viewport', () => {
    const pageScroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    scrollTimelineTo(220);
    scrollTimelineBy(30);
    expect(port.scrollTop).toBe(250);
    expect(pageScroll).not.toHaveBeenCalled();
    expect(isInsideTimelineViewport(content, 600, 179)).toBe(false);
    expect(isInsideTimelineViewport(content, 600, 181)).toBe(true);
    expect(isInsideTimelineViewport(content, 600, 681)).toBe(false);
    expect(isInsideTimelineViewport(content, 299, 400)).toBe(false);
    expect(clampTimelineDragPreviewY(600, 705)).toBe(679);
    expect(clampTimelineDragPreviewY(600, 155)).toBe(181);
    expect(clampTimelineDragPreviewY(250, 705)).toBe(705);
    expect(clampTimelineDragPreviewY(600, 800)).toBe(800);
    expect(isInsideTimelineViewport(content, 600, 705)).toBe(false); // preview only, never a drop
  });

  it('keeps the zoom focal time in the timeline rather than scrolling the page', () => {
    vi.useFakeTimers();
    const pageScroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const setScale = vi.fn();
    // Three hours after the first hour; 60px/hr and scrollTop 80 => y=280.
    port.scrollTop = 80;
    animatePinchZoom({
      fromScale: 60,
      toScale: 100,
      focalMin: (START_HOUR + 3) * 60,
      focalViewportY: 280,
      timelineDocTop: getTimelineContentTop(content),
      duration: 160,
      setScale,
    });
    vi.advanceTimersByTime(250);
    expect(setScale).toHaveBeenLastCalledWith(100);
    expect(port.scrollTop).toBeCloseTo(200);
    expect(pageScroll).not.toHaveBeenCalled();
  });

  it('preserves document scrolling when there is no desktop scrollport', () => {
    port.removeAttribute('data-timeline-scroll');
    const pageScroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    expect(getTimelineScrollContainer(content)).toBeNull();
    expect(isInsideTimelineViewport(content, 600, 50)).toBe(true);
    scrollTimelineTo(100);
    expect(pageScroll).toHaveBeenCalledWith({ top: 100, behavior: 'auto' });
    expect(port.scrollTop).toBe(0);
  });
});
