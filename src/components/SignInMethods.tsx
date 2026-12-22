import { useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { canLink, changeMethod, hasBackup, hasMethod, providerNames, type Provider } from '@/utils/accountLinking';
import './signInMethods.css';

type Props = { user: User; refresh: () => void; preview?: boolean };
type Change = { provider: Provider; remove: boolean; account: User };

export function SignInMethods({ user, refresh, preview = false }: Props) {
  const [change, setChange] = useState<Change | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [demo, setDemo] = useState<Provider[]>(['google']);
  const backup = preview || hasBackup(user);
  async function confirm() {
    if (!change || busy) return;
    const { provider, remove } = change;
    setBusy(true);
    try {
      if (preview) {
        setDemo(prev => remove ? prev.filter(p => p !== provider) : [...prev, provider]);
        setNotice('Preview only. Your account is unchanged.');
      } else {
        setNotice(await changeMethod(change.account, provider, remove) ?? '');
        refresh();
      }
    } finally {
      setChange(null);
      setBusy(false);
    }
  }
  return (
    <section aria-label="Sign-in methods" className="sign-in-methods">
      {user.email && <p className="method-email">{user.email}</p>}
      <p>Use any linked method to open this schedule.</p>
      {(['google', 'apple'] as const).map(provider => {
        const name = providerNames[provider];
        const linked = preview ? demo.includes(provider) : hasMethod(user, provider);
        const available = preview || canLink(provider);
        const action = linked ? 'Remove' : 'Link';
        return (
          <div className="method-row" key={provider}>
            <span>{name}</span>
            {linked && <span className="method-status">Linked</span>}
            {(linked ? backup : available) ? (
              <button type="button" aria-label={action + ' ' + name} disabled={busy}
                onClick={() => { setNotice(''); setChange({ provider, remove: linked, account: user }); }}>{action}</button>
            ) : !linked && <span className="method-status">{provider === 'apple' ? 'Link on iPhone' : 'Link on the web'}</span>}
          </div>
        );
      })}
      {change && change.account.id === user.id && change.account.email === user.email && (
        <div className="method-confirm">
          <p>{change.remove
            ? <>Remove {providerNames[change.provider]} from this account? Make sure you can sign in with a code sent to {user.email}. Your tasks and subscription will stay here.</>
            : <>Link {providerNames[change.provider]} to {user.email || 'this schedule'}? This adds another way to sign in. It won’t combine two accounts.</>}</p>
          <div>
            <button type="button" disabled={busy} onClick={() => setChange(null)}>Cancel</button>
            <button type="button" disabled={busy} onClick={confirm}>
              {busy ? 'Please wait…' : (change.remove ? 'Confirm removal' : 'Continue with ' + providerNames[change.provider])}
            </button>
          </div>
        </div>
      )}
      {notice && <p role="status" className="method-notice">{notice}</p>}
    </section>
  );
}
