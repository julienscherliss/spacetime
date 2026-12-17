import { useEffect, useState } from 'react';
import type { Task } from '@/store/taskStore';
import { getEntryCount } from '@/hooks/useEntryHint';
import { useQuickAddStore } from '@/store/quickAddStore';
import { useLibraryDragStore } from '@/store/libraryDragStore';
import { useCarryStore } from '@/store/carryStore';
import { useTouchDragStore } from '@/store/touchDragStore';

const FIRST_SEEN_KEY = 'spacetime_first_seen_at';
/** Show empty-calendar onboarding hint during the first 4 days of use. */
export const EMPTY_HINT_MAX_AGE_MS = 4 * 24 * 60 * 60 * 1000;
/** Once a user has created at least 5 tasks, they already know the interaction. */
export const EMPTY_HINT_MAX_TASKS = 5;

export function getOrInitFirstSeenAt(nowMs: number = Date.now()): number {
  try {
    const raw = localStorage.getItem(FIRST_SEEN_KEY);
    if (raw) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    localStorage.setItem(FIRST_SEEN_KEY, String(nowMs));
    return nowMs;
  } catch {
    return nowMs;
  }
}

export function isWithinFirstFewDays(
  tasks: Task[],
  todayStr: string,
  nowMs: number = Date.now(),
): boolean {
  const firstSeenAt = getOrInitFirstSeenAt(nowMs);
  if (nowMs - firstSeenAt >= EMPTY_HINT_MAX_AGE_MS) return false;
  if (getEntryCount() >= EMPTY_HINT_MAX_TASKS) return false;
  if (tasks.filter((t) => t.archiveReason !== 'deleted').length >= EMPTY_HINT_MAX_TASKS) return false;

  const d = new Date(todayStr + 'T12:00:00');
  d.setDate(d.getDate() - 7);
  const sevenDaysAgo = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const hasRecentCompletion = tasks.some(
    (t) => t.completed && !!t.date && t.date >= sevenDaysAgo && t.date <= todayStr,
  );
  if (hasRecentCompletion) return false;

  return true;
}

export function useEmptyCalendarHint({
  isEmpty,
  tasks,
  today,
  viewKey,
}: {
  isEmpty: boolean;
  tasks: Task[];
  today: string;
  viewKey: string;
}) {
  const [ready, setReady] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  const quickAddOpen = useQuickAddStore((s) => s.open);
  const libDragActive = useLibraryDragStore((s) => s.active);
  const carryActive = useCarryStore((s) => !!s.carried);
  const touchDragActive = useTouchDragStore((s) => !!s.dragging);

  // Brief delay avoids flashing before initial data finishes hydrating.
  useEffect(() => {
    const t = window.setTimeout(() => setReady(true), 800);
    return () => window.clearTimeout(t);
  }, []);

  // Re-evaluate fresh when switching to another empty day/week.
  useEffect(() => {
    setDismissed(false);
  }, [viewKey]);

  // Immediately fade away when starting Quick Add or dragging/carrying a task.
  useEffect(() => {
    if (quickAddOpen || libDragActive || carryActive || touchDragActive) {
      setDismissed(true);
    }
  }, [quickAddOpen, libDragActive, carryActive, touchDragActive]);

  // Also fade immediately on printable keydown (typing anywhere to start quick-add).
  useEffect(() => {
    if (!isEmpty || dismissed) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.length === 1) setDismissed(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isEmpty, dismissed]);

  const visible =
    ready &&
    isEmpty &&
    !dismissed &&
    !quickAddOpen &&
    !libDragActive &&
    !carryActive &&
    !touchDragActive &&
    isWithinFirstFewDays(tasks, today);

  const handleGridInteract = () => {
    if (!dismissed) setDismissed(true);
  };

  return { visible, handleGridInteract };
}
