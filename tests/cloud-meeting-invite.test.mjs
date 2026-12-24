import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import Worker,{Room,Plan,Gate} from '../cloud-meeting/index.mjs';
import {inviteCode,validCode,normalizeCode} from '../cloud-meeting/room.mjs';
class Storage{constructor(){this.m=new Map()}async get(k){return this.m.get(k)}async put(k,v){this.m.set(k,structuredClone(v))}async deleteAll(){this.m.clear()}async setAlarm(){}async deleteAlarm(){}}
function binding(Type,env,hook){const m=new Map();return {idFromName:x=>x,get(id){return {fetch:async(url,opts)=>{const forced=hook?.(String(url),id);if(forced)return forced;if(!m.has(id))m.set(id,new Type({storage:new Storage(),getWebSockets:()=>[]},env));return m.get(id).fetch(url instanceof Request?url:new Request(url,opts))}}}}}
function setup(hook){const env={KLIVE_CREATE_CODE:'test-code-not-real',SFU_APP_ID:'testing',SFU_APP_SECRET:'not-real'};env.ROOMS=binding(Room,env,hook);env.PLANS=binding(Plan,env);env.GATE=binding(Gate,env);
 return async(op,d)=>{const r=await Worker.fetch(new Request('https://k-live.pages.dev/meeting/api/'+op,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({createCode:env.KLIVE_CREATE_CODE,...d})}),env);return {status:r.status,...await r.json()}}}
test('invitation codes are eight unambiguous characters; legacy links stay valid',()=>{
 const seen=new Set();for(let i=0;i<2000;i++){const c=inviteCode();assert.match(c,/^[2-9A-HJKMNP-Z]{8}$/);seen.add(c)}assert.equal(seen.size,2000);
 assert(validCode('a'.repeat(48)));for(const bad of ['ABCD234','ABCD23456','ABCD0123','../../ab',null])assert(!validCode(bad));
 assert.equal(normalizeCode(' abcd-2345 '),'ABCD2345');assert.equal(normalizeCode('a'.repeat(48)),'a'.repeat(48));
});
test('guest joins by typed short code and the host sees the waiting guest',async()=>{
 const call=setup(),host=await call('create',{name:'host'});assert.match(host.room,/^[2-9A-HJKMNP-Z]{8}$/);
 const guest=await call('join',{room:host.room.slice(0,4).toLowerCase()+'-'+host.room.slice(4),name:'게스트'});assert.equal(guest.room,host.room);
 const seen=await call('poll',host);assert.deepEqual(seen.pending.map(p=>p.name),['게스트']);
 assert.equal((await call('join',{room:'ABCD0000'})).status,400);assert.equal((await call('join',{room:'ZZZZ2222'})).status,404);
 const {ticket}=await call('media_ticket',host).then(async r=>r.ticket?r:(await call('media_detach',host),call('media_ticket',host)));assert.equal((await call('media_resume',{ticket})).room,host.room);
});
test('a code already in use is replaced instead of failing',async()=>{
 let first=null;const call=setup((url,id)=>{if(url.endsWith('/_create')&&(first===null||first===id)){first=id;return new Response('{"error":"used"}',{status:409})}});
 const host=await call('create',{name:'host',pin:'123456'});assert.equal(host.status,200);assert.notEqual(host.room,first);
 assert.equal((await call('join',{room:host.room,pin:'123456'})).status,200);
});
test('plan links are short and lead to the running room',async()=>{
 const call=setup(),plan=await call('plan_create',{kind:'personal',title:'주간'});assert.match(plan.plan,/^[2-9A-HJKMNP-Z]{8}$/);assert.equal(plan.manage.length,48);
 const host=await call('plan_open',{plan:plan.plan,manage:plan.manage,name:'host'});assert.equal((await call('plan_info',{plan:plan.plan})).room,host.room);
});
test('share text, links and pasted invitation parsing',async()=>{
 const window={},node=()=>({setAttribute(){},append(){}});
 vm.runInNewContext(await readFile('apps/web/meeting/share.js','utf8'),{window,KoringUI:{node},document:{body:{}},navigator:{userAgent:''},encodeURIComponent,String,Date});
 const s=window.KLiveShare,link='https://k-live.pages.dev/#ABCD2345',info={title:'예산 & 결산',code:'ABCD2345',link,pinRequired:true};
 for(const v of ['abcd-2345','ABCD 2345',link,s.message(info),s.message(info).replaceAll('\n','')])assert.equal(s.parseCode(v),'ABCD2345',v);
 assert.equal(s.parseCode('https://k-live.pages.dev/#plan=ABCD2345'),'plan=ABCD2345');assert.equal(s.parseCode('a'.repeat(48)),'a'.repeat(48));
 assert.match(s.message(info),/비밀번호: 주최자에게 문의/);assert.match(s.message({...info,pin:'123456'}),/비밀번호: 123456/);
 const mail=new URL(s.mailLink(info));assert.equal(mail.searchParams.get('subject'),'[K-LIVE] 예산 & 결산 초대');assert(mail.searchParams.get('body').includes(link));
 assert(s.smsLink(info).startsWith('sms:?&body='));assert(decodeURIComponent(s.smsLink(info)).includes(link));
});
