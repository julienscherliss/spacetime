/*
 * Units on fixed charges: what a quantity counts ("2 Days", "3 Rounds").
 *
 * A unit is a label only. It never changes an amount: a charge is always
 * quantity × rate, whatever it is called. Tracked hourly work is separate and
 * always counts hours; these units are for charges people type in.
 *
 * Units are free text, so people teach Spacetime their own vocabulary by using
 * it. What they type is kept as typed. Only a few universal words are put in
 * the plural ("1 Day", "2 Days"); anything else is shown exactly as entered
 * ("1 Session", "2 Session"), never with a guessed "s".
 *
 * Older charges stored one of five codes (hour, day, rental, item, fee). They
 * read exactly as before. An empty unit means a plain charge: quantity 1 and no
 * unit show as just its price.
 */

/** A charge unit: free text (validated), or '' for none. Older rows hold a lowercase code. */
export type ChargeUnit = string;

/** The five codes older charges and invoice lines store. */
export const LEGACY_UNITS = ['hour', 'day', 'rental', 'item', 'fee'] as const;

/** Words whose plural is known. Anything else is shown exactly as typed. */
const INFLECTED: [string, string][] = [
  ['hour', 'hours'], ['day', 'days'], ['half day', 'half days'], ['week', 'weeks'], ['month', 'months'],
  ['item', 'items'], ['fee', 'fees'], ['rental', 'rentals'],
];

/** Offered before an account has used any units of its own. Universal, not tied to one trade. */
export const STARTER_UNITS = ['Hour', 'Day', 'Item'];

export const MAX_UNIT_LENGTH = 24;

/** Spaces collapsed, ends trimmed. */
export function cleanUnit(input: string | null | undefined) {
  return (input ?? '').replace(/\s+/g, ' ').trim();
}

/** A unit as it can be saved, or why not. '' (no unit) is valid. */
export function validateUnit(input: string | null | undefined): { unit: string } | { error: string } {
  const unit = cleanUnit(input);
  if (unit.length > MAX_UNIT_LENGTH) return { error: `Keep units under ${MAX_UNIT_LENGTH} characters.` };
  // Letters in any language, digits, spaces and a little punctuation ("Half day", "Mile", "1/2 day", "Q&A").
  if (unit && !/^[\p{L}\p{N}][\p{L}\p{N} .'’/&()-]*$/u.test(unit)) return { error: 'Use letters and numbers for units.' };
  if (unit && !/\p{L}/u.test(unit)) return { error: 'A unit needs at least one letter.' };
  return { unit };
}

const inflection = (lower: string) => INFLECTED.find(([one, many]) => one === lower || many === lower);

/**
 * One key per unit, so "Day", "day ", "Days" and the older code "day" are
 * the same suggestion and the same unit.
 */
export function unitKey(unit: string | null | undefined) {
  const lower = cleanUnit(unit).toLowerCase();
  return inflection(lower)?.[0] ?? lower;
}

/** Older codes are lowercase; in the app they read like what people type ("Days"). */
export function isLegacyUnit(unit: string | null | undefined): boolean {
  return (LEGACY_UNITS as readonly string[]).includes(unit ?? '');
}

/**
 * The unit for a quantity, keeping the casing it was typed in.
 * Known words follow the quantity; anything else is shown as entered.
 *   unitText('day', 2) → 'days'      unitText('Day', 2) → 'Days'
 *   unitText('Rounds', 1) → 'Rounds' unitText('', 1) → ''
 */
export function unitText(unit: string | null | undefined, quantity: number) {
  const clean = cleanUnit(unit);
  if (!clean) return '';
  const known = inflection(clean.toLowerCase());
  if (!known) return clean;
  const word = quantity === 1 ? known[0] : known[1];
  if (clean === clean.toLowerCase()) return word;
  if (clean === clean.toUpperCase() && clean.length > 1) return word.toUpperCase();
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/** As unitText, with older lowercase codes capitalized like typed units ("day" → "Days"). */
export function unitDisplay(unit: string | null | undefined, quantity: number) {
  const text = unitText(unit, quantity);
  return isLegacyUnit(cleanUnit(unit)) ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/**
 * A plain charge: one of it, with no unit. Older charges saved as one "fee" or
 * one "item" (the codes, not a unit someone typed) read the same.
 * Its row shows only its price; quantity and unit stay 1 and none.
 */
export function isPlainCharge(quantity: number, unit: string | null | undefined) {
  const clean = cleanUnit(unit);
  return quantity === 1 && (clean === '' || clean === 'fee' || clean === 'item');
}

export interface FlatQuantityReading {
  /** Billable quantity (1 when `hours` reflects tracked time rather than item count). */
  quantity: number;
  /** False when the stored `hours` value did not reconcile with `rate × quantity = amount`. */
  reliable: boolean;
  /** Tracked hours preserved when `hours` came from time tracking on a flat-fee project. */
  trackedHours: number | null;
}

/**
 * Distinguish a genuine item count from time tracked against a fixed-fee project.
 * Older versions stored tracked hours in `invoice_items.hours` alongside `rateType = 'flat'`
 * and the flat total in `amount` (for example 3.5 hours for a $600 flat fee).
 * Never alters the stored invoice amount; when `hours × rate` does not reconcile with
 * `amount`, the effective billable quantity is 1 rather than the tracked hours.
 */
export function reconcileFlatQuantity(it: {
  hours?: number | null;
  rate?: number | null;
  amount?: number | null;
  unit?: string | null;
}): FlatQuantityReading {
  const raw = Number(it.hours);
  if (!Number.isFinite(raw) || raw <= 0) return { quantity: 1, reliable: false, trackedHours: null };
  if (raw === 1) return { quantity: 1, reliable: true, trackedHours: null };

  // When amount is not supplied (e.g. standalone unit formatting), keep the numeric quantity as passed.
  if (it.amount === undefined || it.amount === null || !Number.isFinite(Number(it.amount))) {
    return { quantity: raw, reliable: true, trackedHours: null };
  }

  const amt = Number(it.amount);
  const hasRate = it.rate !== undefined && it.rate !== null && Number.isFinite(Number(it.rate));
  const rate = hasRate ? Number(it.rate) : null;
  const clean = cleanUnit(it.unit).toLowerCase();
  const hasItemUnit = !!clean && clean !== 'hour';

  if (rate !== null && rate > 0) {
    const expected = rate * raw;
    const tolerance = Math.max(0.02, raw * 0.015);
    if (Math.abs(expected - amt) <= tolerance) return { quantity: raw, reliable: true, trackedHours: null };
    if (Math.abs(rate - amt) <= 0.01 || !hasItemUnit) return { quantity: 1, reliable: false, trackedHours: raw };
    return { quantity: raw, reliable: true, trackedHours: null };
  }

  if (!hasItemUnit && amt > 0) return { quantity: 1, reliable: false, trackedHours: raw };
  return { quantity: raw, reliable: true, trackedHours: null };
}

export interface UnitUse { unit: string; at?: string }

/**
 * Suggestions from units this account has used, most used first, then most
 * recent; then the starter words. One entry per unit key, written the way the
 * account wrote it most often. Matching is by start of any word, case ignored.
 */
export function suggestUnits(uses: UnitUse[], query = '', limit = 6): string[] {
  const byKey = new Map<string, { count: number; last: string; spellings: Map<string, number> }>();
  for (const u of uses) {
    const clean = cleanUnit(u.unit);
    if (!clean) continue;
    const key = unitKey(clean);
    const entry = byKey.get(key) ?? { count: 0, last: '', spellings: new Map() };
    entry.count += 1;
    if ((u.at ?? '') > entry.last) entry.last = u.at ?? '';
    // Known words are offered in the singular ("Day", not "Days"); older codes read like typed units.
    const spelling = unitDisplay(clean, 1);
    entry.spellings.set(spelling, (entry.spellings.get(spelling) ?? 0) + 1);
    byKey.set(key, entry);
  }
  const ranked = [...byKey.entries()]
    .sort(([, a], [, b]) => b.count - a.count || b.last.localeCompare(a.last))
    .map(([key, e]) => ({ key, text: [...e.spellings.entries()].sort((a, b) => b[1] - a[1])[0][0] }));
  for (const s of STARTER_UNITS) if (!byKey.has(unitKey(s))) ranked.push({ key: unitKey(s), text: s });

  const q = cleanUnit(query).toLowerCase();
  const matches = (text: string) => !q || text.toLowerCase().startsWith(q) || text.toLowerCase().split(/[\s/-]+/).some(w => w.startsWith(q));
  return ranked.filter(r => matches(r.text) || (q && r.key.startsWith(q))).map(r => r.text).slice(0, limit);
}
