// @vitest-environment-options {"url":"https://launchspacetime.com/beta"}
import {it,expect,vi,afterEach,beforeEach} from 'vitest';
import {render,screen,fireEvent,cleanup,waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
const rpc = vi.hoisted(()=>vi.fn());
vi.mock('@/integrations/supabase/client',()=>({supabase:{rpc}}));
vi.mock('@/hooks/useSubscription',()=>({useCurrentSubscription:()=>({refresh:vi.fn()})}));
const url = '/beta?utm_source=meta&utm_medium=paid_social&utm_campaign=make_time_jan27&utm_content=reading&fbclid=UniqueTestClick_12345';
const send=vi.fn().mockResolvedValue({});
const key='spacetime.meta.registration.v1';
const open=async()=>{
  vi.stubEnv('VITE_BETA_RESEARCH','1');
  const {visit,pending}=await import('@/beta/research');
  const {rememberRegistration,reportRegistration,expireRegistration,paidClick}=await import('@/beta/metaSignup');
  visit(true);
  return {id:pending()!.id,rememberRegistration,reportRegistration,expireRegistration,paidClick};
};
beforeEach(()=>{
  vi.stubGlobal('fetch',send);
  history.replaceState(null,'',url);
  rpc.mockImplementation(async (_, {op})=>({data:op==='status'?{member:false,usage:false,eligible:true}:true,error:null}));
});
afterEach(()=>{
  cleanup();localStorage.clear();vi.unstubAllGlobals();vi.unstubAllEnvs();vi.restoreAllMocks();vi.clearAllMocks();
  Reflect.deleteProperty(navigator,'globalPrivacyControl');
});
it('only reports an opted-in new account after successful authenticated arrival and never duplicates it',async()=>{
  await open();
  const Landing=(await import('@/pages/Landing')).default;
  const {BetaGate}=await import('@/beta/BetaGate');
  const page=render(<MemoryRouter><Landing beta/></MemoryRouter>);
  const box=screen.getByRole('checkbox',{name:/Let Meta/});
  expect(box).not.toBeChecked();
  expect(localStorage.getItem(key)).toBeNull();
  fireEvent.click(box);
  fireEvent.click(screen.getByRole('button',{name:'Join the beta'}));
  expect(localStorage.getItem(key)).toContain('UniqueTestClick');
  expect(send).not.toHaveBeenCalled();
  page.unmount();
  history.replaceState(null,'','/app?private=private-test-value');
  const gate=<BetaGate account="private-account" createdAt={new Date().toISOString()}><span>Ready</span></BetaGate>;
  const first=render(gate);
  await waitFor(()=>expect(send).toHaveBeenCalledOnce());
  const [target,options]=send.mock.calls[0];
  const parsed=new URL(target);
  expect(parsed.origin+parsed.pathname).toBe('https://www.facebook.com/tr/');
  expect(Object.fromEntries(parsed.searchParams)).toEqual({id:'1807636816987389',ev:'CompleteRegistration',ts:expect.any(String),
    eid:expect.stringMatching(/^[a-f0-9-]{36}$/),dl:'https://launchspacetime.com/beta',noscript:'1',fbc:expect.stringMatching(/^fb\.1\.\d+\.UniqueTestClick_12345$/)});
  expect(options).toMatchObject({credentials:'omit',referrerPolicy:'no-referrer',redirect:'error'});
  expect(JSON.stringify(rpc.mock.calls)).not.toContain('UniqueTestClick');
  expect(localStorage.getItem(key)).toBeNull();
  first.unmount();render(gate);
  await screen.findByRole('button',{name:'Skip'});
  expect(send).toHaveBeenCalledOnce();
});
it.each(['decline','existing','missing date','expired','privacy','mismatched','tampered','blocked'])('skips %s',async kind=>{
  const {id,rememberRegistration,reportRegistration,expireRegistration}=await open();
  rememberRegistration(kind!=='decline');
  if(kind==='expired'){vi.spyOn(Date,'now').mockReturnValue(Date.now()+8*86400000);expireRegistration();}
  if(kind==='privacy')Object.defineProperty(navigator,'globalPrivacyControl',{value:true,configurable:true});
  if(kind==='tampered')localStorage.setItem(key,'oops');
  if(kind==='blocked')vi.spyOn(Storage.prototype,'getItem').mockImplementation(()=>{throw Error('blocked');});
  reportRegistration(kind==='mismatched'?'wrong':id,kind==='missing date'?undefined:new Date(kind==='existing'?0:Date.now()).toISOString());
  expect(send).not.toHaveBeenCalled();
});
it.each(['/beta',url.replace('meta','email'),url.replace('paid_social','organic'),url.replace('fbclid','code'),url+'%40mail',url.replace('/beta','/app')])('rejects unrelated or invalid URL %s',async path=>{
  history.replaceState(null,'',path);
  const {paidClick,rememberRegistration}=await open();
  expect(paidClick()).toBeNull();
  rememberRegistration(true);expect(localStorage.getItem(key)).toBeNull();
});
