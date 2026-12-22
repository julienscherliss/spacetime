import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TimelineColumn } from '@/components/TimelineColumn';
import { InventoryDropZones } from '@/components/InventoryDropZones';
import { DayWindowPrompt } from '@/components/DayWindowPrompt';
import { SettingsPanel } from '@/components/SettingsPanel';
import { computeEffectiveTimelineWindow, isOutsideDayWindow } from '@/lib/timelineWindow';
import { useDayWindowPromptStore } from '@/store/dayWindowPromptStore';
import { useScheduledDragStore } from '@/store/scheduledDragStore';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useTimezoneStore } from '@/store/timezoneStore';

vi.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: React.PropsWithChildren) => children,
  motion: {
    div: React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement> &
      Partial<Record<'initial' | 'animate' | 'exit' | 'transition', unknown>>>(
      ({ initial, animate, exit, transition, ...props }, ref) => <div ref={ref} {...props} />),
  },
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: null } }),
      getUser: async () => ({ data: { user: null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
  },
}));

const origTasks = useTaskStore.getState();
const origTimezone = useTimezoneStore.getState();
const DATE = '2026-12-09';

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: overrides.id ?? 't-1',
    title: overrides.title ?? 'Deep work',
    date: DATE,
    time: '09:00',
    duration: 60,
    priority: 0,
    originalPriority: 0,
    type: 'one-time',
    createdAt: '2026-12-01T10:00:00.000Z',
    completed: false,
    moveCount: 0,
    subtasks: [],
    ...overrides,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-09T12:00:00Z'));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('PointerEvent', MouseEvent);
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => null });
  localStorage.removeItem('settings.showAdvanced');
  useTimezoneStore.setState({ mobilityMode: 'normal' });
  useScheduledDragStore.getState().cancel();
  useDayWindowPromptStore.getState().dismiss();
  useTaskStore.setState({
    dayStartHour: 8,
    dayEndHour: 18,
    tasks: [makeTask()],
  });
});

afterEach(() => {
  cleanup();
  useTaskStore.setState(origTasks);
  useTimezoneStore.setState(origTimezone);
  useScheduledDragStore.getState().cancel();
  useDayWindowPromptStore.getState().dismiss();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'elementFromPoint');
});

function renderTimelineHarness() {
  function Harness() {
    const tasks = useTaskStore((s) => s.tasks);
    const [settingsOpen, setSettingsOpen] = React.useState(false);
    const [focusSection, setFocusSection] = React.useState<'day-window' | null>(null);

    React.useEffect(() => {
      const openSettings = (e: Event) => {
        const detail = (e as CustomEvent<{ section?: 'day-window' }>).detail;
        setFocusSection(detail?.section ?? null);
        setSettingsOpen(true);
      };
      window.addEventListener('open-settings', openSettings);
      return () => window.removeEventListener('open-settings', openSettings);
    }, []);

    return (
      <>
        <div data-timeline-scroll>
        <TimelineColumn
          date={DATE}
          tasks={tasks.filter((t) => t.date === DATE)}
          nowMinutes={0}
          isToday={false}
          hourHeight={60}
        />
        </div>
        <InventoryDropZones />
        <DayWindowPrompt />
        <SettingsPanel
          open={settingsOpen}
          onClose={() => { setSettingsOpen(false); setFocusSection(null); }}
          focusSection={focusSection}
          onFocusHandled={() => setFocusSection(null)}
        />
      </>
    );
  }
  return render(<Harness />);
}

describe('Timeline window expansion & DayWindowPrompt', () => {
  it('computes expanded window bounds only when tasks or drags extend outside', () => {
    expect(computeEffectiveTimelineWindow(8, 18, [{ time: '09:00', duration: 60 }])).toEqual({
      startHour: 8,
      endHour: 18,
    });
    expect(computeEffectiveTimelineWindow(8, 18, [{ time: '06:30', duration: 60 }])).toEqual({
      startHour: 6,
      endHour: 18,
    });
    expect(computeEffectiveTimelineWindow(8, 18, [{ time: '17:30', duration: 60 }])).toEqual({
      startHour: 8,
      endHour: 19,
    });
    expect(isOutsideDayWindow(8 * 60, 60, 8, 18)).toBe(false);
    expect(isOutsideDayWindow(7 * 60 + 45, 30, 8, 18)).toBe(true);
    expect(isOutsideDayWindow(17 * 60 + 30, 60, 8, 18)).toBe(true);
  });

  it('opens the next hour before the dragged task reaches the bottom and holds it until drop', () => {
    const view = renderTimelineHarness();
    const column = view.container.querySelector('[data-timeline-column]') as HTMLElement;
    const block = view.container.querySelector('[data-task-block]') as HTMLElement;
    vi.spyOn(column, 'getBoundingClientRect').mockReturnValue({
      left: 0, right: 300, top: 0, bottom: 600, width: 300, height: 600, x: 0, y: 0, toJSON() {},
    });
    vi.spyOn(block, 'getBoundingClientRect').mockReturnValue({
      left: 0, right: 300, top: 60, bottom: 120, width: 300, height: 60, x: 0, y: 60, toJSON() {},
    });
    fireEvent.pointerDown(block, { clientX: 100, clientY: 60, button: 0 });
    act(() => vi.advanceTimersByTime(300));

    // 4:45 PM–5:45 PM, still 15 minutes inside the existing 6 PM end.
    fireEvent.pointerMove(window, { clientX: 100, clientY: 525 });
    expect(useScheduledDragStore.getState()).toMatchObject({ expandedEndHour: 19, currentMinutes: 1005 });
    expect(column.style.height).toBe('660px');

    // Back away without the day oscillating or changing stored preferences.
    fireEvent.pointerMove(window, { clientX: 100, clientY: 480 });
    expect(useScheduledDragStore.getState().expandedEndHour).toBe(19);
    fireEvent.pointerUp(window, { clientX: 100, clientY: 480 });
    expect(useTaskStore.getState().tasks.find(t => t.id === 't-1')?.time).toBe('16:00');
    expect(useTaskStore.getState().dayEndHour).toBe(18);
    expect(column.style.height).toBe('600px');
    expect(screen.queryByText(/Outside your/i)).not.toBeInTheDocument();
  });

  it('updates the scheduled task and commits the scrolled-to time after a stationary edge drag', () => {
    const view = renderTimelineHarness();
    const port = view.container.querySelector<HTMLElement>('[data-timeline-scroll]')!;
    const column = view.container.querySelector<HTMLElement>('[data-timeline-column]')!;
    const block = view.container.querySelector<HTMLElement>('[data-task-block]')!;
    Object.defineProperty(port, 'clientHeight', { value: 300 });
    let position = 0;
    Object.defineProperty(port, 'scrollTop', {
      get: () => position,
      set: value => { position = Math.max(0, Math.min(parseFloat(column.style.height) - 300, value)); },
    });
    vi.spyOn(port, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 300, 300));
    vi.spyOn(column, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 100 - position, 300, parseFloat(column.style.height)));
    vi.spyOn(block, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 160, 300, 60));
    fireEvent.pointerDown(block, { clientX: 100, clientY: 160, button: 0 });
    act(() => vi.advanceTimersByTime(300));
    fireEvent.pointerMove(window, { clientX: 100, clientY: 390 });
    const initial = useScheduledDragStore.getState().currentMinutes!;
    act(() => vi.advanceTimersByTime(160));
    const inside = useScheduledDragStore.getState().currentMinutes!;
    expect(port.scrollTop).toBeGreaterThan(60);
    expect(inside).toBeGreaterThan(initial + 45);
    // A slight overshoot can't freeze the preview at its previous position.
    fireEvent.pointerMove(window, { clientX: 100, clientY: 410 });
    act(() => vi.advanceTimersByTime(80));
    const final = useScheduledDragStore.getState().currentMinutes!;
    expect(final).toBeGreaterThan(inside);
    fireEvent.pointerUp(window, { clientX: 100, clientY: 399 });
    const saved = useTaskStore.getState().tasks.find(t => t.id === 't-1')?.time;
    expect(saved).toBe(`${String(Math.floor(final / 60)).padStart(2, '0')}:${String(final % 60).padStart(2, '0')}`);
    const stopped = port.scrollTop;
    act(() => vi.advanceTimersByTime(200));
    expect(port.scrollTop).toBe(stopped);
  });

  it('opens an earlier hour while the leading edge is still inside the day', () => {
    const view = renderTimelineHarness();
    const column = view.container.querySelector('[data-timeline-column]') as HTMLElement;
    const block = view.container.querySelector('[data-task-block]') as HTMLElement;
    vi.spyOn(column, 'getBoundingClientRect').mockReturnValue({
      left: 0, right: 300, top: 0, bottom: 600, width: 300, height: 600, x: 0, y: 0, toJSON() {},
    });
    vi.spyOn(block, 'getBoundingClientRect').mockReturnValue({
      left: 0, right: 300, top: 60, bottom: 120, width: 300, height: 60, x: 0, y: 60, toJSON() {},
    });
    fireEvent.pointerDown(block, { clientX: 100, clientY: 60, button: 0 });
    act(() => vi.advanceTimersByTime(300));
    fireEvent.pointerMove(window, { clientX: 100, clientY: 15 });
    expect(useScheduledDragStore.getState()).toMatchObject({ expandedStartHour: 7, currentMinutes: 495 });
    expect(column.style.height).toBe('660px');
    fireEvent.pointerUp(window, { clientX: 100, clientY: 15 });
    expect(useTaskStore.getState().tasks.find(t => t.id === 't-1')?.time).toBe('08:15');
    expect(useTaskStore.getState().dayStartHour).toBe(8);
    expect(screen.queryByText(/Outside your/i)).not.toBeInTheDocument();
  });

  it('expands timeline downward when dragged past 6 PM and opens Day & week settings on click', () => {
    const view = renderTimelineHarness();
    const column = view.container.querySelector('[data-timeline-column]') as HTMLElement;
    const block = view.container.querySelector('[data-task-block]') as HTMLElement;

    expect(column.style.height).toBe('600px'); // 8 AM - 6 PM = 10 * 60px

    vi.spyOn(column, 'getBoundingClientRect').mockReturnValue({
      left: 0, right: 300, top: 0, bottom: 600, width: 300, height: 600, x: 0, y: 0, toJSON() {},
    });
    vi.spyOn(block, 'getBoundingClientRect').mockReturnValue({
      left: 0, right: 300, top: 60, bottom: 120, width: 300, height: 60, x: 0, y: 60, toJSON() {},
    });

    fireEvent.pointerDown(block, { clientX: 100, clientY: 60, button: 0 });
    act(() => vi.advanceTimersByTime(300));

    // Drag to 6:30 PM (10.5 hours below 8 AM = 630px, well below 600px column bottom)
    // and hold >400ms to confirm the old bottom Waiting Room drop zone no longer triggers.
    fireEvent.pointerMove(window, { clientX: 100, clientY: 630 });
    expect(useScheduledDragStore.getState().expandedEndHour).toBe(20);
    expect(screen.queryByText(/WAITING ROOM/i)).not.toBeInTheDocument();
    expect(screen.getByText('SPACE')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(500));
    expect(useTaskStore.getState().tasks.find((t) => t.id === 't-1')?.inWaitingRoom).not.toBe(true);

    fireEvent.pointerUp(window, { clientX: 100, clientY: 630 });

    const updatedTask = useTaskStore.getState().tasks.find((t) => t.id === 't-1');
    expect(updatedTask?.time).toBe('18:30');
    // Column stays accommodated to 8 PM (8 AM - 8 PM = 12 * 60px = 720px)
    expect(column.style.height).toBe('720px');

    // Popup asks to change day window and opens Settings -> Day & week
    expect(screen.getByText(/Outside your 8 AM – 6 PM window/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Change day window/i }));

    expect(screen.queryByText(/Outside your 8 AM – 6 PM window/i)).not.toBeInTheDocument();
    const panel = screen.getByRole('dialog', { name: 'Day & week' });
    expect(panel.querySelector('[data-settings-section="day-window"]')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Start' })).toHaveValue('8');
  });

  it('expands timeline upward when dragged before 8 AM and does not prompt for in-bounds drops', () => {
    const view = renderTimelineHarness();
    const column = view.container.querySelector('[data-timeline-column]') as HTMLElement;
    const block = view.container.querySelector('[data-task-block]') as HTMLElement;

    vi.spyOn(column, 'getBoundingClientRect').mockReturnValue({
      left: 0, right: 300, top: 100, bottom: 700, width: 300, height: 600, x: 0, y: 100, toJSON() {},
    });
    vi.spyOn(block, 'getBoundingClientRect').mockReturnValue({
      left: 0, right: 300, top: 160, bottom: 220, width: 300, height: 60, x: 0, y: 160, toJSON() {},
    });

    // Drag inside bounds first (10:00 AM) -> no popup
    fireEvent.pointerDown(block, { clientX: 100, clientY: 160, button: 0 });
    act(() => vi.advanceTimersByTime(300));
    fireEvent.pointerMove(window, { clientX: 100, clientY: 220 });
    fireEvent.pointerUp(window, { clientX: 100, clientY: 220 });
    expect(useTaskStore.getState().tasks.find((t) => t.id === 't-1')?.time).toBe('10:00');
    expect(screen.queryByText(/Outside your/i)).not.toBeInTheDocument();

    // Now drag above 8 AM (clientY = 70 is 30px above colRect.top=100)
    fireEvent.pointerDown(block, { clientX: 100, clientY: 220, button: 0 });
    act(() => vi.advanceTimersByTime(300));
    fireEvent.pointerMove(window, { clientX: 100, clientY: 70 });
    expect(useScheduledDragStore.getState().expandedStartHour).toBe(7);

    fireEvent.pointerUp(window, { clientX: 100, clientY: 70 });
    expect(useTaskStore.getState().tasks.find((t) => t.id === 't-1')?.time).toBe('07:00');
    expect(column.style.height).toBe('660px'); // 7 AM - 6 PM = 11 * 60px
    expect(screen.getByText(/Outside your 8 AM – 6 PM window/i)).toBeInTheDocument();
  });
});


describe('Day window reminder expiry', () => {
  it('dismisses after five seconds without changing the scheduled task or day window', () => {
    render(<DayWindowPrompt />);
    const tasks = useTaskStore.getState().tasks;
    act(() => useDayWindowPromptStore.getState().notifyIfOutsideDayWindow(19 * 60, 30));

    act(() => vi.advanceTimersByTime(4999));
    expect(screen.getByRole('region', { name: 'Day window adjustment' })).toBeInTheDocument();

    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByRole('region', { name: 'Day window adjustment' })).not.toBeInTheDocument();
    expect(useTaskStore.getState().tasks).toBe(tasks);
    expect(useTaskStore.getState()).toMatchObject({ dayStartHour: 8, dayEndHour: 18 });
  });

  it('gives each new reminder a fresh five seconds', () => {
    render(<DayWindowPrompt />);
    act(() => useDayWindowPromptStore.getState().notifyIfOutsideDayWindow(19 * 60, 30));
    act(() => vi.advanceTimersByTime(4000));
    act(() => useDayWindowPromptStore.getState().notifyIfOutsideDayWindow(7 * 60, 30));
    act(() => vi.advanceTimersByTime(4999));
    expect(screen.getByRole('region', { name: 'Day window adjustment' })).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByRole('region', { name: 'Day window adjustment' })).not.toBeInTheDocument();
  });

  it('allows keyboard users to finish interacting before dismissing', () => {
    render(<DayWindowPrompt />);
    act(() => useDayWindowPromptStore.getState().notifyIfOutsideDayWindow(19 * 60, 30));
    const button = screen.getByRole('button', { name: 'Change day window' });
    act(() => button.focus());
    act(() => vi.advanceTimersByTime(6000));
    expect(button).toBeInTheDocument();
    act(() => button.blur());
    act(() => vi.advanceTimersByTime(5000));
    expect(button).not.toBeInTheDocument();
  });
});
