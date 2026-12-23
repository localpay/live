import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PortalStore} from '../services/portal/store.mjs';
import {Meetings} from '../services/meeting/rooms.mjs';
import {Workspace} from '../services/meeting/workspace.mjs';
import {Enterprise} from '../services/meeting/enterprise.mjs';
const employee=(id,site='본사')=>({role:'employee',employee:id,employeeRecord:{name:id,site,department:'조달관리부',enabled:1}});
test('enterprise: separate breakout rooms, admission, no cross-room signaling, return, votes, schedule edit, statistics and minutes',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'k20-'));let store;try{store=new PortalStore(dir);let time=Date.now();const h={role:'admin',adminConsole:true},a=employee('a'),b=employee('b','화폐본부'),c=employee('c','ID본부'),sessions=new Map([['h',h],['a',a],['b',b],['c',c]]);
 const m=new Meetings({db:store.db,authorize:()=>true,sessionFor:k=>sessions.get(k),audit:async()=>{},now:()=>time});
 const ent=new Enterprise({db:store.db,meetings:m,now:()=>time});
 const ws=new Workspace({db:store.db,meetings:m,now:()=>time,env:{MEETING_AI_URL:'http://approved.invalid/generate',MEETING_AI_MODEL:'test'},fetcher:async()=>({ok:true,json:async()=>({response:'검토용 테스트 회의록'})})});
 const plan=await ws.plan(h,{title:'예약',channel:'live',starts:time+10000,ends:time+120000,mode:'mesh'});
 await assert.rejects(ws.scheduled(a,{action:'edit',id:plan.id,title:'탈취',starts:time+10000,ends:time+120000}),e=>e.status===403);
 await ws.scheduled(h,{action:'edit',id:plan.id,title:'수정된 예약',starts:time+20000,ends:time+130000});
 const r=await ws.scheduled(h,{action:'start',id:plan.id});assert.equal(r.title,'수정된 예약');
 const H=await m.join(h,'h',r.id),A=await m.join(a,'a',r.id),B=await m.join(b,'b',r.id);
 await assert.rejects(ent.actions(a,'a',r.id,{member:A.member,action:'vote',id:'fake',choice:0}),e=>e.status===403);
 await m.manage(h,r.id,{action:'admit',target:A.member});await m.manage(h,r.id,{action:'admit',target:B.member});
 const p=await ent.actions(h,'h',r.id,{member:H.member,action:'poll-create',question:'의결?',choices:['찬성','반대']});
 await assert.rejects(ent.actions(a,'a',r.id,{member:A.member,action:'poll-close',id:p.id}),e=>e.status===403);
 await ent.actions(a,'a',r.id,{member:A.member,action:'vote',id:p.id,choice:0});await ent.actions(a,'a',r.id,{member:A.member,action:'vote',id:p.id,choice:1});
 assert.equal(m.poll(b,'b',r.id,B.member).enterprise.polls[0].counts,null);
 assert.deepEqual(m.poll(h,'h',r.id,H.member).enterprise.polls[0].counts,[0,1]);
 await ent.actions(h,'h',r.id,{member:H.member,action:'poll-close',id:p.id});assert.deepEqual(m.poll(b,'b',r.id,B.member).enterprise.polls[0].counts,[0,1]);
 await assert.rejects(ent.actions(a,'a',r.id,{member:A.member,action:'vote',id:p.id,choice:0}),e=>e.status===409);
 await assert.rejects(ent.actions(a,'a',r.id,{member:A.member,action:'group-create',title:'탈취',targets:[B.member]}),e=>e.status===403);
 const child=(await ent.actions(h,'h',r.id,{member:H.member,action:'group-create',title:'분임 1',targets:[A.member]})).room;
 assert.equal(child.parent,r.id);
 assert.equal(m.poll(a,'a',r.id,A.member).enterprise.assigned.id,child.id);assert.equal(m.poll(b,'b',r.id,B.member).enterprise.groups.length,0);
 assert(!m.list(b).some(x=>x.id===child.id));await assert.rejects(m.join(b,'b',child.id),e=>e.status===404);await assert.rejects(m.join(c,'c',child.id),e=>e.status===404);
 await assert.rejects(m.join(a,'a',child.id),e=>e.status===409);
 m.leave(a,'a',r.id,{member:A.member});const childA=await m.join(a,'a',child.id);assert(childA.admitted);assert.equal(m.poll(a,'a',child.id,childA.member).peers.length,1);
 assert.throws(()=>m.signal(a,'a',child.id,{member:childA.member,to:B.member,kind:'offer',sdp:'v=0\r\n'}),e=>e.status===404);
 await assert.rejects(ent.actions(a,'a',child.id,{member:childA.member,action:'vote',id:p.id,choice:0}),e=>e.status===409);
 await ws.action(h,'h',r.id,{member:H.member,action:'note',text:'결정 사항'});assert.equal(m.poll(b,'b',r.id,B.member).enterprise.caption.content,'결정 사항');
 for(let n=0;n<3;n++){time+=20000;m.poll(h,'h',r.id,H.member);m.poll(b,'b',r.id,B.member);m.poll(a,'a',child.id,childA.member)}m.leave(a,'a',child.id,{member:childA.member});
 const back=await m.join(a,'a',r.id);assert(back.admitted);assert.equal(m.poll(a,'a',r.id,back.member).enterprise.polls[0].mine,1);
 await m.manage(h,r.id,{action:'end'});assert(m.row(child.id).ended);assert.equal(m.live.size,0);
 ent.autoMinutes(ws,h,'h',r.id);await new Promise(r=>setTimeout(r,20));assert.equal(ws.get(h,'h',r.id,null).autoMinutes,'complete');assert.equal(ws.get(h,'h',r.id,null).minutes.approved,0);
 const stat=ent.statistics(30);assert.equal(stat.visits,5);assert.equal(stat.rooms,2);assert(stat.sites.some(x=>x.site==='본사'&&x.visits===3));
 time+=31*86400000;ent.cleanup(30);assert.equal(ent.statistics(90).visits,0);assert(!m.list(c).some(x=>x.id===child.id)); // child metadata preserved after retention
 }finally{store?.close();await rm(dir,{recursive:true,force:true})}
});
test('simulated 300 SFU participants, control-plane poll only (no media RTP)',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'k20-load-'));let store;
 try{store=new PortalStore(dir);const sessions=new Map(),sfu={enabled:true,capacity:100,external:false,create:async()=>{},end:async()=>{},remove:async()=>{}};
 const m=new Meetings({db:store.db,authorize:()=>true,sessionFor:k=>sessions.get(k),audit:async()=>{},sfu});const ent=new Enterprise({db:store.db,meetings:m});new Workspace({db:store.db,meetings:m,env:{}});
 const members=[];for(let i=0;i<3;i++){const host=employee('host'+i);sessions.set('host'+i,host);const r=await m.create(host,{title:'로드 '+i,channel:'live',mode:'sfu',lobby:false});for(let j=0;j<100;j++){const id=i+'-'+j,s=employee(id);sessions.set(id,s);const x=await m.join(s,id,r.id);members.push([s,id,r.id,x.member])}}
 const times=[];let n=0;const begin=performance.now();for(let round=0;round<3;round++){for(const [s,id,rid,mid] of members){const start=performance.now(),d=m.poll(s,id,rid,mid);times.push(performance.now()-start);assert.equal(d.peers.length,100);assert.equal(d.enterprise.polls.length,0);n++}}
 times.sort((a,b)=>a-b);assert.equal(ent.statistics().visits,300);console.log('Simulated SFU control only:',JSON.stringify({participants:members.length,polls:n,elapsedMs:Math.round(performance.now()-begin),p95Ms:Number(times[Math.floor(times.length*.95)].toFixed(2))}));await m.close();
 }finally{store?.close();await rm(dir,{recursive:true,force:true})}
});

test('enterprise restart closes live rooms, outstanding votes, attendance and interrupted summary safely',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'k20-restart-'));let store;try{store=new PortalStore(dir);let now=Date.now(),host={role:'admin'},a=employee('a'),b=employee('b'),map=new Map([['h',host],['a',a],['b',b]]);
 const options={db:store.db,authorize:()=>true,sessionFor:k=>map.get(k),audit:async()=>{},now:()=>now};
 const old=new Meetings(options),e=new Enterprise({db:store.db,meetings:old,now:()=>now}),r=await old.create(host,{title:'장애 시험',channel:'live',lobby:false}),h=await old.join(host,'h',r.id),x=await old.join(a,'a',r.id);
 const poll=await e.actions(host,'h',r.id,{member:h.member,action:'poll-create',question:'확인',choices:['예','아니오']});
 const child=(await e.actions(host,'h',r.id,{member:h.member,action:'group-create',title:'분임',targets:[x.member]})).room;old.leave(a,'a',r.id,{member:x.member});await old.join(a,'a',child.id);
 store.db.prepare("INSERT INTO meeting_auto_minutes VALUES (?,'working',?)").run(r.id,now);now+=1000;
 // Simulate new control process against same persistent DB after an unclean termination.
 const next=new Meetings(options),re=new Enterprise({db:store.db,meetings:next,now:()=>now});assert.equal(next.live.size,0);assert(next.row(r.id).ended&&next.row(child.id).ended);assert.equal(store.db.prepare('SELECT count(*) AS n FROM meeting_attendance WHERE left_at IS NULL').get().n,0);assert(store.db.prepare('SELECT closed FROM meeting_polls WHERE id=?').get(poll.id).closed);assert.equal(store.db.prepare('SELECT status FROM meeting_auto_minutes WHERE rid=?').get(r.id).status,'failed');assert(!next.list(b).some(x=>x.id===child.id));assert.equal(re.statistics().visits,3);
 }finally{store?.close();await rm(dir,{recursive:true,force:true})}
});
