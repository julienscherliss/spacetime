import { useCarryStore } from '@/store/carryStore';
import { useTaskStudy } from './TaskStudy';
import { taskTitleFields, finishTaskCapture, finishLibraryCapture } from '@/lib/titleCapture';
import { useState, useEffect, useMemo, useLayoutEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useTaskStore, Priority, RecurrencePattern, CustomUnit, NthWeekday, NthWeek } from '@/store/taskStore';
import { useCheckInsStore } from '@/store/checkInsStore';
import { SubtaskList, Subtask, SubtaskListHandle } from '@/components/SubtaskList';
import { X, Trash2, Repeat, ChevronDown, CircleDashed, Link, Unlink, Clock, Calendar, Inbox, CalendarCheck, XCircle, Paperclip, ExternalLink, Check, AlertTriangle, Tag, Upload, FileText, Bell, PauseCircle, Layers, Sparkles, ArrowLeft, Flag, ListChecks, Menu, Hand, Copy } from 'lucide-react';
import { GroupNamePrompt } from '@/components/GroupNamePrompt';
import { AttachmentLightbox } from '@/components/AttachmentLightbox';
import { AttachmentThumb } from '@/components/AttachmentThumb';
import { uploadAttachments, attachmentMimeType, type TaskAttachment } from '@/lib/attachmentFiles';
import { useTimezoneStore } from '@/store/timezoneStore';
import { libraryFieldsFromTask, useLibraryStore } from '@/store/libraryStore';
import { useLibraryDuePrompt } from '@/components/LibraryDueDatePrompt';
import { IconPicker } from '@/components/IconPicker';
import { getIconByName } from '@/lib/iconLibrary';
import { resolveCategoryIcon } from '@/lib/resolveTaskIcon';
import { TagAutocomplete } from '@/components/TagAutocomplete';
import { TagPickerMenu } from '@/components/TagPickerMenu';
import { useNaturalTitleMeta } from '@/hooks/useNaturalTitleMeta';
import { NaturalMetaChips } from '@/components/NaturalMetaChips';
import { formatTime12h } from '@/hooks/useCurrentTime';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar as CalendarPicker } from '@/components/ui/calendar';
import { DurationPicker } from '@/components/ScrollWheelPicker';
import { endDraft, endLabel, RepeatEnd } from './RepeatEnd';
import { lastOccurrence } from '../../shared/taskRecurrence';
import { format, differenceInCalendarDays } from 'date-fns';
import { getAppClock } from '@/lib/appEntryDestination';
import { formatMinutes } from '@/lib/analytics';
import { describeDue } from '@/lib/dueLabel';
import { SheetSwap, TagPanel, DurationPanel, DuePanel, PanelList, type SheetPanelName } from '@/components/SheetPanels';
import './taskEditor.css';
import { DescriptionWithLinks } from '@/components/DescriptionWithLinks';
import { toast } from 'sonner';
import { useColorSchemeStore } from '@/store/colorSchemeStore';
import { useIsMobile } from '@/hooks/use-mobile';

const PRIORITY_LABELS = ['Flex', 'Semi', 'Fixed', 'Lock'] as const;

const RECURRENCE_OPTIONS = [
  { label: 'No repeat', value: 'none' },
  { label: 'Daily', value: 'daily' },
  { label: 'Every weekday (Mon–Fri)', value: 'weekdays' },
  { label: 'Weekly', value: 'weekly' },
  { label: 'Monthly (by date)', value: 'monthly' },
  { label: 'Monthly (by weekday)', value: 'monthlyNth' },
  { label: 'Yearly', value: 'yearly' },
  { label: 'Custom...', value: 'custom' },
] as const;

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const NTH_WEEK_LABELS: { label: string; value: 1 | 2 | 3 | 4 | -1 }[] = [
  { label: '1st', value: 1 },
  { label: '2nd', value: 2 },
  { label: '3rd', value: 3 },
  { label: '4th', value: 4 },
  { label: 'Last', value: -1 },
];
const UNIT_OPTIONS: { label: string; value: CustomUnit }[] = [
  { label: 'days', value: 'days' },
  { label: 'weeks', value: 'weeks' },
  { label: 'months', value: 'months' },
  { label: 'years', value: 'years' },
];

const REMINDER_OPTIONS: { label: string; value: number }[] = [
  { label: 'At start', value: 0 },
  { label: '5 min', value: 5 },
  { label: '10 min', value: 10 },
  { label: '15 min', value: 15 },
  { label: '30 min', value: 30 },
  { label: '1 hour', value: 60 },
  { label: '2 hours', value: 120 },
  { label: '4 hours', value: 240 },
  { label: '8 hours', value: 480 },
  { label: '12 hours', value: 720 },
  { label: '24 hours', value: 1440 },
];

function recurrenceToType(r?: RecurrencePattern): string {
  if (!r) return 'none';
  return r.type;
}

function recurrenceLabel(r?: RecurrencePattern): string {
  const label = frequencyLabel(r);
  return r?.end ? `${label} · Until ${endLabel(r.end)}` : label;
}

function frequencyLabel(r?: RecurrencePattern): string {
  if (!r) return 'No repeat';
  switch (r.type) {
    case 'daily': return 'Daily';
    case 'weekdays': return 'Mon–Fri';
    case 'weekly': return `Weekly (${r.days.map(d => DAY_LABELS[d]).join(', ')})`;
    case 'monthly': return `Monthly (day ${r.dayOfMonth})`;
    case 'monthlyNth': {
      const labels = r.positions.map((p) => {
        const wk = NTH_WEEK_LABELS.find((w) => w.value === p.week)?.label ?? `${p.week}`;
        return `${wk} ${DAY_LABELS[p.day]}`;
      });
      return `Monthly (${labels.join(', ')})`;
    }
    case 'yearly': return 'Yearly';
    case 'custom': {
      const base = `Every ${r.interval} ${r.unit}`;
      if (r.unit === 'weeks' && r.days && r.days.length > 0) {
        return `${base} on ${r.days.map(d => DAY_LABELS[d]).join(', ')}`;
      }
      return base;
    }
  }
}

function formatDuration(m: number): string {
  const h = Math.floor(m / 60);
  const mins = m % 60;
  if (h > 0 && mins > 0) return `${h}h ${mins}m`;
  if (h > 0) return `${h}h`;
  return `${mins}m`;
}

function formatScheduleContext(date: string, time?: string, duration?: number): string {
  const d = new Date(date + 'T12:00:00');
  const dayStr = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const parts = [dayStr];
  if (time) parts.push(`at ${formatTime12h(time)}`);
  return parts.join(' ');
}

function getDueDateText(dueDate: string): { relative: string; absolute: string; isOverdue: boolean } {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const due = new Date(dueDate + 'T12:00:00');
  due.setHours(0, 0, 0, 0);
  const diffMs = due.getTime() - today.getTime();
  const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24));
  const absolute = due.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

  return { relative: describeDue(dueDate, today).text, absolute, isOverdue: diffDays < 0 };
}

function isValidUrl(str: string): boolean {
  try {
    const url = new URL(str);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch { return false; }
}

function getDomain(url: string): string {
  try { return new URL(url).hostname.replace('www.', ''); } catch { return url; }
}

export function TaskEditPanel() {
  const study = useTaskStudy();
  const {
    tasks, editingTaskId, setEditingTask, updateTask, updateFutureInstances, updateLinkedSeries,
    deleteTask, deleteFutureInstances, deleteRecurrenceSeries, removeInstances,
    setFocusTask, setViewMode, generateRecurringInstances, linkSeriesFromDate,
    convertTaskToGroup,
  } = useTaskStore();
  const task = tasks.find((t) => t.id === editingTaskId);
  const [showGroupPrompt, setShowGroupPrompt] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showAdvancedSettings, setShowAdvancedSettings] = useState(false);
  // One surface, one decision: a metadata control swaps the body for its panel.
  const [panel, setPanel] = useState<SheetPanelName | null>(null);
  const togglePanel = (next: SheetPanelName) => setPanel(current => current === next ? null : next);
  const closePanel = () => setPanel(null);
  const [editingDetails, setEditingDetails] = useState(false);
  const [showPriorityPicker, setShowPriorityPicker] = useState(false);
  const [showAttrPriorityPicker, setShowAttrPriorityPicker] = useState(false);
  const [showAttrIconPicker, setShowAttrIconPicker] = useState(false);
  const detailsRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState<{height:number;top:number}|null>(null);
  useEffect(() => {
    if (!task || task.type === 'group') return;
    const vv = window.visualViewport;
    if (!vv) return;
    const refresh = () => setViewport({height:vv.height,top:vv.offsetTop});
    refresh(); vv.addEventListener('resize',refresh);vv.addEventListener('scroll',refresh);
    return () => {vv.removeEventListener('resize',refresh);vv.removeEventListener('scroll',refresh);};
  }, [task?.id]);
  useEffect(() => {
    if (!task || task.type === 'group') return;
    const outside = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (detailsRef.current?.contains(target) || target.closest('[data-radix-popper-content-wrapper], [data-task-setting-overlay]')) return;
      setEditingDetails(false);
      if (!showSettings) setShowRecurrence(false);
    };
    document.addEventListener('pointerdown',outside);document.addEventListener('focusin',outside);
    return () => {document.removeEventListener('pointerdown',outside);document.removeEventListener('focusin',outside);};
  }, [showSettings, task?.id]);

  // If the editing target is a Group, the dedicated GroupEditPanel handles it.
  // We need to render nothing here, but we MUST keep all hooks running in
  // order — so the gate is applied at the JSX level, not as an early return.
  const isGroup = task?.type === 'group';
  const isMobile = useIsMobile();

  const [title, setTitle] = useState(task?.title || '');
  const [description, setDescription] = useState(task?.description || '');
  const [subtasks, setSubtasks] = useState<Subtask[]>(task?.subtasks || []);
  const [priority, setPriority] = useState<Priority>(task?.priority || 0);
  const activeScheme = useColorSchemeStore((s) => s.getActiveScheme());
  // Per-priority chip color: always use the scheme's FILL color so the chip
  // matches exactly what the user picked in the theme editor.
  const getPriorityColor = (p: Priority): string => activeScheme.priorities[p].fill;
  const root = task?.recurrenceParentId && !task.detachedFromSeries
    ? tasks.find(t => t.id === task.recurrenceParentId) ?? task : task;
  const start = root?.originalDate || root?.date || format(new Date(), 'yyyy-MM-dd');
  const minEnd = task?.originalDate || task?.date || start;
  const [ending, setEnding] = useState(() => endDraft(minEnd, root?.recurrence?.end));
  const [recurrenceType, setRecurrenceType] = useState(recurrenceToType(task?.recurrence));
  const [weeklyDays, setWeeklyDays] = useState<number[]>(() => {
    if (task?.recurrence?.type === 'weekly') return task.recurrence.days;
    if (task?.recurrence?.type === 'custom' && task.recurrence.days) return task.recurrence.days;
    if (task?.date) return [new Date(task.date + 'T12:00:00').getDay()];
    return [new Date().getDay()];
  });
  const [customInterval, setCustomInterval] = useState(
    task?.recurrence?.type === 'custom' ? task.recurrence.interval : 1
  );
  const [customUnit, setCustomUnit] = useState<CustomUnit>(
    task?.recurrence?.type === 'custom' ? task.recurrence.unit : 'weeks'
  );
  const [nthPositions, setNthPositions] = useState<NthWeekday[]>(() => {
    if (task?.recurrence?.type === 'monthlyNth') return task.recurrence.positions;
    if (task?.date) {
      const dt = new Date(task.date + 'T12:00:00');
      // Default: same day-of-week, same nth occurrence within month
      const dayOfMonth = dt.getDate();
      const week = (Math.ceil(dayOfMonth / 7) as 1 | 2 | 3 | 4 | -1);
      return [{ week, day: dt.getDay() }];
    }
    return [{ week: 1, day: new Date().getDay() }];
  });
  // Routine is OFF by default for new recurring tasks — user must opt in via the chip.
  const [isRoutine, setIsRoutine] = useState(task?.isRoutine === true && task?.type === 'recurring');
  const [isLinked, setIsLinked] = useState(task?.recurrence ? true : (task?.linked || false));
  const [showRecurrence, setShowRecurrence] = useState(false);
  const [showCatPicker, setShowCatPicker] = useState(false);
  const [taskCategory, setTaskCategory] = useState(task?.category || '');
  const [taskIcon, setTaskIcon] = useState<string | null>(task?.icon || null);
  const [showIconPicker, setShowIconPicker] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [dueDate, setDueDate] = useState<string>(task?.dueDate || '');
  const [showDuePicker, setShowDuePicker] = useState(false);
  const [showDurationPicker, setShowDurationPicker] = useState(false);
  const [durationEdited, setDurationEdited] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [attachments, setAttachments] = useState<TaskAttachment[]>(
    task?.attachments || []
  );
  const [isUploading, setIsUploading] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  // Follow a reminder edited on another device until this editor has its
  // own change. An unrelated title edit must not restore a stale offset.
  const [reminderDraft, setReminderDraft] = useState<{ offsets: number[]; muted: boolean } | null>(null);
  const reminders = reminderDraft?.offsets ?? task?.reminders ?? [];
  const remindersMuted = reminderDraft?.muted ?? task?.remindersMuted ?? false;
  const [showReminderModal, setShowReminderModal] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  
  const titleInputRef = useRef<HTMLInputElement>(null);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const subtaskListRef = useRef<SubtaskListHandle>(null);
  const hydratedTaskIdRef = useRef<string | null>(null);
  const openedAtRef = useRef(0);
  const libraryCategories = useLibraryStore((s) => s.categories);
  const checkInsRollout = useTimezoneStore((s) => s.checkInsRollout);
  const logicalTaskId = task ? (task.logicalTaskId || task.id) : '';
  const checkInsMuted = useCheckInsStore((s) =>
    logicalTaskId ? Boolean(s.historyByLogicalId[logicalTaskId]?.muted) : false,
  );
  const { parsed, dismissSpan, seedFromText, reparse } = useNaturalTitleMeta(
    title,
    libraryCategories,
    { allowTime: !task?.inWaitingRoom },
  );
  const dismissKind = (kind: 'date' | 'duration' | 'tag' | 'time') => {
    parsed.spans.filter((s) => s.kind === kind).forEach(dismissSpan);
  };

  const isRecurring = !!(task?.recurrence || task?.isRecurrenceInstance) && recurrenceType !== 'none';

  useLayoutEffect(() => {
    if (task) {
      hydratedTaskIdRef.current = null;
      openedAtRef.current = Date.now();
      setTitle(task.title);
      setDescription(task.description || '');
      setSubtasks(task.subtasks || []);
      setPriority(task.priority);
      setIsRoutine(task.isRoutine === true && task.type === 'recurring');
      setIsLinked(task.recurrence ? true : (task.linked || false));
      setRecurrenceType(recurrenceToType(task.recurrence));
      setEnding(endDraft(minEnd, root?.recurrence?.end));
      const taskDay = task.date ? new Date(task.date + 'T12:00:00').getDay() : new Date().getDay();
      setWeeklyDays(
        task.recurrence?.type === 'weekly' ? task.recurrence.days :
        task.recurrence?.type === 'custom' && task.recurrence.days ? task.recurrence.days :
        [taskDay]
      );
      setCustomInterval(task.recurrence?.type === 'custom' ? task.recurrence.interval : 1);
      setCustomUnit(task.recurrence?.type === 'custom' ? task.recurrence.unit : 'weeks');
      if (task.recurrence?.type === 'monthlyNth') {
        setNthPositions(task.recurrence.positions);
      } else if (task.date) {
        const dt = new Date(task.date + 'T12:00:00');
        const dayOfMonth = dt.getDate();
        const week = (Math.ceil(dayOfMonth / 7) as 1 | 2 | 3 | 4 | -1);
        setNthPositions([{ week, day: dt.getDay() }]);
      }
      setShowSettings(false);
      setShowAdvancedSettings(false);
      setEditingDetails(false);
      setShowPriorityPicker(false);
      setShowAttrPriorityPicker(false);
      setShowIconPicker(false);
      setShowAttrIconPicker(false);
      setShowRecurrence(false);
      setShowDeleteConfirm(false);
      setDueDate(task.dueDate || '');
      setTaskCategory(task.category || '');
      setTaskIcon(task.icon || null);
      setShowDuePicker(false);
      setShowCatPicker(false);
      setShowDurationPicker(false);
      setDurationEdited(false);
      setSaveStatus('idle');
      setAttachments(task.attachments || []);
      setLightboxIndex(null);
      setIsUploading(false);
      setReminderDraft(null);
      setShowReminderModal(false);
      seedFromText(task.title);
      hydratedTaskIdRef.current = task.id;
      
    } else {
      hydratedTaskIdRef.current = null;
    }
  }, [task?.id]);

  useEffect(() => {
    if (task && !task.title.trim() && titleInputRef.current && !isMobile) {
      titleInputRef.current.focus();
    }
  }, [task?.id, isMobile]);

  const pattern = useMemo((): RecurrencePattern | undefined => {
    const taskDay = task?.date ? new Date(task.date + 'T12:00:00').getDay() : new Date().getDay();
    switch (recurrenceType) {
      case 'none': return undefined;
      case 'daily': return { type: 'daily' };
      case 'weekdays': return { type: 'weekdays' };
      case 'weekly': return { type: 'weekly', days: weeklyDays.length > 0 ? weeklyDays : [taskDay] };
      case 'monthly': return { type: 'monthly', dayOfMonth: new Date(start + 'T12:00:00').getDate() };
      case 'monthlyNth': {
        const positions = nthPositions.length > 0 ? nthPositions : [{ week: 1 as NthWeek, day: taskDay }];
        return { type: 'monthlyNth', positions };
      }
      case 'yearly': {
        const d = new Date(start + 'T12:00:00');
        return { type: 'yearly', month: d.getMonth(), dayOfMonth: d.getDate() };
      }
      case 'custom': {
        const pattern: RecurrencePattern = {
          type: 'custom',
          interval: Math.max(1, customInterval),
          unit: customUnit,
        };
        if (customUnit === 'weeks') {
          pattern.days = weeklyDays.length > 0 ? weeklyDays : [taskDay];
        }
        return pattern;
      }
      default: return undefined;
    }
  }, [recurrenceType, task?.date, start, weeklyDays, nthPositions, customInterval, customUnit]);

  const until = useMemo(() => pattern && ending.mode === 'after'
    ? lastOccurrence(pattern, start, Number(ending.count)) : ending.date, [pattern, start, ending]);
  const invalidEnd = !!pattern && ending.mode !== 'never' &&
    (!until || !/^\d{4}-\d{2}-\d{2}$/.test(until) || until < minEnd);
  const end = !invalidEnd && ending.mode !== 'never' && until
    ? { on: until, ...(ending.mode === 'after' ? { after: Number(ending.count) } : {}) } : undefined;
  const recurrence = pattern && end ? { ...pattern, end } : pattern;

  const chooseFrequency = (frequency: string) => {
    setRecurrenceType(frequency);
    if (frequency === 'none') {
      setIsRoutine(false);
      setIsLinked(false);
      setEnding(endDraft(minEnd));
      setShowRecurrence(false);
    } else if (frequency === 'weekly' && task?.date) {
      const day = new Date(task.date + 'T12:00:00').getDay();
      if (!weeklyDays.includes(day)) setWeeklyDays([day]);
    }
  };

  const getUpdates = (overrideSubtasks?: Subtask[]) => {
    const parentId = task?.recurrenceParentId || task?.id;
    const seriesId = task?.seriesId || parentId;
    const finalSubtasks = overrideSubtasks ?? subtasks;
    const live = reparse(title);
    const cleanedTitle = live.spans.length > 0 && live.title.trim() ? live.title : title;
    const nextDueDate = live.dueDate ?? dueDate;
    const nextCategory = live.category ?? taskCategory;
    return {
      ...(!task?.title.trim() ? taskTitleFields(cleanedTitle, description) : { title: cleanedTitle, description: description || undefined }),
      // Always send the array (even empty) so a stale `undefined` can never wipe persisted subtasks.
      subtasks: finalSubtasks,
      priority,
      recurrence,
      type: recurrence ? 'recurring' as const : 'one-time' as const,
      isRoutine: recurrence ? isRoutine : false,
      // Invariant: any task with recurrence must be linked. Unlinking now means
      // converting to a one-time task (handled by the dedicated UNLINK action).
      linked: recurrence ? true : false,
      linkedGroupId: recurrence ? (task?.linkedGroupId || task?.id || seriesId) : undefined,
      detachedFromSeries: false,
      dueDate: nextDueDate || undefined,
      category: nextCategory || undefined,
      ...(live.duration !== undefined ? { duration: live.duration } : {}),
      ...(live.time && !task?.inWaitingRoom ? { time: live.time } : {}),
      icon: taskIcon || undefined,
      reminders: remindersMuted ? [] : reminders,
      remindersMuted,
      attachments: attachments.length > 0 ? attachments : undefined,
    };
  };

  const syncUpcomingInstances = () => {
    const endDate = new Date();
    endDate.setDate(endDate.getDate() + 60);
    setTimeout(() => {
      generateRecurringInstances(
        new Date().toISOString().split('T')[0],
        endDate.toISOString().split('T')[0]
      );
    }, 50);
  };

  const showSaveConfirmation = () => {
    setSaveStatus('saving');
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = setTimeout(() => {
      setSaveStatus('saved');
      saveTimeoutRef.current = setTimeout(() => setSaveStatus('idle'), 1200);
    }, 300);
  };

  const handleSave = () => {
    if (invalidEnd) {
      setShowSettings(true);
      setShowRecurrence(true);
      toast.error('Check when this repeat ends.');
      return false;
    }
    if (!task) return;
    if (hydratedTaskIdRef.current !== task.id) return;
    // Flush any text the user typed in the "add subtask" field but never pressed Enter on.
    const flushed = subtaskListRef.current?.flushPendingInput();
    const updates = getUpdates(flushed);

    if (isRecurring && task.linked !== isLinked) {
      linkSeriesFromDate(task.id, task.date, isLinked);
    }

    const parentId = task.recurrenceParentId || task.id;
    const hadRecurrence = !!task.recurrence;
    const hasRecurrence = !!updates.recurrence;
    const wasLinked = task.linked !== false;

    // Linked + recurring → propagate edits to all future occurrences automatically.
    // Unlinked → edits stay local (no prompt needed).
    if (isRecurring && wasLinked && isLinked) {
      updateFutureInstances(task.id, task.date, updates);
      // Reminders should apply to the entire linked chain (past instances
      // too) — not just future ones — so a new alert is reflected across
      // every event in the series unless an instance is unlinked.
      const remindersChanged =
        JSON.stringify(task.reminders || []) !== JSON.stringify(updates.reminders || []) ||
        !!task.remindersMuted !== !!updates.remindersMuted;
      if (remindersChanged) {
        updateLinkedSeries(task.id, { reminders: updates.reminders, remindersMuted: updates.remindersMuted });
      }
    } else {
      updateTask(task.id, updates);
      if (updates.title !== title) {
        // A second save during the close animation must keep the same result.
        setTitle(updates.title);
        setDescription(updates.description ?? '');
      }
    }

    if (!hasRecurrence && hadRecurrence) {
      removeInstances(parentId);
      return;
    }

    if (hasRecurrence) syncUpcomingInstances();
  };

  const placeTask = (copy: boolean) => {
    if (!task || isUploading || handleSave() === false) return;
    const state = useTaskStore.getState();
    const saved = state.tasks.find(t => t.id === task.id);
    if (!saved?.time) return;
    setEditingTask(null);
    state.setNavigateToDate(saved.date);
    state.setDaySubMode('timeline');
    setViewMode('day');
    useCarryStore.getState().pickup({
      taskId: copy ? 'copy:' + saved.id : saved.id, copySourceId: copy ? saved.id : undefined,
      title: saved.title, duration: saved.duration || 30, fromDate: saved.date,
      fromTime: saved.time, pickedUpAt: Date.now(),
    });
  };

  const handleClose = (explicit = false) => {
    if (isUploading) { toast.info('Wait for the attachment to finish uploading.'); return; }
    if (!explicit && Date.now() - openedAtRef.current < 350) return;
    if (handleSave() === false) return;
    showSaveConfirmation();
    // Start optional native generation after dismissal so even a fast response
    // cannot race this editor. Discard it if another save replaced the draft.
    const saved = task && !task.title.trim()
      ? useTaskStore.getState().tasks.find(t => t.id === task.id) : undefined;
    setTimeout(() => {
      const state = useTaskStore.getState();
      if (state.editingTaskId !== task?.id) return;
      setEditingTask(null);
      if (saved && state.tasks.includes(saved)) void finishTaskCapture(saved.id);
    }, 400);
  };

  const closeRef = useRef(handleClose);
  closeRef.current = handleClose;
  // Another part of Spacetime is taking over the screen (Billing from a tag):
  // close the way Done does, so edits are saved.
  useEffect(() => {
    const onCloseSheets = () => { if (useTaskStore.getState().editingTaskId) closeRef.current(true); };
    window.addEventListener('spacetime:close-sheets', onCloseSheets);
    return () => window.removeEventListener('spacetime:close-sheets', onCloseSheets);
  }, []);
  useEffect(() => {
    if (!task || isGroup) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // Focus the card without opening the mobile keyboard.
    if (document.activeElement !== titleInputRef.current) dialogRef.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [task?.id, isGroup]);
  useEffect(() => {
    if (!task || isGroup) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || lightboxIndex !== null || showGroupPrompt) return;
      const target = event.target;
      // Radix manages keyboard focus and Escape within its portaled pickers.
      if (target instanceof Element && target.closest('[data-radix-popper-content-wrapper]')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (showReminderModal) setShowReminderModal(false);
        else if (showRecurrence) setShowRecurrence(false);
        else closeRef.current(true);
      } else if (event.key === 'Tab') {
        const scope = showReminderModal ? dialogRef.current?.querySelector('[data-task-setting-overlay]') : dialogRef.current;
        const controls = Array.from(scope?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]') || []).filter(el => el.getClientRects().length > 0);
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (!first) { event.preventDefault(); return; }
        if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
          event.preventDefault(); last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault(); first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [task?.id, isGroup, showReminderModal, showRecurrence, lightboxIndex, showGroupPrompt]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length || isUploading || !task) return;
    setIsUploading(true);
    try {
      await uploadAttachments(files, { id: task.id, kind: 'task' },
        attachment => {
          const store = useTaskStore.getState();
          const current = store.tasks.find(t => t.id === task.id);
          if (!current) return;
          store.updateTask(task.id, { attachments: [...(current.attachments || []), attachment] });
          if (hydratedTaskIdRef.current === task.id && store.editingTaskId === task.id) {
            setAttachments(prev => [...prev, attachment]);
          }
        }, message => toast.error(message));
    } catch {
      toast.error('Could not attach files. Try again.');
    } finally {
      setIsUploading(false);
    }
  };

  // Unlink only: a transferred or recurring task can share the same file.
  const removeAttachment = (index: number) => {
    setAttachments(prev => prev.filter((_, i) => i !== index));
  };

  useEffect(() => {
    return () => { if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current); };
  }, []);

  const dueInfo = dueDate ? getDueDateText(dueDate) : null;
  // The tag itself ("Preproduction"); its full path ("Coast / Preproduction") is the tooltip.
  const tagPath = useLibraryStore.getState().categories.find(c=>c.value===taskCategory)?.label || taskCategory;
  const tagLabel = tagPath ? tagPath.split(' / ').pop()?.trim() || tagPath : tagPath;
  const today = getAppClock(new Date(), useTimezoneStore.getState().timezone).date;
  const dueDays = dueDate ? differenceInCalendarDays(new Date(dueDate+'T12:00:00'),new Date(today+'T12:00:00')) : null;
  const dueLabel = dueDate ? describeDue(dueDate, new Date(today + 'T12:00:00')).text : '';
  const scheduleLabel = (() => {
    if (!task) return '';
    if (task.inWaitingRoom) return 'Limbo';
    const day = task.date ? format(new Date(task.date + 'T12:00:00'), 'EEE d MMM') : '';
    if (!task.time) return day;
    // "9–10:30 am", "11:30 am–1 pm": drop :00 and share the period when both match.
    const [h, m] = task.time.split(':').map(Number);
    const part = (mins: number) => {
      const [clock, period] = formatTime12h(mins).split(' ');
      return { clock: clock.replace(/:00$/, ''), period: period.toLowerCase() };
    };
    const start = part(h * 60 + m);
    if (!task.duration) return [day, `${start.clock} ${start.period}`].filter(Boolean).join(' · ');
    const end = part(h * 60 + m + task.duration);
    const range = start.period === end.period
      ? `${start.clock}–${end.clock} ${end.period}`
      : `${start.clock} ${start.period}–${end.clock} ${end.period}`;
    return [day, range].filter(Boolean).join(' · ');
  })();
  const openSetting = (open:()=>void) => {
    setEditingDetails(true);
    open();
  };
  const renderIconPicker = (close: () => void) => (
    <IconPicker
      value={taskIcon}
      suggestFor={`${title} ${taskCategory}`}
      clearLabel={resolveCategoryIcon(taskCategory, useLibraryStore.getState().categories) ? 'Inherit from tag' : 'No icon'}
      onChange={(name) => setTaskIcon(name)}
      onClose={close}
    />
  );
  const renderPriorityOptions = (close: () => void) =>
    ([0, 1, 2, 3] as Priority[]).map((p) => {
      const mobilityMode = useTimezoneStore.getState().mobilityMode;
      const isElite = mobilityMode === 'elite';
      const isDisabled = isElite && p < priority;
      return (
        <button
          key={p}
          onClick={() => { if (!isDisabled) { setPriority(p); close(); } }}
          disabled={isDisabled}
          className={`w-full text-left px-3 py-2 text-[11px] font-mono rounded-sm transition-colors ${
            isDisabled
              ? 'cursor-not-allowed opacity-30'
              : priority === p
                ? 'bg-muted/50'
                : 'hover:bg-muted/30'
          }`}
        >
          <span aria-hidden="true" className="inline-block w-2 h-2 mr-2 border border-border/50" style={{ backgroundColor: `hsl(${getPriorityColor(p)})` }} />
          {PRIORITY_LABELS[p]}
          {isDisabled && <span className="text-[8px] ml-1 opacity-50">▼</span>}
        </button>
      );
    });
  const attributes = [
    ...(!isMobile || dueDate ? [<button key="due" data-active={panel === 'due'} aria-expanded={panel === 'due'} aria-label="Edit due date" title={dueDate ? describeDue(dueDate, new Date(today + 'T12:00:00')).sentence : 'Due date'} className="paper-meta" data-state-tone={dueDays !== null && dueDays < 0 ? 'warning' : dueDate ? 'set' : 'empty'} onClick={()=>togglePanel('due')}><CalendarCheck strokeWidth={1.5}/>{dueDate ? dueLabel : 'Due'}</button>] : []),
    ...(!dueDate && task?.linkedParentLibraryId && task.parentDueDate ? [<span key="parent-due" className="paper-meta" title={`Parent due date: ${task.parentDueDate}`}><CalendarCheck strokeWidth={1.5}/>Parent due {describeDue(task.parentDueDate, new Date(today + 'T12:00:00')).text}</span>] : []),
    ...(!isMobile || taskCategory ? [<button key="tag" data-active={panel === 'tag'} aria-expanded={panel === 'tag'} aria-label="Edit tag" title={tagPath || undefined} className={`paper-meta ${!taskCategory?'missing-tag':''}`} data-state-tone={taskCategory ? 'set' : 'empty'} onClick={()=>togglePanel('tag')}><Tag strokeWidth={1.5}/>{tagLabel || 'Tag'}</button>] : []),
    ...(study && task ? [
      <study.Controls key={task.id} task={{ ...task, category: taskCategory, reminders, remindersMuted }}
        onChange={(offsets, muted) => setReminderDraft({ offsets, muted })} />
    ] : (reminders.length || remindersMuted) ? [<button key="reminders" className="paper-meta" data-state-tone="set" aria-label="Edit reminders" title="Reminders" onClick={()=>setShowReminderModal(true)}><Bell strokeWidth={1.5}/>{reminders.length > 1 ? reminders.length : ''}</button>] : []),
    ...(taskIcon ? [
      <Popover key="icon" open={showAttrIconPicker} onOpenChange={setShowAttrIconPicker}>
        <PopoverTrigger asChild>
          <button className="paper-meta" data-state-tone="set" aria-label="Edit task icon">{(() => {const Icon=getIconByName(taskIcon)||Sparkles;return <Icon strokeWidth={1.5}/>;})()}</button>
        </PopoverTrigger>
        <PopoverContent className="task-editor-popover p-0 z-[10000]" side="bottom" collisionPadding={16} align="start" onClick={(e) => e.stopPropagation()}>
          {renderIconPicker(() => setShowAttrIconPicker(false))}
        </PopoverContent>
      </Popover>
    ] : []),
    ...(!study && priority ? [
      <Popover key="priority" open={showAttrPriorityPicker} onOpenChange={setShowAttrPriorityPicker}>
        <PopoverTrigger asChild>
          <button className="paper-meta" data-state-tone="set" aria-label="Edit priority"><Flag strokeWidth={1.5}/>{PRIORITY_LABELS[priority]}</button>
        </PopoverTrigger>
        <PopoverContent className="task-editor-popover w-32 p-1 z-[10000]" side="bottom" collisionPadding={16} align="start" onClick={(e) => e.stopPropagation()}>
          {renderPriorityOptions(() => setShowAttrPriorityPicker(false))}
        </PopoverContent>
      </Popover>
    ] : []),
    ...(recurrenceType !== 'none' ? [<button key="repeat" className="paper-meta" data-state-tone="set" aria-label="Edit repeat" onClick={()=>openSetting(()=>setShowRecurrence(true))}><Repeat strokeWidth={1.5}/>{recurrenceLabel(recurrence)}</button>] : []),
    ...(isRoutine && recurrenceType !== 'none' ? [<button key="routine" className="paper-meta" data-state-tone="set" aria-label="Turn off routine" onClick={()=>setIsRoutine(false)}><ListChecks strokeWidth={1.5}/>Routine</button>] : []),
  ];
  const repeatPanel = (
    <AnimatePresence>
      {showRecurrence && (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.15 }}
          data-task-setting-overlay className="task-editor-recurrence overflow-hidden mb-4"
        >
          <div className="space-y-1 pl-3 border-l-2 border-border/30">
            {recurrenceType === 'none' ? RECURRENCE_OPTIONS.map(opt => (
              <button key={opt.value} type="button" onClick={() => chooseFrequency(opt.value)}
                className="block w-full text-left py-1.5 px-2 rounded-sm hover:bg-muted/30">
                {opt.label}
              </button>
            )) : (
              <select aria-label="Repeat frequency" value={recurrenceType}
                className="w-full bg-transparent" onChange={e => chooseFrequency(e.target.value)}>
                {RECURRENCE_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
              </select>
            )}

            {recurrenceType === 'weekly' && (
              <div className="pt-2">
                <div className="flex gap-1">
                  {DAY_LABELS.map((label, i) => (
                    <button
                      key={i}
                      onClick={() => {
                        setWeeklyDays(prev =>
                          prev.includes(i)
                            ? prev.length > 1 ? prev.filter(d => d !== i) : prev
                            : [...prev, i]
                        );
                      }}
                      className={`w-7 h-7 rounded-sm text-[8px] font-mono transition-colors ${
                        weeklyDays.includes(i)
                          ? 'bg-primary/10 text-primary border border-primary/20'
                          : 'text-muted-foreground/40 border border-border hover:border-border'
                      }`}
                    >
                      {label[0]}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {recurrenceType === 'monthlyNth' && (
              <div className="pt-2 space-y-2">
                <div className="text-[8px] font-mono tracking-wider text-muted-foreground/50">
                  PICK ONE OR MORE
                </div>
                {NTH_WEEK_LABELS.map((wk) => (
                  <div key={wk.value} className="flex items-center gap-1.5">
                    <span className="w-7 text-[8px] font-mono tracking-wider text-muted-foreground/60">
                      {wk.label}
                    </span>
                    <div className="flex gap-0.5 flex-1">
                      {DAY_LABELS.map((label, dayIdx) => {
                        const isOn = nthPositions.some(
                          (p) => p.week === wk.value && p.day === dayIdx,
                        );
                        return (
                          <button
                            key={dayIdx}
                            onClick={() => {
                              setNthPositions((prev) => {
                                const exists = prev.some(
                                  (p) => p.week === wk.value && p.day === dayIdx,
                                );
                                if (exists) {
                                  const next = prev.filter(
                                    (p) => !(p.week === wk.value && p.day === dayIdx),
                                  );
                                  return next.length > 0 ? next : prev;
                                }
                                return [...prev, { week: wk.value, day: dayIdx }];
                              });
                            }}
                            className={`flex-1 h-6 rounded-sm text-[8px] font-mono transition-colors ${
                              isOn
                                ? 'bg-primary/10 text-primary border border-primary/20'
                                : 'text-muted-foreground/40 border border-border hover:border-border'
                            }`}
                          >
                            {label[0]}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {recurrenceType === 'custom' && (
              <div className="pt-2 space-y-2.5">
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    value={customInterval}
                    onChange={(e) => setCustomInterval(Math.max(1, Number(e.target.value)))}
                    min={1}
                    className="w-12 bg-muted/50 border border-border rounded-sm px-2 py-1.5 text-[10px] font-mono text-foreground text-center focus:outline-none"
                  />
                  <div className="flex gap-0.5">
                    {UNIT_OPTIONS.map((u) => (
                      <button
                        key={u.value}
                        onClick={() => setCustomUnit(u.value)}
                        className={`px-2 py-1.5 rounded-sm text-[8px] font-mono tracking-wider border transition-colors ${
                          customUnit === u.value
                            ? 'text-foreground bg-muted/60 border-border'
                            : 'text-muted-foreground/40 border-transparent hover:text-foreground'
                        }`}
                      >
                        {u.label}
                      </button>
                    ))}
                  </div>
                </div>

                {customUnit === 'weeks' && (
                  <div className="flex gap-1">
                    {DAY_LABELS.map((label, i) => (
                      <button
                        key={i}
                        onClick={() => {
                          setWeeklyDays(prev =>
                            prev.includes(i)
                              ? prev.length > 1 ? prev.filter(d => d !== i) : prev
                              : [...prev, i]
                          );
                        }}
                        className={`w-7 h-7 rounded-sm text-[8px] font-mono transition-colors ${
                          weeklyDays.includes(i)
                            ? 'bg-primary/10 text-primary border border-primary/20'
                            : 'text-muted-foreground/40 border border-border hover:border-border'
                        }`}
                      >
                        {label[0]}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {pattern && <RepeatEnd value={ending} change={setEnding} min={minEnd}
              end={end} invalid={invalidEnd} />}

            {/* Settings already has dedicated Routine and Unlink rows. */}
            {!showSettings && recurrenceType !== 'none' && (
              <div className="pt-2 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[9px] font-mono tracking-wider text-muted-foreground/50">Routine</span>
                  <button
                    onClick={() => setIsRoutine(!isRoutine)}
                    className={`relative w-7 h-4 rounded-full transition-colors ${isRoutine ? 'bg-primary/30' : 'bg-muted'}`}
                  >
                    <span className={`absolute top-0.5 w-3 h-3 rounded-full transition-all ${isRoutine ? 'left-3.5 bg-primary' : 'left-0.5 bg-muted-foreground/40'}`} />
                  </button>
                </div>
                {isLinked && (
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <Link size={10} className="text-primary/50" />
                      <span className="text-[9px] font-mono tracking-wider text-muted-foreground/50">Linked</span>
                    </div>
                    <button
                      onClick={() => {
                        setIsLinked(false);
                        setRecurrenceType('none');
                        if (task) {
                          updateTask(task.id, {
                            linked: false,
                            linkedGroupId: undefined,
                            recurrence: undefined,
                            type: 'one-time',
                            isRecurrenceInstance: false,
                            recurrenceParentId: undefined,
                            seriesId: undefined,
                            detachedFromSeries: true,
                            isRoutine: false,
                          });
                        }
                        if (navigator.vibrate) navigator.vibrate(15);
                      }}
                      className="text-[8px] font-mono tracking-wider text-destructive/50 hover:text-destructive/80 transition-colors"
                    >
                      UNLINK
                    </button>
                  </div>
                )}
                {!isLinked && task?.recurrenceParentId && (
                  <div className="flex items-center gap-1.5">
                    <Unlink size={10} className="text-muted-foreground/30" />
                    <span className="text-[9px] font-mono tracking-wider text-muted-foreground/35">Unlinked</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  const settingControls = (<div className={`task-editor-controls ${showSettings?'settings-controls':'quick-controls'}`} hidden={!showSettings && !editingDetails && !showDurationPicker && !showDuePicker && !showCatPicker && !showIconPicker && !showPriorityPicker && !showRecurrence}>
              {/* Duration */}
              <Popover open={showDurationPicker} onOpenChange={setShowDurationPicker}>
                <PopoverTrigger asChild>
                  <button data-setting="duration" aria-label="Duration" title="Duration" className="flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[10px] font-mono tracking-wide transition-colors text-foreground/70 bg-muted/40 hover:bg-muted/60">
                    <Clock size={11} strokeWidth={1.5} />
                    <span>{formatMinutes(task?.duration ?? 30)}</span>
                  </button>
                </PopoverTrigger>
                <PopoverContent className="task-editor-popover w-56 p-3 z-[10000]" side="bottom" collisionPadding={16} align="start" onClick={(e) => e.stopPropagation()}>
                  <DurationPicker duration={task?.duration ?? 30} onChange={(m) => { if (!task) return; dismissKind('duration'); setDurationEdited(true); updateTask(task.id, { duration: m }); }} />
                </PopoverContent>
              </Popover>

              {/* Due date */}
              <Popover open={showDuePicker} onOpenChange={setShowDuePicker}>
                <PopoverTrigger asChild>
                  <button data-setting="due" aria-label="Due date" title="Due date" className={`flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[10px] font-mono tracking-wide transition-colors ${
                    dueInfo?.isOverdue
                      ? 'text-destructive/80 bg-destructive/10'
                      : dueDate
                        ? 'text-foreground/70 bg-muted/40'
                        : 'text-muted-foreground/40 bg-muted/30 hover:bg-muted/50'
                  }`}>
                    <CalendarCheck size={11} strokeWidth={1.5} />
                    <span>{dueInfo ? dueInfo.relative : 'Due'}</span>
                  </button>
                </PopoverTrigger>
                <PopoverContent data-date-autocomplete className="task-editor-popover w-auto p-0 z-[10000]" side="bottom" collisionPadding={16} align="start"
                  onClick={(e) => e.stopPropagation()}>
                  <CalendarPicker
                    mode="single"
                    selected={dueDate ? new Date(dueDate + 'T12:00:00') : undefined}
                    onSelect={(d) => {
                      dismissKind('date');
                      if (d) setDueDate(format(d, 'yyyy-MM-dd'));
                      else setDueDate('');
                      setShowDuePicker(false);
                    }}
                    className="p-3 pointer-events-auto"
                  />
                  <div className="flex items-center gap-1.5 px-3 pb-2">
                    {[
                      { label: '1w', days: 7 },
                      { label: '1m', days: 30 },
                      { label: '6m', days: 182 },
                      { label: '1y', days: 365 },
                    ].map((opt) => (
                      <button
                        key={opt.label}
                        onClick={() => {
                          dismissKind('date');
                          const d = new Date(today + 'T12:00:00');
                          d.setDate(d.getDate() + opt.days);
                          setDueDate(format(d, 'yyyy-MM-dd'));
                          setShowDuePicker(false);
                        }}
                        className="px-2.5 py-1 rounded-sm text-[10px] font-mono tracking-wider text-muted-foreground/60 bg-muted/30 hover:bg-muted/60 hover:text-foreground/70 transition-colors"
                      >
                        {opt.label}
                      </button>
                    ))}
                    {dueDate && (
                      <button onClick={() => { dismissKind('date'); setDueDate(''); setShowDuePicker(false); }}
                        className="ml-auto text-[10px] font-mono text-muted-foreground/40 hover:text-destructive/60">
                        Clear
                      </button>
                    )}
                  </div>
                </PopoverContent>
              </Popover>

              {/* Category / Tag */}
              <Popover open={showCatPicker} onOpenChange={setShowCatPicker}>
                <PopoverTrigger asChild>
                  <button data-setting="tag" aria-label="Tag" title="Tag" className={`flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[10px] font-mono tracking-wide transition-colors ${
                    taskCategory
                      ? 'text-foreground/70 bg-muted/40 hover:bg-muted/60'
                      : 'text-muted-foreground/40 bg-muted/30 hover:bg-muted/50'
                  }`}>
                    {(() => {
                      const cats = useLibraryStore.getState().categories;
                      const TagI = getIconByName(cats.find(c => c.value === taskCategory)?.icon);
                      return TagI ? <TagI size={10} strokeWidth={1.5} /> : <Tag size={10} strokeWidth={1.5} />;
                    })()}
                    <span title={tagPath || undefined}>{taskCategory ? tagLabel : 'Tag'}</span>
                  </button>
                </PopoverTrigger>
                <PopoverContent className="task-editor-popover w-44 p-1 z-[10000]" side="bottom" collisionPadding={16} align="start"
                  onClick={(e) => e.stopPropagation()}>
                  <TagPickerMenu
                    value={taskCategory}
                    onChange={(v) => { dismissKind('tag'); setTaskCategory(v); }}
                    onClose={() => setShowCatPicker(false)}
                  />
                </PopoverContent>
              </Popover>

              {/* Repeat */}
              <button data-setting="repeat" aria-expanded={showRecurrence} aria-label="Repeat" title="Repeat"
                onClick={() => setShowRecurrence(!showRecurrence)}
                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[10px] font-mono tracking-wide transition-colors ${
                  recurrenceType !== 'none'
                    ? 'text-foreground/70 bg-muted/40'
                    : 'text-muted-foreground/35 bg-muted/25 hover:bg-muted/40'
                }`}
              >
                <Repeat size={10} strokeWidth={1.5} />
                <span>{recurrenceType !== 'none' ? recurrenceLabel(recurrence) : 'No repeat'}</span>
              </button>

              {showSettings && repeatPanel}

              {/* Routine chip — visible when task is recurring */}
              {recurrenceType !== 'none' && (
                <button data-setting="routine" aria-label="Routine" title="Routine" aria-pressed={isRoutine}
                  onClick={() => setIsRoutine(!isRoutine)}
                  className={`flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[10px] font-mono tracking-wide transition-colors ${
                    isRoutine
                      ? 'text-foreground/70 bg-muted/40'
                      : 'text-muted-foreground/35 bg-muted/25 hover:bg-muted/40'
                  }`}
                >
                  <ListChecks size={15}/><span>{isRoutine ? 'Routine' : 'Not routine'}</span>
                </button>
              )}

              {/* Unlink chip — only shown for linked recurring tasks, fully detaches */}
              {isRecurring && isLinked && (
                <button data-setting="unlink" aria-label="Unlink repeating task" title="Unlink repeating task"
                  onClick={() => {
                    setIsLinked(false);
                    setRecurrenceType('none');
                    // Mark task as fully detached from its series
                    if (task) {
                      updateTask(task.id, {
                        linked: false,
                        linkedGroupId: undefined,
                        recurrence: undefined,
                        type: 'one-time',
                        isRecurrenceInstance: false,
                        recurrenceParentId: undefined,
                        seriesId: undefined,
                        detachedFromSeries: true,
                        isRoutine: false,
                      });
                    }
                    if (navigator.vibrate) navigator.vibrate(15);
                  }}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[10px] font-mono tracking-wide transition-colors text-destructive/60 bg-destructive/10 hover:bg-destructive/15"
                >
                  <Unlink size={10} strokeWidth={1.5} />
                  <span>Unlink</span>
                </button>
              )}

              {/* On phones, keep everyday scheduling fields up front. The
                  original quick controls and desktop settings remain available. */}
              {showSettings && isMobile && (
                <button type="button" className="task-editor-more-settings" aria-expanded={showAdvancedSettings}
                  aria-controls="task-editor-extra-settings" onClick={() => {
                    if (showAdvancedSettings) {
                      setShowIconPicker(false); setShowPriorityPicker(false);
                    }
                    setShowAdvancedSettings(v => !v);
                  }}>
                  <span>More options</span><ChevronDown size={15} strokeWidth={1.5} />
                </button>
              )}
              <div id="task-editor-extra-settings" className="task-editor-extra-settings" hidden={showSettings && isMobile && !showAdvancedSettings}>
              {/* Icon */}
              <Popover open={showIconPicker} onOpenChange={setShowIconPicker}>
                <PopoverTrigger asChild>
                  <button data-setting="icon" aria-label="Task icon" title="Task icon" className={`flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[10px] font-mono tracking-wide transition-colors ${
                    taskIcon
                      ? 'text-foreground/80 bg-muted/40 hover:bg-muted/60'
                      : 'text-muted-foreground/40 bg-muted/30 hover:bg-muted/50'
                  }`}>
                    {(() => {
                      const cats = useLibraryStore.getState().categories;
                      const inherited = resolveCategoryIcon(taskCategory, cats);
                      const Resolved = getIconByName(taskIcon) ?? inherited;
                      return Resolved
                        ? <Resolved size={11} strokeWidth={1.5} />
                        : <Sparkles size={10} strokeWidth={1.5} />;
                    })()}
                    <span>{taskIcon ? 'Icon' : (resolveCategoryIcon(taskCategory, useLibraryStore.getState().categories) ? 'Inherit' : 'Icon')}</span>
                  </button>
                </PopoverTrigger>
                <PopoverContent className="task-editor-popover p-0 z-[10000]" side="bottom" collisionPadding={16} align="start"
                  onClick={(e) => e.stopPropagation()}>
                  {renderIconPicker(() => setShowIconPicker(false))}
                </PopoverContent>
              </Popover>

              {/* Priority dropdown chip (legacy mobility mode only) */}
              {!checkInsRollout && (
              <Popover open={showPriorityPicker} onOpenChange={setShowPriorityPicker}>
                <PopoverTrigger asChild>
                  <button data-setting="priority" aria-label="Priority" title="Priority"
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[10px] font-mono tracking-wide transition-colors border bg-muted/40 hover:bg-muted/60"
                  >
                    <Flag size={15}/><span>{PRIORITY_LABELS[priority]}</span>
                    <ChevronDown size={10} strokeWidth={1.5} />
                  </button>
                </PopoverTrigger>
                <PopoverContent className="task-editor-popover w-32 p-1 z-[10000]" side="bottom" collisionPadding={16} align="start"
                  onClick={(e) => e.stopPropagation()}>
                  {renderPriorityOptions(() => setShowPriorityPicker(false))}
                </PopoverContent>
              </Popover>
              )}

              {/* Per-task check-in mute (Check-ins rollout only) */}
              {checkInsRollout && task && task.type === 'one-time' && !task.groupId && !task.isRoutine && (
                <button
                  type="button"
                  data-setting="skip-check-ins"
                  aria-pressed={checkInsMuted}
                  onClick={() => useCheckInsStore.getState().setMuted(logicalTaskId, !checkInsMuted)}
                  className={`flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[10px] font-mono tracking-wide transition-colors ${
                    checkInsMuted
                      ? 'text-foreground/80 bg-muted/50 hover:bg-muted/70'
                      : 'text-muted-foreground/45 bg-muted/30 hover:bg-muted/50'
                  }`}
                >
                  <span>{checkInsMuted ? 'Check-ins skipped' : 'Skip check-ins for this task'}</span>
                </button>
              )}

              {/* Reminder chip */}
              {!study && <button data-setting="reminder" aria-label="Reminders" title="Reminders"
                onClick={() => setShowReminderModal(true)}
                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[10px] font-mono tracking-wide transition-colors ${
                  reminders.length > 0
                    ? 'text-foreground/70 bg-muted/40 hover:bg-muted/60'
                    : 'text-muted-foreground/40 bg-muted/30 hover:bg-muted/50'
                }`}
              >
                <Bell size={10} strokeWidth={1.5} />
                <span>{remindersMuted ? 'Muted' : reminders.length > 0 ? `${reminders.length} reminder${reminders.length === 1 ? '' : 's'}` : 'None'}</span>
              </button>}

              {/* Attachment chip — paperclip only */}
              <button data-setting="attachment" aria-label="Add attachment"
                onClick={() => fileInputRef.current?.click()}
                disabled={isUploading}
                title="Add attachment"
                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[10px] font-mono tracking-wide transition-colors disabled:opacity-50 ${
                  attachments.length > 0
                    ? 'text-foreground/70 bg-muted/40 hover:bg-muted/60'
                    : 'text-muted-foreground/40 bg-muted/30 hover:bg-muted/50'
                }`}
              >
                {isUploading ? (
                  <Upload size={10} strokeWidth={1.5} className="animate-pulse" />
                ) : (
                  <Paperclip size={10} strokeWidth={1.5} />
                )}
                <span>{attachments.length > 0 ? `${attachments.length} attachments` : 'Attachments'}</span>
              </button>
              </div>
            </div>);

  return (
    <AnimatePresence>
      {task && !isGroup && (
        <motion.div
          key="task-editor"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="task-editor-overlay paper-sheet-overlay fixed inset-0 z-[9999] flex items-center justify-center"
          style={isMobile && viewport ? {height:viewport.height,top:viewport.top,bottom:'auto'} : undefined}
          onClick={(e) => {
            if (e.target === e.currentTarget) handleClose();
          }}
        >
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="task-editor-card paper-sheet"
            ref={dialogRef} tabIndex={-1}
            role="dialog" aria-modal="true" aria-label={showSettings?'Task settings':'Edit task'} data-settings={showSettings}
            style={{maxHeight:isMobile && viewport ? Math.max(0,Math.min(viewport.height-24,window.innerHeight>600?window.innerHeight*.68:viewport.height-24)) : undefined}}
            onClick={(e) => e.stopPropagation()}
          >
            <input ref={fileInputRef} type="file" multiple className="hidden" aria-label="Choose attachment files" onChange={handleFileUpload} />
            <div className="task-editor-header">
              <div className="task-editor-header-left">
                {showSettings
                  ? <><button aria-label="Back to task" className="task-editor-menu" onClick={()=>{setShowSettings(false);setEditingDetails(false);setShowRecurrence(false);}}><ArrowLeft/></button><span>Back to task</span></>
                  : <span className="paper-sheet-destination">{scheduleLabel}</span>}
              </div>
              <div className="flex items-center gap-2">
                <AnimatePresence mode="wait">
                  {saveStatus === 'saving' && (
                    <motion.span key="saving" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                      className="text-[9px] font-mono text-muted-foreground/35 tracking-wider">Saving…</motion.span>
                  )}
                  {saveStatus === 'saved' && (
                    <motion.span key="saved" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                      className="flex items-center gap-1 text-[9px] font-mono text-primary/60 tracking-wider">
                      <Check size={10} /> Saved
                    </motion.span>
                  )}
                </AnimatePresence>
                {!showSettings && (
                  <button
                    type="button"
                    aria-label="Open task settings"
                    title="Task settings"
                    className="task-editor-menu task-editor-menu-right"
                    onClick={()=>{closePanel();setShowSettings(true);setShowAdvancedSettings(false);setEditingDetails(false);setShowRecurrence(false);}}
                  >
                    <Menu strokeWidth={1.5}/>
                  </button>
                )}
                <button aria-label="Done editing task" disabled={isUploading} onClick={() => handleClose(true)}
                  className="text-[11px] font-mono tracking-wider text-foreground/60 hover:text-foreground transition-colors">
                  Done
                </button>
              </div>
            </div>

            {/* Reminder modal */}
            <AnimatePresence>
              {showReminderModal && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  data-task-setting-overlay className="fixed inset-0 z-[10001] flex items-center justify-center"
                >
                  <div className="absolute inset-0 bg-black/30" onClick={() => setShowReminderModal(false)} />
                  <motion.div
                    initial={{ scale: 0.95, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ scale: 0.95, opacity: 0 }}
                    role="dialog" aria-modal="true" aria-label="Task reminders"
                    className="task-editor-reminders relative bg-card border border-border rounded-lg shadow-lg w-[300px]"
                  >
                    <div className="flex items-center justify-between px-4 py-3 border-b border-border/50">
                      <h3 className="text-[12px] font-display font-bold text-foreground tracking-tight">Reminders</h3>
                      <button aria-label="Close reminders" onClick={() => setShowReminderModal(false)} className="text-muted-foreground hover:text-foreground transition-colors">
                        <X size={14} strokeWidth={1.5} />
                      </button>
                    </div>
                    {import.meta.env.VITE_TASK_REMINDER_SCHEMA === '1' && <div className="px-4 pt-3">
                      <button type="button" aria-pressed={remindersMuted}
                        className="text-[11px] font-mono text-muted-foreground"
                        onClick={() => setReminderDraft({ muted: !remindersMuted, offsets: [] })}>
                        {remindersMuted ? 'Unmute this task' : 'Mute this task'}
                      </button>
                    </div>}
                    <div className="px-4 pt-2 text-[10px] text-muted-foreground">Reminders are relative to the scheduled start.</div>
                    <div className="p-4 flex flex-wrap gap-2">
                      {REMINDER_OPTIONS.map((opt) => {
                        const isSelected = reminders.includes(opt.value);
                        return (
                          <button
                            key={opt.value}
                            onClick={() => {
                              setReminderDraft({
                                muted: false,
                                offsets: isSelected
                                  ? reminders.filter(v => v !== opt.value)
                                  : [...reminders, opt.value].sort((a, b) => a - b),
                              });
                            }}
                            className={`px-3 py-2 rounded-full text-[11px] font-mono tracking-wide transition-colors border ${
                              isSelected
                                ? 'border-primary/40 bg-primary/10 text-primary'
                                : 'border-border/50 bg-muted/30 text-muted-foreground/60 hover:bg-muted/50 hover:text-foreground/70'
                            }`}
                          >
                            {opt.value === 0 ? opt.label : opt.label + ' before'}
                          </button>
                        );
                      })}
                    </div>
                    {reminders.length > 0 && (
                      <div className="px-4 pb-3">
                        <button
                          onClick={() => setReminderDraft({ muted: false, offsets: [] })}
                          className="text-[10px] font-mono text-muted-foreground/40 hover:text-destructive/60 transition-colors"
                        >
                          Clear all
                        </button>
                      </div>
                    )}
                  </motion.div>
                </motion.div>
              )}
            </AnimatePresence>

            <div className="task-editor-scroll">
              {showSettings&&<><h2 className="task-editor-settings-title">Task settings</h2><p className="task-editor-settings-name">{title}</p></>}
              {/* ─── Title ─── */}
              <div className="relative task-editor-title-wrap" hidden={showSettings}>
                <input
                  ref={titleInputRef}
                  aria-label="Task name"
                  value={title}
                  onChange={(e) => {
                    const val = e.target.value;
                    setTitle(val);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && parsed.spans.length > 0) {
                      e.preventDefault();
                      const live = reparse(title);
                      if (live.title.trim()) setTitle(live.title);
                      if (live.dueDate) setDueDate(live.dueDate);
                      if (live.category) setTaskCategory(live.category);
                      if (task && live.duration !== undefined) updateTask(task.id, { duration: live.duration });
                      if (task && live.time && !task.inWaitingRoom) updateTask(task.id, { time: live.time });
                      dismissKind('duration');
                      dismissKind('time');
                    }
                  }}
                  placeholder="Task name"
                  className="w-full bg-transparent text-foreground leading-tight focus:outline-none placeholder:text-muted-foreground/40 mb-1"
                />
                {parsed.spans.length > 0 && (
                  <div className="paper-meta-row !mb-2 items-center">
                    <NaturalMetaChips spans={parsed.spans} onDismiss={dismissSpan} />
                  </div>
                )}
                <TagAutocomplete
                  placement="inline"
                  inputValue={title}
                  inputRef={titleInputRef as React.RefObject<HTMLInputElement>}
                  onSelectTag={(cat, cleaned) => {
                    dismissKind('tag');
                    setTitle(cleaned);
                    setTaskCategory(cat.value);
                  }}
                />
              </div>

              {/* ─── Metadata: entered/applied attributes only on mobile; full bar on desktop; everything else behind burger menu ─── */}
              {(() => {
                const showDurationChip = Boolean(task.duration && (!isMobile || !task.time || task.inWaitingRoom || durationEdited));
                const showAttachmentChip = !isMobile || attachments.length > 0;
                if (!showDurationChip && attributes.length === 0 && !showAttachmentChip) return null;
                return (
                  <div className="paper-meta-row task-editor-attributes" aria-label="Applied task attributes" hidden={showSettings}>
                    {showDurationChip ? <button type="button" className="paper-meta" data-state-tone="set" data-active={panel === 'duration'} aria-expanded={panel === 'duration'} aria-label="Duration" onClick={() => togglePanel('duration')}><Clock strokeWidth={1.5}/>{formatMinutes(task.duration)}</button> : null}
                    {attributes}
                    {showAttachmentChip && (
                      <button className="paper-meta paper-meta-icon" data-active={panel === 'attachment'} aria-expanded={panel === 'attachment'}
                        aria-label={attachments.length ? `Attachments (${attachments.length})` : 'Attachments'} title="Attachments"
                        onClick={() => togglePanel('attachment')}>
                        {isUploading ? <Upload strokeWidth={1.5} className="animate-pulse"/> : <Paperclip strokeWidth={1.5}/>}
                        {attachments.length > 0 && attachments.length}
                      </button>
                    )}
                  </div>
                );
              })()}

              <AnimatePresence mode="wait" initial={false}>
                {panel && !showSettings && (
                  panel === 'tag' ? <SheetSwap id="tag"><TagPanel value={taskCategory} onChange={(v) => { dismissKind('tag'); setTaskCategory(v); }} onDone={closePanel} /></SheetSwap>
                  : panel === 'due' ? <SheetSwap id="due"><DuePanel value={dueDate} onChange={(d) => { dismissKind('date'); setDueDate(d); }} onDone={closePanel} /></SheetSwap>
                  : panel === 'duration' ? <SheetSwap id="duration"><DurationPanel value={task.duration ?? 30} onChange={(minutes) => { dismissKind('duration'); setDurationEdited(true); updateTask(task.id, { duration: minutes }); }} onDone={closePanel} /></SheetSwap>
                  : <SheetSwap id="attachment">
                      <PanelList onDone={closePanel}>
                        {attachments.map((att, i) => (
                          <div key={i} className="paper-panel-cell">
                            <button type="button" className="paper-panel-option" onClick={() => setLightboxIndex(i)}>
                              <FileText strokeWidth={1.5}/>{att.name}
                            </button>
                            <button type="button" className="paper-panel-drill" aria-label={`Remove ${att.name}`} onClick={() => removeAttachment(i)}><X strokeWidth={1.5}/></button>
                          </div>
                        ))}
                        <button type="button" className="paper-panel-option" disabled={isUploading} onClick={() => fileInputRef.current?.click()}>
                          <Paperclip strokeWidth={1.5}/>{isUploading ? 'Uploading…' : attachments.length ? 'Add another file' : 'Choose a file'}
                        </button>
                      </PanelList>
                    </SheetSwap>
                )}
              </AnimatePresence>

              <div className="task-editor-body" hidden={!!panel && !showSettings}>

              {/* ─── Subtitle / Description (always fully visible) ─── */}
              <div ref={detailsRef} className="task-editor-details-group" onFocusCapture={()=>setEditingDetails(true)}>
                <div className="task-editor-description" hidden={showSettings}>
              <DescriptionWithLinks
                value={description}
                onChange={(val) => {
                  setDescription(val);
                }}
                placeholder="Add details"
              />
                </div>
                {settingControls}
              </div>

              {!showSettings && repeatPanel}

              {/* ─── Subtasks ─── */}
              <div className="task-editor-subtasks mb-4" hidden={showSettings}>
                <SubtaskList ref={subtaskListRef} subtasks={subtasks} onChange={setSubtasks} inputPlaceholder="Add subtask" />
              </div>

              {/* ─── Attachments ─── */}
              {attachments.length > 0 && (
                <div className="mb-3">
                  {/* Image thumbnails */}
                  {attachments.some(a => attachmentMimeType(a).startsWith('image/')) && (
                    <div className="flex flex-wrap gap-2 mb-2">
                      {attachments.map((att, i) => {
                        if (!attachmentMimeType(att).startsWith('image/')) return null;
                        return (
                          <div key={i} className="relative group">
                            <AttachmentThumb att={att as any} onClick={() => setLightboxIndex(i)} />
                            <button
                              onClick={() => removeAttachment(i)}
                              className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-card border border-border/50 flex items-center justify-center text-muted-foreground/40 hover:text-destructive opacity-0 group-hover:opacity-100 transition-opacity"
                            >
                              <X size={8} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {/* Non-image files */}
                  {attachments.filter(a => !attachmentMimeType(a).startsWith('image/')).map((att, i) => {
                    const realIndex = attachments.indexOf(att);
                    return (
                      <div key={i} className="flex items-center gap-2 py-1.5 group">
                        <FileText size={11} className="text-muted-foreground/40 shrink-0" />
                        <button
                          onClick={(e) => { e.stopPropagation(); setLightboxIndex(realIndex); }}
                          className="flex-1 text-left text-[10px] font-mono text-foreground/60 hover:text-foreground truncate"
                        >
                          {att.name}
                        </button>
                        <button onClick={() => removeAttachment(realIndex)}
                          className="p-0.5 text-muted-foreground/20 hover:text-destructive opacity-0 group-hover:opacity-100 transition-opacity">
                          <X size={10} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              </div>

              {task.inWaitingRoom && (task.waitingRoomCount ?? 0) > 1 && (
                <p className="paper-limbo-date mb-3">Returned to Limbo {task.waitingRoomCount} times</p>
              )}

              {/* Move info (legacy mobility flow only) */}
              {!checkInsRollout && task.moveCount > 0 && (
                <div className="text-[8px] font-mono text-muted-foreground/35 tracking-widest mb-3">
                  Moved {task.moveCount}× · originally {PRIORITY_LABELS[task.originalPriority].toLowerCase()}
                </div>
              )}

            </div>
              {/* ─── Actions ─── */}
              {(

                <div className="task-editor-actions flex items-center gap-2"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}>
                  {task.time && !task.inWaitingRoom && !task.completed && !isGroup && <>
                    <button type="button" data-action="place" disabled={isUploading} onClick={() => placeTask(false)}
                      className="flex items-center gap-1.5">
                      <Hand size={16} strokeWidth={1.5} />
                      <span>Pick up</span>
                    </button>
                    <button type="button" data-action="duplicate" disabled={isUploading} onClick={() => placeTask(true)}
                      className="flex items-center gap-1.5">
                      <Copy size={16} strokeWidth={1.5} />
                      <span>Duplicate</span>
                    </button>
                  </>}
                  <button type="button" data-action="limbo"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!task) return;
                      if (handleSave() === false) return;
                      updateTask(task.id, { inWaitingRoom: true, time: undefined });
                      setEditingTask(null);
                      if (!task.title.trim()) void finishTaskCapture(task.id);
                    }}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-sm text-[9px] font-mono tracking-wider text-muted-foreground/50 hover:text-foreground hover:bg-muted/30 transition-colors"
                    title="Move to Limbo">
                    <PauseCircle size={12} strokeWidth={1.5} />
                    <span>Limbo</span>
                  </button>
                  <button type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                      if (!task) return;
                      // Save the draft (including pending checklist text) even if
                      // the user dismisses the subsequent date picker.
                      if (handleSave() === false) return;
                      const saved = useTaskStore.getState().tasks.find(t => t.id === task.id);
                      if (!saved) return;
                      setEditingTask(null);
                      useLibraryDuePrompt.getState().request({
                        ...libraryFieldsFromTask(saved),
                        sourceTaskId: saved.id,
                        anchor: document.querySelector<HTMLElement>('[data-library-nav-btn]'),
                        side: 'bottom',
                        align: 'end',
                        onCommit: (id) => {
                          if (!task.title.trim()) {
                            const item = useLibraryStore.getState().items.find(i => i.id === id);
                            if (item?.title === saved.title && item.note === (saved.description ?? '')) {
                              void finishLibraryCapture(id);
                            }
                          }
                          toast.success(`"${saved.title}" sent to Space`);
                        },
                      });
                    }}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-sm text-[9px] font-mono tracking-wider text-muted-foreground/50 hover:text-foreground hover:bg-muted/30 transition-colors"
                    aria-label="Send to Space" title="Send to Space">
                    <CircleDashed size={12} strokeWidth={1.5} />
                    <span>Space</span>
                  </button>
                  {/* Convert to Group — allowed for normal scheduled tasks not already in a Group.
                      Recurring tasks are disallowed unless explicitly unlinked from their series. */}
                  {task && !task.groupId && task.time && task.duration && recurrenceType === 'none' && (
                    task.linked === false ||
                    (!task.recurrence && !task.isRecurrenceInstance && !task.recurrenceParentId)
                  ) && (
                    <button type="button" data-action="group"
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowGroupPrompt(true);
                      }}
                      className="flex items-center gap-1.5 px-3 py-2 rounded-sm text-[9px] font-mono tracking-wider text-muted-foreground/50 hover:text-foreground hover:bg-muted/30 transition-colors"
                      title="Convert this task into a Group container">
                      <Layers size={12} strokeWidth={1.5} />
                      <span>Group</span>
                    </button>
                  )}
                  <div className="flex-1" />
                  <button type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!task) return;
                      if (isRecurring) {
                        setShowDeleteConfirm(true);
                      } else {
                        deleteTask(task.id);
                        setEditingTask(null);
                      }
                    }}
                    className="p-2.5 rounded-sm text-muted-foreground/35 hover:text-destructive transition-colors"
                    aria-label="Delete task" title="Delete task">
                    <Trash2 size={14} strokeWidth={1.5} />
                    <span className="hidden task-delete-label">Delete</span>
                  </button>
                </div>
              )}

              {/* Delete confirmation for recurring */}
              {showDeleteConfirm && (
                <div className="task-editor-delete-confirm p-3 border border-border/40 rounded-sm bg-muted/20 mt-2">
                  <p className="text-[9px] font-mono text-foreground/60 mb-2.5">Delete routine task?</p>
                  <div className="flex gap-2">
                    <button
                      onClick={(e) => { e.stopPropagation(); deleteTask(task.id); setEditingTask(null); }}
                      className="flex-1 py-2 rounded-sm border border-border text-[9px] font-mono tracking-wider text-muted-foreground hover:text-foreground transition-colors">
                      This only
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        const parentId = task.recurrenceParentId || task.id;
                        if (task.isRecurrenceInstance) {
                          deleteFutureInstances(parentId, task.date);
                        } else {
                          deleteRecurrenceSeries(parentId);
                        }
                        setEditingTask(null);
                      }}
                      className="flex-1 py-2 rounded-sm border border-destructive/20 text-[9px] font-mono tracking-wider text-destructive hover:bg-destructive/5 transition-colors">
                      All future
                    </button>
                  </div>
                </div>
              )}
          </motion.div>
        </motion.div>
      )}
      {task && !isGroup && lightboxIndex !== null && (
        <AttachmentLightbox
          key="task-attachment-lightbox"
          attachments={attachments}
          currentIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onNavigate={setLightboxIndex}
        />
      )}
      <GroupNamePrompt
        key="task-group-prompt"
        open={showGroupPrompt}
        contextLabel="CONVERT TO GROUP"
        defaultName={title ? `${title} block` : ''}
        confirmLabel="CREATE GROUP"
        onCancel={() => setShowGroupPrompt(false)}
        onConfirm={(name) => {
          if (!task) return;
          if (handleSave() === false) return;
          const groupId = convertTaskToGroup(task.id, name);
          setShowGroupPrompt(false);
          if (groupId) {
            toast.success(`Group "${name}" created`);
            // Open the new Group for editing — GroupEditPanel will replace this view in a follow-up step.
            setEditingTask(groupId);
          }
        }}
      />
    </AnimatePresence>
  );
}
