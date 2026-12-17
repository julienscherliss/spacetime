import {
  CHECK_IN_POLICY,
  computeDueInDays,
  formatDueNote,
  formatKeepDestinationLabel,
  isValidDeferralDueDate,
  isValidStepSplit,
} from './policy';
import type {
  CheckInActionChoice,
  CheckInActionId,
  CheckInCapabilities,
  CheckInContext,
  CheckInRecommendation,
  TaskCheckInHistory,
} from './types';

const FIXED_TIE_ORDER: CheckInActionId[] = [
  'schedule_next_step',
  'choose_first_step',
  'change_due_date',
  'revisit_next_week',
  'start_15m',
  'return_to_library',
  'revisit_next_month',
  'return_and_clear_due',
  'archive_task',
];

function tieIndex(id: CheckInActionId): number {
  const idx = FIXED_TIE_ORDER.indexOf(id);
  return idx === -1 ? FIXED_TIE_ORDER.length : idx;
}

function isSplitPairConflict(a: CheckInActionId, b: CheckInActionId): boolean {
  const splitSet = new Set<CheckInActionId>(['choose_first_step', 'start_15m', 'schedule_next_step']);
  return splitSet.has(a) && splitSet.has(b);
}

function isSameDeferralPairConflict(a: CheckInActionId, b: CheckInActionId): boolean {
  const deferralSet = new Set<CheckInActionId>(['revisit_next_week', 'revisit_next_month']);
  return deferralSet.has(a) && deferralSet.has(b);
}

function resolveQuietNote(ctx: CheckInContext): string {
  if (ctx.dueDate && ctx.dueDaysFromToday !== null && ctx.dueDaysFromToday <= 0) {
    return formatDueNote(ctx.dueDate, ctx.todayDate);
  }
  return `Moved ${ctx.postponementsInCycle} times`;
}

interface CandidateEntry {
  choice: CheckInActionChoice;
  baseScore: number;
}

/**
 * Pure deterministic selection for the default Keep action plus up to two
 * safe, context-ranked alternative actions.
 */
export function chooseCheckInActions(
  context: CheckInContext,
  history: TaskCheckInHistory,
  capabilities: CheckInCapabilities,
): CheckInRecommendation {
  const keepLabel = formatKeepDestinationLabel(
    context.destinationDate,
    context.destinationTime,
    context.todayDate,
    context.timezone,
  );
  const keepChoice: CheckInActionChoice = {
    id: 'keep',
    family: 'keep',
    label: keepLabel,
    reason: 'Always preserve resolved user move first',
  };

  const candidates = new Map<CheckInActionId, CandidateEntry>();
  const addCandidate = (choice: CheckInActionChoice, baseScore: number) => {
    candidates.set(choice.id, { choice, baseScore });
  };

  const dueDays = context.dueDaysFromToday;
  const isOverdue = dueDays !== null && dueDays < 0;
  const isImminentDeadline = dueDays !== null && dueDays >= 0 && dueDays <= 1;
  const hasDeadline = dueDays !== null;
  const repeatedlyOverdue = isOverdue && (
    history.overdueCheckIns >= 1 ||
    (dueDays <= -3 && (context.destinationDate > context.todayDate || context.postponementsInCycle >= 4))
  );

  const canSplit15 =
    capabilities.firstStep &&
    context.slotSupportsSplit &&
    isValidStepSplit(context.durationMinutes, CHECK_IN_POLICY.minStepDurationMinutes);

  const hasOpenSubtask = context.openSubtasks.length > 0;
  const firstOpenSubtask = context.openSubtasks[0];

  const weekDueDate = computeDueInDays(context.todayDate, 7);
  const monthDueDate = computeDueInDays(context.todayDate, 30);
  const canDeferWeek =
    !hasDeadline &&
    capabilities.revisit &&
    isValidDeferralDueDate(weekDueDate, context.destinationDate);
  const canDeferMonth =
    !hasDeadline &&
    capabilities.revisit &&
    isValidDeferralDueDate(monthDueDate, context.destinationDate);

  // 1. Protect deadline first (overdue / due today or tomorrow)
  if (hasDeadline && capabilities.changeDueDate && (isOverdue || isImminentDeadline)) {
    addCandidate(
      {
        id: 'change_due_date',
        family: 'due_date',
        label: 'Change due date',
        reason: isOverdue ? 'Deadline has passed' : 'Deadline is imminent',
      },
      repeatedlyOverdue ? 96 : 86,
    );
  }

  if (repeatedlyOverdue && capabilities.returnToLibrary) {
    addCandidate(
      {
        id: 'return_and_clear_due',
        family: 'library',
        label: 'Library · Remove due date',
        requiresConfirm: true,
        reason: 'Repeatedly past deadline with later schedule',
      },
      91,
    );
  }

  // 2. Existing unfinished checklist step
  if (hasOpenSubtask && canSplit15) {
    addCandidate(
      {
        id: 'schedule_next_step',
        family: 'step',
        label: 'Schedule next step',
        suggestedMinutes: CHECK_IN_POLICY.minStepDurationMinutes,
        subtaskId: firstOpenSubtask.id,
        subtaskTitle: firstOpenSubtask.title,
        reason: `Unfinished step "${firstOpenSubtask.title}" ready to schedule`,
      },
      isOverdue ? 94 : 90,
    );
  }

  // 3. Long task (>= 45m) -> named first step
  if (
    canSplit15 &&
    context.durationMinutes >= CHECK_IN_POLICY.minPreferredFirstStepOriginalMinutes &&
    !hasOpenSubtask
  ) {
    addCandidate(
      {
        id: 'choose_first_step',
        family: 'step',
        label: 'Choose a first step',
        suggestedMinutes: CHECK_IN_POLICY.minStepDurationMinutes,
        reason: `Long ${context.durationMinutes}m task qualifies for named 15m split`,
      },
      history.checkInIndex === 0 && !isOverdue ? 88 : 68,
    );
  }

  // 4. Repeatedly postponed > 15m -> Start with 15 minutes
  if (canSplit15 && !hasOpenSubtask) {
    addCandidate(
      {
        id: 'start_15m',
        family: 'step',
        label: 'Start with 15 minutes',
        suggestedMinutes: CHECK_IN_POLICY.minStepDurationMinutes,
        reason: 'Repeated postponement benefits from 15m low-friction start',
      },
      history.checkInIndex >= 1 ? 82 : 55,
    );
  }

  // 5. Timing deferrals via standard Library due dates (only when no existing deadline)
  if (canDeferWeek && (context.crossingWeeks || history.checkInIndex >= 1)) {
    addCandidate(
      {
        id: 'revisit_next_week',
        family: 'revisit',
        label: 'Library · Due in a week',
        targetDate: weekDueDate,
        reason: 'Undated repeated deferrals benefit from Library due in a week',
      },
      history.checkInIndex === 1 ? 85 : history.checkInIndex >= 2 ? 64 : 62,
    );
  }

  if (canDeferMonth && (history.checkInIndex >= 2 || history.previouslyDeferred)) {
    addCandidate(
      {
        id: 'revisit_next_month',
        family: 'revisit',
        label: 'Library · Due in a month',
        targetDate: monthDueDate,
        reason: 'Longer-term Library deferral for undated repeated slippage',
      },
      history.checkInIndex >= 2 ? 84 : 50,
    );
  }

  // 6. Plain Return to Library (preserves existing due date or none)
  if (capabilities.returnToLibrary) {
    addCandidate(
      {
        id: 'return_to_library',
        family: 'library',
        label: 'Return to Library',
        reason: context.durationMinutes <= 15
          ? 'Short task fits cleanly in Library without splitting'
          : 'Unschedule without losing task or deadline',
      },
      !repeatedlyOverdue ? (history.checkInIndex === 0 ? 74 : 58) : 40,
    );
  }

  // 7. Archive task (only for undated work previously deferred, 3rd check-in or later)
  if (
    capabilities.archive &&
    !hasDeadline &&
    history.checkInIndex >= 2 &&
    history.previouslyDeferred
  ) {
    addCandidate(
      {
        id: 'archive_task',
        family: 'archive',
        label: 'Archive task',
        reason: 'Undated work repeatedly deferred after prior check-ins',
      },
      78,
    );
  }

  // Score adjustment from prior skips / successes on this task
  const scored = Array.from(candidates.values()).map(({ choice, baseScore }) => {
    let score = baseScore;
    let note = choice.reason;

    const suppressedUntil = history.deprioritizedUntilIndex[choice.id];
    if (suppressedUntil !== undefined && history.checkInIndex < suppressedUntil) {
      score -= 35;
      note += ' (lowered after repeated skip)';
    } else if (history.lastOfferedActionIds.includes(choice.id)) {
      // Gently prefer a fresh option over one passed over in the prior check-in
      score -= 6;
    }

    const successes = history.successes[choice.id] ?? 0;
    if (successes > 0) {
      score += Math.min(18, successes * 8);
      note += ' (boosted by prior success)';
    }

    return {
      choice: { ...choice, reason: note },
      score,
    };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return tieIndex(a.choice.id) - tieIndex(b.choice.id);
  });

  const picked: CheckInActionChoice[] = [];
  for (const item of scored) {
    if (picked.length >= 2) break;
    if (picked.length === 1) {
      const first = picked[0];
      if (isSplitPairConflict(first.id, item.choice.id)) continue;
      if (isSameDeferralPairConflict(first.id, item.choice.id)) continue;
      // Avoid pairing plain Return + Return & clear due date together
      if (
        (first.id === 'return_to_library' && item.choice.id === 'return_and_clear_due') ||
        (first.id === 'return_and_clear_due' && item.choice.id === 'return_to_library')
      ) {
        continue;
      }
      // On overdue tasks with no split, avoid repeating two due-date-only options
      if (first.family === 'due_date' && item.choice.family === 'due_date') continue;
    }
    picked.push(item.choice);
  }

  // Overdue with unfinished subtask uses [Schedule next step, Change due date] or vice-versa;
  // order so explicit overdue table examples lead cleanly when both are present:
  // - Move 5: [Revisit next week, Start with 15 minutes] (already 85 > 82)
  // - Move 8: [Revisit next month, Archive task] (84 > 78)
  // - Move 3 (60m): [Choose a first step, Return to Library] (88 > 74)
  // - Overdue w/ subtask: [Schedule next step, Change due date] (94 > 86)
  // - Deadline repeatedly passed: [Change due date, Return to Library and clear due date] (96 > 91)

  if (picked.length === 0) {
    return {
      quietNote: resolveQuietNote(context),
      actions: [],
      reasons: {},
    };
  }

  const finalActions = [keepChoice, ...picked];
  const reasons: Record<string, string> = {};
  for (const a of finalActions) {
    reasons[a.id] = a.reason;
  }

  return {
    quietNote: resolveQuietNote(context),
    actions: finalActions,
    reasons,
  };
}
