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
  AnimatePresence: ({ children }: any) => children,
  motion: {
    div: React.forwardRef<HTMLDivElement, any>(({ initial, animate, exit, transition, ...props }, ref) => <div ref={ref} {...props} />),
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
  delete (document as any).elementFromPoint;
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
        <TimelineColumn
          date={DATE}
          tasks={tasks.filter((t) => t.date === DATE)}
          nowMinutes={0}
          isToday={false}
          hourHeight={60}
        />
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

  it('expands timeline downward when dragged past 6 PM and opens Advanced Settings Day window on click', () => {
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
    expect(screen.getByText('LIBRARY')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(500));
    expect(useTaskStore.getState().tasks.find((t) => t.id === 't-1')?.inWaitingRoom).not.toBe(true);

    fireEvent.pointerUp(window, { clientX: 100, clientY: 630 });

    const updatedTask = useTaskStore.getState().tasks.find((t) => t.id === 't-1');
    expect(updatedTask?.time).toBe('18:30');
    // Column stays accommodated to 8 PM (8 AM - 8 PM = 12 * 60px = 720px)
    expect(column.style.height).toBe('720px');

    // Popup asks to change day window and opens Settings -> Advanced -> Day window
    expect(screen.getByText(/Outside your 8 AM – 6 PM window/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Change day window/i }));

    expect(screen.queryByText(/Outside your 8 AM – 6 PM window/i)).not.toBeInTheDocument();
    const dayWindowSection = view.container.querySelector('[data-settings-section="day-window"]');
    expect(dayWindowSection).toBeInTheDocument();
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
