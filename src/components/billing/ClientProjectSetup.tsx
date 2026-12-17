import { useState } from 'react';
import { useBillingStore } from '@/store/billingStore';
import { useClientStore, type Client } from '@/store/clientStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useInvoiceStyleStore } from '@/store/invoiceStyleStore';
import { fromMinor, parseMoney, segmentNames, tagSlug, uniqueTagValue } from '@/lib/billing';
import { clientProjectOptions, type ClientProjectInput, type ClientProjectOption } from '@/lib/billing/clientProjectSetup';

/** A client already selected, with existing tags/projects offered before creating anything. */
export function ClientProjectSetup({ client, onDone }: { client: Client; onDone: (tag?: string) => void }) {
  const categories = useLibraryStore(s => s.categories);
  const addCategory = useLibraryStore(s => s.addCategory);
  const settings = useBillingStore(s => s.settings);
  const invoices = useBillingStore(s => s.invoices);
  const clients = useClientStore(s => s.clients);
  const setup = useBillingStore(s => s.setupClientProject);
  const currency = useInvoiceStyleStore(s => s.style.defaultCurrency) || 'USD';
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<ClientProjectOption | null>(null);
  const [pricing, setPricing] = useState<'later' | 'fixed' | 'hourly'>('later');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const normalizeSearch = (value: string) => value.toLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  const normalized = normalizeSearch(query);
  const options = clientProjectOptions(categories, settings, invoices, clients).filter(o =>
    !normalized || normalizeSearch(o.label).includes(normalized) || normalizeSearch(o.value).includes(normalized));
  const duplicate = !selected && !!normalized && [...categories.map(c => c.value), ...settings.map(s => s.tagValue)]
    .some(value => normalizeSearch(segmentNames(value, categories).at(-1) ?? '') === normalized);
  const create = async () => {
    if (busy) return;
    setError('');
    const name = query.trim();
    if (!selected && !name) { setError('Enter a project name or select an existing tag.'); return; }
    if (duplicate) { setError('This name is already in use. Select an existing tag from the list, or choose a different name.'); return; }
    let price: ClientProjectInput['pricing'] = { kind: 'later' };
    if (selected?.kind !== 'project' && pricing !== 'later') {
      const parsed = parseMoney(amount, currency);
      if ('error' in parsed || parsed.minor <= 0) { setError('Enter a positive amount or choose Decide later.'); return; }
      price = { kind: pricing, amount: fromMinor(parsed.minor, currency), currency };
    }
    const value = selected?.value ?? uniqueTagValue(tagSlug(name), categories, settings);
    setBusy(true);
    try {
      const result = await setup({ tagValue: value, clientId: client.id, mode: selected?.kind ?? 'new', pricing: selected?.kind === 'project' ? undefined : price });
      if ('error' in result) { setError(result.error); return; }
      if (!selected) addCategory(name, value);
      onDone(value);
    } catch { setError('Project was not saved. Try again.'); }
    finally { setBusy(false); }
  };
  return (
    <form className="paper-setup paper-client-project-setup" aria-label="Add project" onSubmit={e => { e.preventDefault(); void create(); }}>
      <label className="paper-setup-field">Project
        <input autoFocus autoComplete="off" data-1p-ignore placeholder="Search or enter a project name" value={selected?.label ?? query} disabled={busy}
          onChange={e => { setQuery(e.target.value); setSelected(null); setError(''); }} />
      </label>
      {!selected && options.length > 0 && <div className="paper-client-project-options" aria-label="Existing projects and tags">
        {(['project', 'tag'] as const).map(kind => {
          const group = options.filter(o => o.kind === kind);
          return group.length > 0 && <div key={kind} className="paper-client-project-group">
            <div className="paper-client-project-group-label">{kind === 'project' ? 'Unassigned projects' : 'Existing tags'}</div>
            {group.map(o => <button key={o.value} type="button" aria-label={`${o.label} ${kind === 'project' ? 'Unassigned project' : 'Existing tag'}${o.archived ? ' (archived)' : ''}`} disabled={busy} onClick={() => { setSelected(o); setError(''); }}>
              {o.label}{o.archived && <span className="paper-billing-meta"> · Archived</span>}
            </button>)}
          </div>;
        })}
      </div>}
      {duplicate && <p className="paper-setup-hint">Choose a matching tag above if available, or use a different project name.</p>}
      {selected?.kind === 'project' ? <p className="paper-setup-hint">Assign to {client.name}. Existing prices, tasks and invoices stay unchanged.{selected.archived && ' This tag stays archived.'}</p> : <>
        {selected && <p className="paper-setup-hint">Use this tag as a billable project for {client.name}. Its existing tasks stay tagged and completed work will count toward the project.</p>}
        <label className="paper-setup-field">Billing
          <select value={pricing} disabled={busy} onChange={e => setPricing(e.target.value as typeof pricing)}>
            <option value="later">Decide later</option><option value="fixed">Fixed fee</option><option value="hourly">Hourly</option>
          </select>
        </label>
        {pricing !== 'later' && <label className="paper-setup-field">{pricing === 'fixed' ? `Amount (${currency})` : `Rate per hour (${currency})`}
          <input inputMode="decimal" value={amount} placeholder="0.00" disabled={busy} onChange={e => setAmount(e.target.value)} />
        </label>}
      </>}
      {error && <p role="alert" className="paper-billing-alert">{error}</p>}
      <p className="paper-billing-actions"><button type="submit" className="is-primary" disabled={busy || (!selected && (!query.trim() || duplicate))}>
        {selected?.kind === 'project' ? 'Assign project' : selected ? 'Make billable' : 'Create project'}</button>
        <button type="button" disabled={busy} onClick={() => onDone()}>Cancel</button>
      </p>
    </form>
  );
}
