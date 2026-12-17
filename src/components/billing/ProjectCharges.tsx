import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronRight, Plus, X } from 'lucide-react';
import { useBillingStore, type FlatLineItem, type TagBillingSettings } from '@/store/billingStore';
import type { Client } from '@/store/clientStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useCurrentTime } from '@/hooks/useCurrentTime';
import { useProjectSummary } from '@/hooks/useBillingData';
import { useBillingLabels } from '@/hooks/useBillingLabels';
import {
  billingMode, cleanUnit, formatMinor, fromMinor, isPlainCharge, parseMoney, projectCharges, quantityAmount, tagSlug, toMinor, uniqueTagValue, validateUnit,
} from '@/lib/billing';
import { useTagLabel } from './BillingSetup';
import { UnitField } from './UnitField';
import { useBillingNavStore } from '@/store/billingNavStore';

/*
 * A project: how it is charged, editable where it is shown. The interface
 * grows with the pricing: a $500 project is one line; a production with ten
 * charges and hourly subtags gets the full table.
 *
 * Simple (one plain charge, no hourly work, no subtags):
 *
 *   Dog Food                                      $500  ···
 *   Fixed fee · Ready to invoice
 *   ＋ Add charge                      (when opened)
 *
 *   The amount is edited where it is shown. The charge's own name ("Project
 *   fee") stays out of sight until there are other charges to tell apart.
 *
 * Itemized:
 *
 *   Fixed charges          Qty  Unit    Rate    Total
 *   Cinematography  Ready      2  Days    $750   $1,500
 *   Equipment       Upcoming                       $450
 *   Revisions       Ready      3  Rounds  $100     $300
 *   ＋ Add charge
 *
 * The project's head row carries the total (live while editing), so there is
 * no separate subtotal.
 *
 *   Hourly & included work
 *   Preproduction                              $75/h
 *   Shoot                                   Included
 *   Other time                              Included
 *
 * Qty, Unit and Rate headings appear once a charge uses them; the subtotal
 * once there are two charges; hourly work once there is a rate or a subtag.
 * Add subtag and Add hourly rate live in the project's ··· menu.
 *
 * Every value is a field that reads as plain text until hovered or focused.
 * A plain charge (one of it, no unit) shows only its price; its quantity, unit
 * and rate appear when the row is pointed at or edited. Units are free text,
 * suggested from what this account has used (see UnitField).
 * Money changes are saved explicitly: Save and Cancel appear once something
 * changes. Status (Upcoming ↔ Ready) is set straight from each charge and saved
 * at once; an invoiced charge is locked. Issued invoices keep
 * their own amounts; charges keep their ids, so nothing billed is billed again.
 * Hourly rates live on subtags (every minute has one price); "Other time" is
 * the project's own time.
 */

export interface RateRow { tag: string; name: string; settings: TagBillingSettings }

/** Subtags of a project that carry their own hourly rate for the same client. */
export function useProjectRates(project: TagBillingSettings): RateRow[] {
  const settings = useBillingStore(s => s.settings);
  const label = useTagLabel();
  const sameClient = (s: TagBillingSettings) => (project.clientId ? s.clientId === project.clientId
    : s.clientName.trim().toLowerCase() === project.clientName.trim().toLowerCase());
  return settings
    .filter(s => s.tagValue.startsWith(project.tagValue + '/') && s.billable && s.rateType === 'hourly' && sameClient(s))
    .map(s => ({ tag: s.tagValue, name: label(s.tagValue).slice(project.tagValue.split('/').length).join(' / '), settings: s }))
    .sort((a, b) => a.tag.localeCompare(b.tag));
}

/** "$2,450", "$75/h", "$2,450 + $75/h", "$2,450 + $75–90/h". */
export function projectPrice(project: TagBillingSettings, rates: RateRow[]) {
  const c = project.currency;
  const fixed = projectCharges(project).reduce((s, x) => s + quantityAmount(x.unitMinor, x.quantity), 0);
  const hourly = [...(project.rateType === 'hourly' && project.hourlyRate > 0 ? [project.hourlyRate] : []), ...rates.map(r => r.settings.hourlyRate)]
    .filter(r => r > 0).map(r => toMinor(r, c));
  const lo = Math.min(...hourly), hi = Math.max(...hourly);
  const rate = hourly.length === 0 ? '' : lo === hi ? `${formatMinor(lo, c)}/h` : `${formatMinor(lo, c)}–${formatMinor(hi, c).replace(/^[^\d]*/, '')}/h`;
  if (fixed > 0 && rate) return `${formatMinor(fixed, c)} + ${rate}`;
  if (fixed > 0) return formatMinor(fixed, c);
  return rate || (project.rateType === 'hourly' ? 'No rate yet' : 'No price yet');
}

interface ChargeDraft { key: string; id?: string; description: string; qty: string; unit: string; rate: string }
/** A row of hourly and included work. `fixedValue` marks a subtag priced some other way, shown as it is. */
interface WorkDraft { key: string; tag?: string; name: string; rate: string; fixedValue?: string; isNew?: boolean; isOwn?: boolean }
interface Draft { charges: ChargeDraft[]; work: WorkDraft[] }

const money = (n: number) => (n ? String(Math.round(n * 100) / 100) : '');

/** "$", "€", "CA$": the currency's own symbol for affixes. */
export function currencySymbol(currency: string) {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).formatToParts(0).find(x => x.type === 'currency')?.value ?? currency;
  } catch { return currency; }
}

/** A menu action a project offers (shown in its ··· menu). */
export interface ProjectAction { label: string; run: () => void }

/** A money field that reads "2,450" at rest and shows what was typed while editing. */
function MoneyField({ value, onChange, label, placeholder, className = 'paper-inline is-num', readOnly, onKeyDown }: {
  value: string; onChange: (v: string) => void; label: string; placeholder?: string; className?: string; readOnly?: boolean;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
}) {
  const [focused, setFocused] = useState(false);
  const n = Number(value.replace(/,/g, ''));
  const rest = value.trim() && Number.isFinite(n)
    ? n.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 }) : value;
  return (
    <input className={className} inputMode="decimal" autoComplete="off" data-1p-ignore aria-label={label} placeholder={placeholder} readOnly={readOnly}
      value={focused ? value : rest} onFocus={e => { setFocused(true); const el = e.currentTarget; requestAnimationFrame(() => el.select()); }}
      onBlur={() => setFocused(false)} onChange={e => onChange(e.target.value)} onKeyDown={onKeyDown} />
  );
}

export function ProjectCharges({ project, client, name, open, onToggle, onOpen, renderMenu, onMessage }: {
  project: TagBillingSettings; client: Client | null; name: string;
  open: boolean; onToggle: () => void; onOpen: () => void;
  /** The project's ··· menu, given the pricing actions to offer in it. */
  renderMenu: (actions: ProjectAction[]) => ReactNode;
  onMessage: (m: string) => void;
}) {
  const settings = useBillingStore(s => s.settings);
  const invoices = useBillingStore(s => s.invoices);
  const upsert = useBillingStore(s => s.upsertSettings);
  const remove = useBillingStore(s => s.removeSettings);
  const categories = useLibraryStore(s => s.categories);
  const addCategory = useLibraryStore(s => s.addCategory);
  const summary = useProjectSummary(project.tagValue);
  const { dateStr: today } = useCurrentTime();
  const label = useTagLabel();
  const rates = useProjectRates(project);
  const c = project.currency;
  const symbol = currencySymbol(c);
  // This build may not write billing (src/lib/billing/mode.ts): show, don't offer to change.
  const viewOnly = billingMode() === 'read-only';
  const labels = useBillingLabels();
  const root = useRef<HTMLLIElement>(null);

  // An hourly row may hold leftover items from an old type switch: never billed, never shown.
  const visibleItems = useMemo(() => (project.rateType === 'flat' ? project.flatItems : project.flatItems.filter(i => 'readyAt' in i)), [project]);
  // The same position-based id the calculation gives an older charge (projectCharges: index among the shown items).
  const idOf = (it: FlatLineItem) => it.id || `${project.id}:charge:${visibleItems.indexOf(it)}`;

  const initial = useMemo<Draft>(() => {
    const sameClient = (s: TagBillingSettings) => (project.clientId ? s.clientId === project.clientId
      : s.clientName.trim().toLowerCase() === project.clientName.trim().toLowerCase());
    const subtags = categories.filter(x => !x.archived && x.value.startsWith(project.tagValue + '/')).map(x => x.value).sort();
    return {
      charges: visibleItems.filter(i => i.description.trim() || i.amount).map(it => ({
        key: idOf(it), id: idOf(it), description: it.description, qty: String(it.quantity ?? 1),
        // One older "fee" or "item" is a plain charge; any other unit is kept as written.
        unit: isPlainCharge(it.quantity ?? 1, it.unit) ? '' : cleanUnit(it.unit), rate: money(Number(it.amount) || 0),
      })),
      work: [
        ...subtags.map(tag => {
          const own = settings.find(s => s.tagValue === tag);
          const nameOf = label(tag).slice(project.tagValue.split('/').length).join(' / ');
          if (!own) return { key: tag, tag, name: nameOf, rate: '' };
          if (own.billable && own.rateType === 'hourly' && sameClient(own)) return { key: tag, tag, name: nameOf, rate: money(own.hourlyRate) };
          return { key: tag, tag, name: nameOf, rate: '', fixedValue: !own.billable ? 'Non-billable' : !sameClient(own) ? (own.clientName || 'Another client') : 'Fixed fee' };
        }),
        { key: '__own', name: 'Other time', rate: project.rateType === 'hourly' && project.hourlyRate > 0 ? money(project.hourlyRate) : '', isOwn: true },
      ],
    };
    // label reads categories.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, settings, categories, visibleItems]);

  const [draft, setDraft] = useState<Draft>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  // Leaving Billing (or this client) with unsaved pricing asks first; see BillingOverlay.
  const setUnsaved = useBillingNavStore(s => s.setUnsaved);
  useEffect(() => { setUnsaved(name, dirty); }, [name, dirty, setUnsaved]);
  useEffect(() => () => setUnsaved(name, false), [name, setUnsaved]);
  // Changes saved elsewhere show up here, unless something is being edited.
  useEffect(() => { if (!dirty) setDraft(initial); }, [initial]); // eslint-disable-line react-hooks/exhaustive-deps
  // After a save the stores hold the new pricing: start again from it.
  const [saved, setSaved] = useState(0);
  useEffect(() => { if (saved) setDraft(initial); }, [saved]); // eslint-disable-line react-hooks/exhaustive-deps

  // Hourly work appears once there is a rate or a subtag, or when asked for from the menu.
  const [wantsHourly, setWantsHourly] = useState(false);
  const own = draft.work.find(w => w.isOwn)!;
  const subtagRows = draft.work.filter(w => !w.isOwn);
  const showWork = wantsHourly || subtagRows.length > 0 || !!own.rate.trim() || project.rateType === 'hourly';
  // Qty, Unit and Rate matter once a charge counts something (more than one, or in a unit).
  const itemized = draft.charges.some(x => !isPlainCharge(Number(x.qty), x.unit));
  // One plain charge and nothing else: the project is a single amount.
  // Rows someone asked to itemize (from a ··· menu) before entering a quantity or unit.
  const [itemizing, setItemizing] = useState<Set<string>>(() => new Set());
  const simple = !showWork && !itemized && itemizing.size === 0 && draft.charges.length <= 1;
  const compact = simple && !(open && draft.charges.length > 0);
  const single = compact ? draft.charges[0] : undefined;

  // Asking for hourly work and then closing the project without a rate leaves it as it was.
  useEffect(() => { if (!open && !dirty) setWantsHourly(false); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const [focusOwn, setFocusOwn] = useState(0);
  useEffect(() => {
    if (focusOwn) root.current?.querySelector<HTMLInputElement>('[data-own-rate]')?.focus();
  }, [focusOwn]);

  const setCharge = (key: string, patch: Partial<ChargeDraft>) => setDraft(d => ({ ...d, charges: d.charges.map(x => (x.key === key ? { ...x, ...patch } : x)) }));
  const setWork = (key: string, patch: Partial<WorkDraft>) => setDraft(d => ({ ...d, work: d.work.map(x => (x.key === key ? { ...x, ...patch } : x)) }));
  /** The single amount, edited in the head row. Typing a price on an unpriced project adds its charge. */
  const setSingleAmount = (v: string) => setDraft(d => {
    if (d.charges.length === 0) return v.trim() ? { ...d, charges: [{ key: 'new-single', description: '', qty: '1', unit: '', rate: v }] } : d;
    const [first, ...rest] = d.charges;
    if (!v.trim() && !first.id && !first.description.trim()) return { ...d, charges: rest };
    return { ...d, charges: [{ ...first, rate: v }, ...rest] };
  });

  const addCharge = () => setDraft(d => ({
    ...d,
    charges: [
      // The default charge gets a name once it has company.
      ...d.charges.map((x, i) => (i === 0 && d.charges.length === 1 && !x.description.trim() ? { ...x, description: 'Project fee' } : x)),
      { key: `new-${Date.now()}`, description: '', qty: '1', unit: '', rate: '' },
    ],
  }));

  const addSubtag = () => {
    onOpen();
    setDraft(d => ({ ...d, work: [...d.work.slice(0, -1), { key: `new-${Date.now()}`, name: '', rate: '', isNew: true }, d.work[d.work.length - 1]] }));
  };

  const actions: ProjectAction[] = viewOnly ? [] : [
    // A one-price project can still become "2 days × $750": the same choice as a row's ··· menu.
    ...(compact && single ? [{ label: 'Add quantity & unit', run: () => { onOpen(); itemize(single.key); } }] : []),
    { label: 'Add subtag', run: addSubtag },
    ...(!showWork ? [{ label: 'Add hourly rate', run: () => { onOpen(); setWantsHourly(true); setFocusOwn(n => n + 1); } }] : []),
  ];

  const isItemized = (x: ChargeDraft) => itemizing.has(x.key) || !isPlainCharge(Number(x.qty), x.unit);
  const itemize = (key: string) => setItemizing(prev => new Set(prev).add(key));
  const removeCharge = (key: string) => setDraft(d => ({ ...d, charges: d.charges.filter(y => y.key !== key) }));

  const cancel = () => { setDraft(initial); setError(null); setWantsHourly(false); setItemizing(new Set()); };

  const minorOf = (rate: string) => { const p = parseMoney(rate || '0', c); return 'error' in p ? 0 : p.minor; };
  const lineMinor = (x: ChargeDraft) => quantityAmount(minorOf(x.rate), Math.max(0, Number(x.qty) || 0));
  const total = draft.charges.reduce((s, x) => s + lineMinor(x), 0);

  /** How much of each charge issued invoices and saved drafts already claim. */
  const claimed = useMemo(() => {
    const issued = new Map<string, number>(), drafted = new Map<string, number>();
    for (const inv of invoices) {
      if (inv.status === 'void') continue;
      const into = inv.status === 'draft' ? drafted : issued;
      for (const a of inv.chargeAllocations ?? []) into.set(a.chargeId, (into.get(a.chargeId) ?? 0) + a.quantity);
    }
    return { issued, drafted };
  }, [invoices]);

  /**
   * Upcoming: agreed, not billable yet (stored as readyAt: null). Ready: counts
   * as unbilled. Invoiced: all of it billed, so the row is locked. Upcoming and Ready switch both ways,
   * except that a charge on a saved draft stays Ready until the draft lets go.
   */
  const statusOf = (id: string) => {
    const state = summary?.charges.find(ch => ch.id === id);
    if (!state) return null;
    const inDraft = (claimed.drafted.get(id) ?? 0) > 0;
    // A fee waiting on a question about an earlier invoice is neither invoiced nor ready.
    if ((state.held ?? 0) > 0 && state.remaining === 0) return { kind: 'held' as const, inDraft };
    if (state.remaining === 0 && state.waiting === 0 && state.quantity > 0 && !inDraft) return { kind: 'invoiced' as const };
    return { kind: state.ready ? 'ready' as const : 'upcoming' as const, inDraft };
  };

  const setReady = async (id: string, what: string, ready: boolean) => {
    setError(null);
    const flatItems = project.flatItems.map(it => (idOf(it) === id ? { ...it, readyAt: ready ? today : null } : it));
    const r = await upsert(project.tagValue, { flatItems });
    // The word itself is the confirmation (and Unbilled updates); a banner would push the page down.
    if ('error' in r) setError(r.error);
  };

  const save = async () => {
    setError(null);
    // Validate everything before writing anything.
    const items: FlatLineItem[] = [];
    for (const x of draft.charges) {
      if (!x.description.trim() && !x.rate.trim()) continue;
      // A project's only charge needs no name: invoices call it by the project's name.
      if (!x.description.trim() && draft.charges.length > 1) { setError('Name every charge, or remove it.'); return; }
      const what = x.description.trim() || name;
      const qty = Number(x.qty);
      if (!Number.isFinite(qty) || qty < 0) { setError(`Enter a quantity for ${what}.`); return; }
      const billed = x.id ? claimed.issued.get(x.id) ?? 0 : 0;
      if (qty < billed) { setError(`${what}: ${billed} already invoiced, so the quantity can’t be lower.`); return; }
      const unit = validateUnit(x.unit);
      if ('error' in unit) { setError(`${what}: ${unit.error}`); return; }
      const p = parseMoney(x.rate || '0', c);
      if ('error' in p) { setError(`${what}: ${p.error}`); return; }
      // Readiness comes from what is saved now (it may have changed since this draft began).
      const stored = x.id ? project.flatItems.find(it => idOf(it) === x.id) : undefined;
      // Stay undated when preserving a pre-redesign fixed fee. A deliberate
      // move to mixed hourly billing must mark the charge as explicitly configured.
      const readyAt = stored ? stored.readyAt ?? (stored.readyAt === null ? null : Number(own.rate) > 0 ? today : undefined) : null;
      // The unit is a label: kept as written, or left off. It never changes the amount.
      items.push({ ...(x.id && !x.id.includes(':charge:') ? { id: x.id } : {}), description: x.description.trim(), amount: fromMinor(p.minor, c), quantity: qty, ...(unit.unit ? { unit: unit.unit } : {}), ...(readyAt !== undefined ? { readyAt } : {}) });
    }
    const rates: { row: WorkDraft; minor: number | null }[] = [];
    for (const w of draft.work) {
      if (w.fixedValue) continue;
      if (w.isNew && !w.name.trim()) continue;
      if (!w.rate.trim()) { rates.push({ row: w, minor: null }); continue; }
      const p = parseMoney(w.rate, c);
      if ('error' in p) { setError(`${w.name || 'Rate'}: ${p.error}`); return; }
      rates.push({ row: w, minor: p.minor > 0 ? p.minor : null });
    }

    setBusy(true);
    try {
      const own = rates.find(r => r.row.isOwn);
      const r = await upsert(project.tagValue, {
        flatItems: items,
        rateType: own?.minor ? 'hourly' : 'flat',
        hourlyRate: own?.minor ? fromMinor(own.minor, c) : 0,
      });
      if ('error' in r) throw new Error(r.error);
      const projectLabel = categories.find(x => x.value === project.tagValue)?.label ?? name;
      const taken: string[] = [];
      for (const { row, minor } of rates) {
        if (row.isOwn) continue;
        const before = initial.work.find(w => w.key === row.key);
        if (!row.isNew && before && before.rate === row.rate) continue;
        const rateSettings: Partial<TagBillingSettings> = {
          billable: true, parentOnly: false, rateType: 'hourly', hourlyRate: minor ? fromMinor(minor, c) : 0, flatItems: [],
          clientId: project.clientId, clientName: project.clientName || client?.name || '', currency: c,
        };
        if (row.isNew) {
          // A new subtag: settings first, then the tag, so a failed save leaves nothing half-made.
          const value = uniqueTagValue(`${project.tagValue}/${tagSlug(row.name)}`, [...categories, ...taken.map(t => ({ value: t, label: t }))], settings);
          taken.push(value);
          if (minor) { const s = await upsert(value, rateSettings); if ('error' in s) throw new Error(s.error); }
          addCategory(`${projectLabel} / ${row.name.trim()}`, value);
        } else if (minor) {
          const s = await upsert(row.tag!, rateSettings); if ('error' in s) throw new Error(s.error);
        } else if (settings.some(s => s.tagValue === row.tag)) {
          // No rate: its time is included in the project again.
          const s = await remove(row.tag!); if ('error' in s) throw new Error(s.error);
        }
      }
      setSaved(n => n + 1);
      setWantsHourly(false);
      setItemizing(new Set());
      onMessage(`${name} pricing saved.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Pricing was not saved. Try again.');
    } finally {
      setBusy(false);
    }
  };

  /** Upcoming ↔ Ready, or Invoiced. `long` spells it out for the one-line view. */
  const statusControl = (x: ChargeDraft, long = false) => {
    const status = x.id ? statusOf(x.id) : null;
    if (!status) return null;
    // On its own, the default charge is just the project ("Dog Food is ready…", not "Project fee…").
    const what = long ? name : x.description || name;
    if (status.kind === 'invoiced') return <span className="paper-pricing-status" data-state="invoiced">Invoiced</span>;
    if (status.kind === 'held') return <span className="paper-pricing-status" data-state="upcoming">May be on an earlier invoice</span>;
    // View-only builds show the status without offering to change it.
    if (viewOnly) return <span className="paper-pricing-status" data-state={status.kind}>{status.kind === 'ready' ? (long ? 'Ready to invoice' : 'Ready') : 'Upcoming'}</span>;
    const word = status.kind === 'ready' ? (long ? 'Ready to invoice' : 'Ready') : 'Upcoming';
    return (
      <button type="button" className="paper-pricing-status" data-state={status.kind}
        disabled={status.kind === 'ready' && status.inDraft}
        title={status.kind === 'ready' && status.inDraft ? 'On a saved draft invoice' : undefined}
        aria-label={status.kind === 'ready' ? `${what}: Ready to invoice. Change to Upcoming` : `${what}: Upcoming. Change to Ready to invoice`}
        onClick={() => void setReady(x.id!, what, status.kind !== 'ready')}>
        {word}
      </button>
    );
  };

  // While open, the head row follows the edits: it is the total for the table below.
  const livePrice = (() => {
    const hourly = [own, ...subtagRows].map(w => (w.fixedValue ? 0 : minorOf(w.rate))).filter(m => m > 0);
    const lo = Math.min(...hourly), hi = Math.max(...hourly);
    const rate = hourly.length === 0 ? '' : lo === hi ? `${formatMinor(lo, c)}/h` : `${formatMinor(lo, c)}–${formatMinor(hi, c).replace(/^[^\d]*/, '')}/h`;
    if (total > 0 && rate) return `${formatMinor(total, c)} + ${rate}`;
    return total > 0 ? formatMinor(total, c) : rate || 'No price yet';
  })();

  const singleLocked = single?.id ? statusOf(single.id)?.kind === 'invoiced' : false;

  return (
    <li className="paper-project" data-open={open || undefined} data-project-tag={project.tagValue} data-simple={compact || undefined} ref={root}>
      <div className="paper-project-head">
        <button type="button" className="paper-project-row" aria-expanded={open} onClick={onToggle}>
          <ChevronRight size={15} strokeWidth={1.5} aria-hidden className="paper-project-chevron" />
          <span>{name}</span>
        </button>
        {compact ? (
          // One amount: edited right here.
          <span className="paper-project-price is-edit" data-empty={!single?.rate.trim() || undefined}>
            <span aria-hidden className="paper-pricing-affix">{symbol}</span>
            <MoneyField label={`${name} price`} placeholder="Set price" value={single?.rate ?? ''} readOnly={singleLocked || viewOnly} onChange={setSingleAmount}
              // Enter saves (still an explicit choice); Escape puts the amount back.
              onKeyDown={e => { if (e.key === 'Enter' && dirty) { e.preventDefault(); void save(); } else if (e.key === 'Escape' && dirty) { e.preventDefault(); e.stopPropagation(); cancel(); } }} />
          </span>
        ) : (
          <button type="button" className="paper-project-price paper-num" onClick={onToggle} tabIndex={-1}>{open ? livePrice : projectPrice(project, rates)}</button>
        )}
        {renderMenu(actions)}
      </div>

      {compact && (
        <p className="paper-project-sub">
          {(() => {
            // A status that can't be told (no summary for this project) leaves just "Fixed fee", never a dangling separator.
            const status = single?.id ? statusControl(single, true) : null;
            return status ? <>Fixed fee · {status}</> : single?.rate.trim() ? 'Fixed fee' : 'No price yet';
          })()}
        </p>
      )}

      {open && compact && (
        <div className="paper-project-body">
          {!viewOnly && (
            <button type="button" className="paper-quiet-button paper-project-add" onClick={addCharge}>
              <Plus size={14} strokeWidth={1.5} aria-hidden /> Add charge
            </button>
          )}
        </div>
      )}

      {open && !compact && (
        <div className="paper-project-body">
          <div className="paper-pricing" data-dirty={dirty || undefined}>
            {/*
              A table: Charge · Status · Qty · Unit · Rate · Amount, every column in
              its place on every row. A one-off charge leaves Qty, Unit and Rate
              blank (a faint hint on hover) and its amount is typed straight in;
              typing a quantity, unit or rate itemizes that row, and its amount
              becomes Qty × Rate. Nothing moves when a field takes focus.
            */}
            <div className="paper-charges" role="table" aria-label={`${name} fixed charges`}>
              {draft.charges.length > 0 && (
                <div className="paper-charge-head" role="row">
                  <span role="columnheader">{showWork ? 'Fixed charges' : 'Charge'}</span>
                  <span role="columnheader" className="paper-charge-status">Status</span>
                  <span role="columnheader" className="is-num">Qty</span>
                  <span role="columnheader">Unit</span>
                  <span role="columnheader" className="is-num">Rate</span>
                  <span role="columnheader" className="is-num">Amount</span>
                </div>
              )}
              {draft.charges.map(x => {
                const status = x.id ? statusOf(x.id) : null;
                const locked = status?.kind === 'invoiced';
                const qty = Number(x.qty);
                const what = x.description || 'Charge';
                const itemized = isItemized(x);
                return (
                  <div key={x.key} className="paper-charge-row" role="row" data-itemized={itemized || undefined} data-locked={locked || undefined}
                    title={locked ? 'Already invoiced. Invoiced charges can’t be changed here.' : undefined}>
                    <input role="cell" className="paper-inline paper-charge-name" autoComplete="off" data-1p-ignore aria-label="Charge" placeholder={x.id && draft.charges.length === 1 ? 'Project fee' : 'New charge'}
                      data-empty={!x.description || undefined} readOnly={locked || viewOnly}
                      // Shown, not edited: a generated "Affirma | Tripod" reads as Tripod under Affirma. Typed text is unchanged.
                      value={viewOnly || locked ? labels.line(x.description, project.tagValue) : x.description}
                      onChange={e => setCharge(x.key, { description: e.target.value })} autoFocus={!x.id && !x.description} />
                    <span role="cell" className="paper-charge-status">{statusControl(x)}</span>
                    {/* Blank on a one-off charge; a number here itemizes the row. */}
                    <span role="cell" className="paper-charge-qty">
                      <input className="paper-inline is-num" inputMode="decimal" aria-label={`${what} quantity`} placeholder="Qty" readOnly={locked || viewOnly}
                        value={itemized ? x.qty : ''} onChange={e => { itemize(x.key); setCharge(x.key, { qty: e.target.value }); }} />
                    </span>
                    <span role="cell" className="paper-charge-unit">
                      <UnitField className="paper-inline is-unit" label={`${what} unit`} placeholder="Unit" value={x.unit} quantity={Number.isFinite(qty) ? qty : 1} readOnly={locked || viewOnly}
                        extra={draft.charges.filter(y => y.key !== x.key).map(y => y.unit).filter(Boolean)}
                        onChange={unit => { if (unit.trim()) itemize(x.key); setCharge(x.key, { unit }); }} />
                    </span>
                    <span role="cell" className="paper-charge-rate paper-pricing-money" data-empty={!itemized || !x.rate.trim() || undefined}>
                      {itemized && <span aria-hidden className="paper-pricing-affix">{symbol}</span>}
                      <MoneyField label={`${what} rate per unit`} placeholder="Rate" readOnly={locked || viewOnly} value={itemized ? x.rate : ''}
                        onChange={v => { itemize(x.key); setCharge(x.key, { rate: v }); }} />
                    </span>
                    {itemized ? (
                      <span role="cell" className="paper-charge-amount paper-num">{formatMinor(lineMinor(x), c)}</span>
                    ) : (
                      // A one-off charge: its amount is its price, typed right here.
                      <span role="cell" className="paper-charge-amount paper-pricing-money" data-empty={!x.rate.trim() || undefined}>
                        <span aria-hidden className="paper-pricing-affix">{symbol}</span>
                        <MoneyField label={`${what} amount`} placeholder="Amount" readOnly={locked || viewOnly} value={x.rate} onChange={v => setCharge(x.key, { rate: v })} />
                      </span>
                    )}
                    {!locked && !viewOnly && (
                      <button type="button" className="paper-charge-remove" aria-label={`Remove ${x.description || 'charge'}`} onClick={() => removeCharge(x.key)}>
                        <X size={14} strokeWidth={1.5} />
                      </button>
                    )}
                  </div>
                );
              })}
              {!viewOnly && (
                <div className="paper-pricing-foot" role="row">
                  <button type="button" className="paper-quiet-button" onClick={addCharge}>
                    <Plus size={14} strokeWidth={1.5} aria-hidden /> Add charge
                  </button>
                </div>
              )}
            </div>

            {showWork && (
              <div className="paper-pricing-work" role="table" aria-label={`${name} hourly and included work`}>
                <p className="paper-pricing-title" role="row">Hourly &amp; included work</p>
                {draft.work.map(w => (
                  <div key={w.key} className="paper-pricing-workrow" role="row">
                    {w.isNew
                      ? <input className="paper-inline" autoFocus autoComplete="off" data-1p-ignore aria-label="Subtag name" placeholder="Subtag name" value={w.name} onChange={e => setWork(w.key, { name: e.target.value })} />
                      : <span role="cell">{w.name}</span>}
                    {w.fixedValue ? <span role="cell" className="paper-pricing-fixed">{w.fixedValue}</span> : (
                      <span role="cell" className="paper-pricing-money" data-empty={!w.rate.trim() || undefined}>
                        <span aria-hidden className="paper-pricing-affix">{symbol}</span>
                        {/* Empty means included in the project; a number makes it hourly. */}
                        <input className="paper-inline is-num" inputMode="decimal" aria-label={`${w.name || 'Subtag'} hourly rate`} placeholder="Included" readOnly={viewOnly}
                          data-own-rate={w.isOwn || undefined} value={w.rate} onChange={e => setWork(w.key, { rate: e.target.value })} />
                        <span aria-hidden className="paper-pricing-affix">/h</span>
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {error && <p className="paper-billing-alert" role="alert">{error}</p>}
      {dirty && (
        <p className="paper-pricing-save">
          <button type="button" className="paper-quiet-button" disabled={busy} onClick={cancel}>Cancel</button>
          <button type="button" className="paper-pricing-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save changes'}</button>
        </p>
      )}
    </li>
  );
}

