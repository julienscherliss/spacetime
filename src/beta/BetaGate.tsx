import {reportRegistration} from './metaSignup';
import {createContext, useContext, useEffect, useRef, useState, type ReactNode} from 'react';
import {TrialCheckin} from './TrialCheckin';
import {BetaSignup, SurveyThanks} from './BetaSignup';
import {useCurrentSubscription} from '@/hooks/useSubscription';
import {enabled, forget, pending, request, settingsVisit, startMeasurement} from './research';

type ResearchStatus = {
  member:boolean; usage:boolean; eligible:boolean;
  recheckAt?:number|null; signupClosed?:boolean; checkinAvailable?:boolean; checkinInMs?:number|null;
  answered?:boolean; dismissed?:boolean;
};
type Submission = {trialEnd:string|null;offered:boolean;nextSurvey?:boolean};
async function readStatus(account:string) {
  const state=await request<ResearchStatus>('status',{account});
  return {...state,recheckAt:state.checkinInMs==null?null:Date.now()+state.checkinInMs};
}

const UpcomingCheckin=createContext<number|null>(null);
const Invitation=createContext<{eligible:boolean;checkin:boolean;open:()=>Promise<void>}|null>(null);

export function QuestionnaireLink({compact=false}:{compact?:boolean}) {
  const invite=useContext(Invitation);
  const upcoming=useContext(UpcomingCheckin);
  const [busy,setBusy]=useState(false);
  const [failed,setFailed]=useState(false);
  if(compact && upcoming) return <p className="sub-checkin-date">
    Return on {new Date(upcoming).toLocaleDateString(undefined,{month:'long',day:'numeric'})} for an optional check-in to earn 7 more free days.
  </p>;
  if(!invite) return null;
  if(compact && !invite.eligible && !invite.checkin) return null;
  const title=invite.checkin?'Day 12 check-in':'Help shape Spacetime';
  const action=invite.checkin?'Take the 1-minute check-in':'Take the 2-minute questionnaire';
  return <section>
    {!compact && <>
      <h3>{title}</h3>
      <p>{invite.checkin ? 'Share how it went for 7 more free days.' : invite.eligible
        ? 'Complete the optional questionnaire to add 7 days to your free trial.'
        : 'Tell us how you plan your time. Participation is optional.'}</p>
    </>}
    <button type="button" className={compact?'sub-survey':'ss-action'} disabled={busy} onClick={async()=>{
      setBusy(true);setFailed(false);
      try {await invite.open();} catch {setFailed(true);} finally {setBusy(false);}
    }}>{busy?'Opening…':compact?'Get 7 more days free · '+action:action}</button>
    {failed && <p role="alert">Couldn’t open the questionnaire. Please try again.</p>}
  </section>;
}

const Participation=createContext<null|(()=>Promise<void>)>(null);
export function BetaPrivacy() {
  const leave=useContext(Participation);
  const [confirm,setConfirm]=useState(false);
  const [error,setError]=useState(false);
  if (!leave) return null;
  return <section className="sub-privacy"><h3>Planning research</h3>
    {confirm && <p>Leaving deletes your survey answers and usage milestones and ends beta emails. You keep your tasks and any extra trial time. We retain a record of the credit to prevent duplicate rewards.</p>}
    <button className="ss-action" onClick={async ()=>{
      if(!confirm) return setConfirm(true);
      try { await leave(); } catch {setError(true);}
    }}>{confirm?'Delete my research data':'Leave beta research'}</button>
    {confirm && <button className="ss-action" onClick={()=>setConfirm(false)}>Cancel</button>}
    {error && <p role="alert">Couldn’t leave. Please try again.</p>}
  </section>;
}

export function BetaGate({account,createdAt,children,locked=false}:{account:string;createdAt?:string;children:ReactNode;locked?:boolean}) {
  const {refresh}=useCurrentSubscription();
  const [status,setStatus]=useState<ResearchStatus>({member:false,usage:false,eligible:false});
  const [loaded,setLoaded]=useState(false);
  const [receipt,setReceipt]=useState<Submission|null>(null);
  const [offer,setOffer]=useState<ReturnType<typeof pending>>(null);
  const [checkin,setCheckin]=useState(false);
  const [retry,setRetry]=useState(0);
  const revision=useRef(0);
  useEffect(()=>{
    if(!enabled) return;
    let disposed=false;
    const current=++revision.current;
    const stale=()=>disposed || current!==revision.current;
    const v=locked?null:pending();
    async function load() {
      const state=await readStatus(account);
      if(stale()) return;
      setStatus(state);
      setLoaded(true);
      if(state.checkinAvailable && !state.dismissed) setCheckin(true);
      if(!v?.started) return;
      await request('start',v);
      const arrived = await request('arrive',{account,id:v.id});
      if (arrived === true && !stale()) reportRegistration(v.id,createdAt);
      if(stale()) return;
      if(state.member || state.signupClosed) forget();
      else setOffer(v);
    }
    const recover=()=>{if(!stale()) setRetry(n=>n+1);};
    void load().catch(()=>{
      if(!stale()) {
        window.addEventListener('online',recover,{once:true});
        window.addEventListener('focus',recover,{once:true});
      }
    });
    return ()=>{
      disposed=true;
      window.removeEventListener('online',recover);
      window.removeEventListener('focus',recover);
    };
  },[account,createdAt,locked,retry]);

  // Use the server countdown. Recheck eligibility after sleep or a long-running session.
  useEffect(()=>{
    const due=status.recheckAt;
    if(due==null || checkin || offer || receipt) return;
    const recheck=()=>{
      if(!document.hidden && Date.now()>=due) setRetry(n=>n+1);
    };
    const timer=window.setTimeout(recheck,Math.max(0,due-Date.now()+100));
    document.addEventListener('visibilitychange',recheck);
    window.addEventListener('focus',recheck);
    return ()=>{
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange',recheck);
      window.removeEventListener('focus',recheck);
    };
  },[status,checkin,offer,receipt]);
  useEffect(()=>{
    if(!locked && status.member && status.usage) return startMeasurement(account);
  },[account,locked,status.member,status.usage]);
  const dismiss=()=>{setOffer(null);forget();};
  const open = async () => {
    const state=await readStatus(account);
    setStatus(state);
    if(state.checkinAvailable) return setCheckin(true);
    if(state.member || state.signupClosed || locked) return;
    const v=settingsVisit();
    await request('start',v);
    await request('arrive',{account,id:v.id});
    setOffer(v);
  };
  const canOpen=loaded && (status.checkinAvailable || (!locked && !status.member && !status.signupClosed));
  return <Participation.Provider value={!status.member && !status.answered?null:async ()=>{
    await request('leave',{account});
    revision.current++;
    setStatus({...status,member:false,usage:false,eligible:false,answered:false,dismissed:true,checkinAvailable:false,recheckAt:null});
  }}>
    <Invitation.Provider value={canOpen ? {eligible:status.eligible,checkin:!!status.checkinAvailable,open} : null}>
      <UpcomingCheckin.Provider value={locked && !status.dismissed ? status.recheckAt ?? null : null}>
        {children}
      </UpcomingCheckin.Provider>
    </Invitation.Provider>
    {offer && !locked && <BetaSignup eligible={status.eligible} onSkip={dismiss} onSubmit={async data=>{
      const result=await request<{usage:boolean;trialEnd:string|null}>('join',{account,...data,id:offer.id});
      revision.current++;
      setStatus({...status,member:true,usage:result.usage,eligible:false});
      setReceipt({trialEnd:result.trialEnd,offered:status.eligible,nextSurvey:status.checkinInMs!=null});
      dismiss();
      if(result.trialEnd) void refresh();
    }}/>}
    {checkin && <TrialCheckin onSkip={()=>{
      setCheckin(false);
      setStatus({...status,dismissed:true});
      void request('dismiss_checkin',{account}).catch(()=>{ /* Dismiss locally while offline. */ });
    }} onSubmit={async answers=>{
      const result=await request<{trialEnd:string}>('checkin',{account,agree:true,answers});
      revision.current++;
      setStatus({...status,answered:true,checkinAvailable:false,dismissed:true});
      setReceipt({offered:true,trialEnd:result.trialEnd});
      setCheckin(false);
      void refresh();
    }}/>}
    {receipt && <SurveyThanks trialEnd={receipt.trialEnd} offered={receipt.offered} nextSurvey={receipt.nextSurvey} onClose={()=>setReceipt(null)}/>}
  </Participation.Provider>;
}
