import { useTaskStore, type Task } from '@/store/taskStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useTimezoneStore } from '@/store/timezoneStore';
import { useCheckInsStore } from '@/store/checkInsStore';
import { clearHistory } from '@/lib/undoHistory';
import { sampleCategories } from './sampleHistory';

export type CheckInSampleScenarioId =
  | 'move-3-split'
  | 'move-5-skipped'
  | 'move-8-undated'
  | 'deadline-subtask'
  | 'repeated-overdue'
  | 'muted-task'
  | 'short-invalid-split'
  | 'failed-save';

export interface CheckInScenarioMeta {
  id: CheckInSampleScenarioId;
  label: string;
  taskId: string;
  moveTo: { date: string; time: string };
}

export const CHECK_IN_SAMPLE_SCENARIOS: CheckInScenarioMeta[] = [
  { id: 'move-3-split', label: 'Move 3 · 60m', taskId: 'ci-website', moveTo: { date: '2026-12-10', time: '10:00' } },
  { id: 'move-5-skipped', label: 'Move 5 · Skipped', taskId: 'ci-write', moveTo: { date: '2026-12-11', time: '14:00' } },
  { id: 'move-8-undated', label: 'Move 8 · 15m', taskId: 'ci-selects', moveTo: { date: '2026-12-14', time: '09:00' } },
  { id: 'deadline-subtask', label: 'Overdue + step', taskId: 'ci-grade', moveTo: { date: '2026-12-10', time: '10:00' } },
  { id: 'repeated-overdue', label: 'Repeated overdue', taskId: 'ci-tax', moveTo: { date: '2026-12-11', time: '14:00' } },
  { id: 'muted-task', label: 'Muted task', taskId: 'ci-brief', moveTo: { date: '2026-12-10', time: '11:00' } },
  { id: 'short-invalid-split', label: '15m no split', taskId: 'ci-invoice', moveTo: { date: '2026-12-10', time: '15:00' } },
  { id: 'failed-save', label: 'Failed save', taskId: 'ci-website', moveTo: { date: '2026-12-10', time: '10:00' } },
];

const BASE_CREATED = '2026-12-01T10:00:00.000Z';

function buildScenarioTasks(): Task[] {
  return [
    {
      id: 'ci-website',
      logicalTaskId: 'ci-website',
      title: 'Set up website',
      category: 'studio',
      description: 'Pick a layout, connect domain, and publish initial page.',
      type: 'one-time',
      priority: 0,
      originalPriority: 0,
      date: '2026-12-09',
      time: '10:00',
      duration: 60,
      completed: false,
      createdAt: BASE_CREATED,
      moveCount: 2,
      subtasks: [],
    },
    {
      id: 'ci-write',
      logicalTaskId: 'ci-write',
      title: 'Write outline',
      category: 'writing',
      type: 'one-time',
      priority: 1,
      originalPriority: 0,
      date: '2026-12-09',
      time: '14:00',
      duration: 60,
      completed: false,
      createdAt: BASE_CREATED,
      moveCount: 4,
      subtasks: [],
    },
    {
      id: 'ci-selects',
      logicalTaskId: 'ci-selects',
      title: 'Edit selects',
      category: 'film',
      type: 'one-time',
      priority: 2,
      originalPriority: 0,
      date: '2026-12-09',
      time: '09:00',
      duration: 15,
      completed: false,
      createdAt: BASE_CREATED,
      moveCount: 7,
      subtasks: [],
    },
    {
      id: 'ci-grade',
      logicalTaskId: 'ci-grade',
      title: 'Color grade',
      category: 'film',
      type: 'one-time',
      priority: 1,
      originalPriority: 0,
      date: '2026-12-09',
      time: '11:00',
      duration: 60,
      dueDate: '2026-12-08',
      completed: false,
      createdAt: BASE_CREATED,
      moveCount: 2,
      subtasks: [
        { id: 'st-lut', title: 'Sync timeline & LUTs', completed: false },
        { id: 'st-export', title: 'Render review pass', completed: false },
      ],
    },
    {
      id: 'ci-tax',
      logicalTaskId: 'ci-tax',
      title: 'Quarterly tax filing',
      category: 'admin',
      type: 'one-time',
      priority: 2,
      originalPriority: 0,
      date: '2026-12-09',
      time: '16:00',
      duration: 60,
      dueDate: '2026-12-04',
      completed: false,
      createdAt: BASE_CREATED,
      moveCount: 4,
      subtasks: [],
    },
    {
      id: 'ci-brief',
      logicalTaskId: 'ci-brief',
      title: 'Draft brief',
      category: 'writing',
      type: 'one-time',
      priority: 0,
      originalPriority: 0,
      date: '2026-12-09',
      time: '13:00',
      duration: 45,
      completed: false,
      createdAt: BASE_CREATED,
      moveCount: 4,
      subtasks: [],
    },
    {
      id: 'ci-invoice',
      logicalTaskId: 'ci-invoice',
      title: 'Send invoice',
      category: 'studio',
      type: 'one-time',
      priority: 0,
      originalPriority: 0,
      date: '2026-12-09',
      time: '15:00',
      duration: 15,
      completed: false,
      createdAt: BASE_CREATED,
      moveCount: 2,
      subtasks: [],
    },
  ];
}

/** Reset sample stores and configure the selected Task Check-ins review scenario. */
export function applyCheckInsScenario(
  scenarioId: CheckInSampleScenarioId,
  opts?: { triggerPrompt?: boolean },
): void {
  useTimezoneStore.setState({
    checkInsRollout: true,
    checkInsEnabled: true,
    checkInThreshold: 3,
    soundEnabled: false,
    notificationLevel: 'off',
  });

  const checkIns = useCheckInsStore.getState();
  checkIns.resetAllCheckIns();

  const tasks = buildScenarioTasks();
  useTaskStore.setState({
    tasks,
    viewMode: 'week',
    weekSubMode: 'timeline',
    currentDate: '2026-12-09',
    dayStartHour: 8,
    dayEndHour: 19,
    editingTaskId: null,
  });

  useLibraryStore.setState({
    categories: sampleCategories,
    panelOpen: false,
    sidebarMode: false,
    filters: {
      category: 'all',
      urgency: 'all',
      hasDueDate: null,
    },
    items: [
      {
        id: 'lib-deferred-mini-split',
        title: 'Order mini split',
        note: 'Paused until Monday.',
        category: 'studio',
        defaultDuration: 30,
        createdAt: BASE_CREATED,
        isUrgent: false,
        isImportant: false,
        dueDate: '2026-12-16',
        subtasks: [],
      },
      {
        id: 'lib-call-grant',
        title: 'Call Grant',
        note: '',
        category: 'film',
        defaultDuration: 15,
        createdAt: BASE_CREATED,
        isUrgent: false,
        isImportant: false,
        dueDate: null,
        subtasks: [],
      },
    ],
  });

  // Seed history baselines matching each scenario
  checkIns.seedTaskHistory('ci-website', { cycleCount: 2, checkInIndex: 0 });
  checkIns.seedTaskHistory('ci-write', {
    cycleCount: 4,
    checkInIndex: 1,
    lastOfferedActionIds: ['choose_first_step', 'return_to_library'],
    consecutiveSkips: { choose_first_step: 2, return_to_library: 2 },
    deprioritizedUntilIndex: { choose_first_step: 3, return_to_library: 3 },
  });
  checkIns.seedTaskHistory('ci-selects', {
    cycleCount: 7,
    checkInIndex: 2,
    previouslyDeferred: true,
    crossedWeeksCount: 2,
  });
  checkIns.seedTaskHistory('ci-grade', { cycleCount: 2, checkInIndex: 0 });
  checkIns.seedTaskHistory('ci-tax', {
    cycleCount: 4,
    checkInIndex: 1,
    overdueCheckIns: 1,
  });
  checkIns.seedTaskHistory('ci-brief', {
    cycleCount: 4,
    checkInIndex: 1,
    muted: true,
  });
  checkIns.seedTaskHistory('ci-invoice', { cycleCount: 2, checkInIndex: 0 });

  if (scenarioId === 'failed-save') {
    checkIns.setSimulateSaveFailure(true);
  }

  clearHistory();

  if (opts?.triggerPrompt) {
    const meta = CHECK_IN_SAMPLE_SCENARIOS.find((s) => s.id === scenarioId);
    if (meta) {
      useTaskStore.getState().moveTask(meta.taskId, meta.moveTo.date, meta.moveTo.time, undefined, {
        source: 'timeline-drag',
      });
    }
  }
}
