import { describe, expect, it } from 'vitest';
import { FIT_LIMIT, pageGeometry, planPages, type Interval } from '@/lib/invoicePages';

/* PDF pages break between rows and blocks, never through them. */

const geo = pageGeometry(816);
const rows = (from: number, count: number, h = 60): Interval[] => Array.from({ length: count }, (_, i) => [from + i * h, from + (i + 1) * h]);
const cutsInside = (cuts: number[], keep: Interval[]) => cuts.some(c => keep.some(([t, b]) => t < c - 0.5 && b > c + 0.5));

describe('planPages', () => {
  it('keeps a short invoice on one page at full size', () => {
    const plan = planPages(1300, [[60, 120], [900, 980]], geo);
    expect(plan.slices).toHaveLength(1);
    expect(plan.scale).toBe(1);
  });

  it('ignores the template’s bottom padding', () => {
    // Content ends at 980; the 1300px node is mostly white space.
    expect(planPages(1300, [[900, 980]], geo).slices[0].end).toBeLessThanOrEqual(1004);
  });

  it('fits an invoice that is only a little too long onto one page', () => {
    const plan = planPages(1200, [[100, 140], [1000, 1060]], geo);
    expect(plan.slices).toHaveLength(1);
    expect(plan.scale).toBeLessThan(1);
    expect(plan.scale).toBeGreaterThanOrEqual(1 / FIT_LIMIT - 0.001);
  });

  it('breaks a long invoice between rows, on every page', () => {
    const keep: Interval[] = [[40, 160], ...rows(400, 45), [3200, 3290]];
    const plan = planPages(3400, keep, geo);
    expect(plan.slices.length).toBeGreaterThan(2);
    expect(cutsInside(plan.slices.map(s => s.end), keep)).toBe(false);
    for (const [i, s] of plan.slices.entries()) expect(s.end - s.start).toBeLessThanOrEqual(i === 0 ? geo.first : geo.next);
    expect(plan.slices[plan.slices.length - 1].end).toBeGreaterThanOrEqual(3290);
  });

  it('cuts a block taller than a page at the page end rather than looping', () => {
    const plan = planPages(3000, [[0, 2900]], geo);
    expect(plan.slices.length).toBeGreaterThan(1);
    expect(plan.slices[0].end).toBeCloseTo(geo.first, 0);
  });
});
