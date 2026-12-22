import {useEffect, useRef, useState} from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {ArrowUpRight, BookOpen, Play, X} from 'lucide-react';
import {milestone} from './events';
import './tutorial.css';

const seen = 'spacetime.tutorial-series.seen.v1';
// Paste the playlist ID here via the build environment when the series is public.
const id = import.meta.env.VITE_TUTORIAL_PLAYLIST_ID?.trim();
const playlist = id && /^[\w-]{10,100}$/.test(id) ? 'https://www.youtube.com/playlist?list='+id : null;

const lessons = [
  ['Start with Space', 'Open Space and enter “Swim 45m”. You can give a task a duration now and choose a time later.'],
  ['Plan your day', 'Drag Swim from Space into an open spot in Day. Drag the right edge of the block to change its length.'],
  ['Build a routine', 'Open Swim, then choose Weekly under Repeat. Select your swim days and turn on Routine to hide or show them together.'],
];

export function TutorialSeries({location,onPractice}:{location:'invite'|'help'|'footer';onPractice?:()=>void}) {
  const [open,setOpen]=useState(false);
  const [visible,setVisible]=useState(false);
  const walkthrough=useRef<HTMLElement|null>(null);
  const invite=location==='invite';
  useEffect(()=>{
    if (!invite) return;
    const timer=setTimeout(()=>{
      if(document.querySelector('[role="dialog"]')) return;
      try {
        if (localStorage.getItem(seen)) return;
        localStorage.setItem(seen,'1');
        setVisible(true);
      } catch { /* Help is always available. */ }
    },1000);
    return ()=>clearTimeout(timer);
  },[invite]);
  useEffect(()=>{
    if (!visible || open) return;
    const close=(e:KeyboardEvent)=>{ if(e.key==='Escape') setVisible(false); };
    window.addEventListener('keydown',close);
    return ()=>window.removeEventListener('keydown',close);
  },[visible,open]);
  if (invite && !visible) return null;
  const show = () => { milestone('tutorials'); setOpen(true); };
  const close = () => { setOpen(false); setVisible(false); };
  const play = <span className="series-play">{playlist ? <Play size={15} strokeWidth={1.6} fill="currentColor" /> : <BookOpen size={18} strokeWidth={1.6} />}</span>;
  return <Dialog.Root open={open} onOpenChange={value=>value ? show() : close()}>
    {invite ? <aside className="series-invite" aria-label="Spacetime tutorials">
      <Dialog.Trigger type="button" className="series-preview">{play}<span><strong>Spacetime tutorials</strong>
        <small>{playlist?'Explore the video series':'Try three quick lessons'}</small></span></Dialog.Trigger>
      <button aria-label="Dismiss tutorial invitation" onClick={close}><X size={17} /></button>
    </aside> : <Dialog.Trigger type="button" className={location==='help'?'series-help':'series-footer'}>
      {location==='help' && play}Spacetime tutorials{location==='help' && <ArrowUpRight size={16}/>}
    </Dialog.Trigger>}
    <Dialog.Portal>
      <Dialog.Overlay className="series-shade" />
      <Dialog.Content className="series-dialog" onCloseAutoFocus={event=>{
        // Restore focus to the trigger for a dismissal, but keep a deliberate
        // in-page jump from snapping back to the footer.
        const target=walkthrough.current;
        walkthrough.current=null;
        if (!target?.isConnected) return;
        event.preventDefault();
        target.focus({preventScroll:true});
        target.scrollIntoView({block:'start'});
      }}>
        <div className="series-top">{play}<Dialog.Close aria-label="Close tutorials"><X size={20}/></Dialog.Close></div>
        <Dialog.Title>Spacetime tutorials</Dialog.Title>
        <Dialog.Description>{playlist?'Learn the basics, one short video at a time.':'Start with one task. Open a lesson to try it.'}</Dialog.Description>
        <ol>{lessons.map(([title,tip],i)=>
          <li key={title}>
            <details>
              <summary><span>0{i+1}</span>{title}</summary>
              <p>{tip}</p>
            </details>
          </li>)}</ol>
        {playlist ? <a href={playlist} target="_blank" rel="noreferrer" className="series-next">Watch on YouTube <ArrowUpRight size={17}/></a>
          : onPractice ? <button className="series-next" onClick={()=>{close();onPractice();}}>Practice the basics</button>
          : document.getElementById('how') ? <a className="series-next" href="#how" onClick={event=>{
            if(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            walkthrough.current=document.getElementById('how');
            close();
          }}>See how it works</a> : null}
        <Dialog.Close className="series-later">Maybe later</Dialog.Close>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
