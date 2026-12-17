import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getUser: async () => ({ data: { user: null } }), onAuthStateChange: vi.fn() } } }));

/*
 * Upgrading from release 30: the old "hide tasks due in more than 10 days"
 * switch (hideFutureTasks) becomes the due horizon. true → 10d; false or
 * absent → all; a valid saved dueHorizon always wins.
 */
describe('Library due horizon after an upgrade', () => {
  it('maps the release 30 switch and keeps a newer choice', async () => {
    const { normalizeLibraryDueHorizon } = await import('@/store/libraryStore');
    expect(normalizeLibraryDueHorizon(undefined, true)).toBe('10d');
    expect(normalizeLibraryDueHorizon(undefined, false)).toBe('all');
    expect(normalizeLibraryDueHorizon(undefined, undefined)).toBe('all');
    expect(normalizeLibraryDueHorizon('30d', true)).toBe('30d');
    expect(normalizeLibraryDueHorizon('all', true)).toBe('all');
    expect(normalizeLibraryDueHorizon('90d', true)).toBe('10d');
    expect(normalizeLibraryDueHorizon(null, 'true')).toBe('all');
  });
});
