import { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Tag, X } from 'lucide-react';
import { useLibraryStore } from '@/store/libraryStore';
import { useQuickAddStore } from '@/store/quickAddStore';
import { TagAutocomplete } from '@/components/TagAutocomplete';
import { TagPicker } from '@/components/TagPicker';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useNaturalTitleMeta } from '@/hooks/useNaturalTitleMeta';
import { NaturalMetaChips } from '@/components/NaturalMetaChips';
import { commitQuickEntry } from '@/lib/quickEntryCommit';
import { DateAutocomplete } from '@/components/DateAutocomplete';
import { useLibraryDuePrompt } from '@/components/LibraryDueDatePrompt';
import { InlineLibraryDetails, LibraryExpandButton, useInlineLibraryDraft } from '@/components/InlineLibraryDetails';
import { QuickDuePicker, getRelativeQuickDueLabel } from '@/components/LibraryPanel';
import {
  getEntryCount,
  getNaturalEntryCount,
  hasDismissedNaturalChip,
  incrementEntryCount,
  markNaturalChipDismissed,
  recordNaturalEntryUse,
  useNaturalEntryHint,
} from '@/hooks/useEntryHint';
import { hintPlaceholder } from '@/hooks/useEntryHint';

export function QuickAddBar() {
  const { open, initialText, close } = useQuickAddStore();
  const categories = useLibraryStore((s) => s.categories);

  const [input, setInput] = useState('');
  const [quickDueDate, setQuickDueDate] = useState('');
  const [quickCategory, setQuickCategory] = useState('');
  const [tagOpen, setTagOpen] = useState(false);
  const tagName = (value: string) => (categories.find((c) => c.value === value)?.label || value).split('/').pop()!.trim();
  const details = useInlineLibraryDraft();
  const { hint: entryHint } = useNaturalEntryHint();
  const hideAvailable = useLibraryStore((s) => s.hideAvailable);
  const { parsed, dismissSpan, resetIgnored, reparse } = useNaturalTitleMeta(input, categories, { allowHide: hideAvailable });
  const [chipDismissed, setChipDismissed] = useState(() => hasDismissedNaturalChip());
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
      setChipDismissed(hasDismissedNaturalChip());
      resetIgnored();
      details.reset();
      awaitingPromptRef.current = false;
      void import('@/lib/browserTitleModel').then(m => m.warmBrowserTitleModel());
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

  const cleanTitle = (text: string) => reparse(text).title;

  const handleAdd = (overrides?: { dueDate?: string; category?: string; title?: string }) => {
    // Already handed off to the date prompt — let it own confirmation.
    if (awaitingPromptRef.current) return;
    const typed = reparse(overrides?.title ?? input);
    if (!typed.title) return;
    const autoCategory = overrides?.category ?? (quickCategory || typed.category);
    const dueDate = overrides?.dueDate ?? (quickDueDate || typed.dueDate || '');

    if (typed.spans.length > 0) recordNaturalEntryUse();
    commitQuickEntry({
      title: typed.title,
      fields: details.fields(),
      category: autoCategory,
      dueDate,
      hiddenUntil: typed.hiddenUntil,
      scheduledTime: typed.time,
      durationTouched: details.durationTouched,
      parsedDuration: typed.duration,
      expanded: details.expanded,
      anchor: inputRef.current,
      promptSide: 'bottom',
      onScheduled: () => { incrementEntryCount(); close(); },
      onLibrarySaved: () => { incrementEntryCount(); close(); },
      onDuePromptOpened: () => { awaitingPromptRef.current = true; incrementEntryCount(); },
    });
  };

  const showStarterTip = !input.trim() && !details.expanded && getEntryCount() < 5 && getNaturalEntryCount() === 0;
  const showDiscardTip = !showStarterTip && parsed.spans.length > 0 && !chipDismissed && getNaturalEntryCount() < 3;

  return (
    <>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="paper-sheet-overlay fixed inset-0 z-[90] flex items-start justify-center pt-[18vh] px-4 pb-8 overflow-y-auto overscroll-contain"
            onMouseDown={() => close()}
          >
            <motion.div
              initial={{ opacity: 0, y: -12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -12, scale: 0.98 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              onMouseDown={(e) => e.stopPropagation()}
              className="paper-sheet w-full max-w-[560px]"
            >
              <div className="paper-sheet-head">
                <span className="paper-sheet-destination">{parsed.time ? 'Schedule' : 'Add to Library'}</span>
                <button type="button" onClick={() => close()} aria-label="Close quick add" className="grid place-items-center w-11 h-11 -mr-3 text-muted-foreground hover:text-foreground transition-colors">
                  <X size={16} strokeWidth={1.5} />
                </button>
              </div>
              <div className="paper-sheet-body">
                <div className="relative">
                  <input
                    ref={inputRef}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      // While a tag is being typed its suggestions take Enter first.
                      if (e.key === 'Enter' && !input.match(/@\S*$/)) handleAdd();
                      if (e.key === 'Escape') close();
                    }}
                    aria-label="Add to library"
                    placeholder={hintPlaceholder(entryHint, 'Add to library…')}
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
                <div className="paper-meta-row !mb-0 items-center">
                  <QuickDuePicker
                    dueDate={quickDueDate}
                    setDueDate={setQuickDueDate}
                    label={quickDueDate || parsed.dueDate ? undefined : 'Due'}
                    side="bottom"
                    align="start"
                  />
                  {quickDueDate && (
                    <button
                      type="button"
                      onClick={() => setQuickDueDate('')}
                      className="paper-meta"
                      data-state-tone="set"
                      title="Clear due date"
                    >
                      {getRelativeQuickDueLabel(quickDueDate)}
                      <X strokeWidth={1.5} className="opacity-60" />
                    </button>
                  )}
                  {quickCategory && (
                    // Clicking the tag opens the picker on it (Change tag, Remove tag); it never just disappears.
                    <Popover open={tagOpen} onOpenChange={setTagOpen}>
                      <PopoverTrigger asChild>
                        <button type="button" className="paper-meta" data-state-tone="set" aria-label={`Tag: ${tagName(quickCategory)}. Change tag`}>
                          <Tag strokeWidth={1.5} />
                          {tagName(quickCategory)}
                        </button>
                      </PopoverTrigger>
                      <PopoverContent align="start" side="bottom" className="p-0 z-[100]" onOpenAutoFocus={e => e.preventDefault()}>
                        <TagPicker value={quickCategory} canOpenBilling={false} onChange={setQuickCategory} onClose={() => { setTagOpen(false); requestAnimationFrame(() => inputRef.current?.focus()); }} />
                      </PopoverContent>
                    </Popover>
                  )}
                  <NaturalMetaChips
                    spans={parsed.spans}
                    onDismiss={(span) => {
                      markNaturalChipDismissed();
                      setChipDismissed(true);
                      dismissSpan(span);
                    }}
                    hideTag={!!quickCategory}
                    hideDate={!!quickDueDate}
                    hideDuration={details.durationTouched}
                  />
                  <LibraryExpandButton details={details} />
                  {!details.expanded && (
                    <button type="button" onClick={() => handleAdd()} disabled={!parsed.title} aria-label="Add to Library"
                      className="paper-sheet-add ml-auto shrink-0 min-h-11 px-2 disabled:opacity-40 disabled:cursor-default">
                      Add
                    </button>
                  )}
                </div>
                {showStarterTip && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Dates, times, and tags work in plain English ·{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setInput('Call Dave tomorrow at 3pm for 15 minutes');
                        requestAnimationFrame(() => inputRef.current?.focus());
                      }}
                      className="underline underline-offset-4 hover:text-foreground transition-colors"
                    >
                      Try an example
                    </button>
                  </p>
                )}
                {showDiscardTip && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Tap any chip to keep those words in the title
                  </p>
                )}
                <InlineLibraryDetails details={details} canAdd={!!parsed.title} onAdd={() => handleAdd()} detectedDuration={parsed.duration} />
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

    </>
  );
}