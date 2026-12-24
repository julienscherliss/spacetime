import { useEffect, useMemo } from 'react';
import { wrappedMinute, type NoonWrap } from '@/lib/timelineDrop';

// At a fitted screen edge there may be no further pixels to drag through.
// While deliberately held beyond noon, advance in visible 15-minute steps.
export function useNoonWrap() {
  const edge = useMemo(() => {
    let timer: number | undefined;
    let direction = 0;
    let extra = 0;
    let refresh: (() => void) | undefined;
    function stop() {
      window.clearTimeout(timer);
      timer = refresh = undefined;
      direction = extra = 0;
    }
    function project(wrap: NoonWrap | null | undefined, scale: number, update?: () => void) {
      if (!wrap || wrap.direction !== direction || wrap.distance < 4 || !wrap.atEdge) stop();
      if (!wrap) return null;
      const minute = wrappedMinute(wrap, scale, extra);
      if (update && wrap.atEdge && wrap.distance >= 4 && Math.abs(minute - 720) < wrap.available * 60 / scale) {
        direction = wrap.direction;
        refresh = update;
        timer ??= window.setTimeout(() => {
          timer = undefined;
          extra += 15;
          refresh?.();
        }, extra ? 350 : 500);
      }
      return minute;
    }
    return { project, stop };
  }, []);
  useEffect(() => edge.stop, [edge]);
  return edge;
}
