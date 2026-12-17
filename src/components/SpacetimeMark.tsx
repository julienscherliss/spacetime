import React from 'react';

interface SpacetimeMarkProps {
  size?: number;
  className?: string;
}

const WAVE_ROWS = [
  { y: 47, dip: 20, opacity: 0.96, r: 2.9, halfCols: 4 },
  { y: 59, dip: 14, opacity: 0.65, r: 2.75, halfCols: 4 },
  { y: 71, dip: 8.5, opacity: 0.36, r: 2.6, halfCols: 3 },
] as const;

const WAVE_DOTS = WAVE_ROWS.flatMap((row, rowIndex) => {
  const dots: Array<{ key: string; cx: number; cy: number; r: number; opacity: number }> = [];
  for (let gx = -row.halfCols; gx <= row.halfCols; gx++) {
    const u = gx / 1.9;
    dots.push({
      key: `${rowIndex}-${gx}`,
      cx: Number((50 + gx * 9.5).toFixed(1)),
      cy: Number((row.y + row.dip * Math.exp(-(u * u))).toFixed(1)),
      r: row.r,
      opacity: row.opacity,
    });
  }
  return dots;
});

/** M2 Dotted Wave brand mark: spherical mass hovering above curved dot strata. */
export const SpacetimeMark: React.FC<SpacetimeMarkProps> = ({ size = 30, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 100 100"
    fill="none"
    className={className}
    aria-hidden="true"
  >
    {WAVE_DOTS.map((dot) => (
      <circle
        key={dot.key}
        cx={dot.cx}
        cy={dot.cy}
        r={dot.r}
        fill="currentColor"
        fillOpacity={dot.opacity}
      />
    ))}
    <circle cx={50} cy={28} r={8.2} fill="currentColor" />
  </svg>
);
