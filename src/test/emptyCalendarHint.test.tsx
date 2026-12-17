import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DayView } from '@/components/DayView';
import { WeekView } from '@/components/WeekView';
import { useTaskStore } from '@/store/taskStore';
import { useTimezoneStore } from '@/store/timezoneStore';
import { useQuickAddStore } from '@/store/quickAddStore';
import { useLibraryStore } from '@/store/libraryStore';
import { EMPTY_HINT_MAX_AGE_MS, getOrInitFirstSeenAt, isWithinFirstFewDays } from '@/lib/emptyCalendarHint';

let mockIsMobile = false;

vi.mock('@/hooks/use-mobile', () => ({
  useIsMobile: () => mockIsMobile,
}));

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
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
  },
}));

const origTasks = useTaskStore.getState();
const origTimezone = useTimezoneStore.getState();
const DATE = '2026-12-09';

beforeEach(() => {
  mockIsMobile = false;
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-09T12:00:00Z'));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  localStorage.clear();
  useTimezoneStore.setState({ timezone: 'America/Los_Angeles', showCompletedTasks: true });
  useLibraryStore.setState({ items: [], categories: [] });
  useQuickAddStore.setState({ open: false, initialText: '' });
  useTaskStore.setState({
    tasks: [],
    currentDate: DATE,
    navigateToDate: null,
    dayStartHour: 8,
    dayEndHour: 18,
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  useTaskStore.setState(origTasks);
  useTimezoneStore.setState(origTimezone);
  useQuickAddStore.setState({ open: false, initialText: '' });
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Empty calendar onboarding hint', () => {
  it('shows desktop hint when WeekView is empty for a new user and vanishes when a task is scheduled', () => {
    render(<WeekView />);
    act(() => vi.advanceTimersByTime(850));

    const hint = screen.getByText('Start typing or drag anywhere to add a task');
    expect(hint).toBeInTheDocument();
    expect(hint.closest('[aria-hidden="true"]')).toHaveClass('pointer-events-none');

    act(() => {
      useTaskStore.getState().addTask({
        title: 'Write brief',
        date: DATE,
        time: '10:00',
        duration: 60,
        priority: 0,
        type: 'one-time',
      });
    });

    expect(screen.queryByText('Start typing or drag anywhere to add a task')).not.toBeInTheDocument();
  });

  it('shows mobile copy in DayView and fades out immediately on pointer interaction or typing', () => {
    mockIsMobile = true;
    const firstRender = render(<DayView />);
    act(() => vi.advanceTimersByTime(850));

    expect(screen.getByText('Tap anywhere to add a task')).toBeInTheDocument();

    // Pressing on the timeline column dismisses immediately
    const col = document.querySelector('[data-timeline-column]')!;
    fireEvent.pointerDown(col);
    expect(screen.queryByText('Tap anywhere to add a task')).not.toBeInTheDocument();

    // Re-mount cleanly and verify printable keydown also dismisses immediately
    firstRender.unmount();
    mockIsMobile = false;
    render(<DayView />);
    act(() => vi.advanceTimersByTime(850));
    expect(screen.getByText('Start typing or drag anywhere to add a task')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'c' });
    expect(screen.queryByText('Start typing or drag anywhere to add a task')).not.toBeInTheDocument();
  });

  it('only shows during the first few days and before 5 created/completed tasks', () => {
    const startMs = Date.now();
    expect(getOrInitFirstSeenAt(startMs)).toBe(startMs);
    expect(isWithinFirstFewDays([], DATE, startMs)).toBe(true);

    // After 4+ days, empty calendar stays clean
    expect(isWithinFirstFewDays([], DATE, startMs + EMPTY_HINT_MAX_AGE_MS + 1000)).toBe(false);

    // With 5+ tasks created, empty calendar stays clean even on day 1
    localStorage.setItem('spacetime_entry_count', '5');
    expect(isWithinFirstFewDays([], DATE, startMs)).toBe(false);
  });
});
