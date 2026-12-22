import { takeRecoveryOwner } from '@/utils/passwordRecovery';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AccountPage } from '@/components/AccountPage';
import { NewPasswordForm } from '@/components/SetPasswordPrompt';
import { supabase } from '@/integrations/supabase/client';

export default function ResetPassword() {
  const [status, setStatus] = useState<'checking' | 'ready' | 'invalid'>('checking');
  const [owner, setOwner] = useState<string | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const navigate = useNavigate();
  useEffect(() => {
    let active = true;
    let recovered = takeRecoveryOwner();
    let revision = 0;
    const check = (id?: string) => {
      if (!active) return;
      setSignedIn(!!id);
      if (!id || id !== recovered) recovered = null;
      setOwner(recovered);
      setStatus(recovered ? 'ready' : 'invalid');
    };
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      revision++;
      if (event === 'PASSWORD_RECOVERY') {
        recovered = session?.user.id ?? null;
        takeRecoveryOwner();
      }
      check(session?.user.id);
    });
    void supabase.auth.getSession().then(({ data, error }) => {
      if (!revision) check(error ? undefined : data.session?.user.id);
    }).catch(() => { if (!revision) check(); });
    return () => { active = false; subscription.unsubscribe(); };
  }, []);

  if (status === 'checking') return <AccountPage title="Checking your link…" />;
  if (!owner && signedIn) return (
    <AccountPage title="This link is unavailable" description="You’re already signed in. To change your password, open Settings and go to Account.">
      <Link className="lp-button" to="/app#account">Open account settings</Link>
    </AccountPage>
  );
  if (!owner) return (
    <AccountPage title="This link is unavailable" description="Sign in with an email code to set a new password.">
      <Link className="lp-button" to="/auth" state={{ code: true }}>Use an email code</Link>
    </AccountPage>
  );
  return <AccountPage title="Set a new password">
    <NewPasswordForm key={owner} userId={owner} onSuccess={() => navigate('/app', { replace: true })} />
  </AccountPage>;
}
