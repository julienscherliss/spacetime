import { useEffect, useRef, useState } from 'react';
import { motionAllowed } from '@/hooks/useScheduleMotion';

const start = 8 * 60;
const end = 14 * 60;
const sampleTime = 10 * 60 + 50;
const opening = start + 30;
const rows = [1, .81, .63, .47, .33, .21, .12];
function position(time: number) {
  return 54 + (time - start) * 672 / (end - start);
}

const points = Array.from({ length: (end - start) / 10 + 1 }, (_, i) => position(start + i * 10));

function clock(minutes: number) {
  return [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':');
}

export function TimeField() {
  const [time, setTime] = useState(sampleTime);
  const frame = useRef(0);
  const stop = () => cancelAnimationFrame(frame.current);

  useEffect(() => {
    if (!motionAllowed() || !window.requestAnimationFrame) return;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const finish = () => {
      if (!media.matches) return;
      stop();
      setTime(sampleTime);
    };
    const began = performance.now();
    function move(now: number) {
      const t = Math.max(0, Math.min(1, (now - began) / 4800));
      // One passage through the morning, ending at the preview's current time.
      setTime(opening + (sampleTime - opening) * t * t * (3 - 2 * t));
      if (t < 1) frame.current = requestAnimationFrame(move);
    }
    move(began);
    media.addEventListener('change', finish);
    return () => {
      stop();
      media.removeEventListener('change', finish);
    };
  }, []);

  const x = position(time);
  // Each column is ten minutes. Near the marker, the same increments of
  // time occupy less space and the hour labels follow the bend.
  const columns = points.map(px => {
    const distance = px - x;
    const pull = Math.exp(-((distance / 138) ** 2));
    return { cx: px - distance * .19 * pull, pull };
  });

  return (
    <div className="lp-wave lp-time-field">
      <svg aria-hidden="true" viewBox="0 0 780 460" width="780" height="460">
        <circle cx={x} cy="126" r="46" fill="var(--orange)" />
        <g textAnchor="middle" fill="var(--dim)" fontFamily="JetBrains Mono, monospace" fontSize="18">
          {columns.map(({ cx, pull }, i) => i % 6 === 0 && (
            <text key={i} x={cx} y={148 + 116 * pull}>{String(start / 60 + i / 6).padStart(2, '0')}</text>
          ))}
        </g>
        <g stroke="var(--ink)" fill="none" strokeLinecap="round">
          {rows.map((opacity, row) => (
            <path key={row} opacity={opacity} strokeWidth={6.8 - row * .48}
              d={columns.map(({ cx, pull }) => {
                const y = 177 + row * 20 + (116 - row * 7) * pull;
                return `M${cx.toFixed(2)} ${y.toFixed(2)}h0`;
              }).join(' ')}
            />
          ))}
        </g>
      </svg>
      <input type="range" min={start} max={end} step={1} value={Math.round(time)}
        aria-label="Move through the morning and afternoon" aria-valuetext={clock(Math.round(time))}
        onPointerDown={stop} onFocus={stop}
        onChange={event => { stop(); setTime(event.currentTarget.valueAsNumber); }} />
    </div>
  );
}
