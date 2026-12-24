import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRoom,handle,expire,inviteCode} from '../cloud-meeting/room.mjs';
import {Room} from '../cloud-meeting/index.mjs';
await import('../apps/web/meeting/sfu-media.js');
const none=async()=>({});
async function room(){const r=createRoom({name:'host'},inviteCode(),0),call=(op,d,now=0)=>handle(r,op,d,none,now),host={id:r.host,token:r.people[r.host].token},guest=await call('join',{name:'guest'});await call('allow',{...host,target:guest.id});return {r,call,host,guest}}
test('messages stay queued until acknowledged, so a lost response loses nothing',async()=>{
 const {call,host,guest}=await room();for(const payload of ['1','2'])await call('send',{...host,kind:'chat',payload});
 const a=(await call('poll',{...guest,ack:0})).messages;assert.deepEqual(a.map(m=>m.payload),['1','2']);assert.equal((await call('poll',{...guest,ack:0})).messages.length,2);
 await call('send',{...host,kind:'chat',payload:'3'});assert.deepEqual((await call('poll',{...guest,ack:a[1].seq})).messages.map(m=>m.payload),['3']);
 assert.equal((await call('poll',guest)).messages.length,1);assert.equal((await call('poll',guest)).messages.length,0);
});
test('refresh keeps membership; a closed tab leaves soon; closed host tab ends the meeting after one minute',async()=>{
 const {r,call,host,guest}=await room();await call('media_detach',{...guest,away:true},1000);await expire(r,20000,none);assert(r.people[guest.id]);
 const {ticket}=await call('media_ticket',guest,20000),back=await call('media_resume',{ticket},20000);assert.equal(back.id,guest.id);await expire(r,60000,none);assert(r.people[guest.id]);
 await call('media_detach',{...guest,away:true},60000);await expire(r,86000,none);assert(!r.people[guest.id]);
 await call('media_detach',{...host,away:true},90000);await expire(r,149000,none);assert.equal(r.closed,false);await expire(r,151000,none);assert.equal(r.closed,true);
});
test('candidate gathering is bounded, faster once a public candidate is known',async()=>{
 const {gathered}=globalThis.KoringSFUMedia;
 class PC extends EventTarget{iceGatheringState='gathering';connectionState='new'}
 let t=performance.now();await gathered(new PC(),120);assert(performance.now()-t<600);
 const pc=new PC();t=performance.now();const wait=gathered(pc,5000),e=new Event('icecandidate');e.candidate={candidate:'candidate:1 1 udp 1 203.0.113.5 5000 typ srflx'};pc.dispatchEvent(e);await wait;assert(performance.now()-t<1500);
});
test('TURN relay is optional, cached, filtered and failure-tolerant',async()=>{
 const real=globalThis.fetch;let n=0,ok=true;globalThis.fetch=async(url,o)=>{n++;assert.match(String(url),/\/turn\/keys\/key1\/credentials\/generate-ice-servers$/);assert.equal(o.headers.authorization,'Bearer tok');if(!ok)throw Error('down');return Response.json({iceServers:[{urls:['stun:stun.cloudflare.com:3478','stun:stun.cloudflare.com:53']},{urls:['turn:turn.cloudflare.com:53?transport=udp','turns:turn.cloudflare.com:443?transport=tcp'],username:'u',credential:'c'}]})};
 try{assert.equal(await new Room({}, {}).relay(),null);assert.equal(n,0);const env={TURN_KEY_ID:'key1',TURN_KEY_API_TOKEN:'tok'},o=new Room({},env),s=await o.relay();assert.deepEqual(s.map(x=>x.urls),[['stun:stun.cloudflare.com:3478'],['turns:turn.cloudflare.com:443?transport=tcp']]);await o.relay();assert.equal(n,1);ok=false;assert.equal(await new Room({},env).relay(),null)}finally{globalThis.fetch=real}
});
