import {expireRegistration} from '@/beta/metaSignup';
import { BetaGate } from '@/beta/BetaGate';
import { enabled as betaEnabled, visit } from '@/beta/research';
import { startTransactionListener } from '@/utils/iapClient';
import { DeviceSignOutContext, useDeviceSignOut } from '@/hooks/deviceSignOut';
import { TutorialAccountContext } from '@/tutorial/tutorialStore';
import { TaskPushPilotBridge } from "@/components/TaskPushPilotBridge";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useColorSchemeStore, loadColorSchemeFromRemote, subscribeColorSchemeRealtime, setColorSchemeUser } from "@/store/colorSchemeStore";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes, Navigate } from "react-router-dom";
import { toast } from "sonner";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TaskPushDiagnostics } from "@/components/TaskPushDiagnostics";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useAuth } from "@/hooks/useAuth";
import { useTimezoneStore } from "@/store/timezoneStore";
import { useDataSync } from "@/hooks/useDataSync";
import { isNativePlatform, setupDeepLinkListener } from "@/utils/nativeAuth";
import { SubscriptionContext, useSubscription } from "@/hooks/useSubscription";
import { Paywall } from "@/components/Paywall";
import { SetPasswordPrompt } from "@/components/SetPasswordPrompt";
import { primeSoundEngine } from "@/utils/soundEngine";
import Index from "./pages/Index.tsx";
import Auth from "./pages/Auth.tsx";
import Landing from "./pages/Landing.tsx";
import ResetPassword from "./pages/ResetPassword.tsx";
import AuthCallback from "./pages/AuthCallback.tsx";
import NotFound from "./pages/NotFound.tsx";
import Privacy from "./pages/Privacy.tsx";
import Terms from "./pages/Terms.tsx";
import Universe from "./pages/Universe.tsx";
import { LibraryDueDatePrompt } from "@/components/LibraryDueDatePrompt";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { isElectron } from "@/utils/nativePlatform";
import { ElectronDragRegion } from "@/components/ElectronDragRegion";
import { DesktopUpdateNotice } from '@/components/DesktopUpdateNotice';

import { AppEntryAccountContext } from '@/hooks/useAppEntryNavigation';

const queryClient = new QueryClient();

function AuthGuard({ children }: { children: React.ReactNode }) {
  const { user, loading: authLoading } = useAuth();
  const [retrying, setRetrying] = useState(false);
  const billing = useSubscription(user?.id ?? null, !authLoading);
  const { subscription, hasAccess, accessUnavailable, loading: subLoading, refresh } = billing;
  const [searchParams, setSearchParams] = useSearchParams();
  const checkout = searchParams.get('checkout');
  const [timedOut, setTimedOut] = useState(false);
  const paid = hasAccess && subscription?.payment_source === 'stripe' &&
    !!subscription.stripe_subscription_id && ['active', 'cancelling', 'trialing'].includes(subscription.status);
  const confirming = checkout === 'success' && !paid;
  const dataSync = useDataSync(user, authLoading);
  const [slowStartup, setSlowStartup] = useState(false);
  useEffect(() => {
    setSlowStartup(false);
    if (!user || dataSync.ready || dataSync.connectionError) return;
    const timer = window.setTimeout(() => setSlowStartup(true), 15000);
    return () => window.clearTimeout(timer);
  }, [user?.id, dataSync.ready, dataSync.connectionError]);
  const signOut = useDeviceSignOut(user?.id, dataSync.prepareSignOut);

  useEffect(() => {
    if (user?.id && import.meta.env.MODE !== 'sample') return startTransactionListener(user.id, refresh);
  }, [user?.id, refresh]);

  // Sync color schemes across devices/tabs
  useEffect(() => {
    if (!user) {
      setColorSchemeUser(null);
      return;
    }
    // Set user ID synchronously so any local changes made during the
    // remote-load round-trip still get queued for save.
    setColorSchemeUser(user.id);
    loadColorSchemeFromRemote(user.id);
    const unsub = subscribeColorSchemeRealtime(user.id);
    return () => { unsub(); };
  }, [user?.id]);

  // Tag values are stable identifiers; display labels may intentionally differ.
  // Never rewrite task or billing keys just because a name changed.

  // A valid free trial already grants access. Only a verified Stripe plan
  // finishes the checkout return. A redirect alone cannot confirm a charge.
  const clearCheckout = useCallback(() => {
    const next = new URLSearchParams(searchParams);
    next.delete('checkout');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);
  useEffect(() => {
    if (!user || (checkout !== 'cancelled' && !(checkout === 'success' && paid))) return;
    toast.message(checkout === 'cancelled' ? 'Checkout canceled.' : 'Your subscription is active.',
      { id: 'checkout-return' });
    clearCheckout();
  }, [checkout, paid, user?.id, clearCheckout]);

  useEffect(() => {
    setTimedOut(false);
    if (!confirming || !user || subLoading) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      await refresh();
      if (!stopped) timer = setTimeout(poll, 2000);
    };
    timer = setTimeout(poll, 2000);
    const deadline = setTimeout(() => {
      stopped = true;
      clearTimeout(timer);
      setTimedOut(true);
    }, 30000);
    return () => { stopped = true; clearTimeout(timer); clearTimeout(deadline); };
  }, [confirming, user?.id, subLoading, refresh]);

  if (user && (dataSync.connectionError || (slowStartup && !dataSync.ready))) {
    return <main className="sub-screen"><section className="sub-panel">
      <h1>{dataSync.connectionError ? 'Reconnect to Spacetime' : 'Your schedule is taking a while to load'}</h1>
      <p>Your saved data is safe. Check your connection and try again.</p>
      <button className="sub-primary" onClick={() => location.reload()}>Retry</button>
      <div className="sub-links"><a href="mailto:support@launchspacetime.com">Contact support</a></div>
    </section></main>;
  }
  if (authLoading || subLoading || (user && !dataSync.ready)) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-[11px] font-mono text-muted-foreground/40 tracking-widest">
          Loading…
        </div>
      </div>
    );
  }
  if (!user) return <Navigate to="/auth" replace />;

  if (confirming) {
    return <main className="sub-screen"><section className="sub-panel">
      <h1 role="status">{timedOut ? 'Still waiting for confirmation' : 'Confirming your subscription…'}</h1>
      {timedOut ? <>
        <p>Please don’t pay again. Check your subscription here or contact support if you received a receipt.</p>
        <button className="sub-primary" disabled={retrying} onClick={async () => {
          setRetrying(true);
          try { await refresh(); } finally { setRetrying(false); }
        }}>{retrying ? 'Checking…' : 'Check again'}</button>
        <div className="sub-links">
          <a href="mailto:support@launchspacetime.com">Contact support</a>
          {hasAccess ? <button onClick={clearCheckout}>Back to schedule</button> :
            <button onClick={() => void signOut()}>Sign out</button>}
        </div>
      </> : <p>This usually takes a few seconds.</p>}
    </section></main>;
  }

  if (accessUnavailable) {
    return <main className="sub-screen"><section className="sub-panel">
      <h1>We couldn’t check your subscription</h1>
      <p>Please check your connection and try again. Your saved data is safe.</p>
      <button className="sub-primary" disabled={retrying} onClick={async () => {
        setRetrying(true);
        try { await refresh(); } finally { setRetrying(false); }
      }}>{retrying ? 'Checking…' : 'Try again'}</button>
      <div className="sub-links">
        <a href="mailto:support@launchspacetime.com">Contact support</a>
        <button onClick={() => void signOut()}>Sign out on this device</button>
      </div>
    </section></main>;
  }

  const trialExpired = subscription?.status === 'trialing' && Date.parse(subscription.trial_end) <= Date.now();
  return (
    <DeviceSignOutContext.Provider value={signOut}>
      <SubscriptionContext.Provider value={billing}>
        <BetaGate key={user.id} account={user.id} createdAt={user.created_at} locked={!hasAccess}>
          {!hasAccess ? (
            <Paywall email={user.email} subscription={subscription} trialDaysLeft={0} trialExpired={trialExpired} onAccessGranted={refresh} />
          ) : (
            <AppEntryAccountContext.Provider value={user.id}>
              <TutorialAccountContext.Provider value={{ id: user.id, createdAt: user.created_at }}>
                {children}
              </TutorialAccountContext.Provider>
            </AppEntryAccountContext.Provider>
          )}
        </BetaGate>
      </SubscriptionContext.Provider>
      <SetPasswordPrompt key={user.id} userId={user.id} />
    </DeviceSignOutContext.Provider>
  );
}

function AuthRedirect() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-[11px] font-mono text-muted-foreground/40 tracking-widest">LOADING...</div>
      </div>
    );
  }
  if (user) return <Navigate to="/app" replace />;
  return <Auth />;
}

function LandingRedirect({beta=false}:{beta?:boolean}) {
  const { user, loading } = useAuth();
  useEffect(() => { if (beta && !loading) visit(!!user); }, [beta, loading, user]);
  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-[11px] font-mono text-muted-foreground/40 tracking-widest">LOADING...</div>
      </div>
    );
  }
  if (user) {
    // Preserve query params (e.g. ?code= from Google Calendar OAuth callback)
    // so Index can complete the auth exchange.
    const search = typeof window !== 'undefined' ? window.location.search : '';
    return <Navigate to={`/app${search}`} replace />;
  }
  return <Landing beta={beta} />;
}

const App = () => {
  useEffect(expireRegistration, []);
  const darkMode = useTimezoneStore((s) => s.darkMode);
  const comfortMode = useTimezoneStore((s) => s.comfortMode);
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    useColorSchemeStore.getState().setDarkMode(darkMode);
  }, [darkMode]);

  // Apply comfort mode class
  useEffect(() => {
    document.documentElement.classList.toggle('comfort', comfortMode);
  }, [comfortMode]);

  useEffect(() => {
    if (!isNativePlatform()) return;
    const cleanup = setupDeepLinkListener();
    return cleanup;
  }, []);

  useEffect(() => {
    const unlock = () => {
      void primeSoundEngine();
    };

    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
    window.addEventListener('touchstart', unlock, { passive: true });

    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      window.removeEventListener('touchstart', unlock);
    };
  }, []);

  const platform = isElectron() ? 'electron' : undefined;

  return (
    <div data-platform={platform}>
      <ElectronDragRegion />
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <TooltipProvider>
            <TaskPushDiagnostics />
            <TaskPushPilotBridge />
            <Toaster />
            <Sonner />
            <DesktopUpdateNotice />
            <LibraryDueDatePrompt />
            <BrowserRouter>
              <Routes>
                <Route path="/" element={<LandingRedirect />} />
                <Route path="/beta" element={<LandingRedirect beta={betaEnabled} />} />
                <Route path="/auth" element={<AuthRedirect />} />
                <Route path="/auth/callback" element={<AuthCallback />} />
                <Route path="/reset-password" element={<ResetPassword />} />
                <Route path="/app" element={<AuthGuard><Index /></AuthGuard>} />
                <Route path="/universe" element={<AuthGuard><Universe /></AuthGuard>} />
              <Route path="/sequencer" element={<Navigate to="/app" replace />} />
                <Route path="/privacy" element={<Privacy />} />
                <Route path="/terms" element={<Terms />} />
                <Route path="*" element={<NotFound />} />
              </Routes>
            </BrowserRouter>
          </TooltipProvider>
        </QueryClientProvider>
      </ErrorBoundary>
    </div>
  );
};

export default App;
