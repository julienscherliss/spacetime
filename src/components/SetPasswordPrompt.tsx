import { useState, type FormEvent } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { usePasswordOffer } from '@/hooks/usePasswordOffer';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import '@/pages/landing.css';
import './account.css';

export function NewPasswordForm({ userId, onSuccess, onSkip }: { userId: string; onSuccess: () => void; onSkip?: () => void }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (loading) return;
    if (password !== confirm) { setError('Passwords do not match.'); return; }
    setLoading(true);
    setError('');
    try {
      const current = await supabase.auth.getSession();
      if (current.error || current.data.session?.user.id !== userId) {
        setError('Your session changed. Sign in again to set a password.');
        return;
      }
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      toast.success('Password updated');
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t update your password. Please try again.');
    } finally {
      setLoading(false);
    }
  }
  return <form onSubmit={submit}>
    <label><span>New password <small>(6 or more characters)</small></span>
      <input type="password" readOnly={loading} required minLength={6} autoComplete="new-password"
        value={password} onChange={e => setPassword(e.target.value)} />
    </label>
    <label>Confirm password
      <input type="password" readOnly={loading} required minLength={6} autoComplete="new-password"
        value={confirm} onChange={e => setConfirm(e.target.value)} />
    </label>
    {error && <p className="account-error" role="alert">{error}</p>}
    <button className="lp-button" disabled={loading}>{loading ? 'Saving…' : 'Save password'}</button>
    {onSkip && <div className="account-secondary"><button type="button" disabled={loading} onClick={onSkip}>Skip for now</button></div>}
  </form>;
}

export function SetPasswordPrompt({ userId }: { userId: string }) {
  const open = usePasswordOffer(s => s.userId === userId);
  const close = () => usePasswordOffer.setState({ userId: null });
  return <Dialog.Root open={open} onOpenChange={v => { if (!v) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="landing account-overlay">
        <Dialog.Content className="account-form">
          <Dialog.Title>Set a new password?</Dialog.Title>
          <Dialog.Description>You’re signed in. You can keep using email codes or choose a new password.</Dialog.Description>
          <NewPasswordForm userId={userId} onSkip={close} onSuccess={close} />
        </Dialog.Content>
      </Dialog.Overlay>
    </Dialog.Portal>
  </Dialog.Root>;
}
