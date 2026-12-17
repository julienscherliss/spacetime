import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { isInactiveClient } from '@/lib/billing/clientActivity';
import { storedToMinor } from '@/lib/billing/money';
import { ChevronRight, MoreHorizontal, Plus } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useBillingStore, type TagBillingSettings } from '@/store/billingStore';
import { useClientStore, type Client } from '@/store/clientStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useCurrentTime } from '@/hooks/useCurrentTime';
import { useBillingOverview, useBillingSettings } from '@/hooks/useBillingData';
import { billingMode, invoiceWritesAllowed, clientSetupAllowed, clientKeyOf, clientProjects, formatMinor } from '@/lib/billing';
import { invoiceStanding, StatusText } from './HistoryPage';
import { useTagLabel } from './BillingSetup';
import { ClientProjectSetup } from './ClientProjectSetup';
import { ProjectCharges, type ProjectAction } from './ProjectCharges';
import { OutArrow } from '@/components/OutArrow';

/*
 * Clients as a record of working relationships: who owes what, the projects
 * and their prices, and recent invoices. Projects are created by name; their
 * tags are made (or connected) underneath. Billing can also be set up from
 * any tag, so this page mostly reflects what is already configured.
 */

/** The "Projects without a client" page, opened like a client. */
export const NO_CLIENT = '__none__';
/** A client only named on projects or earlier invoices, never saved as a client: opened by name. */
export const NAMED_CLIENT = 'name:';
const toMinor = storedToMinor;

const matcher = (client: Client | null) => (s: TagBillingSettings) => client
  ? s.clientId === client.id || (!s.clientId && s.clientName.trim().toLowerCase() === client.name.trim().toLowerCase())
  : !s.clientId && !s.clientName.trim();
const nameMatcher = (name: string) => (s: TagBillingSettings) => !s.clientId && s.clientName.trim().toLowerCase() === name.trim().toLowerCase();

/** Clients that projects name but that were never saved as clients (often from earlier invoices). */
function namedOnly(settings: TagBillingSettings[], clients: Client[]) {
  const saved = new Set(clients.map(c => c.name.trim().toLowerCase()));
  const out = new Map<string, string>();
  for (const s of settings) {
    const name = s.clientName.trim();
    if (!s.billable || s.clientId || !name || saved.has(name.toLowerCase())) continue;
    if (!out.has(name.toLowerCase())) out.set(name.toLowerCase(), name);
  }
  return [...out.values()].sort((a, b) => a.localeCompare(b));
}

interface Balance { overdue: Map<string, number>; outstanding: Map<string, number>; unbilled: Map<string, number> }

/** What each client owes now: overdue, outstanding and unbilled, per currency. */
function useClientBalances() {
  const invoices = useBillingStore(s => s.invoices);
  const { groups } = useBillingOverview();
  const { dateStr: today } = useCurrentTime();
  return useMemo(() => {
    const map = new Map<string, Balance>();
    const entry = (key: string) => {
      let e = map.get(key);
      if (!e) { e = { overdue: new Map(), outstanding: new Map(), unbilled: new Map() }; map.set(key, e); }
      return e;
    };
    const add = (m: Map<string, number>, currency: string, amount: number) => m.set(currency, (m.get(currency) ?? 0) + amount);
    for (const g of groups) if (g.amountMinor > 0) add(entry(g.clientKey).unbilled, g.currency, g.amountMinor);
    for (const inv of invoices) {
      if (inv.status === 'draft' || inv.status === 'void') continue;
      const s = invoiceStanding(inv, today);
      if (s.kind !== 'outstanding') continue;
      const e = entry(clientKeyOf(inv.clientId, inv.clientName));
      add(s.overdueDays > 0 ? e.overdue : e.outstanding, inv.currency, s.balanceMinor);
    }
    return map;
  }, [groups, invoices, today]);
}

/** Overdue first (the only color), then outstanding, then unbilled; at most two. */
function BalanceText({ b }: { b?: Balance }) {
  if (!b) return null;
  const parts: { text: string; overdue?: boolean }[] = [];
  b.overdue.forEach((v, c) => parts.push({ text: `${formatMinor(v, c)} overdue`, overdue: true }));
  b.outstanding.forEach((v, c) => parts.push({ text: `${formatMinor(v, c)} outstanding` }));
  b.unbilled.forEach((v, c) => parts.push({ text: `${formatMinor(v, c)} unbilled` }));
  return <>{parts.slice(0, 2).map((p, i) => <span key={i} data-overdue={p.overdue || undefined}>{i > 0 ? ' · ' : ''}{p.text}</span>)}</>;
}

export function ClientsPage({ onOpen }: { onOpen: (clientId: string) => void }) {
  const clients = useClientStore(s => s.clients);
  const createClient = useClientStore(s => s.createClient);
  // Projects saved without a client appear under the client their earlier invoices went to, when that is certain.
  const settings = useBillingSettings();
  const viewOnly = !clientSetupAllowed();
  const balances = useClientBalances();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const invoices = useBillingStore(s => s.invoices);
  const loaded = useBillingStore(s => s.loaded);
  const loadError = useBillingStore(s => s.loadError);
  const { dateStr: today } = useCurrentTime();
  const unassigned = clientProjects(settings, matcher(null)).length;
  const named = namedOnly(settings, clients);
  const clientRows = [
    ...clients.filter(c => !c.archived).map(c => ({ id: c.id, name: c.name, client: c })),
    ...named.map(n => ({ id: NAMED_CLIENT + n, name: n, client: null })),
  ].sort((a, b) => a.name.localeCompare(b.name));
  const inactive = clientRows.filter(row => {
    const matchingInvoices = invoices.filter(i =>
      row.client && i.clientId === row.client.id ||
      (!i.clientId || !clients.some(c => c.id === i.clientId)) &&
        i.clientName.trim().toLowerCase() === row.name.trim().toLowerCase());
    const matchingSettings = settings.filter(s => !s.parentOnly &&
      (row.client ? matcher(row.client)(s) : nameMatcher(row.name)(s)));
    return isInactiveClient(today, loaded && !loadError, row.client?.createdAt, matchingInvoices, matchingSettings);
  });
  const inactiveIds = new Set(inactive.map(r => r.id));
  const active = clientRows.filter(row => !inactiveIds.has(row.id));
  const clientRow = (row: typeof clientRows[number]) => (
    <li key={row.id} className="paper-billing-row">
      <button type="button" className="paper-billing-main" onClick={() => onOpen(row.id)}>
        <span className="paper-billing-name">{row.name}</span>
        {!row.client && <span className="paper-billing-meta">Named on its projects or earlier invoices · not saved as a client</span>}
      </button>
      <span className="paper-billing-balance"><BalanceText b={balances.get(clientKeyOf(row.client?.id ?? null, row.name))} /></span>
    </li>
  );

  const add = async () => {
    if (!name.trim()) { setAdding(false); return; }
    const created = await createClient({ name: name.trim() });
    if (!created) { setError('The client was not saved. Try again.'); return; }
    setName(''); setAdding(false); setError(null);
    onOpen(created.id);
  };

  return (
    <>
      <div className="paper-clients-head">
        {!viewOnly && <button type="button" className="paper-icon-button" aria-label="Add client" onClick={() => setAdding(true)}><Plus size={18} strokeWidth={1.5} /></button>}
      </div>
      {adding && (
        <form className="paper-clients-add" onSubmit={e => { e.preventDefault(); void add(); }}>
          <input autoComplete="off" data-1p-ignore autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="Client name" aria-label="New client name"
            onBlur={() => { if (!name.trim()) setAdding(false); }} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setAdding(false); } }} />
          <button type="submit" className="paper-quiet-button">Add</button>
        </form>
      )}
      {error && <p className="paper-billing-alert" role="alert">{error}</p>}
      {clientRows.length === 0 && unassigned === 0 && !adding ? (
        <div className="paper-history-empty"><p>No clients yet</p><p>Clients appear here as you make work billable, from any tag or from here.</p>{!viewOnly && <button type="button" onClick={() => setAdding(true)}>Add a client</button>}</div>
      ) : (
        <ul className="paper-billing-rows">
          {active.map(clientRow)}
          {unassigned > 0 && (
            <li className="paper-billing-row">
              <button type="button" className="paper-billing-main" onClick={() => onOpen(NO_CLIENT)}>
                <span className="paper-billing-name">Projects without a client</span>
              </button>
              <span className="paper-billing-balance"><BalanceText b={balances.get('none')} /></span>
            </li>
          )}
        </ul>
      )}
      {inactive.length > 0 && (
        <details className="paper-inactive-clients">
          <summary>
            <ChevronRight size={16} strokeWidth={1.5} aria-hidden="true" />
            <span>Inactive</span>
            <span className="paper-inactive-count">{inactive.length}</span>
          </summary>
          <ul className="paper-billing-rows">{inactive.map(clientRow)}</ul>
        </details>
      )}
    </>
  );
}

export function ClientDetail({ clientId, initialTag, onHistory, onOpenInvoice, onUnbilled, onCreateInvoice, onMessage }: {
  clientId: string; initialTag?: string; onHistory: (clientKey: string, name: string) => void; onOpenInvoice: (id: string) => void;
  onUnbilled: (clientKey: string) => void; onCreateInvoice: (clientKey: string, currency: string) => void; onMessage: (m: string) => void;
}) {
  const nameOnly = clientId.startsWith(NAMED_CLIENT) ? clientId.slice(NAMED_CLIENT.length) : null;
  const client = useClientStore(s => (clientId === NO_CLIENT || nameOnly !== null ? null : s.clients.find(c => c.id === clientId) ?? null));
  const updateClient = useClientStore(s => s.updateClient);
  const settings = useBillingSettings();
  const invoices = useBillingStore(s => s.invoices);
  const balances = useClientBalances();
  const { dateStr: today } = useCurrentTime();
  const [addingProject, setAddingProject] = useState(false);
  // This build may not write billing (src/lib/billing/mode.ts): show, don't offer to change.
  const categories = useLibraryStore(s => s.categories);
  const setupAllowed = clientSetupAllowed();

  const projects = useMemo(() => clientProjects(settings, nameOnly !== null ? nameMatcher(nameOnly) : matcher(client)), [settings, client, nameOnly]);
  const archivedTags = new Set(categories.filter(c => c.archived).map(c => c.value));
  const archivedProjects = projects.filter(p => archivedTags.has(p.tagValue));
  const activeProjects = projects.filter(p => !archivedTags.has(p.tagValue));
  // Arriving for a project or one of its subtags (from Billing or a tag): open that project and bring it into view.
  const arrival = initialTag
    ? projects.filter(p => initialTag === p.tagValue || initialTag.startsWith(`${p.tagValue}/`))
      .sort((a, b) => b.tagValue.length - a.tagValue.length)[0]?.tagValue ?? initialTag
    : null;
  const [openTag, setOpenTag] = useState<string | null>(arrival);
  useEffect(() => {
    if (!arrival) return;
    const el = document.querySelector(`[data-project-tag="${CSS.escape(arrival)}"]`);
    el?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [arrival]);
  const key = client ? clientKeyOf(client.id, client.name) : nameOnly !== null ? clientKeyOf(null, nameOnly) : 'none';
  const unbilled = balances.get(key)?.unbilled;
  const recent = invoices.filter(i => i.status !== 'draft' && clientKeyOf(i.clientId, i.clientName) === key)
    .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));

  if (clientId !== NO_CLIENT && nameOnly === null && !client) return <div className="paper-history-empty"><p>This client is no longer available</p></div>;

  const projectRow = (p: TagBillingSettings) => (
    <ProjectItem key={p.tagValue} project={p} client={client} unassigned={clientId === NO_CLIENT}
      archived={archivedTags.has(p.tagValue)} open={openTag === p.tagValue}
      onToggle={() => setOpenTag(openTag === p.tagValue ? null : p.tagValue)} onOpen={() => setOpenTag(p.tagValue)} onMessage={onMessage} />
  );

  return (
    <div className="paper-client-layout">
      <div className="paper-client-side">
      {client ? (
        <ContactFields key={client.id} client={client} readOnly={!setupAllowed} onSave={patch => updateClient(client.id, patch)} />
      ) : nameOnly !== null ? (
        <>
          <h2 className="paper-tag-heading">{nameOnly}</h2>
          <p className="paper-summary-sub">Named on these projects and their earlier invoices; not saved as a client.</p>
        </>
      ) : (
        <>
          <h2 className="paper-tag-heading">Projects without a client</h2>
          <p className="paper-summary-sub">{setupAllowed ? 'Choose Assign client beside a project.' : 'No client is saved for these projects.'}</p>
        </>
      )}

      {unbilled && unbilled.size > 0 && (
        <>
          {/* A financial summary: the amount is what you came for, the label stays small. */}
          <button type="button" className="paper-client-unbilled" onClick={() => onUnbilled(key)}>
            <span className="paper-client-unbilled-label">Unbilled</span>
            <span className="paper-client-unbilled-amount">{[...unbilled].map(([c, v]) => formatMinor(v, c)).join(' + ')}</span>
          </button>
          {client && invoiceWritesAllowed() && [...unbilled.keys()].map(currency => (
            <button key={currency} type="button" className="paper-quiet-button paper-client-invoice-action" onClick={() => onCreateInvoice(key, currency)}>
              Create invoice{unbilled.size > 1 ? ` in ${currency}` : ''}<OutArrow />
            </button>
          ))}
        </>
      )}
      </div>

      <div className="paper-client-main">
      <section className="paper-section" aria-label="Projects">
        <div className="paper-section-head">
          <h3 className="paper-section-title">Projects</h3>
          {client && !addingProject && setupAllowed && (
            <button type="button" className="paper-quiet-button paper-section-action" onClick={() => setAddingProject(true)}>
              <Plus size={14} strokeWidth={1.5} aria-hidden /> Add project
            </button>
          )}
        </div>
        <ul className="paper-projects">
          {activeProjects.map(projectRow)}
        </ul>
        {archivedProjects.length > 0 && <details className="paper-inactive-clients" open={arrival && archivedProjects.some(p => p.tagValue === arrival) || undefined}>
          <summary><ChevronRight size={16} strokeWidth={1.5} aria-hidden="true" /><span>Archived projects</span><span className="paper-inactive-count">{archivedProjects.length}</span></summary>
          <ul className="paper-projects">{archivedProjects.map(projectRow)}</ul>
        </details>}
        {projects.length === 0 && !addingProject && <p className="paper-billing-meta">{!setupAllowed ? 'No projects yet.' : 'No projects yet. Add a project or use an existing tag.'}</p>}
        {client && addingProject && setupAllowed && <ClientProjectSetup client={client} onDone={tag => { setAddingProject(false); if (tag) setOpenTag(tag); }} />}
      </section>

      {(client || nameOnly !== null) && recent.length > 0 && (
        <section className="paper-section" aria-label="Recent invoices">
          <div className="paper-section-head">
            <h3 className="paper-section-title">Recent invoices</h3>
            <button type="button" className="paper-quiet-button paper-section-action" onClick={() => onHistory(key, client?.name ?? nameOnly ?? '')}>View all<OutArrow /></button>
          </div>
          <ul className="paper-billing-rows">
            {recent.slice(0, 3).map(inv => {
              const s = invoiceStanding(inv, today);
              const issued = inv.snapshot?.issueDate ?? inv.issuedAt.slice(0, 10);
              return (
                <li key={inv.id} className="paper-billing-row">
                  <button type="button" className="paper-billing-main" onClick={() => onOpenInvoice(inv.id)}>
                    <span className="paper-billing-name paper-client-invoice">{format(parseISO(issued), 'MMM d')} · <StatusText s={s} today={today} /></span>
                    <span className="paper-billing-meta">{inv.invoiceNumber}</span>
                  </button>
                  <span className="paper-billing-amount paper-num">{formatMinor(toMinor(inv.total, inv.currency), inv.currency)}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      </div>
    </div>
  );
}

/**
 * The client's name, email and address, edited where they are shown. Each
 * field saves when you leave it (Enter does the same); Escape puts it back.
 * An empty name keeps the old one.
 */
export function ContactFields({ client, onSave, readOnly = false }: {
  client: Client; readOnly?: boolean; onSave: (patch: Partial<Pick<Client, 'name' | 'email' | 'address'>>) => Promise<boolean>;
}) {
  const [name, setName] = useState(client.name);
  const [email, setEmail] = useState(client.email);
  const [address, setAddress] = useState(client.address);
  const [error, setError] = useState('');
  const cancel = useRef(false);
  useEffect(() => { setName(client.name); }, [client.name]);
  useEffect(() => { setEmail(client.email); }, [client.email]);
  useEffect(() => { setAddress(client.address); }, [client.address]);
  const commit = async (patch: Partial<Pick<Client, 'name' | 'email' | 'address'>>) => {
    if (readOnly || cancel.current) { cancel.current = false; return; }
    const changed = Object.entries(patch).some(([k, v]) => client[k as keyof Client] !== v);
    if (!changed) return;
    setError('');
    try { if (!await onSave(patch)) setError('Contact details were not saved. Try again.'); }
    catch { setError('Contact details were not saved. Try again.'); }
  };
  const keys = (revert: () => void) => (e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    if (e.key === 'Enter' && el instanceof HTMLInputElement) { e.preventDefault(); el.blur(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel.current = true; revert(); el.blur(); }
  };
  return (
    <div className="paper-client-contact is-inline" data-readonly={readOnly || undefined}>
      <input autoComplete="off" data-1p-ignore readOnly={readOnly} className="paper-client-name" aria-label="Client name" value={name}
        onChange={e => setName(e.target.value)} onKeyDown={keys(() => setName(client.name))}
        onBlur={() => { const v = name.trim(); if (!v) { cancel.current = false; setName(client.name); } else void commit({ name: v }); }} />
      {(!readOnly || email) && <input type="email" autoComplete="off" data-1p-ignore data-lpignore="true" readOnly={readOnly} aria-label="Email" placeholder="Add email" value={email}
        className="paper-client-email" onChange={e => setEmail(e.target.value)} onKeyDown={keys(() => setEmail(client.email))}
        onBlur={e => { if (!cancel.current && email && !e.currentTarget.validity.valid) { setError('Enter a valid email address.'); return; } void commit({ email: email.trim() }); }} />}
      {(!readOnly || address) && <textarea autoComplete="off" data-1p-ignore readOnly={readOnly} aria-label="Address" placeholder="Add address for invoices" rows={Math.max(1, address.split('\n').length)}
        value={address} onChange={e => setAddress(e.target.value)} onKeyDown={keys(() => setAddress(client.address))} onBlur={() => void commit({ address: address.trim() })} />}
      {error && <p className="paper-billing-alert" role="alert">{error}</p>}
    </div>
  );
}

/** A project: its name, its price and a menu; its pricing grows with what the project needs (see ProjectCharges). */
function ProjectItem({ project, client, unassigned, archived, open, onToggle, onOpen, onMessage }: {
  project: TagBillingSettings; client: Client | null; unassigned: boolean; archived: boolean; open: boolean; onToggle: () => void; onOpen: () => void; onMessage: (m: string) => void;
}) {
  const label = useTagLabel();
  const name = label(project.tagValue).slice(-1)[0];
  return (
    <ProjectCharges project={project} client={client} name={name} open={open} onToggle={onToggle} onOpen={onOpen} onMessage={onMessage}
      renderMenu={actions => <>
        {unassigned && clientSetupAllowed() && <AssignProjectClient project={project} name={name} onMessage={onMessage} />}
        {billingMode() !== 'read-only' && <ProjectMenu project={project} name={name} client={client} actions={actions} onMessage={onMessage} archived={archived} unassigned={unassigned} />}
      </>} />
  );
}

export function AssignProjectClient({ project, name, onMessage }: { project: TagBillingSettings; name: string; onMessage: (m: string) => void }) {
  const clients = useClientStore(s => s.clients);
  const setup = useBillingStore(s => s.setupClientProject);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const options = clients.filter(c => !c.archived && c.name.toLowerCase().includes(query.trim().toLowerCase())).sort((a, b) => a.name.localeCompare(b.name));
  return <Popover open={open} onOpenChange={o => { if (!busy) { setOpen(o); setQuery(''); setError(''); } }}>
    <PopoverTrigger asChild><button type="button" className="paper-project-assign" aria-label={`Assign client for ${name}`}>Assign client</button></PopoverTrigger>
    <PopoverContent align="end" className="paper-pop paper-menu-pop paper-assign-pop z-[70]">
      <input autoFocus aria-label="Find client" placeholder="Find client" value={query} onChange={e => setQuery(e.target.value)} disabled={busy} />
      <div className="paper-assign-options">
        {options.map(c => <button type="button" className="paper-pop-option" key={c.id} disabled={busy} onClick={async () => {
          setBusy(true); setError('');
          try {
            const result = await setup({ tagValue: project.tagValue, clientId: c.id, mode: 'project' });
            if ('error' in result) { setError(result.error); return; }
            setOpen(false); onMessage(`${name} assigned to ${c.name}.`);
          } catch { setError('The project was not assigned. Try again.'); }
          finally { setBusy(false); }
        }}>{c.name}</button>)}
        {options.length === 0 && <p className="paper-pop-label">{query ? 'No matching clients' : 'Add a client in Clients first.'}</p>}
      </div>
      {error && <p className="paper-billing-alert" role="alert">{error}</p>}
    </PopoverContent>
  </Popover>;
}

function ProjectMenu({ project, name, client, actions, onMessage, archived, unassigned }: {
  project: TagBillingSettings; name: string; client: Client | null; actions: ProjectAction[]; onMessage: (m: string) => void; archived: boolean; unassigned: boolean;
}) {
  const upsert = useBillingStore(s => s.upsertSettings);
  const archive = useLibraryStore(s => s.archiveCategory);
  const rename = useLibraryStore(s => s.renameCategoryLabel);
  const restore = useLibraryStore(s => s.unarchiveCategory);
  const hasTag = useLibraryStore(s => s.categories.some(c => c.value === project.tagValue));
  const clients = useClientStore(s => s.clients);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<'menu' | 'client' | 'none' | 'archive' | 'rename'>('menu');
  const [newName, setNewName] = useState('');
  const [renameError, setRenameError] = useState('');
  return (
    <Popover open={open} onOpenChange={o => { setOpen(o); if (!o) setStep('menu'); }}>
      <PopoverTrigger asChild>
        <button type="button" className="paper-icon-button" aria-label={`More for ${name}`}><MoreHorizontal size={18} strokeWidth={1.5} /></button>
      </PopoverTrigger>
      <PopoverContent align="end" className="paper-pop paper-menu-pop w-72 p-1.5 z-[70]">
        {step === 'menu' && (
          <>
            {actions.map(a => (
              <button key={a.label} type="button" className="paper-pop-option" onClick={() => { setOpen(false); a.run(); }}>{a.label}</button>
            ))}
            {actions.length > 0 && <div className="paper-pop-divider" role="separator" />}
            {hasTag && <button type="button" className="paper-pop-option" onClick={() => { setNewName(name); setRenameError(''); setStep('rename'); }}>Rename project…</button>}
            {!unassigned && <button type="button" className="paper-pop-option" onClick={() => setStep('client')}>Change client…</button>}
            {hasTag && (archived ? <button type="button" className="paper-pop-option" onClick={() => { restore(project.tagValue); setOpen(false); }}>Restore tag</button> : <button type="button" className="paper-pop-option" onClick={() => setStep('archive')}>Archive tag…</button>)}
            <button type="button" className="paper-pop-option" onClick={() => setStep('none')}>Make non-billable…</button>
          </>
        )}
        {step === 'rename' && <form className="paper-pop-confirm paper-project-rename" onSubmit={e => {
          e.preventDefault();
          if (!rename(project.tagValue, newName)) {
            setRenameError('Choose a unique project name without a slash.');
            return;
          }
          setOpen(false); setStep('menu'); onMessage(`Project renamed to ${newName.trim()}.`);
        }}>
          <label className="paper-pop-label" htmlFor="billing-project-name">Project name</label>
          <input id="billing-project-name" autoFocus value={newName} onFocus={e => e.currentTarget.select()} onChange={e => { setNewName(e.target.value); setRenameError(''); }} />
          {renameError && <p role="alert" className="paper-billing-alert">{renameError}</p>}
          <div className="paper-billing-actions"><button type="submit" className="is-primary" disabled={!newName.trim()}>Save</button><button type="button" onClick={() => setStep('menu')}>Cancel</button></div>
        </form>}
        {step === 'client' && (
          <>
            <p className="paper-pop-label">Bill {name} to</p>
            {clients.filter(c => !c.archived).map(c => (
              <button key={c.id} type="button" className="paper-pop-option" aria-current={client?.id === c.id || undefined} onClick={async () => {
                const result = await upsert(project.tagValue, { clientId: c.id, clientName: c.name });
                if ('error' in result) { onMessage(result.error); return; }
                setOpen(false); setStep('menu');
                if (c.id !== client?.id) onMessage(`${name} is now billed to ${c.name}.`);
              }}>{c.name}</button>
            ))}
          </>
        )}
        {step === 'archive' && <div className="paper-pop-confirm" role="alertdialog" aria-label={`Archive ${name}?`}>
          <p>Hide this tag and its subtags from planning. Tasks and billing history stay intact, including unbilled work. Restore from Archive anytime.</p>
          <p className="paper-billing-actions"><button type="button" className="is-primary" onClick={() => { archive(project.tagValue); setOpen(false); }}>Archive tag</button><button type="button" onClick={() => setStep('menu')}>Cancel</button></p>
        </div>}
        {step === 'none' && (
          <div className="paper-pop-confirm" role="alertdialog" aria-label={`Make ${name} non-billable?`}>
            <p>Stop billing {name}? It leaves the projects {client ? `for ${client.name}` : 'in this list'}, and its time is no longer invoiced. Issued invoices and its prices stay as they are; add it back with Add project.</p>
            <p className="paper-billing-actions">
              <button type="button" className="is-primary" onClick={async () => {
                const result = await upsert(project.tagValue, { billable: false, parentOnly: false });
                if ('error' in result) { onMessage(result.error); return; }
                setOpen(false); setStep('menu');
                onMessage(`${name} is no longer billed.`);
              }}>Make non-billable</button>
              <button type="button" onClick={() => setStep('menu')}>Cancel</button>
            </p>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** A subtag: included in its project unless overridden. */
