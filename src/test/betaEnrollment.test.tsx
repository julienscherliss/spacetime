import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {milestone} from '@/beta/events';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/useSubscription',()=>({useCurrentSubscription:()=>({refresh})}));
const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/integrations/supabase/client', () => ({supabase:{rpc}}));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  localStorage.removeItem('spacetime.beta.invite.v1');
  rpc.mockReset();
});

it('attributes the first visit, supports skipping, and only measures while enrolled',async () => {
  vi.stubEnv('VITE_BETA_RESEARCH','1');
  const {visit,pending} = await import('@/beta/research');
  const {BetaGate,BetaPrivacy} = await import('@/beta/BetaGate');
  let enrolled = false;
  rpc.mockImplementation(async (_name,{op}) => {
    if (op==='leave') enrolled=false;
    return {data:op==='status' ? {member:enrolled,usage:enrolled,eligible:!enrolled} : true,error:null};
  });
  window.history.replaceState(null,'','/beta?utm_source=studio&utm_medium=organic');
  visit();
  const id = pending()?.id;
  expect(id).toBeTruthy();
  window.history.replaceState(null,'','/beta?utm_source=second');
  visit(true);
  expect(pending()).toMatchObject({id,source:'studio',started:true});
  const ui = <BetaGate account="tester"><BetaPrivacy/></BetaGate>;
  const first = render(ui);
  fireEvent.click(await screen.findByRole('button',{name:'Skip'}));
  expect(pending()).toBeNull();
  first.unmount();
  const events = () => rpc.mock.calls.filter(([,args])=>args.op==='event');
  milestone('space');
  expect(events()).toHaveLength(0);
  enrolled=true;
  render(ui);
  const leave = await screen.findByRole('button',{name:'Leave beta research'});
  milestone('space');
  milestone('space');
  expect(events()).toEqual([['beta_request',{op:'event',payload:{account:'tester',kind:'space',platform:'web'}}]]);
  fireEvent.click(leave);
  fireEvent.click(screen.getByRole('button',{name:'Delete my research data'}));
  await waitFor(()=>expect(screen.queryByText('Planning research')).toBeNull());
  milestone('focus');
  expect(events()).toHaveLength(1);
  expect(enrolled).toBe(false);
});

it('refreshes the plan and shows the server date without requiring activity or contact opt-ins',async()=>{
  vi.stubEnv('VITE_BETA_RESEARCH','1');
  const {visit} = await import('@/beta/research');
  const {BetaGate} = await import('@/beta/BetaGate');
  rpc.mockImplementation(async (_name,{op})=>{
    if(op==='status') return {data:{member:false,usage:false,eligible:true}};
    if(op==='join') return {data:{usage:false,trialEnd:'2027-01-28T18:00:00Z'}};
    return {data:true};
  });
  Element.prototype.scrollIntoView ??= ()=>{};
  visit(true);
  render(<BetaGate account="tester"><span>Schedule</span></BetaGate>);
  expect(await screen.findByText(/add 7 days/)).toBeVisible();
  const click=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
  fireEvent.change(screen.getAllByRole('textbox')[0],{target:{value:'I plan shoots'}});
  click('Paper');click('Continue');click('3');click('Freelancer');
  fireEvent.click(screen.getByLabelText('No'));
  fireEvent.click(screen.getByLabelText(/agree to share/));
  click('Submit answers');
  expect(await screen.findByText('One more week to plan')).toBeVisible();
  expect(screen.getByText(new Date('2027-01-28T18:00:00Z').toLocaleDateString(undefined,
    {month:'long',day:'numeric',year:'numeric'}))).toBeVisible();
  expect(refresh).toHaveBeenCalledTimes(1);
  click('Done');
  milestone('scheduled');
  expect(rpc.mock.calls.some(([,args])=>args.op==='event')).toBe(false);
  expect(rpc.mock.calls.find(([,args])=>args.op==='join')?.[1].payload)
    .toMatchObject({agree:true,usage:false,interview:false,updates:false});
});

it('offers a direct-install questionnaire from Settings, rechecks eligibility and supports skipping',async()=>{
  vi.stubEnv('VITE_BETA_RESEARCH','1');
  const native=await import('@/utils/nativePlatform');
  const ios=vi.spyOn(native,'isIOSNative').mockReturnValue(true);
  const {BetaGate,QuestionnaireLink}=await import('@/beta/BetaGate');
  let eligible=true;
  rpc.mockImplementation(async (_name,{op})=>({data:op==='status'?{member:false,usage:false,eligible}:true}));
  try {
    render(<BetaGate account="tester"><QuestionnaireLink/></BetaGate>);
    const open=await screen.findByRole('button',{name:/Take the 2-minute/});
    expect(screen.getByText(/add 7 days/)).toBeVisible();
    expect(rpc.mock.calls.map(([,a])=>a.op)).toEqual(['status']);
    eligible=false;
    fireEvent.click(open);
    expect(await screen.findByRole('dialog')).toBeVisible();
    expect(screen.queryByText(/add 7 days/)).toBeNull();
    expect(rpc.mock.calls.find(([,a])=>a.op==='start')?.[1].payload).toMatchObject({source:'ios',medium:'settings'});
    fireEvent.click(screen.getByRole('button',{name:'Skip'}));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(open).toBeVisible();
    expect(rpc.mock.calls.some(([,a])=>a.op==='join')).toBe(false);
  } finally { ios.mockRestore(); }
});

it('does not ask an existing member to complete the questionnaire again',async()=>{
  vi.stubEnv('VITE_BETA_RESEARCH','1');
  const {BetaGate,BetaPrivacy,QuestionnaireLink}=await import('@/beta/BetaGate');
  rpc.mockResolvedValue({data:{member:true,usage:false,eligible:false}});
  render(<BetaGate account="tester"><QuestionnaireLink/><BetaPrivacy/></BetaGate>);
  expect(await screen.findByText('Leave beta research')).toBeVisible();
  expect(screen.queryByText(/Take the 2-minute/)).toBeNull();
});

it('lets an expired nonmember dismiss, reopen and earn the day-12 week without enrolling',async()=>{
  vi.stubEnv('VITE_BETA_RESEARCH','1');
  refresh.mockClear();
  const {BetaGate,QuestionnaireLink,BetaPrivacy}=await import('@/beta/BetaGate');
  let dismissed=false;
  let attempts=0;
  rpc.mockImplementation(async (_name,{op})=>{
    if(op==='status') return {data:{member:false,usage:false,eligible:false,signupClosed:true,checkinAvailable:true,dismissed}};
    if(op==='dismiss_checkin') dismissed=true;
    if(op==='checkin') return ++attempts===1?{error:new Error('offline')}:{data:{trialEnd:'2027-01-20T18:00:00Z'}};
    return {data:true};
  });
  render(<BetaGate account="tester" locked><QuestionnaireLink compact/><BetaPrivacy/></BetaGate>);
  fireEvent.click(await screen.findByRole('button',{name:'Not now'}));
  expect(dismissed).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:/Get 7 more days free/}));
  const submit=await screen.findByRole('button',{name:'Submit answers'});
  expect(submit).toBeDisabled();
  fireEvent.click(screen.getByRole('button',{name:'0'}));
  fireEvent.click(screen.getByLabelText(/tried it and stopped/));
  expect(submit).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/agree to share/));
  fireEvent.click(submit);
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(refresh).not.toHaveBeenCalled();
  fireEvent.click(submit);
  expect(await screen.findByText('One more week to plan')).toBeVisible();
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(rpc.mock.calls.filter(([,a])=>a.op==='checkin')[0][1].payload)
    .toEqual({account:'tester',agree:true,answers:{days:0,outcome:'stopped',feedback:''}});
  fireEvent.click(screen.getByRole('button',{name:'Done'}));
  expect(screen.queryByText(/Get 7 more days free/)).toBeNull();
  expect(screen.getByText('Leave beta research')).toBeVisible();
  expect(rpc.mock.calls.some(([,a])=>['event','join','start'].includes(a.op))).toBe(false);
});

it('rechecks the server on day 12 while an active member keeps the app open',async()=>{
  vi.stubEnv('VITE_BETA_RESEARCH','1');
  const {BetaGate}=await import('@/beta/BetaGate');
  const status={member:true,eligible:false,usage:false};
  rpc.mockResolvedValueOnce({data:{...status,checkinInMs:50}})
    .mockResolvedValueOnce({data:{...status,checkinAvailable:true}});
  render(<BetaGate account="tester"><div>Schedule</div></BetaGate>);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(await screen.findByText('How’s it going?')).toBeVisible();
  expect(rpc.mock.calls.map(([,a])=>a.op)).toEqual(['status','status']);
});

it('respects a check-in dismissed on another device and leaves it in Settings',async()=>{
  vi.stubEnv('VITE_BETA_RESEARCH','1');
  const {BetaGate,QuestionnaireLink}=await import('@/beta/BetaGate');
  rpc.mockResolvedValue({data:{member:true,eligible:false,usage:false,checkinAvailable:true,dismissed:true}});
  render(<BetaGate account="tester"><QuestionnaireLink/></BetaGate>);
  expect(await screen.findByText('Take the 1-minute check-in')).toBeVisible();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('shows a return date before day 12 on the paywall without granting an early bonus',async()=>{
  vi.stubEnv('VITE_BETA_RESEARCH','1');
  const {BetaGate,QuestionnaireLink}=await import('@/beta/BetaGate');
  rpc.mockResolvedValue({data:{member:false,eligible:false,usage:false,signupClosed:true,checkinInMs:5*86400000}});
  render(<BetaGate account="tester" locked><QuestionnaireLink compact/></BetaGate>);
  expect(await screen.findByText(/Return on .* for an optional check-in/)).toBeVisible();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});
