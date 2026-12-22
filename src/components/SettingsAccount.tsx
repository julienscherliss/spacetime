import { useContext, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { toast } from 'sonner';
import { DeviceSignOutContext } from '@/hooks/deviceSignOut';
import { AppEntryAccountContext } from '@/hooks/useAppEntryNavigation';
import { supabase } from '@/integrations/supabase/client';
import { linkingEnabled } from '@/utils/accountLinking';
import { SignInMethods } from './SignInMethods';

interface AccountProps {
  account: User | null;
  failed: boolean;
  refresh: () => void;
}

// Unmount the form on back, dismissal or account switch, including any password fields.
export function SettingsAccount({ account, failed, refresh }: AccountProps) {
  const signOut = useContext(DeviceSignOutContext);
  const owner = useContext(AppEntryAccountContext);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);

  if (import.meta.env.MODE === 'sample') {
    return <SignInMethods preview user={{ email: 'casey@example.com' } as User} refresh={refresh} />;
  }
  if (!owner || !account || account.id !== owner) {
    return <section>{failed || !owner
      ? <button className="ss-action" onClick={refresh}>Couldn’t load your account. Try again</button>
      : <p role="status">Checking account…</p>}</section>;
  }

  const email = account.email;
  const emailLogin = account.identities?.some(i => i.provider === 'email') || account.app_metadata?.provider === 'email';
  const action = emailLogin ? 'Change password' : 'Set password';

  async function verifyEmail() {
    if (!email || sending) return;
    setSending(true);
    try {
      const { error } = await supabase.auth.resend({ type: 'signup', email });
      if (error) throw error;
      toast.success('Verification email sent');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send verification');
    } finally {
      setSending(false);
    }
  }

  async function updatePassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const password = String(data.get('password') ?? '');
    const current = String(data.get('current') ?? '');
    if (busy || !owner) return;
    if (password.length < 6) return toast.error('Password must be at least 6 characters');
    if (password !== data.get('confirm')) return toast.error('Passwords do not match');
    setBusy(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session || session.user.id !== owner) throw new Error('Session expired. Please sign in again.');
      if (emailLogin) {
        if (!current || !session.user.email) throw new Error('Enter your current password.');
        const { data: verified, error } = await supabase.auth.signInWithPassword({
          email: session.user.email, password: current,
        });
        if (error || verified.user?.id !== owner) throw new Error('Current password is incorrect');
      }
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      toast.success('Password updated');
      setEditing(false);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update password');
    } finally {
      setBusy(false);
    }
  }

  async function leave(recover: boolean) {
    if (busy || !signOut) return;
    setBusy(true);
    try {
      if (await signOut() && recover) toast.success('Signed out on this device. Choose “Forgot password?” to get an email code.');
    } finally {
      setBusy(false);
    }
  }

  if (editing) return <section>
    <h3>{action}</h3>
    {!emailLogin && <p>Setting a password lets you also sign in by email.</p>}
    <form onSubmit={updatePassword} className="ss-password">
      {emailLogin && <input name="current" type="password" autoComplete="current-password"
        aria-label="Current password" placeholder="Current password" required />}
      <input name="password" type="password" autoComplete="new-password" minLength={6}
        aria-label="New password" placeholder="New password" required />
      <input name="confirm" type="password" autoComplete="new-password" minLength={6}
        aria-label="Confirm new password" placeholder="Confirm new password" required />
      <div className="ss-line">
        <button type="button" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
        <button className="ss-link" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Update'}</button>
      </div>
    </form>
  </section>;

  return <>
    {linkingEnabled()
      ? <SignInMethods user={account} refresh={refresh} />
      : <section><h3>{email}</h3></section>}
    {!account.email_confirmed_at && emailLogin && email && <section>
      <p>Verify your email for password recovery and account security.</p>
      <button className="ss-action" disabled={sending} onClick={verifyEmail}>
        {sending ? 'Sending…' : 'Send verification email'}
      </button>
    </section>}
    <section>
      <button className="ss-action" disabled={busy} onClick={() => setEditing(true)}>{action}</button>
      {signOut && <>
        <button className="ss-action" disabled={busy} onClick={() => leave(true)}>Forgot your password? Sign out and use a code</button>
        <button className="ss-action" disabled={busy} onClick={() => leave(false)}>Sign out on this device</button>
      </>}
    </section>
  </>;
}
