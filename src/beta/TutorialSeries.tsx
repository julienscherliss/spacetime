import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as Dialog from '@radix-ui/react-dialog';
import { ArrowUpRight, Play, X } from 'lucide-react';
import { isElectron, isNativePlatform } from '@/utils/nativePlatform';
import { milestone } from './events';
import { useTutorialStore } from '@/tutorial/tutorialStore';
import './tutorial.css';

const playlistId = 'PLdUkKq75g4EY';
const playlist = 'https://www.youtube.com/playlist?list=' + playlistId;

// Published order on @launchspacetime. Keep the menu local so a visit never
// requires a YouTube API key or a third-party request before opening it.
const episodes = [
  ['pfsTjYcdjMs', 'Starting with Space', '1:22'],
  ['Sc3dTt46GSM', 'Planning your day', '1:20'],
  ['VgyE8ce-e3U', 'Building routines', '1:12'],
  ['HlyYteJGwH0', 'Working in Focus', '1:19'],
  ['2rvHRfHgbTc', 'Organizing with tags', '1:31'],
  ['3WJqxrR6H3M', 'Planning your week', '1:35'],
  ['Wac2yEUJafI', 'When plans change', '1:29'],
  ['408NAZbZrys', 'Looking back with Insights', '1:58'],
  ['Fm-qvJqT2So', 'Making time for what matters', '1:41'],
  ['2mX3lsJfvAM', 'Connecting your calendar', '1:19'],
] as const;

function TutorialPlayer() {
  const [selected, setSelected] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  function choose(index: number) {
    setSelected(index);
    // In landscape the whole dialog scrolls. Bring the player back into view.
    if (dialog.current?.scrollTop) dialog.current.scrollTop = 0;
  }
  const [id, title] = episodes[selected];
  return (
    <Dialog.Portal>
      <Dialog.Overlay className="series-shade" />
      <Dialog.Content ref={dialog} className="series-dialog"
        onOpenAutoFocus={event => {
          event.preventDefault();
          heading.current?.focus({ preventScroll: true });
        }}>
        <div className="series-top">
          <Dialog.Title ref={heading} tabIndex={-1}>Spacetime tutorials</Dialog.Title>
          <a href={'https://www.youtube.com/watch?v=' + id + '&list=' + playlistId}
            target="_blank" rel="noreferrer" aria-label={'Watch ' + title + ' on YouTube'}>
            <span>Open on</span> YouTube <ArrowUpRight size={15} />
          </a>
          <Dialog.Close aria-label="Close tutorials"><X size={20} strokeWidth={1.6}/></Dialog.Close>
        </div>
        <Dialog.Description className="sr-only">Choose a desktop tutorial to watch here, or open it on YouTube.</Dialog.Description>
        <iframe key={id} title={'Spacetime tutorial · ' + title}
          src={'https://www.youtube-nocookie.com/embed/' + id + '?playsinline=1&rel=0'}
          referrerPolicy="strict-origin-when-cross-origin"
          allow="encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
        <div className="series-lessons">
          <ol aria-label="Desktop tutorials">
            {episodes.map(([video, name, duration], i) => (
              <li key={video}>
                <button type="button" aria-current={i === selected ? 'true' : undefined}
                  onClick={() => choose(i)}>
                  <span className="series-index">{String(i + 1).padStart(2, '0')}</span>
                  <span>{name}</span>
                  {i === selected && <Play size={12} fill="currentColor" aria-hidden="true" />}
                  <span className="series-duration">{duration}</span>
                </button>
              </li>
            ))}
          </ol>
          <a href={playlist} target="_blank" rel="noreferrer">Full playlist on YouTube <ArrowUpRight size={15} /></a>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  );
}

function dismissInvite() {
  useTutorialStore.setState({ seriesPending: false });
}

function PlayIcon() {
  return <span className="series-play"><Play size={14} fill="currentColor" aria-hidden="true" /></span>;
}

// Permanent links stay available regardless of onboarding progress.
export function TutorialSeries({ location }: { location: 'help' | 'footer' }) {
  const help = location === 'help';
  const label = <>{help && <PlayIcon />}Spacetime tutorials{help && <ArrowUpRight size={16} />}</>;
  const className = help ? 'series-help' : 'series-footer';
  function viewed() {
    if (help) dismissInvite();
    milestone('tutorials');
  }
  // Installed apps open the playlist in the system browser or YouTube.
  if (isNativePlatform() || isElectron()) return (
    <a className={className} href={playlist} target="_blank" rel="noreferrer" onClick={viewed}>{label}</a>
  );
  return (
    <Dialog.Root onOpenChange={open => { if (open) viewed(); }}>
      <Dialog.Trigger className={className}>{label}</Dialog.Trigger>
      <TutorialPlayer />
    </Dialog.Root>
  );
}

export function TutorialInvitation({ paused }: { paused: boolean }) {
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (paused || open) return;
    const timer = window.setTimeout(() => setReady(true), 800);
    return () => window.clearTimeout(timer);
  }, [paused, open]);

  useEffect(() => {
    if (!ready || paused || open) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) dismissInvite();
    };
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, [ready, paused, open]);

  if (open) return (
    <Dialog.Root open onOpenChange={next => { if (!next) dismissInvite(); }}>
      <TutorialPlayer />
    </Dialog.Root>
  );
  if (!ready || paused) return null;

  const label = <><PlayIcon />Watch Spacetime in action</>;
  return createPortal(
    <aside className="series-invite" aria-label="Spacetime tutorials">
      {isNativePlatform() || isElectron()
        ? <a className="series-preview" href={playlist} target="_blank" rel="noreferrer"
            onClick={() => { milestone('tutorials'); dismissInvite(); }}>{label}</a>
        : <button type="button" className="series-preview" aria-haspopup="dialog"
            onClick={() => { milestone('tutorials'); setOpen(true); }}>{label}</button>}
      <button type="button" aria-label="Dismiss tutorial invitation" onClick={dismissInvite}>
        <X size={17} />
      </button>
    </aside>, document.body);
}
