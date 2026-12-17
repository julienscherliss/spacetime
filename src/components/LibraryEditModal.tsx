import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useLibraryStore, LibraryTask, LibrarySubtask } from '@/store/libraryStore';
import { X, Trash2, Clock, AlertTriangle, Tag, CalendarDays, EyeOff, Plus, Check, Paperclip, Upload, FileText, Sparkles, Menu } from 'lucide-react';
import { useIsMobile } from '@/hooks/use-mobile';
import { IconPicker } from '@/components/IconPicker';
import { getIconByName } from '@/lib/iconLibrary';
import { resolveCategoryIcon } from '@/lib/resolveTaskIcon';
import { AttachmentThumb } from '@/components/AttachmentThumb';
import { AttachmentLightbox } from '@/components/AttachmentLightbox';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { TagAutocomplete } from '@/components/TagAutocomplete';
import { useNaturalTitleMeta } from '@/hooks/useNaturalTitleMeta';
import { NaturalMetaChips } from '@/components/NaturalMetaChips';
import { Checkbox } from '@/components/ui/checkbox';
import { DescriptionWithLinks } from '@/components/DescriptionWithLinks';
import { autosizeTextarea } from '@/lib/autosizeTextarea';
import { describeDue } from '@/lib/dueLabel';
import { removeAttachmentFile } from '@/lib/attachmentUrl';
import { parseSubtaskText } from '@/lib/parseSubtaskText';
import { SheetSwap, TagPanel, DurationPanel, DuePanel, HideUntilPanel, PanelList, type SheetPanelName } from '@/components/SheetPanels';
import { hideUntilLabel } from '@/components/HideUntilPicker';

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

interface LibraryEditModalProps {
  item: LibraryTask;
  onClose: () => void;
}

function SubtaskRow({ subtask, onToggle, onDelete, onChange }: {
  subtask: LibrarySubtask;
  onToggle: () => void;
  onDelete: () => void;
  onChange: (title: string) => void;
}) {
  return (
    <div className="paper-subtask group">
      <Checkbox
        checked={subtask.completed}
        onCheckedChange={onToggle}
        aria-label={subtask.completed ? `Mark "${subtask.title}" not done` : `Mark "${subtask.title}" done`}
        className="paper-check"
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
        className={`paper-subtask-text ${subtask.completed ? 'is-done' : ''}`}
        placeholder="Subtask…"
      />
      <button
        onClick={onDelete}
        aria-label="Remove subtask"
        className="paper-subtask-remove opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
      >
        <X size={14} />
      </button>
    </div>
  );
}

export function LibraryEditModal({ item, onClose }: LibraryEditModalProps) {
  const { updateItem, deleteItem, categories, setHiddenUntil, hideAvailable } = useLibraryStore();
  // Read live: Hide until is saved at once, apart from the editor's debounced fields.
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
  
  const isMobile = useIsMobile();
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saved'>('idle');
  const [showIconPicker, setShowIconPicker] = useState(false);
  const [panel, setPanel] = useState<SheetPanelName | null>(null);
  const [viewport, setViewport] = useState<{ height: number; top: number } | null>(null);
  const togglePanel = (next: SheetPanelName) => { setShowIconPicker(false); setPanel(current => current === next ? null : next); };
  const closePanel = () => { setShowIconPicker(false); setPanel(null); };

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const vv = window.visualViewport;
    if (!vv) {
      return () => { document.body.style.overflow = prevOverflow; };
    }
    const refresh = () => setViewport({ height: vv.height, top: vv.offsetTop });
    refresh();
    vv.addEventListener('resize', refresh);
    vv.addEventListener('scroll', refresh);
    return () => {
      document.body.style.overflow = prevOverflow;
      vv.removeEventListener('resize', refresh);
      vv.removeEventListener('scroll', refresh);
    };
  }, []);
  const titleRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const newSubtaskRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { parsed, dismissSpan, seedFromText, reparse } = useNaturalTitleMeta(
    title,
    categories,
    { allowTime: false, allowHide: hideAvailable },
  );

  const dismissKind = (kind: 'date' | 'duration' | 'tag' | 'hide') => {
    parsed.spans.filter((s) => s.kind === kind).forEach(dismissSpan);
  };

  useEffect(() => {
    seedFromText(item.title);
  }, [item.id]);

  useEffect(() => {
    const isTouch =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(pointer: coarse)').matches ||
        window.innerWidth < 768);
    if (!isTouch) titleRef.current?.focus();
  }, []);
  useEffect(() => {
    if (noteRef.current) {
      noteRef.current.style.height = 'auto';
      noteRef.current.style.height = noteRef.current.scrollHeight + 'px';
    }
  }, [note]);
  useEffect(() => () => { if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current); }, []);

  const commitParsedTitle = () => {
    const live = reparse(title);
    if (live.spans.length === 0) return;
    if (live.title.trim()) setTitle(live.title);
    if (live.dueDate) setDueDate(live.dueDate);
    if (live.category) setCategory(live.category);
    if (live.duration) setDuration(live.duration);
    if (live.hiddenUntil) setHiddenUntil(item.id, live.hiddenUntil);
  };

  const handleSave = () => {
    // Flush any subtask text typed but never committed with Enter.
    const pending = parseSubtaskText(newSubtaskText).map((t) => ({
      id: crypto.randomUUID(),
      title: t,
      completed: false,
    }));
    const finalSubtasks = pending.length > 0 ? [...subtasks, ...pending] : subtasks;
    if (pending.length > 0) {
      setSubtasks(finalSubtasks);
      setNewSubtaskText('');
    }
    const live = reparse(title);
    const nextTitle = live.title.trim() || item.title;
    const nextDuration = live.duration ?? duration;
    const nextCategory = live.category ?? category;
    const nextDueDate = live.dueDate ?? dueDate;
    updateItem(item.id, {
      title: nextTitle,
      note,
      defaultDuration: nextDuration,
      category: nextCategory,
      isUrgent,
      isImportant,
      dueDate: nextDueDate || null,
      subtasks: finalSubtasks,
      attachments,
      icon: icon || undefined,
    });
    // After the due date, so "hide until" is held to it.
    if (live.hiddenUntil) setHiddenUntil(item.id, live.hiddenUntil);
    setSaveStatus('saved');
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = setTimeout(() => onClose(), 400);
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
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      className="paper-sheet-overlay fixed inset-0 z-[9999] flex items-center sm:items-start sm:pt-[14vh] justify-center p-2 sm:p-0"
      style={viewport ? { height: viewport.height, top: viewport.top, bottom: 'auto' } : undefined}
      onClick={handleSave}
    >
      <motion.div
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 24 }}
        transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        className="paper-sheet paper-library-editor w-full sm:max-w-[560px] max-h-[84dvh] overflow-y-auto overscroll-contain"
        style={{
          maxHeight: viewport
            ? Math.max(0, Math.min(viewport.height - 24, isMobile ? (window.innerHeight > 600 ? window.innerHeight * 0.68 : viewport.height - 24) : window.innerHeight * 0.84))
            : undefined,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* ─── Header ─── */}
        <div className="paper-sheet-head">
          <p className="paper-sheet-destination">Library</p>
          <div className="flex items-center gap-2">
            {saveStatus === 'saved' && (
              <motion.span
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="paper-sheet-destination flex items-center gap-1"
              >
                <Check size={13} /> Saved
              </motion.span>
            )}
            <button
              type="button"
              aria-label="More options"
              aria-expanded={panel === 'more'}
              title="More options"
              onClick={() => togglePanel('more')}
              className="paper-meta paper-meta-more !min-h-11 !m-0"
            >
              <Menu strokeWidth={1.5} />
            </button>
            <button
              onClick={handleSave}
              className="paper-sheet-done min-h-11"
            >
              Done
            </button>
          </div>
        </div>

        <div className="paper-sheet-body">
          {/* ─── Title ─── */}
          <div className="relative">
            <input
              ref={titleRef}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitParsedTitle();
                }
              }}
              onBlur={commitParsedTitle}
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

          {/* ─── Metadata: entered/applied attributes on mobile; full row on desktop; everything else behind burger menu ─── */}
          <div className="paper-meta-row">
            <button type="button" className="paper-meta" data-active={panel === 'duration'} aria-expanded={panel === 'duration'} aria-label="Duration" onClick={() => togglePanel('duration')}>
              <Clock strokeWidth={1.5} />{formatDuration(duration)}
            </button>
            {(!isMobile || dueDate) && (
              <button type="button" className="paper-meta" data-active={panel === 'due'} aria-expanded={panel === 'due'} data-state-tone={dueBadge?.overdue ? 'warning' : dueDate ? 'set' : 'empty'} aria-label="Due date" onClick={() => togglePanel('due')}>
                <CalendarDays strokeWidth={1.5} />{dueBadge ? dueBadge.text : 'Due'}
              </button>
            )}
            {hideAvailable && (!isMobile || hiddenUntil) && (
              <button type="button" className="paper-meta" data-active={panel === 'hide'} aria-expanded={panel === 'hide'} data-state-tone={hiddenUntil ? 'set' : 'empty'} aria-label="Hide until" onClick={() => togglePanel('hide')}>
                <EyeOff strokeWidth={1.5} />{hiddenUntil ? hideUntilLabel(hiddenUntil) : 'Hide until'}
              </button>
            )}
            {(!isMobile || category) && (
              <button type="button" className="paper-meta" data-active={panel === 'tag'} aria-expanded={panel === 'tag'} data-state-tone={category ? 'set' : 'empty'} aria-label="Tag" onClick={() => togglePanel('tag')}>
                <Tag strokeWidth={1.5} />{catLabel || 'Tag'}
              </button>
            )}
            {icon && (() => { const SetIcon = getIconByName(icon); return SetIcon ? <span className="paper-meta" data-state-tone="set" aria-label="Icon set"><SetIcon strokeWidth={1.5} /></span> : null; })()}
            {isUrgent && <span className="paper-meta" data-state-tone="set"><Clock strokeWidth={1.5} />Urgent</span>}
            {isImportant && <span className="paper-meta" data-state-tone="set"><AlertTriangle strokeWidth={1.5} />Important</span>}
            {(!isMobile || attachments.length > 0) && (
              <button type="button" className="paper-meta paper-meta-icon" data-active={panel === 'attachment'} aria-expanded={panel === 'attachment'}
                aria-label={isUploading ? 'Uploading attachment' : attachments.length ? `Attachments (${attachments.length})` : 'Attachments'} title="Attachments"
                onClick={() => togglePanel('attachment')}>
                {isUploading ? <Upload strokeWidth={1.5} className="animate-pulse" /> : <Paperclip strokeWidth={1.5} />}
                {attachments.length > 0 && attachments.length}
              </button>
            )}
          </div>

          <AnimatePresence mode="wait" initial={false}>
            {panel === 'tag' ? (
              <SheetSwap id="tag"><TagPanel value={category} onChange={(v) => { dismissKind('tag'); setCategory(v); }} onDone={closePanel} /></SheetSwap>
            ) : panel === 'duration' ? (
              <SheetSwap id="duration"><DurationPanel value={duration} onChange={(m) => { dismissKind('duration'); setDuration(m); }} onDone={closePanel} /></SheetSwap>
            ) : panel === 'due' ? (
              <SheetSwap id="due"><DuePanel value={dueDate} onChange={(d) => { dismissKind('date'); setDueDate(d); }} onDone={closePanel} /></SheetSwap>
            ) : panel === 'hide' ? (
              <SheetSwap id="hide"><HideUntilPanel value={hiddenUntil ?? ''} dueDate={dueDate} onChange={(day) => { dismissKind('hide'); setHiddenUntil(item.id, day); }} onDone={closePanel} /></SheetSwap>
            ) : panel === 'attachment' ? (
              <SheetSwap id="attachment">
                <PanelList onDone={closePanel}>
          {/* ─── Attachments ─── */}
          {attachments.length > 0 && (
            <div className="paper-panel-attachments">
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
                    <button onClick={(e) => { e.stopPropagation(); setLightboxIndex(realIndex); }} className="flex-1 text-left text-[10px] font-mono text-foreground/60 hover:text-foreground truncate">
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
                  <button type="button" className="paper-panel-option" disabled={isUploading} onClick={() => fileInputRef.current?.click()}>
                    <Paperclip strokeWidth={1.5} />{isUploading ? 'Uploading…' : attachments.length ? 'Add another file' : 'Choose a file'}
                  </button>
                </PanelList>
              </SheetSwap>
            ) : panel === 'more' ? (
              <SheetSwap id="more">
                {showIconPicker ? (
                  <PanelList onDone={() => setShowIconPicker(false)}>
                    <IconPicker
                      value={icon}
                      suggestFor={`${title} ${catLabel}`}
                      clearLabel={resolveCategoryIcon(category, categories) ? 'Inherit from tag' : 'No icon'}
                      onChange={(name) => setIcon(name)}
                      onClose={() => { setShowIconPicker(false); closePanel(); }}
                    />
                  </PanelList>
                ) : (
                  <PanelList onDone={closePanel}>
                    <button type="button" className="paper-panel-option" onClick={() => setPanel('duration')}>
                      <Clock strokeWidth={1.5} />Duration · {formatDuration(duration)}
                    </button>
                    <button type="button" className="paper-panel-option" onClick={() => setPanel('due')}>
                      <CalendarDays strokeWidth={1.5} />{dueBadge ? `Due · ${dueBadge.text}` : 'Due date'}
                    </button>
                    {hideAvailable && (
                      <button type="button" className="paper-panel-option" onClick={() => setPanel('hide')}>
                        <EyeOff strokeWidth={1.5} />{hiddenUntil ? hideUntilLabel(hiddenUntil) : 'Hide until'}
                      </button>
                    )}
                    <button type="button" className="paper-panel-option" onClick={() => setPanel('tag')}>
                      <Tag strokeWidth={1.5} />{catLabel ? `Tag · ${catLabel}` : 'Tag'}
                    </button>
                    <button type="button" className="paper-panel-option" onClick={() => setPanel('attachment')}>
                      <Paperclip strokeWidth={1.5} />{attachments.length > 0 ? `Attachments (${attachments.length})` : 'Attachments'}
                    </button>
                    <button type="button" className="paper-panel-option" onClick={() => setShowIconPicker(true)}>
                      <Sparkles strokeWidth={1.5} />{icon ? 'Change icon' : 'Choose icon'}
                    </button>
                    <button type="button" className="paper-panel-option" aria-pressed={isUrgent} onClick={() => setIsUrgent(!isUrgent)}>
                      <Clock strokeWidth={1.5} />Urgent{isUrgent && <Check strokeWidth={1.75} aria-hidden="true" />}
                    </button>
                    <button type="button" className="paper-panel-option" aria-pressed={isImportant} onClick={() => setIsImportant(!isImportant)}>
                      <AlertTriangle strokeWidth={1.5} />Important{isImportant && <Check strokeWidth={1.75} aria-hidden="true" />}
                    </button>
                    <button type="button" className="paper-panel-option is-destructive" onClick={(e) => { e.stopPropagation(); handleDelete(); }}>
                      <Trash2 strokeWidth={1.5} />Delete
                    </button>
                  </PanelList>
                )}
              </SheetSwap>
            ) : (
              <SheetSwap id="body">
          {/* ─── Subtitle / Notes (always fully visible) ─── */}
          <DescriptionWithLinks
            value={note}
            onChange={setNote}
            placeholder="Add details"
          />

          {/* ─── Subtasks ─── */}
          {(subtasks.length > 0 || newSubtaskText) && (
            <div className="paper-subtasks">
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
          <div className="paper-subtask paper-subtask-add">
            <Plus className="paper-check-plus" strokeWidth={1.5} aria-hidden="true" />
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
              placeholder="Add subtask"
              aria-label="Add subtask"
              className="paper-subtask-text"
            />
          </div>

              </SheetSwap>
            )}
          </AnimatePresence>
          <input ref={fileInputRef} type="file" multiple className="hidden" onChange={handleFileUpload} />
        </div>
      </motion.div>
      {lightboxIndex !== null && (
        <AttachmentLightbox
          attachments={attachments}
          currentIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onNavigate={setLightboxIndex}
        />
      )}
    </motion.div>
  );
}
