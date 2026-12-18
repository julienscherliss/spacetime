import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTimelineDragAutoScroll, getTimelineDragScrollSpeed } from '@/lib/timelineDragAutoScroll';

describe('continuous timeline drag scrolling', () => {
  let port: HTMLDivElement;
  let column: HTMLDivElement;
  let maxScroll: number;
  let controller: ReturnType<typeof createTimelineDragAutoScroll>;
  beforeEach(() => {
    vi.useFakeTimers();
    maxScroll = 500;
    port = document.createElement('div');
    port.dataset.timelineScroll = '';
    Object.defineProperty(port, 'clientHeight', { value: 500 });
    let scroll = 0;
    Object.defineProperty(port, 'scrollTop', {
      get: () => scroll, set: value => { scroll = Math.min(maxScroll, Math.max(0, value)); },
    });
    port.getBoundingClientRect = () => new DOMRect(300, 180, 800, 500);
    column = document.createElement('div');
    column.getBoundingClientRect = () => new DOMRect(300, 180 - port.scrollTop, 800, 500 + maxScroll);
    port.append(column);
    document.body.append(port);
    controller = createTimelineDragAutoScroll();
  });
  afterEach(() => { controller.stop(); port.remove(); vi.restoreAllMocks(); vi.useRealTimers(); });

  it('continues scrolling and updating the preview without new pointer events', () => {
    const refresh = vi.fn();
    controller.update(column, 600, 665, refresh, () => true);
    vi.advanceTimersByTime(160);
    const first = port.scrollTop;
    expect(first).toBeGreaterThan(60);
    expect(refresh.mock.calls.length).toBeGreaterThan(2);
    vi.advanceTimersByTime(160);
    expect(port.scrollTop).toBeGreaterThan(first);
    controller.stop();
    const stopped = port.scrollTop;
    vi.advanceTimersByTime(160);
    expect(port.scrollTop).toBe(stopped);
  });

  it('resumes automatically when extra hours render after reaching the old bottom', () => {
    port.scrollTop = maxScroll;
    const refresh = vi.fn();
    controller.update(column, 600, 675, refresh, () => true);
    vi.advanceTimersByTime(64);
    expect(port.scrollTop).toBe(500);
    maxScroll = 650;
    vi.advanceTimersByTime(96);
    expect(port.scrollTop).toBeGreaterThan(500);
    expect(refresh).toHaveBeenCalled();
  });

  it('scrolls earlier at the upper edge, stops outside the column or on cancellation', () => {
    let active = true;
    port.scrollTop = 350;
    controller.update(column, 600, 195, () => {}, () => active);
    vi.advanceTimersByTime(100);
    expect(port.scrollTop).toBeLessThan(350);
    controller.update(null, 600, 160, () => {}, () => active); // slight overshoot
    const before = port.scrollTop;
    vi.advanceTimersByTime(48);
    expect(port.scrollTop).toBeLessThan(before);
    controller.update(null, 250, 160, () => {}, () => active);
    const stopped = port.scrollTop;
    vi.advanceTimersByTime(100);
    expect(port.scrollTop).toBe(stopped);
    controller.update(column, 600, 670, () => {}, () => active);
    active = false;
    vi.advanceTimersByTime(100);
    expect(port.scrollTop).toBe(stopped);
  });

  it('does not scroll in the middle or when the pointer moves over the sidebar', () => {
    expect(getTimelineDragScrollSpeed(column, 600, 400)).toBe(0);
    expect(getTimelineDragScrollSpeed(column, 250, 670)).toBe(0);
    expect(getTimelineDragScrollSpeed(column, 600, 670)).toBeGreaterThan(getTimelineDragScrollSpeed(column, 600, 610));
  });

  it('uses page scrolling for mobile, avoiding the sticky header and bottom bar', () => {
    port.removeAttribute('data-timeline-scroll');
    const nav = document.createElement('div');
    nav.className = 'paper-bottom-nav';
    nav.getBoundingClientRect = () => new DOMRect(0, 700, 1200, 60);
    const header = document.createElement('div');
    header.dataset.scheduleHeader = '';
    header.getBoundingClientRect = () => new DOMRect(0, 0, 1200, 100);
    document.body.append(header, nav);
    const scroll = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    try {
      controller.update(column, 600, 690, () => {}, () => true);
      vi.advanceTimersByTime(48);
      expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ top: expect.any(Number), behavior: 'auto' }));
      expect(scroll.mock.calls[0][0]).toMatchObject({top: expect.any(Number)});
      expect(port.scrollTop).toBe(0);
      expect(getTimelineDragScrollSpeed(column, 600, 100)).toBeLessThan(0);
    } finally { header.remove(); nav.remove(); }
  });
});
