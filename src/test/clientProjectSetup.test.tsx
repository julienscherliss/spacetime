import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { clientProjectOptions, validateClientProjectSetup } from '@/lib/billing/clientProjectSetup';
import { useBillingStore, type Invoice, type TagBillingSettings } from '@/store/billingStore';
import { useClientStore, type Client } from '@/store/clientStore';
import { useLibraryStore } from '@/store/libraryStore';
import { AssignProjectClient, ContactFields } from '@/components/billing/ClientsPage';
import { ClientProjectSetup } from '@/components/billing/ClientProjectSetup';

const client: Client = { id: 'c', name: 'Alder', email: '', address: '', notes: '', archived: false, createdAt: '', updatedAt: '' };
const project = (tagValue: string, patch: Partial<TagBillingSettings> = {}): TagBillingSettings => ({ id: tagValue, tagValue, billable: true, parentOnly: false, rateType: 'flat', hourlyRate: 0, flatRate: 500, flatItems: [{ id: 'stable', description: 'Fee', amount: 500, readyAt: null }], clientName: '', clientId: null, currency: 'USD', ...patch });
const categories = [{ value: 'old', label: 'Old' }, { value: 'new-tag', label: 'New tag' }, { value: 'owned', label: 'Owned' }];
const settings = [project('old'), project('owned', { clientId: 'different', clientName: 'Other' })];
const originalSetup = useBillingStore.getState().setupClientProject;
const originalAdd = useLibraryStore.getState().addCategory;
afterEach(() => { cleanup(); useBillingStore.setState({ setupClientProject: originalSetup, settings: [], invoices: [] }); useLibraryStore.setState({ addCategory: originalAdd }); });

describe('client project setup', () => {
  it('offers unassigned projects and existing tags, never already owned or historically assigned projects', () => {
    expect(clientProjectOptions(categories, settings, [], [client]).map(o => [o.value, o.kind])).toEqual([['old', 'project'], ['new-tag', 'tag']]);
    const earlier = { status: 'paid', clientId: 'c', clientName: 'Alder', items: [{ tagValue: 'old' }] } as Invoice;
    expect(clientProjectOptions(categories, settings, [earlier], [client]).map(o => o.value)).toEqual(['new-tag']);
    expect(validateClientProjectSetup({ tagValue: 'owned', clientId: 'c', mode: 'project' }, categories, settings, [], [client])).toBeTruthy();
    expect(validateClientProjectSetup({ tagValue: 'old', clientId: 'c', mode: 'new', pricing: { kind: 'later' } }, categories, settings, [], [client])).toBeTruthy();
  });
  it('offers independently priced projects even in a nested branch, without offering conversion of an inherited tag', () => {
    const tags = [...categories, { value: 'old/sub', label: 'Old / Sub' }, { value: 'old/sub/included', label: 'Included' }];
    const rows = [...settings, project('old/sub')];
    const options = clientProjectOptions(tags, rows, [], [client]);
    expect(options.map(o => [o.value, o.kind])).toEqual([['old', 'project'], ['old/sub', 'project'], ['new-tag', 'tag']]);
    expect(validateClientProjectSetup({ tagValue: 'old/sub', clientId: 'c', mode: 'project' }, tags, rows, [], [client])).toBeNull();
    expect(validateClientProjectSetup({ tagValue: 'old/sub/included', clientId: 'c', mode: 'tag', pricing: { kind: 'later' } }, tags, rows, [], [client])).toBeTruthy();
  });
  it('offers archived existing projects without changing archive state, but not archived ordinary tags', () => {
    const tags = [...categories, { value: 'gritworks_install', label: 'Gritworks Install', archived: true }, { value: 'unused', label: 'Unused', archived: true }];
    const rows = [...settings, project('gritworks_install')];
    expect(clientProjectOptions(tags, rows, [], [client])).toContainEqual({ value: 'gritworks_install', kind: 'project', label: 'Gritworks Install', archived: true });
    expect(clientProjectOptions(tags, rows, [], [client]).map(o => o.value)).not.toContain('unused');
    expect(validateClientProjectSetup({ tagValue: 'gritworks_install', clientId: 'c', mode: 'project' }, tags, rows, [], [client])).toBeNull();
  });
  it('finds and assigns a nested archived project by its existing name, without creating a tag or changing pricing', async () => {
    const setup = vi.fn(async () => ({ ok: true as const })); const add = vi.fn(); const done = vi.fn();
    const tags = [{ value: 'projects', label: 'Projects' }, { value: 'projects/gritworks-install', label: 'Gritworks Install', archived: true }];
    useBillingStore.setState({ setupClientProject: setup, settings: [project('projects', { clientId: 'other', clientName: 'Other' }), project('projects/gritworks-install')], invoices: [] });
    useClientStore.setState({ clients: [client] }); useLibraryStore.setState({ categories: tags, addCategory: add } as never);
    render(<ClientProjectSetup client={client} onDone={done} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Project' }), { target: { value: 'gritworks_install' } });
    fireEvent.click(screen.getByRole('button', { name: /Gritworks Install Unassigned project \(archived\)/i }));
    expect(screen.getByText(/This tag stays archived/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Assign project' }));
    await waitFor(() => expect(done).toHaveBeenCalledWith('projects/gritworks-install'));
    expect(setup).toHaveBeenCalledWith({ tagValue: 'projects/gritworks-install', clientId: 'c', mode: 'project', pricing: undefined });
    expect(add).not.toHaveBeenCalled();
  });
  it('assigns an existing project without submitting any pricing or creating a second tag', async () => {
    const setup = vi.fn(async () => ({ ok: true as const })); const add = vi.fn(); const done = vi.fn();
    useBillingStore.setState({ setupClientProject: setup, settings, invoices: [] });
    useClientStore.setState({ clients: [client] }); useLibraryStore.setState({ categories, addCategory: add } as never);
    render(<ClientProjectSetup client={client} onDone={done} />);
    fireEvent.click(screen.getByRole('button', { name: /Old Unassigned project/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Assign project' }));
    await waitFor(() => expect(done).toHaveBeenCalledWith('old'));
    expect(setup).toHaveBeenCalledWith({ tagValue: 'old', clientId: 'c', mode: 'project', pricing: undefined });
    expect(add).not.toHaveBeenCalled();
  });
  it('assigns from the unassigned project row and reports failures without changing pricing', async () => {
    const setup = vi.fn().mockResolvedValueOnce({ ok: false, error: 'Try again.' }).mockResolvedValueOnce({ ok: true });
    const message = vi.fn();
    useBillingStore.setState({ setupClientProject: setup });
    useClientStore.setState({ clients: [client] });
    render(<AssignProjectClient project={project('old')} name="Old" onMessage={message} />);
    fireEvent.click(screen.getByRole('button', { name: 'Assign client for Old' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Find client' }), { target: { value: 'ald' } });
    fireEvent.click(screen.getByRole('button', { name: 'Alder' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again.');
    expect(message).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Alder' }));
    await waitFor(() => expect(message).toHaveBeenCalledWith('Old assigned to Alder.'));
    expect(setup).toHaveBeenCalledWith({ tagValue: 'old', clientId: 'c', mode: 'project' });
  });
  it('explicitly converts an existing tag and defaults to decide later', async () => {
    const setup = vi.fn(async () => ({ ok: true as const })); const add = vi.fn();
    useBillingStore.setState({ setupClientProject: setup, settings, invoices: [] });
    useClientStore.setState({ clients: [client] }); useLibraryStore.setState({ categories, addCategory: add } as never);
    render(<ClientProjectSetup client={client} onDone={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /New tag Existing tag/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Make billable' }));
    await waitFor(() => expect(setup).toHaveBeenCalledWith({ tagValue: 'new-tag', clientId: 'c', mode: 'tag', pricing: { kind: 'later' } }));
    expect(add).not.toHaveBeenCalled();
  });
  it('makes the Add email placeholder the actual input, and reports save failure', async () => {
    const save = vi.fn(async () => false);
    render(<ContactFields client={client} onSave={save} />);
    const email = screen.getByPlaceholderText('Add email');
    expect(email).toHaveAttribute('aria-label', 'Email');
    fireEvent.change(email, { target: { value: 'hello@example.test' } }); fireEvent.blur(email);
    await waitFor(() => expect(save).toHaveBeenCalledWith({ email: 'hello@example.test' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('not saved');
  });
  it('does not render fake Add email or address controls when read-only', () => {
    render(<ContactFields client={client} onSave={vi.fn()} readOnly />);
    expect(screen.queryByPlaceholderText('Add email')).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Address' })).toBeNull();
  });
});
