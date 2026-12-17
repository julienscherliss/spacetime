import { editingLibraryItem } from '@/lib/titleCapture';
import { useState, useRef, useCallback, useEffect } from 'react';
import { useNaturalEntryHint, hintPlaceholder, incrementEntryCount, markNaturalChipDismissed, recordNaturalEntryUse } from '@/hooks/useEntryHint';
import { motion, AnimatePresence } from 'framer-motion';
import {
  useLibraryStore,
  isWithinLibraryDueHorizon,
  nextLibraryDueHorizon,
  type LibraryDueHorizon,
  LibraryTask,
  WORK_FILTER,
} from '@/store/libraryStore';
import {
  X, Plus, Check, Clock, AlertTriangle, Trash2,
  ArrowDownAZ, CalendarClock, Tag, ChevronDown, ChevronRight, GripVertical, CalendarDays,
  PanelLeftClose, PanelLeftOpen, AlignLeft, Eye,
} from 'lucide-react';
import { TagAutocomplete, isSubtagOf, hasSubtags, getParentValue } from '@/components/TagAutocomplete';
import { DateAutocomplete } from '@/components/DateAutocomplete';
import { useIsMobile } from '@/hooks/use-mobile';
import { useCarryStore } from '@/store/carryStore';
import { useScheduleSourceDrag } from '@/hooks/useScheduleSourceDrag';
import { ScheduleDragGhost } from '@/components/ScheduleDragGhost';
import { useTaskStore } from '@/store/taskStore';
import { InlineLibraryDetails, LibraryExpandButton, useInlineLibraryDraft } from '@/components/InlineLibraryDetails';
import { LibraryEditModal } from '@/components/LibraryEditModal';
import { LibraryDetailPane } from '@/components/LibraryDetailPane';
import { hideUntilLabel } from '@/components/HideUntilPicker';
import { Calendar } from '@/components/ui/calendar';
import { useWorkData } from '@/components/tagTree';
import { useNaturalTitleMeta } from '@/hooks/useNaturalTitleMeta';
import { NaturalMetaChips } from '@/components/NaturalMetaChips';
import { commitQuickEntry } from '@/lib/quickEntryCommit';
import { TagManagerPanel } from '@/components/TagManagerPanel';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useLibraryDuePrompt } from '@/components/LibraryDueDatePrompt';
import { IconPicker } from '@/components/IconPicker';
import { getIconByName } from '@/lib/iconLibrary';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { formatLocalDate, parseLocalDate } from '@/lib/dateOnly';
import { formatMinutes } from '@/lib/analytics';
import { describeDue, relativeDay } from '@/lib/dueLabel';

function UrgencyIcons({ item }: { item: LibraryTask }) {
  return (
    <div className="flex items-center gap-1">
      {item.isUrgent && <Clock size={13} className="text-muted-foreground/70" strokeWidth={1.8} />}
      {item.isImportant && <AlertTriangle size={13} className="text-muted-foreground/70" strokeWidth={1.8} />}
    </div>
  );
}

/** Week sidebar emphasis: overdue, due within three days, or later/no date. */
function railDueState(dueDate?: string | null): 'overdue' | 'soon' | undefined {
  if (!dueDate) return undefined;
  const { tone } = describeDue(dueDate);
  return tone === 'later' ? undefined : tone;
}

function getDueBadge(dueDate?: string | null): { text: string; urgent: boolean } | null {
  if (!dueDate) return null;
  const due = describeDue(dueDate);
  return { text: due.text, urgent: due.days <= 0 };
}

export function getRelativeQuickDueLabel(dateStr: string): string {
  return relativeDay(dateStr);
}

export function getPlaceCount(): number {
  return parseInt(localStorage.getItem('spacetime-place-count') || '0', 10);
}

export function incrementPlaceCount() {
  const count = getPlaceCount() + 1;
  localStorage.setItem('spacetime-place-count', String(count));
}

export function LibraryItem({ item, isMobile, showDetails, onEdit, compact }: { compact?: boolean; item: LibraryTask; isMobile: boolean; showDetails: boolean; onEdit: () => void }) {
  const { completeItem } = useLibraryStore();
  const [isHovered, setIsHovered] = useState(false);
  const showHoldHint = !isMobile && isHovered && getPlaceCount() < 10;

  const dragItem = {
    id: item.id,
    title: item.title,
    duration: item.defaultDuration,
    icon: item.icon,
    category: item.category,
  };

  const pickUp = () => {
    incrementPlaceCount();
    useCarryStore.getState().pickup({
      taskId: item.id,
      title: item.title,
      duration: item.defaultDuration,
      fromDate: '',
      fromLibrary: true,
      libraryItemId: item.id,
      pickedUpAt: Date.now(),
    });
  };

  const { dragGhost, onPointerDown } = useScheduleSourceDrag({
    item: dragItem,
    onTap: onEdit,
    onHold: () => {
      pickUp();
      const library = useLibraryStore.getState();
      library.setReopenAfterCarryDrop(!compact);
      library.setPanelOpen(false);
    },
    pickUpForDrop: pickUp,
  });

  const catLabel = useLibraryStore.getState().categories.find(c => c.value === item.category)?.label;
  const dueBadge = getDueBadge(item.dueDate);
  // Lists show the saved title, exactly as the editor does.
  const title = item.title;


  return (
    <>
    {compact ? (
      <button type="button" className="rail-item" onPointerDown={onPointerDown}
        data-due={railDueState(item.dueDate)}
        onClick={e => { if (e.detail === 0) onEdit(); }}
        title={[item.title, item.dueDate && describeDue(item.dueDate).sentence, item.note].filter(Boolean).join('\n')}>
        <span>{title}</span>
        <span>{formatMinutes(item.defaultDuration)}</span>
      </button>
    ) : (
    <div
      
      onPointerDown={onPointerDown}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      data-library-row
      className={`paper-library-row group flex items-center gap-3 cursor-pointer select-none ${
        isMobile ? 'py-3 min-h-[56px]' : 'py-2.5 min-h-[48px]'
      }`}
    >

      <div className="flex-1 min-w-0">
        <div className={`font-mono text-foreground font-medium leading-tight flex items-center gap-2 ${isMobile ? 'text-[15px]' : 'text-[13px]'}`}>
          <span className="break-words min-w-0" title={title !== item.title ? item.title : undefined}>{title}</span>
          <AnimatePresence>
            {showHoldHint && (
              <motion.span
                initial={{ opacity: 0, x: -4 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -4 }}
                transition={{ duration: 0.15 }}
                className="text-[9px] font-mono text-muted-foreground/40 tracking-wider whitespace-nowrap shrink-0"
              >
                hold to place
              </motion.span>
            )}
          </AnimatePresence>
        </div>
        <div className="flex items-center gap-2 mt-0.5">
          {catLabel && (
            <span className={`font-mono text-muted-foreground/60 tracking-wider ${isMobile ? 'text-[11px]' : 'text-[10px]'}`}>
              {catLabel}
            </span>
          )}
          {dueBadge && (
            <span data-due={railDueState(item.dueDate)} className={`font-mono tracking-wider ${isMobile ? 'text-[10px]' : 'text-[9px]'} ${
              dueBadge.urgent ? 'text-destructive/70' : 'text-muted-foreground/50'
            }`}>
              {dueBadge.text}
            </span>
          )}
        </div>
        {showDetails && item.note?.trim() && (
          <p data-library-description className={`mt-2 font-mono text-muted-foreground leading-relaxed whitespace-pre-wrap break-words ${isMobile ? 'text-[14px]' : 'text-[12px]'}`}>
            {item.note}
          </p>
        )}
      </div>

      {item.defaultDuration > 0 && (
        <span className="paper-num shrink-0">
          {formatMinutes(item.defaultDuration)}
        </span>
      )}

      <UrgencyIcons item={item} />

      <button
        onPointerDown={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          completeItem(item.id);
          window.dispatchEvent(new CustomEvent('tutorial:task-completed'));
        }}
        data-touch-ignore
        aria-label={`Complete ${item.title}`}
        className={`p-1.5 text-muted-foreground/60 hover:text-foreground transition-colors ${isMobile ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'}`}
      >
        <Check size={13} strokeWidth={2} />
      </button>
    </div>
    )}
    <ScheduleDragGhost point={dragGhost} title={item.title} duration={item.defaultDuration} />
    </>
  );
}

/* ── Filter chip ── */
function Chip({ active, label, onClick, onLongPress }: { active: boolean; label: string; onClick: () => void; onLongPress?: () => void }) {
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressFired = useRef(false);

  const handlePointerDown = useCallback(() => {
    if (!onLongPress) return;
    longPressFired.current = false;
    longPressTimer.current = setTimeout(() => {
      longPressFired.current = true;
      onLongPress();
    }, 500);
  }, [onLongPress]);

  const handlePointerUp = useCallback(() => {
    if (longPressTimer.current) { clearTimeout(longPressTimer.current); longPressTimer.current = null; }
    if (!longPressFired.current) onClick();
  }, [onClick]);

  const handlePointerMove = useCallback(() => {
    if (longPressTimer.current) { clearTimeout(longPressTimer.current); longPressTimer.current = null; }
  }, []);

  return (
    <button
      onPointerDown={onLongPress ? handlePointerDown : undefined}
      onPointerUp={onLongPress ? handlePointerUp : undefined}
      onPointerMove={onLongPress ? handlePointerMove : undefined}
      onClick={onLongPress ? undefined : onClick}
      className={`paper-tag-pill shrink-0 px-3 py-1.5 rounded-full text-[10px] font-mono tracking-wider transition-colors min-h-[32px] border select-none ${
        active
          ? 'border-foreground/25 bg-foreground/8 text-foreground font-medium'
          : 'border-border/50 text-muted-foreground/60 hover:text-foreground hover:border-border'
      }`}
      style={{ WebkitUserSelect: 'none', userSelect: 'none', WebkitTouchCallout: 'none' } as React.CSSProperties}
    >
      {label}
    </button>
  );
}

/* ── Vertical tag chip (desktop sidebar) ── */
function VerticalTagChip({ active, label, onClick, onLongPress, hasChildren, onDrilldown, iconName, catValue, suggestFor }: { active: boolean; label: string; onClick: () => void; onLongPress?: () => void; hasChildren?: boolean; onDrilldown?: () => void; iconName?: string | null; catValue?: string; suggestFor?: string }) {
  const setCategoryIcon = useLibraryStore((s) => s.setCategoryIcon);
  const [iconOpen, setIconOpen] = useState(false);
  const TagIcon = getIconByName(iconName);
  return (
    <button
      onClick={onClick}
      onContextMenu={onLongPress ? (e) => { e.preventDefault(); onLongPress(); } : undefined}
      className={`paper-tag-chip w-full text-left px-3 py-2 rounded-md font-mono transition-colors flex items-center justify-between gap-2 ${
        active
          ? 'bg-foreground/[0.06] text-foreground font-medium border border-foreground/10'
          : 'text-muted-foreground/60 hover:text-foreground hover:bg-muted/30 border border-transparent'
      }`}
    >
      <span className="flex items-center gap-2 min-w-0">
        {catValue ? (
          <Popover open={iconOpen} onOpenChange={setIconOpen}>
            <PopoverTrigger asChild>
              <span
                role="button"
                tabIndex={0}
                onClick={(e) => { e.stopPropagation(); setIconOpen(true); }}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); setIconOpen(true); } }}
                className="p-0.5 rounded-sm text-muted-foreground/60 hover:text-foreground hover:bg-muted/40 transition-colors shrink-0 cursor-pointer"
                aria-label="Change tag icon"
              >
                {TagIcon ? <TagIcon size={15} strokeWidth={1.6} /> : <Tag size={15} strokeWidth={1.6} className="opacity-50" />}
              </span>
            </PopoverTrigger>
            <PopoverContent
              align="start"
              side="right"
              className="p-0 w-auto z-[80]"
              onClick={(e) => e.stopPropagation()}
            >
              <IconPicker
                value={iconName ?? null}
                suggestFor={suggestFor || label}
                clearLabel="No icon"
                onChange={(name) => setCategoryIcon(catValue, name)}
                onClose={() => setIconOpen(false)}
              />
            </PopoverContent>
          </Popover>
        ) : null}
        <span className="truncate">{label}</span>
      </span>
      {hasChildren && (
        <span
          onClick={(e) => { e.stopPropagation(); onDrilldown?.(); }}
          className={`p-0.5 hover:text-foreground transition-colors shrink-0 ${
            active ? 'text-foreground' : 'text-muted-foreground/40'
          }`}
        >
          <ChevronRight size={15} strokeWidth={1.6} />
        </span>
      )}
    </button>
  );
}

/* ── Jiggle chip for edit mode (drag to reorder) ── */
function JiggleChip({ label, catValue, onDelete, isDragging }: {
  label: string; catValue: string; onDelete: () => void;
  isDragging: boolean;
}) {
  return (
    <motion.div
      data-cat-value={catValue}
      animate={isDragging ? { scale: 1.12, rotate: 0, opacity: 0.6 } : { rotate: [0, -2, 2, -2, 0] }}
      transition={isDragging ? { duration: 0.15 } : { duration: 0.4, repeat: Infinity, repeatDelay: 0.1 }}
      className="relative shrink-0 select-none touch-none"
      style={{ WebkitUserSelect: 'none', WebkitTouchCallout: 'none' } as React.CSSProperties}
    >
      <div className={`paper-tag-pill px-3 py-1.5 rounded-full text-[10px] font-mono tracking-wider border text-muted-foreground/60 min-h-[32px] flex items-center ${
        isDragging ? 'border-primary/40 bg-primary/10' : 'border-border/50'
      }`}>
        {label}
      </div>
      <button
        data-delete-btn
        onClick={(e) => { e.stopPropagation(); onDelete(); }}
        className="absolute -top-1.5 -left-1.5 w-5 h-5 rounded-full bg-destructive flex items-center justify-center shadow-sm"
      >
        <X size={10} className="text-destructive-foreground" />
      </button>
    </motion.div>
  );
}

/* ── Quick due-date picker for add input ── */
export function QuickDuePicker({
  dueDate,
  setDueDate,
  label,
  side = 'top',
  align = 'end',
}: {
  dueDate: string;
  setDueDate: (d: string) => void;
  label?: string;
  side?: 'top' | 'bottom';
  align?: 'start' | 'end';
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-touch-ignore
          aria-label={label ? undefined : 'Due date'}
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          className={label
            ? 'paper-meta'
            : `p-2 transition-colors shrink-0 ${dueDate ? 'text-primary' : 'text-muted-foreground/40 hover:text-muted-foreground'}`
          }
          data-state-tone={label ? (dueDate ? 'set' : 'empty') : undefined}
        >
          <CalendarDays size={16} strokeWidth={1.5} />
          {label && <span>{label}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent data-date-autocomplete className="paper-menu-pop w-auto p-0 z-[100]" align={align} side={side}>
        <Calendar
          mode="single"
          selected={dueDate ? parseLocalDate(dueDate) : undefined}
          onSelect={(d) => {
            if (d) {
              setDueDate(formatLocalDate(d));
            }
          }}
          className="paper-calendar p-3 pointer-events-auto"
        />
        <div className="flex items-center gap-1.5 px-3 pb-2.5">
          {[
            { label: '1w', days: 7 },
            { label: '1m', days: 30 },
            { label: '6m', days: 182 },
            { label: '1y', days: 365 },
          ].map((opt) => (
            <button
              type="button"
              key={opt.label}
              onClick={() => {
                const d = new Date();
                d.setDate(d.getDate() + opt.days);
                const y = d.getFullYear();
                const m = String(d.getMonth() + 1).padStart(2, '0');
                const day = String(d.getDate()).padStart(2, '0');
                setDueDate(`${y}-${m}-${day}`);
              }}
              className="flex-1 py-1.5 text-[12px] font-sans text-muted-foreground hover:text-foreground hover:bg-muted/40 rounded transition-colors"
            >
              {opt.label}
            </button>
          ))}
          {dueDate && (
            <button
              type="button"
              onClick={() => setDueDate('')}
              className="text-[12px] font-sans text-destructive/80 hover:text-destructive ml-auto px-2 py-1.5"
            >
              Clear
            </button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function LibraryPanel() {
  const {
    panelOpen, setPanelOpen, renameCategory,
    sortMode, setSortMode,
    filters, setFilter,
    getFilteredItems,
    categories, addCategory, removeCategory,
  } = useLibraryStore();

  const [input, setInput] = useState('');
  const addDetails = useInlineLibraryDraft();
  const [quickDueDate, setQuickDueDate] = useState('');
  const [quickCategory, setQuickCategory] = useState('');
  const hideAvailable = useLibraryStore((s) => s.hideAvailable);
  const { parsed, dismissSpan, resetIgnored, reparse } = useNaturalTitleMeta(input, categories, { allowHide: hideAvailable });
  const [showSort, setShowSort] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [showNewCat, setShowNewCat] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [editingItem, setEditingItem] = useState<LibraryTask | null>(null);
  const [tagEditMode, setTagEditMode] = useState(false);
  const [tagModalOpen, setTagModalOpen] = useState(false);
  const [draggingTag, setDraggingTag] = useState<string | null>(null);
  const [drilldownParent, setDrilldownParent] = useState<string | null>(null);
  // Work is a virtual folder: one row above the personal tags that filters to
  // every Work task, and opens to show clients, projects and other Work tags.
  const [workOpen, setWorkOpen] = useState(false);
  const { tree: workTree, folders: workFolders } = useWorkData();
  const workTags = workTree.tags;
  const hasWork = workFolders.clients.length > 0 || workFolders.loose.length > 0;
  
  const [deletingTag, setDeletingTag] = useState<{ value: string; label: string; count: number } | null>(null);
  const [editingTagValue, setEditingTagValue] = useState<string | null>(null);
  const [editingTagLabel, setEditingTagLabel] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const isMobile = useIsMobile();
  const { hint: entryHint } = useNaturalEntryHint();
  const viewMode = useTaskStore((s) => s.viewMode);
  const sidebarMode = useLibraryStore((s) => s.sidebarMode);
  const setSidebarMode = useLibraryStore((s) => s.setSidebarMode);
  const showDetails = useLibraryStore((s) => s.showDetails);
  const setShowDetails = useLibraryStore((s) => s.setShowDetails);
  const dueHorizon = useLibraryStore((s) => s.dueHorizon);
  const setDueHorizon = useLibraryStore((s) => s.setDueHorizon);
  const [today, setToday] = useState(() => formatLocalDate(new Date()));
  // Refresh an open filtered view across midnight or when resuming the app.
  useEffect(() => {
    if (!panelOpen || dueHorizon === 'all') return;
    const refresh = () => setToday(formatLocalDate(new Date()));
    refresh();
    const interval = setInterval(refresh, 60_000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [panelOpen, dueHorizon]);
  const detailsToggle = (
    <button
      aria-label={showDetails ? 'Hide library details' : 'Show library details'}
      aria-pressed={showDetails}
      onClick={() => setShowDetails(!showDetails)}
      className={`paper-library-top-action flex items-center gap-1.5 min-h-11 px-2 rounded-md font-mono text-[11px] transition-colors ${showDetails ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground'}`}
    >
      <AlignLeft size={16} strokeWidth={1.5} />
      Details
    </button>
  );

  const horizonMeta: Record<LibraryDueHorizon, { label: string; title: string; ariaLabel: string }> = {
    all: {
      label: 'All',
      title: 'Showing all tasks — click to show tasks due within 10 days',
      ariaLabel: 'Show tasks due within 10 days (currently showing all)',
    },
    '10d': {
      label: '<10d',
      title: 'Showing tasks due within 10 days — click to show tasks due within 30 days',
      ariaLabel: 'Show tasks due within 30 days (currently showing <10d)',
    },
    '30d': {
      label: '<30d',
      title: 'Showing tasks due within 30 days — click to show all tasks',
      ariaLabel: 'Show all tasks (currently showing <30d)',
    },
  };
  const currentHorizon = horizonMeta[dueHorizon];

  const futureToggle = (
    <button
      type="button"
      data-due-horizon={dueHorizon}
      aria-label={currentHorizon.ariaLabel}
      title={currentHorizon.title}
      onClick={() => {
        setToday(formatLocalDate(new Date()));
        setDueHorizon(nextLibraryDueHorizon(dueHorizon));
      }}
      className={`paper-library-top-action flex shrink-0 items-center gap-1.5 min-h-11 px-2 rounded-md font-mono text-[11px] transition-colors ${dueHorizon !== 'all' ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground'}`}
    >
      <Eye size={16} strokeWidth={1.5} />
      {currentHorizon.label}
    </button>
  );

  // Open in full-screen view whenever Library opens, preserving mode only when auto-reopening after a carry drop.
  const prevPanelOpen = useRef(panelOpen);
  const preserveModeOnReopen = useRef(false);
  useEffect(() => {
    if (panelOpen && !prevPanelOpen.current) {
      if (!preserveModeOnReopen.current) {
        setSidebarMode(false);
      }
      preserveModeOnReopen.current = false;
      window.dispatchEvent(new CustomEvent('tutorial:library-opened'));
    }
    prevPanelOpen.current = panelOpen;
  }, [panelOpen, setSidebarMode]);

  // After a carry drop, if the library was auto-closed when the user picked
  // an item up, bring it back so they can grab another task or keep editing.
  useEffect(() => {
    let wasCarrying = !!useCarryStore.getState().carried;
    const unsub = useCarryStore.subscribe((s) => {
      const isCarrying = !!s.carried;
      // Transition from carrying → not carrying = a drop (or cancel) just happened.
      if (wasCarrying && !isCarrying) {
        const lib = useLibraryStore.getState();
        if (lib.reopenAfterCarryDrop) {
          lib.setReopenAfterCarryDrop(false);
          // Only auto-reopen on an actual drop, not on cancel. The carry store
          // bumps lastDropAt only on drop(), so use that as the signal.
          if (Date.now() - s.lastDropAt < 500) {
            preserveModeOnReopen.current = true;
            lib.setPanelOpen(true);
          }
        }
      }
      wasCarrying = isCarrying;
    });
    return () => unsub();
  }, []);

  // Tab hotkey requests opening the library in full-screen (non-sidebar) mode.
  useEffect(() => {
    const handler = () => {
      preserveModeOnReopen.current = false;
      setSidebarMode(false);
      setPanelOpen(true);
    };
    window.addEventListener('library:open-fullscreen', handler);
    return () => window.removeEventListener('library:open-fullscreen', handler);
  }, [setPanelOpen, setSidebarMode]);

  const matchingItems = getFilteredItems();
  const baseDate = parseLocalDate(today);
  const items = matchingItems.filter(item => isWithinLibraryDueHorizon(item.dueDate, dueHorizon, baseDate));
  const hiddenCount = matchingItems.length - items.length;
  const hiddenSummary = dueHorizon !== 'all' && hiddenCount > 0 ? (
    <p role="status" className="px-3 py-3 text-center font-mono text-[10px] text-muted-foreground/60">
      {hiddenCount} future task{hiddenCount === 1 ? '' : 's'} hidden
    </p>
  ) : null;
  const allItems = useLibraryStore((s) => s.items);
  const totalCount = allItems.filter((i) => !i.completed && !i.deletedAt).length;
  // Hide until: one collapsed section at the bottom, under the same filters.
  const hiddenSection = <HiddenSection onEdit={(item) => setEditingItem(editingLibraryItem(item))} />;

  const activeFilterCount = [
    filters.category !== 'all',
    filters.urgency !== 'all',
    filters.hasDueDate !== null,
  ].filter(Boolean).length;

  // Exit tag edit mode on tap outside
  useEffect(() => {
    if (!tagEditMode) return;
    const handler = (e: PointerEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('[data-tag-edit-zone]')) {
        setTagEditMode(false);
      }
    };
    document.addEventListener('pointerdown', handler);
    return () => document.removeEventListener('pointerdown', handler);
  }, [tagEditMode]);

  // Handle tag drag via pointermove + elementFromPoint
  const lastDragTarget = useRef<string | null>(null);
  useEffect(() => {
    if (!draggingTag) { lastDragTarget.current = null; return; }
    let rafId = 0;
    let lastX = 0, lastY = 0;

    const handleMove = (e: PointerEvent) => {
      lastX = e.clientX;
      lastY = e.clientY;
      if (!rafId) {
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          const el = document.elementFromPoint(lastX, lastY);
          const chip = el?.closest('[data-cat-value]') as HTMLElement | null;
          const targetVal = chip?.dataset.catValue || null;
          if (targetVal && targetVal !== draggingTag && targetVal !== lastDragTarget.current) {
            lastDragTarget.current = targetVal;
            useLibraryStore.getState().moveCategory(draggingTag, targetVal);
          }
        });
      }
    };
    const handleEnd = () => {
      if (rafId) cancelAnimationFrame(rafId);
      setDraggingTag(null);
    };
    document.addEventListener('pointermove', handleMove, { passive: true });
    document.addEventListener('pointerup', handleEnd);
    document.addEventListener('pointercancel', handleEnd);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      document.removeEventListener('pointermove', handleMove);
      document.removeEventListener('pointerup', handleEnd);
      document.removeEventListener('pointercancel', handleEnd);
    };
  }, [draggingTag]);

  const handleAdd = (overrides?: { dueDate?: string; category?: string; title?: string }) => {
    const sourceText = overrides?.title ?? input;
    const split = reparse(sourceText);
    const titleText = split.title;
    if (!titleText) return;
    const autoCategory = overrides?.category ?? (quickCategory || split.category || (filters.category !== 'all' && filters.category !== 'none' && filters.category !== WORK_FILTER ? filters.category : ''));
    const dueDate = overrides?.dueDate ?? (quickDueDate || split.dueDate || '');

    if (split.spans.length > 0) recordNaturalEntryUse();
    commitQuickEntry({
      title: titleText,
      fields: addDetails.fields(),
      category: autoCategory,
      dueDate,
      hiddenUntil: split.hiddenUntil,
      scheduledTime: split.time,
      durationTouched: addDetails.durationTouched,
      parsedDuration: split.duration,
      expanded: addDetails.expanded,
      anchor: inputRef.current,
      promptSide: 'top',
    });
    incrementEntryCount();
    setInput('');
    setQuickDueDate('');
    setQuickCategory('');
    resetIgnored();
    addDetails.reset();
    inputRef.current?.focus();
  };

  const handleAddCategory = () => {
    if (!newCatName.trim()) return;
    addCategory(newCatName.trim());
    setNewCatName('');
    setShowNewCat(false);
  };

  const handleDeleteTag = (catValue: string) => {
    const cat = categories.find(c => c.value === catValue);
    if (!cat) return;
    const count = allItems.filter(i => i.category === catValue).length;
    if (count > 0) {
      setDeletingTag({ value: catValue, label: cat.label, count });
    } else {
      removeCategory(catValue);
    }
  };

  const confirmDeleteTag = () => {
    if (!deletingTag) return;
    removeCategory(deletingTag.value);
    setDeletingTag(null);
  };

  // Desktop 3-panel vs mobile full-screen
  const isDesktop = !isMobile;

  // Lock background page scroll while Library occupies the screen (fullscreen/mobile),
  // leaving the Week/Day canvas scrollable when pinned as a desktop sidebar.
  useEffect(() => {
    if (!panelOpen || (isDesktop && sidebarMode)) return;
    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
    };
  }, [panelOpen, isDesktop, sidebarMode]);

  return (
    <>
      <AnimatePresence>
        {panelOpen && (
          <motion.div
            initial={{ opacity: 0, x: isDesktop && sidebarMode ? -40 : 0 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: isDesktop && sidebarMode ? -40 : 0 }}
            transition={{ duration: 0.2 }}
            data-tutorial="library-panel"
            data-library-panel
            data-library-mode={isDesktop && sidebarMode ? 'sidebar' : 'fullscreen'}
            className={
              isDesktop && sidebarMode
                ? 'paper-library fixed top-0 left-0 bottom-0 z-50 bg-background flex flex-col border-r border-border/50 w-[var(--library-sidebar-width)] max-w-[90vw]'
                : isMobile
                  ? 'paper-library fixed inset-x-0 top-0 bottom-[calc(64px+env(safe-area-inset-bottom,0px))] z-[35] bg-background flex flex-col overscroll-contain safe-pt'
                  : 'paper-library fixed inset-0 z-50 bg-background flex flex-col overscroll-contain'
            }
          >
            {isDesktop ? (
              /* ═══ DESKTOP: 3-panel layout ═══ */
              <div className="flex flex-col h-full">
                {/* Top bar */}
                <div className="paper-library-topbar flex items-center justify-between px-4 py-3 border-b border-border/50">
                  <h2 className="paper-library-heading">Library</h2>
                  <div className="flex items-center gap-1.5 sm:gap-3">
                    {detailsToggle}
                    {futureToggle}
                    <span className="paper-library-top-action text-[11px] font-mono text-muted-foreground/50">{totalCount}</span>
                    <button
                      onClick={() => setSidebarMode(!sidebarMode)}
                      className="p-1.5 text-muted-foreground/60 hover:text-foreground transition-colors"
                      title={sidebarMode ? 'Expand to full screen' : 'Collapse to sidebar'}
                    >
                      {sidebarMode ? <PanelLeftOpen size={16} strokeWidth={1.5} /> : <PanelLeftClose size={16} strokeWidth={1.5} />}
                    </button>
                    <button
                      onClick={() => setPanelOpen(false)}
                      className="p-1.5 text-muted-foreground/60 hover:text-foreground transition-colors"
                    >
                      <X size={18} strokeWidth={1.5} />
                    </button>
                  </div>
                </div>

                <div className="flex flex-1 min-h-0">
                  {/* ── LEFT: Tags / Sorting / Filters ── */}
                  {!sidebarMode && (
                  <div className="paper-library-rail w-[256px] shrink-0 border-r border-border/30 flex flex-col overflow-y-auto">
                    {/* Sort selector */}
                    <div className="paper-library-sort px-3 py-3 border-b border-border/20">
                      <div className="relative">
                        <button
                          onClick={() => setShowSort(!showSort)}
                          className="paper-rail-action flex items-center gap-2 font-mono text-muted-foreground/60 hover:text-foreground transition-colors px-3 py-1.5 w-full"
                        >
                          <ArrowDownAZ size={15} />
                          {sortMode === 'recent' ? 'Recent' : sortMode === 'alpha' ? 'A–Z' : sortMode === 'due' ? 'Due date' : 'Category'}
                          <ChevronDown size={13} className={showSort ? 'rotate-180 transition-transform' : 'transition-transform'} />
                        </button>
                        {showSort && (
                          <div className="absolute left-0 top-full mt-1 z-50 bg-card border border-border rounded-sm shadow-md py-1 w-full">
                            {(['recent', 'alpha', 'category', 'due'] as const).map((m) => (
                              <button
                                key={m}
                                onClick={() => { setSortMode(m); setShowSort(false); }}
                                className={`paper-rail-action w-full text-left px-3 py-2 font-mono ${
                                  sortMode === m ? 'text-foreground bg-muted/50 font-medium' : 'text-muted-foreground/60 hover:text-foreground'
                                }`}
                              >
                                {m === 'recent' ? 'Recent' : m === 'alpha' ? 'A–Z' : m === 'due' ? 'Due date' : 'Category'}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Category tags — vertical list */}
                    <div className="px-3 py-2 flex-1 space-y-1" data-tag-edit-zone>
                      <span className="paper-rail-heading font-mono text-muted-foreground/40 px-3 mb-1 block">Tags</span>

                      {tagEditMode ? (
                        <>
                          {categories.filter(c => !c.archived).map((cat) => (
                            <JiggleChip
                              key={cat.value}
                              label={cat.label}
                              catValue={cat.value}
                              isDragging={draggingTag === cat.value}
                              onDelete={() => handleDeleteTag(cat.value)}
                            />
                          ))}
                        </>
                      ) : (
                        <>
                          {drilldownParent ? (
                            <>
                              <button
                                onClick={() => { setDrilldownParent(null); setFilter({ category: 'all' }); }}
                                className="paper-rail-action w-full text-left px-3 py-1.5 font-mono text-muted-foreground/50 hover:text-foreground rounded transition-colors"
                              >
                                ← Back
                              </button>
                              <VerticalTagChip
                                active={filters.category === drilldownParent}
                                label={categories.find(c => c.value === drilldownParent)?.label || drilldownParent}
                                catValue={drilldownParent}
                                iconName={categories.find(c => c.value === drilldownParent)?.icon}
                                onClick={() => setFilter({ category: filters.category === drilldownParent ? 'all' : drilldownParent })}
                              />
                              {categories.filter(c => isSubtagOf(c.value, drilldownParent) && !c.archived).map((cat) => {
                                const subLabel = cat.label.includes(' / ') ? cat.label.split(' / ').slice(1).join(' / ') : cat.label;
                                return (
                                  <VerticalTagChip
                                    key={cat.value}
                                    active={filters.category === cat.value}
                                    label={subLabel}
                                    catValue={cat.value}
                                    iconName={cat.icon}
                                    suggestFor={cat.label}
                                    onClick={() => setFilter({ category: filters.category === cat.value ? 'all' : cat.value })}
                                  />
                                );
                              })}
                            </>
                          ) : (
                            <>
                              <VerticalTagChip
                                active={filters.category === 'all'}
                                label="All"
                                onClick={() => setFilter({ category: 'all' })}
                              />
                              <VerticalTagChip
                                active={filters.category === 'none'}
                                label="Untagged"
                                onClick={() => setFilter({ category: filters.category === 'none' ? 'all' : 'none' })}
                              />
                              {hasWork && (
                                <>
                                  <VerticalTagChip
                                    active={filters.category === WORK_FILTER}
                                    label="Work"
                                    hasChildren
                                    onDrilldown={() => setWorkOpen(o => !o)}
                                    onClick={() => setFilter({ category: filters.category === WORK_FILTER ? 'all' : WORK_FILTER })}
                                  />
                                  {workOpen && (
                                    <div className="pl-3 space-y-1" aria-label="Work">
                                      {workFolders.clients.map(({ client, projects }) => (
                                        <div key={client.id} className="space-y-1">
                                          <span className="paper-rail-heading block px-3 pt-2 font-mono text-muted-foreground/40 truncate">{client.name}</span>
                                          {projects.map(value => {
                                            const cat = categories.find(c => c.value === value)!;
                                            return (
                                              <VerticalTagChip key={value} active={filters.category === value} label={cat.label} catValue={value}
                                                iconName={cat.icon} suggestFor={cat.label}
                                                hasChildren={categories.some(c => isSubtagOf(c.value, value))}
                                                onDrilldown={() => setDrilldownParent(value)}
                                                onClick={() => setFilter({ category: filters.category === value ? 'all' : value })} />
                                            );
                                          })}
                                        </div>
                                      ))}
                                      {workFolders.loose.map(value => {
                                        const cat = categories.find(c => c.value === value)!;
                                        return (
                                          <VerticalTagChip key={value} active={filters.category === value} label={cat.label} catValue={value}
                                            iconName={cat.icon} suggestFor={cat.label}
                                            hasChildren={categories.some(c => isSubtagOf(c.value, value))}
                                            onDrilldown={() => setDrilldownParent(value)}
                                            onClick={() => setFilter({ category: filters.category === value ? 'all' : value })} />
                                        );
                                      })}
                                    </div>
                                  )}
                                </>
                              )}
                              {categories
                                .filter(c => !c.value.includes('/') && !c.archived && !workTags.has(c.value))
                                .map((cat) => {
                                  const catHasChildren = categories.some(c => isSubtagOf(c.value, cat.value));
                                  return (
                                    <VerticalTagChip
                                      key={cat.value}
                                      active={filters.category === cat.value}
                                      label={cat.label}
                                      catValue={cat.value}
                                      iconName={cat.icon}
                                      suggestFor={cat.label}
                                      hasChildren={catHasChildren}
                                      onDrilldown={() => setDrilldownParent(cat.value)}
                                      onClick={() => {
                                        setFilter({ category: filters.category === cat.value ? 'all' : cat.value });
                                      }}
                                      onLongPress={() => setTagModalOpen(true)}
                                    />
                                  );
                                })}
                              {showNewCat ? (
                                <input
                                  value={newCatName}
                                  onChange={(e) => setNewCatName(e.target.value)}
                                  onKeyDown={(e) => { if (e.key === 'Enter') handleAddCategory(); if (e.key === 'Escape') setShowNewCat(false); }}
                                  onBlur={handleAddCategory}
                                  placeholder="Name…"
                                  className="paper-rail-action w-full bg-transparent font-mono text-foreground placeholder:text-muted-foreground/40 focus:outline-none border-b border-primary/40 px-3 py-1.5"
                                  autoFocus
                                />
                              ) : (
                                <button
                                  onClick={() => setShowNewCat(true)}
                                  className="paper-rail-action w-full text-left flex items-center gap-2 px-3 py-1.5 font-mono text-primary/50 hover:text-primary transition-colors"
                                >
                                  <Tag size={14} />
                                  Add tag
                                </button>
                              )}
                              <button
                                onClick={() => setTagModalOpen(true)}
                                className="paper-rail-action w-full text-left flex items-center gap-2 px-3 py-1.5 font-mono text-muted-foreground/40 hover:text-foreground transition-colors"
                              >
                                <GripVertical size={14} />
                                Manage tags
                              </button>
                            </>
                          )}
                        </>
                      )}

                      {/* Urgency / Due filters */}
                      <div className="pt-3 mt-2 border-t border-border/20 space-y-1">
                        <span className="paper-rail-heading font-mono text-muted-foreground/40 px-3 mb-1 block">Filters</span>
                        <VerticalTagChip
                          active={filters.urgency === 'urgent'}
                          label="⏱ Urgent"
                          onClick={() => setFilter({ urgency: filters.urgency === 'urgent' ? 'all' : 'urgent' })}
                        />
                        <VerticalTagChip
                          active={filters.urgency === 'important'}
                          label="! Important"
                          onClick={() => setFilter({ urgency: filters.urgency === 'important' ? 'all' : 'important' })}
                        />
                        <VerticalTagChip
                          active={filters.hasDueDate === true}
                          label="Has due date"
                          onClick={() => setFilter({ hasDueDate: filters.hasDueDate === true ? null : true })}
                        />
                        {activeFilterCount > 0 && (
                          <button
                            onClick={() => setFilter({ category: 'all', urgency: 'all', hasDueDate: null })}
                            className="paper-rail-action w-full text-left px-3 py-1.5 font-mono text-primary/60 hover:text-primary"
                          >
                            Clear all
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                  )}
                  {/* ── MIDDLE: Add input + Task list ── */}
                  <div className="flex-1 flex flex-col min-w-0">
                    {/* Add input */}
                    <div data-tutorial="library-add" className="px-4 py-3 border-b border-border/40">
                      <div className="relative flex items-center gap-2.5">
                        <button onClick={() => handleAdd()} className="p-1 text-muted-foreground/40 hover:text-foreground transition-colors shrink-0"><Plus size={16} /></button>
                        <div className="relative flex-1">
                          <input
                            ref={inputRef}
                            value={input}
                            onChange={(e) => setInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && !input.match(/@\S*$/)) handleAdd();
                            }}
                            aria-label="Add to library"
                            placeholder={hintPlaceholder(entryHint, 'Add to library…')}
                            className="w-full bg-transparent font-mono text-foreground placeholder:text-muted-foreground/40 focus:outline-none min-h-[44px]"
                          />
                          <TagAutocomplete
                            inputValue={input}
                            inputRef={inputRef as React.RefObject<HTMLInputElement>}
                            onSelectTag={(cat, cleaned) => {
                              setInput(cleaned);
                              setQuickCategory(cat.value);
                            }}
                            onSubmitAfterSelect={handleAdd}
                          />
                          <DateAutocomplete
                            inputValue={input}
                            inputRef={inputRef as React.RefObject<HTMLInputElement>}
                            onSelectDate={(dateStr, cleaned) => {
                              setInput(cleaned);
                              setQuickDueDate(dateStr);
                            }}
                            onSubmitAfterSelect={handleAdd}
                          />
                        </div>
                        {quickCategory && (
                          <button
                            onClick={() => setQuickCategory('')}
                            className="flex items-center gap-1 px-2 py-1 rounded-full text-[9px] font-mono tracking-wider text-primary/70 bg-primary/10 border border-primary/20 shrink-0"
                          >
                            <Tag size={8} />
                            {categories.find(c => c.value === quickCategory)?.label || quickCategory}
                            <X size={8} />
                          </button>
                        )}
                        {quickDueDate && (
                          <button
                            onClick={() => setQuickDueDate('')}
                            className="flex items-center gap-1 px-2 py-1 rounded-full text-[9px] font-mono tracking-wider text-foreground/60 bg-muted/50 border border-border/40 shrink-0"
                          >
                            <CalendarDays size={8} />
                            {getRelativeQuickDueLabel(quickDueDate)}
                            <X size={8} />
                          </button>
                        )}
                        <LibraryExpandButton details={addDetails} />
                        <QuickDuePicker dueDate={quickDueDate} setDueDate={setQuickDueDate} />
                      </div>
                      {parsed.spans.some(s => !(s.kind === 'tag' && quickCategory) && !(s.kind === 'date' && quickDueDate) && !(s.kind === 'duration' && addDetails.durationTouched)) && (
                        <div className="paper-meta-row !mb-0 mt-1 items-center pl-8">
                          <NaturalMetaChips spans={parsed.spans} onDismiss={(span) => { markNaturalChipDismissed(); dismissSpan(span); }} hideTag={!!quickCategory} hideDate={!!quickDueDate} hideDuration={addDetails.durationTouched} />
                        </div>
                      )}
                      <InlineLibraryDetails details={addDetails} canAdd={!!parsed.title} onAdd={() => handleAdd()} detectedDuration={parsed.duration} />
                    </div>

                    {/* Task list */}
                    <div data-tutorial="library-list" className="flex-1 overflow-y-auto px-3 py-2" style={{ WebkitOverflowScrolling: 'touch' }}>
                      {items.length === 0 ? (
                        <div className="text-center py-16 px-6">
                          <CalendarClock size={28} className="mx-auto text-muted-foreground/15 mb-4" />
                          {totalCount === 0 ? (
                            <>
                              <p className="text-[13px] font-mono text-muted-foreground/30 leading-relaxed">
                                A place for tasks that don't need a time yet.
                              </p>
                              <p className="text-[12px] font-mono text-muted-foreground/25 mt-2 leading-relaxed">
                                Keep them here until you're ready to bring them into your schedule.
                              </p>
                            </>
                          ) : (
                            <p className="text-[12px] font-mono text-muted-foreground/40 tracking-wider">
                              No matching items
                            </p>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {items.map((item) => (
                            <LibraryItem
                              key={item.id}
                              item={item}
                              isMobile={false}
                              showDetails={showDetails}
                              onEdit={() => setEditingItem(editingLibraryItem(item))}
                            />
                          ))}
                        </div>
                      )}
                      {hiddenSummary}
                      {hiddenSection}
                    </div>
                  </div>

                  {/* ── RIGHT: Detail pane ── */}
                  {editingItem && !sidebarMode && (
                    <div className="w-1/2 shrink-0 border-l border-border/30 bg-card/30">
                      <LibraryDetailPane
                        item={editingItem}
                        onClose={() => setEditingItem(null)}
                      />
                    </div>
                  )}
                </div>
              </div>
            ) : (
              /* ═══ MOBILE: original full-screen layout ═══ */
              <>
                {/* Top bar */}
                <div className="paper-library-topbar flex items-center justify-between px-4 py-3 border-b border-border/50">
                  <h2 className="paper-library-heading">Library</h2>
                  <div className="flex items-center gap-1.5 sm:gap-3">
                    {detailsToggle}
                    {futureToggle}
                    <span className="paper-library-top-action text-[11px] font-mono text-muted-foreground/50">{totalCount}</span>
                    <button
                      onClick={() => setPanelOpen(false)}
                      className="p-1.5 text-muted-foreground/60 hover:text-foreground transition-colors"
                    >
                      <X size={18} strokeWidth={1.5} />
                    </button>
                  </div>
                </div>

                {/* Add input */}
                <div data-tutorial="library-add" className="px-4 py-3 border-b border-border/40">
                  <div className="relative flex items-center gap-2.5">
                    <button onClick={() => handleAdd()} className="p-1 text-muted-foreground/40 hover:text-foreground transition-colors shrink-0"><Plus size={16} /></button>
                    <div className="relative flex-1">
                      <input
                        ref={inputRef}
                        value={input}
                        onChange={(e) => setInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !input.match(/@\S*$/)) handleAdd();
                        }}
                        aria-label="Add to library"
                        placeholder={hintPlaceholder(entryHint, 'Add to library…')}
                        className="w-full bg-transparent font-mono text-foreground placeholder:text-muted-foreground/40 focus:outline-none min-h-[44px]"
                      />
                      <TagAutocomplete
                        inputValue={input}
                        inputRef={inputRef as React.RefObject<HTMLInputElement>}
                        onSelectTag={(cat, cleaned) => {
                          setInput(cleaned);
                          setQuickCategory(cat.value);
                        }}
                        onSubmitAfterSelect={handleAdd}
                      />
                      <DateAutocomplete
                        inputValue={input}
                        inputRef={inputRef as React.RefObject<HTMLInputElement>}
                        onSelectDate={(dateStr, cleaned) => {
                          setInput(cleaned);
                          setQuickDueDate(dateStr);
                        }}
                        onSubmitAfterSelect={handleAdd}
                      />
                    </div>
                    {quickCategory && (
                      <button
                        onClick={() => setQuickCategory('')}
                        className="flex items-center gap-1 px-2 py-1 rounded-full text-[9px] font-mono tracking-wider text-primary/70 bg-primary/10 border border-primary/20 shrink-0"
                      >
                        <Tag size={8} />
                        {categories.find(c => c.value === quickCategory)?.label || quickCategory}
                        <X size={8} />
                      </button>
                    )}
                    {quickDueDate && (
                      <button
                        onClick={() => setQuickDueDate('')}
                        className="flex items-center gap-1 px-2 py-1 rounded-full text-[9px] font-mono tracking-wider text-foreground/60 bg-muted/50 border border-border/40 shrink-0"
                      >
                        <CalendarDays size={8} />
                        {getRelativeQuickDueLabel(quickDueDate)}
                        <X size={8} />
                      </button>
                    )}
                    <LibraryExpandButton details={addDetails} />
                    <QuickDuePicker dueDate={quickDueDate} setDueDate={setQuickDueDate} />
                  </div>
                  {parsed.spans.some(s => !(s.kind === 'tag' && quickCategory) && !(s.kind === 'date' && quickDueDate) && !(s.kind === 'duration' && addDetails.durationTouched)) && (
                    <div className="paper-meta-row !mb-0 mt-1 items-center pl-8">
                      <NaturalMetaChips spans={parsed.spans} onDismiss={(span) => { markNaturalChipDismissed(); dismissSpan(span); }} hideTag={!!quickCategory} hideDate={!!quickDueDate} hideDuration={addDetails.durationTouched} />
                    </div>
                  )}
                  <InlineLibraryDetails details={addDetails} canAdd={!!parsed.title} onAdd={() => handleAdd()} detectedDuration={parsed.duration} />
                </div>

                {/* Filter / Sort bar */}
                <div className="px-4 py-2.5 border-b border-border/30 space-y-2">
                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <button
                        onClick={() => setShowSort(!showSort)}
                        className="flex items-center gap-1 text-[10px] font-mono tracking-widest text-muted-foreground/60 hover:text-foreground transition-colors px-2 py-1.5 min-h-[32px]"
                      >
                        <ArrowDownAZ size={12} />
                        {sortMode === 'recent' ? 'Recent' : sortMode === 'alpha' ? 'A–Z' : sortMode === 'due' ? 'Due date' : 'Category'}
                        <ChevronDown size={10} className={showSort ? 'rotate-180 transition-transform' : 'transition-transform'} />
                      </button>
                      {showSort && (
                        <div className="absolute left-0 top-full mt-1 z-50 bg-card border border-border rounded-sm shadow-md py-1 w-28">
                          {(['recent', 'alpha', 'category', 'due'] as const).map((m) => (
                            <button
                              key={m}
                              onClick={() => { setSortMode(m); setShowSort(false); }}
                              className={`w-full text-left px-3 py-2 text-[11px] font-mono tracking-wider min-h-[40px] ${
                                sortMode === m ? 'text-foreground bg-muted/50 font-medium' : 'text-muted-foreground/60 hover:text-foreground'
                              }`}
                            >
                              {m === 'recent' ? 'Recent' : m === 'alpha' ? 'A–Z' : m === 'due' ? 'Due date' : 'Category'}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowFilters(!showFilters)}
                      aria-expanded={showFilters}
                      className="paper-filter-toggle flex items-center gap-1 px-2 min-h-[40px]"
                    >
                      Filter{activeFilterCount > 0 ? ` · ${activeFilterCount}` : ''}
                      <ChevronDown size={12} className={showFilters ? 'rotate-180 transition-transform' : 'transition-transform'} />
                    </button>
                    {activeFilterCount > 0 && (
                      <button
                        onClick={() => setFilter({ category: 'all', urgency: 'all', hasDueDate: null })}
                        className="text-[9px] font-mono tracking-wider text-primary/70 hover:text-primary ml-auto"
                      >
                        Clear filters
                      </button>
                    )}
                    {tagEditMode && (
                      <button
                        onClick={() => setTagEditMode(false)}
                        className="text-[9px] font-mono tracking-wider text-foreground/60 hover:text-foreground ml-auto"
                      >
                        Done
                      </button>
                    )}
                  </div>

                  {(showFilters || tagEditMode) && (
                  <div data-tag-edit-zone className="space-y-2">
                    <div
                      className="flex items-center gap-2 overflow-x-auto pb-0.5 scrollbar-hide"
                      onPointerDown={tagEditMode ? (e) => {
                        const target = e.target as HTMLElement;
                        if (target.closest('[data-delete-btn]')) return;
                        const chip = target.closest('[data-cat-value]') as HTMLElement | null;
                        if (chip?.dataset.catValue) {
                          e.preventDefault();
                          setDraggingTag(chip.dataset.catValue);
                        }
                      } : undefined}
                    >
                      {tagEditMode ? (
                        <>
                          {categories.filter(c => !c.archived).map((cat) => (
                            <JiggleChip
                              key={cat.value}
                              label={cat.label}
                              catValue={cat.value}
                              isDragging={draggingTag === cat.value}
                              onDelete={() => handleDeleteTag(cat.value)}
                            />
                          ))}
                        </>
                      ) : (
                        <>
                          {drilldownParent ? (
                            <>
                              <Chip active={false} label="← Back" onClick={() => { setDrilldownParent(null); setFilter({ category: 'all' }); }} />
                              <Chip
                                active={filters.category === drilldownParent}
                                label={categories.find(c => c.value === drilldownParent)?.label || drilldownParent}
                                onClick={() => setFilter({ category: filters.category === drilldownParent ? 'all' : drilldownParent })}
                              />
                              {categories.filter(c => isSubtagOf(c.value, drilldownParent) && !c.archived).map((cat) => {
                                const subLabel = cat.label.includes(' / ') ? cat.label.split(' / ').slice(1).join(' / ') : cat.label;
                                return (
                                  <Chip
                                    key={cat.value}
                                    active={filters.category === cat.value}
                                    label={subLabel}
                                    onClick={() => setFilter({ category: filters.category === cat.value ? 'all' : cat.value })}
                                    onLongPress={() => setTagModalOpen(true)}
                                  />
                                );
                              })}
                              {showNewCat ? (
                                <input
                                  value={newCatName}
                                  onChange={(e) => setNewCatName(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      if (newCatName.trim()) {
                                        const parentCat = categories.find(c => c.value === drilldownParent);
                                        const parentLabel = parentCat?.label || drilldownParent;
                                        const subValue = `${drilldownParent}/${newCatName.trim().toLowerCase().replace(/\s+/g, '-')}`;
                                        const subLabel = `${parentLabel} / ${newCatName.trim()}`;
                                        addCategory(subLabel, subValue);
                                      }
                                      setNewCatName('');
                                      setShowNewCat(false);
                                    }
                                    if (e.key === 'Escape') setShowNewCat(false);
                                  }}
                                  onBlur={() => {
                                    if (newCatName.trim()) {
                                      const parentCat = categories.find(c => c.value === drilldownParent);
                                      const parentLabel = parentCat?.label || drilldownParent;
                                      const subValue = `${drilldownParent}/${newCatName.trim().toLowerCase().replace(/\s+/g, '-')}`;
                                      const subLabel = `${parentLabel} / ${newCatName.trim()}`;
                                      addCategory(subLabel, subValue);
                                    }
                                    setNewCatName('');
                                    setShowNewCat(false);
                                  }}
                                  placeholder="Subtag…"
                                  className="shrink-0 w-20 bg-transparent text-[10px] font-mono text-foreground placeholder:text-muted-foreground/40 focus:outline-none border-b border-primary/40 px-1 py-1"
                                  autoFocus
                                />
                              ) : (
                                <button
                                  onClick={() => setShowNewCat(true)}
                                  className="paper-tag-pill shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[10px] font-mono tracking-wider text-primary/50 hover:text-primary border border-dashed border-primary/25 hover:border-primary/50 transition-colors min-h-[32px]"
                                >
                                  <Plus size={10} />
                                  Add
                                </button>
                              )}
                            </>
                          ) : (
                            <>
                              <Chip active={filters.category === 'all'} label="All" onClick={() => setFilter({ category: 'all' })} />
                              <Chip
                                active={filters.category === 'none'}
                                label="Untagged"
                                onClick={() => setFilter({ category: filters.category === 'none' ? 'all' : 'none' })}
                              />
                              {hasWork && (
                                <Chip
                                  active={filters.category === WORK_FILTER}
                                  label={workOpen ? 'Work ‹' : 'Work ›'}
                                  onClick={() => {
                                    // First tap filters to Work; a second tap opens its contents.
                                    if (filters.category === WORK_FILTER) setWorkOpen(o => !o);
                                    else setFilter({ category: WORK_FILTER });
                                  }}
                                />
                              )}
                              {hasWork && workOpen && [...workFolders.clients.flatMap(c => c.projects), ...workFolders.loose].map(value => (
                                <Chip key={value} active={filters.category === value}
                                  label={categories.find(c => c.value === value)?.label ?? value}
                                  onClick={() => setFilter({ category: filters.category === value ? 'all' : value })} />
                              ))}
                              {categories
                                .filter(c => !c.value.includes('/') && !c.archived && !workTags.has(c.value))
                                .map((cat) => (
                                  <Chip
                                    key={cat.value}
                                    active={filters.category === cat.value}
                                    label={cat.label}
                                    onClick={() => {
                                      if (filters.category === cat.value) {
                                        setDrilldownParent(cat.value);
                                      } else {
                                        setFilter({ category: cat.value });
                                      }
                                    }}
                                    onLongPress={() => setTagModalOpen(true)}
                                  />
                                ))}
                              {showNewCat ? (
                                <input
                                  value={newCatName}
                                  onChange={(e) => setNewCatName(e.target.value)}
                                  onKeyDown={(e) => { if (e.key === 'Enter') handleAddCategory(); if (e.key === 'Escape') setShowNewCat(false); }}
                                  onBlur={handleAddCategory}
                                  placeholder="Name…"
                                  className="shrink-0 w-20 bg-transparent text-[10px] font-mono text-foreground placeholder:text-muted-foreground/40 focus:outline-none border-b border-primary/40 px-1 py-1"
                                  autoFocus
                                />
                              ) : (
                                <button
                                  onClick={() => setShowNewCat(true)}
                                  className="paper-tag-pill shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[10px] font-mono tracking-wider text-primary/50 hover:text-primary border border-dashed border-primary/25 hover:border-primary/50 transition-colors min-h-[32px]"
                                >
                                  <Tag size={10} />
                                  Add
                                </button>
                              )}
                            </>
                          )}
                        </>
                      )}
                    </div>

                    <div className="flex items-center gap-2 overflow-x-auto pb-0.5 scrollbar-hide">
                      <Chip
                        active={filters.urgency === 'urgent'}
                        label="⏱ Urgent"
                        onClick={() => setFilter({ urgency: filters.urgency === 'urgent' ? 'all' : 'urgent' })}
                      />
                      <Chip
                        active={filters.urgency === 'important'}
                        label="! Important"
                        onClick={() => setFilter({ urgency: filters.urgency === 'important' ? 'all' : 'important' })}
                      />
                      <div className="w-px h-4 bg-border/40 shrink-0" />
                      <Chip
                        active={filters.hasDueDate === true}
                        label="Has due"
                        onClick={() => setFilter({ hasDueDate: filters.hasDueDate === true ? null : true })}
                      />
                    </div>
                  </div>
                  )}
                </div>

                {/* Items list */}
                <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-2" style={{ WebkitOverflowScrolling: 'touch' }}>
                  {items.length === 0 ? (
                    <div className="text-center py-16 px-6">
                      <CalendarClock size={28} className="mx-auto text-muted-foreground/15 mb-4" />
                      {totalCount === 0 ? (
                        <>
                          <p className="text-[13px] font-mono text-muted-foreground/30 leading-relaxed">
                            A place for tasks that don't need a time yet.
                          </p>
                          <p className="text-[12px] font-mono text-muted-foreground/25 mt-2 leading-relaxed">
                            Keep them here until you're ready to bring them into your schedule.
                          </p>
                        </>
                      ) : (
                        <p className="text-[12px] font-mono text-muted-foreground/40 tracking-wider">
                          No matching items
                        </p>
                      )}
                    </div>
                  ) : (
                    <div data-tutorial="library-list" className="space-y-1.5">
                      {items.map((item) => (
                        <LibraryItem key={item.id} item={item} isMobile={isMobile} showDetails={showDetails} onEdit={() => setEditingItem(editingLibraryItem(item))} />
                      ))}
                    </div>
                  )}
                  {hiddenSummary}
                  {hiddenSection}
                </div>

              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal edit — mobile only */}
      {(isMobile || (isDesktop && sidebarMode)) && editingItem && (
        <LibraryEditModal
          item={editingItem}
          onClose={() => setEditingItem(null)}
        />
      )}

      {/* Delete tag confirmation dialog */}
      <Dialog open={!!deletingTag} onOpenChange={() => setDeletingTag(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-mono text-sm">Delete tag "{deletingTag?.label}"?</DialogTitle>
            <DialogDescription className="text-xs font-mono text-muted-foreground/60">
              {deletingTag?.count} item{deletingTag?.count !== 1 ? 's' : ''} will lose this tag.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setDeletingTag(null)} className="font-mono text-xs">Cancel</Button>
            <Button variant="destructive" size="sm" onClick={confirmDeleteTag} className="font-mono text-xs">Delete</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <TagManagerPanel open={tagModalOpen} onClose={() => setTagModalOpen(false)} />
    </>
  );
}

/**
 * Tasks hidden until a later day (Hide until), soonest first. Collapsed by
 * default; each can be opened, or shown now. They come back on their own.
 */
function HiddenSection({ onEdit }: { onEdit: (item: LibraryTask) => void }) {
  const [open, setOpen] = useState(false);
  // Subscribe to the inputs getHiddenItems reads, so the list follows edits and filters.
  useLibraryStore((s) => s.items);
  useLibraryStore((s) => s.filters);
  const hideAvailable = useLibraryStore((s) => s.hideAvailable);
  const hidden = useLibraryStore.getState().getHiddenItems();
  const setHiddenUntil = useLibraryStore((s) => s.setHiddenUntil);
  if (!hideAvailable || hidden.length === 0) return null;
  const today = new Date();
  return (
    <section className="paper-library-hidden mt-6 px-1" aria-label="Hidden tasks">
      <button type="button" className="flex w-full items-center gap-1.5 py-2 text-[12px] text-muted-foreground hover:text-foreground transition-colors"
        aria-label={`Hidden tasks (${hidden.length})`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <ChevronRight size={13} strokeWidth={1.5} className={`transition-transform ${open ? 'rotate-90' : ''}`} />
        <span>Hidden</span>
        <span className="ml-auto font-mono text-[11px] tabular-nums">{hidden.length}</span>
      </button>
      {open && (
        <ul className="pb-2">
          {hidden.map((item) => (
            <li key={item.id} className="group flex items-center gap-3 border-t border-border/30 py-2">
              <button type="button" className="min-w-0 flex-1 truncate text-left text-[13px] text-foreground/80 hover:text-foreground" onClick={() => onEdit(item)}>
                {item.title}
              </button>
              <span className="shrink-0 font-mono text-[10px] text-muted-foreground/70">
                {hideUntilLabel(item.hiddenUntil!, today).replace('Hidden until ', 'Until ')}
              </span>
              <button type="button" className="shrink-0 text-[11px] text-muted-foreground/70 hover:text-foreground transition-colors"
                onClick={() => setHiddenUntil(item.id, null)}>
                Show now
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
