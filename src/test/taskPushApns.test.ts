import {describe,it,expect} from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { createSandboxApnsSender, makeProviderJwt,makePushMessage } from '../../supabase/functions/_shared/taskPushApns';
const config={keyId:'local',teamId:'local',privateKey:generateKeyPairSync('ec',{namedCurve:'prime256v1'}).privateKey.export({type:'pkcs8',format:'pem'}).toString()};
describe('sandbox-only APNs adapter',()=>{
  it('uses a 64-byte ES256 provider signature and minimal generic task content',()=>{
    expect(Buffer.from(makeProviderJwt(config).split('.')[2],'base64url')).toHaveLength(64);
    const msg=makePushMessage({kind:'task',trace:'synthetic',sound:false,expiresAt:Date.now()+30_000,collapseKey:'device:minute'});
    expect(msg.headers['apns-topic']).toBe('com.spacetimelabs.spacetime');
    expect(msg.headers['apns-collapse-id']).toHaveLength(64);
    expect(msg.payload).toMatchObject({kind:'task',delivery:'synthetic'});
    expect(msg.payload.aps).not.toHaveProperty('sound');
  });
  it('rejects production before network access and rejects expired messages',async()=>{
    const sender=createSandboxApnsSender(config);
    await expect(sender('01'.repeat(32),'production',{kind:'test',trace:'test',sound:false,expiresAt:Date.now()+30000})).rejects.toThrow('sandbox');
    expect(()=>makePushMessage({kind:'test',trace:'test',sound:false,expiresAt:Date.now()-1000})).toThrow('Expired');
  });
});

import { createTaskApnsSender, taskProviderConfig } from '../../supabase/functions/_shared/taskPushApns';
import { vi } from 'vitest';
it('pins a release sender to production and never probes the other host',async()=>{
  const connect=vi.fn(()=>{throw Error('mock connection');});
  const send=createTaskApnsSender(config,'production',connect);
  const msg={kind:'test' as const,trace:'synthetic',sound:false,expiresAt:Date.now()+30000};
  await expect(send('ab'.repeat(32),'sandbox',msg)).rejects.toThrow('production');
  expect(connect).not.toHaveBeenCalled();
  await expect(send('ab'.repeat(32),'production',msg)).rejects.toThrow('mock connection');
  expect(connect).toHaveBeenCalledExactlyOnceWith('https://api.push.apple.com/3/device/'+'ab'.repeat(32),expect.objectContaining({method:'POST',redirect:'error'}));
  expect(()=>createTaskApnsSender(config,'unknown',connect)).toThrow('Unknown');
});

it('uses separate provider credentials with no cross-environment fallback',()=>{
  const read=(name:string)=>name==='APNS_KEY_ID'?'release':undefined;
  expect(taskProviderConfig('sandbox',read).keyId).toBe('');
  expect(taskProviderConfig('production',read).keyId).toBe('release');
  expect(()=>taskProviderConfig('invalid',read)).toThrow();
});

it('handles Apple acceptance, rejection and missing provider confirmation separately',async()=>{
  const post=vi.fn().mockResolvedValueOnce(new Response(null,{status:200,headers:{'apns-id':'accepted'}}))
    .mockResolvedValueOnce(new Response(JSON.stringify({reason:'Unregistered',timestamp:123}),{status:410,headers:{'apns-id':'gone'}}))
    .mockResolvedValueOnce(new Response(null,{status:200}));
  const send=createSandboxApnsSender(config,post);
  const attempt=()=>send('01'.repeat(32),'sandbox',{kind:'test',trace:'test',sound:false,expiresAt:Date.now()+30000});
  expect(await attempt()).toMatchObject({status:200,apnsId:'accepted'});
  expect(post.mock.calls[0][1].headers).not.toHaveProperty(':method');
  expect(await attempt()).toMatchObject({status:410,reason:'Unregistered',timestamp:123});
  await expect(attempt()).rejects.toThrow('unknown');
  expect(post).toHaveBeenCalledTimes(3);
});
