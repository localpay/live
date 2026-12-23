import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {PortalStore} from '../services/portal/store.mjs';
import {Meetings} from '../services/meeting/rooms.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const sandbox={};vm.runInNewContext(await readFile(new URL('../apps/web/meeting-studio.js',import.meta.url),'utf8'),sandbox);
const {keyAlpha,keyPixels,Quality,Speaker}=sandbox.KomscoStudio;
test('green-screen alpha, pixel spill control, no skin hue key, adaptive hysteresis and speaker hold',()=>{
 assert.equal(keyAlpha(0,200,0),0);assert.equal(keyAlpha(200,150,125),255);assert.equal(keyAlpha(20,25,20),255);
 const a=new Uint8ClampedArray([0,200,0,255,200,150,125,255]);keyPixels(a);assert.equal(a[3],0);assert.equal(a[7],255);
 const q=new Quality();assert.equal(q.sample({known:false}),2);assert.equal(q.sample({loss:.15}),2);assert.equal(q.sample({loss:.15}),1);q.sample({rtt:500});assert.equal(q.sample({rtt:500}),0);
 for(let i=0;i<4;i++)assert.equal(q.sample({rtt:60,bandwidth:2000000}),0);assert.equal(q.sample({rtt:60,bandwidth:2000000}),1);
 const sp=new Speaker();assert.equal(sp.pick([{id:'a',level:.09},{id:'b',level:.04}],1000),'a');assert.equal(sp.pick([{id:'a',level:.04},{id:'b',level:.15}],1500),'a');assert.equal(sp.pick([{id:'a',level:.04},{id:'b',level:.15}],2500),'b');assert.equal(sp.pick([{id:'b',level:0}],5000),null);
});
test('reaction admitted participant only, allowlist, isolation, expiry and rate limit',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'k19-'));let store;try{store=new PortalStore(dir);let time=10000;const host={role:'admin'},employee={role:'employee',employee:'e',employeeRecord:{name:'직원'}},sessions=new Map([['a',host],['e',employee]]);const m=new Meetings({db:store.db,authorize:()=>true,sessionFor:k=>sessions.get(k),audit:async()=>{},now:()=>time});
 const r=await m.create(host,{title:'반응',channel:'live'}),r2=await m.create(host,{title:'별도',channel:'live'}),a=await m.join(host,'a',r.id),b=await m.join(employee,'e',r.id),a2=await m.join(host,'a',r2.id);
 assert.throws(()=>m.reaction(employee,'e',r.id,{member:b.member,kind:'like'}),e=>e.status===403);
 assert.throws(()=>m.reaction(host,'a',r.id,{member:a.member,kind:'<script>'}),e=>e.status===400);
 await m.manage(host,r.id,{action:'admit',target:b.member});m.reaction(employee,'e',r.id,{member:b.member,kind:'clap'});
 assert.equal(m.poll(host,'a',r.id,a.member).peers.find(x=>x.id===b.member).reaction.kind,'clap');assert.equal(m.poll(host,'a',r2.id,a2.member).peers[0].reaction,null);
 for(let i=0;i<7;i++)m.reaction(employee,'e',r.id,{member:b.member,kind:'like'});assert.throws(()=>m.reaction(employee,'e',r.id,{member:b.member,kind:'like'}),e=>e.status===429);
 time+=5001;assert.equal(m.poll(host,'a',r.id,a.member).peers.find(x=>x.id===b.member).reaction,null);
 }finally{store?.close();await rm(dir,{recursive:true,force:true})}
});
