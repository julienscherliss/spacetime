import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WeekBudgets } from '@/components/WeekBudgets';
import { TimelineColumn } from '@/components/TimelineColumn';
import { scheduleLibraryItem } from '@/lib/scheduleLibraryItem';
import { useBudgetPulseStore } from '@/store/budgetPulseStore';
import { useGoalsStore } from '@/store/goalsStore';
import { useLibraryDragStore } from '@/store/libraryDragStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useScheduledDragStore } from '@/store/scheduledDragStore';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useTimezoneStore } from '@/store/timezoneStore';

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
  },
}));

const WEEK_START = '2026-12-07';
const WED = '2026-12-09';
const NEXT_MON = '2026-12-14';
const origTasks = useTaskStore.getState();
const origLibrary = useLibraryStore.getState();
const origTimezone = useTimezoneStore.getState();

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: overrides.id ?? 't-1',
    title: overrides.title ?? 'Prep gear',
    date: overrides.date ?? WED,
    time: '09:00',
    duration: 30,
    priority: 0,
    originalPriority: 0,
    type: 'one-time',
    category: 'studio',
    createdAt: '2026-12-07T08:00:00Z',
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
  useTimezoneStore.setState({ timezone: 'America/Los_Angeles', mobilityMode: 'normal', showCompletedTasks: true });
  useBudgetPulseStore.getState().setPreviewPulse(null);
  useLibraryDragStore.getState().end();
  useScheduledDragStore.getState().cancel();
  useGoalsStore.setState({ goals: [], lastCelebrated: {} });
  useLibraryStore.setState({ categories: [{ value: 'studio', label: 'Studio' }], items: [] });
  useTaskStore.setState({ tasks: [], dayStartHour: 8, dayEndHour: 18, routinesEnabled: true });
});

afterEach(() => {
  cleanup();
  useBudgetPulseStore.getState().setPreviewPulse(null);
  useLibraryDragStore.getState().end();
  useScheduledDragStore.getState().cancel();
  useGoalsStore.setState({ goals: [], lastCelebrated: {} });
  useLibraryStore.setState(origLibrary);
  useTaskStore.setState(origTasks);
  useTimezoneStore.setState(origTimezone);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (document as any).elementFromPoint;
});

describe('Weekly budgets overage styling and drag pulse', () => {
  it('renders progress line orange when weekly limit is overscheduled', () => {
    useGoalsStore.getState().addGoal({
      tag: 'studio',
      mode: 'limit',
      metric: 'scheduled-minutes',
      period: 'weekly',
      target: 60,
    });
    useTaskStore.setState({
      tasks: [makeTask({ id: 'studio-over', duration: 180 })],
    });

    const view = render(<WeekBudgets weekStart={WEEK_START} />);
    expect(screen.getByText('2h over')).toBeInTheDocument();

    const fill = view.container.querySelector('[data-over-limit="true"]') as HTMLElement | null;
    expect(fill).not.toBeNull();
    expect(fill?.style.backgroundColor).toContain('var(--paper-now');
  });

  it('pulses during placement, stops immediately on drop, and resumes pulsing when dragged again while over budget', () => {
    useGoalsStore.getState().addGoal({
      tag: 'studio',
      mode: 'limit',
      metric: 'scheduled-minutes',
      period: 'weekly',
      target: 60,
    });
    useTaskStore.setState({
      tasks: [
        makeTask({ id: 'studio-ext', date: NEXT_MON, duration: 90, title: 'Acoustic panels' }),
      ],
    });

    function Harness() {
      const tasks = useTaskStore((s) => s.tasks);
      return (
        <>
          <WeekBudgets weekStart={WEEK_START} />
          <TimelineColumn
            date={WED}
            tasks={tasks.filter((t) => t.date === WED)}
            nowMinutes={0}
            isToday={false}
            hourHeight={60}
          />
        </>
      );
    }

    const view = render(<Harness />);
    const col = view.container.querySelector('[data-timeline-column]') as HTMLElement;
    vi.spyOn(col, 'getBoundingClientRect').mockReturnValue({
      left: 0, right: 300, top: 0, bottom: 600, width: 300, height: 600, x: 0, y: 0, toJSON() {},
    });

    // Drag the 90m studio task from next week onto Wednesday (over 60m limit)
    act(() => {
      useScheduledDragStore.getState().startDrag({
        taskId: 'studio-ext',
        sourceDate: NEXT_MON,
        originalTime: '09:00',
        duration: 90,
        grabOffsetY: 0,
      });
      useScheduledDragStore.getState().activate();
      useScheduledDragStore.getState().updatePosition(10 * 60);
      useScheduledDragStore.getState().setTargetDate(WED);
    });

    expect(screen.getByText('Weekly budgets')).toHaveAttribute('data-budget-title-pulse', 'active');
    expect(view.container.querySelector('[data-budget-line-pulse="active"]')).not.toBeNull();
    expect(view.container.querySelector('[data-budget-block-pulse="active"]')).not.toBeNull();

    // Release -> stops pulsing immediately while keeping budget line solid orange
    fireEvent.pointerUp(window);

    expect(useTaskStore.getState().tasks.find((t) => t.id === 'studio-ext')?.date).toBe(WED);
    expect(screen.getByText('Weekly budgets')).not.toHaveAttribute('data-budget-title-pulse');
    expect(view.container.querySelector('[data-budget-line-pulse]')).toBeNull();
    expect(view.container.querySelector('[data-budget-block-pulse]')).toBeNull();
    expect(view.container.querySelector('[data-over-limit="true"]')).not.toBeNull();

    // Start dragging that task again in the same week -> still over budget, so pulsing resumes
    act(() => {
      useScheduledDragStore.getState().startDrag({
        taskId: 'studio-ext',
        sourceDate: WED,
        originalTime: '10:00',
        duration: 90,
        grabOffsetY: 0,
      });
      useScheduledDragStore.getState().activate();
      useScheduledDragStore.getState().updatePosition(12 * 60);
      useScheduledDragStore.getState().setTargetDate(WED);
    });

    expect(screen.getByText('Weekly budgets')).toHaveAttribute('data-budget-title-pulse', 'active');
    expect(view.container.querySelector('[data-budget-line-pulse="active"]')).not.toBeNull();
    expect(view.container.querySelector('[data-budget-block-pulse="active"]')).not.toBeNull();

    fireEvent.pointerUp(window);
    expect(screen.getByText('Weekly budgets')).not.toHaveAttribute('data-budget-title-pulse');
    expect(view.container.querySelector('[data-budget-block-pulse]')).toBeNull();
  });

  it('pulses during Library drag over a week column and stops on drop', () => {
    useGoalsStore.getState().addGoal({
      tag: 'studio',
      mode: 'limit',
      metric: 'scheduled-minutes',
      period: 'weekly',
      target: 60,
    });
    useLibraryStore.setState({
      categories: [{ value: 'studio', label: 'Studio' }],
      items: [{
        id: 'lib-1',
        title: 'Soundproof wall',
        defaultDuration: 120,
        note: '',
        category: 'studio',
        isUrgent: false,
        isImportant: false,
        dueDate: null,
        subtasks: [],
        createdAt: '2026-12-07T08:00:00Z',
      }],
    });

    function Harness() {
      const tasks = useTaskStore((s) => s.tasks);
      return (
        <>
          <WeekBudgets weekStart={WEEK_START} />
          <TimelineColumn
            date={WED}
            tasks={tasks.filter((t) => t.date === WED)}
            nowMinutes={0}
            isToday={false}
            hourHeight={60}
          />
        </>
      );
    }

    const view = render(<Harness />);
    const col = view.container.querySelector('[data-timeline-column]') as HTMLElement;
    vi.spyOn(col, 'getBoundingClientRect').mockReturnValue({
      left: 0, right: 300, top: 0, bottom: 600, width: 300, height: 600, x: 0, y: 0, toJSON() {},
    });

    act(() => {
      useLibraryDragStore.getState().start({
        id: 'lib-1',
        title: 'Soundproof wall',
        duration: 120,
        category: 'studio',
      }, 100, 120);
      useLibraryDragStore.getState().move(100, 120, true, WED);
    });

    expect(screen.getByText('Weekly budgets')).toHaveAttribute('data-budget-title-pulse', 'active');
    expect(view.container.querySelector('[data-budget-block-pulse="active"]')).not.toBeNull();

    act(() => {
      useLibraryDragStore.getState().end();
      scheduleLibraryItem('lib-1', WED, '10:00', 120);
    });

    expect(screen.getByText('Weekly budgets')).not.toHaveAttribute('data-budget-title-pulse');
    expect(view.container.querySelector('[data-budget-block-pulse]')).toBeNull();
    expect(view.container.querySelector('[data-over-limit="true"]')).not.toBeNull();
  });
});
