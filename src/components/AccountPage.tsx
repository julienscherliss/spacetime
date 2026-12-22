import { useLayoutEffect, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { SpacetimeMark } from './SpacetimeMark';
import { Passage } from './landing/Passage';
import '@/pages/landing.css';
import './account.css';

interface Props {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}

export function AccountPage({ title, description, action, children }: Props) {
  // The landing page can hand off from the pricing section well below the fold.
  useLayoutEffect(() => {
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  }, [title]);
  return (
    <div className="landing account-page">
      <header className="lp-wrap lp-header">
        <Link className="lp-brand" to="/"><SpacetimeMark size={40} />Spacetime</Link>
        {action}
      </header>
      <main className="lp-wrap account-main">
        <div className="account-art" aria-hidden="true"><Passage still /></div>
        <section className="account-form" aria-labelledby="account-heading">
          <h1 id="account-heading">{title}</h1>
          {description && <p>{description}</p>}
          {children}
        </section>
      </main>
      <footer className="lp-wrap account-footer">
        <a href="mailto:support@launchspacetime.com">Support</a>
        <Link to="/privacy">Privacy</Link>
        <Link to="/terms">Terms</Link>
      </footer>
    </div>
  );
}
