/*
 * Money for client invoices, in integer minor units (cents for USD).
 *
 * Every amount is an integer of the currency's smallest unit. Hourly charges
 * are computed from integer minutes and rounded once per line, half away from
 * zero. Currencies are never summed together or converted. The database keeps
 * two decimal places (numeric(12,2)), so currencies that need more precision
 * are rejected explicitly instead of being silently rounded.
 */

export type MinorUnits = number;

export type MoneyResult = { ok: true; minor: MinorUnits } | { ok: false; error: string };

const MAX_MINOR = 9_999_999_999; // numeric(12,2): ten integer digits, two decimals.

/** Decimal places used by a currency, or null when Spacetime cannot store it. */
export function currencyDecimals(currency: string): number | null {
  const code = (currency || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return null;
  try {
    const digits = new Intl.NumberFormat('en-US', { style: 'currency', currency: code })
      .resolvedOptions().maximumFractionDigits;
    return digits <= 2 ? digits : null;
  } catch {
    return null;
  }
}

export function isSupportedCurrency(currency: string) {
  return currencyDecimals(currency) !== null;
}

function factor(currency: string) {
  const digits = currencyDecimals(currency);
  if (digits === null) throw new Error(`Unsupported currency: ${currency}`);
  return 10 ** digits;
}

/** Parse a typed amount ("750", "1,500.50"). Rejects negatives, extra precision and non-numbers. */
export function parseMoney(input: string | number, currency: string): MoneyResult {
  const digits = currencyDecimals(currency);
  if (digits === null) return { ok: false, error: `${currency || 'This currency'} is not supported for invoices.` };
  const text = typeof input === 'number' ? (Number.isFinite(input) ? String(input) : 'x') : input.trim().replace(/,/g, '');
  if (text === '') return { ok: true, minor: 0 };
  const match = /^(\d+)(?:\.(\d*))?$/.exec(text);
  if (!match) return { ok: false, error: 'Enter an amount of zero or more.' };
  const fraction = (match[2] ?? '').replace(/0+$/, '');
  if (fraction.length > digits) {
    return { ok: false, error: digits === 0 ? `${currency} amounts have no decimal places.` : `Use at most ${digits} decimal places.` };
  }
  const minor = Number(match[1]) * 10 ** digits + Number((fraction + '0'.repeat(digits)).slice(0, digits) || 0);
  if (!Number.isSafeInteger(minor) || minor > MAX_MINOR) return { ok: false, error: 'That amount is too large.' };
  return { ok: true, minor };
}

/** A stored decimal amount (from the database or legacy settings) to minor units. */
export function toMinor(amount: number, currency: string): MinorUnits {
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * factor(currency));
}

/**
 * A stored decimal amount (invoice totals, line amounts, rates) in minor
 * units for its own currency: ¥72,000 stays 72,000, $72.50 becomes 7,250.
 * Unsupported currencies keep the two-decimal reading they were saved with.
 */
export function storedToMinor(amount: number, currency: string): MinorUnits {
  const n = Number(amount) || 0;
  return isSupportedCurrency(currency) ? toMinor(n, currency) : Math.round(n * 100);
}

/** The inverse of storedToMinor, for saving a decimal amount. */
export function minorToStored(minor: MinorUnits, currency: string): number {
  return isSupportedCurrency(currency) ? fromMinor(minor, currency) : minor / 100;
}

export function fromMinor(minor: MinorUnits, currency: string): number {
  return minor / factor(currency);
}

/** Round half away from zero of numerator / denominator, all integers. */
function divRound(numerator: number, denominator: number) {
  const sign = Math.sign(numerator) * Math.sign(denominator);
  const n = Math.abs(numerator);
  const d = Math.abs(denominator);
  return sign * Math.floor((2 * n + d) / (2 * d));
}

/** Rate per hour × minutes ÷ 60, rounded once. 20 minutes at $100/h is $33.33. */
export function hourlyAmount(rateMinor: MinorUnits, minutes: number): MinorUnits {
  if (!Number.isInteger(minutes) || minutes < 0) throw new Error('Minutes must be a whole number of zero or more.');
  return divRound(rateMinor * minutes, 60);
}

/** Quantity × unit price for fixed charges. Quantity may have up to two decimals. */
export function quantityAmount(unitMinor: MinorUnits, quantity: number): MinorUnits {
  if (!Number.isFinite(quantity) || quantity < 0) throw new Error('Quantity must be zero or more.');
  const hundredths = Math.round(quantity * 100);
  return divRound(unitMinor * hundredths, 100);
}

/**
 * Split a total across parts in proportion to weights, so the parts always add
 * up to the total. Remainders go to the largest fractional shares, earliest first.
 */
export function splitMinor(total: MinorUnits, weights: number[]): MinorUnits[] {
  const sum = weights.reduce((s, w) => s + w, 0);
  if (weights.length === 0) return [];
  if (sum <= 0) return weights.map((_, i) => (i === 0 ? total : 0));
  const exact = weights.map(w => (total * w) / sum);
  const parts = exact.map(Math.floor);
  let left = total - parts.reduce((s, p) => s + p, 0);
  const order = exact.map((e, i) => ({ i, frac: e - Math.floor(e) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) parts[order[k].i]++;
  return parts;
}

/**
 * "$2,450", "$33.33": whole amounts drop their cents in the interface.
 * `{ exact: true }` always shows them (the invoice editor, which mirrors the
 * issued document).
 */
export function formatMinor(minor: MinorUnits, currency: string, opts: { exact?: boolean } = {}): string {
  const digits = currencyDecimals(currency) ?? 2;
  const shown = opts.exact || minor % 10 ** digits !== 0 ? digits : 0;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency', currency, minimumFractionDigits: shown, maximumFractionDigits: shown,
    }).format(minor / 10 ** digits);
  } catch {
    return `${currency} ${(minor / 10 ** digits).toFixed(digits)}`;
  }
}
