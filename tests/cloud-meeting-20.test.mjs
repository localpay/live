import {test} from 'node:test';
import assert from 'node:assert/strict';
import Worker,{Room,Gate,Plan} from '../cloud-meeting/index.mjs';
await import('../apps/web/meeting/sfu-media.js');

class Storage{constructor(){this.data=new Map();this.alarm=0;this.writes=0;this.alarms=0}async get(k){return this.data.get(k)}async put(k,v){this.data.set(k,structuredClone(v));this.writes++}async deleteAll(){this.data.clear()}async setAlarm(t){this.alarm=t;this.alarms++}async deleteAlarm(){this.alarm=0}}
const offer={type:'offer',sdp:'v=0\r\n'},answer={type:'answer',sdp:'v=0\r\n'};
function fixture(){
 const sessions=new Map(),requests=[];let ns=0,mid=0;
 // A light provider model checks publication ownership, subscription lifetime, and one SDP exchange per mutation.
 class MockRoom extends Room{async provider(method,path,body){requests.push({method,path,body});await this.save();await new Promise(r=>setTimeout(r,1));if(path==='/sessions/new'){const sessionId='s'+(++ns);sessions.set(sessionId,{tracks:new Map(),pending:false});return {sessionId}}
  const id=path.split('/')[2],s=sessions.get(id);assert(s,'known provider session');
  if(path.endsWith('/tracks/new')){assert(!s.pending,'one provider mutation at a time');let local=body.tracks[0].location==='local';const tracks=body.tracks.map(t=>{if(!local){assert([...sessions.get(t.sessionId).tracks.values()].some(x=>x.location==='local'&&x.trackName===t.trackName),'publication exists')}let result={...t,mid:t.mid||'m'+(++mid)};s.tracks.set(result.mid,result);return result});s.pending=!local;return {sessionDescription:local?answer:offer,requiresImmediateRenegotiation:!local,tracks}}
  if(path.endsWith('/renegotiate')){assert(s.pending);s.pending=false;return {}}
  if(path.endsWith('/tracks/close')){for(const t of body.tracks)s.tracks.delete(t.mid);return {tracks:body.tracks}}
  if(path.endsWith('/tracks/update')){for(const t of body.tracks)assert(s.tracks.has(t.mid));return {tracks:body.tracks}}
  throw Error(path)
 }}
 const objects={};const env={KLIVE_CREATE_CODE:'test-only-20-participants',SFU_APP_ID:'mock-app',SFU_APP_SECRET:'mock-secret'};
 for(const [name,C] of [['ROOMS',MockRoom],['GATE',Gate],['PLANS',Plan]]){const m=objects[name]=new Map();env[name]={idFromName:x=>x,get(id){if(!m.has(id))m.set(id,new C({storage:new Storage(),getWebSockets:()=>[]},env));return {fetch:(u,opts)=>m.get(id).fetch(u instanceof Request?u:new Request(u,opts))}}}}
 const raw=(op,d)=>Worker.fetch(new Request('https://k-live.pages.dev/meeting/api/'+op,{method:'POST',headers:{'content-type':'application/json','cf-connecting-ip':'198.51.100.7'},body:JSON.stringify(d)}),env);
 const call=async(op,d)=>{const r=await raw(op,d);const json=await r.json();if(!r.ok){const e=Error(json.error);e.status=r.status;throw e}return json};
 return {call,raw,sessions,requests,objects,env}
}
class FakeStream{constructor(){this.t=[]}getTracks(){return this.t}getAudioTracks(){return this.t.filter(t=>t.kind==='audio')}getVideoTracks(){return this.t.filter(t=>t.kind==='video')}addTrack(t){this.t.push(t)}removeTrack(t){this.t=this.t.filter(x=>x!==t)}}
class FakePC{static all=[];constructor(){this.ts=[];this.iceGatheringState='complete';this.connectionState='connected';FakePC.all.push(this)}addEventListener(){}removeEventListener(){}getStats(){return Promise.resolve(new Map())}getTransceivers(){return this.ts}addTransceiver(track,opt){const t={sender:{track,replaceTrack:async function(x){this.track=x},getParameters(){return {encodings:opt.sendEncodings||[{}]}},async setParameters(){}},mid:String(this.ts.length),direction:opt.direction,opt};this.ts.push(t);return t}async createOffer(){return {type:'offer',sdp:this.ts.some(t=>t.opt.sendEncodings)?'v=0\r\na=simulcast:send q;h\r\na=rid:q send\r\na=rid:h send\r\n':'v=0\r\n'}}async createAnswer(){return answer}async setLocalDescription(d){this.localDescription=d}async setRemoteDescription(d){this.remoteDescription=d}close(){this.connectionState='closed'}}

test('20 simultaneous members: real Worker/DO logic + simulated provider and 60 PCs; gallery change preserves audio',async()=>{
 const f=fixture(),started=performance.now();
 const host=await f.call('create',{createCode:f.env.KLIVE_CREATE_CODE,name:'host'});const users=[host,...await Promise.all(Array.from({length:19},(_,i)=>f.call('join',{room:host.room,name:'p'+i})))];
 await f.call('allow_many',{...host,targets:users.slice(1).map(x=>x.id)});
 assert.equal((await f.raw('join',{room:host.room,name:'21st'})).status,409);
 globalThis.MediaStream=FakeStream;globalThis.RTCPeerConnection=FakePC;FakePC.all=[];
 const errors=[],clients=users.map(u=>new globalThis.KoringSFUMedia({api:(op,d)=>f.call(op,{...u,...d,generation:0}),iceServers:[],render:()=>{},remove:()=>{},error:e=>errors.push(e.message),status:()=>{}}));
 await Promise.all(clients.map((c,i)=>c.local({id:'a'+i,kind:'audio'},{id:'v'+i,kind:'video'})));
 await Promise.all(users.map(u=>f.call('media_state',{...u,mic:true,camera:true})));
 const people=(await f.call('poll',host)).people;assert.equal(people.length,20);assert(people.every(p=>p.publications.length===2&&p.publications.find(t=>t.trackName==='camera').layers.length===2));
 for(const [i,c] of clients.entries())c.roster(people,users[i].id,{videoIds:people.filter(p=>p.id!==users[i].id).slice(0,8).map(p=>p.id)});
 await Promise.all(clients.flatMap(c=>[c.subQueue,c.viewQueue]));
 assert.deepEqual(errors,[]);assert.equal(FakePC.all.length,60);assert.equal(clients.reduce((sum,c)=>sum+c.sub.tracks.size,0),380);assert.equal(clients.reduce((sum,c)=>sum+c.view.tracks.size,0),160);
 // Same view: no extra requests; page switch: only changed video tracks, audio unchanged.
 const c=clients[0],audioId=c.sub.id,videoId=c.view.id,before=f.requests.length;
 c.roster(people,host.id,{videoIds:people.slice(1,9).map(p=>p.id)});await Promise.all([c.subQueue,c.viewQueue]);assert.equal(f.requests.length,before);
 c.rx.view.at=0;c.roster(people,host.id,{videoIds:people.slice(9,17).map(p=>p.id),highIds:[people[9].id]});await c.viewQueue;
 assert.equal(c.sub.id,audioId);assert.equal(c.sub.tracks.size,19);assert.equal(c.view.id,videoId);assert.equal(c.view.tracks.size,8);
 const switchCalls=f.requests.slice(before);assert.equal(switchCalls.filter(x=>x.path.includes('/'+audioId+'/')).length,0);assert(switchCalls.some(x=>x.path.endsWith('/tracks/close')));assert(switchCalls.some(x=>x.path.endsWith('/tracks/new')));
 // Switch quality without creating another PC, using the same receiving mid.
 c.rx.view.at=0;c.roster(people,host.id,{videoIds:people.slice(9,17).map(p=>p.id),highIds:[people[10].id]});await c.viewQueue;assert.equal(c.view.id,videoId);assert(f.requests.some(x=>x.path.endsWith('/tracks/update')));
 // Mobile only four video tracks; all 19 audio tracks remain.
 c.rx.view.at=0;c.roster(people,host.id,{videoIds:people.slice(9,17).map(p=>p.id),maxVideo:4});await c.viewQueue;assert.equal(c.view.tracks.size,4);assert.equal(c.sub.tracks.size,19);
 assert.equal(FakePC.all.length,60);assert.deepEqual(errors,[]);
 // A failed video PC reconnects on the next reconciliation without disturbing audio.
 c.view.pc.connectionState='failed';c.rx.view.at=0;c.roster(people,host.id,{videoIds:people.slice(9,17).map(p=>p.id),maxVideo:4});await c.viewQueue;
 assert.notEqual(c.view.id,videoId);assert.equal(c.sub.id,audioId);assert.equal(c.view.tracks.size,4);assert.equal(FakePC.all.length,61);assert.deepEqual(errors,[]);
 const room=[...f.objects.ROOMS.values()][0];assert.equal(room.ctx.storage.alarms,1,'polls and media operations must not postpone the room alarm');
 for(const client of clients)client.close();await f.call('leave',host);assert.equal([...f.sessions.values()].reduce((sum,s)=>sum+s.tracks.size,0),0);
 console.log('20 endpoint simulation:',Math.round(performance.now()-started),'ms,',f.requests.length,'mock provider calls; real RTP not exercised');
});
test('video cap enforced server-side, unauthorized sub/close/layer rejected, audio remains available',async()=>{
 const f=fixture(),host=await f.call('create',{createCode:f.env.KLIVE_CREATE_CODE}),guests=await Promise.all(Array.from({length:10},()=>f.call('join',{room:host.room})));
 await f.call('allow_many',{...host,targets:guests.map(g=>g.id)});
 const pubs=[];for(const g of guests){const p=await f.call('sfu_new',{...g,role:'pub'});await f.call('sfu_publish',{...g,role:'pub',sessionId:p.sessionId,sessionDescription:offer,tracks:[{mid:'0',trackName:'camera'},{mid:'1',trackName:'mic'}]});await f.call('sfu_ready',{...g,role:'pub',sessionId:p.sessionId});pubs.push(p.sessionId)}
 const v=await f.call('sfu_new',{...host,role:'view'}),req={...host,role:'view',sessionId:v.sessionId};
 await assert.rejects(f.call('sfu_subscribe',{...req,tracks:pubs.slice(0,9).map(sessionId=>({sessionId,trackName:'camera'}))}),{status:409});
 await assert.rejects(f.call('sfu_subscribe',{...req,tracks:[{sessionId:pubs[0],trackName:'mic'}]}),{status:403});
 const got=await f.call('sfu_subscribe',{...req,tracks:[{sessionId:pubs[0],trackName:'camera'}]});await f.call('sfu_answer',{...req,sessionDescription:answer});
 await assert.rejects(f.call('sfu_unsubscribe',{...req,mids:['not-owned']}),{status:403});
 await assert.rejects(f.call('sfu_layer',{...req,tracks:[{mid:got.tracks[0].mid,rid:'h'}]}),{status:403});
 await assert.rejects(f.call('sfu_unsubscribe',{...guests[0],role:'view',sessionId:v.sessionId,mids:[got.tracks[0].mid]}),{status:403});
 const sub=await f.call('sfu_new',{...host,role:'sub'});const audio=await f.call('sfu_subscribe',{...host,role:'sub',sessionId:sub.sessionId,tracks:pubs.map(sessionId=>({sessionId,trackName:'mic'}))});assert.equal(audio.tracks.length,10);
 await f.call('sfu_answer',{...host,role:'sub',sessionId:sub.sessionId,sessionDescription:answer});
 await f.call('sfu_unsubscribe',{...req,mids:[got.tracks[0].mid]});assert.equal(f.sessions.get(sub.sessionId).tracks.size,10);
});
test('visible participant selection includes all audio, prioritizes presented video, and skips hidden cameras',()=>{
 const people=Array.from({length:20},(_,i)=>({id:'p'+i,name:'P'+i,camera:i!==4,sharing:i===18,publications:[{sessionId:'s'+i,trackName:'camera',layers:['q','h']},{sessionId:'s'+i,trackName:'mic'}]}));
 const s=globalThis.KLiveSelectMedia(people,'p0',{maxVideo:4});assert.equal(s.audio.length,19);assert.equal(s.video.length,4);assert.equal(s.video[0].owner,'p18');assert.equal(s.video[0].rid,'h');assert(!s.video.some(t=>t.owner==='p4'));
});
test('receive adaptation reduces video load on measured packet loss, without reducing audio',async()=>{
 const changes=[],c=new globalThis.KoringSFUMedia({api:async()=>{},iceServers:[],render:()=>{},remove:()=>{},error:()=>{},status:()=>{},onCapacity:x=>changes.push(x)});
 let lost=0,received=0;c.sub={id:'sample',pc:{getStats:async()=>new Map([['r',{id:'r',type:'inbound-rtp',packetsLost:lost,packetsReceived:received}]])}};
 for(let i=0;i<3;i++){lost+=15;received+=100;c.receiveAt=0;await c.sampleReceive()}
 assert.deepEqual(changes,[4]);assert.equal(c.receiveCap,4);
});
