import { useTaskStore, type Task } from '@/store/taskStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useBillingStore, flatItemsTotal, type Invoice, type TagBillingSettings } from '@/store/billingStore';
import { useClientStore } from '@/store/clientStore';
import { useInvoiceStyleStore, DEFAULT_STYLE } from '@/store/invoiceStyleStore';
import { createMemoryRepository, setBillingRepository, setBillingModeOverride } from '@/lib/billing';
import { validateClientProjectSetup } from '@/lib/billing/clientProjectSetup';
import { clearHistory } from '@/lib/undoHistory';
import { billingCategories, billingClients, billingSettings, billingTasks } from './billingFixture';
import { useEarlierWorkStore } from '@/store/earlierWorkStore';
import { earlierAccount } from './earlierInvoicesCases';
import { cleanAccount, exceptionsAccount } from './continuityCases';

/*
 * /sample.html?preview=billing — the Billing page on the reference project,
 * entirely in memory: no account, no requests, nothing persisted. Scenarios
 * (&scenario=…) keep edge cases out of the main totals:
 *   (none)        Alder Films $2,750 and Field Studio $500 unbilled;
 *                 Stone Media $1,200 due Dec 27 and Pine House $600 overdue.
 *   empty         a new account with nothing set up.
 *   edge          nested tags, a EUR client, parent-only work with no
 *                 settings, Continue later splits and an older
 *                 invoice that only partly covers earlier work.
 *   load-failure  billing history failed to load.
 *   save-failure  the next save or issue fails once, then works.
 *   earlier-invoices
 *                 invoices from before task-level billing (Alder Films'
 *                 barn build and others), shown with the proposed
 *                 earlier-work model and its read-only review.
 *   continuity    an upgraded account: earlier invoices compared
 *                 automatically (BarnBuild 40h, 32h invoiced → $800).
 *   continuity-exceptions
 *                 the few cases that still ask a question.
 */

const scenario = new URLSearchParams(location.search).get('scenario') ?? '';
let settingsFailOnce = scenario === 'save-failure';
// &billing=read-only (or legacy) shows the sample as a build in that billing mode would.
const forcedMode = new URLSearchParams(location.search).get('billing');
if (forcedMode === 'read-only' || forcedMode === 'legacy' || forcedMode === 'ledger') setBillingModeOverride(forcedMode);

const extraClients = [
  { id: 'client-stone-media', name: 'Stone Media', email: 'ap@stonemedia.example', address: '400 Quarry Lane\nRidgefield, OR 97000', notes: '' },
  { id: 'client-pine-house', name: 'Pine House', email: '', address: '9 Cedar Street\nAshland, OR 97500', notes: '' },
  { id: 'client-nord', name: 'Nord Bild', email: 'kasse@nordbild.example', address: 'Hafenstraße 3\nHamburg', notes: '' },
];

const style = {
  ...DEFAULT_STYLE, template: 'minimal' as const, businessName: 'Julien Example', businessEmail: 'studio@example.com',
  paymentInstructions: 'Bank transfer to the account on file. Reference the invoice number.', termsText: 'Payment due within 30 days.',
};

const issuedInvoice = (id: string, number: string, clientId: string, clientName: string, amount: number, issued: string, due: string, description: string): Invoice => ({
  id, invoiceNumber: number, clientId, clientName, status: 'invoiced', currency: 'USD', subtotal: amount, total: amount, notes: '',
  rangeStart: null, rangeEnd: null, issuedAt: `${issued}T12:00:00.000Z`, paidAt: null, dueDate: due, sentAt: `${issued}T15:00:00.000Z`,
  items: [{ id: `${id}-1`, invoiceId: id, tagValue: '', description, rateType: 'flat', hours: 1, rate: amount, amount }],
  allocations: [], chargeAllocations: [], payments: [],
  snapshot: { issueDate: issued, clientName, clientEmail: '', clientAddress: '', style, templateVersion: 1 },
});

const invoices: Invoice[] = [
  issuedInvoice('inv-stone', 'INV-2026-014', 'client-stone-media', 'Stone Media', 1200, '2026-11-27', '2026-12-27', 'Edit · Spring campaign'),
  issuedInvoice('inv-pine', 'INV-2026-009', 'client-pine-house', 'Pine House', 600, '2026-11-11', '2026-12-11', 'Photography · Catalogue'),
  {
    ...issuedInvoice('inv-field-paid', 'INV-2026-007', 'client-field-studio', 'Field Studio', 400, '2026-11-02', '2026-12-02', 'Mix · Trailer'),
    status: 'paid', paidAt: '2026-11-20T12:00:00.000Z',
    payments: [{ id: 'pay-1', invoiceId: 'inv-field-paid', amountMinor: 40_000, currency: 'USD', receivedOn: '2026-11-20', createdAt: '2026-11-20T12:00:00.000Z' }],
  },
];

let settings: TagBillingSettings[] = billingSettings.map(s => ({ ...s, createdAt: '2026-12-01', flatItems: s.flatItems.map(i => ({ ...i, quantity: i.quantity ?? 1 })) }));
let tasks: Task[] = billingTasks as unknown as Task[];
let categories = billingCategories;
let allInvoices = invoices;

// Work that is never invoiced: Administration sits in Work with no client.
settings = [...settings, { id: 'settings-admin', tagValue: 'admin', billable: false, parentOnly: false, rateType: 'hourly', hourlyRate: 0, flatRate: 0, flatItems: [], clientId: null, clientName: '', currency: 'USD' }];
categories = [...categories, { value: 'admin', label: 'Administration' }];
tasks = [...tasks,
  { id: 'admin-1', title: 'Receipts and invoices', date: '2026-12-14', time: '16:00', duration: 60, category: 'admin', completed: true, type: 'one-time', priority: 0, originalPriority: 0, createdAt: '2026-12-14', moveCount: 0, archivedAt: '2026-12-14T17:00:00', archiveReason: 'completed' } as Task,
  { id: 'admin-2', title: 'Portfolio update', date: '2026-12-16', time: '14:00', duration: 90, category: 'admin', completed: false, type: 'one-time', priority: 0, originalPriority: 0, createdAt: '2026-12-14', moveCount: 0 } as Task,
];

// A production booked ahead: $5,000 fixed, split into deposit and balance,
// neither marked ready to invoice yet, so none of it is unbilled.
settings = [...settings, {
  id: 'settings-harbor', tagValue: 'harbor', billable: true, parentOnly: false, rateType: 'flat', hourlyRate: 0, flatRate: 5000,
  flatItems: [
    { id: 'harbor-deposit', description: 'Deposit', amount: 2500, quantity: 1, unit: 'fee', readyAt: null },
    { id: 'harbor-balance', description: 'Balance on delivery', amount: 2500, quantity: 1, unit: 'fee', readyAt: null },
  ],
  clientId: 'client-field-studio', clientName: 'Field Studio', currency: 'USD',
}];
categories = [...categories, { value: 'harbor', label: 'Harbor' }];
tasks = [...tasks,
  { id: 'harbor-1', title: 'Harbor location scout', date: '2026-12-11', time: '09:00', duration: 180, category: 'harbor', completed: true, type: 'one-time', priority: 0, originalPriority: 0, createdAt: '2026-12-01', moveCount: 0, archivedAt: '2026-12-11T12:00:00', archiveReason: 'completed' } as Task,
];

if (scenario === 'empty') {
  settings = []; tasks = []; categories = []; allInvoices = [];
}
if (scenario === 'edge') {
  const base = { billable: true, parentOnly: false, flatRate: 0, flatItems: [], currency: 'USD', rateType: 'hourly' as const };
  settings = [
    ...settings,
    { ...base, id: 'settings-reel', tagValue: 'reel', hourlyRate: 100, clientId: 'client-stone-media', clientName: 'Stone Media' },
    { ...base, id: 'settings-reel-edit', tagValue: 'reel/edit', hourlyRate: 100, clientId: 'client-stone-media', clientName: 'Stone Media' },
    { ...base, id: 'settings-nord', tagValue: 'nord', hourlyRate: 90, currency: 'EUR', clientId: 'client-nord', clientName: 'Nord Bild' },
    { ...base, id: 'settings-voice', tagValue: 'voice', hourlyRate: 0, billable: false, parentOnly: true, clientId: null, clientName: '' },
  ];
  categories = [...categories, { value: 'reel', label: 'Reel' }, { value: 'reel/edit', label: 'Reel / Edit' }, { value: 'nord', label: 'Nord' }, { value: 'voice', label: 'Voice' }, { value: 'voice/booth', label: 'Voice / Booth' }];
  const t = (id: string, date: string, duration: number, category: string, title: string) =>
    ({ id, title, date, time: '10:00', duration, category, completed: true, type: 'one-time', priority: 0, originalPriority: 0, createdAt: date, moveCount: 0, archivedAt: `${date}T11:00:00`, archiveReason: 'completed' }) as Task;
  tasks = [...tasks,
    t('reel-1', '2026-11-20', 60, 'reel', 'Assembly'), t('reel-2', '2026-11-24', 120, 'reel/edit', 'Fine cut'),
    t('reel-3', '2026-12-03', 60, 'reel', 'Notes call'), t('reel-4', '2026-12-04', 120, 'reel/edit', 'Conform'),
    t('nord-1', '2026-12-08', 240, 'nord', 'Grade review'), t('booth-1', '2026-12-10', 90, 'voice/booth', 'VO session'),
    t('mix-continued', '2026-12-14', 0, 'mix', 'Stems (continued after 1 minute)'), t('mix-13', '2026-12-14', 15, 'mix', 'Recall (continued after 13 minutes)'),
  ];
  allInvoices = [...allInvoices,
    // An older invoice billed 2h of Reel before task-level allocations existed.
    { id: 'inv-legacy-film', invoiceNumber: 'INV-2026-003', clientId: 'client-stone-media', clientName: 'Stone Media', status: 'paid', currency: 'USD',
      subtotal: 200, total: 200, notes: '', rangeStart: null, rangeEnd: null, issuedAt: '2026-11-26T12:00:00.000Z', paidAt: '2026-12-01T12:00:00.000Z',
      items: [{ id: 'legacy-1', invoiceId: 'inv-legacy-film', tagValue: 'reel', description: 'Reel', rateType: 'hourly', hours: 2, rate: 100, amount: 200 }] },
  ];
}

let sampleClients = [...billingClients, ...extraClients];
if (scenario === 'earlier-invoices') {
  // Fictional: a long barn build billed by the hour before task-level billing existed.
  const acc = earlierAccount();
  const titles: Record<string, string> = {
    'barn-zero': 'Permit pickup (continued after 0 minutes)', 'barn-noduration': 'Lumber order (no duration)',
    'barn-deleted': 'Deleted walkthrough', 'barn-framing-1': 'Wall framing', 'barn-new': 'Door hardware', 'harbor-1': 'Harbor color notes', 'tokyo-1': 'Tokyo grade',
  };
  const steps = ['Site walk', 'Foundation forms', 'Pour footings', 'Sill plates', 'Floor joists', 'Subfloor', 'Wall layout', 'Rafters', 'Sheathing', 'Roofing', 'Windows', 'Siding'];
  tasks = acc.tasks.map(t => ({
    id: t.id, title: titles[t.id] ?? steps[Number(t.id.split('-')[1]) - 1] ?? 'Barn build', date: t.date, time: '09:00',
    duration: t.duration ?? undefined, category: t.category, completed: t.completed, type: 'one-time', priority: 0, originalPriority: 0,
    createdAt: t.date, moveCount: 0, archivedAt: `${t.date}T17:00:00`, archiveReason: t.archiveReason ?? 'completed',
  }) as Task);
  settings = acc.settings.map(p => ({ ...p, flatItems: p.flatItems.map(i => ({ ...i, quantity: i.quantity ?? 1 })) }));
  categories = [
    { value: 'barn', label: 'Barn build' }, { value: 'barn/framing', label: 'Barn build / Framing' },
    { value: 'harbor', label: 'Harbor' }, { value: 'tokyo', label: 'Tokyo' },
  ];
  allInvoices = acc.stored.map(({ allocations: _none, ledgerVersion: _v, ...inv }) => ({
    ...inv, status: inv.status as Invoice['status'], notes: '',
    items: inv.items.map(it => ({ ...it, invoiceId: inv.id, rateType: it.rateType as 'hourly' | 'flat', rate: it.hours ? it.amount / it.hours : it.amount })),
  }));
  // A saved draft already reserves 45 of Harbor's 60 minutes.
  allInvoices.push({
    id: 'draft-h', invoiceNumber: 'Draft', clientId: null, clientName: 'Field Studio', status: 'draft', currency: 'USD', subtotal: 67.5, total: 67.5,
    notes: '', rangeStart: null, rangeEnd: null, issuedAt: '2026-06-01T12:00:00.000Z', paidAt: null,
    items: [{ id: 'draft-h-1', invoiceId: 'draft-h', tagValue: 'harbor', description: 'Harbor', rateType: 'hourly', hours: 0.75, rate: 90, amount: 67.5 }],
    allocations: [{ taskId: 'harbor-1', minutes: 45 }], chargeAllocations: [],
  });
  sampleClients = [{ id: 'c-alder', name: 'Alder Films', email: 'billing@alder.example', address: '12 Mill Road\nHood River, OR 97031', notes: '' }];
  useEarlierWorkStore.setState({ model: 'proposed', sourceSchema: 'pre-ledger', decisions: [] });
}

if (scenario === 'continuity' || scenario === 'continuity-exceptions') {
  // Fictional upgraded accounts, compared automatically; writes stay off.
  const acc = scenario === 'continuity' ? cleanAccount() : exceptionsAccount();
  tasks = acc.tasks.map(t => ({
    id: t.id, title: acc.titles[t.id] ?? 'Work session', date: t.date, time: '09:00', duration: t.duration ?? undefined,
    category: t.category, completed: t.completed, type: 'one-time', priority: 0, originalPriority: 0, createdAt: t.date, moveCount: 0,
    archivedAt: `${t.date}T17:00:00`, archiveReason: t.archiveReason ?? 'completed',
  }) as Task);
  settings = acc.settings.map(p => ({ ...p, flatItems: p.flatItems.map(i => ({ ...i, quantity: i.quantity ?? 1 })) }));
  categories = acc.categories;
  allInvoices = acc.stored.map(({ allocations: _none, ledgerVersion: _v, ...inv }) => ({
    ...inv, status: inv.status as Invoice['status'], notes: '',
    items: inv.items.map(it => ({ ...it, invoiceId: inv.id, rateType: it.rateType as 'hourly' | 'flat', rate: it.rate ?? 0 })),
  }));
  sampleClients = [{ id: 'c-alder', name: 'Alder Films', email: 'billing@alder.example', address: '12 Mill Road\nHood River, OR 97031', notes: '' }];
  useEarlierWorkStore.setState({ model: 'automatic', sourceSchema: 'pre-ledger', decisions: [], answers: [] });
  if (!forcedMode) setBillingModeOverride('read-only');
}

useTaskStore.setState(s => ({ tasks: [...s.tasks.filter(x => !tasks.some(y => y.id === x.id)), ...tasks] }));
// The week sample's personal "Clients" tag would sit beside the Work folder and
// mean the same thing; the billing preview keeps it archived.
useLibraryStore.setState(s => ({ categories: [
  ...s.categories.filter(c => !categories.some(x => x.value === c.value))
    .map(c => (c.value === 'clients' || c.value.startsWith('clients/') ? { ...c, archived: true } : c)),
  ...categories,
] }));
useClientStore.setState({ clients: sampleClients.map(c => ({ ...c, archived: false, createdAt: '2026-01-01', updatedAt: '2026-01-01' })), loaded: true, loading: false });
useInvoiceStyleStore.setState({ style, loaded: true, loading: false });
useBillingStore.setState({
  settings, invoices: allInvoices, loading: false, ownerId: 'sample',
  loaded: scenario !== 'load-failure',
  loadError: scenario === 'load-failure' ? 'Billing history could not load. Check your connection and try again.' : null,
});

// Client and project edits stay in memory too: same rules as the real store, no requests.
useClientStore.setState({
  createClient: async ({ name, email = '', address = '', notes = '' }) => {
    const client = { id: crypto.randomUUID(), name: name.trim(), email, address, notes, archived: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    useClientStore.setState(s => ({ clients: [...s.clients, client] }));
    return client;
  },
  updateClient: async (id, patch) => {
    useClientStore.setState(s => ({ clients: s.clients.map(c => (c.id === id ? { ...c, ...patch, updatedAt: new Date().toISOString() } : c)) }));
    // Keep project client names in step, as the database join would.
    if (patch.name) useBillingStore.setState(s => ({ settings: s.settings.map(x => (x.clientId === id ? { ...x, clientName: patch.name! } : x)) }));
    return true;
  },
});
useBillingStore.setState({
  // The sample has no account to fetch: loading keeps what is in memory, and
  // &scenario=load-failure keeps failing like an unreachable server would.
  load: async () => {
    if (scenario === 'load-failure') useBillingStore.setState({ loading: false, loaded: false, loadError: 'Billing history could not load. Check your connection and try again.' });
  },
  upsertSettings: async (tagValue, patch) => {
    // &scenario=save-failure: the first pricing or status save fails, as a dropped connection would.
    if (settingsFailOnce) { settingsFailOnce = false; return { ok: false, error: 'The connection dropped. Nothing was saved; try again.' }; }
    const state = useBillingStore.getState();
    const existing = state.settings.find(x => x.tagValue === tagValue);
    const flatItems = (patch.flatItems ?? existing?.flatItems ?? []).map(it => ({ ...it, id: it.id && !it.id.includes(':charge:') ? it.id : crypto.randomUUID() }));
    const next: TagBillingSettings = {
      id: existing?.id ?? crypto.randomUUID(), tagValue,
      createdAt: existing?.createdAt ?? new Date().toISOString(), updatedAt: new Date().toISOString(),
      billable: patch.billable ?? existing?.billable ?? false, parentOnly: patch.parentOnly ?? existing?.parentOnly ?? false,
      rateType: patch.rateType ?? existing?.rateType ?? 'hourly', hourlyRate: patch.hourlyRate ?? existing?.hourlyRate ?? 0,
      flatItems, flatRate: flatItemsTotal(flatItems),
      clientId: patch.clientId !== undefined ? patch.clientId : existing?.clientId ?? null,
      clientName: patch.clientName ?? existing?.clientName ?? '', currency: patch.currency ?? existing?.currency ?? 'USD',
    };
    useBillingStore.setState(s => ({ settings: existing ? s.settings.map(x => (x.tagValue === tagValue ? next : x)) : [...s.settings, next] }));
    return { ok: true };
  },
  setupClientProject: async input => {
    const state = useBillingStore.getState();
    const clients = useClientStore.getState().clients;
    if (!state.loaded || state.loadError) return { ok: false, error: 'Billing could not load.' };
    const error = validateClientProjectSetup(input, useLibraryStore.getState().categories, state.settings, state.invoices, clients);
    if (error) return { ok: false, error };
    const client = clients.find(c => c.id === input.clientId)!;
    const owner = { clientId: client.id, clientName: client.name };
    if (input.mode === 'project') {
      if (settingsFailOnce) { settingsFailOnce = false; return { ok: false, error: 'The connection dropped. Nothing was saved; try again.' }; }
      useBillingStore.setState(s => ({ settings: s.settings.map(r => r.tagValue === input.tagValue ? { ...r, ...owner, updatedAt: new Date().toISOString() } : r) }));
      return { ok: true };
    }
    const p = input.pricing;
    return state.upsertSettings(input.tagValue, { ...owner, billable: true, parentOnly: false,
      rateType: p?.kind === 'hourly' ? 'hourly' : 'flat', hourlyRate: p?.kind === 'hourly' ? p.amount : 0,
      flatItems: p?.kind === 'fixed' ? [{ description: 'Project fee', amount: p.amount, quantity: 1, readyAt: null }] : [],
      currency: p && p.kind !== 'later' ? p.currency : undefined });
  },
  removeSettings: async tagValue => {
    useBillingStore.setState(s => ({ settings: s.settings.filter(x => x.tagValue !== tagValue) }));
    return { ok: true };
  },
});

let failOnce = scenario === 'save-failure';
setBillingRepository(createMemoryRepository({
  getInvoices: () => useBillingStore.getState().invoices,
  setInvoices: update => useBillingStore.setState(s => ({ invoices: update(s.invoices) })),
  now: () => new Date().toISOString(),
}, { failNext: () => { if (!failOnce) return null; failOnce = false; return 'The connection dropped. Nothing was saved; try again.'; } }));

clearHistory();
setTimeout(() => window.dispatchEvent(new CustomEvent('toggle-billing')), 300);
export {};
