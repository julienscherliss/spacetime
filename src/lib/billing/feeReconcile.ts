/*
 * Legacy fees: recognize simple generated labels and recorded quantities.
 * Don't infer that unrelated charges are the same merely because prices match.
 * Ambiguous cases go through the existing owner question rather than a
 * combinatorial search or fuzzy scoring.
 */
import { quantityAmount } from './money';
import { chargeList, type EarlierInvoiceLine } from './earlier';

type Charge = ReturnType<typeof chargeList>[number];

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const generic = new Set(['', 'fee', 'project fee', 'fixed fee', 'flat fee']);

export function feeItemText(description: string, tag: string, generated?: (tag: string) => string[]): string | null {
  const text = description.trim();
  const names = [...new Set([...(generated?.(tag) ?? []), tag, tag.split('/').pop() ?? ''])]
    .filter(Boolean).sort((a, b) => b.length - a.length);
  if (names.some(name => norm(name) === norm(text))) return null;
  for (const name of names) {
    if (text.toLowerCase().startsWith(`${name.toLowerCase()} | `)) return text.slice(name.length + 3).trim();
  }
  return text;
}

export function sameFeeText(lineDesc: string, chargeDesc: string, tag: string, generated?: (tag: string) => string[]) {
  const line = norm(feeItemText(lineDesc, tag, generated) ?? '');
  const charge = norm(feeItemText(chargeDesc, tag, generated) ?? '');
  if (line === charge || (generic.has(line) && generic.has(charge))) return true;

  // Earlier generators sometimes used a project name that has since changed:
  // "Old project | Tripod" and "Tripod" are equivalent candidates within
  // the same project. Keep qualifiers when both descriptions have them.
  const bare = line.includes(' | ') ? charge : line;
  const compound = line.includes(' | ') ? line : charge;
  return !generic.has(bare) && !bare.includes(' | ') && compound.endsWith(` | ${bare}`);
}

/** Quantity supported by the recorded total, not by tracked hours on a fixed fee. */
export function matchingFeeQuantity(line: EarlierInvoiceLine, c: Charge, remaining: number): number | null {
  const qty = line.quantity ?? 1;
  if (remaining >= qty - 1e-9 && quantityAmount(c.unitMinor, qty) === line.amountMinor) return qty;
  if (line.quantityReliable === false && qty === 1 && c.quantity > 1
    && Math.abs(remaining - c.quantity) <= 1e-9
    && quantityAmount(c.unitMinor, c.quantity) === line.amountMinor) return c.quantity;
  return null;
}
