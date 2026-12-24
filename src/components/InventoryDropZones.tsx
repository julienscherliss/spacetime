import { taskHaptic } from '@/native/taskHaptics';
import { useEffect, useState, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useScheduledDragStore } from '@/store/scheduledDragStore';
import { useTaskStore } from '@/store/taskStore';
import { libraryFieldsFromTask } from '@/store/libraryStore';
import { useLibraryDuePrompt } from '@/components/LibraryDueDatePrompt';
import { HoldToConfirmRing } from '@/components/HoldToConfirmRing';
import { playUISound } from '@/utils/soundEngine';
import { CircleDashed } from 'lucide-react';

const HOLD_DURATION_MS = 400;
const ZONE_HEIGHT = 64;

type ZoneType = 'library' | null;

export function InventoryDropZones() {
  const dragActive = useScheduledDragStore((s) => s.active);
  const dragTaskId = useScheduledDragStore((s) => s.taskId);
  const [hoveredZone, setHoveredZone] = useState<ZoneType>(null);
  const [holdProgress, setHoldProgress] = useState(0);
  const holdStartRef = useRef<number | null>(null);
  const holdRafRef = useRef<number | null>(null);
  const committedRef = useRef(false);

  // Reset when drag ends
  useEffect(() => {
    if (!dragActive) {
      setHoveredZone(null);
      setHoldProgress(0);
      holdStartRef.current = null;
      committedRef.current = false;
      if (holdRafRef.current) cancelAnimationFrame(holdRafRef.current);
    }
  }, [dragActive]);

  // Track pointer position during drag to detect zone hover
  useEffect(() => {
    if (!dragActive) return;

    const handleMove = (e: PointerEvent) => {
      const y = e.clientY;

      let zone: ZoneType = null;
      // Top zone = library
      if (y <= ZONE_HEIGHT) {
        zone = 'library';
      }

      setHoveredZone(prev => {
        if (prev !== zone) {
          // Zone changed — reset hold
          holdStartRef.current = null;
          setHoldProgress(0);
          committedRef.current = false;
          if (holdRafRef.current) cancelAnimationFrame(holdRafRef.current);
          return zone;
        }
        return prev;
      });
    };

    window.addEventListener('pointermove', handleMove);
    return () => window.removeEventListener('pointermove', handleMove);
  }, [dragActive]);

  // Hold timer animation loop
  useEffect(() => {
    if (!dragActive || !hoveredZone || committedRef.current) return;

    holdStartRef.current = performance.now();

    const tick = () => {
      if (!holdStartRef.current || committedRef.current) return;
      const elapsed = performance.now() - holdStartRef.current;
      const progress = Math.min(1, elapsed / HOLD_DURATION_MS);
      setHoldProgress(progress);

      if (progress >= 1) {
        // Commit!
        committedRef.current = true;
        commitDrop(hoveredZone);
        return;
      }
      holdRafRef.current = requestAnimationFrame(tick);
    };

    holdRafRef.current = requestAnimationFrame(tick);
    return () => {
      if (holdRafRef.current) cancelAnimationFrame(holdRafRef.current);
    };
  }, [dragActive, hoveredZone]);

  const commitDrop = useCallback((zone: ZoneType) => {
    const state = useScheduledDragStore.getState();
    if (!state.taskId) return;

    if (zone === 'library') {
      // Move task to library — prompt for due date, anchored to library nav button.
      const task = useTaskStore.getState().tasks.find(t => t.id === state.taskId);
      if (task) {
        const libNavBtn = document.querySelector('[data-library-nav-btn]') as HTMLElement | null;
        useLibraryDuePrompt.getState().request({
          ...libraryFieldsFromTask(task),
          sourceTaskId: task.id,
          anchor: libNavBtn,
          side: 'bottom',
          align: 'end',
        });
      }
    }

    // Sound + haptic feedback
    playUISound('blip');
    taskHaptic('placed');
    
    useScheduledDragStore.getState().endDrag();
  }, []);

  if (!dragActive) return null;

  return (
    <>
      {/* Top zone — Library */}
      <AnimatePresence>
        {dragActive && (
          <motion.div
            initial={{ y: -ZONE_HEIGHT, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: -ZONE_HEIGHT, opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className={`fixed top-0 left-0 right-0 z-[90] flex items-center justify-center gap-3 transition-colors duration-150 ${
              hoveredZone === 'library'
                ? 'bg-primary/10 border-b-2 border-primary/30'
                : 'bg-background/80 border-b border-border/30 backdrop-blur-sm'
            }`}
            style={{ height: ZONE_HEIGHT }}
          >
            {hoveredZone === 'library' ? (
              <HoldToConfirmRing progress={holdProgress} size={36} strokeWidth={2.5} />
            ) : (
              <CircleDashed size={16} className="text-muted-foreground/40" />
            )}
            <span className={`text-[10px] font-mono tracking-wider uppercase ${
              hoveredZone === 'library' ? 'text-primary/70' : 'text-muted-foreground/40'
            }`}>
              {hoveredZone === 'library' 
                ? (holdProgress >= 1 ? 'SPACE' : 'HOLD TO SEND TO SPACE')
                : 'SPACE'}
            </span>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
