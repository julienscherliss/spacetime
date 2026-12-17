import { useEffect, useState } from 'react';
import { storedToMinor } from '@/lib/billing/money';
import { segmentNames } from '@/lib/billing/labels';
import { Plus, X } from 'lucide-react';
import { useBillingStore, flatItemsTotal, type FlatLineItem, type TagBillingSettings } from '@/store/billingStore';
import { useClientStore, type Client } from '@/store/clientStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useInvoiceStyleStore } from '@/store/invoiceStyleStore';
import { useCurrentTime } from '@/hooks/useCurrentTime';
import {
  buildWorkTree, tagSlug, uniqueTagValue, arrangementOf, priceSummary, formatMinor, fromMinor, parseMoney, unitLabel,
} from '@/lib/billing';
import { UnitField } from './UnitField';

/*
 * Setting up billing without knowing about tags: a project has a name, a
 * client and a price (a fixed fee, optionally itemized, or an hourly rate).
 * Creating a project creates its tag, or connects an existing tag with the
 * same name. The same setup is offered from a tag anywhere in Spacetime.
 */

type Pricing = 'fixed' | 'hourly';

/** One display name per segment of a tag ("// Projects" reads as Projects; "A/B testing" stays whole). */
export function useTagLabel() {
  const categories = useLibraryStore(s => s.categories);
  return (tag: string) => segmentNames(tag, categories);
}

/** Name, client, price. Used by Add project (with a name) and by a tag's Make billable (tag given). */
export function ProjectSetup({ tag, client, onDone }: { tag?: string; client?: Client; onDone: (tag?: string) => void }) {
  const categories = useLibraryStore(s => s.categories);
  const addCategory = useLibraryStore(s => s.addCategory);
  const settings = useBillingStore(s => s.settings);
  const upsert = useBillingStore(s => s.upsertSettings);
  const clients = useClientStore(s => s.clients);
  const createClient = useClientStore(s => s.createClient);
  const currency = useInvoiceStyleStore(s => s.style.defaultCurrency) || 'USD';

  const [name, setName] = useState('');
  const [connect, setConnect] = useState(true);
  const [clientId, setClientId] = useState(client?.id ?? '');
  const [newClient, setNewClient] = useState('');
  const [pricing, setPricing] = useState<Pricing>('fixed');
  const [amount, setAmount] = useState('');
  const [itemized, setItemized] = useState(false);
  const [items, setItems] = useState<FlatLineItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Typing the name of an existing Work tag offers to connect it instead of making
  // a second one. Personal tags stay out of Billing.
  const work = buildWorkTree(categories, settings, clients).tags;
  const sameName = !tag && name.trim()
    ? categories.filter(c => !c.archived && c.label.split('/').pop()!.trim().toLowerCase() === name.trim().toLowerCase())
    : [];
  const match = sameName.find(c => work.has(c.value));
  const personalClash = !match && sameName.some(c => !c.value.includes('/'));
  const matchSettings = match ? settings.find(s => s.tagValue === match.value) : undefined;
  const matchTaken = !!matchSettings?.billable;
  // A Work tag that already belongs to a client is never handed to another one.
  const matchOwner = matchSettings && (matchSettings.clientId || matchSettings.clientName.trim())
    ? clients.find(c => c.id === matchSettings.clientId) ?? clients.find(c => c.name.trim().toLowerCase() === matchSettings.clientName.trim().toLowerCase()) ?? null
    : null;

  const create = async () => {
    setError(null);
    let target = tag;
    // A new tag is only added once its settings are saved.
    let newTag: { value: string; label: string } | null = null;
    let owner = clients.find(c => c.id === clientId);
    if (!target) {
      const label = name.trim();
      if (!label) { setError('Name the project.'); return; }
      if (personalClash) { setError(`${label} is already one of your personal tags. Choose another name for the project.`); return; }
      if (match && connect) {
        if (matchTaken) { setError(`${label} is already a project.`); return; }
        if (matchOwner && (client?.id ?? clientId) !== matchOwner.id) { setError(`${label} already belongs to ${matchOwner.name}. Choose another name.`); return; }
        target = match.value;
      } else {
        newTag = { value: uniqueTagValue(tagSlug(label), categories, settings), label };
        target = newTag.value;
      }
    }
    if (clientId === '__new__') {
      if (!newClient.trim()) { setError('Name the client.'); return; }
      setBusy(true);
      owner = (await createClient({ name: newClient.trim() })) ?? undefined;
      setBusy(false);
      if (!owner) { setError('The client was not saved. Try again.'); return; }
    }
    const existing = settings.find(s => s.tagValue === target);
    const patch: Partial<TagBillingSettings> = {
      billable: true, parentOnly: false, rateType: pricing === 'fixed' ? 'flat' : 'hourly',
      clientId: owner?.id ?? null, clientName: owner?.name ?? '', currency: existing?.currency || currency,
    };
    if (pricing === 'hourly') {
      const parsed = parseMoney(amount, currency);
      if ('error' in parsed) { setError(parsed.error); return; }
      patch.hourlyRate = fromMinor(parsed.minor, currency);
    } else if (itemized) {
      // A new project's fees are booked, not unbilled, until marked ready to invoice.
      patch.flatItems = items.filter(i => i.description.trim() || i.amount).map(i => ({ ...i, readyAt: i.readyAt ?? null }));
    } else {
      const parsed = parseMoney(amount, currency);
      if ('error' in parsed) { setError(parsed.error); return; }
      patch.flatItems = [{ description: 'Project fee', amount: fromMinor(parsed.minor, currency), quantity: 1, readyAt: null }];
    }
    setBusy(true);
    const r = await upsert(target!, patch);
    setBusy(false);
    if ('error' in r) { setError(r.error); return; }
    if (newTag) addCategory(newTag.label, newTag.value);
    onDone(target);
  };

  return (
    <form className="paper-setup" onSubmit={e => { e.preventDefault(); void create(); }}>
      {!tag && (
        <label className="paper-setup-field">Project name
          <input autoComplete="off" data-1p-ignore autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="Coast" />
          {match && (
            <span className="paper-setup-hint">
              {matchTaken ? `${match.label} is already a project.` : (
                <label className="paper-setup-check">
                  <input type="checkbox" checked={connect} onChange={e => setConnect(e.target.checked)} />
                  Use the existing Work tag {match.label}, so its scheduled time counts
                </label>
              )}
            </span>
          )}
        </label>
      )}
      {!client && (
        <label className="paper-setup-field">Client
          <select value={clientId} onChange={e => setClientId(e.target.value)}>
            <option value="">Choose a client…</option>
            {clients.filter(c => !c.archived).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            <option value="__new__">New client…</option>
          </select>
          {clientId === '__new__' && <input autoComplete="off" data-1p-ignore value={newClient} onChange={e => setNewClient(e.target.value)} placeholder="Client name" aria-label="New client name" />}
        </label>
      )}
      <div className="paper-setup-field">Pricing
        <div className="paper-project-kinds" role="radiogroup" aria-label="Pricing">
          {(['fixed', 'hourly'] as Pricing[]).map(p => (
            <button key={p} type="button" role="radio" aria-checked={pricing === p} aria-pressed={pricing === p}
              className="paper-tabtext is-small" onClick={() => setPricing(p)}>{p === 'fixed' ? 'Fixed fee' : 'Hourly'}</button>
          ))}
        </div>
      </div>
      {pricing === 'hourly' || !itemized ? (
        <label className="paper-setup-field">{pricing === 'hourly' ? `Rate per hour (${currency})` : `Amount (${currency})`}
          <input autoComplete="off" data-1p-ignore inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} placeholder="0.00" />
        </label>
      ) : (
        <ChargesEditor items={items} currency={currency} onChange={setItems} />
      )}
      {pricing === 'fixed' && !itemized && (
        <button type="button" className="paper-quiet-button paper-setup-itemize" onClick={() => {
          const parsed = parseMoney(amount, currency);
          const amt = 'error' in parsed ? 0 : fromMinor(parsed.minor, currency);
          setItems(amt ? [{ description: name.trim() || 'Project fee', amount: amt, quantity: 1, readyAt: null }] : [{ description: '', amount: 0, quantity: 1, readyAt: null }]);
          setItemized(true);
        }}><Plus size={14} strokeWidth={1.5} aria-hidden /> Itemize fee</button>
      )}
      {error && <p className="paper-billing-alert" role="alert">{error}</p>}
      <p className="paper-billing-actions">
        <button type="submit" className="is-primary" disabled={busy}>{tag ? 'Make billable' : 'Create project'}</button>
        <button type="button" onClick={() => onDone()}>Cancel</button>
      </p>
    </form>
  );
}

/** Itemized fixed charges: description, quantity, unit, price. Remove is a quiet ×. */
export function ChargesEditor({ items, currency, onChange, onCommit }: {
  items: FlatLineItem[]; currency: string; onChange: (items: FlatLineItem[]) => void; onCommit?: (items: FlatLineItem[]) => void;
}) {
  const commit = (next: FlatLineItem[]) => { onChange(next); onCommit?.(next); };
  return (
    <div className="paper-project-charges">
      {items.map((c, i) => (
        <ChargeRow key={c.id ?? `new-${i}`} charge={c} currency={currency}
          onChange={next => onChange(items.map((x, j) => (j === i ? next : x)))}
          onCommit={next => commit(items.map((x, j) => (j === i ? next : x)))}
          onRemove={() => commit(items.filter((_, j) => j !== i))} />
      ))}
      <p className="paper-project-total">
        <button type="button" className="paper-quiet-button" onClick={() => onChange([...items, { description: '', amount: 0, quantity: 1, readyAt: null }])}>
          <Plus size={14} strokeWidth={1.5} aria-hidden /> Add item
        </button>
        <span>Total <span className="paper-num">{formatMinor(storedToMinor(flatItemsTotal(items), currency), currency)}</span></span>
      </p>
    </div>
  );
}

function ChargeRow({ charge, currency, onChange, onCommit, onRemove }: {
  charge: FlatLineItem; currency: string; onChange: (c: FlatLineItem) => void; onCommit: (c: FlatLineItem) => void; onRemove: () => void;
}) {
  const [price, setPrice] = useState(charge.amount ? charge.amount.toFixed(2) : '');
  const [qty, setQty] = useState(String(charge.quantity ?? 1));
  const unit = charge.unit ?? '';
  const quantity = charge.quantity ?? 1;
  return (
    <div className="paper-charge">
      <input autoComplete="off" data-1p-ignore aria-label="Item" placeholder="Item" value={charge.description}
        onChange={e => onChange({ ...charge, description: e.target.value })} onBlur={() => onCommit(charge)} />
      <input autoComplete="off" data-1p-ignore aria-label="Quantity" inputMode="decimal" value={qty} onChange={e => {
        setQty(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value.trim() !== '' && Number.isFinite(n) && n >= 0) onChange({ ...charge, quantity: n });
      }} onBlur={() => onCommit(charge)} />
      <UnitField label="Unit" value={unit} quantity={quantity} placeholder="Unit"
        onChange={u => onChange({ ...charge, unit: u || undefined })} onCommit={u => onCommit({ ...charge, unit: u || undefined })} />
      <input autoComplete="off" data-1p-ignore aria-label={unit ? `Price per ${unitLabel(unit, 1)}` : 'Price'} inputMode="decimal" placeholder="0.00" value={price}
        onChange={e => {
          setPrice(e.target.value);
          const parsed = parseMoney(e.target.value, currency);
          if (!('error' in parsed)) onChange({ ...charge, amount: fromMinor(parsed.minor, currency) });
        }} onBlur={() => onCommit(charge)} />
      <button type="button" className="paper-charge-remove" aria-label={`Remove ${charge.description || 'item'}`} onClick={onRemove}><X size={14} strokeWidth={1.5} /></button>
    </div>
  );
}

/**
 * Edit a project's price: its fixed charges, and what time on the project
 * itself costs (included, or an hourly rate). Different hourly rates for parts
 * of a project live on subtags, added with Add charge.
 */
export function PricingEditor({ tag, onDone }: { tag: string; onDone: () => void }) {
  const own = useBillingStore(s => s.settings.find(x => x.tagValue === tag));
  const upsert = useBillingStore(s => s.upsertSettings);
  const { dateStr: today } = useCurrentTime();
  const name = useTagLabel()(tag).slice(-1)[0];
  const currency = own?.currency || 'USD';
  // An hourly row can hold leftover items from an old type switch; they were never billed and are not shown.
  const visible = (s?: TagBillingSettings) => (s ? (s.rateType === 'flat' ? s.flatItems : s.flatItems.filter(i => 'readyAt' in i)) : []);
  const [items, setItems] = useState<FlatLineItem[]>(() => visible(own));
  const [other, setOther] = useState<'included' | 'hourly'>(own?.rateType === 'hourly' ? 'hourly' : 'included');
  const [rate, setRate] = useState(own?.hourlyRate ? own.hourlyRate.toFixed(2) : '');
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    const patch: Partial<TagBillingSettings> = {
      rateType: other === 'hourly' ? 'hourly' : 'flat',
      // Every saved charge carries readyAt; an older charge was ready, so it stays ready.
      flatItems: items.filter(i => i.description.trim() || i.amount).map(i => ('readyAt' in i ? i : { ...i, readyAt: today })),
    };
    if (other === 'hourly') {
      const parsed = parseMoney(rate, currency);
      if ('error' in parsed) { setError(parsed.error); return; }
      patch.hourlyRate = fromMinor(parsed.minor, currency);
    }
    const r = await upsert(tag, patch);
    if ('error' in r) { setError(r.error); return; }
    onDone();
  };

  return (
    <div className="paper-setup">
      <p className="paper-setup-label">Fixed charges</p>
      <ChargesEditor items={items} currency={currency} onChange={setItems} />
      <div className="paper-setup-field">Time on {name}
        <div className="paper-project-kinds" role="radiogroup" aria-label={`Time on ${name}`}>
          {(['included', 'hourly'] as const).map(k => (
            <button key={k} type="button" role="radio" aria-checked={other === k} aria-pressed={other === k}
              className="paper-tabtext is-small" onClick={() => setOther(k)}>{k === 'included' ? 'Included' : 'Hourly'}</button>
          ))}
        </div>
      </div>
      {other === 'hourly' && (
        <label className="paper-setup-field">Rate per hour ({currency})
          <input autoComplete="off" data-1p-ignore inputMode="decimal" value={rate} onChange={e => setRate(e.target.value)} placeholder="0.00" />
        </label>
      )}
      <p className="paper-billing-meta">
        {other === 'included' ? `Time on ${name} counts toward the fixed charges; it is never charged by the hour.` : `Time on ${name} is charged by the hour, on top of any fixed charges.`}
        {' '}A new fixed charge is unbilled once you mark it ready to invoice. Subtag rates are changed from their own rows.
      </p>
      {error && <p className="paper-billing-alert" role="alert">{error}</p>}
      <p className="paper-billing-actions">
        <button type="button" className="is-primary" onClick={() => void save()}>Save pricing</button>
        <button type="button" onClick={onDone}>Cancel</button>
      </p>
    </div>
  );
}

/** Billing for one tag, from wherever the tag is open (Insights, for now). */
export function TagBillingSection({ tag, onClose }: { tag: string; onClose: () => void }) {
  const settings = useBillingStore(s => s.settings);
  const clients = useClientStore(s => s.clients);
  const label = useTagLabel();
  const [editing, setEditing] = useState(false);
  const a = arrangementOf(tag, settings);

  if (a.kind === 'included' && a.owner) {
    return <p className="paper-billing-meta">Included in {label(a.owner.tagValue).slice(-1)[0]}{a.owner.clientName ? ` for ${a.owner.clientName}` : ''}. Its time counts toward that project. Change this in Billing → Clients.</p>;
  }
  if (a.kind === 'fixed' || a.kind === 'hourly') {
    const own = a.own!;
    const client = clients.find(c => c.id === own.clientId);
    return editing ? <PricingEditor tag={tag} onDone={() => setEditing(false)} /> : (
      <p className="paper-billing-meta">
        {priceSummary(own, formatMinor)} · {client?.name || own.clientName || 'no client yet'}
        {' '}<button type="button" className="paper-quiet-button" onClick={() => setEditing(true)}>Edit pricing</button>
      </p>
    );
  }
  return <ProjectSetup tag={tag} onDone={made => { if (!made) onClose(); }} />;
}

