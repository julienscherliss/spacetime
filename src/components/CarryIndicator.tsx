import { useCarryStore } from '@/store/carryStore';
import { formatMinutes } from '@/lib/analytics';
import { X } from 'lucide-react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';

export function CarryIndicator() {
  const reduced = useReducedMotion();
  const carried = useCarryStore((s) => s.carried);

  return (
    <AnimatePresence>
      {carried && (
        <motion.div
          className="paper-carry"
          initial={{ y: reduced ? 0 : -5, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0 : 0.15, ease: 'easeOut' }}
        >
          <span className="paper-label" role="status" title={carried.title}>{carried.copySourceId ? 'Place copy of ' : ''}{carried.title}</span>
          <span className="paper-carry-duration">{formatMinutes(carried.duration)}</span>
          <button
            type="button"
            aria-label="Cancel placement"
            onClick={() => useCarryStore.getState().cancel()}
          >
            <X size={16} strokeWidth={1.5} aria-hidden />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
