import { useId, useMemo, useRef, useState } from 'react';
import { useBillingStore } from '@/store/billingStore';
import { cleanUnit, isPlainCharge, suggestUnits, unitDisplay, unitKey, type UnitUse } from '@/lib/billing';

/*
 * A charge's unit: plain text you can type into, with this account's own units
 * suggested as you go. There is no list to manage: a unit used once is offered
 * next time, on any project or client of the same account.
 *
 *   Clicking it selects the text, so typing replaces it.
 *   ↑ ↓ move through suggestions; Enter or Tab confirms. Escape closes the
 *   suggestions, and a second Escape puts the unit back as it was.
 *   Suggestions are merged by unit, ignoring capitals, spaces and known plurals,
 *   so "Day", "day " and "Days" are offered once.
 *
 * Units are labels only. Tracked hourly work never comes through here.
 */

/**
 * Units this account has used on fixed charges: project charges, issued
 * invoices and saved drafts. The billing store holds only the signed-in
 * account's data and is cleared on sign-out, so suggestions never cross accounts.
 */
export function useUnitUses(): UnitUse[] {
  const settings = useBillingStore(s => s.settings);
  const invoices = useBillingStore(s => s.invoices);
  return useMemo(() => {
    const uses: UnitUse[] = [];
    // One older "fee" or "item" was a default, not a word someone chose: it is not vocabulary.
    const add = (unit: string | undefined, quantity: number, at?: string) => { if (unit && !isPlainCharge(quantity, unit)) uses.push({ unit, at }); };
    for (const s of settings) for (const it of s.flatItems) add(it.unit, it.quantity ?? 1, it.readyAt ?? undefined);
    for (const inv of invoices) {
      if (inv.status === 'void') continue;
      for (const it of inv.items) if (it.rateType === 'flat') add(it.unit, Number(it.hours), inv.issuedAt);
      for (const l of inv.draftLines ?? []) if (l.kind !== 'time') add(l.unit, l.quantity, inv.issuedAt);
    }
    return uses;
  }, [settings, invoices]);
}

export function UnitField({ value, quantity, onChange, onCommit, className = 'paper-inline', label, placeholder = 'Unit', readOnly, extra }: {
  /** The unit as stored or typed; '' for none. */
  value: string;
  /** Shown with this quantity when not being edited ("Day" → "Days"). */
  quantity: number;
  onChange: (unit: string) => void;
  /** Called with the confirmed unit when editing ends. */
  onCommit?: (unit: string) => void;
  className?: string;
  label: string;
  placeholder?: string;
  readOnly?: boolean;
  /** Units typed elsewhere on the same screen but not saved yet. */
  extra?: string[];
}) {
  const uses = useUnitUses();
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const [typed, setTyped] = useState(false);
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState(false);
  const before = useRef(value);

  const all = useMemo(() => [...uses, ...(extra ?? []).map(unit => ({ unit }))], [uses, extra]);
  /** Matches for what was typed, leaving out the same word in other capitals: what was typed wins. */
  const matchesFor = (text: string, isTyped: boolean) => suggestUnits(all, isTyped ? text : '', 7)
    .filter(s => !(isTyped && unitKey(s) === unitKey(text))).slice(0, 6);
  const suggestions = useMemo(() => matchesFor(value, typed), [all, typed, value]); // eslint-disable-line react-hooks/exhaustive-deps
  const showList = focused && open && !readOnly && suggestions.length > 0;

  /**
   * The unit as it will be kept: what was typed, tidied. A picked suggestion
   * keeps its spelling; typing your own (say, to fix its capitals) wins.
   * Suggestions are merged by unitKey, so spellings never show up twice.
   */
  const settle = (raw: string) => cleanUnit(raw);

  // Enter, Tab and a click confirm before the field blurs; the blur must not confirm again with older text.
  const done = useRef(false);
  const confirm = (raw: string) => {
    done.current = true;
    const unit = settle(raw);
    if (unit !== value) onChange(unit);
    onCommit?.(unit);
    setOpen(false);
    setTyped(false);
    setActive(-1);
    return unit;
  };

  return (
    <span className="paper-unitfield">
      <input
        ref={input}
        className={className}
        autoComplete="off"
        data-1p-ignore
        spellCheck={false}
        aria-label={label}
        placeholder={placeholder}
        readOnly={readOnly}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showList}
        aria-controls={showList ? listId : undefined}
        aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
        // At rest it reads like the rest of the row ("Days"); while editing it shows what was typed.
        value={focused ? value : unitDisplay(value, quantity)}
        onFocus={e => {
          before.current = value;
          done.current = false;
          setFocused(true);
          setOpen(true);
          setTyped(false);
          setActive(-1);
          const el = e.currentTarget;
          requestAnimationFrame(() => el.select());
        }}
        onChange={e => {
          const next = e.target.value;
          done.current = false;
          onChange(next);
          setTyped(true);
          setOpen(true);
          // A longer unit that starts with what was typed is ready to take with Enter or Tab.
          const list = matchesFor(next, true);
          setActive(cleanUnit(next) && list[0]?.toLowerCase().startsWith(cleanUnit(next).toLowerCase()) ? 0 : -1);
        }}
        onKeyDown={e => {
          if (readOnly) return;
          if (e.key === 'ArrowDown' && suggestions.length) { e.preventDefault(); setOpen(true); setActive(i => (i + 1) % suggestions.length); }
          else if (e.key === 'ArrowUp' && suggestions.length) { e.preventDefault(); setOpen(true); setActive(i => (i <= 0 ? suggestions.length - 1 : i - 1)); }
          else if (e.key === 'Enter') {
            e.preventDefault();
            confirm(showList && active >= 0 ? suggestions[active] : value);
            input.current?.blur();
          } else if (e.key === 'Tab') {
            confirm(showList && active >= 0 ? suggestions[active] : value);
          } else if (e.key === 'Escape') {
            // First Escape closes the suggestions; the next puts the unit back as it was.
            if (!showList && value === before.current) return;
            e.preventDefault(); e.stopPropagation();
            if (showList) { setOpen(false); setActive(-1); return; }
            onChange(before.current);
            done.current = true;
          }
        }}
        onBlur={() => {
          if (!done.current) confirm(value);
          setFocused(false);
        }}
      />
      {showList && (
        <ul className="paper-unitlist" id={listId} role="listbox" aria-label={`${label} suggestions`}>
          {suggestions.map((s, i) => (
            <li key={s} id={`${listId}-${i}`} role="option" aria-selected={i === active} data-active={i === active || undefined}
              // Keep focus in the field so the choice confirms like Enter.
              onMouseDown={e => e.preventDefault()}
              onClick={() => { confirm(s); input.current?.blur(); }}
              onMouseEnter={() => setActive(i)}>
              {s}
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}
