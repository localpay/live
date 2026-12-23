import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {randomBytes} from 'node:crypto';
import {AccessToken,TokenVerifier} from 'livekit-server-sdk';
import {SFU} from '../services/meeting/sfu.mjs';
import {Meetings} from '../services/meeting/rooms.mjs';
import {Workspace} from '../services/meeting/workspace.mjs';
import {PortalStore,canAccess} from '../services/portal/store.mjs';
const admin={role:'admin'},emp={role:'employee',employee:'one',employeeRecord:{enabled:1,name:'직원',department:'조달',site:'본사'}},secret=randomBytes(24).toString('hex'),key='kse-test';
test('v1.2 SFU real SDK token/grants, Twirp transport contract, waiting admission, external scope and reconciliation',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'kse-sfu-'));let store;const known=new Map(),calls=[],verifier=new TokenVerifier(key,secret);
 const server=http.createServer(async(req,res)=>{try{const grant=await verifier.verify((req.headers.authorization||'').replace('Bearer ',''));let body='';for await(const c of req)body+=c;const b=JSON.parse(body||'{}'),action=req.url.split('/').at(-1);calls.push({action,grant,b});let output={};
 if(action==='CreateRoom'){known.set(b.name,{name:b.name,sid:'RM_test',maxParticipants:b.maxParticipants});output=known.get(b.name)}
 if(action==='ListRooms')output={rooms:[...known.values()]};
 if(action==='ListParticipants')output={participants:[{identity:'rogue',kind:'STANDARD'}]};
 if(action==='DeleteRoom')known.delete(b.room);
 res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(output))
 }catch(e){res.writeHead(400,{'Content-Type':'application/json'});res.end(JSON.stringify({code:'invalid_argument',msg:e.message}))}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
 try{
 store=new PortalStore(dir);const sfu=new SFU({MEETING_SFU_ENABLED:'true',MEETING_SFU_PUBLIC_URL:'wss://meeting.example.invalid',MEETING_SFU_API_URL:url,MEETING_SFU_API_KEY:key,MEETING_SFU_API_SECRET:secret,MEETING_SFU_CAPACITY:'50',MEETING_EXTERNAL_ENABLED:'true'});
 const map=new Map([['a',admin],['b',emp]]),meetings=new Meetings({db:store.db,sfu,authorize:(s,c)=>canAccess(store.channel(c),s.employeeRecord,s.role,s.external),sessionFor:k=>map.get(k),audit:async()=>{}});
 const room=await meetings.create(admin,{title:'SFU',channel:'live',mode:'sfu'});assert.equal(room.capacity,50);assert.equal(calls[0].action,'CreateRoom');assert.equal(calls[0].b.maxParticipants,50);
 const a=await meetings.join(admin,'a',room.id),b=await meetings.join(emp,'b',room.id);assert(!b.admitted);
 await assert.rejects(meetings.credential(emp,'b',room.id,{member:b.member}),e=>e.status===403);
 await meetings.manage(admin,room.id,{action:'admit',target:b.member});const c=await meetings.credential(emp,'b',room.id,{member:b.member});const claims=await verifier.verify(c.token);
 assert.equal(claims.sub,b.member);assert.equal(claims.video.room,'kse-'+room.id);assert(claims.video.roomJoin);assert(!claims.video.canPublishData);assert(!claims.video.canPublishSources.includes('microphone'));await meetings.audio(emp,'b',room.id,{member:b.member,connected:true,group:'R1'});const micClaims=await verifier.verify((await meetings.credential(emp,'b',room.id,{member:b.member})).token);assert(micClaims.video.canPublishSources.includes('microphone'));assert(calls.some(x=>x.action==='UpdateParticipant'&&x.b.permission.canPublishSources.includes('MICROPHONE')));await meetings.manage(admin,room.id,{action:'mute',target:b.member});assert(calls.some(x=>x.action==='UpdateParticipant'&&!x.b.permission.canPublishSources.includes('MICROPHONE')));assert(claims.exp-Math.floor(Date.now()/1000)<=60);assert.equal(c.url,'wss://meeting.example.invalid');
 const external={...emp,external:true,employeeRecord:{...emp.employeeRecord,external_email:'a@example.invalid'}};assert.throws(()=>meetings.room(external,room.id),e=>e.status===404);await assert.rejects(meetings.create(admin,{title:'외부',channel:'live',mode:'sfu',external:true}),e=>e.status===403);store.updateChannel({id:'live',title:'사내 방송',external:true});const externalRoom=await meetings.create(admin,{title:'승인 외부',channel:'live',mode:'sfu',external:true,lobby:false});assert(externalRoom.lobby);assert(meetings.room(external,externalRoom.id));await meetings.endRoom(externalRoom.id);
 assert.throws(()=>meetings.signal(emp,'b',room.id,{member:b.member}),e=>e.status===403);
 await sfu.reconcile(meetings);assert(calls.some(x=>x.action==='RemoveParticipant'&&x.b.identity==='rogue'));
 await meetings.manage(admin,room.id,{action:'kick',target:b.member});assert(calls.some(x=>x.action==='RemoveParticipant'&&x.b.identity===b.member));await assert.rejects(meetings.credential(emp,'b',room.id,{member:b.member}),e=>e.status===410);
 await meetings.endRoom(room.id);assert(calls.some(x=>x.action==='DeleteRoom'));assert.throws(()=>new SFU({MEETING_SFU_ENABLED:'true',MEETING_SFU_API_URL:url,MEETING_SFU_PUBLIC_URL:'ws://remote.example.invalid',MEETING_SFU_API_KEY:key,MEETING_SFU_API_SECRET:secret}));
 console.log('LiveKit SDK Twirp HTTP contract and signed JWT grant verified; fake Twirp endpoint, not SFU RTP test.');
 }finally{store?.close();await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true})}
});
test('v1.3–1.4 persistent booking, file isolation, whiteboard, speech adapter, AI review and retention',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'kse-ws-'));let store;let now=Date.now();
 try{store=new PortalStore(dir);const sessions=new Map([['a',admin],['b',emp]]),meetings=new Meetings({db:store.db,authorize:(s,c)=>canAccess(store.channel(c),s.employeeRecord,s.role,s.external),sessionFor:k=>sessions.get(k),audit:async()=>{},now:()=>now});
 const aiCalls=[];const ws=new Workspace({db:store.db,meetings,env:{MEETING_AI_URL:'http://approved-ai.invalid/api/generate',MEETING_AI_MODEL:'local-test',MEETING_STT_URL:'http://approved-stt.invalid/v1/audio/transcriptions'},now:()=>now,fetcher:async(u,opts)=>{aiCalls.push(u);return Response.json(u.includes('stt')?{text:'시험 음성 발언'}:{response:'검토용 초안: 테스트 결정'})}});
 const p=await ws.plan(admin,{title:'예정 회의',channel:'live',starts:now+60000,ends:now+3600000});assert.equal(ws.schedule(emp).length,1);await assert.rejects(ws.scheduled(emp,{id:p.id,action:'start'}),e=>e.status===403);
 const room=await ws.scheduled(admin,{id:p.id,action:'start'});await assert.rejects(ws.scheduled(admin,{id:p.id,action:'start'}),e=>e.status===409);
 const a=await meetings.join(admin,'a',room.id),b=await meetings.join(emp,'b',room.id);assert.throws(()=>ws.get(emp,'b',room.id,b.member),e=>e.status===403);await meetings.manage(admin,room.id,{action:'admit',target:b.member});
 await ws.action(emp,'b',room.id,{member:b.member,action:'upload',name:'guide.txt',base64:Buffer.from('hello').toString('base64')});const f=ws.get(admin,'a',room.id,a.member).files[0];assert.equal(Buffer.from(ws.download(emp,'b',room.id,b.member,f.id).bytes).toString(),'hello');
 await ws.action(emp,'b',room.id,{member:b.member,action:'stroke',points:[[0,0],[0.3,0.7]]});assert.equal(ws.get(admin,'a',room.id,a.member).board.revision,1);
 await assert.rejects(ws.action(emp,'b',room.id,{member:b.member,action:'clear-board'}),e=>e.status===403);
 await ws.action(emp,'b',room.id,{member:b.member,action:'note',text:'직원 발언'});
 await assert.rejects(ws.action(emp,'b',room.id,{member:b.member,action:'transcribe',mime:'audio/webm',base64:'YQ=='}),e=>e.status===403);
 await ws.action(emp,'b',room.id,{member:b.member,action:'transcribe',consent:true,mime:'audio/webm',base64:'YQ=='});assert.equal(ws.get(admin,'a',room.id,a.member).notes.at(-1).speaker,'직원');
 await assert.rejects(ws.action(emp,'b',room.id,{member:b.member,action:'summarize'}),e=>e.status===403);
 await ws.action(admin,'a',room.id,{member:a.member,action:'summarize'});assert.equal(ws.get(admin,'a',room.id,a.member).minutes.approved,0);
 await ws.action(admin,'a',room.id,{member:a.member,action:'approve',text:'검토 완료'});assert.equal(ws.get(admin,'a',room.id,a.member).minutes.approved,1);
 assert.equal(aiCalls.length,2);meetings.endRoom(room.id);assert.throws(()=>ws.get(emp,'b',room.id,b.member),e=>e.status===403);assert.equal(ws.get(admin,'a',room.id,null).files.length,1);
 now+=100*86400000;ws.cleanup(90);assert.equal(ws.get(admin,'a',room.id,null).files.length,0);assert.equal(ws.get(admin,'a',room.id,null).minutes,null);
 }finally{store?.close();await rm(dir,{recursive:true,force:true})}
});
test('v1.5 recording and broadcast workflow with simulated SFU egress, actual MP4 probe and expiry',async()=>{
 const {MeetingEgress}=await import('../services/meeting/egress.mjs');const {execFileSync}=await import('node:child_process');
 const dir=await mkdtemp(path.join(tmpdir(),'kse-egress-'));let store;
 try{
 store=new PortalStore(dir);const events=[],calls=[],sfu={enabled:true,capacity:50,recording:true,external:false,create:async()=>{},end:async()=>{},startRecording:async(rid,file)=>{events.push({egressId:'record-1',status:1,file,rid});return events.at(-1)},startBroadcast:async(rid,url)=>{events.push({egressId:'broadcast-1',status:1,url,rid});return events.at(-1)},status:async rid=>events.filter(x=>x.rid===rid),stop:async id=>{events.find(x=>x.egressId===id).status=3}};
 const engine={command:async(name)=>{calls.push(name);return name==='arm'?{status:200,body:{user:'publisher',key:'test-only'}}:{status:200,body:{ok:true}}}};
 const meetings=new Meetings({db:store.db,sfu,authorize:(s,c)=>canAccess(store.channel(c),s.employeeRecord,s.role,s.external),sessionFor:k=>k==='a'?admin:emp,audit:async()=>{}});
 const eg=new MeetingEgress({db:store.db,sfu,meetings,data:dir,env:{MEETING_BROADCAST_RTMP_BASE:'rtmps://internal-media.invalid:1936/'},channels:new Map([['live',engine]]),audit:async()=>{}});await eg.init();
 const room=await meetings.create(admin,{title:'녹화 시험',channel:'live',mode:'sfu',lobby:false}),a=await meetings.join(admin,'a',room.id),b=await meetings.join(emp,'b',room.id);
 await assert.rejects(eg.action(emp,'b',room.id,{member:b.member,action:'record',consent:true}),e=>e.status===403);await assert.rejects(eg.action(admin,'a',room.id,{member:a.member,action:'record'}),e=>e.status===400);
 const rec=await eg.action(admin,'a',room.id,{member:a.member,action:'record',consent:true});await assert.rejects(eg.file(room.id,rec.id),e=>e.status===404);
 const file=path.join(dir,'meeting-recordings',path.basename(events[0].file));execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=blue:s=160x90:r=10','-t','1','-c:v','libx264','-pix_fmt','yuv420p','-y',file]);
 await eg.action(admin,'a',room.id,{member:a.member,action:'stop',id:rec.id});await eg.refresh();assert.equal(await eg.file(room.id,rec.id),file);assert.equal(eg.list(room.id).find(x=>x.id===rec.id).status,'complete');
 const broadcast=await eg.action(admin,'a',room.id,{member:a.member,action:'broadcast',consent:true});assert.equal(events[1].url,'rtmps://internal-media.invalid:1936/live?user=publisher&pass=test-only');assert.deepEqual(calls,['arm']);assert(!JSON.stringify(eg.list(room.id)).includes('test-only'));
 await eg.action(admin,'a',room.id,{member:a.member,action:'stop',id:broadcast.id});await eg.refresh();assert.deepEqual(calls,['arm','stop']);assert.equal(eg.list(room.id).find(x=>x.id===broadcast.id).status,'complete');store.db.prepare("UPDATE meeting_egress SET status='unknown' WHERE id=?").run(broadcast.id);await assert.rejects(eg.action(emp,'b',room.id,{action:'recover',id:broadcast.id,confirm:true}),e=>e.status===403);await eg.action(admin,'a',room.id,{action:'recover',id:broadcast.id,confirm:true});assert.equal(eg.list(room.id).find(x=>x.id===broadcast.id).status,'failed');
 store.db.prepare('UPDATE meeting_egress SET created=? WHERE id=?').run(Date.now()-100*86400000,rec.id);await eg.cleanup(90);await assert.rejects(eg.file(room.id,rec.id),e=>e.status===404);assert.equal(eg.list(room.id).find(x=>x.id===rec.id).status,'expired');
 console.log('Egress state machine verified with simulated worker; actual FFmpeg MP4 and ffprobe checked; no actual LiveKit recording/RTMP relay.');
 }finally{store?.close();await rm(dir,{recursive:true,force:true})}
});
