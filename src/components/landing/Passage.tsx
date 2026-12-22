import { useCallback, useEffect, useRef, useState } from 'react';
import { motionAllowed } from '@/hooks/useScheduleMotion';
import passage from './passage.png';

export function Passage({ still = false }: { still?: boolean }) {
  const photo = useRef<HTMLImageElement>(null);
  const frame = useRef(0);
  const [allowed, setAllowed] = useState(motionAllowed);

  const finish = useCallback(() => {
    if (frame.current) cancelAnimationFrame(frame.current);
    frame.current = 0;
    photo.current?.style.removeProperty('mask-image');
  }, []);

  useEffect(() => {
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const update = () => {
      finish();
      setAllowed(motionAllowed());
    };
    motion?.addEventListener('change', update);
    return () => {
      motion?.removeEventListener('change', update);
      finish();
    };
  }, [finish]);

  function play() {
    const img = photo.current;
    if (!img?.naturalWidth || !motionAllowed() || !window.requestAnimationFrame) return;
    finish();
    const start = performance.now();
    function expose(now: number) {
      const elapsed = now - start;
      if (elapsed >= 620) return finish();
      const fade = (delay: number, duration: number) => {
        const t = Math.max(0, Math.min(1, (elapsed - delay) / duration));
        return `rgba(0,0,0,${t * t * (3 - 2 * t)})`;
      };
      // The early exposures overlap at the hands and feet. Feather those
      // transitions and use the clear gap just before the last stride.
      img.style.maskImage = `linear-gradient(to right,
        ${fade(0, 190)} 24%, ${fade(95, 210)} 31% 37%,
        ${fade(210, 220)} 47% 62.5%, ${fade(360, 260)} 63.5%)`;
      frame.current = requestAnimationFrame(expose);
    }
    expose(start);
  }

  const animated = !still && allowed && window.requestAnimationFrame
    && window.CSS?.supports?.('mask-image', 'linear-gradient(black, transparent)');
  const image = (
    <img ref={photo} src={passage} alt="" width="1536" height="1024" onLoad={animated ? play : undefined} />
  );
  if (!animated) return <div className="lp-wave lp-passage">{image}</div>;
  return (
    <button type="button" className="lp-wave lp-passage" aria-label="Replay Passage animation" onClick={play}>
      {image}
    </button>
  );
}
