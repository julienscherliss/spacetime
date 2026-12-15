import { useState, useRef, useCallback, useEffect, useLayoutEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useTaskStore, type Task } from '@/store/taskStore';
import { toast } from 'sonner';
import { canAdjustFocusTask, continueLater, extendFocusTask, FOCUS_GRACE_MINUTES } from '@/lib/focusActions';
import { useCurrentTime, timeToMinutes, formatTime12h } from '@/hooks/useCurrentTime';
import { ChevronUp, ChevronDown, Paperclip, ExternalLink, Check, Calendar as CalendarIcon, Tag, Pencil } from 'lucide-react';
import { AttachmentLightbox } from '@/components/AttachmentLightbox';
import { TagAutocomplete } from '@/components/TagAutocomplete';
import { TagPickerMenu } from '@/components/TagPickerMenu';
import { SegmentedProgressRing } from '@/components/SegmentedProgressRing';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { cn } from '@/lib/utils';
import { autosizeTextarea } from '@/lib/autosizeTextarea';
import { useTrackpadSwipe } from '@/hooks/useTrackpadSwipe';
import { GroupListRow } from '@/components/GroupListRow';
import { parseSubtaskText } from '@/lib/parseSubtaskText';
import { splitInlineLinks } from '@/lib/inlineLinks';
import { TextWithLinks } from '@/components/TextWithLinks';

import { getFocusSchedule, resolveFocusTask } from '@/lib/appEntryDestination';

type FocusPanel = 'completed' | 'main' | 'detail';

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

const PRIORITY_LABELS = ['FLEX', 'SEMI', 'FIXED', 'LOCK'] as const;

export function FocusView() {
  const { tasks, routinesEnabled, updateTask, completeTask, completeChild, setEditingTask } = useTaskStore();
  const { minutes: nowMinutes, dateStr: today } = useCurrentTime(1000);
  const entryPanel = useTaskStore(s => s.focusEntryPanel);
  const [activePanel, setActivePanel] = useState<FocusPanel>(() => useTaskStore.getState().focusEntryPanel || 'main');
  useLayoutEffect(() => {
    if (!entryPanel) return;
    setActivePanel(entryPanel);
    useTaskStore.setState({ focusEntryPanel: null });
  }, [entryPanel]);

  // Hold-to-complete state
  const [holdProgress, setHoldProgress] = useState(0);
  const holdTimerRef = useRef<number | null>(null);
  const holdStartRef = useRef<number>(0);
  const HOLD_DURATION = 800;

  // Swipe state
  const touchStartY = useRef(0);

  // All today tasks (for top panel day-list view) — include completed tasks (even if archived)
  const allTodayTasks = tasks
    .filter((t) => !t.inWaitingRoom && t.date === today && t.archiveReason !== 'deleted' &&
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

  // Find naturally active task (within its scheduled window)
  const naturalActiveTask = schedule.activeRoot;

  // Find grace-period task: an overdue task whose window ended within the last 5 minutes.
  // This takes PRIORITY over the natural active task for 5 minutes, so the user
  // sees their overdue task even if a new one has started.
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
        return endB - endA; // most recent first
      });
    return justEnded[0] || null;
  })();

  // Track when an overdue task's grace expires — then show red arrow
  useEffect(() => {
    if (graceTask) {
      if (!overdueGraceRef.current || overdueGraceRef.current.taskId !== graceTask.id) {
        const endMin = timeToMinutes(graceTask.time!) + (graceTask.duration || 30);
        overdueGraceRef.current = { taskId: graceTask.id, expiredAt: endMin };
      }
      setHasExpiredOverdue(false);
    } else if (overdueGraceRef.current) {
      // Extending or completing during grace should clear the alert.
      setHasExpiredOverdue(nowMinutes >= overdueGraceRef.current.expiredAt + FOCUS_GRACE_MINUTES);
      overdueGraceRef.current = null;
    }
  }, [graceTask, nowMinutes]);

  // Clear expired overdue flag when user navigates to completed panel
  useEffect(() => {
    if (activePanel === 'completed') setHasExpiredOverdue(false);
  }, [activePanel]);

  // Grace task takes priority for 5 minutes, then falls back to natural active task
  const rawActiveTask = graceTask || naturalActiveTask;
  const isGracePeriod = !!graceTask;

  const { activeTask, parentGroup } = resolveFocusTask(rawActiveTask, schedule.eligible, nowMinutes);

  const elapsed = activeTask?.time ? nowMinutes - timeToMinutes(activeTask.time) : 0;
  const remaining = activeTask ? (activeTask.duration || 30) - elapsed : 0;
  // During grace the new block may already be running. Otherwise only
  // scheduled, upcoming roots belong in the preview, never an overdue task.
  const nextTask = (isGracePeriod && naturalActiveTask) ||
    todayTasks.find(t => timeToMinutes(t.time!) > nowMinutes);

  // Overdue tasks: ended but not completed, not the active task, past grace
  const overdueTasks = todayTasks.filter((t) => {
    if (!t.time || t.id === activeTask?.id) return false;
    const end = timeToMinutes(t.time) + (t.duration || 30);
    return nowMinutes >= end + FOCUS_GRACE_MINUTES;
  });

  const completedCount = completedToday.length;

  // Hold-to-complete handlers
  const startHold = useCallback(() => {
    // Determine which task to complete: active task, or most overdue task
    const targetTask = activeTask || overdueTasks.reduce<typeof activeTask>((a, b) => {
      if (!a) return b;
      const endA = timeToMinutes(a.time!) + (a.duration || 30);
      const endB = timeToMinutes(b.time!) + (b.duration || 30);
      return (nowMinutes - endA) > (nowMinutes - endB) ? a : b;
    }, null);
    if (!targetTask) return;
    holdStartRef.current = Date.now();
    if (navigator.vibrate) navigator.vibrate(10);
    const tick = () => {
      const el = Date.now() - holdStartRef.current;
      const p = Math.min(1, el / HOLD_DURATION);
      setHoldProgress(p);
      if (p >= 1) {
        // Group children must go through completeChild so the parent Group
        // auto-completes when its last child finishes.
        if (targetTask.groupId) {
          completeChild(targetTask.id);
        } else {
          completeTask(targetTask.id);
        }
        // Track hold completions for hint
        const count = parseInt(localStorage.getItem('focus-hold-completions') || '0', 10);
        localStorage.setItem('focus-hold-completions', String(count + 1));
        setHoldProgress(0);
        if (navigator.vibrate) navigator.vibrate(30);
        return;
      }
      holdTimerRef.current = requestAnimationFrame(tick);
    };
    holdTimerRef.current = requestAnimationFrame(tick);
  }, [activeTask, overdueTasks, nowMinutes, completeTask, completeChild]);

  const cancelHold = useCallback(() => {
    if (holdTimerRef.current) {
      cancelAnimationFrame(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    const startVal = holdProgress;
    const startTime = Date.now();
    const reverseDuration = 300;
    const reverseStep = () => {
      const elapsed = Date.now() - startTime;
      const p = Math.max(0, startVal * (1 - elapsed / reverseDuration));
      setHoldProgress(p);
      if (p > 0) {
        holdTimerRef.current = requestAnimationFrame(reverseStep);
      } else {
        holdTimerRef.current = null;
      }
    };
    holdTimerRef.current = requestAnimationFrame(reverseStep);
  }, [holdProgress]);

  // Swipe handlers
  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    touchStartY.current = e.touches[0].clientY;
  }, []);

  const handleTouchEnd = useCallback((e: React.TouchEvent) => {
    const deltaY = e.changedTouches[0].clientY - touchStartY.current;
    const threshold = 60;
    if (Math.abs(deltaY) < threshold) return;
    if (deltaY < -threshold) {
      // Swipe up
      if (activePanel === 'main') setActivePanel('detail');
      else if (activePanel === 'completed') setActivePanel('main');
    } else if (deltaY > threshold) {
      // Swipe down
      if (activePanel === 'main') setActivePanel('completed');
      else if (activePanel === 'detail') setActivePanel('main');
    }
  }, [activePanel]);

  // Trackpad vertical swipe for panel navigation
  const focusContainerRef = useRef<HTMLDivElement>(null);
  useTrackpadSwipe({
    direction: 'vertical',
    containerRef: focusContainerRef,
    threshold: 120,
    onSwipeNegative: useCallback(() => {
      // Scroll down = swipe up
      setActivePanel(p => p === 'main' ? 'detail' : p === 'completed' ? 'main' : p);
    }, []),
    onSwipePositive: useCallback(() => {
      // Scroll up = swipe down
      setActivePanel(p => p === 'main' ? 'completed' : p === 'detail' ? 'main' : p);
    }, []),
  });

  useEffect(() => {
    return () => {
      if (holdTimerRef.current) cancelAnimationFrame(holdTimerRef.current);
    };
  }, []);

  const showUpArrow = activePanel === 'main';
  const showDownArrow = activePanel === 'main';

  // Double-tap handler for top panel
  const lastTapRef = useRef<{ id: string; time: number } | null>(null);
  const handleDayListTap = useCallback((taskId: string) => {
    const now = Date.now();
    if (lastTapRef.current && lastTapRef.current.id === taskId && now - lastTapRef.current.time < 400) {
      lastTapRef.current = null;
      completeTask(taskId);
      if (navigator.vibrate) navigator.vibrate(20);
      return;
    }
    lastTapRef.current = { id: taskId, time: now };
    setTimeout(() => {
      if (lastTapRef.current && lastTapRef.current.id === taskId && Date.now() - lastTapRef.current.time >= 380) {
        setEditingTask(taskId);
        lastTapRef.current = null;
      }
    }, 400);
  }, [completeTask, setEditingTask]);

  return (
    <div
      ref={focusContainerRef}
      className="relative overflow-hidden bg-background font-display text-foreground"
      style={{
        height: 'calc(100svh - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - 64px)',
        maxHeight: 'calc(100dvh - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - 64px)',
        marginTop: 'env(safe-area-inset-top, 0px)',
      }}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {/* Navigation arrows */}
      {showUpArrow && (
        <motion.button
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.5, delay: 0.4 }}
          aria-label="Today’s schedule"
          onClick={() => setActivePanel('completed')}
          className={`absolute left-1/2 -translate-x-1/2 top-2 z-20 p-2 transition-colors ${
            hasExpiredOverdue
              ? 'text-destructive/70 hover:text-destructive'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <ChevronUp size={28} strokeWidth={1.5} />
        </motion.button>
      )}
      {showDownArrow && (
        <motion.button
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.5, delay: 0.4 }}
          aria-label="Task details"
          onClick={() => setActivePanel('detail')}
          className={`absolute left-1/2 -translate-x-1/2 bottom-2 z-20 p-2 transition-colors text-muted-foreground hover:text-foreground`}
        >
          <ChevronDown size={28} strokeWidth={1.5} className={activeTask?.subtasks && activeTask.subtasks.length > 0 ? 'animate-[subtask-pulse_30s_ease-in-out_infinite]' : ''} />
        </motion.button>
      )}

      <AnimatePresence mode="wait">
        {activePanel === 'completed' && (
          <FocusDayListPanel
            allTodayTasks={allTodayTasks}
            completedCount={completedCount}
            nowMinutes={nowMinutes}
            activeTaskId={activeTask?.id}
            onTaskTap={handleDayListTap}
            onBack={() => setActivePanel('main')}
          />
        )}

        {activePanel === 'main' && (
          <motion.div
            key="main"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
            className="absolute inset-0"
          >
            <MainFocusPanel
              activeTask={activeTask}
              parentGroup={parentGroup}
              nextTask={nextTask}
              remaining={remaining}
              nowMinutes={nowMinutes}
              holdProgress={holdProgress}
              onHoldStart={startHold}
              onHoldEnd={cancelHold}
              overdueTasks={overdueTasks}
              isGracePeriod={isGracePeriod}
            />
          </motion.div>
        )}

        {activePanel === 'detail' && (
          <motion.div
            key="detail"
            initial={{ opacity: 0, y: 40 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 40 }}
            transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
            className="absolute inset-0 flex flex-col pt-6 pb-16 px-6 overflow-y-auto"
          >
            <button
              aria-label="Back to focus"
              onClick={() => setActivePanel('main')}
              className="self-center mb-4 p-2 text-muted-foreground hover:text-foreground transition-colors"
            >
              <ChevronUp size={28} strokeWidth={1.5} />
            </button>

            <TaskDetailPanel
              key={activeTask?.id}
              onContinued={() => setActivePanel('main')}
              task={activeTask}
              onUpdateTask={updateTask}
              onCompleteTask={completeTask}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ── Focus Day List Panel (swipe-down top view) ──
interface FocusDayListPanelProps {
  allTodayTasks: ReturnType<typeof useTaskStore.getState>['tasks'];
  completedCount: number;
  nowMinutes: number;
  activeTaskId: string | undefined;
  onTaskTap: (id: string) => void;
  onBack: () => void;
}

function FocusDayListPanel({ allTodayTasks, completedCount, nowMinutes, activeTaskId, onTaskTap, onBack }: FocusDayListPanelProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const activeRowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Scroll to center the active task when panel mounts
    if (activeRowRef.current && scrollRef.current) {
      const container = scrollRef.current;
      const row = activeRowRef.current;
      const containerHeight = container.clientHeight;
      const rowTop = row.offsetTop;
      const rowHeight = row.offsetHeight;
      container.scrollTop = rowTop - containerHeight / 2 + rowHeight / 2;
    }
  }, []);

  return (
    <div className="absolute inset-0">
      <motion.div
        key="completed"
        ref={scrollRef}
        initial={{ opacity: 0, y: -40 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -40 }}
        transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
        className="absolute inset-0 flex flex-col pt-8 pb-16 px-3 sm:px-4 overflow-y-auto"
      >
        {/* Header */}
        <div className="max-w-sm sm:max-w-2xl mx-auto w-full mb-2">
          <p className="text-[10px] font-mono text-muted-foreground tracking-widest">
            {completedCount}/{allTodayTasks.length} COMPLETED
          </p>
        </div>

        {/* Task list */}
        <div className="max-w-sm sm:max-w-2xl mx-auto w-full flex flex-col">
          {allTodayTasks.length === 0 ? (
            <div className="text-center py-20">
              <p className="text-muted-foreground/30 font-mono text-sm tracking-wider">NO TASKS</p>
            </div>
          ) : (
            allTodayTasks.filter((t) => !t.groupId).map((task) => {
              if (task.type === 'group') {
                return (
                  <GroupListRow
                    key={task.id}
                    group={task}
                    onGroupTap={onTaskTap}
                    renderChild={(child) => renderFocusRow(child, false, true)}
                  />
                );
              }
              const isCurrent = task.id === activeTaskId;
              return (
                <div
                  key={task.id}
                  ref={isCurrent ? activeRowRef : undefined}
                  className={isCurrent ? 'border border-foreground/15 rounded-md my-1' : ''}
                >
                  {renderFocusRow(task, isCurrent, false)}
                </div>
              );
            })
          )}
        </div>

        <button
          aria-label="Back to focus"
          onClick={onBack}
          className="self-center mt-8 p-2 text-muted-foreground hover:text-foreground transition-colors"
        >
          <ChevronDown size={28} strokeWidth={1.5} />
        </button>
      </motion.div>

      {/* Top vignette fade */}
      <div className="absolute top-0 left-0 right-0 h-16 pointer-events-none z-10"
        style={{ background: 'linear-gradient(to bottom, hsl(var(--background)), hsl(var(--background) / 0.6) 50%, transparent)' }}
      />
      {/* Bottom vignette fade */}
      <div className="absolute bottom-0 left-0 right-0 h-24 pointer-events-none z-10"
        style={{ background: 'linear-gradient(to top, hsl(var(--background)), hsl(var(--background) / 0.6) 50%, transparent)' }}
      />
    </div>
  );

  function renderFocusRow(task: Task, isCurrent: boolean, isChild: boolean) {
    const isOverdue = !task.completed && task.time &&
      nowMinutes >= timeToMinutes(task.time) + (task.duration || 30);
    return (
      <div
        className={`w-full text-left px-3 border-b border-border/50 ${isChild ? 'py-2' : 'py-4'} transition-colors ${
          task.completed ? 'opacity-50' : ''
        }`}
      >
        <div className="flex items-start gap-3">
          {/* Time column */}
          <div className={`${isChild ? 'w-12' : 'w-16'} flex-shrink-0 pt-0.5`}>
            {task.time ? (
              <div>
                <p className={`text-[11px] font-mono leading-tight ${
                  isOverdue ? 'text-destructive' : 'text-foreground/80'
                }`}>
                  {formatTime12h(task.time)}
                </p>
                {task.duration && !isChild && (
                  <p className={`text-[9px] font-mono mt-0.5 ${
                    isOverdue ? 'text-destructive' : 'text-muted-foreground/40'
                  }`}>
                    {Math.floor(task.duration / 60) > 0 ? `${Math.floor(task.duration / 60)}h ` : ''}{task.duration % 60 > 0 ? `${task.duration % 60}m` : ''}
                  </p>
                )}
              </div>
            ) : (
              <p className="text-[9px] font-mono text-muted-foreground/30 tracking-wider">ANYTIME</p>
            )}
          </div>

          {/* Content */}
          <button
            onClick={() => onTaskTap(task.id)}
            className="flex-1 min-w-0 text-left active:bg-muted/40 rounded-sm -m-1 p-1 transition-colors"
          >
            <p className={`${isChild ? 'text-xs' : 'text-sm'} font-display font-medium leading-snug ${
              task.completed
                ? 'line-through text-muted-foreground/50'
                : isOverdue
                  ? 'text-destructive'
                  : 'text-foreground'
            }`}>
              {task.title}
            </p>
            {task.description && !isChild && (
              <p className={`text-[11px] mt-0.5 line-clamp-1 ${
                isOverdue ? 'text-destructive' : 'text-muted-foreground/50'
              }`}>
                {task.description}
              </p>
            )}
            {task.subtasks && task.subtasks.length > 0 && (
              <p className="text-[10px] font-mono text-muted-foreground mt-1 tracking-wider">
                {task.subtasks.filter(s => s.completed).length}/{task.subtasks.length} SUBTASKS
              </p>
            )}
          </button>

          {/* Priority dot */}
          <div
            className="w-1.5 h-1.5 rounded-full mt-1.5 flex-shrink-0"
            style={{
              backgroundColor: `hsl(var(--priority-${task.priority}))`,
              opacity: 0.6,
            }}
          />
        </div>
      </div>
    );
  }
}


interface TaskDetailPanelProps {
  task: ReturnType<typeof useTaskStore.getState>['tasks'][0] | undefined;
  onUpdateTask: (id: string, updates: Partial<Task>) => void;
  onCompleteTask: (id: string) => void;
  onContinued: () => void;
}

function TaskDetailPanel({ task, onUpdateTask, onCompleteTask, onContinued }: TaskDetailPanelProps) {
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [editingNote, setEditingNote] = useState(false);
  const initialNote = useRef('');
  const noteEditorRef = useRef<HTMLDivElement | null>(null);
  const [editingSubtaskId, setEditingSubtaskId] = useState<string | null>(null);
  const [subtaskDraft, setSubtaskDraft] = useState('');
  const [addingSubtask, setAddingSubtask] = useState(false);
  const [newSubtaskDraft, setNewSubtaskDraft] = useState('');
  const { now: detailNow, minutes: nowMinutes } = useCurrentTime(1000);
  const [focusLightboxIndex, setFocusLightboxIndex] = useState<number | null>(null);
  const [tagPickerOpen, setTagPickerOpen] = useState(false);
  const editingSubtaskRef = useRef<HTMLTextAreaElement | null>(null);
  const newSubtaskRef = useRef<HTMLTextAreaElement | null>(null);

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

  // Empty state
  if (!task) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-4">
        <div className="w-12 h-12 rounded-full border border-border/20 flex items-center justify-center">
          <div className="w-2 h-2 rounded-full bg-muted-foreground/20" />
        </div>
        <p className="text-sm font-mono text-muted-foreground/40 tracking-wider">No task in focus</p>
        <p className="text-[10px] font-mono text-muted-foreground/25 tracking-widest uppercase">
          Schedule a task to get started
        </p>
      </div>
    );
  }

  const hasDescription = task.description && task.description.trim().length > 0;
  const hasAttachments = task.attachments && task.attachments.length > 0;
  const completedSubtasks = task.subtasks?.filter(s => s.completed).length ?? 0;
  const totalSubtasks = task.subtasks?.length ?? 0;

  // Lightweight countdown with seconds — use minute-level remaining + current seconds offset
  const taskEndMinutes = task.time ? timeToMinutes(task.time) + (task.duration || 30) : 0;
  const remainingWholeMinutes = task.time ? Math.max(0, taskEndMinutes - nowMinutes) : 0;
  const currentSeconds = detailNow.getSeconds();
  // Total remaining seconds = (remaining full minutes * 60) minus elapsed seconds in current minute
  const remainingSec = task.time ? Math.max(0, remainingWholeMinutes * 60 - currentSeconds) : 0;
  const countdownH = Math.floor(remainingSec / 3600);
  const countdownM = Math.floor((remainingSec % 3600) / 60);
  const countdownS = remainingSec % 60;
  const countdownLabel = `${String(countdownH).padStart(2, '0')}:${String(countdownM).padStart(2, '0')}:${String(countdownS).padStart(2, '0')}`;

  // Due date label — no date = Today, tomorrow = Tomorrow, within week = day name, else date
  const dueDateLabel = (() => {
    if (!task.dueDate) return 'Today';
    const due = new Date(task.dueDate + 'T12:00:00');
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0);
    const diffDays = Math.round((due.getTime() - todayStart.getTime()) / (1000 * 60 * 60 * 24));
    if (diffDays <= 0) return 'Today';
    if (diffDays === 1) return 'Due Tomorrow';
    if (diffDays <= 6) return `Due ${due.toLocaleDateString('en-US', { weekday: 'long' })}`;
    return `Due ${due.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
  })();

  return (
    <div className="w-full max-w-sm sm:max-w-2xl mx-auto flex flex-col gap-5">
      {/* ── Header: countdown (left, tappable → day view) + due date (right, tappable → date picker) ── */}
      <div className="flex items-center justify-between">
        <button
          onClick={() => {
            if (!task.time) return;
            const { setViewMode, setDaySubMode, setListReturnZoom, setShowListReturn } = useTaskStore.getState();
            setListReturnZoom({ taskTime: task.time, taskDuration: task.duration || 30 });
            setShowListReturn(true);
            setDaySubMode('timeline');
            setViewMode('day');
          }}
          className="text-sm font-mono tabular-nums tracking-wider text-foreground/60 font-medium active:text-foreground/80 transition-colors"
        >
          {task.time ? countdownLabel : '—'}
        </button>

        <Popover>
          <PopoverTrigger asChild>
            <button className="text-xs font-mono tracking-[0.15em] text-foreground/50 uppercase font-medium active:text-foreground/70 transition-colors">
              {dueDateLabel}
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0" align="end">
            <Calendar
              mode="single"
              selected={task.dueDate ? new Date(task.dueDate + 'T12:00:00') : undefined}
              onSelect={(date) => {
                if (date) {
                  const yyyy = date.getFullYear();
                  const mm = String(date.getMonth() + 1).padStart(2, '0');
                  const dd = String(date.getDate()).padStart(2, '0');
                  onUpdateTask(task.id, { dueDate: `${yyyy}-${mm}-${dd}` });
                } else {
                  onUpdateTask(task.id, { dueDate: undefined });
                }
              }}
              className={cn("p-3 pointer-events-auto")}
            />
          </PopoverContent>
        </Popover>
      </div>

      {/* ── Title ── */}
      {editingTitle ? (
        <div className="relative">
          <input
            autoFocus
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={() => {
              const clean = titleDraft.replace(/#\S*$/, '').trim();
              if (clean && clean !== task.title) {
                onUpdateTask(task.id, { title: clean });
              }
              setEditingTitle(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !titleDraft.match(/#\S+$/)) (e.target as HTMLInputElement).blur();
              if (e.key === 'Escape') setEditingTitle(false);
            }}
            className="text-2xl font-display font-medium tracking-tight text-foreground leading-tight bg-transparent border-b border-foreground/10 focus:border-foreground/30 outline-none pb-1 w-full"
          />
          <TagAutocomplete
            inputValue={titleDraft}
            onSelectTag={(cat, cleaned) => {
              setTitleDraft(cleaned);
              onUpdateTask(task.id, { category: cat.value });
            }}
          />
        </div>
      ) : (
        <button
          onClick={() => { setTitleDraft(task.title); setEditingTitle(true); }}
          className="text-2xl font-display font-medium tracking-tight text-foreground leading-tight text-left w-full"
        >
          {task.title}
        </button>
      )}

      {/* ── Subtasks (editable) ── */}
      <div className="flex flex-col gap-0.5">
        <div className="text-[10px] font-mono tracking-[0.12em] text-muted-foreground uppercase mb-2">
          Subtasks · {completedSubtasks}/{totalSubtasks}
        </div>
        <div className="space-y-1">
          {(task.subtasks || []).map((s) => (
            <div key={s.id} className="flex items-start gap-3 w-full min-w-0 py-2.5 px-3 rounded-md hover:bg-muted/30 transition-colors group">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  const updated = task.subtasks!.map(st =>
                    st.id === s.id ? { ...st, completed: !st.completed } : st
                  );
                  onUpdateTask(task.id, { subtasks: updated });
                }}
                className={`w-4 h-4 rounded-sm border-2 flex items-center justify-center shrink-0 mt-0.5 transition-all ${
                  s.completed
                    ? 'bg-foreground/15 border-foreground/25'
                    : 'border-muted-foreground/25 group-hover:border-muted-foreground/45'
                }`}
              >
                {s.completed && (
                  <svg width="10" height="10" viewBox="0 0 8 8" className="text-foreground/60">
                    <path d="M1.5 4L3.2 5.8L6.5 2.2" stroke="currentColor" strokeWidth="1.3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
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
                  className="block flex-1 min-w-0 w-full text-sm font-display leading-snug whitespace-pre-wrap [overflow-wrap:anywhere] text-foreground/85 bg-transparent outline-none caret-foreground/50 resize-none overflow-hidden"
                />
              ) : splitInlineLinks(s.title).some(part => part.href) ? (
                <div className={`flex-1 min-w-0 flex items-start gap-2 text-sm font-display leading-snug whitespace-pre-wrap [overflow-wrap:anywhere] ${
                  s.completed ? 'line-through text-muted-foreground/35' : 'text-foreground/85'
                }`}>
                  <span className="flex-1 min-w-0"><TextWithLinks text={s.title} /></span>
                  <button aria-label="Edit subtask" onClick={() => {
                    setEditingSubtaskId(s.id);
                    setSubtaskDraft(s.title);
                  }} className="shrink-0 p-1 text-muted-foreground/40 hover:text-foreground">
                    <Pencil size={12} />
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => {
                    setEditingSubtaskId(s.id);
                    setSubtaskDraft(s.title);
                  }}
                  className={`flex-1 min-w-0 w-full text-left text-sm font-display leading-snug whitespace-pre-wrap [overflow-wrap:anywhere] ${
                    s.completed ? 'line-through text-muted-foreground/35' : 'text-foreground/85'
                  }`}
                >
                  {s.title}
                </button>
              )}
            </div>
          ))}

          {addingSubtask ? (
            <div className="flex items-start gap-3 w-full min-w-0 py-2.5 px-3 rounded-md">
              <div className="w-4 h-4 rounded-sm border-2 border-muted-foreground/15 shrink-0 mt-0.5" />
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
                className="block flex-1 min-w-0 w-full text-sm font-display leading-snug whitespace-pre-wrap [overflow-wrap:anywhere] text-foreground/85 bg-transparent border-b border-foreground/10 focus:border-foreground/30 outline-none placeholder:text-muted-foreground/20 resize-none overflow-hidden"
              />
            </div>
          ) : (
            <button
              onClick={() => setAddingSubtask(true)}
              className="flex items-center gap-3 w-full py-2.5 px-3 rounded-md text-muted-foreground hover:text-foreground transition-colors"
            >
              <div className="w-4 h-4 rounded-sm border-2 border-dashed border-current flex items-center justify-center shrink-0">
                <span className="text-[10px] leading-none">+</span>
              </div>
            </button>
          )}
        </div>
      </div>

      {/* ── Description / Notes ── */}
      <div className="flex flex-col gap-1">
        <div className="text-[10px] font-mono tracking-[0.12em] text-muted-foreground uppercase">
          Notes
        </div>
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
            className="min-h-[40px] px-3 py-2 text-sm font-display text-foreground/80 leading-relaxed whitespace-pre-wrap break-words outline-none"
          />
        ) : (
          <button
            onClick={() => { initialNote.current = task.description || ''; setEditingNote(true); }}
            className="text-left min-h-[40px] px-3 py-2 w-full"
          >
            {hasDescription ? (
              <div className="text-sm font-display text-foreground/80 leading-relaxed whitespace-pre-wrap break-words">
                {linkify(task.description!)}
              </div>
            ) : (
              <span className="text-sm font-display text-muted-foreground">Tap to add notes…</span>
            )}
          </button>
        )}
      </div>

      {/* ── Attachments ── */}
      {hasAttachments && (
        <div className="flex flex-wrap gap-1.5">
          {task.attachments!.map((att, i) => (
            <button
              key={i}
              onClick={() => setFocusLightboxIndex(i)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-border/15 rounded-md text-[10px] font-mono text-foreground/35 hover:text-foreground/55 hover:border-border/30 transition-colors"
            >
              <Paperclip size={9} />
              <span className="truncate max-w-[120px]">{att.name}</span>
            </button>
          ))}
        </div>
      )}

      {/* ── Metadata: Category + Due Date ── */}
      <div className="flex flex-col gap-2 pt-1">
        <Popover open={tagPickerOpen} onOpenChange={setTagPickerOpen}>
          <PopoverTrigger asChild>
            <button className="flex items-center gap-2 group text-left">
              <Tag size={10} className="text-muted-foreground/25" />
              <span className="text-[10px] font-mono text-muted-foreground tracking-wider uppercase group-hover:text-foreground/50 transition-colors">
                {task.category || 'Add tag'}
              </span>
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="p-0 w-56" sideOffset={4}>
            <TagPickerMenu
              value={task.category || ''}
              onChange={(cat) => {
                onUpdateTask(task.id, { category: cat || null });
                setTagPickerOpen(false);
              }}
              onClose={() => setTagPickerOpen(false)}
            />
          </PopoverContent>
        </Popover>
        {task.dueDate && (
          <div className="flex items-center gap-2">
            <CalendarIcon size={10} className="text-muted-foreground/25" />
            <span className="text-[10px] font-mono text-muted-foreground/35 tabular-nums tracking-wider">
              Due {new Date(task.dueDate + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
            </span>
          </div>
        )}
      </div>

      <FocusActions task={task} remaining={remainingWholeMinutes} onContinued={onContinued} />

      {/* ── Complete button ── */}
      <button
        onClick={() => onCompleteTask(task.id)}
        className="mt-2 flex items-center justify-center gap-2 w-full py-3 rounded-md border border-border/20 text-foreground/60 hover:text-foreground hover:border-primary/40 hover:bg-primary/5 transition-all"
      >
        <Check size={14} strokeWidth={2} />
        <span className="text-[11px] font-mono tracking-[0.15em] uppercase">Complete Task</span>
      </button>
      {focusLightboxIndex !== null && hasAttachments && (
        <AttachmentLightbox
          attachments={task.attachments!}
          currentIndex={focusLightboxIndex}
          onClose={() => setFocusLightboxIndex(null)}
          onNavigate={setFocusLightboxIndex}
        />
      )}
    </div>
  );
}

function FocusActions({ task, remaining, onContinued }: {
  task: Task;
  remaining: number;
  onContinued?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  if (!canAdjustFocusTask(task)) return null;
  const elapsed = (task.duration || 30) - remaining;
  const canSplit = elapsed > 0 && remaining > 0;
  const button = 'min-h-11 rounded-md border border-foreground/20 px-4 text-sm font-display font-medium hover:border-foreground/50 hover:bg-foreground/5 transition-colors disabled:opacity-50';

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
    const error = continueLater(task, remaining);
    setOpen(false);
    if (error) return toast.error(error);
    toast.success(`${remaining} min saved to Library`);
    onContinued?.();
  }

  return (
    <div className="flex flex-wrap items-center justify-center gap-2" onPointerDown={event => event.stopPropagation()}>
      {canSplit && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button disabled={checking} className={button}>Continue later</button>
          </PopoverTrigger>
          <PopoverContent side="top" sideOffset={10} collisionPadding={12} className="font-display">
            <p className="font-medium break-words line-clamp-2">{task.title}</p>
            <p className="my-3 text-sm text-muted-foreground">
              Mark {elapsed} min complete and save the remaining {remaining} min to your Library.
            </p>
            <div className="flex items-center justify-between">
              <button className="min-h-11 px-2 text-sm" onClick={() => setOpen(false)}>Cancel</button>
              <button onClick={save} className="min-h-11 rounded-md bg-foreground px-4 text-sm text-background">
                Save {remaining} min
              </button>
            </div>
          </PopoverContent>
        </Popover>
      )}
      <button className={button} disabled={checking} onClick={extend}>
        {checking ? 'Checking…' : 'Extend 15m'}
      </button>
    </div>
  );
}

function timerLabel(minutes: number) {
  return [Math.floor(minutes / 60), minutes % 60].map(value => String(value).padStart(2, '0')).join(':');
}

interface MainFocusPanelProps {
  activeTask?: Task;
  parentGroup?: Task;
  nextTask?: Task;
  remaining: number;
  nowMinutes: number;
  holdProgress: number;
  onHoldStart: () => void;
  onHoldEnd: () => void;
  overdueTasks: Task[];
  isGracePeriod: boolean;
}

function MainFocusPanel({
  activeTask, parentGroup, nextTask, remaining, nowMinutes,
  holdProgress, onHoldStart, onHoldEnd, overdueTasks, isGracePeriod,
}: MainFocusPanelProps) {
  const tasks = useTaskStore(s => s.tasks);
  const siblings = parentGroup ? tasks.filter(t => t.groupId === parentGroup.id && !t.archivedAt) : [];
  const overdue = !activeTask || isGracePeriod;
  const end = (task: Task) => timeToMinutes(task.time!) + (task.duration || 30);
  const task = activeTask ?? overdueTasks.reduce<Task | undefined>((oldest, candidate) =>
    !oldest || end(candidate) < end(oldest) ? candidate : oldest, undefined);
  const nextStart = nextTask?.time ? timeToMinutes(nextTask.time) : undefined;
  const timer = activeTask ? Math.abs(remaining) : task ? nowMinutes - end(task)
    : nextStart !== undefined ? Math.max(0, nextStart - nowMinutes) : undefined;
  const progress = activeTask ? Math.min(1, Math.max(0, 1 - remaining / (activeTask.duration || 30))) : 1;
  const showHint = task && parseInt(localStorage.getItem('focus-hold-completions') || '0', 10) < 10;

  return (
    <div
      className="absolute inset-x-0 inset-y-12 flex select-none flex-col items-center overflow-y-auto px-4"
      onPointerDown={event => {
        if (!task || event.button !== 0 || event.isPrimary === false ||
            (event.target as Element).closest('button, a')) return;
        event.preventDefault();
        onHoldStart();
      }}
      onPointerUp={onHoldEnd}
      onPointerLeave={onHoldEnd}
      onPointerCancel={onHoldEnd}
    >
      <div className="my-auto flex w-full max-w-xl flex-col items-center gap-5 py-2 text-center sm:gap-7 [@media(max-height:740px)]:gap-3">
        {task && (
          <div className="flex max-w-full items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
            <span>{PRIORITY_LABELS[task.priority]}</span>
            {task.time && <span className="whitespace-nowrap">· {formatTime12h(task.time)} – {formatTime12h(end(task) % 1440)}</span>}
          </div>
        )}
        <div className="relative flex h-[280px] w-[280px] shrink-0 flex-col items-center justify-center [@media(max-height:740px)]:-my-8 [@media(max-height:740px)]:scale-75">
          {task && (
            <>
              <SegmentedProgressRing progress={progress} size={280} segments={60} barWidth={2}
                barLength={11} holdProgress={holdProgress} />
              <span aria-hidden="true" className="absolute inset-0" style={{ transform: `rotate(${progress * 360}deg)` }}>
                <span className="absolute left-1/2 top-0 h-3 w-1 -translate-x-1/2 bg-primary" />
              </span>
            </>
          )}
          <div className="font-display text-[68px] font-normal leading-none tracking-[-0.055em] tabular-nums">
            {timer !== undefined ? timerLabel(timer) : 'Free time'}
          </div>
          {timer !== undefined && (
            <span className={cn('mt-3 font-mono text-[11px] uppercase tracking-[0.12em]',
              task && overdue ? 'text-destructive' : 'text-muted-foreground')}>
              {task ? (overdue ? 'Overdue' : 'Remaining') : 'Free time'}
            </span>
          )}
        </div>
        {task && (
          <div className="max-w-full">
            <h1 className="line-clamp-3 break-words font-display text-2xl font-medium leading-tight tracking-tight sm:text-3xl" title={task.title}>
              {task.title}
            </h1>
            {parentGroup && siblings.length > 0 && (
              <p className="mt-1 truncate text-sm text-muted-foreground">
                {siblings.filter(t => t.completed).length + 1} / {siblings.length} · {parentGroup.title}
              </p>
            )}
            {!activeTask && overdueTasks.length > 1 && (
              <p className="mt-1 text-sm text-muted-foreground">{overdueTasks.length} overdue tasks</p>
            )}
            {showHint && <p className="mt-2 text-xs text-muted-foreground">Press and hold to complete</p>}
          </div>
        )}
        {activeTask && <FocusActions key={activeTask.id} task={activeTask} remaining={remaining} />}
        <div className="flex w-full max-w-sm items-baseline gap-3 border-t border-foreground/15 pt-4 text-sm text-muted-foreground">
          {nextTask && nextStart !== undefined ? (
            <>
              <span className="font-mono text-[11px] uppercase tracking-wider">{nextStart <= nowMinutes ? 'Now' : 'Next'}</span>
              <span className="truncate text-foreground">{nextTask.title}</span>
              <span className="ml-auto shrink-0 font-mono text-[11px]">{formatTime12h(nextStart)}</span>
            </>
          ) : (
            <span className="mx-auto">{task ? 'Nothing scheduled after this' : 'Nothing else scheduled today'}</span>
          )}
        </div>
      </div>
    </div>
  );
}
