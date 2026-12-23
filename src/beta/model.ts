export const tools = {
  google:'Google Calendar', apple:'Apple Calendar', calendar:'Another calendar', notion:'Notion',
  tasks:'Task manager', planner:'Daily planner app', notes:'Notes or reminders', paper:'Paper',
  memory:'Mostly in my head', other:'Other',
};
export const roles = { freelance:'Freelancer', owner:'Business owner', employee:'Employee', student:'Student',
  creative:'Creative professional', other:'Other' };
export const changes = { kept:'Yes, I still use it', stopped:'Yes, I stopped using it', no:'No' };
export const labels = {
  created:'Created a task', scheduled:'Scheduled a task', completed:'Completed scheduled work',
  space:'Space', focus:'Focus', routines:'Routines', tags:'Tags', reminders:'Reminders', insights:'Insights',
  billing:'Billing', practice:'Practiced', guide_done:'Finished guide', guide_skip:'Skipped guide',
  feedback:'Sent feedback', tutorials:'Opened video guide',
};
export type Kind = keyof typeof labels;
export type Answers = {interest:string;friction:string;tools:string[];roles:string[];days:number;change:keyof typeof changes};
export type Enrollment = {answers:Answers;interview:boolean;updates:boolean;agree:boolean;usage:boolean};
export type Milestone = {kind:Kind; at:string; platform:'web'|'mac'|'ios'};
export type Person = Omit<Enrollment,'agree'> & {code:string;rewarded:boolean;joined:string;channel:string;status:string|null;paid:boolean;contact:string|null;events:Milestone[]};
export type Channel = {channel:string;visits:number;starts:number;arrivals:number;signups:number;cents:number|null};
export type Report = {now:string;channels:Channel[];people:Person[];checkins?:Checkin[]};
const day = (time:string) => Math.floor(Date.parse(time)/86400000);
export const delta = (p:Person,e:Milestone) => day(e.at)-day(p.joined);
export const has = (p:Person,k:Kind) => p.events.some(e => e.kind===k);
export const planned = (p:Person) => has(p,'scheduled');
export const meaningful = (e:Milestone) => e.kind==='scheduled' || e.kind==='completed';
export function retention(people:Person[], now:string, start:number, end:number, days=1) {
  const eligible = people.filter(p => p.usage && day(now)-day(p.joined) >= end);
  const returned = eligible.filter(p => new Set(p.events.filter(e => days>1 ? e.kind==='scheduled' : meaningful(e))
    .map(e=>delta(p,e)).filter(d=>d>=start && d<end)).size>=days);
  return {eligible:eligible.length, returned:returned.length};
}
export const weekTwo = (list:Person[],now:string) => retention(list,now,7,14);
export function campaign(search:string) {
  const params = new URLSearchParams(search);
  const read = (key:string, fallback='none') => {
    const input = params.get('utm_'+key)?.trim().toLowerCase();
    return input && /^[a-z0-9_-]{1,48}$/.test(input) ? input : fallback;
  };
  return {source:read('source','direct'),medium:read('medium'),campaign:read('campaign'),creative:read('content')};
}

export const outcomes = {
  replaced: 'It replaced part of my usual planning routine.',
  alongside: 'I use it alongside my usual tools.',
  stopped: 'I tried it and stopped.',
  never: 'I haven’t tried it yet.',
};
export type CheckinAnswers = { days:number; outcome:keyof typeof outcomes; feedback:string };
export type Checkin = { submitted:string; answers:CheckinAnswers; code:string|null; channel:string|null };
