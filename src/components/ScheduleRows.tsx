import { useEffect, useRef, type ReactElement } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';

/** Keep the Day list's entrance stagger. Later edits move only displaced rows. */
export function ScheduleRows({ children, stagger = false }: { children: ReactElement[]; stagger?: boolean }) {
  const reduced = useReducedMotion();
  const entering = useRef(true);
  useEffect(() => { entering.current = false; }, []);
  if (reduced) return <>{children}</>;
  const reveal = stagger && entering.current;
  return (
    <AnimatePresence mode="popLayout" initial={stagger}>
      {children.map((row, index) => (
        <motion.div
          key={row.key}
          layout="position"
          initial={reveal ? { opacity: 0, y: 8 } : { opacity: 0 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, pointerEvents: 'none', transition: { duration: 0.08 } }}
          transition={{
            ...(reveal ? { delay: index * 0.03 } : { duration: 0.16, ease: 'easeOut' }),
            layout: { duration: 0.16, ease: 'easeOut' },
          }}
        >
          {row}
        </motion.div>
      ))}
    </AnimatePresence>
  );
}
