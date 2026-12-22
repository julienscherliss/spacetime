import { useEffect,useRef,useState } from 'react';
import { PushNotifications } from '@capacitor/push-notifications';
import type { PluginListenerHandle } from '@capacitor/core';
import { toast } from 'sonner';
import { pilotBuild } from '@/lib/taskPushCutover';
import { supabase } from '@/integrations/supabase/client';
import { useTimezoneStore } from '@/store/timezoneStore';
import { useTaskStore } from '@/store/taskStore';
import { clearTaskPushTaps,queueTaskPushTap } from '@/lib/taskPushTapQueue';
import { registerTaskPush,sendTaskPushTest,acknowledgeTaskPushTest,resolveTaskPushDelivery,configureTaskPush,
  taskPushStatus,beginTaskPushShadow,cutOverTaskPush,rollbackTaskPush,pendingTaskPushRevocation,retryPendingTaskPushRevocation,reconcileRevokedLocalOwnership } from '@/lib/taskPushClient';

export function TaskPushPilotBridge(){return pilotBuild()?<Pilot/>:null;}
function Pilot(){
  const [open,setOpen]=useState(false),[status,setStatus]=useState('Not opted in'),[ready,setReady]=useState(false);
  const [mode,setMode]=useState<'off'|'minimal'|'smart'|'all'>('smart');
  const [sound,setSound]=useState(false),[warning,setWarning]=useState(true);
  const [pending,setPending]=useState('');
  const [testResult,setTestResult]=useState('');
  const busy=useRef(false);
  const [opted,setOpted]=useState(false);
  const optRef=useRef(false),tokenRef=useRef(''),seen=useRef(new Set<string>());
  useEffect(()=>{
    let disposed=false,owner:string|null=null;
    const listeners:PluginListenerHandle[]=[];
    const safe=(message:string)=>{if(!disposed)setStatus(message);};
    async function recoverRevocation() {
      try {
        if(pendingTaskPushRevocation())await retryPendingTaskPushRevocation();
        if(await reconcileRevokedLocalOwnership())safe('Previous registration revoked; local reminders restored');
      }catch{safe('Waiting to sync previous registration revocation');}
    }
    async function mount(){
      try {
        for(const promise of [
          PushNotifications.addListener('registration',async({value})=>{
            if(disposed||!optRef.current)return;tokenRef.current=value;
            try{
              await registerTaskPush(value,true);
              const {data:{session}}=await supabase.auth.getSession();
              if(!disposed&&session?.user.id)localStorage.setItem('spacetime.taskPushConsent',session.user.id);
              safe('Server registration confirmed; test delivery unverified');
            }
            catch{safe('Server registration failed or not enabled');}
          }),
          PushNotifications.addListener('registrationError',()=>safe('Native token registration failed')),
          PushNotifications.addListener('pushNotificationReceived',n=>{
            if(!disposed&&n.data?.kind==='test'){
              setTestResult('Test received while the app was open.');setOpen(true);return;
            }
            if(disposed||n.data?.kind!=='task'||typeof n.data.delivery!=='string'||seen.current.has(n.data.delivery))return;
            seen.current.add(n.data.delivery);
            if(seen.current.size>100)seen.current.delete(seen.current.values().next().value!);
            toast('Scheduled reminder',{description:'Open the task from your schedule'});
          }),
          PushNotifications.addListener('pushNotificationActionPerformed',async a=>{
            if(disposed||a.actionId!=='tap')return;
            const data=a.notification.data;
            try {
              if(data?.kind==='test'&&typeof data.trace==='string'){
                await acknowledgeTaskPushTest(data.trace);setTestResult('Test tap confirmed by the server.');setOpen(true);return;
              }
              if(data?.kind==='task'&&typeof data.delivery==='string'){
                const result=await resolveTaskPushDelivery(data.delivery);
                if(!disposed)queueTaskPushTap({owner:result.owner,delivery:data.delivery,targetIds:result.targets});
              }
            }catch{safe('Notification expired or belongs to a different account');}
          }),
        ]) {
          const handle=await promise;
          if(disposed)await handle.remove();else listeners.push(handle);
        }
        if(!disposed){
          setReady(true);
          await recoverRevocation();
          const {data:{session}}=await supabase.auth.getSession();
          if(session?.user.id&&localStorage.getItem('spacetime.taskPushConsent')===session.user.id){
            optRef.current=true;setOpted(true);
            if((await PushNotifications.checkPermissions()).receive==='granted')await PushNotifications.register();
            else safe('Permission disabled; restore in iPhone Settings');
          }
        }
      }catch{safe('Push listeners unavailable');}
    }
    void mount();
    let recoveryTimer:ReturnType<typeof setTimeout>|undefined;
    const {data:{subscription}}=supabase.auth.onAuthStateChange((event,session)=>{
      const next=session?.user.id??null;
      if(owner&&owner!==next){clearTaskPushTaps();optRef.current=false;tokenRef.current='';setOpted(false);safe('Account changed; pilot registration paused');}
      owner=next;
      if(event==='SIGNED_IN'&&next){clearTimeout(recoveryTimer);recoveryTimer=setTimeout(()=>{if(!disposed)void recoverRevocation();},0);}
    });
    const resume=()=>{
      if(document.hidden)return;
      if(!optRef.current){void recoverRevocation();return;}
      void PushNotifications.checkPermissions().then(async p=>{
        if(p.receive==='granted')await PushNotifications.register();
        else if(tokenRef.current){await registerTaskPush(tokenRef.current,false);safe('Notification permission disabled');}
      }).catch(()=>safe('Permission or registration refresh failed'));
    };
    document.addEventListener('visibilitychange',resume);
    return()=>{disposed=true;clearTimeout(recoveryTimer);subscription.unsubscribe();listeners.forEach(h=>void h.remove());document.removeEventListener('visibilitychange',resume);};
  },[]);
  async function run(fn:()=>Promise<unknown>,success?:string,progress='Updating…'){
    if(busy.current)return;
    busy.current=true;setPending(progress);
    const testing=fn===sendTaskPushTest;
    if(testing)setTestResult('');
    try{
      await fn();
      if(testing)setTestResult(old=>old||'Apple accepted the test. Tap the notification to confirm.');
      else if(success)setStatus(success);
    }catch(error){
      if(testing)setTestResult(error instanceof Error&&error.message==='test-limited'
        ? 'Test unavailable. Wait two minutes between attempts.'
        : 'Test delivery unconfirmed. Check the lock screen before retrying.');
      else setStatus('Update failed. Check server status before retrying.');
    }finally{busy.current=false;setPending('');}
  }
  return <div className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-3 max-h-[75dvh] overflow-auto z-[100000] max-w-[calc(100vw-24px)] rounded-md border bg-background p-3 shadow-md text-xs">
    <button onClick={()=>setOpen(!open)}>iPhone reminders {open?'−':'+'}</button>
    {open&&<div className="mt-2 space-y-2">
      <p>Opt in to receive generic reminders from Spacetime on this iPhone. Delivery requires a connection.</p>
      <div role="status" className="sticky top-0 bg-background py-2 font-semibold">
        <p>{pending||status}</p>
        {testResult&&<p className="mt-1">{testResult}</p>}
      </div>
      <fieldset disabled={!!pending} className="space-y-3 disabled:opacity-60">
      <button disabled={!ready} onClick={()=>void run(async()=>{
        let p=await PushNotifications.checkPermissions();if(p.receive==='prompt')p=await PushNotifications.requestPermissions();
        if(p.receive!=='granted')throw Error('Permission denied');optRef.current=true;setOpted(true);await PushNotifications.register();
      },'Waiting for native registration')}>Opt in and register</button>
      {opted&& <>
        <button className="block border p-1" onClick={()=>void run(sendTaskPushTest,undefined,'Sending test… Lock your phone now.')}>{pending.startsWith('Sending')?'Sending…':'Send test'}</button>
        <label className="block">Mode <select value={mode} onChange={e=>setMode(e.target.value as typeof mode)}>
          <option value="off">Off</option><option value="minimal">Minimal</option><option value="smart">Smart</option><option value="all">All</option>
        </select></label>
        <label className="block"><input type="checkbox" checked={sound} onChange={e=>setSound(e.target.checked)}/> Sound</label>
        <label className="block"><input type="checkbox" checked={warning} onChange={e=>setWarning(e.target.checked)}/> 5-minute automatic warning</label>
        <button className="block border p-1" onClick={()=>void run(()=>configureTaskPush(mode,sound,warning?5:0,useTaskStore.getState().routinesEnabled),'Settings saved','Saving settings…')}>Save pilot settings</button>
        <button className="block border p-1" onClick={()=>void run(async()=>{const s=await taskPushStatus();setStatus(s.transport);})}>Check server status</button>
        <button className="block border p-1" onClick={()=>void run(beginTaskPushShadow,'Shadow mode; no sends')}>Enter shadow</button>
        <button className="block border p-1" onClick={()=>void run(cutOverTaskPush,'Cutover confirmed by server')}>Drain local alerts and switch</button>
        <button className="block border p-1" onClick={()=>void run(rollbackTaskPush,'Server confirmed legacy ownership')}>Rollback to local</button>
      </>}
      </fieldset>
    </div>}
  </div>;
}
