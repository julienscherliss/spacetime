import { type ComponentType, useEffect, useRef, useState } from 'react';
import { motionAllowed } from '@/hooks/useScheduleMotion';

const ink = '#191917';
const paper = '#faf9f6';
const orange = '#e85823';
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const ease = (n: number) => {
  const t = Math.min(1, Math.max(0, n));
  return t * t * (3 - 2 * t);
};
type Frame = { t: number };

// Streamlines around a circular opening. The spacing between the lines
// changes as the opening grows, while both ends stay in place.
export function MakeRoom({ t }: Frame) {
  const radius = 36 + 76 * ease(t);
  const lines = range(15).map(i => {
    const offset = 5 + 9 * i;
    const h = (offset + Math.hypot(offset, 2 * radius)) / 2;
    const spread = 42 + radius * .76 + i * 3;
    return range(81).map(k => {
      const x = (k - 40) * 8;
      const y = offset + (h - offset) * Math.exp(-((x / spread) ** 2));
      return (k === 0 ? 'M' : 'L') + x + ' ' + y.toFixed(2);
    }).join('');
  }).join('');
  return (
    <g transform="translate(390,230)">
      <circle r={radius - 18} fill={orange} />
      <g fill="none" stroke={ink} strokeWidth="2.25">
        <path d={lines} />
        <path d={lines} transform="scale(1 -1)" />
      </g>
    </g>
  );
}

// The same dip as the Spacetime mark. Each successive line feels a
// little less of the displacement, leaving air above the circle.
export function Gravity({ t }: Frame) {
  const p = ease(t);
  const r = 46 + 54 * p;
  const cy = 104 + 68 * p;
  const depth = cy + r + 26 - 166;
  const lines = range(17).map(i => {
    const base = 166 + 12 * i;
    const low = base + depth * (1 - i / 27);
    const width = 100 + 2.5 * i;
    return `M62 ${base} C${390 - width} ${base} ${390 - width} ${low} 390 ${low}
      S${390 + width} ${base} 718 ${base}`;
  });
  return (
    <>
      <circle cx="390" cy={cy} r={r} fill={orange} />
      <path d={lines.join('')} stroke={ink} strokeWidth="2.4" fill="none" />
    </>
  );
}

// Parallel paths turn together. As the circle grows, the inner paths
// move out of its way and compress against the fixed outer path.
export function Bend({ t }: Frame) {
  const p = ease(t);
  const r = 40 + 68 * p;
  const lines = range(18).map(i => {
    const arc = r + 24 + (277 - r - 24) * i / 17;
    return `M65 ${140 + arc} H428 a${arc} ${arc} 0 0 0 ${arc} -${arc} V40`;
  });
  return (
    <>
      <circle cx="428" cy="140" r={r} fill={orange} />
      <path d={lines.join('')} stroke={ink} strokeWidth="2.4" fill="none" />
    </>
  );
}

// A constant-size sun is revealed only after the horizon has opened.
export function Emergence({ t }: Frame) {
  const open = ease(t / .66);
  const rise = ease((t - .32) / .68);
  const horizon = (i: number) => {
    const edge = 181 + i * (10 + 2 * open);
    const middle = edge + 100 * open;
    return `M58 ${edge} C245 ${edge} 262 ${middle} 390 ${middle}
      S535 ${edge} 722 ${edge}`;
  };
  return (
    <>
      <clipPath id="emergence-sky"><path d={horizon(0) + ' V0 H58Z'} /></clipPath>
      <circle cx="390" cy={380 - 244 * rise} r="94" fill={orange} clipPath="url(#emergence-sky)" />
      <path d={range(13).map(horizon).join('')} fill="none" stroke={ink} strokeWidth="2.5" />
    </>
  );
}

// A round opening travels across an evenly spaced field. The sun
// stays behind it, so the reveal passes through a crescent phase.
export function Alignment({ t }: Frame) {
  const x = 210 + 234 * ease(t);
  return (
    <g transform="translate(0 230)">
      <path d={range(25).map(i => `M62 ${(i - 12) * 14}H718`).join('')}
        stroke={ink} strokeWidth="2.5" fill="none" />
      <clipPath id="alignment-window"><circle cx={x} r="136" /></clipPath>
      <g clipPath="url(#alignment-window)">
        <rect x="62" y="-170" width="656" height="340" fill={paper} />
        <circle cx="444" r="96" fill={orange} />
      </g>
    </g>
  );
}

// The bundle unfurls from left to right. The dot follows the uppermost
// curve at a constant distance along its normal, like a ball on a ramp.
export function Release({ t }: Frame) {
  const fan = ease(t / .87);
  const u = .13 + .25 * ease(t);
  const v = 1 - u;
  const x = 58 * v ** 3 + 3 * 460 * v * v * u + 3 * 511 * v * u * u + 722 * u ** 3;
  const y = 308 - 232 * fan * u * u * (3 - 2 * u);
  const dx = 3 * (402 * v * v + 102 * v * u + 211 * u * u);
  const dy = -232 * fan * 6 * u * v;
  const scale = 118 / Math.hypot(dx, dy);
  const lines = range(15).map(i => {
    const start = 308 + i * (5 + 3 * fan);
    const end = start + fan * (-232 + 16.5 * i);
    return `M58 ${start} C460 ${start} 511 ${end} 722 ${end}`;
  });
  return (
    <>
      <circle cx={x + dy * scale} cy={y - dx * scale} r="91" fill={orange} />
      <path d={lines.join('')} stroke={ink} strokeWidth="2.5" fill="none" />
    </>
  );
}

export function Daylight({ t }: Frame) {
  const phase = .08 + .49 * ease(t);
  const x = 92 + 596 * phase;
  const y = 301 - 166 * Math.sin(phase * Math.PI);
  return (
    <>
      <clipPath id="sky"><rect width="780" height="302" /></clipPath>
      <g clipPath="url(#sky)">
        {range(85).map(i => {
          const a = i / 84;
          const hour = i % 7 === 0;
          return <circle key={i} cx={92 + 596 * a} cy={301 - 166 * Math.sin(a * Math.PI)}
            r={hour ? 5.4 : 1.7} fill={a < phase ? ink : hour ? paper : ink}
            stroke={hour ? ink : 'none'} strokeWidth="1.6" opacity={a < phase ? 1 : .47} />;
        })}
        <circle cx={x} cy={y} r="74" fill={orange} />
      </g>
      <path d="M54 302H726" stroke={ink} strokeWidth="1.75" />
      <g fill={ink}>
        {range(12).map(i => {
          const width = (122 - i * 6) * (1.3 - .55 * phase);
          const shift = Math.sin(i * 2.8) * i * 1.5;
          return <ellipse key={i} cx={x + shift} cy={310 + i * 6 + i * i * .18}
            rx={width * .5} ry={2.4 - .12 * i} opacity={1 - .067 * i} />;
        })}
      </g>
    </>
  );
}

export function Orbit({ t }: Frame) {
  const angle = Math.PI * (1.08 + 1.04 * ease(t));
  const rx = 313, ry = 110;
  return (
    <g transform="translate(390 230) rotate(-19)">
      <ellipse rx={rx} ry={ry} stroke={ink} strokeWidth="1.8" fill="none" />
      {range(120).map(i => {
        const a = (i / 60) * Math.PI;
        const length = i % 10 === 0 ? 24 : i % 5 === 0 ? 14 : 7;
        return <line key={i} x1={(rx + 9) * Math.cos(a)} y1={(ry + 9) * Math.sin(a)}
          x2={(rx + 9 + length) * Math.cos(a)} y2={(ry + 9 + length) * Math.sin(a)}
          stroke={ink} strokeWidth={i % 10 === 0 ? 2.4 : 1.6} opacity={i % 10 === 0 ? 1 : .5} />;
      })}
      <circle cx={rx * Math.cos(angle)} cy={ry * Math.sin(angle)} r="18" fill={ink} />
      <circle r="135" fill={orange} />
      <path d={`M-${rx} 0 A${rx} ${ry} 0 0 0 ${rx} 0`} stroke={ink} strokeWidth="1.8" fill="none" />
    </g>
  );
}

export function SevenDays({ t }: Frame) {
  const fan = ease(t / .68);
  const lift = ease((t - .45) / .55);
  return (
    <g transform="translate(390 252)">
      {range(7).map(i => {
        const active = i === 2;
        const x = (i - 3) * (21 + 56 * fan);
        return (
          <g key={i} transform={`translate(${x} ${active ? -58 * lift : 0}) skewY(-25)`}>
            <rect x="-74" y="-117" width="148" height="234" rx="6" fill={active ? orange : paper}
              stroke={active ? orange : ink} strokeWidth="2.25" />
            <path d="M-74 -69H74" stroke={active ? paper : ink} strokeWidth="1.8" />
            <circle cx="-51" cy="-93" r="5.5" fill={active ? paper : ink} />
          </g>
        );
      })}
    </g>
  );
}

export function Artwork({ Scene, replay }: { Scene: ComponentType<Frame>; replay: number }) {
  const ref = useRef<SVGSVGElement>(null);
  const [t, setT] = useState(() =>
    typeof IntersectionObserver !== 'undefined' && typeof requestAnimationFrame === 'function' && motionAllowed() ? 0 : 1
  );
  useEffect(() => {
    if (!window.requestAnimationFrame || (!motionAllowed() && !replay)) return;
    let frame = 0;
    let began: number | undefined;
    const draw = (time: number) => {
      began ??= time;
      const progress = Math.min(1, (time - began) / 3600);
      setT(progress);
      if (progress < 1) frame = requestAnimationFrame(draw);
    };
    if (!window.IntersectionObserver) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.intersectionRatio < .45) return;
      observer.disconnect();
      frame = requestAnimationFrame(draw);
    }, { threshold: .45 });
    observer.observe(ref.current!);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [Scene, replay]);
  return (
    <svg ref={ref} className="study-art" viewBox="0 0 780 460" aria-hidden="true" width="780" height="460">
      <Scene t={t} />
    </svg>
  );
}
