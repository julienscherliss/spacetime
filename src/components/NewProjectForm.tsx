import { useMemo, useState } from 'react';
import { useClientStore } from '@/store/clientStore';
import { useInvoiceStyleStore } from '@/store/invoiceStyleStore';
import { fromMinor, parseMoney } from '@/lib/billing/money';
import { useCreateProject, type ProjectBilling } from './tagTree';

/*
 * A new project, in place inside a tag picker:
 *
 *   Project   Winter Campaign
 *   Client    Search or create
 *   Billing   Decide later ⌄
 *             Create
 *
 * No email, address or terms here: those are asked for when they matter.
 * Every client can be chosen, including ones with no projects yet.
 */

type BillingKind = ProjectBilling['kind'];
const BILLING: { kind: BillingKind; label: string }[] = [
  { kind: 'later', label: 'Decide later' },
  { kind: 'fixed', label: 'Fixed fee' },
  { kind: 'hourly', label: 'Hourly' },
  { kind: 'none', label: 'Non-billable' },
];

export function NewProjectForm({ initialName, initialClient, onCreated, onCancel }: {
  initialName: string; initialClient?: { id: string; name: string }; onCreated: (value: string) => void; onCancel: () => void;
}) {
  const clients = useClientStore(s => s.clients);
  const currency = useInvoiceStyleStore(s => s.style.defaultCurrency) || 'USD';
  const createProject = useCreateProject();
  const [name, setName] = useState(initialName.trim());
  const [clientQuery, setClientQuery] = useState(initialClient?.name ?? '');
  const [client, setClient] = useState<{ id: string; name: string } | { newName: string } | null>(initialClient ?? null);
  const [listOpen, setListOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [billing, setBilling] = useState<BillingKind>('later');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const q = clientQuery.trim().toLowerCase();
  const matches = useMemo(() => clients.filter(c => !c.archived && (!q || c.name.toLowerCase().includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name)).slice(0, 6), [clients, q]);
  const exact = matches.some(c => c.name.trim().toLowerCase() === q);
  const options: ({ id: string; name: string } | { newName: string })[] = [
    ...matches.map(c => ({ id: c.id, name: c.name })),
    ...(q && !exact ? [{ newName: clientQuery.trim() }] : []),
  ];
  const pick = (o: (typeof options)[number] | undefined) => {
    if (!o) return;
    setClient(o); setClientQuery('id' in o ? o.name : o.newName); setListOpen(false); setError(null);
  };

  const submit = async () => {
    setError(null);
    let chosen = client;
    // Typing a client's exact name counts as choosing it.
    if (!chosen && q) chosen = options.find(o => ('id' in o ? o.name : o.newName).trim().toLowerCase() === q) ?? null;
    if (!chosen) { setError('Choose a client, or type a new one.'); return; }
    let b: ProjectBilling = { kind: 'later' };
    if (billing === 'fixed' || billing === 'hourly') {
      const parsed = parseMoney(amount, currency);
      if ('error' in parsed) { setError(parsed.error); return; }
      b = billing === 'fixed' ? { kind: 'fixed', amount: fromMinor(parsed.minor, currency) } : { kind: 'hourly', rate: fromMinor(parsed.minor, currency) };
    } else if (billing === 'none') b = { kind: 'none' };
    setBusy(true);
    const r = await createProject({ name, client: 'id' in chosen ? { id: chosen.id } : { newName: chosen.newName }, billing: b });
    setBusy(false);
    if ('error' in r) setError(r.error); else onCreated(r.value);
  };

  return (
    <form className="paper-newproject" aria-label="New project"
      onSubmit={e => { e.preventDefault(); void submit(); }}
      onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); } }}>
      <p className="paper-newproject-title">New project</p>
      <label className="paper-newproject-row">
        <span>Project</span>
        <input autoComplete="off" data-1p-ignore autoFocus={!initialName.trim() || !!initialClient} value={name} onChange={e => setName(e.target.value)} placeholder="Winter Campaign" />
      </label>
      <div className="paper-newproject-row">
        <span id="np-client">Client</span>
        <div className="paper-newproject-combo">
          <input autoComplete="off" data-1p-ignore autoFocus={!!initialName.trim() && !initialClient} aria-labelledby="np-client" placeholder="Search or create"
            role="combobox" aria-expanded={listOpen} value={clientQuery}
            onFocus={() => { if (!client) setListOpen(true); }}
            onChange={e => { setClientQuery(e.target.value); setClient(null); setListOpen(true); setHighlight(0); }}
            onKeyDown={e => {
              if (!listOpen || options.length === 0) return;
              if (e.key === 'ArrowDown') { e.preventDefault(); setHighlight(h => Math.min(h + 1, options.length - 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlight(h => Math.max(h - 1, 0)); }
              else if (e.key === 'Enter' && !client) { e.preventDefault(); pick(options[highlight]); }
            }} />
          {listOpen && !client && options.length > 0 && (
            <ul className="paper-newproject-list" role="listbox" aria-label="Clients">
              {options.map((o, i) => (
                <li key={'id' in o ? o.id : 'new'} role="option" aria-selected={i === highlight}>
                  <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => pick(o)}>
                    {'id' in o ? o.name : `＋ Create ${o.newName}`}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <label className="paper-newproject-row">
        <span>Billing</span>
        <select value={billing} onChange={e => { setBilling(e.target.value as BillingKind); setError(null); }}>
          {BILLING.map(b => <option key={b.kind} value={b.kind}>{b.label}</option>)}
        </select>
      </label>
      {(billing === 'fixed' || billing === 'hourly') && (
        <label className="paper-newproject-row">
          <span>{billing === 'fixed' ? `Amount (${currency})` : `Rate per hour (${currency})`}</span>
          <input autoComplete="off" data-1p-ignore inputMode="decimal" placeholder="0.00" value={amount} onChange={e => setAmount(e.target.value)} />
        </label>
      )}
      {billing === 'later' && <p className="paper-newproject-note">Track time now. Billing asks for a price once there is work.</p>}
      {error && <p className="paper-newproject-error" role="alert">{error}</p>}
      <p className="paper-newproject-actions">
        <button type="button" onClick={onCancel}>Cancel</button>
        <button type="submit" className="is-primary" disabled={busy}>Create</button>
      </p>
    </form>
  );
}
