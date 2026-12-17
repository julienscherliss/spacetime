import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Calendar } from '@/components/ui/calendar';
import { useIsMobile } from '@/hooks/use-mobile';
import { formatLocalDate, parseLocalDate } from '@/lib/dateOnly';
import { executeCheckInAction } from '@/lib/checkIns/actions';
import {
  CHECK_IN_POLICY,
  formatDueNote,
  formatShortWeekdayDate,
  isValidStepSplit,
} from '@/lib/checkIns/policy';
import { useCheckInsStore } from '@/store/checkInsStore';
import { useTaskStore } from '@/store/taskStore';
import { Minus, Plus, X } from 'lucide-react';

type SubMode =
  | { kind: 'main' }
  | { kind: 'first-step'; actionId: 'choose_first_step' | 'schedule_next_step' }
  | { kind: 'due-date' }
  | { kind: 'confirm-clear-due' };

interface AnchorPos {
  left: number;
  top: number;
}

const POPOVER_W = 336;
const POPOVER_EST_H = 260;

function computeDesktopAnchor(
  taskId: string,
  measuredWidth = POPOVER_W,
  measuredHeight = POPOVER_EST_H,
): AnchorPos | null {
  if (typeof document === 'undefined' || typeof window === 'undefined') return null;
  const block = document.querySelector(`[data-task-id="${taskId}"]`) as HTMLElement | null;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const w = Math.min(measuredWidth || POPOVER_W, Math.max(240, vw - 24));
  const h = Math.min(measuredHeight || POPOVER_EST_H, Math.max(160, vh - 24));
  if (!block) {
    return {
      left: Math.max(12, vw - w - 20),
      top: Math.max(12, vh - h - 24),
    };
  }
  const rect = block.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) {
    return {
      left: Math.max(12, vw - w - 20),
      top: Math.max(12, vh - h - 24),
    };
  }
  const gap = 10;
  const fitsRight = rect.right + gap + w <= vw - 12;
  const rawLeft = fitsRight ? rect.right + gap : rect.left - w - gap;
  const left = Math.max(12, Math.min(rawLeft, vw - w - 12));
  const top = Math.max(12, Math.min(rect.top, vh - h - 12));
  return { left, top };
}

export function CheckInPrompt() {
  const activePrompt = useCheckInsStore((s) => s.activePrompt);
  const closeActivePrompt = useCheckInsStore((s) => s.closeActivePrompt);
  const setPromptError = useCheckInsStore((s) => s.setPromptError);
  const tasks = useTaskStore((s) => s.tasks);
  const isMobile = useIsMobile();

  const [mode, setMode] = useState<SubMode>({ kind: 'main' });
  const [stepTitle, setStepTitle] = useState('');
  const [selectedSubtaskId, setSelectedSubtaskId] = useState<string | undefined>(undefined);
  const [stepDuration, setStepDuration] = useState<number>(CHECK_IN_POLICY.minStepDurationMinutes);
  const [focusedIdx, setFocusedIdx] = useState(0);
  const [anchorPos, setAnchorPos] = useState<AnchorPos | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const actionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const stepInputRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const touchStartYRef = useRef<number | null>(null);

  const reducedMotion = useMemo(
    () =>
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
    [],
  );

  const liveTask = activePrompt ? tasks.find((t) => t.id === activePrompt.taskId) : undefined;

  // Reset UI sub-state when a new check-in opens
  useEffect(() => {
    if (!activePrompt) return;
    setMode({ kind: 'main' });
    setStepTitle('');
    setSelectedSubtaskId(undefined);
    setStepDuration(CHECK_IN_POLICY.minStepDurationMinutes);
    setFocusedIdx(0);
    setAnchorPos(computeDesktopAnchor(activePrompt.taskId));

    const ae = document.activeElement as HTMLElement | null;
    previousFocusRef.current = ae && ae !== document.body ? ae : null;

    // Never steal focus away from an active text input/textarea/select
    const inTextField = Boolean(ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName));
    if (!inTextField) {
      requestAnimationFrame(() => {
        actionRefs.current[0]?.focus({ preventScroll: true });
      });
    }
  }, [activePrompt?.actionId, activePrompt?.taskId]);

  const restoreFocusAndClose = useCallback(
    (reason: 'dismissed' | 'stale' | 'viewport-exit' = 'dismissed') => {
      const prev = previousFocusRef.current;
      closeActivePrompt(reason);
      if (prev && typeof prev.focus === 'function' && document.contains(prev)) {
        requestAnimationFrame(() => prev.focus({ preventScroll: true }));
      }
    },
    [closeActivePrompt],
  );

  const syncDesktopAnchor = useCallback(() => {
    if (!activePrompt || isMobile) return;
    const el = containerRef.current;
    const rect = el?.getBoundingClientRect();
    const measuredW = rect && rect.width > 0 ? rect.width : POPOVER_W;
    const measuredH = rect && rect.height > 0 ? rect.height : POPOVER_EST_H;
    const next = computeDesktopAnchor(activePrompt.taskId, measuredW, measuredH);
    if (!next) return;
    setAnchorPos((prev) => (prev && prev.left === next.left && prev.top === next.top ? prev : next));
  }, [activePrompt, isMobile]);

  // Recalculate position whenever content mode, error message, or measured height changes.
  useLayoutEffect(() => {
    if (!activePrompt || isMobile) return;
    syncDesktopAnchor();
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => syncDesktopAnchor());
    ro.observe(el);
    return () => ro.disconnect();
  }, [activePrompt, isMobile, mode.kind, activePrompt?.error, syncDesktopAnchor]);

  // Close cleanly without touching the move if the task block leaves the viewport or disappears.
  useEffect(() => {
    if (!activePrompt || isMobile) return;
    const syncPos = () => {
      const block = document.querySelector(`[data-task-id="${activePrompt.taskId}"]`) as HTMLElement | null;
      if (block) {
        const rect = block.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0 && (rect.bottom < 0 || rect.top > window.innerHeight)) {
          restoreFocusAndClose('viewport-exit');
          return;
        }
      }
      syncDesktopAnchor();
    };
    window.addEventListener('scroll', syncPos, true);
    window.addEventListener('resize', syncPos);
    return () => {
      window.removeEventListener('scroll', syncPos, true);
      window.removeEventListener('resize', syncPos);
    };
  }, [activePrompt, isMobile, restoreFocusAndClose, syncDesktopAnchor]);

  // Outside click / Escape dismissal keeps the move intact
  useEffect(() => {
    if (!activePrompt) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (containerRef.current && target && !containerRef.current.contains(target)) {
        closeActivePrompt('dismissed');
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const ae = document.activeElement as HTMLElement | null;
        if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) && containerRef.current && !containerRef.current.contains(ae)) {
          return;
        }
        e.preventDefault();
        if (mode.kind !== 'main') {
          setPromptError(null);
          setMode({ kind: 'main' });
          requestAnimationFrame(() => actionRefs.current[0]?.focus({ preventScroll: true }));
        } else {
          restoreFocusAndClose('dismissed');
        }
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [activePrompt, mode.kind, closeActivePrompt, restoreFocusAndClose, setPromptError]);

  useEffect(() => {
    if (mode.kind === 'first-step') {
      requestAnimationFrame(() => stepInputRef.current?.focus());
    }
  }, [mode.kind]);

  if (!activePrompt) return null;

  const { context, recommendation, revision } = activePrompt;
  const originalDuration = liveTask?.duration ?? context.durationMinutes;
  const maxStepDuration = Math.max(
    CHECK_IN_POLICY.minStepDurationMinutes,
    originalDuration - CHECK_IN_POLICY.minRemainderDurationMinutes,
  );
  const canSplitNow = isValidStepSplit(originalDuration, stepDuration);

  const runChoice = (actionId: typeof recommendation.actions[number]['id']) => {
    setPromptError(null);
    if (actionId === 'choose_first_step' || actionId === 'schedule_next_step') {
      const firstOpen = context.openSubtasks[0];
      setSelectedSubtaskId(actionId === 'schedule_next_step' ? firstOpen?.id : undefined);
      setStepTitle(actionId === 'schedule_next_step' ? (firstOpen?.title ?? '') : '');
      setStepDuration(CHECK_IN_POLICY.minStepDurationMinutes);
      setMode({ kind: 'first-step', actionId });
      return;
    }
    if (actionId === 'change_due_date') {
      setMode({ kind: 'due-date' });
      return;
    }
    if (actionId === 'return_and_clear_due') {
      setMode({ kind: 'confirm-clear-due' });
      return;
    }
    executeCheckInAction(activePrompt.taskId, actionId, { expectedRevision: revision });
  };

  const submitFirstStep = () => {
    if (mode.kind !== 'first-step') return;
    const trimmed = stepTitle.trim();
    if (!trimmed) {
      setPromptError('Enter a short first step title.');
      stepInputRef.current?.focus();
      return;
    }
    executeCheckInAction(activePrompt.taskId, mode.actionId, {
      expectedRevision: revision,
      firstStep: {
        stepTitle: trimmed,
        stepDuration,
        subtaskId: selectedSubtaskId,
      },
    });
  };

  const handleMainKeyDown = (e: React.KeyboardEvent) => {
    if (mode.kind !== 'main') return;
    const count = recommendation.actions.length;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = (focusedIdx + 1) % count;
      setFocusedIdx(next);
      actionRefs.current[next]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = (focusedIdx - 1 + count) % count;
      setFocusedIdx(prev);
      actionRefs.current[prev]?.focus();
    }
  };

  const surfaceStyle: React.CSSProperties = isMobile
    ? {
        background: 'var(--paper-fill, #faf8f5)',
        borderTop: '1px solid var(--paper-line, rgba(25, 25, 23, 0.12))',
        boxShadow: '0 -12px 32px -12px rgb(25 25 23 / 0.18)',
        fontFamily: 'var(--paper-font)',
        transition: reducedMotion ? 'none' : 'transform 160ms ease, opacity 160ms ease',
      }
    : {
        position: 'fixed',
        left: anchorPos?.left ?? 20,
        top: anchorPos?.top ?? 80,
        width: POPOVER_W,
        maxWidth: 'calc(100vw - 24px)',
        maxHeight: 'calc(100vh - 24px)',
        overflowY: 'auto',
        background: 'var(--paper-fill, #faf8f5)',
        border: '1px solid var(--paper-line, rgba(25, 25, 23, 0.12))',
        boxShadow: '0 10px 30px -14px rgb(25 25 23 / 0.18), 0 0 0 1px rgb(25 25 23 / 0.04)',
        fontFamily: 'var(--paper-font)',
        transition: reducedMotion ? 'none' : 'opacity 140ms ease',
      };

  const titleId = 'task-checkin-heading';

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      data-checkin-prompt
      data-checkin-task-id={activePrompt.taskId}
      onTouchStart={(e) => {
        if (isMobile && e.touches.length === 1) {
          touchStartYRef.current = e.touches[0].clientY;
        }
      }}
      onTouchEnd={(e) => {
        if (!isMobile || touchStartYRef.current === null) return;
        const dy = e.changedTouches[0].clientY - touchStartYRef.current;
        touchStartYRef.current = null;
        if (dy > 56) restoreFocusAndClose('dismissed');
      }}
      className={
        isMobile
          ? 'fixed inset-x-0 bottom-0 z-[95] rounded-t-[18px] px-5 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] pointer-events-auto'
          : 'z-[95] rounded-[12px] px-4 py-3.5 pointer-events-auto'
      }
      style={surfaceStyle}
    >
      {isMobile && (
        <div
          className="mx-auto mb-3 h-1 w-9 rounded-full"
          style={{ background: 'color-mix(in srgb, var(--paper-ink, #191917) 16%, transparent)' }}
          aria-hidden="true"
        />
      )}

      {/* Header — task title shown once + quiet explanation */}
      <div className="flex items-start justify-between gap-2 mb-2.5">
        <div className="min-w-0 flex-1">
          <div
            id={titleId}
            className="text-[15px] font-normal tracking-[-0.015em] text-foreground truncate"
          >
            {context.title}
          </div>
          <div
            className="text-[13px] tracking-[-0.005em] truncate mt-0.5"
            style={{ color: 'var(--paper-dim, rgba(25, 25, 23, 0.56))' }}
          >
            {recommendation.quietNote}
          </div>
        </div>
        <button
          type="button"
          onClick={() => restoreFocusAndClose('dismissed')}
          aria-label="Dismiss check-in"
          className="min-w-[36px] min-h-[36px] -mt-1 -mr-1.5 inline-flex items-center justify-center rounded-md text-muted-foreground/55 hover:text-foreground transition-colors shrink-0"
        >
          <X size={15} strokeWidth={1.6} />
        </button>
      </div>

      {activePrompt.error && (
        <p
          role="alert"
          className="text-[12px] leading-snug mb-2.5 text-destructive/85"
        >
          {activePrompt.error}
        </p>
      )}

      {mode.kind === 'main' && (
        <div
          className="flex flex-col border-t"
          style={{ borderColor: 'var(--paper-line, rgba(25, 25, 23, 0.1))' }}
          onKeyDown={handleMainKeyDown}
        >
          {recommendation.actions.map((choice, idx) => {
            const isDefault = idx === 0;
            const subtitle =
              choice.id === 'schedule_next_step' && choice.subtaskTitle
                ? choice.subtaskTitle
                : (choice.id === 'revisit_next_week' || choice.id === 'revisit_next_month') && choice.targetDate
                  ? formatShortWeekdayDate(choice.targetDate, context.timezone)
                  : undefined;

            return (
              <button
                key={choice.id}
                ref={(el) => {
                  actionRefs.current[idx] = el;
                }}
                type="button"
                data-checkin-action={choice.id}
                onFocus={() => setFocusedIdx(idx)}
                onClick={() => runChoice(choice.id)}
                className={`w-full text-left flex items-center justify-between gap-2 px-1 py-2.5 transition-colors hover:bg-black/[0.035] focus-visible:outline-none focus-visible:bg-black/[0.05] rounded-[4px] ${
                  isMobile ? 'min-h-[44px]' : 'min-h-[38px]'
                } ${
                  isDefault
                    ? 'font-medium text-[14px] text-foreground'
                    : 'font-normal text-[14px] text-foreground/85'
                }`}
              >
                <span className="truncate">{choice.label}</span>
                {subtitle && (
                  <span
                    className="font-mono text-[11px] shrink-0 max-w-[125px] truncate"
                    style={{ color: 'var(--paper-dim, rgba(25, 25, 23, 0.5))' }}
                  >
                    {subtitle}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {mode.kind === 'first-step' && (
        <div
          className="pt-2.5 border-t space-y-2.5"
          style={{ borderColor: 'var(--paper-line, rgba(25, 25, 23, 0.1))' }}
        >
          {context.openSubtasks.length === 0 ? (
            <div className="text-[13px] text-foreground/90">
              What's the first step?
            </div>
          ) : (
            <div className="space-y-1">
              {context.openSubtasks.slice(0, 4).map((st) => {
                const selected = selectedSubtaskId === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => {
                      setSelectedSubtaskId(st.id);
                      setStepTitle(st.title);
                      stepInputRef.current?.focus();
                    }}
                    className={`w-full text-left px-2 py-1.5 rounded-[5px] text-[13px] transition-colors truncate ${
                      selected
                        ? 'bg-black/[0.07] text-foreground font-medium'
                        : 'text-foreground/75 hover:bg-black/[0.035]'
                    }`}
                  >
                    {st.title}
                  </button>
                );
              })}
            </div>
          )}

          <input
            ref={stepInputRef}
            type="text"
            value={stepTitle}
            onChange={(e) => {
              setStepTitle(e.target.value);
              if (
                selectedSubtaskId &&
                context.openSubtasks.find((s) => s.id === selectedSubtaskId)?.title !== e.target.value
              ) {
                setSelectedSubtaskId(undefined);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                submitFirstStep();
              }
            }}
            placeholder="First 15-minute step…"
            aria-label="First step title"
            className="w-full px-2.5 py-2 rounded-[6px] bg-white/75 text-[14px] text-foreground placeholder:text-muted-foreground/45 focus:outline-none"
            style={{ border: '1px solid var(--paper-line, rgba(25, 25, 23, 0.14))' }}
          />

          <div className="flex items-center justify-between gap-2 text-[12px]">
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                aria-label="Decrease step duration"
                disabled={stepDuration <= 15}
                onClick={() => setStepDuration((d) => Math.max(15, d - 15))}
                className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-[5px] hover:bg-black/[0.05] disabled:opacity-35"
              >
                <Minus size={13} />
              </button>
              <span className="font-mono text-[12px] tabular-nums min-w-[36px] text-center">
                {stepDuration}m
              </span>
              <button
                type="button"
                aria-label="Increase step duration"
                disabled={stepDuration + 15 > maxStepDuration}
                onClick={() => setStepDuration((d) => Math.min(maxStepDuration, d + 15))}
                className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-[5px] hover:bg-black/[0.05] disabled:opacity-35"
              >
                <Plus size={13} />
              </button>
            </div>
            <span
              className="font-mono text-[11px] truncate"
              style={{ color: 'var(--paper-dim, rgba(25, 25, 23, 0.52))' }}
            >
              {canSplitNow ? `${originalDuration - stepDuration}m in Library` : 'Too short to split'}
            </span>
          </div>

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={() => {
                setPromptError(null);
                setMode({ kind: 'main' });
                requestAnimationFrame(() => actionRefs.current[0]?.focus({ preventScroll: true }));
              }}
              className={`px-2 py-2 text-[13px] text-muted-foreground hover:text-foreground transition-colors ${
                isMobile ? 'min-h-[44px]' : ''
              }`}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!stepTitle.trim() || !canSplitNow}
              onClick={submitFirstStep}
              className={`px-3 py-2 text-[13px] font-medium text-foreground rounded-[6px] bg-black/[0.06] hover:bg-black/[0.1] disabled:opacity-40 transition-colors ${
                isMobile ? 'min-h-[44px]' : ''
              }`}
            >
              Schedule step
            </button>
          </div>
        </div>
      )}

      {mode.kind === 'confirm-clear-due' && (
        <div
          className="pt-2.5 border-t space-y-2.5"
          style={{ borderColor: 'var(--paper-line, rgba(25, 25, 23, 0.1))' }}
        >
          <p className="text-[13px] text-foreground/85 leading-snug">
            Return to Library and remove the due date
            {context.dueDate ? ` (${formatDueNote(context.dueDate, context.todayDate)} · ${formatShortWeekdayDate(context.dueDate, context.timezone)})` : ''}?
          </p>
          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={() => setMode({ kind: 'main' })}
              className={`px-2 py-2 text-[13px] text-muted-foreground hover:text-foreground transition-colors ${
                isMobile ? 'min-h-[44px]' : ''
              }`}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() =>
                executeCheckInAction(activePrompt.taskId, 'return_and_clear_due', {
                  expectedRevision: revision,
                })
              }
              className={`px-3 py-2 text-[13px] font-medium text-foreground rounded-[6px] bg-black/[0.06] hover:bg-black/[0.1] transition-colors ${
                isMobile ? 'min-h-[44px]' : ''
              }`}
            >
              Library · Remove due date
            </button>
          </div>
        </div>
      )}

      {mode.kind === 'due-date' && (
        <div
          className="pt-2 border-t"
          style={{ borderColor: 'var(--paper-line, rgba(25, 25, 23, 0.1))' }}
        >
          <Calendar
            mode="single"
            selected={context.dueDate ? parseLocalDate(context.dueDate) : undefined}
            onSelect={(d) => {
              if (!d) return;
              executeCheckInAction(activePrompt.taskId, 'change_due_date', {
                expectedRevision: revision,
                newDueDate: formatLocalDate(d),
              });
            }}
            className="p-1"
          />
          <div className="flex items-center justify-between px-1 pt-1">
            <button
              type="button"
              onClick={() => setMode({ kind: 'main' })}
              className={`px-2 py-1.5 text-[13px] text-muted-foreground hover:text-foreground ${
                isMobile ? 'min-h-[44px]' : ''
              }`}
            >
              Cancel
            </button>
            {context.dueDate && (
              <button
                type="button"
                onClick={() =>
                  executeCheckInAction(activePrompt.taskId, 'change_due_date', {
                    expectedRevision: revision,
                    newDueDate: null,
                  })
                }
                className={`px-2 py-1.5 text-[13px] text-muted-foreground hover:text-foreground ${
                  isMobile ? 'min-h-[44px]' : ''
                }`}
              >
                Clear due date
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
