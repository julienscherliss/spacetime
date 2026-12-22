import { useCallback, useEffect, useState } from 'react';
import { ArrowUpRight, LayoutGrid, RotateCcw } from 'lucide-react';
import { SpacetimeMark } from '@/components/SpacetimeMark';
import Landing from '@/pages/Landing';
import { Artwork, MakeRoom, Gravity, Bend, Emergence, Alignment, Release, Daylight, Orbit, SevenDays } from './Artwork';
import { Untangle, Unbunch, Unwind } from './Loosening';
import { motionAllowed } from '@/hooks/useScheduleMotion';
import fan from './stills/fan.png';
import thread from './stills/thread.png';
import fold from './stills/fold.png';
import rest from './stills/rest.svg';
import interval from './stills/interval.svg';
import balance from './stills/balance.svg';
import field from './plates/field.png';
import { Passage } from '@/components/landing/Passage';
import passage from '@/components/landing/passage.png';
import exposure from './plates/exposure.png';
import './studies.css';

const concepts = [
  { key: 'a', title: 'Make room', caption: 'A moment opens up in a full day.', Scene: MakeRoom },
  { key: 'b', title: 'Daylight', caption: 'The rising sun marks the hours.', Scene: Daylight },
  { key: 'c', title: 'Orbit', caption: 'A clock takes the shape of an orbit.', Scene: Orbit },
  { key: 'd', title: 'Seven days', caption: 'A week unfolds. Today steps forward.', Scene: SevenDays },
];

const variations = [
  { key: 'a1', title: 'Original', caption: 'Lines part above and below.', Scene: MakeRoom },
  { key: 'a2', title: 'Gravity', caption: 'The day bends under one priority.', Scene: Gravity },
  { key: 'a3', title: 'Bend', caption: 'The lines turn a corner to make room.', Scene: Bend },
];

const openings = [
  { key: 'a', title: 'Emergence', caption: 'The horizon opens. The sun rises.', Scene: Emergence },
  { key: 'b', title: 'Alignment', caption: 'An opening slides into place.', Scene: Alignment },
  { key: 'c', title: 'Release', caption: 'One path unfolds into many.', Scene: Release },
  { key: 'd', title: 'Gravity', caption: 'The previous version for comparison.', Scene: Gravity },
];

const loosening = [
  { key: 'a', title: 'Untangle', caption: 'Crossed threads settle into a wave.', Scene: Untangle },
  { key: 'b', title: 'Unbunch', caption: 'Crowded lines find their spacing.', Scene: Unbunch },
  { key: 'c', title: 'Unwind', caption: 'A knot opens into an orbit.', Scene: Unwind },
];

const prints = [
  { key: 'a', title: 'Fan', caption: 'Swiss modernism', src: fan },
  { key: 'b', title: 'Thread', caption: 'Organic linework', src: thread },
  { key: 'c', title: 'Fold', caption: 'Optical minimalism', src: fold },
];

const forms = [
  { key: 'a', title: 'Rest', caption: 'Circle and three arcs', src: rest },
  { key: 'b', title: 'Interval', caption: 'Circle and three bars', src: interval },
  { key: 'c', title: 'Balance', caption: 'Circle, line and triangle', src: balance },
];

const plates = [
  { key: 'a', title: 'Field', caption: 'A point bends a grid.', src: field },
  { key: 'b', title: 'Passage', caption: 'A stride in multiple exposures.', src: passage },
  { key: 'c', title: 'Drift', caption: 'A cluster opens into trails of light.', src: exposure },
];

const printStyles = new Map([
  [fold, 'print-fold'],
  [field, 'print-field'],
  [passage, 'print-passage'],
  [exposure, 'print-exposure'],
]);

function Print({ src }: { src: string }) {
  return (
    <span className="study-art study-print">
      <img src={src} alt="" className={printStyles.get(src)} />
    </span>
  );
}

const galleries = {
  plates: { heading: 'Photographic studies', studies: plates },
  forms: { heading: 'Basic forms', studies: forms },
  prints: { heading: 'Still studies', studies: prints },
  ideas: { heading: 'Hero studies', studies: concepts },
  room: { heading: 'Make room', studies: variations },
  open: { heading: 'Finding space', studies: openings },
  loosen: { heading: 'Letting go', studies: loosening },
};

function selectedIndex(studies: { key: string }[]) {
  const key = new URLSearchParams(location.search).get('study');
  return studies.findIndex(study => study.key === key);
}

export function HeroStudies({ series }: { series: keyof typeof galleries }) {
  const { heading, studies } = galleries[series];
  const three = studies.length === 3;
  const animated = !('src' in studies[0]);
  const [index, setIndex] = useState(() => selectedIndex(studies));
  const [replay, setReplay] = useState(0);
  const current = studies[index];
  const compare = series === 'loosen' && !current;
  const [position, setPosition] = useState(() => motionAllowed() ? 0 : 1);
  const [paused, setPaused] = useState(false);

  // Drive the comparison from a single clock so the slider can freeze
  // all three drawings on the same frame. Full previews play independently.
  useEffect(() => {
    if (!compare || paused) return;
    if (!window.requestAnimationFrame || (!motionAllowed() && !replay)) {
      setPosition(1);
      return;
    }
    let frame: number;
    let start: number | undefined;
    const tick = (time: number) => {
      start ??= time;
      const progress = Math.min(1, (time - start) / 3600);
      setPosition(progress);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [compare, replay, paused]);

  const select = useCallback((i: number) => {
    const url = new URL(location.href);
    url.hash = '';
    if (i < 0) url.searchParams.delete('study');
    else url.searchParams.set('study', studies[i].key);
    history.pushState(null, '', url);
    setReplay(0);
    setIndex(i);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [studies]);

  useEffect(() => {
    function goBack() {
      setIndex(selectedIndex(studies));
      setReplay(0);
    }
    window.addEventListener('popstate', goBack);
    return () => window.removeEventListener('popstate', goBack);
  }, [studies]);

  useEffect(() => {
    document.title = 'Spacetime · ' + (current?.title ?? heading);
    function keydown(event: KeyboardEvent) {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return;
      if (document.querySelector('dialog[open]') || !current) return;
      if (event.key === 'Escape') return select(-1);
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      event.preventDefault();
      const next = (index + (event.key === 'ArrowRight' ? 1 : -1) + studies.length) % studies.length;
      select(next);
      document.querySelectorAll<HTMLButtonElement>('.study-options button')[next]?.focus({ preventScroll: true });
    }
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [current, index, studies, heading, select]);

  const replayButton = animated && (
    <button className="study-replay" onClick={() => { setPaused(false); setReplay(n => n + 1); }}>
      <RotateCcw size={15} /> {current ? 'Replay' : 'Replay all'}
    </button>
  );

  if (current) return (
    <>
      <div className="study-bar" role="group" aria-label={heading}>
        <button onClick={() => select(-1)}><LayoutGrid size={15} /> {three ? 'All three' : 'All four'}</button>
        <div className="study-options">
          {studies.map((s, i) => (
            <button key={s.key} onClick={() => {
                if (i !== index) select(i);
                else if (animated) setReplay(n => n + 1);
              }}
              aria-pressed={index === i} aria-label={s.title}>
              {s.key.toUpperCase()} <span>{s.title}</span>
            </button>
          ))}
        </div>
        {replayButton}
      </div>
      <Landing illustration={'src' in current && current.src === passage ? <Passage still /> : (
        <div className="lp-wave">
          {'src' in current
            ? <Print src={current.src} />
            : <Artwork key={current.key} Scene={current.Scene} replay={replay} />}
        </div>
      )} />
    </>
  );

  return (
    <main className={three ? 'landing study-page study-room' : 'landing study-page'}>
      <header>
        <div className="lp-brand"><SpacetimeMark size={38} />Spacetime</div>
        <h1>{heading}</h1>
        {replayButton}
      </header>
      {compare && (
        <div className="study-scrub">
          <span>Before</span>
          <input type="range" min="0" max="1000" value={Math.round(position * 1000)}
            aria-label="Animation progress" aria-valuetext={Math.round(position * 100) + '%'}
            onChange={event => { setPaused(true); setPosition(event.currentTarget.valueAsNumber / 1000); }} />
          <span>After</span>
        </div>
      )}
      <div className="study-grid">
        {studies.map((s, i) => (
          <button key={s.key} className="study-item" onClick={() => select(i)}
            aria-label={`Preview ${s.title} on the landing page`}>
            {'src' in s ? <Print src={s.src} /> : compare ? (
              <svg className="study-art" viewBox="0 0 780 460" aria-hidden="true" width="780" height="460">
                <s.Scene t={position} />
              </svg>
            ) : <Artwork Scene={s.Scene} replay={replay} />}
            <span className="study-label">
              <span className="study-letter">{s.key.toUpperCase()}</span>
              <span><strong>{s.title}</strong><span className="study-caption">{s.caption}</span></span>
              <ArrowUpRight size={20} strokeWidth={1.5} />
            </span>
          </button>
        ))}
      </div>
    </main>
  );
}
