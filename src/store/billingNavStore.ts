import { create } from 'zustand';

/*
 * "Billing settings" from a tag, anywhere in Spacetime: remember which client
 * and project to show, then ask the app to open Billing. Billing takes the
 * request when it opens.
 */
export interface BillingRequest { clientId: string | null; tag?: string }

interface State {
  request: BillingRequest | null;
  take: () => BillingRequest | null;
  /** Projects with pricing edits not saved yet (by name), so leaving can ask first. */
  unsaved: string[];
  setUnsaved: (name: string, on: boolean) => void;
}

export const useBillingNavStore = create<State>((set, get) => ({
  request: null,
  take: () => { const r = get().request; if (r) set({ request: null }); return r; },
  unsaved: [],
  setUnsaved: (name, on) => set(s => {
    const has = s.unsaved.includes(name);
    if (on === has) return s;
    return { unsaved: on ? [...s.unsaved, name] : s.unsaved.filter(n => n !== name) };
  }),
}));

export function openBillingFor(request: BillingRequest) {
  useBillingNavStore.setState({ request });
  window.dispatchEvent(new CustomEvent('open-billing'));
}
