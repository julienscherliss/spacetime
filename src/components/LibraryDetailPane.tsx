import { useState, useEffect, useRef } from 'react';
import { describeDue } from '@/lib/dueLabel';
import { useLibraryStore, LibraryTask, LibrarySubtask } from '@/store/libraryStore';
import { X, Trash2, Clock, AlertTriangle, Tag, CalendarDays, Plus, Check, Paperclip, Upload, FileText, Sparkles } from 'lucide-react';
import { IconPicker } from '@/components/IconPicker';
import { getIconByName } from '@/lib/iconLibrary';
import { resolveCategoryIcon } from '@/lib/resolveTaskIcon';
import { AttachmentThumb } from '@/components/AttachmentThumb';
import { AttachmentLightbox } from '@/components/AttachmentLightbox';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { TagAutocomplete } from '@/components/TagAutocomplete';
import { TagPickerMenu } from '@/components/TagPickerMenu';
import { useNaturalTitleMeta } from '@/hooks/useNaturalTitleMeta';
import { NaturalMetaChips } from '@/components/NaturalMetaChips';
import { DurationPicker } from '@/components/ScrollWheelPicker';
import { Checkbox } from '@/components/ui/checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar as CalendarPicker } from '@/components/ui/calendar';
import { DescriptionWithLinks } from '@/components/DescriptionWithLinks';
import { autosizeTextarea } from '@/lib/autosizeTextarea';
import { useIsMobile } from '@/hooks/use-mobile';
import { formatLocalDate, parseLocalDate } from '@/lib/dateOnly';
import { removeAttachmentFile } from '@/lib/attachmentUrl';
import { parseSubtaskText } from '@/lib/parseSubtaskText';
import { HideUntilPicker } from '@/components/HideUntilPicker';

function formatDuration(m: number): string {
  const h = Math.floor(m / 60);
  const mins = m % 60;
  if (h > 0 && mins > 0) return `${h}h ${mins}m`;
  if (h > 0) return `${h}h`;
  return `${mins}m`;
}

function getDueBadge(dueDate: string): { text: string; overdue: boolean } {
  const due = describeDue(dueDate);
  return { text: due.text, overdue: due.tone === 'overdue' };
}

function SubtaskRow({ subtask, onToggle, onDelete, onChange }: {
  subtask: LibrarySubtask;
  onToggle: () => void;
  onDelete: () => void;
  onChange: (title: string) => void;
}) {
  return (
    <div className="flex items-start gap-2.5 group py-1 min-w-0 w-full">
      <Checkbox
        checked={subtask.completed}
        onCheckedChange={onToggle}
        className="h-3.5 w-3.5 mt-1 border-muted-foreground/30 data-[state=checked]:bg-primary/50 data-[state=checked]:border-primary/30 shrink-0"
      />
      <textarea
        ref={(el) => autosizeTextarea(el)}
        value={subtask.title}
        rows={1}
        wrap="soft"
        onChange={(e) => {
          onChange(e.target.value);
          autosizeTextarea(e.currentTarget);
        }}
        onInput={(e) => autosizeTextarea(e.currentTarget)}
        className={`block flex-1 min-w-0 w-full bg-transparent text-[13px] font-mono leading-[1.4] whitespace-pre-wrap [overflow-wrap:anywhere] focus:outline-none resize-none overflow-hidden placeholder:text-muted-foreground/25 py-1 ${
          subtask.completed ? 'text-muted-foreground/35 line-through' : 'text-foreground/75'
        }`}
        placeholder="Subtask…"
      />
      {subtask.scheduledTaskId && !subtask.completed && (
        <span className="mt-1.5 shrink-0 font-mono text-[10px] text-muted-foreground/60 px-1.5 py-0.5 rounded bg-muted/40">
          Scheduled
        </span>
      )}
      <button
        onClick={onDelete}
        className="p-0.5 mt-1 text-muted-foreground/20 hover:text-destructive opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
      >
        <X size={11} />
      </button>
    </div>
  );
}

interface LibraryDetailPaneProps {
  item: LibraryTask;
  onClose: () => void;
}

export function LibraryDetailPane({ item, onClose }: LibraryDetailPaneProps) {
  const { updateItem, deleteItem, categories, addCategory, setHiddenUntil, hideAvailable } = useLibraryStore();
  // Read live: Hide until is saved at once, apart from the debounced fields.
  const hiddenUntil = useLibraryStore((s) => s.items.find((i) => i.id === item.id)?.hiddenUntil);
  const [title, setTitle] = useState(item.title);
  const [note, setNote] = useState(item.note || '');
  const [duration, setDuration] = useState(item.defaultDuration);
  const [category, setCategory] = useState(item.category || '');
  const [icon, setIcon] = useState<string | null>(item.icon || null);
  const [isUrgent, setIsUrgent] = useState(item.isUrgent ?? false);
  const [isImportant, setIsImportant] = useState(item.isImportant ?? false);
  const [dueDate, setDueDate] = useState(item.dueDate || '');
  const [subtasks, setSubtasks] = useState<LibrarySubtask[]>(item.subtasks || []);
  const [newSubtaskText, setNewSubtaskText] = useState('');
  const [attachments, setAttachments] = useState<{ name: string; url: string; type: string }[]>(item.attachments || []);
  const [isUploading, setIsUploading] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [showCatPicker, setShowCatPicker] = useState(false);
  const [showIconPicker, setShowIconPicker] = useState(false);
  const [showDurationPicker, setShowDurationPicker] = useState(false);
  const [showDuePicker, setShowDuePicker] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const newSubtaskRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const autoSaveRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const justHydratedRef = useRef(true);
  const latestDoSaveRef = useRef<() => void>(() => {});

  const { parsed, ignored, dismissSpan, seedFromText, reparse } = useNaturalTitleMeta(
    title,
    categories,
    { allowTime: false, allowHide: hideAvailable },
  );

  const dismissKind = (kind: 'date' | 'duration' | 'tag' | 'hide') => {
    parsed.spans.filter((s) => s.kind === kind).forEach(dismissSpan);
  };

  // Reset state when item changes, flushing any pending edit for the previous item first
  useEffect(() => {
    if (autoSaveRef.current) {
      clearTimeout(autoSaveRef.current);
      autoSaveRef.current = null;
      latestDoSaveRef.current();
    }
    justHydratedRef.current = true;
    setTitle(item.title);
    setNote(item.note || '');
    setDuration(item.defaultDuration);
    setCategory(item.category || '');
    setIcon(item.icon || null);
    setIsUrgent(item.isUrgent ?? false);
    setIsImportant(item.isImportant ?? false);
    setDueDate(item.dueDate || '');
    setSubtasks(item.subtasks || []);
    setAttachments(item.attachments || []);
    setNewSubtaskText('');
    setLightboxIndex(null);
    seedFromText(item.title);
  }, [item.id]);

  useEffect(() => {
    // Skip auto-focus on touch/mobile devices so the keyboard doesn't pop
    // up and cover the edit panel as it animates in. useIsMobile relies on
    // a useEffect-driven state that's still `false` on first render, so we
    // check the viewport / pointer capability directly here.
    const isTouch =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(pointer: coarse)').matches ||
        window.innerWidth < 768);
    if (!isTouch) titleRef.current?.focus();
  }, [item.id]);
  useEffect(() => () => {
    if (autoSaveRef.current) {
      clearTimeout(autoSaveRef.current);
      autoSaveRef.current = null;
      latestDoSaveRef.current();
    }
  }, []);

  // Auto-save on changes (applying any active natural-language metadata spans)
  const doSave = (overrides?: {
    title?: string;
    duration?: number;
    category?: string;
    dueDate?: string;
  }) => {
    const rawTitle = overrides?.title ?? title;
    const live = reparse(rawTitle);
    const nextTitle = (live.title.trim() || item.title);
    const nextDuration = overrides?.duration ?? live.duration ?? duration;
    const nextCategory = overrides?.category ?? live.category ?? category;
    const nextDueDate = overrides?.dueDate !== undefined ? overrides.dueDate : (live.dueDate ?? dueDate);
    updateItem(item.id, {
      title: nextTitle,
      note,
      defaultDuration: nextDuration,
      category: nextCategory,
      isUrgent,
      isImportant,
      dueDate: nextDueDate || null,
      subtasks,
      attachments,
      icon: icon || undefined,
    });
    // After the due date, so "hide until" is held to it.
    if (live.hiddenUntil) setHiddenUntil(item.id, live.hiddenUntil);
  };
  latestDoSaveRef.current = () => doSave();

  const commitParsedTitle = (opts?: { saveNow?: boolean }) => {
    const live = reparse(title);
    if (live.spans.length === 0) {
      if (opts?.saveNow && autoSaveRef.current) {
        clearTimeout(autoSaveRef.current);
        autoSaveRef.current = null;
        doSave();
      }
      return;
    }
    const nextTitle = live.title.trim() || title;
    const nextDueDate = live.dueDate ?? dueDate;
    const nextCategory = live.category ?? category;
    const nextDuration = live.duration ?? duration;
    setTitle(nextTitle);
    if (live.dueDate) setDueDate(live.dueDate);
    if (live.category) setCategory(live.category);
    if (live.duration) setDuration(live.duration);
    if (opts?.saveNow) {
      if (autoSaveRef.current) {
        clearTimeout(autoSaveRef.current);
        autoSaveRef.current = null;
      }
      doSave({
        title: nextTitle,
        duration: nextDuration,
        category: nextCategory,
        dueDate: nextDueDate,
      });
    }
  };

  useEffect(() => {
    if (justHydratedRef.current) {
      justHydratedRef.current = false;
      return;
    }
    if (autoSaveRef.current) clearTimeout(autoSaveRef.current);
    autoSaveRef.current = setTimeout(() => {
      autoSaveRef.current = null;
      latestDoSaveRef.current();
    }, 600);
    return () => {
      if (autoSaveRef.current) clearTimeout(autoSaveRef.current);
    };
  }, [title, note, duration, category, icon, isUrgent, isImportant, dueDate, subtasks, attachments, ignored]);

  // Closing the editor must not cancel a pending edit (including a newly
  // selected tag or natural-language span) just because the autosave debounce has not elapsed yet.
  const handleClose = () => {
    if (autoSaveRef.current) {
      clearTimeout(autoSaveRef.current);
      autoSaveRef.current = null;
      doSave();
    }
    onClose();
  };

  const MAX_FILE_SIZE = 25 * 1024 * 1024;

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setIsUploading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');
      for (const file of Array.from(files)) {
        if (file.size > MAX_FILE_SIZE) {
          toast.error(`${file.name} exceeds 25MB limit`);
          continue;
        }
        const filePath = `${user.id}/library/${item.id}/${Date.now()}-${file.name}`;
        const { error } = await supabase.storage.from('task-attachments').upload(filePath, file);
        if (error) throw error;
        setAttachments(prev => [...prev, { name: file.name, url: '', type: file.type, path: filePath } as any]);
      }
    } catch (err) {
      console.error('Upload failed:', err);
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const removeAttachment = async (index: number) => {
    const att = attachments[index];
    await removeAttachmentFile(att as any);
    setAttachments(prev => prev.filter((_, i) => i !== index));
  };

  const handleDelete = () => {
    deleteItem(item.id);
    onClose();
  };

  const addSubtask = () => {
    const parts = parseSubtaskText(newSubtaskText);
    if (parts.length === 0) return;
    setSubtasks([
      ...subtasks,
      ...parts.map((title) => ({ id: crypto.randomUUID(), title, completed: false })),
    ]);
    setNewSubtaskText('');
    newSubtaskRef.current?.focus();
  };

  const handleSubtaskPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const text = e.clipboardData.getData('text');
    const ta = e.currentTarget;
    const start = ta.selectionStart ?? newSubtaskText.length;
    const end = ta.selectionEnd ?? newSubtaskText.length;
    const nextValue = newSubtaskText.slice(0, start) + text + newSubtaskText.slice(end);
    const parts = parseSubtaskText(nextValue);
    if (parts.length <= 1) return;
    e.preventDefault();
    setSubtasks([
      ...subtasks,
      ...parts.map((title) => ({ id: crypto.randomUUID(), title, completed: false })),
    ]);
    setNewSubtaskText('');
  };

  const catLabel = categories.find(c => c.value === category)?.label || (category || '');
  const dueBadge = dueDate ? getDueBadge(dueDate) : null;

  return (
    <div className="h-full flex flex-col">
      {/* Header */}
      <div className="px-5 pt-4 pb-1 flex items-center justify-between border-b border-border/30">
        <span className="text-[10px] font-mono tracking-[0.14em] text-muted-foreground/50">Details</span>
        <button
          onClick={handleClose}
          aria-label="Close library details"
          className="p-1.5 text-muted-foreground/50 hover:text-foreground transition-colors"
        >
          <X size={16} strokeWidth={1.5} />
        </button>
      </div>

      {/* Scrollable content */}
      <div className="flex-1 overflow-y-auto px-5 py-4">
        {/* Metadata chips */}
        <div className="pb-3 flex items-center gap-1.5 flex-wrap">
          <Popover open={showDurationPicker} onOpenChange={setShowDurationPicker}>
            <PopoverTrigger asChild>
              <button className="flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[10px] font-mono tracking-wide text-muted-foreground/60 hover:text-foreground bg-muted/40 hover:bg-muted/60 transition-colors">
                <Clock size={11} strokeWidth={1.5} />
                {formatDuration(duration)}
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-56 p-3 z-[10000]" align="start" onClick={(e) => e.stopPropagation()}>
              <DurationPicker duration={duration} onChange={(m) => { dismissKind('duration'); setDuration(m); }} />
            </PopoverContent>
          </Popover>

          <Popover open={showDuePicker} onOpenChange={setShowDuePicker}>
            <PopoverTrigger asChild>
              <button className={`flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[10px] font-mono tracking-wide transition-colors ${
                dueBadge?.overdue
                  ? 'text-destructive/80 bg-destructive/10'
                  : dueDate
                    ? 'text-foreground/70 bg-muted/40'
                    : 'text-muted-foreground/40 bg-muted/30 hover:bg-muted/50'
              }`}>
                <CalendarDays size={11} strokeWidth={1.5} />
                {dueBadge ? dueBadge.text : 'Due'}
              </button>
            </PopoverTrigger>
            <PopoverContent data-date-autocomplete className="w-auto p-0 z-[9999]" align="start" onClick={(e) => e.stopPropagation()} onPointerDownOutside={(e) => e.preventDefault()}>
              <CalendarPicker
                mode="single"
                selected={dueDate ? parseLocalDate(dueDate) : undefined}
                onSelect={(d) => {
                  dismissKind('date');
                  if (d) setDueDate(formatLocalDate(d));
                  else setDueDate('');
                  setTimeout(() => setShowDuePicker(false), 0);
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
                    onClick={(e) => {
                      e.stopPropagation();
                      dismissKind('date');
                      const d = new Date();
                      d.setDate(d.getDate() + opt.days);
                      setDueDate(formatLocalDate(d));
                      setTimeout(() => setShowDuePicker(false), 0);
                    }}
                    className="px-2.5 py-1 rounded-sm text-[10px] font-mono tracking-wider text-muted-foreground/60 bg-muted/30 hover:bg-muted/60 hover:text-foreground/70 transition-colors"
                  >
                    {opt.label}
                  </button>
                ))}
                {dueDate && (
                  <button onClick={(e) => { e.stopPropagation(); dismissKind('date'); setDueDate(''); setTimeout(() => setShowDuePicker(false), 0); }}
                    className="ml-auto text-[10px] font-mono text-muted-foreground/40 hover:text-destructive/60">
                    Clear
                  </button>
                )}
              </div>
            </PopoverContent>
          </Popover>

          {hideAvailable && (
            <HideUntilPicker
              hiddenUntil={hiddenUntil}
              dueDate={dueDate || null}
              onChange={(day) => { dismissKind('hide'); setHiddenUntil(item.id, day); }}
              className={(active) => `flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[10px] font-mono tracking-wide transition-colors ${
                active ? 'text-foreground/70 bg-muted/40 hover:bg-muted/60' : 'text-muted-foreground/40 bg-muted/30 hover:bg-muted/50'
              }`}
            />
          )}

          <Popover open={showCatPicker} onOpenChange={setShowCatPicker}>
            <PopoverTrigger asChild>
              <button className={`flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[10px] font-mono tracking-wide transition-colors ${
                category
                  ? 'text-foreground/70 bg-muted/40 hover:bg-muted/60'
                  : 'text-muted-foreground/40 bg-muted/30 hover:bg-muted/50'
              }`}>
                <Tag size={10} strokeWidth={1.5} />
                {catLabel || 'Tag'}
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-44 p-1 z-[10000]" align="start" onClick={(e) => e.stopPropagation()}>
              <TagPickerMenu
                value={category}
                onChange={(v) => { dismissKind('tag'); setCategory(v); }}
                onClose={() => setShowCatPicker(false)}
              />
            </PopoverContent>
          </Popover>

          {/* Icon */}
          {(() => {
            const inheritedIcon = resolveCategoryIcon(category, categories);
            const ResolvedIcon = getIconByName(icon) ?? inheritedIcon;
            return (
              <Popover open={showIconPicker} onOpenChange={setShowIconPicker}>
                <PopoverTrigger asChild>
                  <button className={`flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[10px] font-mono tracking-wide transition-colors ${
                    icon
                      ? 'text-foreground/80 bg-muted/40 hover:bg-muted/60'
                      : 'text-muted-foreground/40 bg-muted/30 hover:bg-muted/50'
                  }`}>
                    {ResolvedIcon
                      ? <ResolvedIcon size={11} strokeWidth={1.5} />
                      : <Sparkles size={10} strokeWidth={1.5} />}
                    {icon ? 'Icon' : (inheritedIcon ? 'Inherit' : 'Icon')}
                  </button>
                </PopoverTrigger>
                <PopoverContent className="p-0 z-[10000]" align="start" onClick={(e) => e.stopPropagation()}>
                  <IconPicker
                    value={icon}
                    suggestFor={`${title} ${catLabel}`}
                    clearLabel={inheritedIcon ? 'Inherit from tag' : 'No icon'}
                    onChange={(name) => setIcon(name)}
                    onClose={() => setShowIconPicker(false)}
                  />
                </PopoverContent>
              </Popover>
            );
          })()}

          <button
            onClick={() => setIsUrgent(!isUrgent)}
            className={`flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[10px] font-mono tracking-wide transition-colors ${
              isUrgent
                ? 'text-foreground/80 bg-foreground/[0.07]'
                : 'text-muted-foreground/35 bg-muted/25 hover:bg-muted/40'
            }`}
          >
            <Clock size={10} strokeWidth={1.5} />
            {isUrgent ? 'Urgent' : ''}
          </button>

          <button
            onClick={() => setIsImportant(!isImportant)}
            className={`flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[10px] font-mono tracking-wide transition-colors ${
              isImportant
                ? 'text-foreground/80 bg-foreground/[0.07]'
                : 'text-muted-foreground/35 bg-muted/25 hover:bg-muted/40'
            }`}
          >
            <AlertTriangle size={10} strokeWidth={1.5} />
            {isImportant ? 'Important' : ''}
          </button>
        </div>

        {/* Title */}
        <div className="relative">
          <input
            ref={titleRef}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitParsedTitle({ saveNow: true });
              }
            }}
            onBlur={() => commitParsedTitle({ saveNow: true })}
            placeholder="What needs doing…"
            className="paper-sheet-title-input w-full bg-transparent text-foreground leading-tight focus:outline-none placeholder:text-muted-foreground/40 mb-2"
          />
          {parsed.spans.length > 0 && (
            <div className="paper-meta-row !mb-2 items-center">
              <NaturalMetaChips spans={parsed.spans} onDismiss={dismissSpan} />
            </div>
          )}
          <TagAutocomplete
            inputValue={title}
            inputRef={titleRef as React.RefObject<HTMLInputElement>}
            onSelectTag={(cat, cleaned) => {
              dismissKind('tag');
              setTitle(cleaned);
              setCategory(cat.value);
            }}
          />
        </div>

        {/* Notes */}
        <DescriptionWithLinks
          value={note}
          onChange={setNote}
          placeholder="Add details, context, links…"
        />

        {/* Subtasks */}
        {(subtasks.length > 0 || newSubtaskText) && (
          <div className="mb-4">
            {subtasks.map((st) => (
              <SubtaskRow
                key={st.id}
                subtask={st}
                onToggle={() => setSubtasks(subtasks.map(s => s.id === st.id ? { ...s, completed: !s.completed } : s))}
                onDelete={() => setSubtasks(subtasks.filter(s => s.id !== st.id))}
                onChange={(t) => setSubtasks(subtasks.map(s => s.id === st.id ? { ...s, title: t } : s))}
              />
            ))}
          </div>
        )}
        <div className="flex items-start gap-2 mb-5 min-w-0 w-full">
          <Plus size={12} className="text-muted-foreground/25 shrink-0 mt-1.5" />
          <textarea
            ref={(el) => {
              newSubtaskRef.current = el;
              autosizeTextarea(el);
            }}
            value={newSubtaskText}
            rows={1}
            wrap="soft"
            onChange={(e) => {
              setNewSubtaskText(e.target.value);
              autosizeTextarea(e.currentTarget);
            }}
            onInput={(e) => autosizeTextarea(e.currentTarget)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); addSubtask(); } }}
            onPaste={handleSubtaskPaste}
            placeholder="Add subtask…"
            className="block flex-1 min-w-0 w-full bg-transparent text-[12px] font-mono leading-[1.4] whitespace-pre-wrap [overflow-wrap:anywhere] text-foreground/60 placeholder:text-muted-foreground/20 focus:outline-none resize-none overflow-hidden py-1"
          />
        </div>

        {/* Attachments */}
        {attachments.length > 0 && (
          <div className="mb-3">
            {attachments.some(a => a.type.startsWith('image/')) && (
              <div className="flex flex-wrap gap-2 mb-2">
                {attachments.map((att, i) => {
                  if (!att.type.startsWith('image/')) return null;
                  return (
                    <div key={i} className="relative group">
                      <AttachmentThumb att={att as any} onClick={() => setLightboxIndex(i)} />
                      <button onClick={() => removeAttachment(i)} className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-card border border-border/50 flex items-center justify-center text-muted-foreground/40 hover:text-destructive opacity-0 group-hover:opacity-100 transition-opacity">
                        <X size={8} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            {attachments.filter(a => !a.type.startsWith('image/')).map((att, i) => {
              const realIndex = attachments.indexOf(att);
              return (
                <div key={i} className="flex items-center gap-2 py-1.5 group">
                  <FileText size={11} className="text-muted-foreground/40 shrink-0" />
                  <button onClick={() => setLightboxIndex(realIndex)} className="flex-1 text-left text-[10px] font-mono text-foreground/60 hover:text-foreground truncate">
                    {att.name}
                  </button>
                  <button onClick={() => removeAttachment(realIndex)} className="p-0.5 text-muted-foreground/20 hover:text-destructive opacity-0 group-hover:opacity-100 transition-opacity">
                    <X size={10} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
        <input ref={fileInputRef} type="file" multiple className="hidden" onChange={handleFileUpload} />
        <button
          onClick={() => fileInputRef.current?.click()}
          disabled={isUploading}
          className="flex items-center gap-1.5 text-[9px] font-mono tracking-wider text-muted-foreground/30 hover:text-foreground transition-colors mb-3 disabled:opacity-50"
        >
          {isUploading ? (
            <><Upload size={10} strokeWidth={1.5} className="animate-pulse" /> Uploading…</>
          ) : (
            <><Paperclip size={10} strokeWidth={1.5} /> Add attachment</>
          )}
        </button>

        {/* Delete */}
        <div className="flex items-center pt-3 border-t border-border/20">
          <div className="flex-1" />
          <button
            onClick={handleDelete}
            className="p-2.5 rounded-md text-muted-foreground/35 hover:text-destructive transition-colors"
            title="Delete"
          >
            <Trash2 size={14} strokeWidth={1.5} />
          </button>
        </div>
      </div>

      {lightboxIndex !== null && (
        <AttachmentLightbox
          attachments={attachments}
          currentIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onNavigate={setLightboxIndex}
        />
      )}
    </div>
  );
}