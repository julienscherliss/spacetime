import { Profiler } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useBillingStore, type Invoice } from '@/store/billingStore';
import { useClientStore } from '@/store/clientStore';
import { useInvoiceStyleStore, DEFAULT_STYLE } from '@/store/invoiceStyleStore';
import { ClientsPage, ClientDetail } from '@/components/billing/ClientsPage';
import { InvoiceSheet } from '@/components/billing/InvoiceSheet';
import {
  checkPayment, createMemoryRepository, dueDateFor, dueText, readRange, setBillingRepository, standing,
  summarizeProjects, groupByClient, startDraft, type BillingRepository,
} from '@/lib/billing';
import { ledgerFromInvoices } from '@/hooks/useBillingData';
import { ALDER_ID, FIELD_ID, billingCategories, billingClients, billingSettings, billingTasks } from '@/sample/billingFixture';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getSession: async () => ({ data: { session: null } }), getUser: async () => ({ data: { user: null } }), onAuthStateChange: vi.fn() },
} }));
vi.mock('@/lib/ownedDeviceCache', () => ({
  accountCacheStorage: localStorage,
  currentOwnedCacheOwner: () => null,
  ownedCacheEnabled: false,
}));
vi.mock('@/lib/renderInvoicePdf', () => ({ generateInvoicePdf: vi.fn(async () => undefined) }));

let repo: BillingRepository;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T11:00:00'));
  useTaskStore.setState({ tasks: billingTasks as unknown as Task[] });
  useLibraryStore.setState({ categories: billingCategories });
  useClientStore.setState({ clients: billingClients.map(c => ({ ...c, archived: false, createdAt: '', updatedAt: '' })), loaded: true, loading: false });
  useInvoiceStyleStore.setState({ style: DEFAULT_STYLE, loaded: true, loading: false });
  useBillingStore.setState({ settings: billingSettings as never, invoices: [], loaded: true, loading: false, loadError: null, ownerId: 'test' });
  repo = createMemoryRepository({
    getInvoices: () => useBillingStore.getState().invoices,
    setInvoices: update => useBillingStore.setState(s => ({ invoices: update(s.invoices) })),
    now: () => new Date().toISOString(),
  });
  setBillingRepository(repo);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const all = readRange(false, '', '');
const alder = { kind: 'new' as const, clientKey: `id:${ALDER_ID}`, currency: 'USD' };

describe('invoice editor', () => {
  /** The project section (role rowgroup) a line's description field sits in, by its heading. */
  const sectionOf = (el: HTMLElement) => el.closest('[role="rowgroup"]')?.querySelector('.paper-invoice-project-name')?.textContent ?? '';
  const lineRow = (description: string) => screen.getByDisplayValue(description).closest('[role="row"]') as HTMLElement;
  const fillLine = (input: HTMLElement, description: string, rate: string) => {
    fireEvent.change(input, { target: { value: description } });
    fireEvent.change(within(lineRow(description)).getByLabelText('Rate per unit'), { target: { value: rate } });
  };
  const blankDescription = () => screen.getAllByLabelText('Description').find(i => (i as HTMLInputElement).value === '') as HTMLElement;

  it('opens the reference project at $2,750; a blank line in a project adds nothing and stays in it', () => {
    render(<InvoiceSheet request={alder} range={all} onClose={() => {}} />);
    expect(screen.getAllByText('$2,750.00').length).toBeGreaterThan(0);
    expect(screen.getByDisplayValue('Cinematography')).toBeInTheDocument();
    // Preproduction is a priced subtag of Coast: it sits in Coast's section.
    expect(sectionOf(screen.getByDisplayValue('Preproduction'))).toBe('Coast');
    fireEvent.click(screen.getByRole('button', { name: 'Add line to Coast' }));
    expect(screen.getAllByText('$2,750.00').length).toBeGreaterThan(0);
    expect(screen.getByText('Add a description to include this line.')).toBeInTheDocument();
    expect(sectionOf(blankDescription())).toBe('Coast');
  });

  it('keeps a project line in its project and an outside line on its own', () => {
    render(<InvoiceSheet request={alder} range={all} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add line to Coast' }));
    fillLine(blankDescription(), 'Drone permit', '150');
    expect(sectionOf(screen.getByDisplayValue('Drone permit'))).toBe('Coast');
    expect(screen.getAllByText('$2,900.00').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'Add line outside projects' }));
    fillLine(blankDescription(), 'Courier', '40');
    expect(sectionOf(screen.getByDisplayValue('Courier'))).toBe('Other');
    // Two sections now: Coast keeps its own subtotal; the total covers both.
    expect(screen.getAllByText('$2,900.00').length).toBeGreaterThan(0);
    expect(screen.getAllByText('$40.00').length).toBeGreaterThan(0);
    expect(screen.getAllByText('$2,940.00').length).toBeGreaterThan(0);

    // Leaving Coast off this invoice keeps it for later; the outside line stays.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Include Coast on this invoice' }));
    expect(screen.getByText('Coast stays unbilled for a later invoice.')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Courier')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Drone permit')).not.toBeInTheDocument();
  });

  it('starts each request fresh: a different client never inherits edits', () => {
    const view = render(<InvoiceSheet key="a" request={alder} range={all} onClose={() => {}} />);
    fireEvent.change(screen.getByDisplayValue('Cinematography'), { target: { value: 'Edited' } });
    view.rerender(<InvoiceSheet key="b" request={{ kind: 'new', clientKey: `id:${FIELD_ID}`, currency: 'USD' }} range={all} onClose={() => {}} />);
    expect(screen.queryByDisplayValue('Edited')).toBeNull();
    expect(screen.getByText('Field Studio')).toBeInTheDocument();
    view.rerender(<InvoiceSheet key="c" request={alder} range={all} onClose={() => {}} />);
    expect(screen.getByDisplayValue('Cinematography')).toBeInTheDocument();
  });

  it('settles after a date change without a render loop', () => {
    let commits = 0;
    const view = render(<Profiler id="sheet" onRender={() => { commits++; }}><InvoiceSheet request={alder} range={all} onClose={() => {}} /></Profiler>);
    commits = 0;
    view.rerender(<Profiler id="sheet" onRender={() => { commits++; }}><InvoiceSheet request={alder} range={readRange(true, '2026-12-01', '')} onClose={() => {}} /></Profiler>);
    expect(commits).toBeLessThan(5);
    expect(screen.getByText('Choose both dates to limit the work.')).toBeInTheDocument();
  });

  it('issues once on a double click and keeps the second client untouched', async () => {
    render(<InvoiceSheet request={alder} range={all} onClose={() => {}} />);
    fireEvent.click(screen.getByText('Review invoice'));
    const issue = screen.getByText('Issue & download');
    await act(async () => { fireEvent.click(issue); fireEvent.click(issue); });
    const invoices = useBillingStore.getState().invoices;
    expect(invoices).toHaveLength(1);
    expect(invoices[0].total).toBe(2750);
    const { projects } = summarizeProjects(billingTasks, billingSettings, ledgerFromInvoices(invoices));
    expect(groupByClient(projects).find(g => g.clientId === FIELD_ID)!.amountMinor).toBe(50_000);
    expect(groupByClient(projects).find(g => g.clientId === ALDER_ID)!.amountMinor).toBe(0);
  });
});

describe('lifecycle', () => {
  async function issued(): Promise<Invoice> {
    const { projects } = summarizeProjects(billingTasks, billingSettings, ledgerFromInvoices([]));
    const group = groupByClient(projects).find(g => g.clientId === ALDER_ID)!;
    const draft = startDraft(group, t => t);
    const r = await repo.issue('op-issue', { draft, invoiceNumber: 'INV-2026-001', issueDate: '2026-12-15', dueDate: '2026-12-15', notes: '',
      snapshot: { clientName: 'Alder Films', clientEmail: '', clientAddress: '', style: DEFAULT_STYLE, templateVersion: 1 } },
      { projects, range: all, historyLoaded: true });
    if ('error' in r) throw new Error(r.error);
    return r.value;
  }

  it('$2,750 less $750 leaves $2,000; the rest pays it; a reversal reopens it', async () => {
    const inv = await issued();
    await repo.recordPayment('p1', inv.id, { amountMinor: 75_000, receivedOn: '2026-12-15' });
    let cur = useBillingStore.getState().invoices[0];
    expect(standing({ ...cur, totalMinor: 275_000 }, '2026-12-15')).toMatchObject({ kind: 'outstanding', balanceMinor: 200_000 });
    expect(checkPayment({ ...cur, totalMinor: 275_000 }, 200_001, 'USD').ok).toBe(false);
    const again = await repo.recordPayment('p1', inv.id, { amountMinor: 75_000, receivedOn: '2026-12-15' });
    expect(again.ok).toBe(true);
    expect(useBillingStore.getState().invoices[0].payments).toHaveLength(1); // same key, no duplicate
    await repo.recordPayment('p2', inv.id, { amountMinor: 200_000, receivedOn: '2026-12-16' });
    cur = useBillingStore.getState().invoices[0];
    expect(cur.status).toBe('paid');
    const last = cur.payments!.find(p => p.amountMinor === 200_000)!;
    await repo.reversePayment('r1', inv.id, last.id, 'Bounced');
    cur = useBillingStore.getState().invoices[0];
    expect(standing({ ...cur, totalMinor: 275_000 }, '2026-12-16')).toMatchObject({ kind: 'outstanding', balanceMinor: 200_000 });
    expect((await repo.reversePayment('r2', inv.id, last.id, 'Again')).ok).toBe(false);
  });

  it('due today is on time; Dec 11 is four days overdue on Dec 15; no due date is never overdue', () => {
    const due = (d: string | null) => standing({ status: 'invoiced', totalMinor: 100, dueDate: d }, '2026-12-15');
    expect(dueText(due('2026-12-15') as never, '2026-12-15')).toBe('Due today');
    expect(dueText(due('2026-12-11') as never, '2026-12-15')).toBe('4 days overdue');
    expect(due(null)).toMatchObject({ kind: 'outstanding', overdueDays: 0, dueDate: null });
    expect(dueDateFor('net30', '2026-12-15')).toBe('2027-01-14');
    expect(dueDateFor('net15', '2026-03-01')).toBe('2026-03-16'); // across the DST change
  });

  it('voiding an unpaid invoice releases its work exactly once', async () => {
    const inv = await issued();
    expect((await repo.voidInvoice('v1', inv.id)).ok).toBe(true);
    const { projects } = summarizeProjects(billingTasks, billingSettings, ledgerFromInvoices(useBillingStore.getState().invoices));
    expect(groupByClient(projects).find(g => g.clientId === ALDER_ID)!.amountMinor).toBe(275_000);
    expect(useBillingStore.getState().invoices[0]).toMatchObject({ status: 'void', invoiceNumber: 'INV-2026-001' });
  });

  it('a simulated failure writes nothing and the retry succeeds', async () => {
    let fail = true;
    const flaky = createMemoryRepository({
      getInvoices: () => useBillingStore.getState().invoices,
      setInvoices: update => useBillingStore.setState(s => ({ invoices: update(s.invoices) })),
      now: () => new Date().toISOString(),
    }, { failNext: () => (fail ? ((fail = false), 'offline') : null) });
    const { projects } = summarizeProjects(billingTasks, billingSettings, ledgerFromInvoices([]));
    const draft = startDraft(groupByClient(projects)[0], t => t);
    expect((await flaky.saveDraft('s1', draft, '')).ok).toBe(false);
    expect(useBillingStore.getState().invoices).toHaveLength(0);
    expect((await flaky.saveDraft('s1', draft, '')).ok).toBe(true);
    expect(useBillingStore.getState().invoices).toHaveLength(1);
  });
});

it('lists inactive clients in a closed disclosure and moves them back after a project is added', () => {
  const past = { id: 'old-client', name: 'Old client', email: '', address: '', notes: '', archived: false,
    createdAt: '2026-01-01', updatedAt: '2026-01-01' };
  useClientStore.setState(s => ({ clients: [...s.clients, past] }));
  const open = vi.fn();
  render(<ClientsPage onOpen={open} />);
  const section = screen.getByText('Inactive').closest('details')!;
  expect(section).not.toHaveAttribute('open');
  expect(within(section).getByText('Old client')).toBeInTheDocument();
  fireEvent.click(section.querySelector('summary')!);
  fireEvent.click(within(section).getByText('Old client'));
  expect(open).toHaveBeenCalledWith('old-client');
  act(() => useBillingStore.setState(s => ({ settings: [...s.settings, {
    ...s.settings[0], id: 'new-project', tagValue: 'new-project', clientId: past.id, clientName: past.name, createdAt: '2026-12-15',
  }] })));
  expect(screen.getByText('Old client').closest('details')).toBeNull();
});

it('renames a project from its menu without changing task or billing keys', () => {
  const originalTasks = useTaskStore.getState().tasks;
  const originalSettings = useBillingStore.getState().settings;
  const originalInvoices = useBillingStore.getState().invoices;
  render(<ClientDetail clientId={ALDER_ID} onHistory={vi.fn()} onOpenInvoice={vi.fn()} onUnbilled={vi.fn()} onCreateInvoice={vi.fn()} onMessage={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'More for Coast' }));
  fireEvent.click(screen.getByRole('button', { name: 'Rename project…' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Project name' }), { target: { value: 'Coast Film' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByRole('button', { name: 'More for Coast Film' })).toBeInTheDocument();
  expect(useLibraryStore.getState().categories.find(c => c.value === 'coast')?.label).toBe('Coast Film');
  expect(useLibraryStore.getState().categories.find(c => c.value === 'coast/prep')?.label).toBe('Coast Film / Preproduction');
  expect(useTaskStore.getState().tasks).toBe(originalTasks);
  expect(useBillingStore.getState().settings).toBe(originalSettings);
  expect(useBillingStore.getState().invoices).toBe(originalInvoices);
});

it('shows attached charges below when expanding a single-charge fixed-fee project', () => {
  useLibraryStore.setState(s => ({ categories: [...s.categories, { value: 'affirma-dec26', label: 'Affirma Dec26' }] }));
  useBillingStore.setState(s => ({
    settings: [...s.settings, {
      id: 'affirma-s1', tagValue: 'affirma-dec26', billable: true, parentOnly: false, rateType: 'flat',
      hourlyRate: 0, flatRate: 250, clientName: 'Alder Films', clientId: ALDER_ID, currency: 'USD',
      flatItems: [{ id: 'ch-affirma', description: 'Camera package', amount: 250, quantity: 1, readyAt: '2026-12-15' }],
    }],
  }));
  render(<ClientDetail clientId={ALDER_ID} onHistory={vi.fn()} onOpenInvoice={vi.fn()} onUnbilled={vi.fn()} onCreateInvoice={vi.fn()} onMessage={vi.fn()} />);
  expect(screen.queryByRole('table', { name: 'Affirma Dec26 fixed charges' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Affirma Dec26' }));
  const table = screen.getByRole('table', { name: 'Affirma Dec26 fixed charges' });
  expect(within(table).getByDisplayValue('Camera package')).toBeInTheDocument();
  expect(within(table).getByDisplayValue('250')).toBeInTheDocument();
  expect(within(table).getByRole('button', { name: 'Add charge' })).toBeInTheDocument();
});
