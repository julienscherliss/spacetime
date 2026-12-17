export type CheckInThreshold = 2 | 3 | 5;

export type CheckInActionId =
  | 'keep'
  | 'choose_first_step'
  | 'schedule_next_step'
  | 'start_15m'
  | 'change_due_date'
  | 'return_to_library'
  | 'return_and_clear_due'
  | 'revisit_next_week'
  | 'revisit_next_month'
  | 'archive_task';

export type CheckInFamily = 'keep' | 'step' | 'due_date' | 'library' | 'revisit' | 'archive';

export interface CheckInActionChoice {
  id: CheckInActionId;
  family: CheckInFamily;
  label: string;
  /** Present on revisit actions (YYYY-MM-DD). */
  targetDate?: string;
  /** Default duration in minutes for split actions. */
  suggestedMinutes?: number;
  /** Existing unfinished subtask id/title when action is schedule_next_step. */
  subtaskId?: string;
  subtaskTitle?: string;
  /** Requires explicit inline confirmation (e.g. clearing due date). */
  requiresConfirm?: boolean;
  /** Internal deterministic explanation for ranking & tests. */
  reason: string;
}

export interface CheckInContext {
  taskId: string;
  logicalTaskId: string;
  title: string;
  fromDate: string;
  destinationDate: string;
  destinationTime?: string;
  todayDate: string;
  timezone: string;
  durationMinutes: number;
  dueDate?: string | null;
  postponementsInCycle: number;
  lifetimeMoveCount: number;
  openSubtasks: { id: string; title: string }[];
  hasCompletedWorkInCycle?: boolean;
  /** Days remaining from todayDate to dueDate (<0 means overdue). Null if undated. */
  dueDaysFromToday: number | null;
  /** True when the task crosses into a strictly later ISO/calendar week than its origin or has moved across multiple weeks. */
  crossingWeeks: boolean;
  /** Whether the resolved destination slot has space to split (always true if valid duration remainder exists). */
  slotSupportsSplit: boolean;
}

export interface CheckInCapabilities {
  returnToLibrary: boolean;
  revisit: boolean;
  firstStep: boolean;
  archive: boolean;
  changeDueDate: boolean;
}

export type CheckInOutcome = 'kept' | 'acted' | 'dismissed' | 'skipped' | 'stale' | 'failed';

export interface TaskCheckInHistory {
  cycleCount: number;
  /** Index of the next expected check-in (0 => N, 1 => N+2, 2 => N+5, 3 => N+10...). */
  checkInIndex: number;
  lastShownDay: string | null;
  muted: boolean;
  previouslyDeferred: boolean;
  crossedWeeksCount: number;
  lastOriginWeekStart?: string;
  consecutiveSkips: Partial<Record<CheckInActionId, number>>;
  /** Check-in sequence count until which this action stays deprioritized. */
  deprioritizedUntilIndex: Partial<Record<CheckInActionId, number>>;
  successes: Partial<Record<CheckInActionId, number>>;
  seenActionIds: string[];
  /** Number of check-ins surfaced while already overdue. */
  overdueCheckIns: number;
  /** Snapshot from the most recent surfaced check-in so explicit skips can be tracked. */
  lastOfferedActionIds: CheckInActionId[];
}

export interface CheckInRecommendation {
  quietNote: string;
  actions: CheckInActionChoice[];
  reasons: Record<string, string>;
}

export type MoveTriggerSource = 'timeline-drag' | 'sequencer-drag' | 'editor' | 'unknown';

export interface MoveCommitEvent {
  actionId: string;
  ownerId: string;
  taskId: string;
  logicalTaskId: string;
  fromDate: string;
  fromTime?: string;
  toDate: string;
  toTime?: string;
  duration: number;
  source: MoveTriggerSource;
  revision: number;
  isPlacementFromInventory: boolean;
  isDuplicate: boolean;
  isUndoOrSync: boolean;
}

export interface FirstStepParams {
  stepTitle: string;
  stepDuration: number;
  subtaskId?: string;
}

export interface CheckInActionResult {
  ok: boolean;
  error?: string;
  undoHint?: string;
}

export interface LinkedParentRef {
  parentLibraryId: string;
  subtaskId: string;
  scheduledTaskId: string;
  parentTitle: string;
  parentDueDate: string | null;
  reservedDuration: number;
}
