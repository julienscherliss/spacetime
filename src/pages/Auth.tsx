import { enabled as betaEnabled } from '@/beta/research';
import { clearLinkIntent } from '@/utils/accountLinking';
import { useState, useRef, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { usePasswordOffer } from '@/hooks/usePasswordOffer';
import { AccountPage } from '@/components/AccountPage';
import { supabase, usesOwnedAuth } from '@/integrations/supabase/client';
import { isNativePlatform, nativeGoogleSignIn } from '@/utils/nativeAuth';
import { appleSignInMode, signInWithApple } from '@/utils/appleSignIn';
import { sendEmailOtp, verifyEmailOtp } from '@/utils/emailOtp';
import { ArrowUpRight } from 'lucide-react';
import { toast } from 'sonner';
import { getAuthRedirectOrigin, getAuthCallbackUrl, debugLogAuthEnv } from '@/utils/authEnvironment';

type Step = 'entry' | 'otp' | 'code-request' | 'confirm';
const preview = import.meta.env.MODE === 'sample';

// A correction to a mistyped address should work immediately. Keep the
// original deadline if the user switches back, including after backgrounding.
function useResendCountdown(email: string) {
  const address = email.trim().toLowerCase();
  const [deadlines, setDeadlines] = useState(() => new Map<string, number>());
  const deadline = deadlines.get(address) ?? 0;
  const [now, setNow] = useState(Date.now);
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  const counting = seconds > 0;
  useEffect(() => {
    if (!counting) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [deadline, counting]);
  function start() {
    const sentAt = Date.now();
    setNow(sentAt);
    setDeadlines(previous => new Map(previous).set(address, sentAt + 60000));
  }
  return [seconds, start] as const;
}

export default function Auth() {
  const location = useLocation();
  const fromLanding = location.state?.signup || location.state?.plan;
  const [mode, setMode] = useState<'login' | 'signup'>(fromLanding ? 'signup' : 'login');
  const [email, setEmail] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const native = isNativePlatform();
  const showApple = preview || !!appleSignInMode();

  const [step, setStep] = useState<Step>(location.state?.code ? 'code-request' : 'entry');
  const [otpCode, setOtpCode] = useState('');
  const [otpAttempts, setOtpAttempts] = useState(0);
  const [resendCooldown, startCooldown] = useResendCountdown(email);
  const [confirmationWait, startConfirmationWait] = useResendCountdown(email);
  const [resent, setResent] = useState(false);
  const otpInputRef = useRef<HTMLInputElement | null>(null);

  const confirmationRedirect = () => usesOwnedAuth ? getAuthCallbackUrl() : getAuthRedirectOrigin();

  async function resendConfirmation() {
    if (preview || loading || confirmationWait > 0) return;
    setErrorMessage('');
    setResent(false);
    setLoading(true);
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup', email, options: { emailRedirectTo: confirmationRedirect() },
      });
      if (error) throw error;
      setResent(true);
      startConfirmationWait();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Could not send the confirmation email. Please try again.');
      if (error && typeof error === 'object' && 'status' in error && error.status === 429) startConfirmationWait();
    } finally {
      setLoading(false);
    }
  }

  // Auto-focus OTP input
  useEffect(() => {
    if (step === 'otp') {
      otpInputRef.current?.focus();
    }
  }, [step]);

  const sendOtp = async () => {
    if (loading) return;
    setErrorMessage('');
    if (preview) { setStep('otp'); return; }
    if (!email) { setErrorMessage('Enter your email first'); return; }
    if (resendCooldown > 0) {
      setErrorMessage(`Please wait ${resendCooldown}s before requesting another code.`);
      return;
    }

    setLoading(true);
    try {
      const { error } = await sendEmailOtp(email);
      if (error) {
        const msg = (error.message || '').toLowerCase();
        if (msg.includes('rate') || msg.includes('too many')) {
          startCooldown();
          setErrorMessage('Too many requests. Please wait a minute before trying again.');
        } else {
          setErrorMessage('Couldn’t send a code. Check the email on your account and try again.');
        }
        return;
      }
      setStep('otp');
      otpInputRef.current?.focus();
      setOtpCode('');
      setOtpAttempts(0);
      startCooldown();
    } catch (err: any) {
      setErrorMessage(err.message || 'Network error. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleOtpChange = (value: string) => {
    // Accept alphanumeric codes and strip whitespace. Preserve case and
    // pass token to Supabase exactly as received.
    const cleaned = value.replace(/\s+/g, '').slice(0, 12);
    setOtpCode(cleaned);
  };

  const handleVerifyOtp = async () => {
    if (preview || loading) return;
    setErrorMessage('');
    const token = otpCode.trim();
    if (token.length < 6) { setErrorMessage('Enter the full code from your email'); return; }
    if (otpAttempts >= 5) { setErrorMessage('Too many attempts. Request a new code.'); return; }

    setLoading(true);
    try {
      // Unified email OTP verification — see src/utils/emailOtp.ts.
      const { error, userId } = await verifyEmailOtp(email, token);
      if (error) {
        const msg = (error.message || '').toLowerCase();
        setOtpAttempts(a => a + 1);
        if (otpAttempts >= 4) {
          setErrorMessage('Too many attempts. Request a new code.');
        } else if (msg.includes('expired') && !msg.includes('invalid')) {
          setErrorMessage('Code expired. Request a new one.');
        } else if (msg.includes('rate') || msg.includes('too many')) {
          setErrorMessage('Too many attempts. Please wait before trying again.');
        } else if (msg.includes('invalid') || msg.includes('token')) {
          setErrorMessage('Invalid code. Try again.');
        } else {
          setErrorMessage(error.message || 'Verification failed');
        }
        return;
      }
      if (userId) usePasswordOffer.setState({ userId });
    } catch (err: any) {
      setErrorMessage(err.message || 'Network error. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (preview || loading || !email || !password) return;
    setErrorMessage('');
    setLoading(true);
    debugLogAuthEnv('emailAuth');
    try {
      if (mode === 'signup') {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: { full_name: name },
            emailRedirectTo: confirmationRedirect(),
          },
        });
        if (error) throw error;
        if (data.user && data.user.identities && data.user.identities.length === 0) {
          setErrorMessage('An account with this email already exists. Try signing in or resetting your password.');
          setPassword('');
          setMode('login');
          return;
        }
        if (!data.session) {
          startConfirmationWait();
          setResent(false);
          setStep('confirm');
          setPassword('');
          return;
        }
        toast.success('Welcome to Spacetime');
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error?.code === 'email_not_confirmed') {
          setPassword('');
          setResent(false);
          setStep('confirm');
          return;
        }
        if (error) throw error;
      }
    } catch (err: any) {
      setErrorMessage(err.code === 'invalid_credentials' ? 'Check your email and password, or sign in with a code.' :
        err.message || 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  async function handleApple() {
    if (preview || loading) return;
    clearLinkIntent();
    setErrorMessage('');
    setLoading(true);
    try {
      await signInWithApple();
    } catch {
      setErrorMessage('Couldn’t sign in with Apple. Please try again or use your usual sign-in method.');
    } finally {
      setLoading(false);
    }
  }

  const handleGoogle = async () => {
    if (preview || loading) return;
    clearLinkIntent();
    setErrorMessage('');
    setLoading(true);
    debugLogAuthEnv('googleSignIn');
    try {
      if (usesOwnedAuth) {
        if (native) {
          await nativeGoogleSignIn();
        } else {
          const { error } = await supabase.auth.signInWithOAuth({
            provider: 'google',
            options: { redirectTo: getAuthCallbackUrl(), queryParams: { prompt: 'select_account' } },
          });
          if (error) throw error;
        }
        setLoading(false);
        return;
      }
      if (native) {
        setErrorMessage('Google sign-in is not yet available on mobile. Please use email/password or sign in on the web app.');
        setLoading(false);
        return;
      }
      const redirectOrigin = getAuthRedirectOrigin();
      const { lovable } = await import('@/integrations/lovable/index');
      const result = await lovable.auth.signInWithOAuth('google', { redirect_uri: redirectOrigin });
      if (result.error) {
        setErrorMessage(result.error.message || 'Google sign-in failed');
        setLoading(false);
        return;
      }
      if (!result.redirected) setLoading(false);
    } catch (err: any) {
      setErrorMessage(err.message || 'Google sign-in failed');
      setLoading(false);
    }
  };


  const signup = mode === 'signup';
  function switchTo(next: 'login' | 'signup', nextStep: Step = 'entry') {
    setStep(nextStep);
    setMode(next);
    setErrorMessage('');
    setPassword('');
    setOtpCode('');
    setOtpAttempts(0);
  }
  const error = errorMessage && <p role="alert" className="account-error">{errorMessage}</p>;
  const previewNote = preview && <p className="account-preview">Preview only. Sign-in and registration are disabled.</p>;
  const emailField = (
    <label>Email
      <input type="email" name="email" value={preview && step === 'code-request' ? 'casey@example.invalid' : email} onChange={e => setEmail(e.target.value)}
        autoComplete="email" autoCapitalize="none" required readOnly={preview || loading} />
    </label>
  );
  const back = <div className="account-switch"><button disabled={loading} onClick={() => switchTo('login')}>Back to sign in</button></div>;

  if (step === 'confirm') return (
    <AccountPage action={back} title="Check your email" description={<>Follow the link we sent to {email} to finish creating your account.</>}>
      {error}
      {resent && <p role="status">Confirmation email sent again. Check your spam folder, too.</p>}
      <div className="account-secondary">
        <button disabled={loading || confirmationWait > 0} onClick={resendConfirmation}>
          {confirmationWait ? `Resend in ${confirmationWait}s` : loading ? 'Sending…' : 'Resend confirmation email'}
        </button>
        <button disabled={loading} onClick={() => switchTo('signup')}>Change email</button>
      </div>
    </AccountPage>
  );
  if (step === 'code-request') return (
    <AccountPage action={back} title="Sign in with a code" description="Use the email on your Spacetime account. You can set a new password after signing in.">
      <form onSubmit={e => { e.preventDefault(); void sendOtp(); }}>
        {emailField}
        {error}
        <button className="lp-button" disabled={loading || resendCooldown > 0}>
          {resendCooldown ? `Send again in ${resendCooldown}s` : loading ? 'Sending…' : 'Email me a code'}
        </button>
      </form>
      {previewNote}
    </AccountPage>
  );
  if (step === 'otp') return (
    <AccountPage action={back} title="Check your email" description={<>Enter the newest code sent to {preview ? 'casey@example.invalid' : email}.</>}>
      <form onSubmit={e => { e.preventDefault(); void handleVerifyOtp(); }}>
        <label>Sign-in code
          <input ref={otpInputRef} autoComplete="one-time-code" autoCorrect="off" autoCapitalize="none"
            spellCheck={false} required value={otpCode} onChange={e => handleOtpChange(e.target.value)}
            readOnly={loading || preview} />
        </label>
        {otpAttempts >= 5 && !errorMessage ? <p role="alert" className="account-error">Too many attempts. Request a new code.</p> : error}
        <button className="lp-button" disabled={loading || otpAttempts >= 5 || otpCode.length < 6}>
          {loading ? 'Checking…' : 'Sign in'}
        </button>
      </form>
      <div className="account-secondary">
        <button disabled={loading || resendCooldown > 0} onClick={() => void sendOtp()}>
          {resendCooldown ? `Resend in ${resendCooldown}s` : 'Resend code'}
        </button>
        <button disabled={loading} onClick={() => switchTo('login', 'code-request')}>Change email</button>
      </div>
      {previewNote}
    </AccountPage>
  );

  return (
    <AccountPage title={signup ? 'Create an account' : 'Welcome back'}
      description={signup ? (betaEnabled
        ? 'Free for 7 days. No card required. Earn another week with the optional questionnaire in Settings.'
        : 'Free for 7 days. No card required. You choose whether to subscribe.') : showApple ? 'Use the same sign-in method on every device to see your schedule.' : 'Use the same email on every device to see your schedule.'}
      action={<div className="account-switch">
        <span>{signup ? 'Already have an account?' : 'New to Spacetime?'} </span>
        <button disabled={loading} onClick={() => switchTo(signup ? 'login' : 'signup')}>{signup ? 'Sign in' : 'Sign up'}</button>
      </div>}>
      {(!native || usesOwnedAuth) && <>
        {showApple && (
          <button type="button" className="lp-button account-apple" onClick={handleApple} disabled={loading || preview}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
              <path d="M17.05 12.54c-.03-2.86 2.34-4.25 2.45-4.32-1.34-1.96-3.42-2.23-4.16-2.25-1.75-.18-3.45 1.05-4.34 1.05-.91 0-2.29-1.03-3.77-1-1.91.03-3.7 1.14-4.68 2.86-2.02 3.5-.51 8.65 1.42 11.48.97 1.39 2.1 2.94 3.58 2.88 1.45-.06 1.99-.92 3.74-.92 1.74 0 2.25.92 3.76.89 1.55-.03 2.53-1.4 3.46-2.8 1.12-1.59 1.57-3.16 1.59-3.24-.04-.01-3.02-1.15-3.05-4.63ZM14.2 4.1c.77-.96 1.3-2.26 1.15-3.58-1.12.05-2.53.78-3.34 1.72-.72.83-1.36 2.18-1.2 3.45 1.26.09 2.58-.64 3.39-1.59Z" />
            </svg>
            Continue with Apple
          </button>
        )}
        <button className="lp-button account-provider" onClick={handleGoogle} disabled={loading || preview}>
            <svg viewBox="0 0 24 24" aria-hidden="true" width="18" height="18">
              <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 01-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"/>
              <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
              <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
              <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
            </svg>
          Continue with Google
        </button>
        <div className="account-divider">or</div>
      </>}
      <form onSubmit={handleEmailAuth}>
        {signup && <label><span>Name <small>(optional)</small></span>
          <input autoComplete="name" name="name" value={name} readOnly={preview || loading} onChange={e => setName(e.target.value)} />
        </label>}
        {emailField}
        <label><span>Password {signup && <small>(6 or more characters)</small>}</span>
          <input type="password" name="password" autoComplete={signup ? 'new-password' : 'current-password'}
            required minLength={6} value={password} readOnly={preview || loading} onChange={e => setPassword(e.target.value)} />
        </label>
        {error}
        <button className="lp-button" disabled={loading || preview}>
          {loading ? 'Please wait…' : signup ? 'Start free trial' : 'Sign in'}<ArrowUpRight aria-hidden="true" />
        </button>
      </form>
      {!signup && <div className="account-secondary">
        <button disabled={loading} onClick={() => switchTo('login', 'code-request')}>Forgot password? Sign in with a code</button>
      </div>}
      {previewNote}
    </AccountPage>
  );
}
