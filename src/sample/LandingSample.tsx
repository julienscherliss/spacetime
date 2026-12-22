import '@fontsource/jetbrains-mono/400.css';
import '@/index.css';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Auth from '@/pages/Auth';
import Landing from '@/pages/Landing';
import Privacy from '@/pages/Privacy';
import Terms from '@/pages/Terms';
import { TimeField } from '@/components/landing/TimeField';
import { Passage } from '@/components/landing/Passage';
import { HeroStudies } from './hero/HeroStudies';

const params = new URLSearchParams(location.search);
const variant = params.get('hero');
const hero = variant === 'focus' || variant === 'schedule' || variant === 'field' || variant === 'lines' || variant === 'wave' ? variant : undefined;
const preview = variant === 'ideas' || variant === 'room' || variant === 'open'
  || variant === 'loosen' || variant === 'prints' || variant === 'forms' || variant === 'plates'
  ? <HeroStudies series={variant} />
  : variant === 'time' ? <Landing illustration={<TimeField />} />
  : variant === 'passage' && params.has('still') ? <Landing illustration={<Passage still />} />
  : <Landing hero={hero} />;
if (!import.meta.env.DEV || import.meta.env.MODE !== 'sample') throw new Error('Use npm run sample to preview the landing page.');

createRoot(document.getElementById('root')!).render(
  <MemoryRouter initialEntries={params.has('account') ? [
    { pathname: '/auth', state: { signup: params.get('account') === 'signup' } },
  ] : ['/']}>
    <Routes>
      <Route path="/" element={preview} />
      <Route path="/auth" element={<Auth />} />
      <Route path="/privacy" element={<Privacy />} />
      <Route path="/terms" element={<Terms />} />
    </Routes>
  </MemoryRouter>
);
