import { createContext, useRef } from 'react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { logAudit } from '@/utils/auditLog';
import { preserveDeviceCache, blockRecovery } from '@/lib/migrationRecovery';
import { ownedCacheEnabled } from '@/lib/ownedDeviceCache';

// Only the authenticated workspace supplies this action. A sample page must
// never sign out a real session that happens to share its browser.
export const DeviceSignOutContext = createContext<(() => Promise<boolean>) | null>(null);

export function useDeviceSignOut(owner: string | undefined, flush: () => Promise<boolean>) {
  const pending = useRef<Promise<boolean> | null>(null);

  async function finish() {
    if (!owner || import.meta.env.MODE === 'sample') return false;
    const sameAccount = async () => {
      const { data, error } = await supabase.auth.getSession();
      return !error && data.session?.user.id === owner;
    };
    const save = async () => {
      if (!await sameAccount()) {
        toast.error('Your session changed. Check which account is signed in.');
        return false;
      }
      if (!await flush()) {
        toast.error('Changes haven’t synced yet. Reconnect and try signing out again.');
        return false;
      }
      return true;
    };
    try {
      if (!await save()) return false;
      try { if (!ownedCacheEnabled) preserveDeviceCache(localStorage, 'sign-out'); }
      catch { blockRecovery(); return false; }
      await import('@/lib/taskPushClient').then(m => m.revokeTaskPushBeforeSignOut()).catch(() => {});
      // Push revocation may take time. Recheck both the owner and late edits.
      if (!await save()) return false;
      logAudit({ action: 'auth.signed_out' });
      // Leave all stores attached until SIGNED_OUT. A rejected logout must
      // keep the current workspace editable and its sync subscriptions alive.
      const { error } = await supabase.auth.signOut({ scope: 'local' });
      if (error) throw error;
      return true;
    } catch {
      toast.error('Couldn’t sign out. Check your connection and try again.');
      return false;
    }
  }
  return () => pending.current ??= finish().finally(() => { pending.current = null; });
}
