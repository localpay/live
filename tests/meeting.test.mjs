import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {randomBytes,createHmac} from 'node:crypto';
import net from 'node:net';
import {PortalStore,canAccess} from '../services/portal/store.mjs';
import {Meetings} from '../services/meeting/rooms.mjs';
const token=()=>randomBytes(24).toString('hex');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function port(){return await new Promise((resolve,reject)=>{const s=net.createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p))})})}
async function ready(url){for(let i=0;i<80;i++){try{if((await fetch(url+'/healthz')).ok)return}catch{}await sleep(150)}throw Error('server start failed')}
async function stop(p){if(p?.exitCode===null)await new Promise(r=>{const t=setTimeout(()=>p.kill('SIGKILL'),10000);p.once('close',()=>{clearTimeout(t);r()});p.kill('SIGTERM')})}
test('meeting bounded membership, lobby, credentials, lock, targeted queue, timeout and persistence',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'kse-meeting-unit-'));let store;let time=1000000000;
 try{store=new PortalStore(dir);const sessions=new Map();for(let i=0;i<9;i++)sessions.set('s'+i,i===0?{role:'admin'}:{role:'employee',employee:'emp'+i,employeeRecord:{enabled:1,name:'직원'+i,department:'조달관리부',site:'본사'}});
 const opts={db:store.db,authorize:(s,c)=>canAccess(store.channel(c),s.employeeRecord,s.role,s.external),sessionFor:k=>sessions.get(k),audit:async()=>{},env:{MEETING_TURN_URLS:'turns:turn.example.invalid:5349?transport=tcp',MEETING_TURN_SECRET:'x'.repeat(32)},now:()=>time};
 const service=new Meetings(opts),host=sessions.get('s0');const room=await service.create(host,{title:'내부회의',channel:'live'});const h=await service.join(host,'s0',room.id);assert(h.admitted);const members=[];
 for(let i=1;i<=6;i++){const s=sessions.get('s'+i),m=await service.join(s,'s'+i,room.id);assert(!m.admitted);members.push(m);assert.equal(service.poll(s,'s'+i,room.id,m.member).ice,undefined)}
 for(let i=0;i<5;i++)await service.manage(host,room.id,{action:'admit',target:members[i].member});
 await assert.rejects(service.manage(host,room.id,{action:'admit',target:members[5].member}),e=>e.status===409);
 const d=service.poll(host,'s0',room.id,h.member);assert.equal(d.peers.length,6);assert.equal(d.waiting.length,1);assert.equal(d.ice[0].credential,createHmac('sha1','x'.repeat(32)).update(d.ice[0].username).digest('base64'));
 service.signal(host,'s0',room.id,{member:h.member,to:members[0].member,kind:'offer',sdp:'v=0\r\n'});
 assert.equal(service.poll(sessions.get('s1'),'s1',room.id,members[0].member).events[0].from,h.member);assert.equal(service.poll(sessions.get('s2'),'s2',room.id,members[1].member).events.length,0);
 assert.equal(service.poll(sessions.get('s1'),'s1',room.id,members[0].member,1).events.length,0);assert.throws(()=>service.poll(sessions.get('s2'),'s2',room.id,members[0].member),e=>e.status===410);
 await service.manage(host,room.id,{action:'lock'});await assert.rejects(service.join(sessions.get('s7'),'s7',room.id),e=>e.status===403);
 await service.manage(host,room.id,{action:'kick',target:members[0].member});assert.throws(()=>service.poll(sessions.get('s1'),'s1',room.id,members[0].member),e=>e.status===410);
 sessions.delete('s2');service.sweep();assert.equal(service.poll(host,'s0',room.id,h.member).peers.length,4);
 time+=26000;service.sweep();assert.throws(()=>service.poll(host,'s0',room.id,h.member),e=>e.status===410);
 const restored=new Meetings(opts);assert(restored.list(host)[0].ended);assert.equal(restored.list({...host,external:true}).length,0);
 }finally{store?.close();await rm(dir,{recursive:true,force:true})}
});
test('meeting HTTP authorization, department/site constraints, chat isolation, logout revocation and end', {timeout:60000},async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'kse-meeting-api-')),p=await port(),a=await port(),base='http://127.0.0.1:'+p,admin=token(),viewer=token(),emp=token(),other=token();
 let server;
 async function req(path,method='GET',cookie='',b){const headers={};if(cookie)headers.Cookie=cookie;if(method==='POST'){headers['X-Komsco-Request']='1';headers['Content-Type']='application/json'}return fetch(base+path,{method,headers,body:b===undefined?undefined:JSON.stringify(b)})}
 async function login(b){const r=await req('/api/login','POST','',b);assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0]}
 async function post(p,c,b){const r=await req(p,'POST',c,b);assert(r.ok,await r.clone().text());return r.json()}
 try{server=spawn(process.execPath,['apps/api/server.mjs'],{env:{...process.env,ADMIN_PASSWORD:admin,VIEWER_PASSWORD:viewer,ENGINE_SECRET:token(),PORT:String(p),AUTH_PORT:String(a),DATA_DIR:dir,ENABLE_TEST_PATTERN:'true'},stdio:['ignore','ignore','inherit']});await ready(base);
 const ac=await login({role:'admin',password:admin}),vc=await login({role:'viewer',password:viewer});
 assert.equal((await req('/api/meetings')).status,401);assert.equal((await req('/api/meetings','GET',vc)).status,403);
 await post('/api/admin/channels',ac,{id:'procurement',title:'조달',visibility:'scoped',departments:['조달관리부'],sites:['본사']});
 await post('/api/admin/users',ac,{id:'emp01',name:'직원',enabled:true,password:emp,department:'조달관리부',site:'본사'});
 await post('/api/admin/users',ac,{id:'emp02',name:'다른 부서',enabled:true,password:other,department:'총무부',site:'본사'});
 const ec=await login({role:'employee',username:'emp01',password:emp}),oc=await login({role:'employee',username:'emp02',password:other});
 const room=await post('/api/meetings',ac,{channel:'procurement',title:'권한 회의',lobby:true}),baseRoom='/api/meetings/'+room.id;
 assert.equal((await (await req('/api/meetings','GET',oc)).json()).length,0);assert.equal((await req(baseRoom+'/join','POST',oc,{})).status,404);
 const ah=await post(baseRoom+'/join',ac,{}),ep=await post(baseRoom+'/join',ec,{});assert(!ep.admitted);
 const admission=await (await req(baseRoom+'/admission?member='+ah.member,'GET',ac)).json();
 assert.equal(admission.room.hostControl,true);assert.equal(admission.admitted,true);
 assert.deepEqual(admission.waiting.map(({id,name})=>({id,name})),[{id:ep.member,name:'직원'}]);
 assert.equal((await req(baseRoom+'/admission?member='+ep.member,'GET',ec)).status,403);
 assert.equal((await req(baseRoom+'/admission?member='+ah.member,'GET',ec)).status,410);
 assert.equal((await req(baseRoom+'/admission','POST',ac,{member:ah.member})).status,405);
 assert.equal((await req(baseRoom+'/chat','POST',ec,{member:ep.member,text:'대기실 차단'})).status,403);
 assert.equal((await req(baseRoom+'/manage','POST',ec,{action:'admit',target:ep.member})).status,403);
 await post(baseRoom+'/manage',ac,{action:'admit',target:ep.member});
 assert.deepEqual((await(await req(baseRoom+'/admission?member='+ah.member,'GET',ac)).json()).waiting,[]);
 await post(baseRoom+'/chat',ec,{member:ep.member,text:'<script>문자열</script>'});
 const poll=await(await req(baseRoom+'/poll?member='+ah.member,'GET',ac)).json();assert.equal(poll.chat[0].text,'<script>문자열</script>');assert.equal(poll.peers.length,2);
 assert.equal((await req(baseRoom+'/poll?member='+ah.member,'GET',ec)).status,410);
 const another=await post('/api/meetings',ac,{channel:'live',title:'다른 회의',lobby:false});const otherMember=await post('/api/meetings/'+another.id+'/join',ac,{});
 assert.equal((await(await req('/api/meetings/'+another.id+'/poll?member='+otherMember.member,'GET',ac)).json()).chat.length,0);
 await post('/api/logout',ec,{});assert.equal((await req(baseRoom+'/poll?member='+ep.member,'GET',ec)).status,401);
 assert.equal((await(await req(baseRoom+'/poll?member='+ah.member,'GET',ac)).json()).peers.length,1);
 await post(baseRoom+'/manage',ac,{action:'end'});assert.equal((await req(baseRoom+'/poll?member='+ah.member,'GET',ac)).status,410);
 assert((await(await req('/api/meetings','GET',ac)).json()).find(x=>x.id===room.id).ended);
 }finally{await stop(server);await rm(dir,{recursive:true,force:true})}
});
