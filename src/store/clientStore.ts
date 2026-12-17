import { create } from 'zustand';
import { supabase } from '@/integrations/supabase/client';
import { billingWriteBlocked, clientSetupAllowed } from '@/lib/billing/mode';
import { currentAccountEpoch } from '@/lib/accountEpoch';

export interface Client {
  id: string;
  name: string;
  email: string;
  address: string;
  notes: string;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

interface State {
  clients: Client[];
  loaded: boolean;
  loading: boolean;
  /** When the last load failed, so views retry calmly instead of in a loop. */
  failedAt: number | null;
  load: () => Promise<void>;
  createClient: (input: { name: string; email?: string; address?: string; notes?: string }) => Promise<Client | null>;
  updateClient: (id: string, patch: Partial<Pick<Client, 'name' | 'email' | 'address' | 'notes' | 'archived'>>) => Promise<boolean>;
  deleteClient: (id: string) => Promise<void>;
  /** Find or create a client by name (case-insensitive). Used when migrating from free-text clientName. */
  findOrCreateByName: (name: string) => Promise<Client | null>;
  getById: (id: string | null | undefined) => Client | undefined;
}

function rowToClient(r: import('@/integrations/supabase/types').Tables<'clients'>): Client {
  return {
    id: r.id,
    name: r.name,
    email: r.email || '',
    address: r.address || '',
    notes: r.notes || '',
    archived: !!r.archived,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export const useClientStore = create<State>((set, get) => ({
  clients: [],
  loaded: false,
  loading: false,
  failedAt: null,

  load: async () => {
    if (get().loading) return;
    // A response for an account that is no longer signed in is dropped (see accountEpoch).
    const epoch = currentAccountEpoch();
    set({ loading: true });
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (epoch !== currentAccountEpoch()) return;
      if (!user) { set({ loading: false, loaded: true }); return; }
      const { data, error } = await supabase
        .from('clients')
        .select('*')
        .eq('user_id', user.id)
        .order('name', { ascending: true });
      if (epoch !== currentAccountEpoch()) return;
      if (error) throw error;
      set({ clients: (data || []).map(rowToClient), loaded: true, loading: false, failedAt: null });
    } catch {
      if (epoch !== currentAccountEpoch()) return;
      // Leave loaded false so the next view that needs clients tries again.
      set({ loading: false, failedAt: Date.now() });
    }
  },

  createClient: async ({ name, email = '', address = '', notes = '' }) => {
    // Billing writes follow this build's billing mode (src/lib/billing/mode.ts).
    if (!clientSetupAllowed()) return null;
    const trimmed = name.trim();
    if (!trimmed) return null;
    const epoch = currentAccountEpoch();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user || epoch !== currentAccountEpoch()) return null;
    const { data, error } = await supabase
      .from('clients')
      .insert({ user_id: user.id, name: trimmed, email, address, notes })
      .select()
      .single();
    if (error || !data || epoch !== currentAccountEpoch()) return null;
    const client = rowToClient(data);
    set(s => ({ clients: [...s.clients, client].sort((a, b) => a.name.localeCompare(b.name)) }));
    return client;
  },

  updateClient: async (id, patch) => {
    if (!clientSetupAllowed() || (billingWriteBlocked() && Object.keys(patch).some(k => !['name', 'email', 'address'].includes(k)))) return false;
    const epoch = currentAccountEpoch();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user || epoch !== currentAccountEpoch()) return false;
    const row: Record<string, unknown> = {};
    if (patch.name !== undefined) row.name = patch.name.trim();
    if (patch.email !== undefined) row.email = patch.email;
    if (patch.address !== undefined) row.address = patch.address;
    if (patch.notes !== undefined) row.notes = patch.notes;
    if (patch.archived !== undefined) row.archived = patch.archived;
    const { data, error } = await supabase
      .from('clients')
      .update(row as never)
      .eq('user_id', user.id)
      .eq('id', id)
      .select()
      .single();
    if (error || !data || epoch !== currentAccountEpoch()) return false;
    const client = rowToClient(data);
    set(s => ({
      clients: s.clients.map(c => c.id === id ? client : c).sort((a, b) => a.name.localeCompare(b.name)),
    }));
    return true;
  },

  deleteClient: async (id) => {
    if (billingWriteBlocked()) return;
    const { error } = await supabase.from('clients').delete().eq('id', id);
    if (error) return;
    set(s => ({ clients: s.clients.filter(c => c.id !== id) }));
  },

  findOrCreateByName: async (name) => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const existing = get().clients.find(c => c.name.toLowerCase() === trimmed.toLowerCase());
    if (existing) return existing;
    return get().createClient({ name: trimmed });
  },

  getById: (id) => {
    if (!id) return undefined;
    return get().clients.find(c => c.id === id);
  },
}));
