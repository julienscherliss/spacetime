import {createContext, useContext, useEffect, useState, type ReactNode} from 'react';
import {BetaSignup, SurveyThanks} from './BetaSignup';
import {useCurrentSubscription} from '@/hooks/useSubscription';
import {enabled, forget, pending, request, startMeasurement} from './research';

type ResearchStatus = {member:boolean;usage:boolean;eligible:boolean};
type Submission = {usage:boolean;trialEnd:string|null};

const Participation=createContext<null|(()=>Promise<void>)>(null);
export function BetaPrivacy() {
  const leave=useContext(Participation);
  const [confirm,setConfirm]=useState(false);
  const [error,setError]=useState(false);
  if (!leave) return null;
  return <section><h3>Planning research</h3>
    {confirm && <p>Leaving deletes your survey answers and usage milestones and ends beta emails. You keep your tasks and any extra trial time. We retain a record of the credit to prevent duplicate rewards.</p>}
    <button className="ss-action" onClick={async ()=>{
      if(!confirm) return setConfirm(true);
      try { await leave(); } catch {setError(true);}
    }}>{confirm?'Delete my research data':'Leave beta research'}</button>
    {confirm && <button className="ss-action" onClick={()=>setConfirm(false)}>Cancel</button>}
    {error && <p role="alert">Couldn’t leave. Please try again.</p>}
  </section>;
}

export function BetaGate({account,children}:{account:string;children:ReactNode}) {
  const {refresh}=useCurrentSubscription();
  const [status,setStatus]=useState<ResearchStatus>({member:false,usage:false,eligible:false});
  const [receipt,setReceipt]=useState<Submission|null>(null);
  const [offer,setOffer]=useState<ReturnType<typeof pending>>(null);
  useEffect(()=>{
    if(!enabled) return;
    let disposed=false;
    const v=pending();
    async function load() {
      const state=await request<ResearchStatus>('status',{account});
      if(disposed) return;
      setStatus(state);
      if(!v?.started) return;
      await request('start',v);
      await request('arrive',{account,id:v.id});
      if(disposed) return;
      if(state.member) forget();
      else setOffer(v);
    }
    void load().catch(()=>{ /* Keep the app usable offline. Retry on next launch. */ });
    return ()=>{disposed=true;};
  },[account]);
  useEffect(()=>{
    if(status.member && status.usage) return startMeasurement(account);
  },[account,status.member,status.usage]);
  const dismiss=()=>{setOffer(null);forget();};
  return <Participation.Provider value={!status.member?null:async ()=>{
    await request('leave',{account});
    setStatus({member:false,usage:false,eligible:false});
  }}>
    {children}
    {offer && <BetaSignup eligible={status.eligible} onSkip={dismiss} onSubmit={async data=>{
      const result=await request<Submission>('join',{account,...data,id:offer.id});
      setStatus({member:true,usage:result.usage,eligible:status.eligible});
      setReceipt(result);
      dismiss();
      if(result.trialEnd) void refresh();
    }}/>}
    {receipt && <SurveyThanks trialEnd={receipt.trialEnd} offered={status.eligible} onClose={()=>setReceipt(null)}/>}
  </Participation.Provider>;
}
