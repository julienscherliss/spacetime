import { useCallback } from 'react';

const STORAGE_KEY = 'spacetime_entry_count';
const NATURAL_COUNT_KEY = 'spacetime_natural_entry_count';
const DISMISS_SEEN_KEY = 'spacetime_natural_chip_dismissed';

const NATURAL_EXAMPLES = [
  'try "Call Dave tomorrow for 15m"',
  'try "Barn work today from 3 to 5pm"',
  'try "Send rough cut by Friday #coast"',
] as const;

function readInt(key: string): number {
  try {
    return parseInt(localStorage.getItem(key) || '0', 10) || 0;
  } catch {
    return 0;
  }
}

export function getEntryCount(): number {
  return readInt(STORAGE_KEY);
}

export function incrementEntryCount() {
  try {
    localStorage.setItem(STORAGE_KEY, String(getEntryCount() + 1));
  } catch { /* noop */ }
}

export function getNaturalEntryCount(): number {
  return readInt(NATURAL_COUNT_KEY);
}

export function recordNaturalEntryUse() {
  try {
    localStorage.setItem(NATURAL_COUNT_KEY, String(getNaturalEntryCount() + 1));
  } catch { /* noop */ }
}

export function hasDismissedNaturalChip(): boolean {
  try {
    return localStorage.getItem(DISMISS_SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

export function markNaturalChipDismissed() {
  try {
    localStorage.setItem(DISMISS_SEEN_KEY, '1');
  } catch { /* noop */ }
}

export function useEntryHint(): { hint: string; increment: () => void } {
  const count = getEntryCount();
  let hint = '';
  if (count < 30) {
    hint = '# for tags';
  } else if (count < 60) {
    hint = '@ for due date';
  } else if (count < 90) {
    hint = '// for subtags';
  }

  return { hint, increment: useCallback(incrementEntryCount, []) };
}

export function useNaturalEntryHint(): { hint: string; increment: () => void } {
  const count = getEntryCount();
  const naturalCount = getNaturalEntryCount();
  const shortcut = useEntryHint();
  const hint = count < 15 && naturalCount < 3 ? NATURAL_EXAMPLES[count % NATURAL_EXAMPLES.length] : shortcut.hint;
  return { hint, increment: shortcut.increment };
}

/** A field's placeholder: the hint on its own when there is one ("Try …", "# for tags"), else the field's name. */
export function hintPlaceholder(hint: string, fallback: string) {
  return hint ? hint.charAt(0).toUpperCase() + hint.slice(1) : fallback;
}
