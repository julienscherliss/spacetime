import { toast } from 'sonner';
import { clearLinkIntent, confirmLink, pendingLink } from '@/utils/accountLinking';
import { AccountPage } from '@/components/AccountPage';
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase, usesOwnedAuth } from '@/integrations/supabase/client';

import { NATIVE_SCHEME_CALLBACK } from '@/utils/authEnvironment';

export default function AuthCallback() {
  const navigate = useNavigate();
  const [status, setStatus] = useState<'redirecting' | 'manual' | 'completing' | 'error'>('redirecting');
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    const search = window.location.search;
    const hash = window.location.hash;
    const params = new URLSearchParams(search);

    const code = params.get('code');
    const fragment = new URLSearchParams(hash.slice(1));
    const authError = params.get('error') || fragment.get('error');
    const nativeBridge = params.get('native') === '1';

    const link = !nativeBridge && pendingLink();
    if (link) {
      let active = true;
      setStatus('completing');
      const failure = params.get('error_code') || fragment.get('error_code') || authError || undefined;
      // getUser waits for the SDK to finish processing the web callback.
      void confirmLink(link, failure).then(message => {
        if (!active) return;
        clearLinkIntent();
        toast.message(message);
        navigate('/app#account', { replace: true });
      });
      return () => { active = false; };
    }
    if (authError) {
      setStatus('error');
      setErrorMessage(authError === 'access_denied' ? 'Sign-in was cancelled.' : 'Sign-in could not be completed. Please try again.');
      return;
    }

    const hasTokens = hash.includes('access_token');

    // Supabase can finish PKCE and remove ?code before React mounts.
    // Always check the resulting session on owned callbacks, even on reload.
    if (usesOwnedAuth && !nativeBridge) {
      let active = true;
      setStatus('completing');
      const failed = () => {
        if (!active) return;
        setStatus('error');
        setErrorMessage('Sign-in could not be completed. Please try again in the same browser.');
      };
      void supabase.auth.getSession().then(({ data, error }) => {
        if (error || !data.session) return failed();
        if (active) navigate('/app', { replace: true });
      }).catch(failed);
      return () => { active = false; };
    }

    if (code) {
      const nativeUrl = `${NATIVE_SCHEME_CALLBACK}?code=${encodeURIComponent(code)}`;

      if (nativeBridge) {
        console.debug('[AuthCallback] native bridge detected, returning to app');
        window.location.replace(nativeUrl);

        const manualTimer = window.setTimeout(() => {
          setStatus('manual');
        }, 1200);

        return () => window.clearTimeout(manualTimer);
      }

      setStatus('completing');
      supabase.auth.exchangeCodeForSession(code)
        .then(({ error }) => {
          if (error) {
            console.error('[AuthCallback] exchangeCodeForSession error:', error.message);
            setStatus('error');
            setErrorMessage(error.message);
            return;
          }
          navigate('/', { replace: true });
        })
        .catch((e: any) => {
          setStatus('error');
          setErrorMessage(e.message || 'Failed to complete sign in');
        });
      return;
    }

    if (hasTokens && !usesOwnedAuth) {
      const hashParams = new URLSearchParams(hash.slice(1));
      const access_token = hashParams.get('access_token');
      const refresh_token = hashParams.get('refresh_token');

      if (access_token && refresh_token) {
        supabase.auth.setSession({ access_token, refresh_token }).then(({ error }) => {
          if (error) {
            setStatus('error');
            setErrorMessage(error.message);
          } else {
            navigate('/', { replace: true });
          }
        });
      } else {
        navigate('/', { replace: true });
      }
      return;
    }

    navigate('/', { replace: true });
  }, [navigate]);

  const manualOpenUrl = (() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    if (code) return `${NATIVE_SCHEME_CALLBACK}?code=${encodeURIComponent(code)}`;
    return null;
  })();

  if (status === 'error') return (
    <AccountPage title="Couldn’t sign in" description={errorMessage}>
      <button className="lp-button" onClick={() => navigate('/auth', { replace: true })}>Try again</button>
    </AccountPage>
  );
  if (status === 'manual') return (
    <AccountPage title="You’re signed in" description="Return to Spacetime to continue.">
      {manualOpenUrl && <a href={manualOpenUrl} className="lp-button">Open Spacetime</a>}
    </AccountPage>
  );
  return <AccountPage title={status === 'redirecting' ? 'Returning to the app…' : 'Signing in…'} />;
}
