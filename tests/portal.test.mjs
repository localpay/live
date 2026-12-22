import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {randomBytes} from 'node:crypto';
import {PortalStore} from '../services/portal/store.mjs';
const sleep=n=>new Promise(r=>setTimeout(r,n));
async function freePort(){return new Promise((resolve,reject)=>{const s=net.createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p))})})}
async function wait(fn,timeout=45000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{last=await fn();if(last)return last}catch(e){last=e}await sleep(400)}throw Error('wait timeout: '+String(last))}
function stop(p){if(!p||p.exitCode!==null||p.signalCode)return Promise.resolve();return new Promise(resolve=>{const timer=setTimeout(()=>p.kill('SIGKILL'),15000);p.once('close',()=>{clearTimeout(timer);resolve()});p.kill('SIGTERM')})}
test('SQLite employee credentials, persistent schedules, channel settings and VOD approvals',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'kse-store-'));let db;
 try{db=new PortalStore(dir);db.createChannel({id:'training',title:'교육',visibility:'admin'});await db.saveUser({id:'test123',name:'테스트',enabled:true,password:'secret-test-password-123'});assert(await db.authenticate('test123','secret-test-password-123'));assert.equal(await db.authenticate('test123','wrong'),null);db.saveSchedule({channel:'training',title:'교육 방송',starts:1000,ends:2000});db.saveVod({channel:'training',id:'x',title:'교육',published:true});db.close();db=new PortalStore(dir);assert.equal(db.channel('training').visibility,'admin');assert.equal(db.schedules().length,1);assert.equal(db.vod('training','x').published,1);assert(await db.authenticate('test123','secret-test-password-123'));await db.saveUser({id:'test123',name:'테스트',enabled:false});assert.equal(await db.authenticate('test123','secret-test-password-123'),null);assert(!JSON.stringify(db.users()).includes('hash'));assert(!(await readFile(path.join(dir,'portal.sqlite'))).includes(Buffer.from('secret-test-password-123')));}
 finally{db?.close();await rm(dir,{recursive:true,force:true})}
});
test('real concurrent ABR channels, employee access, channel isolation and VOD publication',{timeout:180000},async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'kse5-'));const [port,authPort,apiPort,rtmpPort,rtspPort]=await Promise.all(Array.from({length:5},freePort));const secret=randomBytes(24).toString('hex'),admin=randomBytes(24).toString('hex'),viewer=randomBytes(24).toString('hex'),pass=randomBytes(24).toString('hex');
 const env={...process.env,ADMIN_PASSWORD:admin,VIEWER_PASSWORD:viewer,ENGINE_SECRET:secret,ENABLE_TEST_PATTERN:'true',PORT:String(port),AUTH_PORT:String(authPort),DATA_DIR:dir,MEDIAMTX_API:'http://127.0.0.1:'+apiPort,RTSP_BASE:'rtsp://127.0.0.1:'+rtspPort,PUBLIC_RTMP_PORT:String(rtmpPort),MIN_FREE_MB:'10',WATCHDOG_START_MS:'60000',RECOVERY_BASE_MS:'1000'};
 const base='http://127.0.0.1:'+port;let server,mtx,pub,log='';
 async function req(p,method='GET',cookie='',b){const headers={};if(cookie)headers.Cookie=cookie;if(method==='POST'){headers['X-Komsco-Request']='1';headers['Content-Type']='application/json'}return fetch(base+p,{method,headers,body:b===undefined?undefined:JSON.stringify(b)})}
 async function login(b){const r=await req('/api/login','POST','',b);assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0]}
 async function post(p,c,b){const r=await req(p,'POST',c,b);assert(r.ok,await r.clone().text());return r.json()}
 async function cmd(name,c,id,b={}){for(let i=0;i<30;i++){const r=await req('/api/admin/'+name+'?channel='+id,'POST',c,b);if(r.status===409){await sleep(350);continue}assert(r.ok,await r.clone().text());return r.json()}throw Error('busy')}
 const status=(c,id)=>req('/api/status?channel='+id,'GET',c).then(r=>r.json());
 const ready=(c,id)=>wait(async()=>{const s=await status(c,id);return s.ready?s:null},70000);
 async function verifyABR(s,c,heights){const master=await (await req(s.streamUrl,'GET',c)).text();assert.match(master,/#EXT-X-STREAM-INF/);const variants=master.split('\n').filter(x=>x.endsWith('.m3u8'));assert.equal(variants.length,3);for(const h of heights)assert(master.includes(h+'p/index.m3u8'));for(const v of variants){const url=s.streamUrl.replace('master.m3u8',v),playlist=await (await req(url,'GET',c)).text(),seg=playlist.split('\n').find(x=>x.endsWith('.ts'));assert(seg,playlist);const r=await req(url.replace('index.m3u8',seg),'GET',c);assert.equal(r.status,200);assert((await r.arrayBuffer()).byteLength>0);assert.equal((await req(url)).status,401)}}
 try{
  server=spawn(process.execPath,['apps/api/server.mjs'],{env,stdio:['ignore','pipe','pipe']});server.stdout.resume();server.stderr.on('data',d=>log+=d);await wait(async()=>(await req('/healthz')).ok);
  const ac=await login({role:'admin',password:admin});await post('/api/admin/channels',ac,{id:'training',title:'직무 교육',visibility:'admin'});await post('/api/admin/users',ac,{id:'employee01',name:'시험 직원',password:pass,enabled:true});const ec=await login({role:'employee',username:'employee01',password:pass});
  assert.equal((await req('/api/status?channel=training','GET',ec)).status,404);assert.equal((await req('/api/admin/users','GET',ec)).status,403);
  await post('/api/admin/schedule',ac,{channel:'live',title:'정기 방송',starts:Date.now(),ends:Date.now()+3600000});assert.equal((await (await req('/api/schedule','GET',ec)).json()).length,1);
  let a;
  if(process.env.MEDIAMTX_BIN){
   mtx=spawn(process.env.MEDIAMTX_BIN,['infra/mediamtx.yml'],{env:{...process.env,MTX_AUTHHTTPADDRESS:'http://127.0.0.1:'+authPort+'/internal/auth?key='+secret,MTX_APIADDRESS:'127.0.0.1:'+apiPort,MTX_RTMPADDRESS:'127.0.0.1:'+rtmpPort,MTX_RTSPADDRESS:'127.0.0.1:'+rtspPort},stdio:['ignore','pipe','pipe']});mtx.stdout.resume();mtx.stderr.on('data',d=>log+=d);
   await wait(async()=>(await status(ac,'live')).engineOnline);const arm=await cmd('arm',ac,'live',{profile:'abr'});
   const auth=await fetch('http://127.0.0.1:'+authPort+'/internal/auth?key='+secret,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({user:'publisher',password:arm.key,path:'training',protocol:'rtmp',action:'publish'})});assert.equal(auth.status,403);
   pub=spawn('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-re','-f','lavfi','-i','testsrc2=size=640x360:rate=25','-f','lavfi','-i','sine=sample_rate=48000','-c:v','libx264','-preset','ultrafast','-threads','2','-pix_fmt','yuv420p','-g','50','-c:a','aac','-f','flv','rtmp://127.0.0.1:'+rtmpPort+'/live?user=publisher&pass='+arm.key],{stdio:['ignore','ignore','pipe']});pub.stderr.resume();
   a=await ready(ec,'live');await verifyABR(a,ec,[1080,720,480]);console.log('Actual RTMP ABR master and all 1080p, 720p, 480p playlists/segments passed');
  }else{await cmd('demo',ac,'live',{profile:'abr'});a=await ready(ec,'live');await verifyABR(a,ec,[360,240,144]);console.log('Demo ABR only; actual RTMP skipped')}
  await cmd('demo',ac,'training',{profile:'abr'});const b=await ready(ac,'training');await verifyABR(b,ac,[360,240,144]);assert.equal((await req(b.streamUrl,'GET',ec)).status,404);assert.equal((await status(ec,'live')).streamUrl,a.streamUrl);
  await cmd('stop',ac,'training');await wait(async()=>!(await status(ac,'training')).workerRunning);assert.equal((await status(ec,'live')).streamUrl,a.streamUrl);
  await cmd('stop',ac,'live');await stop(pub);await wait(async()=>!(await status(ac,'live')).workerRunning);
  const rec=await wait(async()=>{const list=await (await req('/api/vod','GET',ac)).json();return list.find(x=>x.channel==='live')});assert.equal((await req(rec.url,'GET',ec)).status,404);
  await post('/api/admin/vod',ac,{channel:'live',id:rec.id,title:'승인 영상',published:true});assert.equal((await req(rec.url,'HEAD',ec)).status,200);assert.equal((await (await req('/api/vod','GET',ec)).json()).length,1);
  await post('/api/admin/vod',ac,{channel:'live',id:rec.id,title:'승인 영상',published:false});assert.equal((await req(rec.url,'GET',ec)).status,404);
  await post('/api/admin/users',ac,{id:'employee01',name:'시험 직원',enabled:false});assert.equal((await req('/api/channels','GET',ec)).status,401);console.log('Concurrent channel isolation, publish/unpublish, employee session revocation passed');
 }catch(e){console.error(log.replaceAll(secret,'[redacted]'));throw e}
 finally{await stop(pub);await stop(mtx);await stop(server);await rm(dir,{recursive:true,force:true})}
});
