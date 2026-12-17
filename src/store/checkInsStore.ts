import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import { currentOwnedCacheOwner, ownedCacheEnabled } from '@/lib/ownedDeviceCache';
import { getLocalDayDiff, parseLocalDate } from '@/lib/dateOnly';
import { getTodayInTz, useTimezoneStore } from '@/store/timezoneStore';
import type { Task } from '@/store/taskStore';
import { chooseCheckInActions } from '@/lib/checkIns/chooseActions';
import {
  CHECK_IN_POLICY,
  createEmptyTaskHistory,
  DEFAULT_CHECK_IN_CAPABILITIES,
  getMondayWeekStart,
  getThresholdForCheckInIndex,
  isEligibleTaskForCheckIn,
  isLaterCalendarDate,
} from '@/lib/checkIns/policy';
import type {
  CheckInActionId,
  CheckInCapabilities,
  CheckInContext,
  CheckInOutcome,
  CheckInRecommendation,
  LinkedParentRef,
  MoveCommitEvent,
  TaskCheckInHistory,
} from '@/lib/checkIns/types';

export interface ActiveCheckInPrompt {
  taskId: string;
  logicalTaskId: string;
  actionId: string;
  revision: number;
  openedAt: number;
  context: CheckInContext;
  recommendation: CheckInRecommendation;
  error: string | null;
}

interface CheckInsState {
  historyByLogicalId: Record<string, TaskCheckInHistory>;
  linkedSteps: Record<string, LinkedParentRef>;
  /** Transient UI state (never persisted / synced). */
  activePrompt: ActiveCheckInPrompt | null;
  capabilities: CheckInCapabilities;
  simulateSaveFailure: boolean;
  revisions: Record<string, number>;

  recordCommittedMove: (event: MoveCommitEvent, taskSnapshot: Task | undefined) => void;
  closeActivePrompt: (reason?: 'dismissed' | 'stale' | 'drag-replaced' | 'viewport-exit') => void;
  completePromptWithOutcome: (
    taskId: string,
    chosenActionId: CheckInActionId,
    outcome: Exclude<CheckInOutcome, 'failed'>,
  ) => void;
  setPromptError: (error: string | null) => void;
  setMuted: (logicalTaskId: string, muted: boolean) => void;
  recordMeaningfulProgress: (logicalTaskId: string) => void;
  markPausedInLibrary: (logicalTaskId: string, deferred?: boolean) => void;
  registerLinkedStep: (ref: LinkedParentRef) => void;
  unregisterLinkedStep: (scheduledTaskId: string) => void;
  revertCycleMoveOnUndo: (logicalTaskIds: string[]) => void;
  setCapabilities: (patch: Partial<CheckInCapabilities>) => void;
  setSimulateSaveFailure: (fail: boolean) => void;
  seedTaskHistory: (logicalTaskId: string, history: Partial<TaskCheckInHistory>) => void;
  openSyntheticPrompt: (prompt: ActiveCheckInPrompt | null) => void;
  resetAllCheckIns: () => void;
  clearTransient: () => void;
}

function appendSeenActionId(seen: string[], actionId: string): string[] {
  const next = [...seen, actionId];
  return next.length > CHECK_IN_POLICY.maxSeenActionIds
    ? next.slice(next.length - CHECK_IN_POLICY.maxSeenActionIds)
    : next;
}

const checkInsAccountStorage: StateStorage = {
  getItem: (name) => {
    const owner = ownedCacheEnabled ? currentOwnedCacheOwner() : 'local';
    if (!owner) return null;
    try {
      return localStorage.getItem(`${name}:${owner}`);
    } catch {
      return null;
    }
  },
  setItem: (name, raw) => {
    const owner = ownedCacheEnabled ? currentOwnedCacheOwner() : 'local';
    if (!owner) return;
    try {
      localStorage.setItem(`${name}:${owner}`, raw);
    } catch {
      /* ignore quota/private-mode storage failure */
    }
  },
  removeItem: (name) => {
    const owner = ownedCacheEnabled ? currentOwnedCacheOwner() : 'local';
    if (!owner) return;
    try {
      localStorage.removeItem(`${name}:${owner}`);
    } catch {
      /* ignore */
    }
  },
};

export const useCheckInsStore = create<CheckInsState>()(
  persist(
    (set, get) => ({
      historyByLogicalId: {},
      linkedSteps: {},
      activePrompt: null,
      capabilities: { ...DEFAULT_CHECK_IN_CAPABILITIES },
      simulateSaveFailure: false,
      revisions: {},

      recordCommittedMove: (event, taskSnapshot) => {
        const tzState = useTimezoneStore.getState();
        const prevRev = get().revisions[event.taskId] ?? 0;
        const nextRev = prevRev + 1;

        // A new user drag/move closes any stale previous prompt without queuing.
        const currentPrompt = get().activePrompt;
        if (currentPrompt && currentPrompt.taskId !== event.taskId) {
          set({ activePrompt: null });
        }

        if (!tzState.checkInsRollout || !tzState.checkInsEnabled) {
          set((s) => ({ revisions: { ...s.revisions, [event.taskId]: nextRev } }));
          return;
        }
        if (event.isPlacementFromInventory || event.isDuplicate || event.isUndoOrSync) {
          set((s) => ({ revisions: { ...s.revisions, [event.taskId]: nextRev } }));
          return;
        }
        if (!isEligibleTaskForCheckIn(taskSnapshot)) {
          set((s) => ({
            revisions: { ...s.revisions, [event.taskId]: nextRev },
            activePrompt: null,
          }));
          return;
        }
        if (!isLaterCalendarDate(event.fromDate, event.toDate)) {
          // Same-day / earlier moves do not count, and invalidate stale check-in on that task.
          set((s) => ({
            revisions: { ...s.revisions, [event.taskId]: nextRev },
            activePrompt: currentPrompt?.taskId === event.taskId ? null : s.activePrompt,
          }));
          return;
        }

        const logicalId = event.logicalTaskId || taskSnapshot!.logicalTaskId || taskSnapshot!.id;
        const history = get().historyByLogicalId[logicalId] ?? createEmptyTaskHistory();
        if (history.seenActionIds.includes(event.actionId)) {
          return;
        }

        const nextSeen = appendSeenActionId(history.seenActionIds, event.actionId);
        if (history.muted) {
          set((s) => ({
            revisions: { ...s.revisions, [event.taskId]: nextRev },
            activePrompt: null,
            historyByLogicalId: {
              ...s.historyByLogicalId,
              [logicalId]: { ...history, seenActionIds: nextSeen },
            },
          }));
          return;
        }

        const originWeek = getMondayWeekStart(event.fromDate);
        const destWeek = getMondayWeekStart(event.toDate);
        const crossedWeekNow = originWeek !== destWeek;
        const nextCrossedWeeks = history.crossedWeeksCount + (crossedWeekNow ? 1 : 0);
        const nextCycleCount = history.cycleCount + 1;
        const todayDate = getTodayInTz(tzState.timezone);
        const threshold = getThresholdForCheckInIndex(tzState.checkInThreshold, history.checkInIndex);
        const onCooldownToday = history.lastShownDay === todayDate;

        const updatedHistory: TaskCheckInHistory = {
          ...history,
          cycleCount: nextCycleCount,
          crossedWeeksCount: nextCrossedWeeks,
          lastOriginWeekStart: originWeek,
          seenActionIds: nextSeen,
        };

        if (nextCycleCount < threshold || onCooldownToday) {
          set((s) => ({
            revisions: { ...s.revisions, [event.taskId]: nextRev },
            activePrompt: null,
            historyByLogicalId: {
              ...s.historyByLogicalId,
              [logicalId]: updatedHistory,
            },
          }));
          return;
        }

        const openSubtasks = (taskSnapshot!.subtasks || [])
          .filter((st) => !st.completed && !st.scheduledTaskId)
          .map((st) => ({ id: st.id, title: st.title }));

        const dueDate = taskSnapshot!.dueDate ?? taskSnapshot!.parentDueDate ?? null;
        const dueDaysFromToday = dueDate ? getLocalDayDiff(dueDate, parseLocalDate(todayDate)) : null;

        const ctx: CheckInContext = {
          taskId: event.taskId,
          logicalTaskId: logicalId,
          title: taskSnapshot!.title,
          fromDate: event.fromDate,
          destinationDate: event.toDate,
          destinationTime: event.toTime ?? taskSnapshot!.time,
          todayDate,
          timezone: tzState.timezone,
          durationMinutes: event.duration || taskSnapshot!.duration || 30,
          dueDate,
          postponementsInCycle: nextCycleCount,
          lifetimeMoveCount: taskSnapshot!.moveCount,
          openSubtasks,
          dueDaysFromToday,
          crossingWeeks: crossedWeekNow || nextCrossedWeeks >= 2,
          slotSupportsSplit: true,
        };

        const recommendation = chooseCheckInActions(ctx, updatedHistory, get().capabilities);
        if (recommendation.actions.length < 2) {
          set((s) => ({
            revisions: { ...s.revisions, [event.taskId]: nextRev },
            activePrompt: null,
            historyByLogicalId: {
              ...s.historyByLogicalId,
              [logicalId]: updatedHistory,
            },
          }));
          return;
        }

        const offeredIds = recommendation.actions
          .filter((a) => a.id !== 'keep')
          .map((a) => a.id);

        const shownHistory: TaskCheckInHistory = {
          ...updatedHistory,
          lastShownDay: todayDate,
          lastOfferedActionIds: offeredIds,
          overdueCheckIns: dueDaysFromToday !== null && dueDaysFromToday < 0
            ? updatedHistory.overdueCheckIns + 1
            : updatedHistory.overdueCheckIns,
        };

        set((s) => ({
          revisions: { ...s.revisions, [event.taskId]: nextRev },
          historyByLogicalId: {
            ...s.historyByLogicalId,
            [logicalId]: shownHistory,
          },
          activePrompt: {
            taskId: event.taskId,
            logicalTaskId: logicalId,
            actionId: event.actionId,
            revision: nextRev,
            openedAt: Date.now(),
            context: ctx,
            recommendation,
            error: null,
          },
        }));
      },

      closeActivePrompt: (reason = 'dismissed') => {
        const prompt = get().activePrompt;
        if (!prompt) return;
        if (reason === 'dismissed') {
          const history = get().historyByLogicalId[prompt.logicalTaskId] ?? createEmptyTaskHistory();
          // Passive dismissal is weak evidence: advance check-in cadence without applying heavy skip penalties.
          set((s) => ({
            activePrompt: null,
            historyByLogicalId: {
              ...s.historyByLogicalId,
              [prompt.logicalTaskId]: {
                ...history,
                checkInIndex: history.checkInIndex + 1,
              },
            },
          }));
          return;
        }
        set({ activePrompt: null });
      },

      completePromptWithOutcome: (taskId, chosenActionId, outcome) => {
        const prompt = get().activePrompt;
        if (!prompt || prompt.taskId !== taskId) {
          set({ activePrompt: null });
          return;
        }
        const logicalId = prompt.logicalTaskId;
        const history = get().historyByLogicalId[logicalId] ?? createEmptyTaskHistory();
        const offeredAlternatives = prompt.recommendation.actions
          .filter((a) => a.id !== 'keep')
          .map((a) => a.id);

        const consecutiveSkips = { ...history.consecutiveSkips };
        const deprioritizedUntilIndex = { ...history.deprioritizedUntilIndex };
        const successes = { ...history.successes };
        const nextIndex = history.checkInIndex + 1;

        if (outcome === 'kept') {
          // User explicitly passed over the offered alternatives to keep the move.
          for (const altId of offeredAlternatives) {
            const nextSkip = (consecutiveSkips[altId] ?? 0) + 1;
            consecutiveSkips[altId] = nextSkip;
            if (nextSkip >= 2) {
              deprioritizedUntilIndex[altId] = nextIndex + CHECK_IN_POLICY.skipPenaltyCheckIns;
            }
          }
        } else if (outcome === 'acted') {
          consecutiveSkips[chosenActionId] = 0;
          delete deprioritizedUntilIndex[chosenActionId];
          successes[chosenActionId] = (successes[chosenActionId] ?? 0) + 1;
          for (const altId of offeredAlternatives) {
            if (altId !== chosenActionId) {
              consecutiveSkips[altId] = (consecutiveSkips[altId] ?? 0) + 1;
            }
          }
        }

        const deferredChoice =
          chosenActionId === 'return_to_library' ||
          chosenActionId === 'return_and_clear_due' ||
          chosenActionId === 'revisit_next_week' ||
          chosenActionId === 'revisit_next_month' ||
          chosenActionId === 'archive_task';

        set((s) => ({
          activePrompt: null,
          historyByLogicalId: {
            ...s.historyByLogicalId,
            [logicalId]: {
              ...history,
              checkInIndex: nextIndex,
              previouslyDeferred: history.previouslyDeferred || deferredChoice,
              consecutiveSkips,
              deprioritizedUntilIndex,
              successes,
            },
          },
        }));
      },

      setPromptError: (error) =>
        set((s) => (s.activePrompt ? { activePrompt: { ...s.activePrompt, error } } : s)),

      setMuted: (logicalTaskId, muted) =>
        set((s) => {
          const prev = s.historyByLogicalId[logicalTaskId] ?? createEmptyTaskHistory();
          const closePrompt = muted && s.activePrompt?.logicalTaskId === logicalTaskId;
          return {
            ...(closePrompt ? { activePrompt: null } : {}),
            historyByLogicalId: {
              ...s.historyByLogicalId,
              [logicalTaskId]: { ...prev, muted },
            },
          };
        }),

      recordMeaningfulProgress: (logicalTaskId) =>
        set((s) => {
          const prev = s.historyByLogicalId[logicalTaskId];
          if (!prev) return s;
          return {
            historyByLogicalId: {
              ...s.historyByLogicalId,
              [logicalTaskId]: {
                ...prev,
                cycleCount: 0,
                checkInIndex: 0,
                lastShownDay: null,
                overdueCheckIns: 0,
                lastOfferedActionIds: [],
              },
            },
          };
        }),

      markPausedInLibrary: (logicalTaskId, deferred = false) =>
        set((s) => {
          const prev = s.historyByLogicalId[logicalTaskId] ?? createEmptyTaskHistory();
          return {
            historyByLogicalId: {
              ...s.historyByLogicalId,
              [logicalTaskId]: {
                ...prev,
                previouslyDeferred: prev.previouslyDeferred || deferred,
              },
            },
          };
        }),

      registerLinkedStep: (ref) =>
        set((s) => ({
          linkedSteps: { ...s.linkedSteps, [ref.scheduledTaskId]: ref },
        })),

      unregisterLinkedStep: (scheduledTaskId) =>
        set((s) => {
          if (!(scheduledTaskId in s.linkedSteps)) return s;
          const next = { ...s.linkedSteps };
          delete next[scheduledTaskId];
          return { linkedSteps: next };
        }),

      revertCycleMoveOnUndo: (logicalTaskIds) =>
        set((s) => {
          const nextHistory = { ...s.historyByLogicalId };
          let changed = false;
          for (const lid of logicalTaskIds) {
            const h = nextHistory[lid];
            if (h && h.cycleCount > 0) {
              nextHistory[lid] = { ...h, cycleCount: h.cycleCount - 1 };
              changed = true;
            }
          }
          const closeActive = s.activePrompt && logicalTaskIds.includes(s.activePrompt.logicalTaskId);
          return {
            ...(closeActive ? { activePrompt: null } : {}),
            ...(changed ? { historyByLogicalId: nextHistory } : {}),
          };
        }),

      setCapabilities: (patch) =>
        set((s) => ({ capabilities: { ...s.capabilities, ...patch } })),

      setSimulateSaveFailure: (fail) => set({ simulateSaveFailure: fail }),

      seedTaskHistory: (logicalTaskId, history) =>
        set((s) => ({
          historyByLogicalId: {
            ...s.historyByLogicalId,
            [logicalTaskId]: {
              ...(s.historyByLogicalId[logicalTaskId] ?? createEmptyTaskHistory()),
              ...history,
            },
          },
        })),

      openSyntheticPrompt: (prompt) => set({ activePrompt: prompt }),

      resetAllCheckIns: () =>
        set({
          historyByLogicalId: {},
          linkedSteps: {},
          activePrompt: null,
          simulateSaveFailure: false,
          revisions: {},
          capabilities: { ...DEFAULT_CHECK_IN_CAPABILITIES },
        }),

      clearTransient: () => set({ activePrompt: null, simulateSaveFailure: false, revisions: {} }),
    }),
    {
      name: 'spacetime-check-ins:v1',
      storage: createJSONStorage(() => checkInsAccountStorage),
      partialize: (s) => ({
        historyByLogicalId: s.historyByLogicalId,
        linkedSteps: s.linkedSteps,
      }),
    },
  ),
);
