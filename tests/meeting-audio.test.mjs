import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import vm from 'node:vm';import {DatabaseSync} from 'node:sqlite';import {Meetings} from '../services/meeting/rooms.mjs';
const sandbox={module:{exports:{}}};vm.runInNewContext(readFileSync(new URL('../apps/web/meeting-audio.js',import.meta.url),'utf8'),sandbox);
const {ToneGuard,analyse,constraints}=sandbox.module.exports;
test('audio safety constraints and narrowband guard: sustained tone, no playback, speech/noise and changing pitch',()=>{
 const c=constraints('mic-test');assert.equal(c.echoCancellation,true);assert.equal(c.noiseSuppression,true);assert.equal(c.autoGainControl,true);assert.equal(c.deviceId.exact,'mic-test');
 const samples=Float32Array.from({length:2048},(_,i)=>.45*Math.sin(2*Math.PI*440*i/48000));const bins=new Float32Array(1024).fill(-90);bins[19]=-9;bins[18]=-25;bins[20]=-25;const tone=analyse(samples,bins,48000,2048);assert(tone.rms>.16&&tone.ratio>.78);
 const guard=new ToneGuard();assert.equal(guard.check(tone,true,0),false);assert.equal(guard.check(tone,true,1300),false);assert.equal(guard.check(tone,true,1400),true);assert.equal(guard.check(tone,false,1600),false);assert.equal(guard.check(tone,true,1700),false);
 assert.equal(guard.check({...tone,hz:tone.hz+200},true,3100),false);assert.equal(guard.check({...tone,ratio:.25},true,5000),false);assert.equal(guard.check({...tone,rms:.02},true,8000),false);
});
test('room code claims one audio endpoint, host mute and permit never remotely opens mic',async()=>{
 const db=new DatabaseSync(':memory:');const admin={role:'admin'},emp=n=>({role:'employee',employee:n,employeeRecord:{name:n}}),sessions=new Map([['a',admin],['b',emp('b')],['c',emp('c')]]);
 const audioCalls=[],sfu={enabled:true,capacity:50,create:async()=>{},end:async()=>{},remove:async()=>{},audioPermission:async(...b)=>audioCalls.push(b)};
 try{
 const m=new Meetings({db,authorize:()=>true,sessionFor:k=>sessions.get(k),audit:async()=>{},sfu});const r=await m.create(admin,{title:'test',channel:'live',mode:'sfu',lobby:true});
 const a=await m.join(admin,'a',r.id),b=await m.join(sessions.get('b'),'b',r.id),c=await m.join(sessions.get('c'),'c',r.id);
 await assert.rejects(m.audio(sessions.get('b'),'b',r.id,{member:b.member,connected:true,group:'R1'}),e=>e.status===403);
 for(const x of [b,c])await m.manage(admin,r.id,{action:'admit',target:x.member});
 await m.audio(admin,'a',r.id,{member:a.member,connected:true,group:'room1'});await assert.rejects(m.audio(sessions.get('b'),'b',r.id,{member:b.member,connected:true,group:'ROOM1'}),e=>e.status===409);
 await m.audio(admin,'a',r.id,{member:a.member,connected:false,group:'ROOM1'});
 await m.audio(sessions.get('b'),'b',r.id,{member:b.member,connected:true,group:'ROOM1'});m.state(sessions.get('b'),'b',r.id,{member:b.member,mic:true});assert(m.poll(sessions.get('b'),'b',r.id,b.member).peers.find(x=>x.id===b.member).mic);
 await assert.rejects(m.manage(sessions.get('c'),r.id,{action:'mute',target:b.member}),e=>e.status===403);
 await m.manage(admin,r.id,{action:'mute-all'});assert(m.poll(sessions.get('b'),'b',r.id,b.member).audio.hostMuted);m.state(sessions.get('b'),'b',r.id,{member:b.member,mic:true});assert(!m.poll(admin,'a',r.id,a.member).peers.find(x=>x.id===b.member).mic);assert(audioCalls.some(x=>x[1]===b.member&&x[2]===false));
 await m.manage(admin,r.id,{action:'allow-all'});const bState=m.poll(sessions.get('b'),'b',r.id,b.member);assert(!bState.audio.hostMuted&&!bState.peers.find(x=>x.id===b.member).mic);
 m.leave(sessions.get('b'),'b',r.id,{member:b.member});await m.audio(sessions.get('c'),'c',r.id,{member:c.member,connected:true,group:'ROOM1'});assert(m.poll(sessions.get('c'),'c',r.id,c.member).audio.connected);
 }finally{db.close()}
});
