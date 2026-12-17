import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useCalendarStore } from '@/store/calendarStore';
import { useTaskStore } from '@/store/taskStore';
import { X, Calendar as CalIcon, MapPin, Clock, Tag, Check, RotateCcw, EyeOff, ArrowRightLeft } from 'lucide-react';
import { formatTime12h } from '@/hooks/useCurrentTime';
import { useIsMobile } from '@/hooks/use-mobile';
import { useLibraryStore } from '@/store/libraryStore';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { TagPickerMenu } from '@/components/TagPickerMenu';
import { toast } from 'sonner';
import { calendarEventCategory, recurringSeriesKey } from '@/lib/calendarEventTags';
import { currentAccountEpoch } from '@/lib/accountEpoch';
import { calendarEventKey, convertedCalendarEventKeys, convertCalendarEventToTask } from '@/lib/calendarConversion';

function formatDuration(mins: number): string {
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function CalendarEventEditPanel() {
  const editingEventId = useCalendarStore((s) => s.editingEventId);
  const events = useCalendarStore((s) => s.events);
  const calendars = useCalendarStore((s) => s.calendars);
  const deletedEventIds = useCalendarStore((s) => s.deletedEventIds);
  const completedEventIds = useCalendarStore((s) => s.completedEventIds);
  const completeEvent = useCalendarStore((s) => s.completeEvent);
  const uncompleteEvent = useCalendarStore((s) => s.uncompleteEvent);
  const eventCategories = useCalendarStore((s) => s.eventCategories);
  const deleteEvent = useCalendarStore((s) => s.deleteEvent);
  const reviveEvent = useCalendarStore((s) => s.reviveEvent);
  const setEventCategory = useCalendarStore((s) => s.setEventCategory);
  const setEditingEvent = useCalendarStore((s) => s.setEditingEvent);
  const toggleCalendar = useCalendarStore((s) => s.toggleCalendar);
  const isMobile = useIsMobile();
  const tasks = useTaskStore((s) => s.tasks);

  const event = events.find((e) => e.id === editingEventId);
  const isDeleted = editingEventId ? deletedEventIds.includes(editingEventId) : false;
  const category = event ? calendarEventCategory(event, eventCategories) : '';
  const isCompleted = !!editingEventId && completedEventIds.includes(editingEventId);
  const recurring = event ? !!recurringSeriesKey(event) : false;
  const cal = event ? calendars.find((c) => c.google_calendar_id === event.calendarId) : null;
  const color = cal?.color || '#4285f4';

  const [showCatPicker, setShowCatPicker] = useState(false);
  const [converting, setConverting] = useState(false);
  const [pendingTag, setPendingTag] = useState<{ eventId: string; category: string } | null>(null);
  const pending = pendingTag?.eventId === editingEventId ? pendingTag : null;

  useEffect(() => {
    setPendingTag(null);
    setShowCatPicker(false);
  }, [editingEventId]);

  if (!event) return null;

  const handleClose = () => {
    setPendingTag(null);
    setEditingEvent(null);
  };

  const chooseCategory = (next: string) => {
    if (!editingEventId) return;
    setShowCatPicker(false);
    if (next === category && !recurring) return;
    if (recurring) setPendingTag({ eventId: editingEventId, category: next });
    else setEventCategory(editingEventId, next);
  };

  const applyTag = (scope: 'instance' | 'series') => {
    if (!pending) return;
    setEventCategory(pending.eventId, pending.category, scope);
    setPendingTag(null);
  };

  const handleDelete = () => {
    if (!editingEventId) return;
    const hiddenId = editingEventId;
    const epoch = currentAccountEpoch();
    deleteEvent(hiddenId);
    setEditingEvent(null);
    toast.success('Hidden in Spacetime', {
      action: { label: 'Undo', onClick: () => {
        if (currentAccountEpoch() === epoch) reviveEvent(hiddenId);
      } },
    });
  };

  const handleRevive = () => {
    if (!editingEventId) return;
    reviveEvent(editingEventId);
  };

  const handleHideCalendar = () => {
    if (!cal) return;
    toggleCalendar(cal.id, false);
    setEditingEvent(null);
  };

  const canConvertToTask = !!event.time && !event.isAllDay && !convertedCalendarEventKeys(tasks).has(calendarEventKey(event));

  const handleConvertToTask = async () => {
    if (!event || !canConvertToTask) return;
    if (converting) return;
    setConverting(true);
    try {
      await convertCalendarEventToTask(event, category);
      if (useCalendarStore.getState().editingEventId === event.id) setEditingEvent(null);
      toast.success('Converted to task');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not convert this event.');
    } finally { setConverting(false); }
  };

  const categoryLabel = category
    ? (useLibraryStore.getState().categories.find(c => c.value === category)?.label || category)
    : '';

  return (
    <AnimatePresence>
      {editingEventId && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="paper-sheet-overlay fixed inset-0 z-40"
            onClick={handleClose}
          />
          <motion.div
            initial={{ opacity: 0, x: isMobile ? 0 : 20, y: isMobile ? 20 : 0 }}
            animate={{ opacity: 1, x: 0, y: 0 }}
            exit={{ opacity: 0, x: isMobile ? 0 : 20, y: isMobile ? 20 : 0 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className={`paper-sheet fixed z-50 flex flex-col overflow-hidden ${
              isMobile
                ? 'left-3 right-3 bottom-3 max-h-[70vh]'
                : 'right-3 top-14 w-80 max-h-[calc(100vh-4rem)]'
            }`}
          >
            {/* Header */}
            <div className="flex shrink-0 items-center justify-between px-4 py-3 border-b border-border/50">
              <div className="flex items-center gap-2">
                <CalIcon size={13} strokeWidth={1.5} className="text-muted-foreground/60" />
                <span className="text-[11px] font-mono tracking-widest text-foreground/50">Calendar event</span>
              </div>
              <button
                onClick={handleClose}
                className="p-1 text-muted-foreground/40 hover:text-foreground transition-colors"
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            </div>

            <div className="min-h-0 p-4 space-y-4 overflow-y-auto">
              {/* Title */}
              <div>
                <h3 className={`text-[14px] font-mono font-medium leading-snug ${
                  isDeleted ? 'text-muted-foreground/30' : 'text-foreground'
                }`}>
                  {event.title}
                </h3>
                <div className="flex items-center gap-1.5 mt-1">
                  <div
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: color }}
                  />
                  <span className="text-[10px] font-mono text-muted-foreground/40 truncate">
                    {cal?.name || 'Calendar'}
                  </span>
                </div>
                {isDeleted && (
                  <span className="text-[9px] font-mono text-muted-foreground/60 tracking-wider mt-1 block">Hidden</span>
                )}
              </div>

              {/* Time info */}
              <div className="space-y-2">
                {event.time && (
                  <div className="flex items-center gap-2 text-[11px] font-mono text-muted-foreground/60">
                    <Clock size={12} strokeWidth={1.5} className="shrink-0" />
                    <span>
                      {formatTime12h(event.time)}
                      {event.duration && ` · ${formatDuration(event.duration)}`}
                    </span>
                  </div>
                )}
                {event.endDate && (
                  <div className="flex items-center gap-2 text-[11px] font-mono text-muted-foreground/60">
                    <CalIcon size={12} strokeWidth={1.5} className="shrink-0" />
                    <span>
                      {new Date(`${event.date}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                      {' → '}
                      {new Date(`${event.endDate}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                    </span>
                  </div>
                )}
                {event.location && (
                  <div className="flex items-center gap-2 text-[11px] font-mono text-muted-foreground/60">
                    <MapPin size={12} strokeWidth={1.5} className="shrink-0" />
                    <span className="truncate">{event.location}</span>
                  </div>
                )}
              </div>

              {/* Description */}
              {event.description && (
                <div className="border-t border-border/30 pt-3">
                  <p className="text-[11px] font-mono text-muted-foreground/50 leading-relaxed whitespace-pre-wrap line-clamp-6">
                    {event.description}
                  </p>
                </div>
              )}

              {/* Tag - dropdown style matching TaskEditPanel */}
              <div className="border-t border-border/30 pt-3">
                <Popover open={showCatPicker} onOpenChange={setShowCatPicker}>
                  <PopoverTrigger asChild>
                    <button className={`flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[10px] font-mono tracking-wide transition-colors ${
                      category
                        ? 'text-foreground/70 bg-muted/40 hover:bg-muted/60'
                        : 'text-muted-foreground/40 bg-muted/30 hover:bg-muted/50'
                    }`}>
                      <Tag size={10} strokeWidth={1.5} />
                      {categoryLabel || 'Tag'}
                    </button>
                  </PopoverTrigger>
                  <PopoverContent className="w-44 p-1 z-[70]" align="start" onClick={(e) => e.stopPropagation()}>
                    <TagPickerMenu
                      value={category}
                      onChange={chooseCategory}
                      onClose={() => setShowCatPicker(false)}
                    />
                  </PopoverContent>
                </Popover>
                {pending && (
                  <div role="group" aria-label="Recurring event tag" className="mt-3 space-y-2">
                    <p className="text-sm text-foreground">{pending.category ? 'Tag all recurring events?' : 'Remove the tag from all recurring events?'}</p>
                    <div className="flex flex-wrap items-center gap-3">
                      <button type="button" className="paper-quiet-button" onClick={() => applyTag('instance')}>This event</button>
                      <button type="button" className="paper-quiet-button" onClick={() => applyTag('series')}>All instances</button>
                      <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => setPendingTag(null)}>Cancel</button>
                    </div>
                  </div>
                )}
              </div>

              {/* Actions */}
              <div className="border-t border-border/30 pt-3 space-y-2">
                {!isDeleted && editingEventId && (
                  <button
                    type="button"
                    onClick={() => isCompleted ? uncompleteEvent(editingEventId) : completeEvent(editingEventId)}
                    className="w-full flex items-center justify-center gap-2 py-2 rounded-sm border border-border text-[10px] font-mono tracking-wider text-foreground/70 hover:bg-muted/50 transition-colors"
                  >
                    {isCompleted ? <RotateCcw size={11} /> : <Check size={11} />}
                    {isCompleted ? 'Mark incomplete' : 'Mark complete'}
                  </button>
                )}
                {/* Convert to task — only for timed events */}
                {canConvertToTask && !isDeleted && (
                  <button
                    onClick={handleConvertToTask}
                    disabled={converting}
                    aria-busy={converting}
                    className="w-full flex items-center justify-center gap-2 py-2 rounded-sm border border-primary/20 text-[10px] font-mono tracking-wider text-primary/70 hover:bg-primary/5 transition-colors"
                  >
                    <ArrowRightLeft size={11} />
                    {converting ? 'CONVERTING…' : 'Convert to task'}
                  </button>
                )}

                {isDeleted ? (
                  <button
                    onClick={handleRevive}
                    className="w-full flex items-center justify-center gap-2 py-2 rounded-sm border border-border text-[10px] font-mono tracking-wider text-foreground/60 hover:bg-muted/50 transition-colors"
                  >
                    <RotateCcw size={11} />
                    Show event
                  </button>
                ) : (
                  <button
                    onClick={handleDelete}
                    title="Only hides the event in Spacetime. Your Google Calendar is unchanged."
                    aria-label="Hide from Spacetime"
                    className="group w-full flex items-center justify-center gap-2 py-2 rounded-sm border border-border text-[10px] font-mono tracking-wider text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
                  >
                    <EyeOff size={11} />
                    <span className="group-hover:hidden group-focus-visible:hidden">Hide event</span>
                    <span className="hidden group-hover:inline group-focus-visible:inline">Hide from Spacetime</span>
                  </button>
                )}

                {/* Hide this calendar */}
                {cal && (
                  <button
                    onClick={handleHideCalendar}
                    className="w-full flex items-center justify-center gap-2 py-2 rounded-sm border border-border/40 text-[10px] font-mono tracking-wider text-muted-foreground/50 hover:bg-muted/50 transition-colors"
                  >
                    <EyeOff size={11} />
                    Hide “{cal.name}” calendar
                  </button>
                )}
              </div>

              {/* Source info */}
              <div className="border-t border-border/30 pt-3">
                <div className="flex items-center gap-2 text-[10px] font-mono text-muted-foreground/30 tracking-wider">
                  <CalIcon size={10} />
                  <span>Synced from Google Calendar</span>
                </div>
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
