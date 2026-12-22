import { useEffect, useRef } from 'react';

// Only call after a press has been classified as a tap. Keep the row
// stationary until the second tap can no longer complete it.
export function useTaskTap(id: string, single: () => void, double?: () => void) {
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (pending.current !== null) clearTimeout(pending.current);
    pending.current = null;
  }, [id]);

  return () => {
    if (!double) return single();
    if (pending.current !== null) {
      clearTimeout(pending.current);
      pending.current = null;
      double();
      return;
    }
    pending.current = setTimeout(() => {
      pending.current = null;
      single();
    }, 250);
  };
}
