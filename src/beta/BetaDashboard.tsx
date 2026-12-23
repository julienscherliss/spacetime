import { CampaignLink } from './CampaignLink';
import {useEffect, useState} from 'react';
import {ChevronRight} from 'lucide-react';
import {outcomes,type Checkin,changes,delta,has,labels,planned,retention,roles,tools,weekTwo,type Person,type Report,type Kind,type Channel} from './model';
import {request} from './research';
import './beta.css';

const money=(n:number)=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n/100);
const pct=(n:number,d:number)=>d?Math.round(100*n/d)+'%':'—';
const date=(at:string)=>new Date(at).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
const display=(s:string)=>s.split('/').filter(part=>part!=='none').join(' / ') || s;
const count=(people:Person[],k:Kind)=>people.filter(p=>has(p,k)).length;
const options=(keys:string[],names:Record<string,string>)=>keys.map(k=>names[k]).join(', ');
function Bars({rows,total}:{rows:[string,number][];total:number}) {
  return <div className="beta-bars">{rows.map(([label,value])=>
    <div key={label}><span>{label}</span><i><b style={{width:total?pct(value,total):0}}/></i><span>{value}</span></div>)}</div>;
}

function Overview({people:everyone,now}:{people:Person[];now:string}) {
  const people=everyone.filter(p=>p.usage);
  const second=weekTwo(people,now);
  const latency=people.filter(planned).map(p=>Math.max(0,Math.min(...p.events.filter(e=>e.kind==='scheduled')
    .map(e=>Date.parse(e.at)))-Date.parse(p.joined))/60000).sort((a,b)=>a-b);
  const middle=latency.length/2;
  const minutes=Math.round((latency[Math.floor(middle)]+latency[Math.ceil(middle)-1])/2);
  const range=[
    ['Next day',retention(people,now,1,2)],['Week two',second],['Week four',retention(people,now,21,28)],
    ['Planned on 3+ days in week one',retention(people,now,0,7,3)]
  ] as const;
  return <>
    <div className="beta-hero">
      <div><h2>Week two</h2><p>Scheduled or completed work on days 7–13</p></div>
      <div><strong>{pct(second.returned,second.eligible)}</strong><span>{second.returned} of {second.eligible} eligible</span></div>
    </div>
    <div className="beta-pair"><section>
      <h3>First steps</h3>
      <Bars total={everyone.length} rows={[[ 'Submitted answers',everyone.length],['Received an extra week',everyone.filter(p=>p.rewarded).length]]}/>
      <Bars total={people.length} rows={[[ 'Sharing activity',people.length],['Created a task',count(people,'created')],
        ['Scheduled a task',count(people,'scheduled')],['Completed scheduled work',count(people,'completed')]]}/>
      <small>Median time to schedule · {latency.length ? minutes<1?'Under a minute':minutes<60?minutes+' min':(minutes/60).toFixed(1)+' hours':'—'}</small>
    </section><section><h3>Returning to plan</h3>
      {range.map(([label,v])=><div className="beta-row" key={label}><span>{label}</span><span>{v.returned} / {v.eligible}</span><b>{pct(v.returned,v.eligible)}</b></div>)}
      <small>Only completed windows count. Day 0 is the UTC date someone joins.</small>
    </section></div>
    <div className="beta-pair"><section><h3>Feature use</h3>
      <Bars total={people.length} rows={(['space','focus','tags','reminders','routines','billing','insights'] as Kind[]).map(k=>[labels[k],count(people,k)])}/>
    </section><section><h3>Learning &amp; feedback</h3>
      <Bars total={people.length} rows={(['tutorials','practice','guide_done','guide_skip','feedback'] as Kind[]).map(k=>[labels[k],count(people,k)])}/>
      <div className="beta-row"><span>Open to interviews</span><b>{everyone.filter(p=>p.interview).length}</b></div>
      <div className="beta-row"><span>Product updates</span><b>{everyone.filter(p=>p.updates).length}</b></div>
    </section></div>
    <div className="beta-pair"><section><h3>Subscription</h3>
      <Bars total={everyone.length} rows={[[ 'In trial',everyone.filter(p=>p.status==='trialing').length],
        ['Currently paid',everyone.filter(p=>p.paid).length]]}/></section>
      <section><h3>Devices used</h3>
      <Bars total={people.length} rows={['web','mac','ios'].map((key,i)=>[['Web','Mac','iPhone'][i],people.filter(p=>p.events.some(e=>e.platform===key)).length])}/>
    </section></div>
    <small>Usage and retention include only participants who chose to share activity. Practice tasks, recurring work and calendar imports are excluded from scheduling and completion. Only actions received while connected are counted.</small>
  </>;
}

function Source({channel:c,report,onSave}:{channel:Channel;report:Report;onSave:(cents:number)=>Promise<void>}) {
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  const people=report.people.filter(p=>p.channel===c.channel);
  const active=people.filter(p=>p.usage && planned(p)).length;
  const w=weekTwo(people,report.now);
  const cost=(n:number)=>c.cents!==null && n ? money(c.cents/n):'—';
  return <details>
    <summary className="beta-grid"><span><ChevronRight size={15}/>{display(c.channel)}</span>
      <span>{c.visits}</span><span>{c.starts}</span><span>{c.arrivals}</span><span>{c.signups}</span><span>{people.length}</span>
      <span>{active}</span><span>{w.returned}/{w.eligible}</span></summary>
    <div className="beta-detail"><p>Source / medium / campaign / content</p><div>{c.channel}</div>
      <form onSubmit={async e=>{
        e.preventDefault();
        const amount=Number(new FormData(e.currentTarget).get('spend'));
        setBusy(true);setError(false);
        try { await onSave(Math.round(amount*100)); } catch {setError(true);} finally {setBusy(false);}
      }}>
        <label>Total spend in USD <input name="spend" required type="number" min="0" max="1000000" step="0.01" defaultValue={c.cents===null?'':c.cents/100}/></label>
        <button disabled={busy}>{busy?'Saving…':'Save spend'}</button>
      </form>
      {error && <p role="alert">Couldn’t save spend. Try again.</p>}
      <p>Per new account {cost(c.signups)} · Per member {cost(people.length)} · Per planner {cost(active)} · Per week-two return {cost(w.returned)}</p>
    </div>
  </details>;
}

function Participants({people}:{people:Person[]}) {
  const [filter,setFilter]=useState('all');
  const [role,setRole]=useState('');
  const [tool,setTool]=useState('');
  const matches=people.filter(p=>(!role || p.answers.roles.includes(role)) && (!tool || p.answers.tools.includes(tool)) &&
    (filter==='all'|| (filter==='interview'?p.interview:filter==='updates'?p.updates:filter==='rewarded'?p.rewarded:filter==='unrewarded'?!p.rewarded:p.usage && !planned(p))));
  return <>
    <div className="beta-heading"><h2>Participants</h2><select aria-label="Participant filter" value={filter} onChange={e=>setFilter(e.target.value)}>
      <option value="all">Everyone</option><option value="interview">Interview opt-in</option>
      <option value="rewarded">Extra week awarded</option><option value="unrewarded">No extra week</option>
      <option value="updates">Update opt-in</option><option value="inactive">No schedule yet</option>
    </select></div>
    <div className="beta-filters">
      <select aria-label="Role" value={role} onChange={e=>setRole(e.target.value)}>
        <option value="">All roles</option>
        {Object.entries(roles).map(([key,label])=><option value={key} key={key}>{label}</option>)}
      </select>
      <select aria-label="Planning tool" value={tool} onChange={e=>setTool(e.target.value)}>
        <option value="">All tools</option>
        {Object.entries(tools).map(([key,label])=><option value={key} key={key}>{label}</option>)}
      </select>
    </div>
    <p>{matches.length} {matches.length===1?'person':'people'} · Select a response to see answers and activity.</p>
    {matches.map(p=><details key={p.code}>
      <summary className="beta-person"><ChevronRight size={16}/><span>{p.answers.interest}
        <small>{date(p.joined)} · {display(p.channel)}</small></span><small>{!p.usage?'Answers only':planned(p)?'Scheduled':'Joined'}</small></summary>
      <div className="beta-detail">
        <dl>{[
          ['Last planning setback',p.answers.friction || 'Skipped'],['Current tools',options(p.answers.tools,tools)],
          ['Days planned',p.answers.days+' of 7'],['Roles',options(p.answers.roles,roles)],
          ['Tried a new method',changes[p.answers.change]],['Contact permission',[p.interview?'Interview':'',p.updates?'Updates':''].filter(Boolean).join(' and ')||'None'],
          ...(p.contact && (p.interview || p.updates)?[['Email',p.contact]]:[]),
          ['Subscription',p.status||'—'],['Signup reward',p.rewarded?'7 days added':'None']
        ].map(([label,text])=><div key={label}><dt>{label}</dt><dd>{text}</dd></div>)}</dl>
        <h3>Activity</h3>
        {!p.usage ? <p>Activity sharing is off.</p> : p.events.length===0 && <p>No actions recorded yet.</p>}
        {p.events.map(e=><div className="beta-row" key={e.kind+e.platform+e.at}><span>Day {delta(p,e)} · {labels[e.kind]}</span><small>{e.platform}</small></div>)}
      </div>
    </details>)}
  </>;
}

function Checkins({entries}:{entries:Checkin[]}) {
  return <section>
    <h2>Day 12 check-ins</h2>
    <p>{entries.length} responses · {entries.filter(c=>!c.code).length} without a signup survey</p>
    {entries.length>0 && <Bars total={entries.length} rows={Object.entries(outcomes).map(([key,label])=>
      [label,entries.filter(c=>c.answers.outcome===key).length])}/>}
    {entries.map(({submitted,answers,channel,code},index)=>
      <details key={submitted+index}>
        <summary className="beta-person"><ChevronRight size={16}/><span>{outcomes[answers.outcome]}
          <small>{date(submitted)} · {channel?display(channel):'No signup survey'}</small></span>
          <small>{answers.days} of 7 days</small></summary>
        <div className="beta-detail"><p>{answers.feedback || 'No written feedback'}</p>
          <small>{code?'Both surveys completed':'Check-in only'} · 7 days added</small></div>
      </details>)}
  </section>;
}

export function BetaDashboard({demo}:{demo?:Report}) {
  const [report,setReport]=useState(demo);
  const [error,setError]=useState(false);
  const [version,retry]=useState(0);
  const [tab,setTab]=useState('Overview');
  const [channel,setChannel]=useState('');
  useEffect(()=>{
    if(demo) return;
    let active=true;
    setError(false);
    void request<Report>('report').then(data=>{if(active) setReport(data);}).catch(()=>{if(active) setError(true);});
    return ()=>{active=false;};
  },[demo,version]);
  if(error) return <p role="alert">Couldn’t load beta research. <button className="underline" onClick={()=>retry(version+1)}>Try again</button></p>;
  if(!report) return <p role="status">Loading research…</p>;
  const people=report.people.filter(p=>!channel || p.channel===channel);
  return <article className="beta-surface beta-report">
    <header className="beta-heading"><span><i/>Beta research</span><small>{demo?'Sample data · ':''}{date(report.now)}</small></header>
    <nav aria-label="Beta dashboard">{['Overview','Acquisition','Participants','Day 12'].map(title=>
      <button key={title} aria-pressed={tab===title} onClick={()=>setTab(title)}>{title}</button>)}
      {tab!=='Acquisition' && <select aria-label="Campaign" value={channel} onChange={e=>setChannel(e.target.value)}>
        <option value="">All campaigns</option>{report.channels.map(c=><option key={c.channel} value={c.channel}>{display(c.channel)}</option>)}
      </select>}
    </nav>
    {tab==='Acquisition'?<>
      <h2>Acquisition</h2><p>First visit to the beta page within a seven-day browser window. Opens include returning accounts. New counts accounts created since that visit. Select a campaign to enter spend.</p>
      <CampaignLink demo={!!demo}/>
      {!report.channels.length?<p>No visits yet.</p>:<div className="beta-table">
        <div className="beta-grid"><span>Campaign</span><span>Visits</span><span>Starts</span><span>Opens</span><span>New</span><span>Joined</span><span>Planned</span><span>Week 2</span></div>
        {report.channels.map(c=><Source key={c.channel} channel={c} report={report} onSave={async cents=>{
          if(!demo) await request('spend',{channel:c.channel,cents});
          setReport({...report,channels:report.channels.map(v=>v===c?{...c,cents}:v)});
        }}/>)}</div>}
      <small>Joined counts current research members. Planned and Week 2 include only members who share activity. Week 2 shows returns out of eligible members. Spend includes recent arrivals still waiting to qualify.</small>
    </>:tab==='Day 12'?<Checkins entries={(report.checkins??[]).filter(c=>!channel || c.channel===channel)}/>:!people.length?<section><h2>No participants yet</h2><p>Responses appear here once someone opts into research.</p></section>:
      tab==='Overview'?<Overview people={people} now={report.now}/>:<Participants people={people}/>}
  </article>;
}
