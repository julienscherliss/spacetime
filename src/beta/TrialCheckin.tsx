import {useState} from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {X} from 'lucide-react';
import {outcomes, type CheckinAnswers} from './model';
import './beta.css';

export function TrialCheckin({onSkip,onSubmit,demo=false}:{
  onSkip:()=>void;
  onSubmit:(answers:CheckinAnswers)=>Promise<void>;
  demo?:boolean;
}) {
  const [days,setDays]=useState<number>();
  const [outcome,setOutcome]=useState<CheckinAnswers['outcome']>();
  const [feedback,setFeedback]=useState('');
  const [agree,setAgree]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  return <Dialog.Root open onOpenChange={open=>{if(!open && !busy) onSkip();}}>
    <Dialog.Portal>
      <Dialog.Overlay className="beta-overlay"/>
      <Dialog.Content className="beta-surface beta-form">
        <header><span>Spacetime</span><span>Day 12 · 1 minute</span>
          <Dialog.Close disabled={busy} aria-label="Close check-in"><X size={21}/></Dialog.Close></header>
        <form onSubmit={async e=>{
          e.preventDefault();
          if(!agree || busy || days===undefined || !outcome) return;
          setBusy(true);
          setError(false);
          try { await onSubmit({days,outcome,feedback:feedback.trim()}); }
          catch {setError(true);setBusy(false);}
        }}>
          <div className="beta-scroll">
            <Dialog.Title>How’s it going?</Dialog.Title>
            <Dialog.Description>Get 7 more days free for this optional check-in, even if you stopped using Spacetime.</Dialog.Description>
            {demo && <small>Preview only. Nothing is sent or saved.</small>}
            <fieldset>
              <legend>In the past 7 days, how many days did you plan with Spacetime?</legend>
              <div className="beta-choices beta-days">{Array.from({length:8},(_,i)=>
                <button type="button" key={i} aria-pressed={days===i} onClick={()=>setDays(i)}>{i}</button>)}</div>
            </fieldset>
            <fieldset>
              <legend>Where does Spacetime fit into your routine?</legend>
              {Object.entries(outcomes).map(([key,label])=>
                <label className="beta-check" key={key}><input type="radio" name="outcome"
                  checked={outcome===key} onChange={()=>setOutcome(key as CheckinAnswers['outcome'])}/>{label}</label>)}
            </fieldset>
            <label>{outcome==='stopped'||outcome==='never'?'What got in the way?':'What worked well or got in the way?'}
              <small>Optional · Leave out names and private details</small>
              <textarea rows={2} maxLength={600} value={feedback} onChange={e=>setFeedback(e.target.value)}/>
            </label>
            <fieldset className="beta-consent"><legend>Research</legend>
              <small>Answers are linked to your account. Delete them in Settings → Privacy &amp; data without losing your extra week.</small>
              <label className="beta-check"><input type="checkbox" checked={agree} onChange={e=>setAgree(e.target.checked)}/>
                I agree to share my answers for research.</label>
            </fieldset>
            {error && <p role="alert">We couldn’t confirm your extra week. Check your connection and trial status, then try again.</p>}
          </div>
          <footer>
            <button type="button" disabled={busy} onClick={onSkip}>Not now</button>
            <button type="submit" className="beta-primary" disabled={busy || !agree || days===undefined || !outcome}>
              {busy?'Sending…':'Submit answers'}</button>
          </footer>
        </form>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
