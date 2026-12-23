import {useRef, useState} from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {ArrowLeft, ArrowRight, X} from 'lucide-react';
import {changes, roles, tools, type Enrollment, type Answers} from './model';
import './beta.css';

function Multiple({options, value, onChange, title}:{
  options:Record<string,string>; value:string[]; onChange:(v:string[])=>void; title:string;
}) {
  return <fieldset><legend>{title}</legend><small>Choose all that apply</small>
    <div className="beta-choices">{Object.entries(options).map(([key,text])=>
      <button key={key} type="button" aria-pressed={value.includes(key)}
        onClick={()=>onChange(value.includes(key)?value.filter(v=>v!==key):[...value,key])}>{text}</button>)}</div>
  </fieldset>;
}

export function BetaSignup({onSkip,onSubmit,demo=false,eligible=false}:{
  onSkip:()=>void;onSubmit:(e:Enrollment)=>Promise<void>;demo?:boolean;eligible?:boolean;
}) {
  const [next,page]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  const [interest,setInterest]=useState('');
  const [friction,setFriction]=useState('');
  const [workflow,setWorkflow]=useState<string[]>([]);
  const [days,setDays]=useState(-1);
  const [selected,setSelected]=useState<string[]>([]);
  const [change,setChange]=useState<Answers['change']>();
  const [agree,setAgree]=useState(false);
  const [usage,setUsage]=useState(false);
  const [interview,setInterview]=useState(false);
  const [updates,setUpdates]=useState(false);
  const top=useRef<HTMLHeadingElement>(null);
  function step(value:boolean) {
    page(value);
    requestAnimationFrame(()=>{top.current?.focus();top.current?.scrollIntoView({block:'nearest'});});
  }
  const firstReady=!!interest.trim() && !!workflow.length;
  const ready=firstReady && days>=0 && !!selected.length && change && agree;
  return <Dialog.Root open onOpenChange={open=>{if(!open && !busy) onSkip();}}>
    <Dialog.Portal><Dialog.Overlay className="beta-overlay"/>
      <Dialog.Content className="beta-surface beta-form">
        <header><span>Spacetime {demo?'· Preview':''}</span><span>{next?2:1} / 2</span>
          <Dialog.Close disabled={busy} aria-label="Skip questionnaire"><X size={21}/></Dialog.Close></header>
        <form onSubmit={async e=>{
          e.preventDefault();
          if(busy || !firstReady) return;
          if(!next) return step(true);
          if(!ready || !change) return;
          setBusy(true);setError(false);
          try { await onSubmit({answers:{interest:interest.trim(),friction:friction.trim(),tools:workflow,roles:selected,days,change},interview,updates,agree,usage}); }
          catch {setError(true);setBusy(false);}
        }}>
          <div className="beta-scroll" key={String(next)}>
            <Dialog.Title tabIndex={-1} ref={top}>{next?'Your week':'Help shape Spacetime'}</Dialog.Title>
            <Dialog.Description>{next
              ? 'Choose what you’d like to share.'
              : eligible ? 'Tell us how you plan your time and we’ll add 7 days to your free trial.'
              : 'Tell us how you plan your time. You can skip this and start using Spacetime right away.'}</Dialog.Description>
            {!next && <small className="beta-duration">About 2 minutes{eligible && ' · One week for this survey'}</small>}
            {demo && <small>Preview only. Nothing is sent or saved.</small>}
            {!next ? <>
              <label>What made you interested in trying Spacetime?
                <textarea rows={2} required maxLength={400} value={interest} onChange={e=>setInterest(e.target.value)}/></label>
              <label>Think about the last time planning your day didn’t go the way you wanted. What happened?
                <small>Optional · Leave out names and private details</small>
                <textarea rows={2} maxLength={600} value={friction} onChange={e=>setFriction(e.target.value)}/></label>
              <Multiple title="What have you used to organize your time in the past seven days?" options={tools} value={workflow} onChange={setWorkflow}/>
            </> : <>
              <fieldset><legend>On how many of the past seven days did you plan how to spend your time?</legend>
                <div className="beta-choices beta-days">{Array.from({length:8},(_,i)=>
                  <button type="button" key={i} aria-pressed={days===i} onClick={()=>setDays(i)}>{i}</button>)}</div>
              </fieldset>
              <Multiple title="Which of these describe you?" options={roles} value={selected} onChange={setSelected}/>
              <fieldset><legend>In the past three months, have you tried a new tool or method to organize your time?</legend>
                {Object.entries(changes).map(([k,label])=><label className="beta-check" key={k}>
                  <input type="radio" name="change" checked={change===k} onChange={()=>setChange(k as Answers['change'])}/>{label}</label>)}</fieldset>
              <fieldset className="beta-consent"><legend>Research preferences</legend>
                <small>We link your answers, campaign and subscription status to your account. You can delete your responses in Settings → Privacy &amp; data.</small>
                <label className="beta-check"><input type="checkbox" checked={agree} onChange={e=>setAgree(e.target.checked)}/>I agree to share my answers for research.</label>
                <small className="beta-optional">{eligible?'You’ll get the extra week even if you leave all three boxes below unchecked.':'The next three choices are optional.'}</small>
                <label className="beta-check"><input type="checkbox" checked={usage} onChange={e=>setUsage(e.target.checked)}/>Share daily app activity across devices, excluding task text and notes.</label>
                <label className="beta-check"><input type="checkbox" checked={interview} onChange={e=>setInterview(e.target.checked)}/>Email me about a short interview.</label>
                <label className="beta-check"><input type="checkbox" checked={updates} onChange={e=>setUpdates(e.target.checked)}/>Email me product updates.</label>
              </fieldset>
            </>}
            {error && <p role="alert">We couldn’t confirm your submission. Try again or skip to the app.</p>}
          </div>
          <footer>{next && <button type="button" disabled={busy} onClick={()=>step(false)}><ArrowLeft size={16}/>Back</button>}
            <button type="button" onClick={onSkip} disabled={busy}>Skip</button>
            <button className="beta-primary" type="submit" disabled={busy || (next?!ready:!firstReady)}>
              {busy?'Sending…':next?'Submit answers':'Continue'} <ArrowRight size={17}/></button></footer>
        </form>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

export function SurveyThanks({trialEnd, offered, nextSurvey=false, demo=false, onClose}:{
  trialEnd:string|null; offered:boolean; nextSurvey?:boolean; demo?:boolean; onClose:()=>void;
}) {
  const end=trialEnd && new Date(trialEnd).toLocaleDateString(undefined,{month:'long',day:'numeric',year:'numeric'});
  return <Dialog.Root open onOpenChange={open=>{if(!open) onClose();}}>
    <Dialog.Portal>
      <Dialog.Overlay className="beta-overlay"/>
      <Dialog.Content className="beta-surface beta-form">
        <div className="beta-scroll">
          <Dialog.Title>{end?'One more week to plan':'Thanks for sharing'}</Dialog.Title>
          <Dialog.Description>{end
            ? <>We added 7 days to your free trial. It now ends on <strong>{end}</strong>.</>
            : offered ? 'Your answers were saved. Your trial was no longer eligible for an extension when you submitted.'
            : 'Your answers will help us improve Spacetime.'}</Dialog.Description>
          {end && nextSurvey && <small>Come back on day 12 for a short check-in to earn another 7 days.</small>}
          {demo && <small>Example only. No answers were saved or trial dates changed.</small>}
        </div>
        <footer><Dialog.Close className="beta-primary">Done</Dialog.Close></footer>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
