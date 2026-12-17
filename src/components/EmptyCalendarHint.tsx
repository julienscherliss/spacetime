import { AnimatePresence, motion } from 'framer-motion';

interface EmptyCalendarHintProps {
  visible: boolean;
  isMobile: boolean;
  compactGutter?: boolean;
}

export function EmptyCalendarHint({
  visible,
  isMobile,
  compactGutter = false,
}: EmptyCalendarHintProps) {
  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="empty-calendar-hint"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: 'easeOut' }}
          aria-hidden
          className={`pointer-events-none select-none absolute inset-x-0 z-10 flex justify-center ${
            compactGutter ? 'pl-6 pr-3' : 'pl-[3.25rem] pr-4'
          }`}
          style={{ top: 'min(40%, 38vh)', transform: 'translateY(-50%)' }}
        >
          <p
            className="text-center text-[18px] sm:text-[19px] font-normal tracking-[-0.015em] leading-snug"
            style={{
              fontFamily: 'var(--paper-font)',
              color: 'var(--paper-dim)',
              opacity: 0.72,
            }}
          >
            {isMobile ? 'Tap anywhere to add a task' : 'Start typing or drag anywhere to add a task'}
          </p>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
