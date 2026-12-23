import {AdminPanel} from '@/components/AdminPanel';
import {adminExample} from './adminExample';
import {useState} from 'react';
import {TrialCheckin} from '@/beta/TrialCheckin';
import {BetaDashboard} from '@/beta/BetaDashboard';
import {BetaSignup, SurveyThanks} from '@/beta/BetaSignup';
import type {Report,Kind,Person} from '@/beta/model';
import Landing from '@/pages/Landing';

function example():Report {
  const now='2026-12-22T12:00:00Z';
  const channels=[
    {channel:'youtube/organic/routines/studio',visits:93,starts:29,arrivals:22,signups:19,cents:null},
    {channel:'instagram/social/space/week',visits:78,starts:25,arrivals:19,signups:15,cents:4200},
    {channel:'direct/none/none/none',visits:37,starts:17,arrivals:14,signups:12,cents:0},
  ];
  const examples=[
    ['I want to see how much fits between client calls.','My last shoot ran late and I lost track of edits.'],
    ['I need to make time for my studio.','I put six hours of work into a three-hour afternoon.'],
    ['I keep a paper list and want to try a calendar.',''],
    ['I’m juggling classes and freelance work.','An assignment slipped when a meeting moved.'],
    ['I’d like a calmer way to start the day.','My tasks were spread across three apps.'],
    ['I want to protect time to write.','I kept pushing time for my own work to tomorrow.']
  ];
  const people=Array.from({length:24},(_,i):Person=>{
    const days=i*2+1;
    const at=(d:number)=>new Date(Date.parse(now)+(d-days)*86400000+(1+i%9)*60000).toISOString();
    const events:Person['events']=[];
    const add=(kind:Kind,d=0)=>{if(d<=days) events.push({kind,at:at(d),platform:d%2?'ios':i%4?'web':'mac'});};
    add(i%4?'practice':'guide_skip');
    if(i%4) add('guide_done');
    if(i%9) {add('created');add('space');}
    if(i%9 && i%5){
      add('scheduled');
      if(i%7){add('completed');add('focus');add('scheduled',1);}
      if(i%3){add('tags');add('scheduled',3);add('scheduled',8);add('completed',11);}
      if(i%2) {add('reminders');add('scheduled',23);}
      if(i%4===1){add('routines');add('insights');add('feedback');}
    }
    const [interest,friction]=examples[i%examples.length];
    const interview=i%4===0,updates=i%3===0;
    const usage=i%6!==2, rewarded=i%5!==0;
    return {usage,rewarded,code:String(i),channel:channels[Math.floor(i/2)%3].channel,joined:new Date(Date.parse(now)-days*86400000).toISOString(),
      contact:interview||updates?'tester'+i+'@example.org':null,interview,updates,paid:i%7===1,
      status:i%7===1?'active':days<(rewarded?14:7)?'trialing':'expired',events:usage?events.sort((a,b)=>a.at.localeCompare(b.at)):[],
      answers:{interest,friction,days:i%8,tools:i%2?['google','paper']:['notes'],roles:i%3?['freelance','creative']:['student'],change:i%2?'kept':'stopped'}};
  });
  return {people,channels,now,checkins:[{submitted:now,channel:people[7].channel,code:people[7].code,
    answers:{days:4,outcome:'alongside',feedback:'I plan shoots here and keep appointments in my calendar.'}},
    {submitted:now,channel:null,code:null,answers:{days:0,outcome:'stopped',feedback:'I ran out of time during the first week.'}}]};
}
export function BetaPreview({preview}:{preview:string}) {
  const [demo]=useState(example);
  const [open,setOpen]=useState(preview==='beta-signup');
  const [checkin,setCheckin]=useState(preview==='beta-checkin');
  const [joined,setJoined]=useState(0);
  if(preview==='admin') return <AdminPanel open demo={{metrics:adminExample,report:demo}} onClose={()=>location.assign('?preview=settings')}/>;
  if(preview==='welcome') return <Landing/>;
  return <main style={{height:'100dvh',background:'#ecebe6',overflowY:'auto',padding:'clamp(6px,3vw,38px)'}}>
    <div style={{display:'flex',gap:20,maxWidth:1060,margin:'0 auto',padding:'6px 12px 20px',fontSize:15,alignItems:'center',color:'#262623'}}>
      <span style={{marginRight:'auto'}}>Spacetime</span>
      <button onClick={()=>setOpen(true)}>Questionnaire</button>
      <button onClick={()=>setCheckin(true)}>Preview check-in</button>
      <a href="?preview=welcome">Welcome</a>
    </div>
    {joined>0 && <SurveyThanks demo offered nextSurvey={joined===14} trialEnd={new Date(Date.parse(demo.now)+joined*86400000).toISOString()} onClose={()=>setJoined(0)}/>}
    <BetaDashboard demo={demo}/>
    {checkin && <TrialCheckin demo onSkip={()=>setCheckin(false)} onSubmit={async ()=>{setJoined(21);setCheckin(false);}}/>}
    {open && <BetaSignup demo eligible onSkip={()=>setOpen(false)} onSubmit={async ()=>{setJoined(14);setOpen(false);}}/>}
  </main>;
}
