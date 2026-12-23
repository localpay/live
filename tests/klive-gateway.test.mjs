import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {onRequest} from '../functions/[[path]].js';
const rand=()=>randomBytes(24).toString('hex');
test('K-LIVE separate admin login and trusted Pages origin listener, approved account scope and session separation',async()=>{
 const d=await mkdtemp(join(tmpdir(),'klive-')),admin=rand(),gateway=rand(),employee=rand();const port=18845,pport=18846;const s=spawn(process.execPath,['apps/api/server.mjs'],{env:{...process.env,DATA_DIR:d,PORT:String(port),AUTH_PORT:'18847',ADMIN_LOGIN_NUMBER:'12345678',ADMIN_PASSWORD:admin,VIEWER_PASSWORD:rand(),ENGINE_SECRET:rand(),PAGES_GATEWAY_ENABLED:'true',PAGES_GATEWAY_SECRET:gateway,PAGES_GATEWAY_PORT:String(pport),PAGES_ADMIN_ENABLED:'true',MEETING_SFU_ENABLED:'false'},stdio:['ignore','ignore','inherit']});
 const req=(path,{pages=false,auth=true,method='GET',data,cookie}={})=>fetch('http://127.0.0.1:'+(pages?pport:port)+path,{method,headers:{...(pages&&auth?{'X-KLive-Gateway':gateway,'X-KLive-Client-IP':'192.0.2.10'}:{}),...(cookie?{Cookie:cookie}:{}),...(method==='POST'?{'X-Komsco-Request':'1','Content-Type':'application/json'}:{})},body:data===undefined?undefined:JSON.stringify(data)});
 const ck=r=>r.headers.get('set-cookie').split(';')[0];const post=(p,data,more={})=>req(p,{method:'POST',data,...more});
 try{let ready=false;for(let i=0;i<30;i++){try{if((await req('/healthz')).ok){ready=true;break}}catch{}await new Promise(r=>setTimeout(r,200))}assert(ready);
 assert.match(await (await req('/')).text(),/K-LIVE/);assert.match(await (await req('/admin/')).text(),/관리자 로그인번호/);assert((await req('/vendor/bootstrap.min.css')).ok);
 assert.equal((await post('/api/admin-login',{role:'admin',username:'00000000',password:admin})).status,401);
 assert.equal((await post('/api/login',{role:'admin',password:admin})).status,401);
 assert.equal((await req('/api/session',{pages:true,auth:false})).status,403);
 assert.equal((await post('/api/login',{role:'admin',username:'12345678',password:admin},{pages:true})).status,403);
 const a=await post('/api/admin-login',{role:'admin',username:'12345678',password:admin});assert.equal(a.status,200);const ac=ck(a);assert((await a.json()).adminConsole);
 const p=await post('/api/admin-login',{role:'admin',username:'12345678',password:admin},{pages:true});assert.equal(p.status,200);assert.match(p.headers.get('set-cookie'),/; Secure/);const pc=ck(p);
 assert.equal((await req('/api/admin/users',{cookie:pc})).status,401);assert.equal((await req('/api/admin/users',{cookie:ac,pages:true})).status,401);
 const user={id:'e001',name:'직원',password:employee,enabled:true,department:'조달관리부',site:'본사'};
 assert.equal((await post('/api/admin/users',user,{cookie:ac})).status,200);
 assert.equal((await post('/api/login',{role:'employee',username:'e001',password:employee},{pages:true})).status,403);
 assert.equal((await post('/api/admin/users',{...user,external_email:'staff@example.test'},{cookie:ac})).status,200);
 const e=await post('/api/login',{role:'employee',username:'e001',password:employee},{pages:true});assert.equal(e.status,200);const ec=ck(e);
 assert.equal((await req('/api/admin/users',{pages:true,cookie:ec})).status,403);
 assert.equal((await (await req('/api/channels',{pages:true,cookie:ec})).json()).length,0);
 assert.equal((await post('/api/admin/channel-settings',{id:'live',title:'공개 회의',visibility:'all',departments:[],sites:[],external:true},{cookie:ac})).status,200);
 const r=await post('/api/meetings',{title:'K-LIVE',channel:'live',lobby:true},{pages:true,cookie:ec});assert.equal(r.status,201);assert.match((await r.json()).code,/^\d{11}$/);
 }finally{s.kill('SIGTERM');await new Promise(r=>s.once('close',r));await rm(d,{recursive:true,force:true})}
});
test('Pages function rejects bad host, cross-origin posts and missing secrets; preserves secure session and fixed origin',async()=>{
 const env={KLIVE_ORIGIN:'https://approved-origin.example.test',KLIVE_GATEWAY_SECRET:rand(),CF_ACCESS_CLIENT_ID:'test',CF_ACCESS_CLIENT_SECRET:'test-secret'};
 const make=(url,method='GET',more={})=>new Request(url,{method,headers:{'CF-Connecting-IP':'192.0.2.1',...more},body:method==='POST'?'{}':undefined});
 assert.equal((await onRequest({request:make('https://wrong.pages.dev/api/session'),env})).status,403);
 assert.equal((await onRequest({request:make('https://k-live.pages.dev/api/login','POST',{'Origin':'https://evil.example','X-Komsco-Request':'1'}),env})).status,403);
 assert.equal((await onRequest({request:make('https://k-live.pages.dev/api/session'),env:{}})).status,503);
 const orig=globalThis.fetch;try{globalThis.fetch=async(url,options)=>{assert.equal(url.href,'https://approved-origin.example.test/api/session');assert.equal(options.headers.get('X-KLive-Gateway'),env.KLIVE_GATEWAY_SECRET);assert.equal(options.headers.get('CF-Access-Client-Id'),'test');assert.equal(options.redirect,'manual');return new Response('{}',{headers:{'Set-Cookie':'komsco_session=abc; Secure; HttpOnly; Path=/','Content-Type':'application/json'}})};
 const response=await onRequest({request:make('https://k-live.pages.dev/api/session'),env});assert.equal(response.status,200);assert.match(response.headers.get('set-cookie'),/Secure/);assert.match(response.headers.get('cache-control'),/no-store/);
 }finally{globalThis.fetch=orig}
});
