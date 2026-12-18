import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Sunrise, X } from 'lucide-react';
import { useDayWindowPromptStore } from '@/store/dayWindowPromptStore';
import { formatDayWindowHour } from '@/lib/timelineWindow';

const PROMPT_TIMEOUT_MS = 5_000;

export function DayWindowPrompt() {
  const prompt = useDayWindowPromptStore((s) => s.prompt);
  const dismiss = useDayWindowPromptStore((s) => s.dismiss);
  const [hasFocus, setHasFocus] = useState(false);

  useEffect(() => {
    if (!prompt) {
      setHasFocus(false);
      return;
    }
    if (hasFocus) return;
    const timeout = window.setTimeout(dismiss, PROMPT_TIMEOUT_MS);
    return () => window.clearTimeout(timeout);
  }, [prompt, dismiss, hasFocus]);

  useEffect(() => {
    if (!prompt) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismiss();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [prompt, dismiss]);

  const handleOpenSettings = () => {
    dismiss();
    window.dispatchEvent(
      new CustomEvent('open-settings', {
        detail: { section: 'day-window', advanced: true },
      }),
    );
  };

  return (
    <AnimatePresence>
      {prompt && (
        <motion.div
          role="region"
          aria-label="Day window adjustment"
          onFocusCapture={() => setHasFocus(true)}
          onBlurCapture={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setHasFocus(false);
          }}
          initial={{ opacity: 0, y: 12, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 8, scale: 0.98 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-x-3 bottom-20 sm:inset-x-auto sm:bottom-5 sm:right-5 z-[65] sm:w-[340px] paper-sheet p-4 shadow-lg border border-border/60 rounded-md"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2 text-foreground">
              <Sunrise size={14} strokeWidth={1.6} className="text-primary shrink-0" />
              <span className="text-[14px] font-medium tracking-tight" style={{ fontFamily: 'var(--paper-font)' }}>
                Outside your {formatDayWindowHour(prompt.dayStartHour)} – {formatDayWindowHour(prompt.dayEndHour)} window
              </span>
            </div>
            <button
              type="button"
              onClick={dismiss}
              aria-label="Dismiss"
              className="text-muted-foreground/60 hover:text-foreground transition-colors p-0.5 -mr-1 -mt-0.5"
            >
              <X size={14} strokeWidth={1.5} />
            </button>
          </div>
          <p className="mt-1.5 text-[13px] leading-snug text-muted-foreground" style={{ fontFamily: 'var(--paper-font)' }}>
            The timeline expanded to fit this task. Would you like to change your day window?
          </p>
          <div className="mt-3 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={dismiss}
              className="px-2.5 py-1.5 rounded-sm text-[12px] text-muted-foreground hover:text-foreground hover:bg-muted/40 transition-colors"
              style={{ fontFamily: 'var(--paper-font)' }}
            >
              Not now
            </button>
            <button
              type="button"
              onClick={handleOpenSettings}
              className="px-3 py-1.5 rounded-sm text-[12px] font-medium hover:opacity-90 transition-opacity"
              style={{
                fontFamily: 'var(--paper-font)',
                background: 'var(--paper-ink)',
                color: 'var(--paper-fill)',
              }}
            >
              Change day window
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
