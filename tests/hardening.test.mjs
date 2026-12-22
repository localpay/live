import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawn,execFileSync} from 'node:child_process';
import {generateKeyPairSync,sign,randomBytes} from 'node:crypto';
import https from 'node:https';
import net from 'node:net';
import {PortalStore,canAccess} from '../services/portal/store.mjs';
import {Retention} from '../services/storage/retention.mjs';
import {accessVerifier} from '../services/security/access.mjs';
import {createSnapshot,restoreSnapshot} from '../scripts/ha-snapshot.mjs';
const sleep=n=>new Promise(r=>setTimeout(r,n));const token=()=>randomBytes(24).toString('hex');
async function wait(fn,ms=30000){const until=Date.now()+ms;let last;while(Date.now()<until){try{last=await fn();if(last)return last}catch(e){last=e}await sleep(300)}throw Error('timeout '+last)}
async function port(){return new Promise((resolve,reject)=>{const s=net.createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p))})})}
async function stop(p){if(!p||p.exitCode!==null||p.signalCode)return;await new Promise(r=>{const t=setTimeout(()=>p.kill('SIGKILL'),15000);p.once('close',()=>{clearTimeout(t);r()});p.kill('SIGTERM')})}
test('scope AND, migration, external allowlist, retention protects public/partial and checksummed offline restore',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'kse-hard-'));let store;
 try{
  const data=path.join(dir,'data');await mkdir(path.join(data,'recordings'),{recursive:true});store=new PortalStore(data);
  store.updateChannel({id:'live',title:'본사 방송',visibility:'scoped',departments:['조달관리부'],sites:['본사'],external:true});const c=store.channel('live');
  await store.saveUser({id:'emp01',name:'테스트',enabled:true,password:'not-real-password-123',department:'조달관리부',site:'본사',external_email:'approved@example.invalid'});
  const emp=store.user('emp01');assert(canAccess(c,emp,'employee'));assert(canAccess(c,emp,'employee',true));assert(!canAccess(c,{...emp,site:'제지본부'},'employee'));assert(!canAccess(c,{...emp,department:'총무부'},'employee'));assert(!canAccess(c,{...emp,external_email:''},'employee',true));assert(!canAccess(c,null,'viewer'));assert(!canAccess(c,null,'admin',true));
  const now=Date.now(),old=String(now-120*86400000),a=old+'-aaaaaaaa',b=old+'-bbbbbbbb',partial=old+'-cccccccc';const {utimes}=await import('node:fs/promises');
  for(const id of [a,b]){const f=path.join(data,'recordings',id+'.mp4');await writeFile(f,Buffer.alloc(100));await utimes(f,new Date(now-2*3600000),new Date(now-2*3600000))}
  await writeFile(path.join(data,'recordings',partial+'.partial.mp4'),Buffer.alloc(100));store.saveVod({channel:'live',id:b,title:'protected',published:true});
  const rt=new Retention(store,new Map([['live',{data,worker:{current:null}}]]),async()=>{});
  assert((await rt.run()).skipped);rt.save({enabled:true,days:30,quotaGB:0});assert.deepEqual((await rt.preview()).candidates.map(x=>x.id),[a]);
  const res=await rt.run();assert.equal(res.deleted,1);assert.equal((await readFile(path.join(data,'recordings',b+'.mp4'))).length,100);assert.equal((await readFile(path.join(data,'recordings',partial+'.partial.mp4'))).length,100);
  store.close();store=null;const snap=path.join(dir,'snapshot'),restored=path.join(dir,'restored');await createSnapshot(data,snap);await restoreSnapshot(snap,restored);store=new PortalStore(restored);assert.equal(store.user('emp01').department,'조달관리부');assert.equal(store.vod('live',b).published,1);assert.equal((await readFile(path.join(restored,'recordings',b+'.mp4'))).length,100);
  await writeFile(path.join(snap,'recordings',b+'.mp4'),'tampered');await assert.rejects(restoreSnapshot(snap,path.join(dir,'bad')),/checksum/);
 }finally{store?.close();await rm(dir,{recursive:true,force:true})}
});
test('Cloudflare JWT signature, issuer, audience, expiry, algorithm and missing token fail closed',async()=>{
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048}),jwk=publicKey.export({format:'jwk'});jwk.kid='key1';const now=Date.now(),t=Math.floor(now/1000),v=accessVerifier({team:'test-team',audience:'aud-test',now:()=>now,fetchKeys:async()=>({keys:[jwk]})});
 const payload={iss:'https://test-team.cloudflareaccess.com',aud:['aud-test'],iat:t-10,exp:t+60,email:'approved@example.invalid',sub:'subject'};
 function jwt(p,h={alg:'RS256',kid:'key1'}){const a=Buffer.from(JSON.stringify(h)).toString('base64url'),b=Buffer.from(JSON.stringify(p)).toString('base64url');return a+'.'+b+'.'+sign('RSA-SHA256',Buffer.from(a+'.'+b),privateKey).toString('base64url')}
 assert.equal((await v(jwt(payload))).email,payload.email);for(const p of [{...payload,aud:['wrong']},{...payload,iss:'https://other.cloudflareaccess.com'},{...payload,exp:t-1},{...payload,email:undefined}])assert.equal(await v(jwt(p)),null);
 assert.equal(await v(jwt(payload,{alg:'none',kid:'key1'})),null);assert.equal(await v(jwt(payload).replace(/\.[^.]+$/,'.AAAA')),null);assert.equal(await v(null),null);
});
test('real HTTPS with verified local certificate; RTMPS strict mode; scoped HLS access and standby write fence',{timeout:120000},async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'kse-tls-'));let server,mtx,publisher,log='';
 const [webPort,tlsPort,authPort,apiPort,rtmpPort,rtspPort,edgePort]=await Promise.all(Array.from({length:7},port)),secret=token(),admin=token(),viewer=token(),emp=token();
 const cert=path.join(dir,'cert.pem'),key=path.join(dir,'key.pem'),data=path.join(dir,'data');
 try{
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1'],{stdio:'ignore'});const ca=await readFile(cert);
  const env={...process.env,ADMIN_PASSWORD:admin,VIEWER_PASSWORD:viewer,ENGINE_SECRET:secret,PORT:String(webPort),AUTH_PORT:String(authPort),DATA_DIR:data,HTTPS_CERT_FILE:cert,HTTPS_KEY_FILE:key,HTTPS_PORT:String(tlsPort),PUBLIC_RTMP_SCHEME:'rtmps',PUBLIC_RTMP_PORT:String(rtmpPort),MEDIAMTX_API:'http://127.0.0.1:'+apiPort,RTSP_BASE:'rtsp://127.0.0.1:'+rtspPort,MIN_FREE_MB:'10',ENABLE_TEST_PATTERN:'true',CF_ACCESS_ENABLED:'true',CF_ACCESS_TEAM:'test-team',CF_ACCESS_AUD:'test-audience',CF_ACCESS_PORT:String(edgePort)};
  const req=(p,method='GET',cookie='',body)=>new Promise((resolve,reject)=>{const payload=body===undefined?null:JSON.stringify(body),headers={};if(cookie)headers.Cookie=cookie;if(method==='POST'){headers['Content-Type']='application/json';headers['X-Komsco-Request']='1';if(payload)headers['Content-Length']=Buffer.byteLength(payload)}const q=https.request({hostname:'127.0.0.1',port:tlsPort,path:p,method,ca,headers},r=>{const chunks=[];r.on('data',d=>chunks.push(d));r.on('end',()=>resolve({status:r.statusCode,headers:r.headers,body:Buffer.concat(chunks),json(){return JSON.parse(this.body)}}))});q.on('error',reject);q.end(payload)});
  const boot=async extra=>{const proc=spawn(process.execPath,['apps/api/server.mjs'],{env:{...env,...extra},stdio:['ignore','pipe','pipe']});proc.stdout.resume();proc.stderr.on('data',d=>log+=d);await wait(async()=>(await req('/healthz')).status===200);return proc};
  server=await boot({});assert.equal((await fetch('http://127.0.0.1:'+webPort+'/')).status,426);assert.equal((await fetch('http://127.0.0.1:'+edgePort+'/')).status,403);
  const login=async b=>{const r=await req('/api/login','POST','',b);assert.equal(r.status,200);assert.match(r.headers['set-cookie'][0],/; Secure/);return r.headers['set-cookie'][0].split(';')[0]};
  const a=await login({role:'admin',password:admin});const post=async(p,b)=>{const r=await req(p,'POST',a,b);assert(r.status===200,r.body.toString());return r.json()};
  await post('/api/admin/users',{id:'emp01',name:'직원',password:emp,enabled:true,department:'조달관리부',site:'본사'});
  await post('/api/admin/channel-settings',{id:'live',title:'본사',visibility:'scoped',departments:['조달관리부'],sites:['본사'],external:false});const e=await login({role:'employee',username:'emp01',password:emp}),v=await login({role:'viewer',password:viewer});
  assert.equal((await req('/api/status','GET',e)).status,200);assert.equal((await req('/api/status','GET',v)).status,404);
  async function command(name,b={}){return wait(async()=>{const r=await req('/api/admin/'+name,'POST',a,b);if(r.status===409)return null;assert.equal(r.status,200,r.body.toString());return r.json()})}
  if(process.env.MEDIAMTX_BIN){
   mtx=spawn(process.env.MEDIAMTX_BIN,['infra/mediamtx.yml'],{env:{...process.env,MTX_AUTHHTTPADDRESS:'http://127.0.0.1:'+authPort+'/internal/auth?key='+secret,MTX_APIADDRESS:'127.0.0.1:'+apiPort,MTX_RTSPADDRESS:'127.0.0.1:'+rtspPort,MTX_RTMPENCRYPTION:'strict',MTX_RTMPSADDRESS:'127.0.0.1:'+rtmpPort,MTX_RTMPSERVERKEY:key,MTX_RTMPSERVERCERT:cert},stdio:['ignore','pipe','pipe']});mtx.stdout.resume();mtx.stderr.on('data',d=>log+=d);
   await wait(async()=>(await req('/api/status','GET',a)).json().engineOnline);
   const arm=await command('arm',{profile:'single'});assert.equal(arm.scheme,'rtmps');
   publisher=spawn('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-re','-f','lavfi','-i','testsrc2=size=320x180:rate=25','-f','lavfi','-i','sine=sample_rate=48000','-c:v','libx264','-preset','ultrafast','-threads','2','-pix_fmt','yuv420p','-g','50','-c:a','aac','-tls_verify','1','-ca_file',cert,'-f','flv','rtmps://127.0.0.1:'+rtmpPort+'/live?user=publisher&pass='+arm.key],{stdio:['ignore','ignore','pipe']});publisher.stderr.on('data',d=>log+=String(d).replaceAll(arm.key,'[redacted]'));
  }else await command('demo',{profile:'single'});
  const live=await wait(async()=>{const s=(await req('/api/status','GET',e)).json();return s.ready?s:null},45000);
  assert.equal((await req(live.streamUrl,'GET',e)).status,200);assert.equal((await req(live.streamUrl,'GET',v)).status,404);
  console.log(process.env.MEDIAMTX_BIN?'HTTPS + actual RTMPS publisher + scoped HLS passed':'HTTPS + scoped demo HLS passed; RTMPS skipped');
  await command('stop');await stop(publisher);await stop(mtx);await stop(server);server=null;
  const snap=path.join(dir,'snapshot'),restored=path.join(dir,'standby');await createSnapshot(data,snap);await restoreSnapshot(snap,restored);
  server=await boot({HA_ROLE:'standby',DATA_DIR:restored});assert.equal((await req('/healthz')).json().haRole,'standby');const sa=await login({role:'admin',password:admin});assert.equal((await req('/api/admin/demo','POST',sa,{profile:'single'})).status,503);const se=await login({role:'employee',username:'emp01',password:emp});assert.equal((await req('/api/status','GET',se)).status,200);await stop(server);server=null;
  server=await boot({HA_ROLE:'active',DATA_DIR:restored});assert.equal((await req('/healthz')).json().haRole,'active');const pa=await login({role:'admin',password:admin});await wait(async()=>{const r=await req('/api/admin/demo','POST',pa,{profile:'single'});return r.status===200});const pe=await login({role:'employee',username:'emp01',password:emp});await wait(async()=> (await req('/api/status','GET',pe)).json().ready);console.log('Offline snapshot, fenced standby write denial and manually promoted demo HLS passed');
 }catch(e){console.error(log.replaceAll(secret,'[redacted]'));throw e}
 finally{await stop(publisher);await stop(mtx);await stop(server);await rm(dir,{recursive:true,force:true})}
});
