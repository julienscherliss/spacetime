type Frame = { t: number };
const ink = '#191917';
const orange = '#e85823';
const mix = (a: number, b: number, p: number) => a + (b - a) * p;
const ease = (x: number) => {
  const v = Math.min(1, Math.max(0, x));
  return v * v * (3 - 2 * v);
};

// Each strand doubles back on itself at a different spot. Pull the ends
// apart first, then let the remaining slack fall into the brand curve.
const loops = [
  // knot x, knot y, loop width, signed height, left y, right y
  [282, 197, 119, -118, 246, 171],
  [459, 222, 148, 121, 180, 264],
  [365, 266, 129, -108, 218, 235],
  [534, 192, 90, -77, 150, 293],
  [228, 282, 91, 95, 287, 233],
  [405, 169, 117, -104, 264, 184],
  [490, 284, 98, 107, 214, 319],
  [328, 291, 136, 105, 298, 254],
  [413, 262, 141, -151, 330, 202],
  [302, 211, 105, 144, 280, 275],
];
export function Untangle({ t }: Frame) {
  const rise = ease((t - .22) / .67);
  const lines = loops.map(([cx, cy, w, h, left, right], i) => {
    const p = ease((t - .1 - (i % 4) * .047) / .74);
    const edge = 183 + 15 * i;
    const low = edge + 85;
    const handle = 44 * p;
    const x = mix(cx, 390, p);
    const y = mix(cy, low, p);
    const bend = mix(w, -69, p);
    const slack = (1 - p) * h;
    const start = mix(left, edge, p);
    const end = mix(right, edge, p);
    return `M${mix(92 + i % 3 * 21, 58, p)} ${start}
      C${mix(cx - 155, 203, p)} ${start} ${x + bend - handle} ${y - 1.45 * slack - 16 * p} ${x + bend} ${y}
      C${x + bend + handle} ${y + 1.45 * slack + 16 * p} ${x - bend - handle} ${y + 1.45 * slack + 16 * p} ${x - bend} ${y}
      C${x - bend + handle} ${y - 1.45 * slack - 16 * p} ${mix(cx + 155, 577, p)} ${end} ${mix(689 - i % 4 * 16, 722, p)} ${end}`;
  });
  return (
    <>
      <circle cx="390" cy={mix(220, 143, rise)} r="90" fill={orange} />
      <path d={lines.join('')} fill="none" stroke={ink} strokeWidth="2.65" strokeLinecap="round" />
    </>
  );
}

// Start with three uneven bunches. Short, skewed segments straighten
// and slide outward to uncover the same stationary circle.
const packed = [99, 117, 122, 125, 129, 141, 190, 196, 203, 206, 210, 214, 220, 237, 247, 292, 295, 300, 307, 310, 315, 321, 336, 340, 355];
export function Unbunch({ t }: Frame) {
  const lines = packed.map((height, i) => {
    const p = ease((t - .11 - .13 * Math.abs(Math.sin(i * .63))) / .7);
    const row = (i - 12) * 14;
    const y = mix(height, 230 + row, p);
    const tilt = (1 - p) * (26 * Math.sin(5 * i) + 13 * Math.cos(i * 1.7));
    const left = mix(83 + 87 * (1 + Math.sin(i * 1.9)), 62, p);
    const right = mix(682 - 74 * (1 + Math.cos(i * 3.7)), 718, p);
    const gap = Math.sqrt(Math.max(0, 136 ** 2 - row ** 2)) * ease((t - .21 - Math.abs(row) * .001) / .59);
    return `M${left} ${y - tilt} L${420 - gap} ${y} M${420 + gap} ${y} L${right} ${y + tilt}`;
  });
  return (
    <>
      <circle cx="420" cy="230" r="95" fill={orange} />
      <path d={lines.join('')} fill="none" stroke={ink} strokeWidth="2.45" />
    </>
  );
}

// One unbroken coil. Keep the turns in order as kinks travel out from
// the center, widening into a loose elliptical spiral.
const turns = 8;
const samples = Array.from({ length: turns * 90 + 1 }, (_, i) => {
  const u = i / (turns * 90);
  const a = u * turns * Math.PI * 2;
  const r = 92 + Math.sin(2.13 * a) * 36 + Math.cos(3.1 * a) * 16 + u * 30;
  return {
    u,
    x: r * Math.cos(a) * 1.3 + 37 * Math.sin(1.3 * a),
    y: r * Math.sin(a) + 26 * Math.cos(1.63 * a),
    endX: (143 + 189 * u) * Math.cos(a),
    endY: (105 + 84 * u) * Math.sin(a),
  };
});
export function Unwind({ t }: Frame) {
  const path = samples.map(({ u, x, y, endX, endY }, i) => {
    const p = ease((t - .1 - u * .24) / .65);
    return `${i ? 'L' : 'M'}${mix(x, endX, p).toFixed(1)} ${mix(y, endY, p).toFixed(1)}`;
  });
  return (
    <g transform="translate(390 230) rotate(-15)">
      <circle r="77" fill={orange} />
      <path d={path.join('')} fill="none" stroke={ink} strokeWidth="2.55" strokeLinecap="round" strokeLinejoin="round" />
    </g>
  );
}
