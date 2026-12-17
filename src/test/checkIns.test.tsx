import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { chooseCheckInActions } from '@/lib/checkIns/chooseActions';
import { executeCheckInAction } from '@/lib/checkIns/actions';
import {
  CHECK_IN_POLICY,
  createEmptyTaskHistory,
  DEFAULT_CHECK_IN_CAPABILITIES,
  getThresholdForCheckInIndex,
} from '@/lib/checkIns/policy';
import type { CheckInContext } from '@/lib/checkIns/types';
import { CheckInPrompt } from '@/components/CheckInPrompt';
import { ArchivePanel } from '@/components/ArchivePanel';
import { TaskEditPanel } from '@/components/TaskEditPanel';
import { TimelineTaskBlock } from '@/components/TimelineTaskBlock';
import { useCheckInsStore } from '@/store/checkInsStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useTimezoneStore } from '@/store/timezoneStore';
import { useColorSchemeStore } from '@/store/colorSchemeStore';
import { isCompletedArchiveTask, shouldShowScheduledTask } from '@/utils/taskVisibility';
import { applyCheckInsScenario, CHECK_IN_SAMPLE_SCENARIOS } from '@/sample/CheckInsSample';
import { clearHistory, undo } from '@/lib/undoHistory';

vi.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: any) => children,
  useReducedMotion: () => true,
  motion: {
    div: React.forwardRef<HTMLDivElement, any>(({ initial, animate, exit, transition, ...props }, ref) => <div ref={ref} {...props} />),
    span: ({ initial, animate, exit, transition, ...props }: any) => <span {...props} />,
  },
}));

vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: {
  getSession: async () => ({ data: { session: null } }),
  onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
} } }));

const origTasks = useTaskStore.getState();
const origLibrary = useLibraryStore.getState();
const origTimezone = useTimezoneStore.getState();

function makeTask(overrides: Partial<Task> = {}): Task {
  const id = overrides.id ?? 'task-1';
  return {
    id,
    logicalTaskId: overrides.logicalTaskId ?? id,
    title: 'Set up website',
    date: '2026-12-08',
    time: '10:00',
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
  vi.setSystemTime(new Date(2026, 11, 9, 11, 0, 0));
  useTimezoneStore.setState({
    timezone: 'America/Los_Angeles',
    mobilityMode: 'normal',
    checkInsRollout: true,
    checkInsEnabled: true,
    checkInThreshold: 3,
    checkInsMigratedFromMobility: true,
  });
  useCheckInsStore.getState().resetAllCheckIns();
  useLibraryStore.setState({ items: [], categories: [{ value: 'studio', label: 'Studio' }] });
  useTaskStore.setState({
    tasks: [makeTask()],
    routinesEnabled: true,
    viewMode: 'week',
    currentDate: '2026-12-09',
    editingTaskId: null,
  });
  clearHistory();
});

afterEach(() => {
  cleanup();
  useCheckInsStore.getState().resetAllCheckIns();
  useTaskStore.setState(origTasks);
  useLibraryStore.setState(origLibrary);
  useTimezoneStore.setState(origTimezone);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Task check-ins cadence, movement & policy', () => {
  it('computes cadence N, N+2, N+5, then +5 and migrates legacy mobility preference safely', () => {
    expect([0, 1, 2, 3, 4].map((i) => getThresholdForCheckInIndex(3, i))).toEqual([3, 5, 8, 13, 18]);
    expect([0, 1, 2, 3].map((i) => getThresholdForCheckInIndex(2, i))).toEqual([2, 4, 7, 12]);
    expect([0, 1, 2, 3].map((i) => getThresholdForCheckInIndex(5, i))).toEqual([5, 7, 10, 15]);

    useTimezoneStore.setState({ mobilityMode: 'disabled', checkInsRollout: false, checkInsMigratedFromMobility: false });
    useTimezoneStore.getState().setCheckInsRollout(true);
    expect(useTimezoneStore.getState().checkInsEnabled).toBe(false);
    expect(useTimezoneStore.getState().mobilityMode).toBe('disabled');
  });

  it('stays silent on moves 1 & 2, surfaces on 3 with no priority escalation, respects daily cooldown, mute & undo', () => {
    const store = useTaskStore.getState();

    // Move 1 (Dec 8 -> Dec 9): silent, priority unchanged
    store.moveTask('task-1', '2026-12-09', '10:00', undefined, { actionId: 'a1' });
    expect(useCheckInsStore.getState().activePrompt).toBeNull();
    expect(useTaskStore.getState().tasks[0].priority).toBe(0);

    // Move 2 (Dec 9 -> Dec 10): still silent
    store.moveTask('task-1', '2026-12-10', '10:00', undefined, { actionId: 'a2' });
    expect(useCheckInsStore.getState().activePrompt).toBeNull();

    // Replayed actionId a2 does not advance count
    store.moveTask('task-1', '2026-12-11', '10:00', undefined, { actionId: 'a2' });
    expect(useCheckInsStore.getState().activePrompt).toBeNull();

    // Same-day reorder & earlier date move do not count
    store.reorderTask('task-1', '14:00');
    store.moveTask('task-1', '2026-12-09', '10:00', undefined, { actionId: 'a-earlier' });
    expect(useCheckInsStore.getState().activePrompt).toBeNull();

    // Move 3 (Dec 9 -> Thu Dec 10): triggers prompt with resolved destination & keeps priority at 0
    store.moveTask('task-1', '2026-12-10', '10:00', undefined, { actionId: 'a3' });
    const prompt3 = useCheckInsStore.getState().activePrompt;
    expect(prompt3).not.toBeNull();
    expect(prompt3!.recommendation.quietNote).toBe('Moved 3 times');
    expect(prompt3!.recommendation.actions.map((a) => a.label)).toEqual([
      'Keep Thursday at 10 am',
      'Choose a first step',
      'Return to Library',
    ]);
    expect(useTaskStore.getState().tasks[0].priority).toBe(0);

    // Same-day cooldown: dismissing and moving 2 more times on Dec 9 does not re-open today
    useCheckInsStore.getState().completePromptWithOutcome('task-1', 'keep', 'kept');
    useTaskStore.getState().moveTask('task-1', '2026-12-11', '10:00', undefined, { actionId: 'a4' });
    useTaskStore.getState().moveTask('task-1', '2026-12-12', '10:00', undefined, { actionId: 'a5' });
    expect(useCheckInsStore.getState().activePrompt).toBeNull();

    // Next local day: moving again surfaces the deferred threshold check-in without losing cadence
    vi.setSystemTime(new Date(2026, 11, 10, 9, 0, 0));
    useTaskStore.getState().moveTask('task-1', '2026-12-13', '10:00', undefined, { actionId: 'a6' });
    expect(useCheckInsStore.getState().activePrompt).not.toBeNull();

    // Undo reverses move & check-in cycle count
    undo();
    expect(useCheckInsStore.getState().activePrompt).toBeNull();
    expect(useCheckInsStore.getState().historyByLogicalId['task-1'].cycleCount).toBe(5);

    // Per-task mute suppresses prompts until re-enabled
    useCheckInsStore.getState().setMuted('task-1', true);
    vi.setSystemTime(new Date(2026, 11, 12, 9, 0, 0));
    useTaskStore.getState().moveTask('task-1', '2026-12-15', '10:00', undefined, { actionId: 'a7' });
    expect(useCheckInsStore.getState().activePrompt).toBeNull();
  });

  it('excludes recurring/linked/group/Limbo tasks and initial placement from inventory', () => {
    useTaskStore.setState({
      tasks: [
        makeTask({ id: 'group-child', groupId: 'g1', date: '2026-12-08' }),
        makeTask({ id: 'recur', type: 'recurring', recurrence: { type: 'daily' }, date: '2026-12-08' }),
        makeTask({ id: 'limbo', inWaitingRoom: true, date: '2026-12-08' }),
      ],
    });
    useCheckInsStore.getState().seedTaskHistory('group-child', { cycleCount: 2 });
    useCheckInsStore.getState().seedTaskHistory('recur', { cycleCount: 2 });
    useCheckInsStore.getState().seedTaskHistory('limbo', { cycleCount: 2 });

    useTaskStore.getState().moveTask('group-child', '2026-12-10', '10:00');
    useTaskStore.getState().moveTask('recur', '2026-12-10', '10:00');
    useTaskStore.getState().moveTask('limbo', '2026-12-10', '10:00', undefined, { isPlacementFromInventory: true });
    expect(useCheckInsStore.getState().activePrompt).toBeNull();
  });
});

describe('chooseCheckInActions ranking acceptance table & guardrails', () => {
  const baseCtx = (overrides: Partial<CheckInContext>): CheckInContext => ({
    taskId: 't1',
    logicalTaskId: 't1',
    title: 'Set up website',
    fromDate: '2026-12-08',
    destinationDate: '2026-12-10',
    destinationTime: '10:00',
    todayDate: '2026-12-09',
    timezone: 'America/Los_Angeles',
    durationMinutes: 60,
    dueDate: null,
    postponementsInCycle: 3,
    lifetimeMoveCount: 3,
    openSubtasks: [],
    dueDaysFromToday: null,
    crossingWeeks: false,
    slotSupportsSplit: true,
    ...overrides,
  });

  it('matches all five handoff acceptance examples', () => {
    // 1. Third postponement, 60m, no due date
    const ex1 = chooseCheckInActions(
      baseCtx({ postponementsInCycle: 3, durationMinutes: 60 }),
      createEmptyTaskHistory(),
      DEFAULT_CHECK_IN_CAPABILITIES,
    );
    expect(ex1.quietNote).toBe('Moved 3 times');
    expect(ex1.actions.map((a) => a.label)).toEqual([
      'Keep Thursday at 10 am',
      'Choose a first step',
      'Return to Library',
    ]);

    // 2. Fifth, both prior suggestions skipped, no deadline
    const ex2 = chooseCheckInActions(
      baseCtx({
        destinationDate: '2026-12-11',
        destinationTime: '14:00',
        postponementsInCycle: 5,
        crossingWeeks: true,
      }),
      {
        ...createEmptyTaskHistory(),
        checkInIndex: 1,
        lastOfferedActionIds: ['choose_first_step', 'return_to_library'],
        consecutiveSkips: { choose_first_step: 2, return_to_library: 2 },
        deprioritizedUntilIndex: { choose_first_step: 3, return_to_library: 3 },
      },
      DEFAULT_CHECK_IN_CAPABILITIES,
    );
    expect(ex2.quietNote).toBe('Moved 5 times');
    expect(ex2.actions.map((a) => a.label)).toEqual([
      'Keep Friday at 2 pm',
      'Library · Due in a week',
      'Start with 15 minutes',
    ]);

    // 3. Eighth, short task deferred before, no deadline
    const ex3 = chooseCheckInActions(
      baseCtx({
        destinationDate: '2026-12-14',
        destinationTime: '09:00',
        durationMinutes: 15,
        postponementsInCycle: 8,
        crossingWeeks: true,
      }),
      {
        ...createEmptyTaskHistory(),
        checkInIndex: 2,
        previouslyDeferred: true,
      },
      DEFAULT_CHECK_IN_CAPABILITIES,
    );
    expect(ex3.quietNote).toBe('Moved 8 times');
    expect(ex3.actions.map((a) => a.label)).toEqual([
      'Keep Monday at 9 am',
      'Library · Due in a month',
      'Archive task',
    ]);

    // 4. Overdue, with an unfinished subtask
    const ex4 = chooseCheckInActions(
      baseCtx({
        dueDate: '2026-12-08',
        dueDaysFromToday: -1,
        openSubtasks: [{ id: 's1', title: 'Sync timeline & LUTs' }],
      }),
      createEmptyTaskHistory(),
      DEFAULT_CHECK_IN_CAPABILITIES,
    );
    expect(ex4.quietNote).toBe('Due yesterday');
    expect(ex4.actions.map((a) => a.label)).toEqual([
      'Keep Thursday at 10 am',
      'Schedule next step',
      'Change due date',
    ]);

    // 5. Deadline repeatedly passed, task no longer scheduled soon
    const ex5 = chooseCheckInActions(
      baseCtx({
        destinationDate: '2026-12-11',
        destinationTime: '14:00',
        dueDate: '2026-12-04',
        dueDaysFromToday: -5,
        postponementsInCycle: 5,
      }),
      { ...createEmptyTaskHistory(), checkInIndex: 1, overdueCheckIns: 1 },
      DEFAULT_CHECK_IN_CAPABILITIES,
    );
    expect(ex5.quietNote).toBe('Due 5 days ago');
    expect(ex5.actions.map((a) => a.label)).toEqual([
      'Keep Friday at 2 pm',
      'Change due date',
      'Library · Remove due date',
    ]);
  });

  it('includes explicit date when weekday is >= 7 days out and suppresses check-in when zero safe alternatives exist', () => {
    const far = chooseCheckInActions(
      baseCtx({ destinationDate: '2026-12-17', todayDate: '2026-12-09' }),
      createEmptyTaskHistory(),
      DEFAULT_CHECK_IN_CAPABILITIES,
    );
    expect(far.actions[0].label).toBe('Keep Thu, Dec 17 at 10 am');

    const emptyCaps = chooseCheckInActions(
      baseCtx({}),
      createEmptyTaskHistory(),
      { returnToLibrary: false, revisit: false, firstStep: false, archive: false, changeDueDate: false },
    );
    expect(emptyCaps.actions).toEqual([]);
  });
});

describe('Action contracts, First Step 60->15+45, Later, Archive & UI', () => {
  it('executes 60 -> 15 scheduled step + 45 Library parent, completes step, restores unfinished step, handles failed save', () => {
    useTaskStore.setState({
      tasks: [
        makeTask({
          id: 't-web',
          title: 'Set up website',
          date: '2026-12-09',
          time: '10:00',
          duration: 60,
          dueDate: '2026-12-20',
          description: 'Launch portfolio.',
          category: 'studio',
          moveCount: 3,
        }),
      ],
    });
    useCheckInsStore.getState().seedTaskHistory('t-web', { cycleCount: 2 });
    useTaskStore.getState().moveTask('t-web', '2026-12-10', '10:00');
    expect(useCheckInsStore.getState().activePrompt).not.toBeNull();

    // Failed save guard preserves moved 60m task intact
    useCheckInsStore.getState().setSimulateSaveFailure(true);
    const failed = executeCheckInAction('t-web', 'choose_first_step', {
      firstStep: { stepTitle: 'Choose a template', stepDuration: 15 },
    });
    expect(failed.ok).toBe(false);
    expect(useTaskStore.getState().tasks.find((t) => t.id === 't-web')?.date).toBe('2026-12-10');
    useCheckInsStore.getState().setSimulateSaveFailure(false);

    // Valid split: 60 -> 15 scheduled + 45 Library parent (0 completed)
    const split = executeCheckInAction('t-web', 'choose_first_step', {
      firstStep: { stepTitle: 'Choose a template', stepDuration: 15 },
    });
    expect(split.ok).toBe(true);

    const activeTasks = useTaskStore.getState().tasks.filter((t) => !t.archivedAt);
    expect(activeTasks).toHaveLength(1);
    const step = activeTasks[0];
    expect(step.title).toBe('Choose a template');
    expect(step.date).toBe('2026-12-10');
    expect(step.time).toBe('10:00');
    expect(step.duration).toBe(15);
    expect(step.moveCount).toBe(0);
    expect(step.completed).toBe(false);
    expect(step.dueDate).toBeUndefined();
    expect(step.parentDueDate).toBe('2026-12-20');

    const parent = useLibraryStore.getState().items.find((i) => i.id === step.linkedParentLibraryId)!;
    expect(parent.title).toBe('Set up website');
    expect(parent.defaultDuration).toBe(45);
    expect(parent.dueDate).toBe('2026-12-20');
    expect(parent.note).toBe('Launch portfolio.');
    expect(parent.subtasks[0]).toMatchObject({ title: 'Choose a template', completed: false, scheduledTaskId: step.id });

    // Completing step checks off subtask once and keeps 45m parent active (never auto-completes parent)
    useTaskStore.getState().completeTask(step.id, 15);
    const updatedStep = useTaskStore.getState().tasks.find((t) => t.id === step.id)!;
    expect(updatedStep.duration).toBe(15);
    expect(updatedStep.completed).toBe(true);
    const updatedParent = useLibraryStore.getState().items.find((i) => i.id === parent.id)!;
    expect(updatedParent.completed).toBeFalsy();
    expect(updatedParent.subtasks[0]).toMatchObject({ completed: true, scheduledTaskId: undefined });
    expect(useCheckInsStore.getState().historyByLogicalId['t-web'].cycleCount).toBe(0);

    // Scheduling a second step and returning it unfinished restores exact remaining minutes to canonical parent
    useLibraryStore.getState().updateItem(parent.id, {
      subtasks: [
        ...updatedParent.subtasks,
        { id: 'st-2', title: 'Connect domain', completed: false, scheduledTaskId: 'step-unfinished' },
      ],
    });
    const unfinishedStepId = useTaskStore.getState().addTask({
      title: 'Connect domain',
      category: 'studio',
      type: 'one-time',
      priority: 0,
      date: '2026-12-11',
      time: '10:00',
      duration: 15,
      subtasks: [],
      linkedParentLibraryId: parent.id,
      linkedSubtaskId: 'st-2',
    });
    expect(executeCheckInAction(unfinishedStepId, 'return_to_library').ok).toBe(true);
    const parentAfterReturn = useLibraryStore.getState().items.find((i) => i.id === parent.id)!;
    expect(parentAfterReturn.defaultDuration).toBe(60);
    expect(parentAfterReturn.subtasks.find((s) => s.id === 'st-2')?.scheduledTaskId).toBeUndefined();
  });

  it('transfers undated task with standard Library due dates (no Later hiding) and supports reversible Archived state', () => {
    useTaskStore.setState({
      tasks: [
        makeTask({
          id: 't-revisit',
          title: 'Write outline',
          date: '2026-12-09',
          time: '14:00',
          duration: 45,
          moveCount: 5,
        }),
        makeTask({
          id: 't-arch',
          title: 'Edit selects',
          date: '2026-12-05',
          time: '09:00',
          duration: 15,
          moveCount: 8,
        }),
      ],
    });
    const revRes = executeCheckInAction('t-revisit', 'revisit_next_week');
    expect(revRes.ok).toBe(true);
    const libItem = useLibraryStore.getState().items[0];
    expect(libItem.dueDate).toBe('2026-12-16');
    expect(useLibraryStore.getState().getFilteredItems()).toHaveLength(1);

    // Start with 15m splits cleanly and Undo restores full 60m block
    useTaskStore.setState({
      tasks: [
        ...useTaskStore.getState().tasks,
        makeTask({ id: 't-start15', title: 'Write memo', date: '2026-12-10', time: '10:00', duration: 60 }),
      ],
    });
    clearHistory();
    expect(executeCheckInAction('t-start15', 'start_15m').ok).toBe(true);
    expect(useTaskStore.getState().tasks.filter((t) => !t.archivedAt && t.title === 'Write memo' && t.duration === 15)).toHaveLength(1);
    expect(useLibraryStore.getState().items.some((i) => !i.deletedAt && i.title === 'Write memo' && i.defaultDuration === 45)).toBe(true);
    undo();
    expect(useTaskStore.getState().tasks.find((t) => t.id === 't-start15')?.duration).toBe(60);
    expect(useLibraryStore.getState().items.filter((i) => !i.deletedAt && i.title === 'Write memo')).toHaveLength(0);

    // Archive task: excluded from Completed, visible under Archived/All, restorable to Library if old slot is in past
    const archRes = executeCheckInAction('t-arch', 'archive_task');
    expect(archRes.ok).toBe(true);
    const archTask = useTaskStore.getState().tasks.find((t) => t.id === 't-arch')!;
    expect(archTask.archiveReason).toBe('archived');
    expect(archTask.completed).toBe(false);
    expect(isCompletedArchiveTask(archTask)).toBe(false);
    expect(shouldShowScheduledTask(archTask, { showCompleted: true, routinesEnabled: true })).toBe(false);

    render(<ArchivePanel open onClose={() => {}} />);
    // Not in Completed tab
    expect(screen.queryByText('Edit selects')).not.toBeInTheDocument();
    // Present in Archived tab
    fireEvent.click(screen.getByRole('tab', { name: 'Archived' }));
    expect(screen.getByText('Edit selects')).toBeInTheDocument();

    // Past-date slot restores cleanly to Library
    act(() => useTaskStore.getState().restoreTask('t-arch'));
    expect(useLibraryStore.getState().items.some((i) => i.title === 'Edit selects' && !i.deletedAt)).toBe(true);
  });

  it('renders CheckInPrompt with matter-of-fact copy, skips question when subtasks exist, clamps expanded due-date popover, and hides mobility styling', () => {
    useCheckInsStore.getState().seedTaskHistory('task-1', { cycleCount: 2 });
    useTaskStore.getState().moveTask('task-1', '2026-12-10', '10:00');

    render(<CheckInPrompt />);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Set up website')).toBeInTheDocument();
    expect(screen.getByText('Moved 3 times')).toBeInTheDocument();

    // Open Choose a first step inline editor & Cancel keeps the move
    fireEvent.click(screen.getByRole('button', { name: 'Choose a first step' }));
    expect(screen.getByText("What's the first step?")).toBeInTheDocument();
    expect(screen.getByText('45m in Library')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Keep Thursday at 10 am' })).toBeInTheDocument();

    // Subtask scenario skips the intro question and shows open steps immediately
    cleanup();
    useTaskStore.setState({
      tasks: [
        makeTask({
          id: 't-sub',
          date: '2026-12-09',
          dueDate: '2026-12-08',
          subtasks: [{ id: 's1', title: 'Sync timeline & LUTs', completed: false }],
        }),
      ],
    });
    useCheckInsStore.getState().seedTaskHistory('t-sub', { cycleCount: 2 });
    useTaskStore.getState().moveTask('t-sub', '2026-12-10', '10:00');
    render(<CheckInPrompt />);
    fireEvent.click(screen.getByRole('button', { name: /Schedule next step/ }));
    expect(screen.queryByText("What's the first step?")).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sync timeline & LUTs' })).toBeInTheDocument();

    // Expanding Change due date formats dates gently & clamps popover inside viewport
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Change due date' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.style.maxHeight).toBe('calc(100vh - 24px)');

    // Escape closes without altering the moved task
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(dialog).toBeInTheDocument(); // returns to main from nested picker
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Priority styling and "Moved Nx · originally ..." are hidden when Check-ins are enabled
    useColorSchemeStore.getState().setDotMode(true);
    const highPriTask = makeTask({ id: 't-pri', priority: 3, originalPriority: 0, moveCount: 2 });
    const dummyRef = { current: 0 };
    const blockView = render(
      <TimelineTaskBlock
        task={highPriTask}
        top={100}
        height={60}
        isActive={false}
        isLocked={false}
        showUnlinkedOutline={false}
        isResizingThis={false}
        showTimeLabels
        nowMinutes={600}
        resizePreview={null}
        didDragRef={{ current: false }}
        dragOffsetRef={dummyRef}
        completeTask={() => {}}
        handleTaskClick={() => {}}
        handleResizeStart={() => {}}
        setDragMsg={() => {}}
        formatDuration={(m) => `${m}m`}
        hourHeight={60}
        startHour={8}
      />,
    );
    expect(blockView.container.querySelector('.paper-priority')).toBeNull();
    expect(blockView.container.querySelector('[data-priority="0"]')).not.toBeNull();

    useTaskStore.setState({ tasks: [highPriTask], editingTaskId: highPriTask.id });
    render(<TaskEditPanel />);
    expect(screen.queryByText(/Moved 2× · originally/i)).not.toBeInTheDocument();
  });

  it('initializes every sample.html?preview=check-ins scenario cleanly', () => {
    for (const s of CHECK_IN_SAMPLE_SCENARIOS) {
      applyCheckInsScenario(s.id, { triggerPrompt: true });
      expect(useTimezoneStore.getState().checkInsRollout).toBe(true);
    }
  });
});
