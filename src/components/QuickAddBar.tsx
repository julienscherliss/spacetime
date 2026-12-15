import { libraryTitleFields, finishLibraryCapture } from '@/lib/titleCapture';
import { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Tag, CalendarDays, X } from 'lucide-react';
import { useLibraryStore } from '@/store/libraryStore';
import { useQuickAddStore } from '@/store/quickAddStore';
import { TagAutocomplete } from '@/components/TagAutocomplete';
import { DateAutocomplete } from '@/components/DateAutocomplete';
import { useLibraryDuePrompt } from '@/components/LibraryDueDatePrompt';
import { InlineLibraryDetails, LibraryExpandButton, useInlineLibraryDraft } from '@/components/InlineLibraryDetails';
import { QuickDuePicker, getRelativeQuickDueLabel } from '@/components/LibraryPanel';
import { incrementEntryCount } from '@/hooks/useEntryHint';

export function QuickAddBar() {
  const { open, initialText, close } = useQuickAddStore();
  const categories = useLibraryStore((s) => s.categories);
  const addFromSchedule = useLibraryStore((s) => s.addFromSchedule);

  const [input, setInput] = useState('');
  const [quickDueDate, setQuickDueDate] = useState('');
  const [quickCategory, setQuickCategory] = useState('');
  const details = useInlineLibraryDraft();
  const inputRef = useRef<HTMLInputElement>(null);
  const awaitingPromptRef = useRef(false);

  // When we hand off to the date prompt we keep the bar mounted so its input
  // stays a valid popover anchor. Close the bar once the prompt resolves.
  useEffect(() => {
    if (!open) return;
    let sawPending = false;
    const unsub = useLibraryDuePrompt.subscribe((state) => {
      if (!awaitingPromptRef.current) return;
      if (state.pending) {
        sawPending = true;
      } else if (sawPending) {
        awaitingPromptRef.current = false;
        close();
      }
    });
    return () => unsub();
  }, [open, close]);

  // Sync local input with the keystroke that opened the bar.
  useEffect(() => {
    if (open) {
      setInput(initialText);
      setQuickDueDate('');
      setQuickCategory('');
      details.reset();
      awaitingPromptRef.current = false;
      // Focus and move caret to the end after the bar mounts.
      requestAnimationFrame(() => {
        if (awaitingPromptRef.current) return;
        const el = inputRef.current;
        if (el) {
          el.focus();
          const len = el.value.length;
          el.setSelectionRange(len, len);
        }
      });
    }
  }, [open, initialText]);

  const cleanTitle = (text: string) =>
    text.replace(/#\S*$/, '').replace(/@\S*$/, '').replace(/\/\/\S*$/, '').trim();

  const handleAdd = (overrides?: { dueDate?: string; category?: string; title?: string }) => {
    // Already handed off to the date prompt — let it own confirmation.
    if (awaitingPromptRef.current) return;
    const titleText = cleanTitle(overrides?.title ?? input);
    if (!titleText) return;
    const autoCategory = overrides?.category ?? quickCategory;
    const dueDate = overrides?.dueDate ?? quickDueDate;

    const fields = details.fields();
    const captured = libraryTitleFields(titleText, fields.note);
    if (dueDate || details.expanded) {
      const id = addFromSchedule({ ...fields, ...captured, category: autoCategory || undefined, dueDate: dueDate || null });
      void finishLibraryCapture(id);
      incrementEntryCount();
      close();
    } else {
      awaitingPromptRef.current = true;
      useLibraryDuePrompt.getState().request({
        ...fields,
        ...captured,
        category: autoCategory || undefined,
        onCommit: finishLibraryCapture,
        anchor: inputRef.current,
        side: 'bottom',
        align: 'start',
      });
      incrementEntryCount();
    }
  };

  return (
    <>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="paper-sheet-overlay fixed inset-0 z-[90] flex items-start justify-center pt-[18vh] px-4"
            onMouseDown={() => close()}
          >
            <motion.div
              initial={{ opacity: 0, y: -12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -12, scale: 0.98 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              onMouseDown={(e) => e.stopPropagation()}
              className="paper-sheet w-full max-w-[560px] max-h-[calc(82dvh-1rem)] overflow-y-auto overscroll-contain"
            >
              <div className="flex items-center gap-2 px-8 pt-4">
                <span className="paper-sheet-destination">Add to Library</span>
                <button onClick={() => close()} aria-label="Close quick add" className="ml-auto grid place-items-center w-11 h-11 -mr-3 text-muted-foreground hover:text-foreground transition-colors">
                  <X size={16} strokeWidth={1.5} />
                </button>
              </div>
              <div className="px-8 pb-6">
                <div className="relative flex items-center gap-2.5">
                  <div className="relative flex-1">
                    <input
                      ref={inputRef}
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !input.match(/#\S+$/) && !input.match(/@\S*$/)) handleAdd();
                        if (e.key === 'Escape') close();
                      }}
                      placeholder="Add to library…"
                      className="paper-sheet-title-input w-full bg-transparent text-foreground placeholder:text-muted-foreground/50 focus:outline-none min-h-[44px]"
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
                      {categories.find((c) => c.value === quickCategory)?.label || quickCategory}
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
                  {!details.expanded && (
                    <button type="button" onClick={() => handleAdd()} disabled={!cleanTitle(input)} aria-label="Add to Library"
                      className="paper-sheet-add shrink-0 min-h-11 px-2 disabled:opacity-40 disabled:cursor-default">
                      Add
                    </button>
                  )}
                  <LibraryExpandButton details={details} />
                  <QuickDuePicker dueDate={quickDueDate} setDueDate={setQuickDueDate} />
                </div>
                <InlineLibraryDetails details={details} canAdd={!!cleanTitle(input)} onAdd={() => handleAdd()} />
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

    </>
  );
}