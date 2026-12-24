import {clearRegistration, paidClick, rememberRegistration} from '@/beta/metaSignup';
import { TutorialSeries } from '@/beta/TutorialSeries';
import { enabled as betaEnabled, visit } from '@/beta/research';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowUpRight, Download, Smartphone } from 'lucide-react';
import { SpacetimeMark } from '@/components/SpacetimeMark';
import { PhonePreview } from '@/components/landing/PhonePreview';
import { ReportPreview } from '@/components/landing/ImagePreview';
import { SchedulePreview } from '@/components/landing/SchedulePreview';
import { Passage } from '@/components/landing/Passage';
import { TaskWalkthrough } from '@/components/landing/TaskWalkthrough';
import { isIOSNative, isNativePlatform } from '@/utils/nativePlatform';
import { toast } from 'sonner';
import { usePlanPrices } from '@/hooks/usePlanPrices';
import { FoundingOffer, FuturePrice } from '@/components/FoundingOffer';
import './landing.css';

// Resolved at click-time from the latest GitHub Release of this repo.
const GITHUB_RELEASES_API = "https://api.github.com/repos/julienscherliss/spacetime/releases/latest";

type Hero = 'passage' | 'wave' | 'lines' | 'field' | 'schedule' | 'focus';

function Brand() {
  return <a href="#top" className="lp-brand"><SpacetimeMark size={40} />Spacetime</a>;
}

export default function Landing({ hero = 'passage', illustration, beta = false }: { beta?: boolean; hero?: Hero; illustration?: ReactNode }) {
  const navigate = useNavigate();
  const native = isNativePlatform();
  const apple = isIOSNative();
  const { rate, prices } = usePlanPrices();
  const heading = useRef<HTMLHeadingElement>(null);
  // The two routes share a page. A footer click otherwise leaves the new
  // invitation above the viewport, and the focused link disappears.
  useLayoutEffect(() => {
    if (!beta || window.location.hash) return;
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    heading.current?.focus({ preventScroll: true });
  }, [beta]);
  // Set only after an external build and its public invitation are both available.
  const inviteCode = import.meta.env.VITE_IOS_TESTFLIGHT_CODE?.trim();
  const acceptingTesters = !!inviteCode && /^[A-Za-z0-9]+$/.test(inviteCode);
  const [measure, setMeasure] = useState(false);
  const showChoice = beta && betaEnabled && !!paidClick();
  const signUp = () => {
    if (beta) {
      visit(true);
      rememberRegistration(showChoice && measure);
    }
    navigate('/auth', { state: { signup: true } }); };
  const [downloading, setDownloading] = useState(false);

  const triggerDownload = (url: string, filename: string) => {
    // Use a hidden anchor with `download` so the browser saves the file in
    // place instead of navigating away from the homepage.
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleDesktopDownload = async (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    if (downloading) return;
    setDownloading(true);
    try {
      const res = await fetch(GITHUB_RELEASES_API, {
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (!res.ok) throw new Error('release fetch failed');
      const data = await res.json();
      const assets: Array<{ name: string; browser_download_url: string }> = data.assets || [];
      const dmg = assets.find((a) => a.name.toLowerCase().endsWith('.dmg'));
      const zip = assets.find((a) => /mac|darwin|osx/i.test(a.name) && a.name.toLowerCase().endsWith('.zip'));
      const asset = dmg || zip;
      if (asset) {
        triggerDownload(asset.browser_download_url, asset.name);
        toast.success(`Downloading ${asset.name}`);
      } else {
        toast.error('No macOS build available in the latest release yet.');
      }
    } catch {
      toast.error('Could not start download. Please try again.', {
        action: { label: 'View Mac release', onClick: () => window.location.assign('https://github.com/julienscherliss/spacetime/releases/latest') },
      });
    } finally {
      setTimeout(() => setDownloading(false), 1500);
    }
  };

  const mac = (
    <a href="https://github.com/julienscherliss/spacetime/releases/latest"
      onClick={import.meta.env.MODE === 'sample' ? undefined : handleDesktopDownload}
      className="lp-link lp-mac" aria-busy={downloading}>
      <Download size={17} />{downloading ? 'Preparing download…' : 'Download for Mac'}
    </a>
  );
  const iphone = acceptingTesters && (
    <a href={`https://testflight.apple.com/join/${inviteCode}`} className="lp-link lp-ios">
      <Smartphone size={17} />iPhone beta
    </a>
  );

  return (
    <div className="landing" id="top">
      <header className="lp-wrap lp-header">
        <Brand />
        <nav aria-label="Main">
          <a href="#how">How it works</a>
          <a href="#pricing">Pricing</a>
          <Link to="/auth" onClick={() => { if (beta) { clearRegistration(); visit(true); } }}>Sign in</Link>
          <button className="lp-button" onClick={signUp}>Get started <ArrowUpRight /></button>
        </nav>
      </header>

      <main className="lp-wrap">
        <section className={`lp-hero lp-hero-${hero}`}>
          <div className="lp-intro">
            <h1 ref={heading} tabIndex={-1}>Make space for<br /> what matters.</h1>
            <p>Drag tasks onto your calendar to plan your day. Focus on one thing at a time.</p>
            <div className="lp-actions">
              <button className="lp-button" onClick={signUp}>{beta ? 'Join the beta' : 'Try Spacetime'} <ArrowUpRight /></button>
              {!native && !beta && <>{mac}{iphone}</>}
            </div>
            {beta && <small className="lp-offer">Get 7 extra days for the signup questionnaire and 7 more for a check-in on day 12. Both are optional.</small>}
            {showChoice && <small className="lp-offer">
              <label><input type="checkbox" autoComplete="off" checked={measure}
                onChange={e => { setMeasure(e.target.checked); if (!e.target.checked) clearRegistration(); }} />{' '}
                Let Meta know if I sign up to help measure and improve ads (optional).</label>{' '}
              <a href="/privacy#advertising" target="_blank" rel="noreferrer">What’s shared</a>
            </small>}
          </div>
          {hero === 'passage' && (illustration ?? <Passage />)}
          {(hero === 'wave' || hero === 'lines') && (
            <img className="lp-wave" src={`/landing/${hero}.svg`} width="780" height="460" alt="" />
          )}
          {hero === 'field' && <img className="lp-field" src="/landing/field.png" width="2340" height="1380" alt="" />}
          {hero === 'focus' && <PhonePreview src="/landing/onfocus.webp" alt="Focus on iPhone with 40 minutes left for “Cut surf documentary”" />}
        </section>

        <SchedulePreview />
        <TaskWalkthrough />

        <section className="lp-section lp-report">
          <div>
            <h2>Where did the time go?</h2>
            <p>Compare the hours you planned with the hours you worked. See how much of your week went to each project.</p>
            <ReportPreview name="Insights" alt="Insights comparing scheduled and completed time by tag and day" />
          </div>
          <div>
            <h2>From hours to invoices.</h2>
            <p>Tag client work as you plan it. When it’s time to bill, review your hours, create an invoice, and track what’s still owed.</p>
            <ReportPreview name="Billing" alt="Billing showing unbilled work and outstanding invoices by client" />
          </div>
        </section>

        {!native && <section className="lp-section lp-devices" id="devices">
          <div className="lp-device-shots">
            <img loading="lazy" src="/landing/day.webp" width="1320" height="804" alt="Wednesday’s schedule on Mac" />
            <PhonePreview src="/landing/phone.webp" alt="The same tasks on iPhone" />
          </div>
          <div>
            <h2>One schedule,<br />wherever you are.</h2>
            <p>Plan your day on the web or Mac. {acceptingTesters
              ? 'Pick up on your iPhone when you head out.'
              : 'The iPhone beta is closed to new testers for now.'}</p>
            <div className="lp-actions">{mac}{iphone}</div>
            {(betaEnabled || beta) && acceptingTesters && <small className="lp-offer">Already installed the app? <Link to="/auth" onClick={() => visit(true)}>Sign in with the same account</Link> to take the optional questionnaire.</small>}
          </div>
        </section>}

        <section className="lp-section lp-pricing" id="pricing">
          <div>
            <h2>Try it free for 7 days.</h2>
            <p>Everything included. No credit card required. Your trial won’t renew automatically.</p>
            {betaEnabled && !beta && <Link className="lp-offer" to="/beta" onClick={() => visit()}>Earn up to 14 extra days with two optional surveys</Link>}
          </div>
          <div>
            {rate === 'founding' && !apple && <FoundingOffer />}
            {apple ? <p>See your local subscription prices in the app.</p> : <div className="lp-plans" role="group" aria-label="Pricing after the trial">
              <div>Monthly <span>{prices.monthly} / month</span>
                {rate === 'founding' && <FuturePrice plan="monthly" />}</div>
              <div>Yearly <span>{prices.yearly} / year</span>
                {rate === 'founding' && <FuturePrice plan="yearly" />}</div>
            </div>}
            <button className="lp-button" onClick={signUp}>Start free trial <ArrowUpRight /></button>
          </div>
        </section>
      </main>
      <footer className="lp-wrap lp-footer">
        <Brand />
        <nav aria-label="Footer">
          <TutorialSeries location="footer" />
          {betaEnabled && !beta && <Link to="/beta" onClick={() => visit()}>Join the beta</Link>}
          <a href="mailto:support@launchspacetime.com">Support</a>
          <Link to="/privacy">Privacy</Link>
          <Link to="/terms">Terms</Link>
          <span>© {new Date().getFullYear()} Spacetime</span>
        </nav>
      </footer>
    </div>
  );
}
