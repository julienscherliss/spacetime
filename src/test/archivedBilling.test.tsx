import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useBillingOverview } from '@/hooks/useBillingData';
import { useBillingStore, type TagBillingSettings } from '@/store/billingStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useTaskStore, type Task } from '@/store/taskStore';
import { useEarlierWorkStore } from '@/store/earlierWorkStore';

const billing = useBillingStore.getState();
const library = useLibraryStore.getState();
const tasks = useTaskStore.getState();
const earlier = useEarlierWorkStore.getState();
afterEach(() => {
  useBillingStore.setState(billing);
  useLibraryStore.setState(library);
  useTaskStore.setState(tasks);
  useEarlierWorkStore.setState(earlier);
});

describe('archived tags retain billing ownership', () => {
  it('keeps an archived project and its work at exactly the same balance', () => {
    const setup = (tagValue: string, hourlyRate: number): TagBillingSettings => ({
      id: tagValue, billable: true, parentOnly: false, tagValue, clientId: 'client', clientName: 'Alder',
      rateType: 'hourly', hourlyRate, flatRate: 0, flatItems: [], currency: 'USD',
    });
    useBillingStore.setState({ settings: [setup('work', 50), setup('work/project', 100)], invoices: [], loaded: true, loadError: null });
    useLibraryStore.setState({ categories: [{ value: 'work', label: 'Work' }, { value: 'work/project', label: 'Project' }] });
    useTaskStore.setState({ tasks: [{ id: 'task', date: '2026-12-01', category: 'work/project', duration: 60, completed: true } as Task] });
    useEarlierWorkStore.setState({ model: 'automatic', answers: [], decisions: [] });
    const { result, unmount } = renderHook(() => useBillingOverview());
    const balances = () => result.current.projects.map(p => [p.tag, p.amountMinor]);
    const before = balances();
    expect(before).toContainEqual(['work/project', 10000]);
    act(() => useLibraryStore.getState().archiveCategory('work/project'));
    expect(balances()).toEqual(before);
    act(() => useLibraryStore.getState().unarchiveCategory('work/project'));
    expect(balances()).toEqual(before);
    unmount();
  });
});
