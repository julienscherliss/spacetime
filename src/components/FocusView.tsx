import { taskHaptic } from '@/native/taskHaptics';
import { useState, useRef, useCallback, useEffect, useLayoutEffect, useMemo } from 'react';
import { describeDue } from '@/lib/dueLabel';
import { motion, AnimatePresence } from 'framer-motion';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useTimezoneStore } from '@/store/timezoneStore';
import { toast } from 'sonner';
import { canAdjustFocusTask, continueLater, extendFocusTask, FOCUS_GRACE_MINUTES, getContinueLaterSplit } from '@/lib/focusActions';
import { scheduleLibraryItem } from '@/lib/scheduleLibraryItem';
import { uploadAttachments, attachmentMimeType } from '@/lib/attachmentFiles';
import { useCurrentTime, timeToMinutes, minutesToTime, snapTo15, formatTime12h } from '@/hooks/useCurrentTime';
import { ChevronUp, ChevronDown, Paperclip, ExternalLink, Pencil, Plus, Tag, Clock, CalendarDays, Check, X } from 'lucide-react';
import { AttachmentLightbox } from '@/components/AttachmentLightbox';
import { TagAutocomplete } from '@/components/TagAutocomplete';
import { DuePanel, SheetSwap, TagPanel } from '@/components/SheetPanels';
import { SegmentedProgressRing } from '@/components/SegmentedProgressRing';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { autosizeTextarea } from '@/lib/autosizeTextarea';
import { useTrackpadSwipe } from '@/hooks/useTrackpadSwipe';
import { GroupListRow } from '@/components/GroupListRow';
import { parseSubtaskText } from '@/lib/parseSubtaskText';
import { splitInlineLinks } from '@/lib/inlineLinks';
import { TextWithLinks } from '@/components/TextWithLinks';
import { isIOSNative } from '@/utils/nativePlatform';
import { useFocusActivity, focusWindow } from '@/store/focusActivityStore';
import './focus.css';

import { getFocusSchedule, resolveFocusTask } from '@/lib/appEntryDestination';

type FocusPanel = 'completed' | 'main' | 'detail';
const PANEL_ORDER: Record<FocusPanel, number> = { completed: -1, main: 0, detail: 1 };

function formatDurationCompact(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

function formatShortClock(timeOrMins: string | number): string {
  return formatTime12h(timeOrMins).replace(':00', '').toLowerCase();
}

/** "10 am – 1 pm", "9:30–11 am". */
function timeRange(start: number, finish: number) {
  const part = (mins: number) => {
    const [clock, period] = formatTime12h(mins).split(' ');
    return { clock: clock.replace(/:00$/, ''), period: period.toLowerCase() };
  };
  const a = part(start), b = part(finish);
  return a.period === b.period ? `${a.clock}–${b.clock} ${b.period}` : `${a.clock} ${a.period} – ${b.clock} ${b.period}`;
}

function computeFluidRingSize(width: number, height: number): number {
  const w = width > 0 ? width : (typeof window !== 'undefined' ? window.innerWidth : 1024);
  const h = height > 0 ? height : (typeof window !== 'undefined' ? window.innerHeight - 64 : 800);
  // Leave room for two title lines and the next task on short phones.
  const byHeight = h < 600 ? 220 - (600 - h) * 0.42 : h - 380;
  return Math.round(Math.min(300, Math.max(176, Math.min(byHeight, w - 48))));
}

function useFluidFocusRing(containerRef: React.RefObject<HTMLDivElement | null>): number {
  const [size, setSize] = useState(() => computeFluidRingSize(0, 0));

  useLayoutEffect(() => {
    const update = () => {
      const el = containerRef.current;
      const rect = el?.getBoundingClientRect();
      const compact = window.matchMedia('(min-width: 768px)').matches && !document.documentElement.classList.contains('comfort');
      setSize(Math.round(computeFluidRingSize(rect?.width ?? 0, rect?.height ?? 0) * (compact ? .8 : 1)));
    };
    update();
    window.addEventListener('resize', update);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
      ro = new ResizeObserver(update);
      ro.observe(containerRef.current);
    }
    return () => {
      window.removeEventListener('resize', update);
      ro?.disconnect();
    };
  }, [containerRef]);

  return size;
}

const panelVariants = {
  enter: (dir: number) => ({ opacity: 0, y: dir > 0 ? 48 : -48 }),
  center: { opacity: 1, y: 0 },
  exit: (dir: number) => ({ opacity: 0, y: dir > 0 ? -48 : 48 }),
};

// ── URL detection helper ──
function linkify(text: string) {
  const urlRegex = /(https?:\/\/[^\s]+)/g;
  const parts = text.split(urlRegex);
  return parts.map((part, i) => {
    if (urlRegex.test(part)) {
      urlRegex.lastIndex = 0;
      const display = part.replace(/^https?:\/\/(www\.)?/, '').slice(0, 40);
      return (
        <a
          key={i}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-2 decoration-foreground/25 hover:decoration-foreground/50 transition-colors inline-flex items-center gap-1"
        >
          {display}
          <ExternalLink size={10} className="opacity-50" />
        </a>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

interface CompletedRecord {
  id: string;
  title: string;
  worked: number;
  scheduled: number;
}

export function FocusView() {
  const { tasks, routinesEnabled, updateTask, completeTask, uncompleteTask, completeChild, setEditingTask } = useTaskStore();
  const { minutes: nowMinutes, dateStr: today } = useCurrentTime(1000);
  const entryPanel = useTaskStore(s => s.focusEntryPanel);
  const [activePanel, setActivePanel] = useState<FocusPanel>(() => useTaskStore.getState().focusEntryPanel || 'main');
  const [navDir, setNavDir] = useState(1);
  const [lastCompleted, setLastCompleted] = useState<CompletedRecord | null>(null);
  const [chooserOpen, setChooserOpen] = useState(false);

  const navigatePanel = useCallback((next: FocusPanel | ((prev: FocusPanel) => FocusPanel)) => {
    setActivePanel((prev) => {
      const target = typeof next === 'function' ? next(prev) : next;
      if (target !== prev) {
        setNavDir(PANEL_ORDER[target] >= PANEL_ORDER[prev] ? 1 : -1);
      }
      return target;
    });
  }, []);

  useLayoutEffect(() => {
    if (!entryPanel) return;
    navigatePanel(entryPanel);
    useTaskStore.setState({ focusEntryPanel: null });
  }, [entryPanel, navigatePanel]);

  // Hold-to-complete state (restricted to the timer ring itself)
  const [holdProgress, setHoldProgress] = useState(0);
  const holdProgressRef = useRef(0);
  const holdTimerRef = useRef<number | null>(null);
  const holdStartRef = useRef<number>(0);
  const HOLD_DURATION = 800;

  // Scroll containers for boundary-aware swipe gestures
  const focusContainerRef = useRef<HTMLDivElement>(null);
  const completedScrollRef = useRef<HTMLDivElement>(null);
  const detailScrollRef = useRef<HTMLDivElement>(null);
  const touchStartRef = useRef<{ y: number; atTop: boolean; atBottom: boolean; blocked: boolean }>({
    y: 0, atTop: true, atBottom: true, blocked: false,
  });

  // All today tasks (for Today panel) — include completed tasks (even if archived)
  const allTodayTasks = tasks
    .filter((t) => !t.inWaitingRoom && t.date === today && t.archiveReason !== 'deleted' && t.archiveReason !== 'archived' &&
      !(!routinesEnabled && t.isRoutine !== false && t.type === 'recurring'))
    .sort((a, b) => {
      if (!a.time && !b.time) return 0;
      if (!a.time) return 1;
      if (!b.time) return -1;
      return a.time.localeCompare(b.time);
    });

  const schedule = getFocusSchedule(tasks, today, nowMinutes, routinesEnabled);
  const todayTasks = schedule.roots;
  const completedToday = allTodayTasks.filter(t => t.completed);

  // Grace period: keep overdue task in focus for 5 minutes
  const overdueGraceRef = useRef<{ taskId: string; expiredAt: number } | null>(null);
  const [hasExpiredOverdue, setHasExpiredOverdue] = useState(false);

  const naturalActiveTask = schedule.activeRoot;

  const graceTask = (() => {
    const justEnded = todayTasks
      .filter((t) => {
        if (!t.time) return false;
        const end = timeToMinutes(t.time) + (t.duration || 30);
        return nowMinutes >= end && nowMinutes < end + FOCUS_GRACE_MINUTES;
      })
      .sort((a, b) => {
        const endA = timeToMinutes(a.time!) + (a.duration || 30);
        const endB = timeToMinutes(b.time!) + (b.duration || 30);
        return endB - endA;
      });
    return justEnded[0] || null;
  })();

  useEffect(() => {
    if (graceTask) {
      if (!overdueGraceRef.current || overdueGraceRef.current.taskId !== graceTask.id) {
        const endMin = timeToMinutes(graceTask.time!) + (graceTask.duration || 30);
        overdueGraceRef.current = { taskId: graceTask.id, expiredAt: endMin };
      }
      setHasExpiredOverdue(false);
    } else if (overdueGraceRef.current) {
      setHasExpiredOverdue(nowMinutes >= overdueGraceRef.current.expiredAt + FOCUS_GRACE_MINUTES);
      overdueGraceRef.current = null;
    }
  }, [graceTask, nowMinutes]);

  useEffect(() => {
    if (activePanel === 'completed') setHasExpiredOverdue(false);
  }, [activePanel]);

  const rawActiveTask = graceTask || naturalActiveTask;
  const isGracePeriod = !!graceTask;
  const { activeTask, parentGroup } = resolveFocusTask(rawActiveTask, schedule.eligible, nowMinutes);

  const endMinOf = (t: Task) => timeToMinutes(t.time!) + (t.duration || 30);

  // Overdue tasks: ended but not completed, not activeTask, past grace
  const overdueTasks = todayTasks.filter((t) => {
    if (!t.time || t.id === activeTask?.id) return false;
    return nowMinutes >= endMinOf(t) + FOCUS_GRACE_MINUTES;
  });

  // Single authoritative focused task shared across Main, Details, and Today
  const oldestOverdue = overdueTasks.reduce<Task | undefined>((oldest, candidate) =>
    !oldest || endMinOf(candidate) < endMinOf(oldest) ? candidate : oldest, undefined);
  const focusedTask = activeTask ?? oldestOverdue;

  const elapsed = focusedTask?.time ? nowMinutes - timeToMinutes(focusedTask.time) : 0;
  const remaining = focusedTask ? (focusedTask.duration || 30) - elapsed : 0;
  const nextTask = (isGracePeriod && naturalActiveTask) ||
    todayTasks.find(t => t.id !== focusedTask?.id && timeToMinutes(t.time!) > nowMinutes);

  const completedCount = completedToday.length;

  // Keep lastCompleted only while that task remains completed in store
  const activeCompletedRecord = useMemo(() => {
    if (!lastCompleted) return null;
    const live = tasks.find((t) => t.id === lastCompleted.id);
    if (!live || !live.completed || live.archiveReason === 'deleted' || live.archiveReason === 'archived') return null;
    return { ...lastCompleted, worked: live.duration ?? lastCompleted.worked };
  }, [lastCompleted, tasks]);

  // Complete a task accurately (preserving scheduled duration when finishing early)
  const completeFromFocus = useCallback((target: Task, held = false) => {
    const scheduled = target.duration || 30;
    let workedMinutes: number | undefined;
    if (target.time && !target.groupId) {
      const start = timeToMinutes(target.time);
      const end = start + scheduled;
      if (nowMinutes >= start && nowMinutes < end) {
        const snapped = snapTo15(nowMinutes - start);
        if (snapped < scheduled) {
          workedMinutes = snapped;
        }
      }
    }
    const recorded = workedMinutes ?? scheduled;
    if (target.groupId) {
      completeChild(target.id);
    } else {
      completeTask(target.id, workedMinutes);
    }
    if (held) {
      const count = Number(localStorage.getItem('focus-hold-completions')) || 0;
      localStorage.setItem('focus-hold-completions', String(count + 1));
    }
    setLastCompleted({ id: target.id, title: target.title, worked: recorded, scheduled });
    setChooserOpen(false);

    // Free time has its own persistent correction and Undo controls.
    const after = getFocusSchedule(useTaskStore.getState().tasks, today, nowMinutes, routinesEnabled);
    if (!after.roots.some(t => timeToMinutes(t.time!) <= nowMinutes)) return;
    toast.success(
      workedMinutes !== undefined
        ? `${target.title} · ${formatDurationCompact(recorded)} recorded`
        : `${target.title} completed`,
      {
        action: {
          label: 'Undo',
          onClick: () => {
            useTaskStore.getState().uncompleteTask(target.id);
            setLastCompleted((cur) => (cur?.id === target.id ? null : cur));
          },
        },
      },
    );
  }, [today, nowMinutes, routinesEnabled, completeTask, completeChild]);

  // Hold-to-complete handlers (attached strictly to the timer ring itself)
  const startHold = useCallback(() => {
    if (!focusedTask) return;
    if (holdTimerRef.current) cancelAnimationFrame(holdTimerRef.current);
    holdStartRef.current = Date.now();
    holdProgressRef.current = 0.04;
    setHoldProgress(0.04);
    if (navigator.vibrate) navigator.vibrate(10);

    const tick = () => {
      const el = Date.now() - holdStartRef.current;
      const p = Math.min(1, 0.04 + (el / HOLD_DURATION) * 0.96);
      holdProgressRef.current = p;
      setHoldProgress(p);
      if (p >= 1) {
        holdProgressRef.current = 0;
        setHoldProgress(0);
        holdTimerRef.current = null;
        completeFromFocus(focusedTask, true);
        taskHaptic('complete');
        return;
      }
      holdTimerRef.current = requestAnimationFrame(tick);
    };
    holdTimerRef.current = requestAnimationFrame(tick);
  }, [focusedTask, completeFromFocus]);

  const cancelHold = useCallback(() => {
    if (holdTimerRef.current) {
      cancelAnimationFrame(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    const startVal = holdProgressRef.current;
    if (startVal <= 0) return;
    const startTime = Date.now();
    const reverseDuration = 220;
    const reverseStep = () => {
      const elapsedMs = Date.now() - startTime;
      const p = Math.max(0, startVal * (1 - elapsedMs / reverseDuration));
      holdProgressRef.current = p;
      setHoldProgress(p);
      if (p > 0) {
        holdTimerRef.current = requestAnimationFrame(reverseStep);
      } else {
        holdTimerRef.current = null;
      }
    };
    holdTimerRef.current = requestAnimationFrame(reverseStep);
  }, []);

  // Boundary-aware touch swipe handlers (never interrupt scrolling long subtask lists)
  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    const target = e.target as HTMLElement | null;
    const blocked = Boolean(
      chooserOpen ||
      target?.closest('input, textarea, [contenteditable], [role="dialog"], [data-focus-ring]'),
    );
    const scroller = target?.closest<HTMLElement>('.paper-focus-scroll');
    const atTop = !scroller || scroller.scrollTop <= 2;
    const atBottom = !scroller || scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
    touchStartRef.current = { y: e.touches[0].clientY, atTop, atBottom, blocked };
  }, [chooserOpen]);

  const handleTouchEnd = useCallback((e: React.TouchEvent) => {
    const { y, atTop, atBottom, blocked } = touchStartRef.current;
    if (blocked) return;
    const deltaY = e.changedTouches[0].clientY - y;
    const threshold = 60;
    if (Math.abs(deltaY) < threshold) return;
    if (deltaY < -threshold && atBottom) {
      if (activePanel === 'main' && focusedTask) navigatePanel('detail');
      else if (activePanel === 'completed') navigatePanel('main');
    } else if (deltaY > threshold && atTop) {
      if (activePanel === 'main') navigatePanel('completed');
      else if (activePanel === 'detail') navigatePanel('main');
    }
  }, [activePanel, focusedTask, navigatePanel]);

  // Trackpad vertical swipe guarded against active scroll containers
  useTrackpadSwipe({
    direction: 'vertical',
    containerRef: focusContainerRef,
    threshold: 120,
    canTrigger: useCallback((dir: 'positive' | 'negative', e: WheelEvent) => {
      if (chooserOpen) return false;
      const target = e.target as HTMLElement | null;
      if (target?.closest('[role="dialog"], [data-radix-popper-content-wrapper]')) return false;
      if (activePanel === 'main' && dir === 'negative' && !focusedTask) return false;
      const scroller = target?.closest('.paper-focus-scroll') as HTMLElement | null;
      if (scroller) {
        if (dir === 'positive' && scroller.scrollTop > 2) return false;
        if (dir === 'negative' && scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 2) return false;
      }
      return true;
    }, [activePanel, chooserOpen, focusedTask]),
    onSwipeNegative: useCallback(() => {
      navigatePanel((p) => (p === 'main' && focusedTask ? 'detail' : p === 'completed' ? 'main' : p));
    }, [focusedTask, navigatePanel]),
    onSwipePositive: useCallback(() => {
      navigatePanel((p) => (p === 'main' ? 'completed' : p === 'detail' ? 'main' : p));
    }, [navigatePanel]),
  });

  // A pending hold must never complete a task after leaving the timer.
  useEffect(() => {
    if (focusedTask?.id) setChooserOpen(false);
    setHoldProgress(0);
    const stop = () => {
      if (holdTimerRef.current !== null) cancelAnimationFrame(holdTimerRef.current);
      holdTimerRef.current = null;
      holdProgressRef.current = 0;
    };
    const onBlur = () => { stop(); setHoldProgress(0); };
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('blur', onBlur);
      stop();
    };
  }, [activePanel, focusedTask?.id]);

  const ringSize = useFluidFocusRing(focusContainerRef);
  const showNavigation = activePanel === 'main' && !chooserOpen;

  // Tapping active task opens Focus Details; other tasks open the task editor cleanly
  const handleDayListTap = useCallback((taskId: string) => {
    if (focusedTask && taskId === focusedTask.id) {
      navigatePanel('detail');
      return;
    }
    setEditingTask(taskId);
  }, [focusedTask, navigatePanel, setEditingTask]);

  // A single pointer click opens after the same 400ms window as Day/Week.
  // Keep the pending tap at the panel level so switching views cannot open a
  // stale editor, and read the live task when toggling completion.
  const pendingTodayTap = useRef<{ id: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const openTodayTaskRef = useRef(handleDayListTap);
  openTodayTaskRef.current = handleDayListTap;
  const cancelTodayTap = useCallback(() => {
    if (pendingTodayTap.current) clearTimeout(pendingTodayTap.current.timer);
    pendingTodayTap.current = null;
  }, []);
  useEffect(() => cancelTodayTap, [activePanel, cancelTodayTap]);

  const handleDayListPress = useCallback((id: string, keyboard: boolean) => {
    const previous = pendingTodayTap.current;
    cancelTodayTap();
    if (keyboard) {
      openTodayTaskRef.current(id);
      return;
    }
    if (previous?.id === id) {
      const store = useTaskStore.getState();
      const live = store.tasks.find(t => t.id === id && t.archiveReason !== 'deleted' && t.archiveReason !== 'archived');
      if (!live) return;
      if (live.completed) store.uncompleteTask(id);
      else store.completeTask(id);
      taskHaptic('complete');
      return;
    }
    pendingTodayTap.current = {
      id,
      timer: setTimeout(() => {
        pendingTodayTap.current = null;
        openTodayTaskRef.current(id);
      }, 400),
    };
  }, [cancelTodayTap]);

  return (
    <div
      ref={focusContainerRef}
      className="paper-focus relative overflow-hidden bg-background font-display text-foreground"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {showNavigation && (
        <motion.div
          className={cn('paper-focus-shortcuts', !focusedTask && 'is-free')}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.3, delay: 0.15 }}
        >
          <button
            type="button"
            aria-label="Today’s schedule"
            onClick={() => navigatePanel('completed')}
            className={cn('paper-focus-nav-trigger', hasExpiredOverdue && 'is-overdue')}
          >
            <ChevronUp size={15} strokeWidth={1.6} aria-hidden="true" />
            <span>Today</span>
          </button>
          {focusedTask && (
            <button
              type="button"
              aria-label="Task details"
              onClick={() => navigatePanel('detail')}
              className="paper-focus-nav-trigger"
            >
              <span>Details</span>
              <ChevronDown size={15} strokeWidth={1.6} aria-hidden="true" />
            </button>
          )}
        </motion.div>
      )}

      <AnimatePresence mode="wait" custom={navDir} initial={false}>
        {activePanel === 'completed' && (
          <motion.div
            key="completed"
            custom={navDir}
            variants={panelVariants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            className="absolute inset-0"
          >
            <FocusDayListPanel
              scrollRef={completedScrollRef}
              allTodayTasks={allTodayTasks}
              completedCount={completedCount}
              nowMinutes={nowMinutes}
              focusedTask={focusedTask}
              focusedRemaining={remaining}
              onTaskTap={id => { cancelTodayTap(); handleDayListTap(id); }}
              onTaskPress={handleDayListPress}
              onBack={() => navigatePanel('main')}
            />
          </motion.div>
        )}

        {activePanel === 'main' && (
          <motion.div
            key="main"
            custom={navDir}
            variants={panelVariants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            className="absolute inset-0"
          >
            <MainFocusPanel
              focusedTask={focusedTask}
              activeTask={activeTask}
              parentGroup={parentGroup}
              nextTask={nextTask}
              remaining={remaining}
              nowMinutes={nowMinutes}
              today={today}
              ringSize={ringSize}
              holdProgress={holdProgress}
              onHoldStart={startHold}
              onHoldEnd={cancelHold}
              onOpenDetail={() => navigatePanel('detail')}
              overdueTasks={overdueTasks}
              isGracePeriod={isGracePeriod}
              chooserOpen={chooserOpen}
              onOpenChooser={() => setChooserOpen(true)}
              onCloseChooser={() => setChooserOpen(false)}
              lastCompleted={activeCompletedRecord}
              onUndoCompleted={(id) => {
                uncompleteTask(id);
                setLastCompleted(null);
              }}
              onAdjustWorked={(id, delta) => {
                const live = useTaskStore.getState().tasks.find((t) => t.id === id);
                if (!live) return;
                const next = Math.max(0, Math.min(24 * 60, (live.duration ?? 0) + delta));
                updateTask(id, { duration: next });
                setLastCompleted((cur) => (cur && cur.id === id ? { ...cur, worked: next } : cur));
              }}
            />
          </motion.div>
        )}

        {activePanel === 'detail' && (
          <motion.div
            key="detail"
            custom={navDir}
            variants={panelVariants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            className="absolute inset-0"
          >
            <div
              ref={detailScrollRef}
              className="paper-focus-scroll h-full flex flex-col pt-2 pb-12 px-5 sm:px-6 overflow-y-auto"
            >
              <TaskDetailPanel
                key={focusedTask?.id || 'empty'}
                onBack={() => navigatePanel('main')}
                onContinued={() => navigatePanel('main')}
                task={focusedTask}
                isActiveFocus={!!activeTask}
                nextTask={nextTask}
                nowMinutes={nowMinutes}
                today={today}
                onUpdateTask={updateTask}
                onCompleteTask={(t) => {
                  completeFromFocus(t);
                  navigatePanel('main');
                }}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ── Focus Day List Panel (swipe-down top view) ──
interface FocusDayListPanelProps {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  allTodayTasks: ReturnType<typeof useTaskStore.getState>['tasks'];
  completedCount: number;
  nowMinutes: number;
  focusedTask: Task | undefined;
  focusedRemaining: number;
  onTaskTap: (id: string) => void;
  onTaskPress: (id: string, keyboard: boolean) => void;
  onBack: () => void;
}

function FocusDayListPanel({
  scrollRef,
  allTodayTasks,
  completedCount,
  nowMinutes,
  focusedTask,
  focusedRemaining,
  onTaskTap,
  onTaskPress,
  onBack,
}: FocusDayListPanelProps) {
  const activeRowRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (activeRowRef.current && scrollRef.current) {
      const container = scrollRef.current;
      const row = activeRowRef.current;
      const containerHeight = container.clientHeight;
      const rowTop = row.offsetTop;
      const rowHeight = row.offsetHeight;
      container.scrollTop = rowTop - containerHeight / 2 + rowHeight / 2;
    }
  }, [scrollRef]);

  return (
    <div className="relative h-full w-full">
      <div
        ref={scrollRef}
        className="paper-focus-scroll h-full flex flex-col pt-8 pb-2 px-5 sm:px-6 overflow-y-auto"
      >
        <div className="paper-focus-today flex-1 flex flex-col min-h-full">
          {/* Header: Today left, 0 / 2 right */}
          <div className="paper-focus-today-head">
            <h1 className="paper-focus-today-heading">Today</h1>
            <span className="paper-focus-today-count" title="Completed today">
              {completedCount} / {allTodayTasks.length}
            </span>
          </div>

          {/* Task list */}
          <div className="flex-1 flex flex-col">
            {allTodayTasks.length === 0 ? (
              <div className="py-16 text-center">
                <p className="paper-focus-free-until">Nothing scheduled today</p>
              </div>
            ) : (
              allTodayTasks.filter((t) => !t.groupId).map((task) => {
                if (task.type === 'group') {
                  return (
                    <GroupListRow
                      key={task.id}
                      group={task}
                      onGroupTap={onTaskTap}
                      renderChild={(child) => renderFocusRow(child, child.id === focusedTask?.id, true)}
                    />
                  );
                }
                const isCurrent = task.id === focusedTask?.id;
                return renderFocusRow(task, isCurrent, false);
              })
            )}
          </div>

          {/* Consistently positioned return control at bottom */}
          <div className="pt-8 flex justify-center">
            <button
              type="button"
              aria-label="Back to focus"
              onClick={onBack}
              className="paper-focus-nav-trigger"
            >
              <span>Back to Focus</span>
              <ChevronDown size={15} strokeWidth={1.6} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  function renderFocusRow(task: Task, isCurrent: boolean, isChild: boolean) {
    const isOverdue = !task.completed && task.time &&
      nowMinutes >= timeToMinutes(task.time) + (task.duration || 30);

    let durationText = '';
    if (isCurrent && !task.completed && task.time) {
      durationText = focusedRemaining >= 0
        ? `${formatDurationCompact(focusedRemaining)} left`
        : `${formatDurationCompact(Math.abs(focusedRemaining))} over`;
    } else if (task.duration != null && !isChild) {
      durationText = formatDurationCompact(task.duration);
    }

    return (
      <button
        key={task.id}
        ref={isCurrent && !isChild ? activeRowRef : undefined}
        type="button"
        onClick={(event) => onTaskPress(task.id, event.detail === 0)}
        aria-current={isCurrent && !task.completed ? 'time' : undefined}
        data-current={isCurrent && !task.completed ? 'true' : undefined}
        data-completed={task.completed ? 'true' : undefined}
        className={cn('paper-focus-today-row', isChild && 'is-child')}
      >
        <span className={cn('paper-focus-today-time', isOverdue && !isCurrent && 'text-[color:var(--focus-now)]')}>
          {task.time ? formatShortClock(task.time) : 'Anytime'}
        </span>

        <span className="paper-focus-today-title-line">
          <span className="paper-focus-today-title">{task.title}</span>
          {task.completed && <><span aria-hidden="true" className="paper-focus-check-mark" /><span className="sr-only">Completed</span></>}
        </span>

        <span className={cn('paper-focus-today-duration', isCurrent && !task.completed && isOverdue && 'text-[color:var(--focus-now)]')}>
          {durationText}
        </span>
      </button>
    );
  }
}

interface TaskDetailPanelProps {
  task: ReturnType<typeof useTaskStore.getState>['tasks'][0] | undefined;
  isActiveFocus: boolean;
  nextTask?: Task;
  nowMinutes: number;
  today: string;
  onUpdateTask: (id: string, updates: Partial<Task>) => void;
  onCompleteTask: (task: Task) => void;
  onBack: () => void;
  onContinued: () => void;
}

function TaskDetailPanel({
  task,
  isActiveFocus,
  nextTask,
  nowMinutes,
  today,
  onUpdateTask,
  onCompleteTask,
  onBack,
  onContinued,
}: TaskDetailPanelProps) {
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const titleInput = useRef<HTMLInputElement>(null);
  const [editingNote, setEditingNote] = useState(false);
  const initialNote = useRef('');
  const noteEditorRef = useRef<HTMLDivElement | null>(null);
  const [editingSubtaskId, setEditingSubtaskId] = useState<string | null>(null);
  const [subtaskDraft, setSubtaskDraft] = useState('');
  const [addingSubtask, setAddingSubtask] = useState(false);
  const [newSubtaskDraft, setNewSubtaskDraft] = useState('');
  const [focusLightboxIndex, setFocusLightboxIndex] = useState<number | null>(null);
  const [metaPanel, setMetaPanel] = useState<'tag' | 'due' | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const editingSubtaskRef = useRef<HTMLTextAreaElement | null>(null);
  const newSubtaskRef = useRef<HTMLTextAreaElement | null>(null);
  const categories = useLibraryStore((s) => s.categories);

  useEffect(() => {
    setMetaPanel(null);
  }, [task?.id]);

  useEffect(() => {
    if (!editingNote || !noteEditorRef.current) return;
    const editor = noteEditorRef.current;
    editor.textContent = initialNote.current;
    requestAnimationFrame(() => {
      editor.focus();
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(editor);
      range.collapse(false);
      selection?.removeAllRanges();
      selection?.addRange(range);
    });
  }, [editingNote]);

  useEffect(() => {
    autosizeTextarea(editingSubtaskRef.current);
  }, [editingSubtaskId, subtaskDraft]);

  useEffect(() => {
    autosizeTextarea(newSubtaskRef.current);
  }, [addingSubtask, newSubtaskDraft]);

  if (!task) {
    const nextStart = nextTask?.time ? timeToMinutes(nextTask.time) : undefined;
    const gapMinutes = nextStart !== undefined ? Math.max(0, nextStart - nowMinutes) : undefined;
    return (
      <div className="paper-focus-detail flex-1">
        <div className="paper-focus-detail-nav">
          <button
            type="button"
            aria-label="Back to focus"
            onClick={onBack}
            className="paper-focus-nav-trigger"
          >
            <ChevronUp size={15} strokeWidth={1.6} aria-hidden="true" />
            <span>Back to Focus</span>
          </button>
        </div>
        <div className="paper-focus-free">
          {gapMinutes !== undefined && nextTask && nextStart !== undefined ? (
            <>
              <div className="paper-focus-free-digits">{formatDurationCompact(gapMinutes)}</div>
              <p className="paper-focus-free-until">Free until {formatShortClock(nextStart)}</p>
              <p className="paper-focus-free-next">
                <span className="is-title">{nextTask.title}</span>
                <span> is next</span>
              </p>
            </>
          ) : (
            <>
              <h1 className="paper-focus-free-until">Free time</h1>
              <p className="paper-focus-free-next">Nothing else scheduled today</p>
            </>
          )}
        </div>
      </div>
    );
  }

  const hasDescription = task.description && task.description.trim().length > 0;
  const attachments = task.attachments || [];
  const hasAttachments = attachments.length > 0;

  const taskStartMinutes = task.time ? timeToMinutes(task.time) : 0;
  const taskEndMinutes = task.time ? taskStartMinutes + (task.duration || 30) : 0;
  const remainingWholeMinutes = task.time ? taskEndMinutes - nowMinutes : 0;
  const isOverdue = Boolean(task.time && remainingWholeMinutes <= 0);
  const remainingLabel = !task.time
    ? ''
    : remainingWholeMinutes > 0
      ? `${formatDurationCompact(remainingWholeMinutes)} left`
      : `${formatDurationCompact(Math.abs(remainingWholeMinutes))} over`;

  const tagPath = task.category
    ? categories.find((c) => c.value === task.category)?.label || task.category
    : '';
  const tagLabel = tagPath ? (tagPath.split(' / ').pop()?.trim() || tagPath) : '';

  const dueLabel = task.dueDate
    ? describeDue(task.dueDate, new Date(today + 'T12:00:00')).text
    : '';

  const openDayTimeline = () => {
    if (!task.time) return;
    const { setViewMode, setDaySubMode, setListReturnZoom, setShowListReturn } = useTaskStore.getState();
    setListReturnZoom({ taskTime: task.time, taskDuration: task.duration || 30 });
    setShowListReturn(true);
    setDaySubMode('timeline');
    setViewMode('day');
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length || isUploading) return;
    setIsUploading(true);
    try {
      await uploadAttachments(files, { id: task.id, kind: 'task' },
        attachment => {
          const current = useTaskStore.getState().tasks.find(t => t.id === task.id);
          if (current) onUpdateTask(task.id, { attachments: [...(current.attachments || []), attachment] });
        }, message => toast.error(message));
    } catch {
      toast.error('Could not attach files. Try again.');
    } finally {
      setIsUploading(false);
    }
  };

  // Unlink only: a transferred or recurring task can share the same file.
  const removeAttachment = (index: number) => {
    onUpdateTask(task.id, { attachments: attachments.filter((_, i) => i !== index) });
  };

  return (
    <div className="paper-focus-detail">
      {/* Centered Back to Focus control */}
      <div className="paper-focus-detail-nav">
        <button
          type="button"
          aria-label="Back to focus"
          onClick={onBack}
          className="paper-focus-nav-trigger"
        >
          <ChevronUp size={15} strokeWidth={1.6} aria-hidden="true" />
          <span>Back to Focus</span>
        </button>
      </div>

      {/* Title aligned with quiet remaining time */}
      <div className="paper-focus-detail-head">
        {editingTitle ? (
          <div
            className="relative flex-1 min-w-0"
            onBlur={e => {
              // Moving into the picker's portaled project form is still editing.
              if (e.relatedTarget instanceof Element &&
                (e.currentTarget.contains(e.relatedTarget) || e.relatedTarget.closest('[data-tag-autocomplete]'))) return;
              const clean = titleDraft.trim();
              if (clean && clean !== task.title) onUpdateTask(task.id, { title: clean });
              setEditingTitle(false);
            }}
          >
            <input
              ref={titleInput}
              aria-label="Task title"
              autoFocus
              value={titleDraft}
              onChange={e => setTitleDraft(e.target.value)}
              onKeyDown={e => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Enter') e.currentTarget.blur();
                if (e.key === 'Escape') setEditingTitle(false);
              }}
              className="paper-focus-detail-title"
            />
            <TagAutocomplete
              inputRef={titleInput}
              inputValue={titleDraft}
              onSelectTag={(cat, cleaned) => {
                setTitleDraft(cleaned);
                onUpdateTask(task.id, { category: cat.value });
              }}
              onSubmitAfterSelect={({ title }) => {
                if (title && title !== task.title) onUpdateTask(task.id, { title });
                setEditingTitle(false);
              }}
            />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => { setTitleDraft(task.title); setEditingTitle(true); }}
            className="paper-focus-detail-title"
          >
            {task.title}
          </button>
        )}

        {remainingLabel && (
          <button
            type="button"
            onClick={openDayTimeline}
            className={cn('paper-focus-detail-countdown', isOverdue && 'is-overdue')}
          >
            {remainingLabel}
          </button>
        )}
      </div>

      {/* Metadata matching Library / Task Editor (no divider beneath) */}
      <div className="paper-focus-meta-row">
        <button
          type="button"
          className="paper-focus-meta"
          data-state-tone={tagLabel ? 'set' : 'empty'}
          data-active={metaPanel === 'tag' || undefined}
          aria-expanded={metaPanel === 'tag'}
          aria-label={tagLabel || 'Tag'}
          onClick={() => setMetaPanel((p) => (p === 'tag' ? null : 'tag'))}
        >
          <Tag strokeWidth={1.5} />
          <span>{tagLabel || 'Tag'}</span>
        </button>

        {task.time && (
          <button
            type="button"
            onClick={openDayTimeline}
            className="paper-focus-meta"
            data-state-tone="set"
          >
            <Clock strokeWidth={1.5} />
            <span>{timeRange(taskStartMinutes, taskEndMinutes % 1440)}</span>
          </button>
        )}

        <button
          type="button"
          className="paper-focus-meta"
          data-state-tone={dueLabel ? 'set' : 'empty'}
          data-active={metaPanel === 'due' || undefined}
          aria-expanded={metaPanel === 'due'}
          aria-label={dueLabel ? `Due date: ${dueLabel}` : 'Due'}
          onClick={() => setMetaPanel((p) => (p === 'due' ? null : 'due'))}
        >
          <CalendarDays strokeWidth={1.5} />
          <span>{dueLabel || 'Due'}</span>
        </button>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          onChange={handleFileUpload}
          className="hidden"
          aria-hidden="true"
        />
        <button
          type="button"
          className="paper-focus-meta"
          data-state-tone={hasAttachments ? 'set' : 'empty'}
          aria-label={hasAttachments ? `Attachments (${attachments.length})` : 'Attachments'}
          disabled={isUploading}
          onClick={() => fileInputRef.current?.click()}
        >
          <Paperclip strokeWidth={1.5} />
          {hasAttachments && <span>{attachments.length}</span>}
        </button>
      </div>

      {/* Swappable inline Tag / Due editor or Notes + Subtasks + Attachments */}
      <AnimatePresence mode="wait" initial={false}>
        {metaPanel === 'tag' ? (
          <SheetSwap id="tag">
            <TagPanel
              value={task.category || ''}
              onChange={(cat) => onUpdateTask(task.id, { category: cat || undefined })}
              onDone={() => setMetaPanel(null)}
            />
          </SheetSwap>
        ) : metaPanel === 'due' ? (
          <SheetSwap id="due">
            <DuePanel
              value={task.dueDate || ''}
              onChange={(d) => onUpdateTask(task.id, { dueDate: d || undefined })}
              onDone={() => setMetaPanel(null)}
            />
          </SheetSwap>
        ) : (
          <SheetSwap id="body">
            {/* Notes (no heading, direct click editing) */}
            <div>
              {editingNote ? (
                <div
                  ref={noteEditorRef}
                  contentEditable
                  suppressContentEditableWarning
                  onBlur={() => {
                    const value = noteEditorRef.current?.innerText ?? '';
                    onUpdateTask(task.id, { description: value.trim() || undefined });
                    setEditingNote(false);
                  }}
                  className="paper-focus-detail-notes whitespace-pre-wrap break-words"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => { initialNote.current = task.description || ''; setEditingNote(true); }}
                  className="paper-focus-detail-notes"
                >
                  {hasDescription ? (
                    <div className="whitespace-pre-wrap break-words">
                      {linkify(task.description!)}
                    </div>
                  ) : (
                    <span className="paper-focus-detail-notes-empty">Add notes…</span>
                  )}
                </button>
              )}
            </div>

            {/* Attachments list */}
            {hasAttachments && (
              <div className="flex flex-wrap gap-2 mb-4">
                {attachments.map((att, i) => (
                  <span
                    key={i}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[color:color-mix(in_srgb,var(--focus-ink)_4%,transparent)] text-[13px] text-[color:var(--focus-dim)]"
                  >
                    <button
                      type="button"
                      onClick={() => setFocusLightboxIndex(i)}
                      className="inline-flex items-center gap-1.5 hover:text-[color:var(--focus-ink)] transition-colors"
                    >
                      <Paperclip size={13} />
                      <span className="truncate max-w-[160px]">{att.name}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove ${att.name}`}
                      onClick={() => void removeAttachment(i)}
                      className="hover:text-destructive transition-colors"
                    >
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {/* Subtasks (no header when empty, Library/Task Editor checkboxes) */}
            <div className="paper-focus-subtasks">
              {(task.subtasks || []).map((s) => (
                <div key={s.id} className="paper-focus-subtask-row">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={s.completed}
                    data-state={s.completed ? 'checked' : 'unchecked'}
                    onClick={(e) => {
                      e.stopPropagation();
                      const updated = task.subtasks!.map(st =>
                        st.id === s.id ? { ...st, completed: !st.completed } : st
                      );
                      onUpdateTask(task.id, { subtasks: updated });
                    }}
                    className="paper-focus-check"
                  >
                    {s.completed && (
                      <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
                        <path d="M2 6.4 4.7 9 10 3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    )}
                  </button>

                  {editingSubtaskId === s.id ? (
                    <textarea
                      ref={(el) => {
                        editingSubtaskRef.current = el;
                        autosizeTextarea(el);
                      }}
                      autoFocus
                      value={subtaskDraft}
                      rows={1}
                      wrap="soft"
                      onChange={(e) => {
                        setSubtaskDraft(e.target.value);
                        autosizeTextarea(e.currentTarget);
                      }}
                      onInput={(e) => autosizeTextarea(e.currentTarget)}
                      onBlur={() => {
                        if (!subtaskDraft.trim()) {
                          const updated = task.subtasks!.filter(st => st.id !== s.id);
                          onUpdateTask(task.id, { subtasks: updated });
                        } else if (subtaskDraft.trim() !== s.title) {
                          const updated = task.subtasks!.map(st =>
                            st.id === s.id ? { ...st, title: subtaskDraft.trim() } : st
                          );
                          onUpdateTask(task.id, { subtasks: updated });
                        }
                        setEditingSubtaskId(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          (e.target as HTMLTextAreaElement).blur();
                        }
                        if (e.key === 'Escape') setEditingSubtaskId(null);
                      }}
                      className="paper-focus-subtask-text"
                    />
                  ) : splitInlineLinks(s.title).some(part => part.href) ? (
                    <div className={cn('paper-focus-subtask-text flex items-start gap-2', s.completed && 'is-done')}>
                      <span className="flex-1 min-w-0"><TextWithLinks text={s.title} /></span>
                      <button
                        type="button"
                        aria-label="Edit subtask"
                        onClick={() => {
                          setEditingSubtaskId(s.id);
                          setSubtaskDraft(s.title);
                        }}
                        className="shrink-0 p-1 text-[color:var(--focus-dim)] hover:text-[color:var(--focus-ink)]"
                      >
                        <Pencil size={13} />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingSubtaskId(s.id);
                        setSubtaskDraft(s.title);
                      }}
                      className={cn('paper-focus-subtask-text', s.completed && 'is-done')}
                    >
                      {s.title}
                    </button>
                  )}
                </div>
              ))}

              {addingSubtask ? (
                <div className="paper-focus-subtask-row">
                  <div className="paper-focus-check" aria-hidden="true" />
                  <textarea
                    ref={(el) => {
                      newSubtaskRef.current = el;
                      autosizeTextarea(el);
                    }}
                    autoFocus
                    value={newSubtaskDraft}
                    rows={1}
                    wrap="soft"
                    onChange={(e) => {
                      setNewSubtaskDraft(e.target.value);
                      autosizeTextarea(e.currentTarget);
                    }}
                    onInput={(e) => autosizeTextarea(e.currentTarget)}
                    placeholder="New subtask…"
                    onPaste={(e) => {
                      const text = e.clipboardData.getData('text');
                      const ta = e.currentTarget;
                      const start = ta.selectionStart ?? newSubtaskDraft.length;
                      const end = ta.selectionEnd ?? newSubtaskDraft.length;
                      const nextValue = newSubtaskDraft.slice(0, start) + text + newSubtaskDraft.slice(end);
                      const parts = parseSubtaskText(nextValue);
                      if (parts.length <= 1) return;
                      e.preventDefault();
                      const newSubs = parts.map((title) => ({ id: crypto.randomUUID(), title, completed: false }));
                      onUpdateTask(task.id, { subtasks: [...(task.subtasks || []), ...newSubs] });
                      setNewSubtaskDraft('');
                    }}
                    onBlur={() => {
                      const parts = parseSubtaskText(newSubtaskDraft);
                      if (parts.length > 0) {
                        const newSubs = parts.map((title) => ({ id: crypto.randomUUID(), title, completed: false }));
                        onUpdateTask(task.id, { subtasks: [...(task.subtasks || []), ...newSubs] });
                      }
                      setNewSubtaskDraft('');
                      setAddingSubtask(false);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        const parts = parseSubtaskText(newSubtaskDraft);
                        if (parts.length > 0) {
                          e.preventDefault();
                          const newSubs = parts.map((title) => ({ id: crypto.randomUUID(), title, completed: false }));
                          onUpdateTask(task.id, { subtasks: [...(task.subtasks || []), ...newSubs] });
                          setNewSubtaskDraft('');
                          return;
                        }
                        e.preventDefault();
                        setNewSubtaskDraft('');
                        setAddingSubtask(false);
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        setNewSubtaskDraft('');
                        setAddingSubtask(false);
                      }
                    }}
                    className="paper-focus-subtask-text border-b border-[color:var(--focus-line)]"
                  />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setAddingSubtask(true)}
                  className="paper-focus-add-subtask"
                >
                  <Plus size={15} strokeWidth={1.5} className="shrink-0" />
                  <span>Add subtask</span>
                </button>
              )}
            </div>

            {/* Horizontal action row: Complete ✓   Continue later   +15m */}
            <div className="paper-focus-detail-actions">
              <button
                type="button"
                onClick={() => onCompleteTask(task)}
                className="paper-focus-action-link is-complete"
              >
                <span>Complete</span>
                <Check size={15} strokeWidth={2} aria-hidden="true" />
              </button>
              {isActiveFocus && (
                <FocusActions task={task} remaining={remainingWholeMinutes} onContinued={onContinued} align="start" />
              )}
            </div>
          </SheetSwap>
        )}
      </AnimatePresence>

      {focusLightboxIndex !== null && hasAttachments && (
        <AttachmentLightbox
          attachments={attachments}
          currentIndex={focusLightboxIndex}
          onClose={() => setFocusLightboxIndex(null)}
          onNavigate={setFocusLightboxIndex}
        />
      )}
    </div>
  );
}

function FocusActions({ task, remaining, onContinued, align = 'center' }: {
  task: Task;
  remaining: number;
  onContinued?: () => void;
  align?: 'center' | 'start';
}) {
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const { enabled, session, start, stop } = useFocusActivity();
  const showTimer = enabled && isIOSNative() && !!focusWindow(task);
  const running = session?.id === task.id;
  const adjustable = canAdjustFocusTask(task);
  if (!adjustable && !showTimer) return null;
  const split = getContinueLaterSplit(task.duration || 30, remaining);

  async function extend() {
    setChecking(true);
    try {
      const error = await extendFocusTask(task);
      if (error) toast.error(error);
      else toast.success('Extended by 15 minutes');
    } finally {
      setChecking(false);
    }
  }

  function save() {
    if (!split) return;
    const error = continueLater(task, split.remaining);
    setOpen(false);
    if (error) return toast.error(error);
    toast.success(split.remaining > 0 ? `${formatDurationCompact(split.remaining)} saved to Space` : 'Marked complete');
    onContinued?.();
  }

  return (
    <div
      className={cn('flex flex-wrap items-center gap-x-4 gap-y-1', align === 'center' ? 'justify-center' : 'justify-start')}
      onPointerDown={event => event.stopPropagation()}
    >
      {showTimer && (
        <button type="button" className="paper-focus-action-link min-h-11"
          onClick={() => running ? stop() : start(task)}>
          {running ? 'End Focus' : 'Start Focus'}
        </button>
      )}
      {adjustable && split && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button type="button" disabled={checking} className="paper-focus-action-link">
              Continue later
            </button>
          </PopoverTrigger>
          <PopoverContent side="top" sideOffset={10} collisionPadding={12} className="paper-focus-popover">
            <p className="paper-focus-popover-title">Continue later</p>
            <div className="paper-focus-popover-rows">
              <div className="paper-focus-popover-row">
                <span>Completed</span>
                <span>{formatDurationCompact(split.elapsed)}</span>
              </div>
              {split.remaining > 0 && (
                <div className="paper-focus-popover-row">
                  <span>Return to Space</span>
                  <span>{formatDurationCompact(split.remaining)}</span>
                </div>
              )}
            </div>
            <div className="paper-focus-popover-actions">
              <button type="button" className="paper-focus-popover-cancel" onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button type="button" onClick={save} className="paper-focus-popover-confirm">
                {split.remaining > 0 ? 'Save' : 'Mark complete'}
              </button>
            </div>
          </PopoverContent>
        </Popover>
      )}
      {adjustable && <button type="button" className="paper-focus-action-link" disabled={checking} onClick={extend}>
        {checking ? 'Checking…' : '+15m'}
      </button>}
    </div>
  );
}

interface MainFocusPanelProps {
  focusedTask?: Task;
  activeTask?: Task;
  parentGroup?: Task;
  nextTask?: Task;
  remaining: number;
  nowMinutes: number;
  today: string;
  ringSize: number;
  holdProgress: number;
  onHoldStart: () => void;
  onHoldEnd: () => void;
  onOpenDetail: () => void;
  overdueTasks: Task[];
  isGracePeriod: boolean;
  chooserOpen: boolean;
  onOpenChooser: () => void;
  onCloseChooser: () => void;
  lastCompleted: CompletedRecord | null;
  onUndoCompleted: (id: string) => void;
  onAdjustWorked: (id: string, delta: number) => void;
}

function MainFocusPanel({
  focusedTask, activeTask, parentGroup, nextTask, remaining, nowMinutes, today, ringSize,
  holdProgress, onHoldStart, onHoldEnd, onOpenDetail, overdueTasks, isGracePeriod,
  chooserOpen, onOpenChooser, onCloseChooser, lastCompleted, onUndoCompleted, onAdjustWorked,
}: MainFocusPanelProps) {
  const tasks = useTaskStore(s => s.tasks);
  const [ringEngaged, setRingEngaged] = useState(false);
  useEffect(() => setRingEngaged(false), [focusedTask?.id]);

  const siblings = parentGroup ? tasks.filter(t => t.groupId === parentGroup.id && !t.archivedAt) : [];
  const overdue = !activeTask || isGracePeriod;
  const task = focusedTask;
  const nextStart = nextTask?.time ? timeToMinutes(nextTask.time) : undefined;
  const timer = Math.abs(remaining);
  const progress = activeTask ? Math.min(1, Math.max(0, 1 - remaining / (activeTask.duration || 30))) : 1;

  if (!task) {
    const gapMinutes = nextStart !== undefined ? Math.max(0, nextStart - nowMinutes) : undefined;
    if (chooserOpen) {
      return (
        <div className="paper-focus-scroll absolute inset-x-0 inset-y-6 flex flex-col overflow-y-auto px-5 sm:px-6">
          <FreeTimeTaskChooser
            availableMinutes={gapMinutes}
            nextStart={nextStart}
            nowMinutes={nowMinutes}
            today={today}
            onClose={onCloseChooser}
          />
        </div>
      );
    }

    return (
      <div className="paper-focus-scroll absolute inset-x-0 inset-y-12 flex select-none flex-col items-center overflow-y-auto px-4">
        <div className="paper-focus-free">
          {gapMinutes !== undefined && nextTask && nextStart !== undefined ? (
            <>
              <div className="paper-focus-free-digits">{formatDurationCompact(gapMinutes)}</div>
              <p className="paper-focus-free-until">Free until {formatShortClock(nextStart)}</p>
              <p className="paper-focus-free-next">
                <span className="is-title">{nextTask.title}</span>
                <span> is next</span>
              </p>
            </>
          ) : (
            <>
              <h1 className="paper-focus-free-digits">Free</h1>
              <p className="paper-focus-free-until">Nothing else scheduled today</p>
            </>
          )}
          <button type="button" onClick={onOpenChooser} className="paper-focus-free-cta">
            Choose from Space <span aria-hidden="true">→</span>
          </button>

          {lastCompleted && (
            <div className="paper-focus-worked-bar" aria-live="polite">
              <span className="paper-focus-worked-summary">
                <Check size={14} aria-hidden="true" />
                <span>{lastCompleted.title} · {formatDurationCompact(lastCompleted.worked)} worked</span>
              </span>
              <button
                type="button"
                aria-label="Decrease worked time by 15 minutes"
                disabled={lastCompleted.worked === 0}
                onClick={() => onAdjustWorked(lastCompleted.id, -15)}
                className="paper-focus-worked-step"
              >
                −15m
              </button>
              <button
                type="button"
                aria-label="Increase worked time by 15 minutes"
                disabled={lastCompleted.worked >= 24 * 60}
                onClick={() => onAdjustWorked(lastCompleted.id, 15)}
                className="paper-focus-worked-step"
              >
                +15m
              </button>
              <button
                type="button"
                onClick={() => onUndoCompleted(lastCompleted.id)}
                className="paper-focus-worked-undo"
              >
                Undo
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const timerText = formatDurationCompact(timer);
  const digitSize = Math.round(ringSize * (timerText.length > 6 ? 0.17 : timerText.includes(' ') ? 0.20 : 0.25));

  return (
    <div className="paper-focus-scroll paper-focus-active flex select-none flex-col items-center overflow-y-auto px-4 py-2">
      <div className="flex-1 flex flex-col items-center justify-center w-full max-w-xl text-center">
        {/* Ring (hold-to-complete restricted strictly to the ring itself) */}
        <div
          data-focus-ring
          role="button"
          tabIndex={0}
          aria-label={`Hold to complete ${task.title}`}
          aria-description={`${timerText} ${overdue ? 'over' : 'left'}. Hold Space or Enter to complete.`}
          onFocus={() => setRingEngaged(true)}
          onBlur={() => { setRingEngaged(false); onHoldEnd(); }}
          onKeyDown={event => {
            if (event.key === 'Escape') onHoldEnd();
            if (event.key !== ' ' && event.key !== 'Enter') return;
            event.preventDefault();
            if (!event.repeat) onHoldStart();
          }}
          onKeyUp={event => {
            if (event.key === ' ' || event.key === 'Enter') onHoldEnd();
          }}
          className="paper-focus-ring-wrap relative flex shrink-0 flex-col items-center justify-center"
          style={{
            width: ringSize,
            height: ringSize,
            transform: holdProgress > 0 ? `scale(${1 - holdProgress * 0.03})` : undefined,
          }}
          onMouseEnter={() => setRingEngaged(true)}
          onMouseLeave={() => { setRingEngaged(false); onHoldEnd(); }}
          onPointerDown={event => {
            if (event.button !== 0 || event.isPrimary === false) return;
            event.preventDefault();
            onHoldStart();
          }}
          onPointerUp={onHoldEnd}
          onPointerCancel={onHoldEnd}
        >
          <SegmentedProgressRing
            progress={progress}
            size={ringSize}
            segments={60}
            barWidth={2}
            barLength={Math.min(16, Math.round(ringSize * 0.066))}
            holdProgress={holdProgress}
          />
          <span aria-hidden="true" className="absolute inset-0 pointer-events-none" style={{ transform: `rotate(${progress * 360}deg)` }}>
            <span
              className="paper-focus-tick absolute left-1/2 top-0 w-1 -translate-x-1/2"
              style={{ height: Math.min(36, Math.round(ringSize * 0.145)) }}
            />
          </span>
          <div className="paper-focus-digits" style={{ fontSize: digitSize }}>
            {timerText.split(' ').map(part => (
              <span key={part}>{part.slice(0, -1)}<small>{part.slice(-1)}</small></span>
            ))}
          </div>
          <span
            className={cn(
              'paper-focus-unit-label',
              overdue && !ringEngaged && holdProgress === 0 && 'is-overdue',
              (ringEngaged || holdProgress > 0) && 'is-visible',
            )}
            style={{ top: `calc(50% + ${Math.round(digitSize * 0.62)}px)` }}
          >
            {holdProgress > 0 ? 'Keep holding' : (ringEngaged || !overdue) ? 'Hold to complete' : 'over'}
          </span>
        </div>

        {/* Keep schedule context in Today and the time range in Details. */}
        <div className="mt-5 max-w-full">
          <h1>
            <button
              type="button"
              onClick={onOpenDetail}
              className="paper-focus-main-title"
              title={task.title}
            >
              {task.title}
            </button>
          </h1>
          {parentGroup && siblings.length > 0 && (
            <p className="mt-1 break-words text-sm text-[color:var(--focus-dim)]">
              {siblings.filter(t => t.completed).length + 1} / {siblings.length} · {parentGroup.title}
            </p>
          )}
          {!activeTask && overdueTasks.length > 1 && (
            <p className="mt-1 text-sm text-[color:var(--focus-dim)]">{overdueTasks.length} overdue tasks</p>
          )}
        </div>

        {activeTask && (
          <FocusActions key={activeTask.id} task={activeTask} remaining={remaining} />
        )}
      </div>
    </div>
  );
}

interface ChooserCandidate {
  id: string;
  kind: 'overdue' | 'upcoming' | 'library';
  title: string;
  duration: number;
  originLabel: string;
  overdue?: boolean;
}

function FreeTimeTaskChooser({
  availableMinutes,
  nextStart,
  nowMinutes,
  today,
  onClose,
}: {
  availableMinutes: number | undefined;
  nextStart: number | undefined;
  nowMinutes: number;
  today: string;
  onClose: () => void;
}) {
  const tasks = useTaskStore((s) => s.tasks);
  const routinesEnabled = useTaskStore((s) => s.routinesEnabled);
  const reorderTask = useTaskStore((s) => s.reorderTask);
  const items = useLibraryStore((s) => s.items);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const candidates = useMemo<ChooserCandidate[]>(() => {
    const maxDur = availableMinutes ?? Infinity;
    const overdue: ChooserCandidate[] = [];
    const upcoming: ChooserCandidate[] = [];

    for (const t of tasks) {
      if (
        t.date !== today || t.completed || t.archivedAt || t.archiveReason === 'deleted' || t.archiveReason === 'archived' ||
        t.inWaitingRoom || t.groupId || t.type === 'group' || !t.time
      ) continue;
      if (!routinesEnabled && t.isRoutine !== false && (t.isRoutine === true || t.type === 'recurring' || !!t.recurrence)) continue;
      const start = timeToMinutes(t.time);
      const dur = t.duration || 30;
      const end = start + dur;
      if (dur > maxDur) continue;
      if (end <= nowMinutes) {
        overdue.push({ id: t.id, kind: 'overdue', title: t.title, duration: dur, originLabel: 'Overdue' });
      } else if (start > nowMinutes) {
        upcoming.push({
          id: t.id,
          kind: 'upcoming',
          title: t.title,
          duration: dur,
          originLabel: `Scheduled at ${formatShortClock(start)}`,
        });
      }
    }

    const libraryCandidates: ChooserCandidate[] = items
      .filter((i) => !i.completed && !i.deletedAt && (i.defaultDuration || 30) <= maxDur)
      .slice()
      .sort((a, b) => {
        if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
        if (a.dueDate) return -1;
        if (b.dueDate) return 1;
        return 0;
      })
      .map((i) => ({
        id: i.id,
        kind: 'library',
        title: i.title,
        duration: i.defaultDuration || 30,
        originLabel: i.dueDate ? describeDue(i.dueDate, new Date(today + 'T12:00:00')).sentence : '',
        overdue: !!i.dueDate && i.dueDate < today,
      }));

    return [...libraryCandidates, ...overdue, ...upcoming];
  }, [tasks, items, today, nowMinutes, availableMinutes, routinesEnabled]);

  // Never silently substitute another task if the selected one stops fitting.
  const [choice, setChoice] = useState<ChooserCandidate | null>(() =>
    candidates[0]?.kind === 'library' ? candidates[0] : null);
  const selected = candidates.find(c => c.id === choice?.id && c.kind === choice.kind);
  const listRef = useRef<HTMLDivElement>(null);

  const startSelected = (candidate: ChooserCandidate) => {
    const startTime = minutesToTime(nowMinutes);
    if (candidate.kind === 'library') {
      if (!scheduleLibraryItem(candidate.id, today, startTime, candidate.duration, undefined, id => {
        const created = useTaskStore.getState().tasks.find(t => t.id === id);
        if (created) useFocusActivity.getState().start(created);
      })) {
        toast.error('This task is no longer in Space.');
        return;
      }
    } else {
      reorderTask(candidate.id, startTime);
    }
    onClose();
  };

  return (
    <div className="paper-focus-chooser">
      <div className="paper-focus-chooser-head">
        <div>
          <h2 className="paper-focus-chooser-title">Choose a task</h2>
          <p className="paper-focus-chooser-sub">
            {availableMinutes !== undefined && nextStart !== undefined
              ? `${formatDurationCompact(availableMinutes)} free until ${formatShortClock(nextStart)}`
              : 'Available to start now'}
          </p>
        </div>
        <button type="button" onClick={onClose} className="paper-focus-action-link pr-0">
          Back
        </button>
      </div>

      {candidates.length === 0 ? (
        <div className="py-12 text-center">
          <p className="paper-focus-free-until">No tasks fit in this gap</p>
        </div>
      ) : (
        <div ref={listRef} className="paper-focus-choices" role="listbox" aria-label="Fitting tasks">
          {candidates.map((item, index) => {
            const isSelected = selected === item;
            return (
              <button
                key={`${item.kind}-${item.id}`}
                type="button"
                role="option"
                aria-selected={isSelected}
                tabIndex={isSelected || (!selected && index === 0) ? 0 : -1}
                onKeyDown={e => {
                  let next: number;
                  switch (e.key) {
                    case 'ArrowUp': next = Math.max(0, index - 1); break;
                    case 'ArrowDown': next = Math.min(candidates.length - 1, index + 1); break;
                    case 'Home': next = 0; break;
                    case 'End': next = candidates.length - 1; break;
                    default: return;
                  }
                  e.preventDefault();
                  setChoice(candidates[next]);
                  listRef.current?.querySelectorAll('button')[next]?.focus();
                }}
                onClick={() => setChoice(item)}
                className="paper-focus-chooser-row"
              >
                <Check size={15} strokeWidth={1.7} aria-hidden="true" className={isSelected ? '' : 'invisible'} />
                <span className="paper-focus-chooser-name">
                  {item.title}
                  {item.originLabel && (
                    <span className={cn('paper-focus-chooser-origin', (item.kind === 'overdue' || item.overdue) && 'is-overdue')}>
                      {item.originLabel}
                    </span>
                  )}
                </span>
                <span className="paper-focus-today-duration">{formatDurationCompact(item.duration)}</span>
              </button>
            );
          })}
        </div>
      )}

      {candidates.length > 0 && (
        <div className="paper-focus-chooser-foot">
          <span className="paper-focus-chooser-origin" aria-live="polite">
            {selected ? timeRange(nowMinutes, (nowMinutes + selected.duration) % 1440) : 'Select a task'}
          </span>
          <button
            type="button"
            disabled={!selected}
            onClick={() => selected && startSelected(selected)}
            className="paper-focus-start-btn"
          >
            {selected && selected.kind !== 'library' ? 'Move to now' : 'Start now'}
          </button>
        </div>
      )}
    </div>
  );
}
