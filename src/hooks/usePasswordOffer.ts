import { create } from 'zustand';

// Only the current code sign-in can offer a new password. An earlier
// dismissal on this device must not suppress someone else's recovery.
export const usePasswordOffer = create<{ userId: string | null }>(() => ({ userId: null }));
