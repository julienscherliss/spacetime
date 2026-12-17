/*
 * Where an invoice's pages break.
 *
 * The PDF is a picture of the invoice at US-Letter width. Slicing it every
 * 792pt cut straight through rows and lines of text. Instead, breaks fall only
 * where nothing would be cut: between table rows, between blocks of text. A
 * project heading keeps its first line with it. An invoice that runs only a
 * little past one page is fitted onto that page (slightly smaller) instead of
 * leaving a lone footer on page 2.
 *
 * All values are CSS pixels of the 816px-wide invoice (1pt = 816 / 612 px).
 */

export const LETTER = { widthPt: 612, heightPt: 792 };
/** Space kept at the foot of every page (page numbers), and at the top of later pages. */
export const MARGIN_PT = { bottom: 36, continuedTop: 48 };
/** Fit on one page when the content is at most this much taller than the page allows. */
export const FIT_LIMIT = 1.1;

export type Interval = [top: number, bottom: number];
export interface PagePlan {
  /** Slices of the invoice, top to bottom, one per page. */
  slices: { start: number; end: number }[];
  /** Below 1 when a slightly long invoice is fitted onto one page. */
  scale: number;
}

/** Page geometry for an invoice rendered `widthPx` wide. */
export function pageGeometry(widthPx: number) {
  const pxPerPt = widthPx / LETTER.widthPt;
  const pagePx = LETTER.heightPt * pxPerPt;
  return {
    pxPerPt,
    first: pagePx - MARGIN_PT.bottom * pxPerPt,
    next: pagePx - (MARGIN_PT.bottom + MARGIN_PT.continuedTop) * pxPerPt,
  };
}

/**
 * Plans pages for content `height` tall, given the stretches that must stay
 * whole (`keep`). Pure, so it can be tested without a browser.
 */
export function planPages(height: number, keep: Interval[], geo: { first: number; next: number }): PagePlan {
  const blocks = keep.filter(([t, b]) => b > t).sort((a, b) => a[0] - b[0]);
  // The content ends with its last block, not with the template's bottom padding.
  const lastBottom = blocks.length ? Math.max(...blocks.map(b => b[1])) : height;
  const end = Math.min(height, lastBottom + 24);

  if (end <= geo.first) return { slices: [{ start: 0, end }], scale: 1 };
  if (end <= geo.first * FIT_LIMIT) return { slices: [{ start: 0, end }], scale: geo.first / end };

  const inside = (y: number) => blocks.some(([t, b]) => t < y - 0.5 && b > y + 0.5);
  const slices: PagePlan['slices'] = [];
  let start = 0;
  let first = true;
  while (start < end - 0.5) {
    const limit = start + (first ? geo.first : geo.next);
    if (limit >= end) { slices.push({ start, end }); break; }
    const candidates = [limit, ...blocks.flat()].filter(y => y > start + 1 && y <= limit && !inside(y));
    // A single block taller than a page has to be cut somewhere: at the page's end.
    const cut = candidates.length ? Math.max(...candidates) : limit;
    slices.push({ start, end: cut });
    // The next page starts at its first block, not with leftover white space;
    // after a cut through a tall block, it carries on from the cut.
    const stillInside = blocks.some(([t, b]) => t < cut - 0.5 && b > cut + 0.5);
    const next = blocks.find(([t]) => t >= cut - 0.5);
    if (!stillInside && !next) break;
    start = stillInside || !next ? cut : Math.max(cut, next[0] - 8);
    first = false;
  }
  return { slices, scale: 1 };
}

/**
 * The stretches of a rendered invoice that must not be split, relative to
 * `root`: each table row (a project heading together with its first line),
 * and each block of text outside tables (lines closer than 14px stay together,
 * so "TOTAL DUE" keeps its amount and a paragraph keeps its lines).
 */
export function measureKeepBlocks(root: HTMLElement): Interval[] {
  const top0 = root.getBoundingClientRect().top;
  const rel = (r: DOMRect): Interval => [r.top - top0, r.bottom - top0];
  const out: Interval[] = [];

  const rows = [...root.querySelectorAll('tr')];
  for (let i = 0; i < rows.length; i++) {
    const [t, b] = rel(rows[i].getBoundingClientRect());
    if (b - t < 1) continue;
    // A heading row never ends a page on its own.
    if (rows[i].hasAttribute('data-invoice-group') && rows[i + 1]) {
      out.push([t, rel(rows[i + 1].getBoundingClientRect())[1]]);
    } else {
      out.push([t, b]);
    }
  }

  const loose: Interval[] = [];
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  for (let n = walker.nextNode() as HTMLElement | null; n; n = walker.nextNode() as HTMLElement | null) {
    if (n.closest('table')) continue;
    const hasText = [...n.childNodes].some(c => c.nodeType === 3 && (c.textContent ?? '').trim() !== '');
    if (!hasText && !['IMG', 'svg', 'SVG', 'CANVAS'].includes(n.tagName)) continue;
    const r = n.getBoundingClientRect();
    if (r.height < 1 || r.width < 1) continue;
    loose.push(rel(r));
  }
  loose.sort((a, b) => a[0] - b[0]);
  for (const iv of loose) {
    const last = out.length && loose.includes(out[out.length - 1]) ? out[out.length - 1] : null;
    if (last && iv[0] - last[1] < 14) { last[1] = Math.max(last[1], iv[1]); continue; }
    out.push(iv);
  }
  return out;
}
