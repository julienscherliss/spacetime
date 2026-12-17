import { afterEach, describe, expect, it, vi } from 'vitest';

/*
 * Switching accounts while a load is in flight: the late response belongs to
 * the previous account and must not land in the new session.
 */

let releaseUser: (user: { id: string } | null) => void = () => {};
const clientRow = { id: 'c1', user_id: 'user-b', name: 'Account B client', email: '', address: '', notes: '', archived: false, created_at: '', updated_at: '' };

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: () => new Promise(resolve => { releaseUser = user => resolve({ data: { user } }); }) },
    from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: [clientRow], error: null }) }) }) }),
  },
}));

afterEach(() => vi.resetModules());

describe('account switch during a load', () => {
  it('drops a client list that arrives after the account changed', async () => {
    const { useClientStore } = await import('@/store/clientStore');
    const { nextAccountEpoch } = await import('@/lib/accountEpoch');
    const pending = useClientStore.getState().load();
    // Account B signs out and account A signs in before B's response arrives.
    nextAccountEpoch();
    useClientStore.setState({ clients: [], loaded: false, loading: false, failedAt: null });
    releaseUser({ id: 'user-b' });
    await pending;
    expect(useClientStore.getState().clients).toEqual([]);
    expect(useClientStore.getState().loaded).toBe(false);
  });

  it('keeps a client list when the account did not change', async () => {
    const { useClientStore } = await import('@/store/clientStore');
    const pending = useClientStore.getState().load();
    releaseUser({ id: 'user-b' });
    await pending;
    expect(useClientStore.getState().clients.map(c => c.name)).toEqual(['Account B client']);
  });
});
