import { rowToTask } from '@/lib/taskRow';
import { useEffect, useRef, useCallback, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useTaskStore, DEFAULT_TASK_PREFERENCES, normalizeTaskPreferences, Task } from '@/store/taskStore';
import { withoutHistory, clearHistory } from '@/lib/undoHistory';
import { useLibraryStore, normalizeLibraryDueHorizon, LibraryTask, CategoryDef } from '@/store/libraryStore';
import { useGoalsStore } from '@/store/goalsStore';
import { useReflectionStore } from '@/store/reflectionStore';
import { useCalendarStore } from '@/store/calendarStore';
import { isNativePlatform } from '@/utils/nativePlatform';
import { toast } from 'sonner';
import { subscribeAppActivity, emitEntryRefresh } from '@/lib/appActivity';
import { createForegroundRefresh } from '@/lib/foregroundRefresh';
import { registerDesktopRestartPreparation } from '@/lib/desktopUpdates';
import type { User } from '@supabase/supabase-js';
import { preserveDeviceCache, blockRecovery } from '@/lib/migrationRecovery';
import { ownedCacheEnabled, closeOwnedCache, openVerifiedOwnedCache, currentOwnedCacheOwner,
  rememberOwnedBaseline, retainOwnedReviewCopy, type RestartCopy } from '@/lib/ownedDeviceCache';

type SyncTable = 'tasks' | 'library_items' | 'library_categories';

const RELOAD_DEBOUNCE_MS = 400;
const RELOAD_RETRY_MS = 600;
const TASK_SELF_ECHO_TTL_MS = 2000;

function syncLog(message: string, details?: Record<string, unknown>) {
  if (details) {
    console.log(`[Sync] ${message}`, details);
    return;
  }
  console.log(`[Sync] ${message}`);
}

function currentPlatform() {
  return isNativePlatform() ? 'native' : 'web';
}

// ─── Converters ────────────────────────────────────────

export { rowToTask } from '@/lib/taskRow';

export function taskToRow(task: Task, userId: string) {
  return {
    id: task.id,
    user_id: userId,
    title: task.title,
    category: task.category ?? null,
    description: task.description ?? null,
    subtasks: task.subtasks ?? [],
    type: task.type,
    priority: task.priority,
    original_priority: task.originalPriority,
    date: task.date,
    time: task.time ?? null,
    duration: task.duration ?? null,
    completed: task.completed,
    move_count: task.moveCount,
    original_date: task.originalDate ?? null,
    recurrence_exceptions: task.recurrenceExceptions ?? [],
    recurrence: task.recurrence ?? null,
    recurrence_parent_id: task.recurrenceParentId ?? null,
    is_recurrence_instance: task.isRecurrenceInstance ?? false,
    is_routine: task.isRoutine ?? null,
    linked: task.linked ?? false,
    series_id: task.seriesId ?? null,
    linked_group_id: task.linkedGroupId ?? null,
    detached_from_series: task.detachedFromSeries ?? false,
    in_waiting_room: task.inWaitingRoom ?? false,
    waiting_room_count: task.waitingRoomCount ?? 0,
    due_date: task.dueDate ?? null,
    archived_at: task.archivedAt ?? null,
    archive_reason: task.archiveReason ?? null,
    attachments: task.attachments ?? [],
    group_id: task.groupId ?? null,
    preferred_duration: task.preferredDuration ?? null,
    group_order: task.groupOrder ?? null,
    icon: task.icon ?? null,
    source_calendar_id: task.sourceCalendarId ?? null,
    source_calendar_event_id: task.sourceCalendarEventId ?? null,
  } as any; // group_* columns exist in DB but the auto-generated types haven't regenerated yet
}

function rowToLibraryItem(row: any): LibraryTask {
  return {
    id: row.id,
    title: row.title,
    note: row.note ?? '',
    category: row.category === 'uncategorized' ? '' : (row.category ?? ''),
    defaultDuration: row.default_duration ?? 30,
    createdAt: row.created_at,
    isUrgent: row.is_urgent ?? false,
    isImportant: row.is_important ?? false,
    dueDate: row.due_date ?? null,
    subtasks: row.subtasks ?? [],
    attachments: row.attachments ?? [],
    completed: row.completed ?? false,
    completedAt: row.completed_at ?? null,
    deletedAt: row.deleted_at ?? null,
    // Only present while hidden, so visible items keep their existing shape (and sync snapshots).
    ...(row.hidden_until ? { hiddenUntil: String(row.hidden_until).slice(0, 10) } : {}),
  };
}

/*
 * Hide until is stored in library_items.hidden_until. Older databases don't
 * have that column yet: until a load shows it exists, rows are written exactly
 * as before and the Library doesn't offer Hide until.
 */
let libraryHideColumn = false;
function setLibraryHideColumn(available: boolean) {
  libraryHideColumn = available;
  if (useLibraryStore.getState().hideAvailable !== available) useLibraryStore.setState({ hideAvailable: available });
}
async function detectLibraryHideColumn(rows: Array<Record<string, unknown>> | null, userId: string): Promise<boolean> {
  if (rows && rows.length > 0) return 'hidden_until' in rows[0];
  // An empty library still needs a capability check. It is optional: failure
  // must never prevent the user's tasks and categories from loading.
  try {
    const { error } = await supabase.from('library_items').select('hidden_until')
      .eq('user_id', userId).limit(1);
    return !error;
  } catch {
    return false;
  }
}

function libraryItemToRow(item: LibraryTask, userId: string) {
  return {
    id: item.id,
    user_id: userId,
    title: item.title,
    note: item.note || '',
    category: item.category,
    default_duration: item.defaultDuration,
    is_urgent: item.isUrgent ?? false,
    is_important: item.isImportant ?? false,
    due_date: item.dueDate ?? null,
    subtasks: item.subtasks ?? [],
    attachments: item.attachments ?? [],
    completed: item.completed ?? false,
    completed_at: item.completedAt ?? null,
    deleted_at: item.deletedAt ?? null,
    ...(libraryHideColumn ? { hidden_until: item.hiddenUntil ?? null } : {}),
  };
}

function rowToCategory(row: any): CategoryDef {
  return { value: row.value, label: row.label, archived: row.archived ?? false, icon: row.icon ?? undefined };
}

function categoryToRow(cat: CategoryDef, userId: string) {
  return { user_id: userId, value: cat.value, label: cat.label, archived: cat.archived ?? false, icon: cat.icon ?? null };
}

// ─── Validation ────────────────────────────────────────

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isValidUUID(id: string): boolean {
  return UUID_RE.test(id);
}

// ─── Debounce timers ───────────────────────────────────

let taskSaveTimeout: ReturnType<typeof setTimeout> | null = null;
let libSaveTimeout: ReturnType<typeof setTimeout> | null = null;
let catSaveTimeout: ReturnType<typeof setTimeout> | null = null;
let taskSaveInFlight: Promise<boolean> | null = null;
let libSaveInFlight: Promise<boolean> | null = null;
let catSaveInFlight: Promise<boolean> | null = null;
let ignoreTaskReloadUntil = 0;
let ignoreLibraryReloadUntil = 0;
let ignoreCategoryReloadUntil = 0;
let pendingTaskSelfEchoIds = new Map<string, number>();

// ─── Snapshot for diffing ──────────────────────────────

let lastSyncedTaskSnapshot: string = '';
let lastSyncedLibSnapshot: string = '';
let lastSyncedCatSnapshot: string = '';

// ─── Sync status guard ─────────────────────────────────
//
// Saves are only safe to run once initial load has completed AND we are not
// in the middle of tearing down the session (sign-out / account switch).
// `signing_out` is set by useAuth.signOut BEFORE it mutates local stores so
// that the resulting transient empty state cannot fire a destructive save.

type SyncStatus = 'idle' | 'loaded' | 'signing_out';
let syncStatus: SyncStatus = 'idle';
let syncEpoch = 0;
function sessionIsSigningOut() { return syncStatus === 'signing_out'; }

export function markSigningOut() {
  syncEpoch += 1;
  syncStatus = 'signing_out';
  // Drop any queued debounced saves so the empty-state caused by sign-out
  // cleanup cannot reach the database.
  if (taskSaveTimeout) { clearTimeout(taskSaveTimeout); taskSaveTimeout = null; }
  if (libSaveTimeout) { clearTimeout(libSaveTimeout); libSaveTimeout = null; }
  if (catSaveTimeout) { clearTimeout(catSaveTimeout); catSaveTimeout = null; }
}

// Bulk-delete safety threshold. If a single save would remove more than this
// fraction of the previously-synced rows, abort and require the caller to go
// through an explicit bulk-delete path. Tunable, intentionally conservative.
const BULK_DELETE_RATIO = 0.5;
const BULK_DELETE_MIN = 5; // never trip the guard below a handful of rows

function validTaskIds(tasks: Task[]): string[] {
  return tasks.filter((t) => isValidUUID(t.id)).map((t) => t.id);
}

// Projection of every Task field that is actually persisted to the DB.
// Used for both the collection-level snapshot (early-exit when nothing
// changed) and per-row diffing (only upsert rows whose JSON differs).
// MUST stay in sync with `taskToRow` — any field written to the DB must
// appear here, or echo-reload from realtime can re-trigger a save loop.
export function taskSnapshotFields(t: Task) {
  return {
    id: t.id,
    title: t.title,
    category: t.category ?? null,
    description: t.description ?? null,
    subtasks: t.subtasks ?? [],
    type: t.type,
    priority: t.priority,
    originalPriority: t.originalPriority,
    date: t.date,
    time: t.time ?? null,
    duration: t.duration ?? null,
    completed: t.completed,
    moveCount: t.moveCount,
    originalDate: t.originalDate ?? null,
    recurrenceExceptions: t.recurrenceExceptions ?? [],
    recurrence: t.recurrence ?? null,
    recurrenceParentId: t.recurrenceParentId ?? null,
    isRecurrenceInstance: t.isRecurrenceInstance ?? false,
    isRoutine: t.isRoutine ?? null,
    linked: t.linked ?? false,
    seriesId: t.seriesId ?? null,
    linkedGroupId: t.linkedGroupId ?? null,
    detachedFromSeries: t.detachedFromSeries ?? false,
    inWaitingRoom: t.inWaitingRoom ?? false,
    waitingRoomCount: t.waitingRoomCount ?? 0,
    dueDate: t.dueDate ?? null,
    archivedAt: t.archivedAt ?? null,
    archiveReason: t.archiveReason ?? null,
    attachments: t.attachments ?? [],
    groupId: t.groupId ?? null,
    preferredDuration: t.preferredDuration ?? null,
    groupOrder: t.groupOrder ?? null,
    icon: t.icon ?? null,
    sourceCalendarId: t.sourceCalendarId ?? null,
    sourceCalendarEventId: t.sourceCalendarEventId ?? null,
  };
}

function snapshotTasks(tasks: Task[]): string {
  // Sort by id so the string is stable regardless of in-memory order.
  const projected = tasks
    .filter((t) => isValidUUID(t.id))
    .map(taskSnapshotFields)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return JSON.stringify(projected);
}

// Build a Map<id, json> from a snapshot string. Used to compute per-row
// diffs so we upsert only the rows that actually changed.
function parseSnapshotById(snap: string): Map<string, string> {
  const out = new Map<string, string>();
  if (!snap) return out;
  try {
    const arr = JSON.parse(snap) as Array<{ id?: string; value?: string }>;
    for (const entry of arr) {
      const key = (entry.id ?? entry.value) as string | undefined;
      if (!key) continue;
      out.set(key, JSON.stringify(entry));
    }
  } catch {
    // Corrupt snapshot — treat as empty so callers fall back to a full upsert.
  }
  return out;
}

// Parsed form of `parseSnapshotById` — keeps the projected fields as-is so
// per-field diffing can compare individual keys without re-parsing JSON.
function parseSnapshotObjectsById(snap: string): Map<string, Record<string, any>> {
  const out = new Map<string, Record<string, any>>();
  if (!snap) return out;
  try {
    const arr = JSON.parse(snap) as Array<Record<string, any>>;
    for (const entry of arr) {
      const key = entry?.id as string | undefined;
      if (!key) continue;
      out.set(key, entry);
    }
  } catch {
    // Corrupt snapshot — caller falls back to treating every task as new.
  }
  return out;
}

// Mapping from the camelCase keys in `taskSnapshotFields` to the snake_case
// DB column names produced by `taskToRow`. MUST stay in sync with both.
// `id` is added separately and is always present in every upsert payload.
export const TASK_KEY_TO_COLUMN: Record<string, string> = {
  title: 'title',
  category: 'category',
  description: 'description',
  subtasks: 'subtasks',
  type: 'type',
  priority: 'priority',
  originalPriority: 'original_priority',
  date: 'date',
  time: 'time',
  duration: 'duration',
  completed: 'completed',
  moveCount: 'move_count',
  originalDate: 'original_date',
  recurrenceExceptions: 'recurrence_exceptions',
  recurrence: 'recurrence',
  recurrenceParentId: 'recurrence_parent_id',
  isRecurrenceInstance: 'is_recurrence_instance',
  isRoutine: 'is_routine',
  linked: 'linked',
  seriesId: 'series_id',
  linkedGroupId: 'linked_group_id',
  detachedFromSeries: 'detached_from_series',
  inWaitingRoom: 'in_waiting_room',
  waitingRoomCount: 'waiting_room_count',
  dueDate: 'due_date',
  archivedAt: 'archived_at',
  archiveReason: 'archive_reason',
  attachments: 'attachments',
  groupId: 'group_id',
  preferredDuration: 'preferred_duration',
  groupOrder: 'group_order',
  icon: 'icon',
  sourceCalendarId: 'source_calendar_id',
  sourceCalendarEventId: 'source_calendar_event_id',
};

// Build a partial DB row containing only the columns whose projected values
// differ between `current` (taskSnapshotFields(task)) and `previous`
// (the same projection from the last synced snapshot). The returned row is
// safe to upsert: PostgREST's ON CONFLICT DO UPDATE only writes the columns
// present in the payload, so omitted columns retain their server value.
//
// Always includes `id` + `user_id` so the upsert can locate / authorize the
// row. Returns null if nothing changed (caller skips this row).
type TaskWrite =
  | { kind: 'new'; row: Record<string, any> }
  | { kind: 'update'; row: Record<string, any> };

// Determine how a task should be persisted:
//  - `new`: no previous snapshot entry → send the FULL row via upsert/insert
//    so Postgres can fill every NOT NULL column (e.g. title).
//  - `update`: previous snapshot exists and the projection changed → send a
//    PARTIAL patch (only the changed columns) via `.update()`. Using update
//    (not upsert) means PostgREST never attempts an insert, so omitting
//    NOT NULL columns is safe and unrelated/protective fields are preserved.
// Returns null if an existing task is unchanged (caller skips it).
function buildTaskWrite(
  task: Task,
  userId: string,
  previous: Record<string, any> | undefined,
): TaskWrite | null {
  // No previous snapshot for this id → treat as a brand-new row and send the
  // full taskToRow payload so INSERT fills every NOT NULL column.
  if (!previous) return { kind: 'new', row: taskToRow(task, userId) };

  const current = taskSnapshotFields(task) as Record<string, any>;
  const patch: Record<string, any> = {};
  let changed = false;
  const fullRow = taskToRow(task, userId) as Record<string, any>;
  for (const key of Object.keys(TASK_KEY_TO_COLUMN)) {
    const a = current[key];
    const b = previous[key];
    // Deep-equal via JSON for the few object/array fields (subtasks,
    // recurrence, attachments). Cheap and matches how the snapshot is built.
    const same =
      a === b ||
      (a !== null && b !== null && typeof a === 'object' && typeof b === 'object'
        ? JSON.stringify(a) === JSON.stringify(b)
        : false);
    if (!same) {
      const col = TASK_KEY_TO_COLUMN[key];
      patch[col] = fullRow[col];
      changed = true;
    }
  }
  return changed ? { kind: 'update', row: patch } : null;
}

function snapshotLib(items: LibraryTask[]): string {
  const projected = items
    .filter((i) => isValidUUID(i.id))
    .slice()
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return JSON.stringify(projected);
}

function snapshotCats(cats: CategoryDef[]): string {
  return JSON.stringify(cats);
}

async function fetchAllRows(table: 'tasks' | 'library_items' | 'library_categories', userId: string) {
  const pageSize = 1000;
  const rows: any[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await supabase
      .from(table)
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) return { data: null, error };

    const batch = data || [];
    rows.push(...batch);
    if (batch.length < pageSize) break;
    from += pageSize;
  }

  return { data: rows, error: null };
}

// ─── Clear all user-scoped state ───────────────────────

let hadActiveSyncUser = false;

function clearAllUserState(resetPreferences = true): boolean {
  syncStatus = 'idle';
  syncEpoch += 1;
  setLibraryHideColumn(false);
  if (taskSaveTimeout) { clearTimeout(taskSaveTimeout); taskSaveTimeout = null; }
  if (libSaveTimeout) { clearTimeout(libSaveTimeout); libSaveTimeout = null; }
  if (catSaveTimeout) { clearTimeout(catSaveTimeout); catSaveTimeout = null; }
  try { if (!ownedCacheEnabled) preserveDeviceCache(localStorage, 'session-change'); }
  catch { blockRecovery(); return false; }
  if (ownedCacheEnabled) closeOwnedCache();
  withoutHistory(() => {
    useTaskStore.setState({
      ...(resetPreferences ? DEFAULT_TASK_PREFERENCES : {}),
      tasks: [], editingTaskId: null, focusTaskId: null, focusEntryPanel: null,
    });
    useLibraryStore.setState({ items: [], categories: [], dueHorizon: 'all' });
  });
  clearHistory();
  useGoalsStore.setState({ goals: [], lastCelebrated: {} });
  useReflectionStore.setState({ daily: {}, reasonFreq: {}, customReasons: [], recentTips: [], activePrompt: null });
  useCalendarStore.setState({ completedEventIds: [], deletedEventIds: [], eventCategories: {}, editingEventId: null });
  try {
    localStorage.removeItem('do-task-store');
    localStorage.removeItem('task-storage');
    localStorage.removeItem('do-library-store');
  } catch (_) {}
  if (taskSaveTimeout) { clearTimeout(taskSaveTimeout); taskSaveTimeout = null; }
  if (libSaveTimeout) { clearTimeout(libSaveTimeout); libSaveTimeout = null; }
  if (catSaveTimeout) { clearTimeout(catSaveTimeout); catSaveTimeout = null; }
  lastSyncedTaskSnapshot = '';
  lastSyncedLibSnapshot = '';
  lastSyncedCatSnapshot = '';
  pendingTaskSelfEchoIds.clear();
  syncStatus = 'idle';
  return true;
}

function rememberSyncBaseline() {
  if (lastSyncedTaskSnapshot && lastSyncedLibSnapshot && lastSyncedCatSnapshot) {
    rememberOwnedBaseline({ tasks: lastSyncedTaskSnapshot, library: lastSyncedLibSnapshot, categories: lastSyncedCatSnapshot });
  }
}

function ownsActiveCache(userId: string) { return !ownedCacheEnabled || currentOwnedCacheOwner() === userId; }

// ─── Write-through save functions ──────────────────────

export async function saveTasksNow(userId: string): Promise<boolean> {
  const epoch = syncEpoch;
  if (!ownsActiveCache(userId)) return false;
  if (taskSaveInFlight) return taskSaveInFlight;
  if (syncStatus === 'signing_out') {
    console.warn('[Sync] Skipping task save — session is signing out.');
    return false;
  }

  const run = async (): Promise<boolean> => {
  const state = useTaskStore.getState();
  const validTasks = state.tasks.filter(t => isValidUUID(t.id));
  const snap = snapshotTasks(state.tasks);
  const previousIds = new Set(
    lastSyncedTaskSnapshot
      ? (JSON.parse(lastSyncedTaskSnapshot) as Array<{ id: string }>).map((task) => task.id)
      : [],
  );

  // Skip if nothing changed
  if (snap === lastSyncedTaskSnapshot) return true;

  try {
    const localIds = new Set(validTaskIds(state.tasks));
    const toDelete = Array.from(previousIds).filter((id) => !localIds.has(id));

    // SAFETY: refuse to push an empty tasks state when the previous synced
    // snapshot was non-trivially populated. Blocks the historical wipe
    // pattern (sign-out / account-switch / failed-load briefly clears the
    // store, debounced save then deletes every row). Small stores can still
    // legitimately go to 0 — those fall through to the bulk-delete check.
    if (validTasks.length === 0 && previousIds.size >= BULK_DELETE_MIN) {
      console.warn('[Sync] Refusing to save empty tasks — likely transient state, not a real wipe.');
      return false;
    }

    // SAFETY: a single save should not delete a large fraction of rows.
    // Genuine bulk deletes go through an explicit per-row deletion path that
    // updates the snapshot incrementally, so this guard does not block them.
    if (
      previousIds.size >= BULK_DELETE_MIN &&
      toDelete.length / previousIds.size >= BULK_DELETE_RATIO
    ) {
      console.warn(
        `[Sync] Refusing bulk task delete (${toDelete.length}/${previousIds.size}) — looks unintentional.`,
      );
      return false;
    }

    // SAFETY: the app no longer hard-deletes user data. Items are archived
    // (archivedAt + archiveReason) instead, so any local-only disappearance
    // is treated as drift, not a delete. The server also enforces this via
    // a trigger that rejects DELETEs from non-service-role callers.
    if (toDelete.length > 0) {
      console.warn('[Sync] Ignoring', toDelete.length, 'tasks missing from local state — hard delete is disabled.');
    }

    // PER-ROW DIFF: upsert only the tasks whose persisted projection has
    // changed since the last successful sync. A 200-task user toggling one
    // task should produce 1 realtime message, not 200.
    if (validTasks.length > 0) {
      // PER-FIELD DIFF: for every task whose projection changed, build a
      // partial row containing ONLY the columns that actually changed
      // (plus id + user_id). This prevents a stale device from clobbering
      // unrelated fields — including protective fields like archived_at,
      // archive_reason, completed, priority, group_order — that another
      // device has updated since this device's snapshot was taken.
      //
      // PostgREST upsert (ON CONFLICT DO UPDATE) only writes the columns
      // present in the payload; omitted columns retain their server value.
      // Brand-new tasks (id not in previous snapshot) still receive the
      // full taskToRow payload via buildTaskPatch so INSERT can fill every
      // NOT NULL column with the correct values.
      const previousObjectsById = parseSnapshotObjectsById(lastSyncedTaskSnapshot);
      const newRows: Record<string, any>[] = [];
      const updates: Array<{ id: string; patch: Record<string, any> }> = [];
      for (const task of validTasks) {
        const write = buildTaskWrite(task, userId, previousObjectsById.get(task.id));
        if (!write) continue;
        if (write.kind === 'new') newRows.push(write.row);
        else updates.push({ id: task.id, patch: write.row });
      }

      // New tasks: full-row upsert so every NOT NULL column is populated.
      if (newRows.length > 0) {
        syncLog('saveTasksNow writing new task rows', {
          platform: currentPlatform(),
          method: 'upsert',
          rowKind: 'new',
          count: newRows.length,
          patchKeys: newRows.map((r) => Object.keys(r)),
        });
        const { error: insertErr } = await supabase.from('tasks').upsert(newRows as any);
        if (insertErr) {
          console.error('[Sync] Failed to save tasks:', {
            method: 'upsert',
            rowKind: 'new',
            count: newRows.length,
            patchKeys: newRows.map((r) => Object.keys(r)),
            error: insertErr,
          });
          toast.error('Failed to save tasks — changes may not persist.');
          return false;
        }
      }

      // Existing tasks: partial UPDATE (never upsert) so omitting NOT NULL
      // columns is safe and unrelated/protective fields keep their server value.
      for (const { id, patch } of updates) {
        if (epoch !== syncEpoch || sessionIsSigningOut() || !ownsActiveCache(userId)) return false;
        syncLog('saveTasksNow writing task patch', {
          platform: currentPlatform(),
          method: 'update',
          rowKind: 'existing',
          id,
          patchKeys: Object.keys(patch),
        });
        const { error: updateErr } = await supabase
          .from('tasks')
          .update(patch as any)
          .eq('id', id)
          .eq('user_id', userId);
        if (updateErr) {
          console.error('[Sync] Failed to save tasks:', {
            method: 'update',
            rowKind: 'existing',
            id,
            patchKeys: Object.keys(patch),
            error: updateErr,
          });
          toast.error('Failed to save tasks — changes may not persist.');
          return false;
        }
      }
    }

    if (epoch !== syncEpoch || syncStatus === 'signing_out' || !ownsActiveCache(userId)) return false;
    lastSyncedTaskSnapshot = snap;
    rememberSyncBaseline();
    syncLog('lastSyncedTaskSnapshot reset after save', {
      platform: currentPlatform(),
      taskCount: validTasks.length,
    });
    const echoExpiresAt = Date.now() + TASK_SELF_ECHO_TTL_MS;
    ignoreTaskReloadUntil = echoExpiresAt;
    pendingTaskSelfEchoIds = new Map(validTasks.map((task) => [task.id, echoExpiresAt]));
    return true;
  } catch (err) {
    console.error('[Sync] Task save error:', err);
    toast.error('Sync error — please check your connection.');
    return false;
  }
  };

  taskSaveInFlight = run().finally(() => {
    taskSaveInFlight = null;
  });

  return taskSaveInFlight;
}

async function saveLibraryNow(userId: string): Promise<boolean> {
  const epoch = syncEpoch;
  if (!ownsActiveCache(userId)) return false;
  if (libSaveInFlight) return libSaveInFlight;
  if (syncStatus === 'signing_out') {
    console.warn('[Sync] Skipping library save — session is signing out.');
    return false;
  }

  const run = async (): Promise<boolean> => {
  const state = useLibraryStore.getState();
  const validItems = state.items.filter(i => isValidUUID(i.id));
  const snap = snapshotLib(state.items);

  if (snap === lastSyncedLibSnapshot) return true;

  try {
    // SAFETY: derive deletions from the last successfully-synced snapshot,
    // NOT from a fresh DB fetch. A live DB fetch combined with a transiently
    // empty local `items` array (e.g. during sign-out, user switch, or before
    // initial load completes) previously wiped every row from `library_items`.
    // Mirror the pattern used by saveTasksNow.
    const previousIds = new Set(
      lastSyncedLibSnapshot
        ? (JSON.parse(lastSyncedLibSnapshot) as Array<{ id: string }>).map((i) => i.id)
        : [],
    );
    const localIds = new Set(state.items.map(i => i.id));
    const toDelete = Array.from(previousIds).filter((id) => !localIds.has(id));

    // Extra belt-and-braces guard: refuse to wipe everything if local somehow
    // emptied without an explicit removal having been observed against a
    // populated previous snapshot. Saves with zero local items only proceed
    // if the previous snapshot was also empty (genuinely nothing to sync).
    if (validItems.length === 0 && previousIds.size >= BULK_DELETE_MIN) {
      console.warn('[Sync] Refusing to save empty library — looks like a transient state, not a real deletion of all items.');
      return false;
    }

    if (
      previousIds.size >= BULK_DELETE_MIN &&
      toDelete.length / previousIds.size >= BULK_DELETE_RATIO
    ) {
      console.warn(
        `[Sync] Refusing bulk library delete (${toDelete.length}/${previousIds.size}) — looks unintentional.`,
      );
      return false;
    }

    if (toDelete.length > 0) {
      console.warn('[Sync] Ignoring', toDelete.length, 'library items missing from local state — hard delete is disabled.');
    }

    if (validItems.length > 0) {
      const previousById = parseSnapshotById(lastSyncedLibSnapshot);
      const changed = validItems.filter(
        (i) => previousById.get(i.id) !== JSON.stringify(i),
      );
      if (changed.length > 0) {
        const rows = changed.map((i) => libraryItemToRow(i, userId));
        const { error } = await supabase.from('library_items').upsert(rows as any);
        if (error) {
          console.error('[Sync] Failed to save library:', error);
          toast.error('Failed to save library items.');
          return false;
        }
      }
    }

    if (epoch !== syncEpoch || syncStatus === 'signing_out' || !ownsActiveCache(userId)) return false;
    lastSyncedLibSnapshot = snap;
    rememberSyncBaseline();
    ignoreLibraryReloadUntil = Date.now() + 5000;
    return true;
  } catch (err) {
    console.error('[Sync] Library save error:', err);
    return false;
  }
  };

  libSaveInFlight = run().finally(() => {
    libSaveInFlight = null;
  });

  return libSaveInFlight;
}

async function saveCategoriesNow(userId: string): Promise<boolean> {
  const epoch = syncEpoch;
  if (!ownsActiveCache(userId)) return false;
  if (catSaveInFlight) return catSaveInFlight;
  if (syncStatus === 'signing_out') {
    console.warn('[Sync] Skipping category save — session is signing out.');
    return false;
  }

  const run = async (): Promise<boolean> => {
  const state = useLibraryStore.getState();
  const snap = snapshotCats(state.categories);

  if (snap === lastSyncedCatSnapshot) return true;

  try {
    // SAFETY: derive deletions from the last successfully-synced snapshot,
    // not from a fresh DB fetch (see saveLibraryNow for the wipe-bug history).
    const previousValues = new Set(
      lastSyncedCatSnapshot
        ? (JSON.parse(lastSyncedCatSnapshot) as Array<{ value: string }>).map((c) => c.value)
        : [],
    );
    const localValues = new Set(state.categories.map(c => c.value));
    const toDelete = Array.from(previousValues).filter((v) => !localValues.has(v));

    if (state.categories.length === 0 && previousValues.size >= BULK_DELETE_MIN) {
      console.warn('[Sync] Refusing to save empty categories — likely transient state, not a real wipe.');
      return false;
    }

    if (
      previousValues.size >= BULK_DELETE_MIN &&
      toDelete.length / previousValues.size >= BULK_DELETE_RATIO
    ) {
      console.warn(
        `[Sync] Refusing bulk category delete (${toDelete.length}/${previousValues.size}) — looks unintentional.`,
      );
      return false;
    }

    if (toDelete.length > 0) {
      console.warn('[Sync] Ignoring', toDelete.length, 'categories missing from local state — hard delete is disabled.');
    }

    if (state.categories.length > 0) {
      // Categories are keyed by `value` (unique with user_id). Diff per row.
      const previousByValue = parseSnapshotById(lastSyncedCatSnapshot);
      const changed = state.categories.filter(
        (c) => previousByValue.get(c.value) !== JSON.stringify(c),
      );
      if (changed.length > 0) {
        const rows = changed.map((c) => categoryToRow(c, userId));
        const { error } = await supabase.from('library_categories').upsert(rows as any, { onConflict: 'user_id,value' });
        if (error) return false;
      }
    }

    if (epoch !== syncEpoch || syncStatus === 'signing_out' || !ownsActiveCache(userId)) return false;
    lastSyncedCatSnapshot = snap;
    rememberSyncBaseline();
    ignoreCategoryReloadUntil = Date.now() + 5000;
    return true;
  } catch (_) {
    return false;
  }
  };

  catSaveInFlight = run().finally(() => {
    catSaveInFlight = null;
  });

  return catSaveInFlight;
}

function hasUnsavedChanges(): boolean {
  return syncStatus === 'loaded' && (
    snapshotTasks(useTaskStore.getState().tasks) !== lastSyncedTaskSnapshot ||
    snapshotLib(useLibraryStore.getState().items) !== lastSyncedLibSnapshot ||
    snapshotCats(useLibraryStore.getState().categories) !== lastSyncedCatSnapshot
  );
}

// ─── Load from DB (source of truth) ───────────────────

export async function loadFromDB(
  userId: string,
  options: { skipTasks?: boolean; skipLibrary?: boolean; skipCategories?: boolean; restart?: RestartCopy } = {}
): Promise<boolean> {
  const epoch = syncEpoch;
  if (hasUnsavedChanges() || syncStatus === 'signing_out') return false;
  try {
    syncLog('loadFromDB started', {
      platform: currentPlatform(),
      userId,
      options: { skipTasks: options.skipTasks, skipLibrary: options.skipLibrary,
        skipCategories: options.skipCategories, restarting: Boolean(options.restart) },
    });
    const [taskRes, libRes, catRes] = await Promise.all([
      options.skipTasks ? Promise.resolve({ data: null, error: null } as any) : fetchAllRows('tasks', userId),
      options.skipLibrary ? Promise.resolve({ data: null, error: null } as any) : fetchAllRows('library_items', userId),
      options.skipCategories ? Promise.resolve({ data: null, error: null } as any) : fetchAllRows('library_categories', userId),
    ]);

    if (epoch !== syncEpoch || hasUnsavedChanges() || sessionIsSigningOut() || !ownsActiveCache(userId)) return false;
    if ((!options.skipLibrary && libRes.error) || (!options.skipCategories && catRes.error)) return false;

    if (!options.skipTasks && taskRes.error) {
      console.error('[Sync] Failed to load tasks:', taskRes.error);
      toast.error('Failed to load tasks. Please refresh.');
      return false;
    }

    const remoteTasks = (taskRes.data || []).map(rowToTask);
    const hideColumnAvailable = options.skipLibrary ? libraryHideColumn : await detectLibraryHideColumn(libRes.data, userId);
    if (epoch !== syncEpoch || hasUnsavedChanges() || sessionIsSigningOut() || !ownsActiveCache(userId)) return false;
    if (!options.skipLibrary) setLibraryHideColumn(hideColumnAvailable);
    const remoteItems = (libRes.data || []).map(rowToLibraryItem);
    const remoteCategories = (catRes.data || []).map(rowToCategory);
    const cachedTaskState = options.restart?.entries['task-storage'] ? JSON.parse(options.restart.entries['task-storage']).state : null;
    const cachedTasks = cachedTaskState?.tasks ?? null;
    const cachedLibrary = options.restart?.entries['do-library-store'] ? JSON.parse(options.restart.entries['do-library-store']).state : null;
    const base = options.restart?.baseline;
    const dirtyTasks = cachedTasks && (!base || snapshotTasks(cachedTasks) !== base.tasks);
    const dirtyLibrary = cachedLibrary && (!base || snapshotLib(cachedLibrary.items || []) !== base.library);
    const dirtyCategories = cachedLibrary && (!base || snapshotCats(cachedLibrary.categories || []) !== base.categories);
    const canRestore = Boolean(base && (!dirtyTasks || snapshotTasks(remoteTasks) === base.tasks)
      && (!dirtyLibrary || snapshotLib(remoteItems) === base.library)
      && (!dirtyCategories || snapshotCats(remoteCategories) === base.categories));
    if ((dirtyTasks || dirtyLibrary || dirtyCategories) && !canRestore) {
      // Keep exact pending bytes before fresh server state overwrites this cache.
      retainOwnedReviewCopy(options.restart!);
    }

    if (!options.skipTasks) {
      const tasks = canRestore && dirtyTasks ? cachedTasks : remoteTasks;
      // Restore only UI/window preferences from the verified owner's cache;
      // never rehydrate stale tasks over the freshly loaded rows.
      const taskPrefs = options.restart ? normalizeTaskPreferences(cachedTaskState) : {};
      // Server state is not an undoable change, and earlier steps may no longer apply.
      withoutHistory(() => useTaskStore.setState({ ...taskPrefs, tasks }));
      clearHistory();
      lastSyncedTaskSnapshot = snapshotTasks(remoteTasks);
      pendingTaskSelfEchoIds.clear();
      syncLog('lastSyncedTaskSnapshot reset after load', {
        platform: currentPlatform(),
        taskCount: tasks.length,
      });
    }

    if (!options.skipLibrary || !options.skipCategories) {
      // The store persists items and categories together. Restore both in one
      // write so an interruption cannot persist items with cleared categories.
      clearHistory();
      withoutHistory(() => useLibraryStore.setState({
        // Restore only these view preferences from the verified owner's cache;
        // never rehydrate stale library content over the freshly loaded rows.
        ...(options.restart && !options.skipLibrary ? { showDetails: cachedLibrary?.showDetails === true, dueHorizon: normalizeLibraryDueHorizon(cachedLibrary?.dueHorizon, cachedLibrary?.hideFutureTasks) } : {}),
        ...(!options.skipLibrary ? { items: canRestore && dirtyLibrary ? cachedLibrary.items : remoteItems } : {}),
        ...(!options.skipCategories ? { categories: canRestore && dirtyCategories ? cachedLibrary.categories : remoteCategories } : {}),
      }));
      if (!options.skipLibrary) lastSyncedLibSnapshot = snapshotLib(remoteItems);
      if (!options.skipCategories) lastSyncedCatSnapshot = snapshotCats(remoteCategories);
    }
    rememberSyncBaseline();

    syncLog('loadFromDB completed', {
      platform: currentPlatform(),
      taskCount: options.skipTasks ? undefined : (taskRes.data || []).length,
      libraryCount: options.skipLibrary ? undefined : (libRes.data || []).length,
      categoryCount: options.skipCategories ? undefined : (catRes.data || []).length,
    });

    return true;
  } catch (err) {
    console.error('[Sync] Load error:', err);
    toast.error('Error loading data. Please refresh.');
    return false;
  }
}

// ─── Hook ──────────────────────────────────────────────

/** Module-level flag flipped to true once initial backend sync completes. */
let initialSyncComplete = false;
export function isInitialSyncComplete() {
  return initialSyncComplete;
}

export function useDataSync(user: User | null, authLoading = false) {
  const [readyUserId, setReadyUserId] = useState<string | null>(null);
  const [connectionError, setConnectionError] = useState(false);
  const initialLoadDone = useRef(false);
  const userIdRef = useRef<string | null>(null);
  const accessTokenRef = useRef<string | null>(null);
  const flushPendingWrites = useCallback(async (activeUserId: string): Promise<boolean> => {
    if (!initialLoadDone.current || userIdRef.current !== activeUserId || syncStatus !== 'loaded') return false;
    const epoch = syncEpoch;
    if (taskSaveTimeout) { clearTimeout(taskSaveTimeout); taskSaveTimeout = null; }
    if (libSaveTimeout) { clearTimeout(libSaveTimeout); libSaveTimeout = null; }
    if (catSaveTimeout) { clearTimeout(catSaveTimeout); catSaveTimeout = null; }
    try {
      const results = await Promise.all([saveTasksNow(activeUserId), saveLibraryNow(activeUserId), saveCategoriesNow(activeUserId)]);
      return results.every(Boolean) && epoch === syncEpoch && syncStatus === 'loaded' && userIdRef.current === activeUserId && !hasUnsavedChanges();
    } catch { return false; }
  }, []);

  useEffect(() => {
    if (!user) return;
    return registerDesktopRestartPreparation(() => flushPendingWrites(user.id));
  }, [flushPendingWrites, user?.id]);

  // Keep access token up to date for beforeunload
  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      accessTokenRef.current = session?.access_token ?? null;
    });
    supabase.auth.getSession().then(({ data: { session } }) => {
      accessTokenRef.current = session?.access_token ?? null;
    });
    return () => subscription.unsubscribe();
  }, []);

  // ─── Initial load & user change ──────────────────────
  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    setReadyUserId(null);
    setConnectionError(false);
    initialLoadDone.current = false;
    initialSyncComplete = false;
    userIdRef.current = null;
    const resetPreferences = ownedCacheEnabled || hadActiveSyncUser || !user;
    if (!clearAllUserState(resetPreferences)) return;
    if (!user) {
      hadActiveSyncUser = false;
      return;
    }
    hadActiveSyncUser = true;

    const initialize = async () => {
      let restart: RestartCopy | undefined;
      if (ownedCacheEnabled) {
        // A local owner label/cached session never authorizes restoration.
        const { data, error } = await supabase.auth.getUser();
        if (cancelled) return;
        if (error || data.user?.id !== user.id) { setConnectionError(true); return; }
        restart = openVerifiedOwnedCache(user.id);
        await Promise.all([useGoalsStore.persist.rehydrate(), useReflectionStore.persist.rehydrate(), useCalendarStore.persist.rehydrate()]);
        if (cancelled) return;
      }
      userIdRef.current = user.id;
      const ok = await loadFromDB(user.id, { restart });
      if (cancelled) return;
      if (ok && userIdRef.current === user.id) {
        initialLoadDone.current = true;
        initialSyncComplete = true;
        // Only allow saves once the source-of-truth load has succeeded.
        // A failed load leaves status at 'idle' so a debounced save cannot
        // push a half-empty store back at the database.
        if (syncStatus !== 'signing_out') syncStatus = 'loaded';
        setReadyUserId(user.id);
        try { window.dispatchEvent(new CustomEvent('data-sync:initial-loaded')); } catch {}
      } else { setConnectionError(true); }
    };
    void initialize().catch(() => { if (!cancelled) setConnectionError(true); });
    return () => { cancelled = true; };
  }, [user?.id, authLoading]);

  // ─── Subscribe to task store → write-through save ────
  useEffect(() => {
    if (!user) return;

    const unsub = useTaskStore.subscribe((state, previous) => {
      if (state.tasks === previous.tasks) return;
      if (!initialLoadDone.current || !userIdRef.current) return;
      if (userIdRef.current !== user.id) return;
      const userId = userIdRef.current;

      // Debounce at 300ms (short enough to catch most actions before app switch)
      if (taskSaveTimeout) clearTimeout(taskSaveTimeout);
      taskSaveTimeout = setTimeout(() => {
        taskSaveTimeout = null;
        void saveTasksNow(userId);
      }, 300);
    });

    return () => {
      unsub();
      // Flush pending save immediately on cleanup
      if (taskSaveTimeout && userIdRef.current) {
        clearTimeout(taskSaveTimeout);
        taskSaveTimeout = null;
        saveTasksNow(userIdRef.current);
      }
    };
  }, [user?.id]);

  // ─── Subscribe to library store → write-through save ─
  useEffect(() => {
    if (!user) return;

    const unsub = useLibraryStore.subscribe((state, previous) => {
      if (state.items === previous.items && state.categories === previous.categories) return;
      if (!initialLoadDone.current || !userIdRef.current) return;
      if (userIdRef.current !== user.id) return;
      const userId = userIdRef.current;

      if (libSaveTimeout) clearTimeout(libSaveTimeout);
      libSaveTimeout = setTimeout(() => {
        libSaveTimeout = null;
        void saveLibraryNow(userId);
      }, 300);

      if (catSaveTimeout) clearTimeout(catSaveTimeout);
      catSaveTimeout = setTimeout(() => {
        catSaveTimeout = null;
        void saveCategoriesNow(userId);
      }, 300);
    });

    return () => {
      unsub();
      if (libSaveTimeout && userIdRef.current) {
        clearTimeout(libSaveTimeout);
        libSaveTimeout = null;
        saveLibraryNow(userIdRef.current);
      }
      if (catSaveTimeout && userIdRef.current) {
        clearTimeout(catSaveTimeout);
        catSaveTimeout = null;
        saveCategoriesNow(userIdRef.current);
      }
    };
  }, [user?.id]);

  // ─── Realtime: live updates from other devices ───────
  useEffect(() => {
    if (!user) return;

    let reloadTimeout: ReturnType<typeof setTimeout> | null = null;
    const taskWritePending = () => Boolean(taskSaveTimeout || taskSaveInFlight);
    const anyWritePending = () => Boolean(taskSaveTimeout || libSaveTimeout || catSaveTimeout || taskSaveInFlight || libSaveInFlight || catSaveInFlight);
    const pruneSelfEchoIds = () => {
      const now = Date.now();
      pendingTaskSelfEchoIds.forEach((expiresAt, id) => {
        if (expiresAt <= now) pendingTaskSelfEchoIds.delete(id);
      });
    };
    const shouldIgnoreTaskEvent = (payload: any) => {
      pruneSelfEchoIds();
      const rowId = payload?.new?.id ?? payload?.old?.id;
      const now = Date.now();
      if (rowId && pendingTaskSelfEchoIds.get(rowId) && (pendingTaskSelfEchoIds.get(rowId) as number) > now) {
        syncLog('realtime event ignored (self echo)', {
          platform: currentPlatform(),
          table: 'tasks',
          action: payload?.eventType,
          id: rowId,
          ignoreTaskReloadUntil,
          pendingSaveTimer: Boolean(taskSaveTimeout),
        });
        pendingTaskSelfEchoIds.delete(rowId);
        return true;
      }
      return false;
    };
    const scheduleReload = (source: { table: SyncTable; action: string; id?: string | null; reason: string }) => {
      syncLog('scheduleReload called', {
        platform: currentPlatform(),
        ...source,
        ignoreTaskReloadUntil,
        pendingSaveTimer: Boolean(taskSaveTimeout || libSaveTimeout || catSaveTimeout),
        taskSaveInFlight: Boolean(taskSaveInFlight),
        libSaveInFlight: Boolean(libSaveInFlight),
        catSaveInFlight: Boolean(catSaveInFlight),
      });
      if (!initialLoadDone.current || userIdRef.current !== user.id) return;
      // If a local save is pending, wait for it to flush so we don't clobber in-flight edits
      if (anyWritePending()) {
        syncLog('scheduleReload skipped; retrying after pending write', {
          platform: currentPlatform(),
          ...source,
          pendingSaveTimer: Boolean(taskSaveTimeout || libSaveTimeout || catSaveTimeout),
        });
        if (reloadTimeout) clearTimeout(reloadTimeout);
        reloadTimeout = setTimeout(() => scheduleReload(source), RELOAD_RETRY_MS);
        return;
      }
      if (hasUnsavedChanges()) return;
      if (reloadTimeout) clearTimeout(reloadTimeout);
      reloadTimeout = setTimeout(() => {
        if (userIdRef.current === user.id) {
          syncLog('realtime change detected — refetching', {
            platform: currentPlatform(),
            ...source,
          });
          loadFromDB(user.id, {
            skipTasks: false,
            skipLibrary: false,
            skipCategories: false,
          });
        }
      }, RELOAD_DEBOUNCE_MS);
    };

    const handleRealtimeEvent = (table: SyncTable) => (payload: any) => {
      const rowId = payload?.new?.id ?? payload?.old?.id ?? null;
      const action = payload?.eventType ?? 'UNKNOWN';
      const source = { table, action, id: rowId, reason: 'realtime' };
      syncLog('realtime event received', {
        platform: currentPlatform(),
        ...source,
        ignoreTaskReloadUntil,
        pendingSaveTimer: Boolean(taskSaveTimeout || libSaveTimeout || catSaveTimeout),
        taskWritePending: taskWritePending(),
      });
      if (table === 'tasks' && shouldIgnoreTaskEvent(payload)) return;
      scheduleReload(source);
    };

    const channel = supabase
      .channel(`user-data-${user.id}`)
      .on('postgres_changes' as any, { event: '*', schema: 'public', table: 'tasks', filter: `user_id=eq.${user.id}` }, handleRealtimeEvent('tasks'))
      .on('postgres_changes' as any, { event: '*', schema: 'public', table: 'library_items', filter: `user_id=eq.${user.id}` }, handleRealtimeEvent('library_items'))
      .on('postgres_changes' as any, { event: '*', schema: 'public', table: 'library_categories', filter: `user_id=eq.${user.id}` }, handleRealtimeEvent('library_categories'))
      .subscribe((status) => {
        syncLog('realtime subscription status', {
          platform: currentPlatform(),
          status,
        });
      });

    syncLog('realtime subscription created', {
      platform: currentPlatform(),
      channel: `user-data-${user.id}`,
    });

    return () => {
      if (reloadTimeout) clearTimeout(reloadTimeout);
      supabase.removeChannel(channel);
    };
  }, [user?.id]);

  // One activity source per platform, one flush/read per foreground edge.
  useEffect(() => {
    if (!user) return;
    const refresh = createForegroundRefresh({
      isCurrent: () => userIdRef.current === user.id && initialLoadDone.current,
      flush: () => flushPendingWrites(user.id),
      load: async () => {
        const ok = await loadFromDB(user.id);
        if (ok && userIdRef.current === user.id) initialLoadDone.current = true;
        return ok;
      },
      entry: (generation, phase) => emitEntryRefresh({ userId: user.id, generation, phase }),
    });
    const removeActivity = subscribeAppActivity(active => { void refresh.activity(active); });

    // Also flush on beforeunload
    const handleBeforeUnload = () => {
      if (userIdRef.current && initialLoadDone.current && syncStatus === 'loaded') {
        // Cancel debounce and save synchronously via sendBeacon as best-effort
        if (taskSaveTimeout) { clearTimeout(taskSaveTimeout); taskSaveTimeout = null; }
        if (libSaveTimeout) { clearTimeout(libSaveTimeout); libSaveTimeout = null; }

        // sendBeacon needs auth header — use REST API with apikey
        const url = import.meta.env.VITE_SUPABASE_URL;
        const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
        if (!url || !key) return;

        const state = useTaskStore.getState();
        const validTasks = state.tasks.filter(t => isValidUUID(t.id));
        if (validTasks.length > 0 && snapshotTasks(state.tasks) !== lastSyncedTaskSnapshot) {
          const rows = validTasks.map(t => taskToRow(t, userIdRef.current!));
          try {
            // Use fetch with keepalive instead of sendBeacon for auth headers
            fetch(`${url}/rest/v1/tasks?on_conflict=id`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'apikey': key,
                'Authorization': `Bearer ${accessTokenRef.current || key}`,
                'Prefer': 'resolution=merge-duplicates',
              },
              body: JSON.stringify(rows),
              keepalive: true,
            }).catch(() => {});
          } catch (_) {}
        }
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      refresh.dispose();
      removeActivity();
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [flushPendingWrites, user?.id]);

  return { ready: readyUserId === user?.id, connectionError };
}
