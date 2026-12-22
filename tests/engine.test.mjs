import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm,mkdir,copyFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {randomBytes} from 'node:crypto';
import {workerArgs,validId,probe,MediaWorker} from '../services/engine/media.mjs';
const sleep=n=>new Promise(r=>setTimeout(r,n));
async function freePort(){return new Promise((resolve,reject)=>{const s=net.createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p))})})}
async function wait(fn,timeout=20000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{last=await fn();if(last)return last}catch(e){last=e}await sleep(350)}throw Error('wait timeout: '+String(last))}
function kill(p){if(!p||p.exitCode!==null||p.signalCode)return Promise.resolve();return new Promise(resolve=>{const t=setTimeout(()=>p.kill('SIGKILL'),12000);p.once('close',()=>{clearTimeout(t);resolve()});p.kill('SIGTERM')})}
test('worker fixed paths and single quality copy',()=>{assert(validId('1700000000000-aabbccdd'));assert(!validId('../etc'));assert(workerArgs({demo:false,id:'1700000000000-aabbccdd',source:'rtsp://private'}).includes('copy'))});
test('actual FFmpeg media, login, authorization, recording, range, optional real MediaMTX RTMP integration',{timeout:180000},async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'komsco-test-')),secret=randomBytes(24).toString('hex'),admin=randomBytes(24).toString('hex'),viewer=randomBytes(24).toString('hex');
  const [port,authPort,apiPort,rtmpPort,rtspPort]=await Promise.all(Array.from({length:5},freePort));const base='http://127.0.0.1:'+port;
  const env={...process.env,ADMIN_PASSWORD:admin,VIEWER_PASSWORD:viewer,ENGINE_SECRET:secret,ENABLE_TEST_PATTERN:'true',PORT:String(port),AUTH_PORT:String(authPort),DATA_DIR:dir,MEDIAMTX_API:'http://127.0.0.1:'+apiPort,RTSP_BASE:'rtsp://127.0.0.1:'+rtspPort,PUBLIC_RTMP_PORT:String(rtmpPort),MIN_FREE_MB:'10',WATCHDOG_STALE_MS:'7000',RECOVERY_BASE_MS:'1000'};
  const server=spawn(process.execPath,['apps/api/server.mjs'],{env,stdio:['ignore','pipe','pipe']});let log='';server.stderr.on('data',d=>log+=d);server.stdout.resume();
  let mtx,publisher;
  async function req(p,method='GET',cookie='',body,custom=true){const headers={};if(cookie)headers.Cookie=cookie;if(method==='POST'){headers['Content-Type']='application/json';if(custom)headers['X-Komsco-Request']='1'}return fetch(base+p,{method,headers,body:body===undefined?undefined:JSON.stringify(body)})}
  async function login(role,password){const r=await req('/api/login','POST','',{role,password});assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0]}
  async function cmd(name,cookie){for(let i=0;i<20;i++){const r=await req('/api/admin/'+name,'POST',cookie,{});if(r.status===409){await sleep(400);continue}return r}throw Error('busy')}
  try{
    await wait(async()=> (await req('/healthz')).ok);
    assert.equal((await req('/api/status')).status,401);
    assert.equal((await req('/api/login','POST','',{role:'admin',password:admin},false)).status,403);
    assert.equal((await req('/api/login','POST','',{role:'admin',password:'bad'})).status,401);
    const ac=await login('admin',admin),vc=await login('viewer',viewer);
    assert.equal((await req('/api/admin/demo','POST',vc,{})).status,403);
    assert.equal((await req('/api/admin/diagnostics','GET',vc)).status,403);
    assert.equal((await req('/api/admin/diagnostics/download','GET',vc)).status,403);
    assert.equal((await req('/api/admin/restart','POST',vc,{})).status,403);
    const diag=async()=> (await req('/api/admin/diagnostics','GET',ac)).json();
    const recoverAfter=async(old,code)=>wait(async()=>{const d=await diag();return d.state==='live'&&d.worker.runId!==old&&d.events.some(e=>e.code===code&&e.runId===old)&&d.events.some(e=>e.code==='RECOVERED'&&e.runId===d.worker.runId)?d:null},45000);
    const download=await req('/api/admin/diagnostics/download','GET',ac);assert.equal(download.status,200);assert.match(download.headers.get('content-disposition'),/attachment/);
    const dump=await download.text();for(const value of [secret,admin,viewer])assert(!dump.includes(value));
    if(process.env.MEDIAMTX_BIN){
      mtx=spawn(process.env.MEDIAMTX_BIN,['infra/mediamtx.yml'],{env:{...process.env,MTX_AUTHHTTPADDRESS:`http://127.0.0.1:${authPort}/internal/auth?key=${secret}`,MTX_APIADDRESS:'127.0.0.1:'+apiPort,MTX_RTMPADDRESS:'127.0.0.1:'+rtmpPort,MTX_RTSPADDRESS:'127.0.0.1:'+rtspPort},stdio:['ignore','pipe','pipe']});
      mtx.stdout.resume();mtx.stderr.on('data',d=>log+=d);
      await wait(async()=> (await (await req('/api/status','GET',ac)).json()).engineOnline);
      const arm=await cmd('arm',ac);assert.equal(arm.status,200);const {key}=await arm.json();
      const checkAuth=async(a)=>fetch('http://127.0.0.1:'+authPort+'/internal/auth?key='+secret,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(a)});
      assert.equal((await checkAuth({user:'publisher',password:'wrong',path:'live',protocol:'rtmp',action:'publish'})).status,403);
      assert.equal((await checkAuth({user:'publisher',password:key,path:'other',protocol:'rtmp',action:'publish'})).status,403);
      assert.equal((await checkAuth({user:'publisher',password:key,path:'live',protocol:'rtmp',action:'publish'})).status,200);
      const rtmpUrl=`rtmp://127.0.0.1:${rtmpPort}/live?user=publisher&pass=${key}`;
      publisher=spawn('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-re','-f','lavfi','-i','testsrc2=size=320x180:rate=25','-f','lavfi','-i','sine=sample_rate=48000','-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p','-g','50','-c:a','aac','-f','flv',rtmpUrl],{stdio:['ignore','ignore','pipe']});publisher.stderr.resume();
      const state=await wait(async()=>{const s=await (await req('/api/status','GET',vc)).json();return s.ready&&s.inputReady?s:null},30000);
      const playlist=await (await req(state.streamUrl,'GET',vc)).text();assert.match(playlist,/#EXTM3U/);
      assert.equal((await req(state.streamUrl)).status,401);
      const seg=playlist.split('\n').find(x=>x.endsWith('.ts'));assert(seg);
      const segmentUrl=state.streamUrl.replace('index.m3u8',seg);
      const rs=await Promise.all(Array.from({length:30},()=>req(segmentUrl,'GET',vc)));
      assert(rs.every(x=>x.status===200));await Promise.all(rs.map(x=>x.arrayBuffer()));
      console.log('Real MediaMTX -> RTSP -> FFmpeg HLS; 30 parallel authenticated segment fetches passed');
      const old=await diag();process.kill(old.worker.pid,'SIGKILL');
      const recovered=await recoverAfter(old.worker.runId,'WORKER_EXIT');assert.equal(recovered.recovery.retries,1);assert(recovered.inputReady);
      assert.equal(publisher.exitCode,null);assert(!(await req('/api/admin/diagnostics/download','GET',ac).then(r=>r.text())).includes(key));
      console.log('SIGKILL during actual OBS-compatible RTMP: recovered HLS with same publisher, diagnostics contain no key');
      const stop=await cmd('stop',ac);assert.equal(stop.status,200);const result=await stop.json();console.log('stop result:',result.note);await kill(publisher);
      await wait(async()=> (await (await req('/api/recordings','GET',vc)).json()).length>0);
      await wait(async()=>!(await (await req('/api/status','GET',vc)).json()).workerRunning);
      await wait(async()=>!(await (await req('/api/status','GET',vc)).json()).inputReady);
    }else console.log('MediaMTX integration not run: set MEDIAMTX_BIN');
    const demo=await cmd('demo',ac);assert.equal(demo.status,200);
    const state=await wait(async()=>{const s=await (await req('/api/status','GET',vc)).json();return s.ready?s:null},25000);
    const playlist=await (await req(state.streamUrl,'GET',vc)).text();assert.match(playlist,/#EXTM3U/);
    assert.equal((await req(state.streamUrl)).status,401);const segment=playlist.split('\n').find(x=>x.endsWith('.ts'));assert(segment);
    assert.equal((await req(state.streamUrl.replace('index.m3u8',segment),'GET',vc)).status,200);
    await sleep(2200);
    const old=await diag();process.kill(old.worker.pid,'SIGSTOP');
    const recovered=await recoverAfter(old.worker.runId,'HLS_STALLED');assert.equal(recovered.recovery.retries,1);
    console.log('SIGSTOP during demo: stale HLS watchdog, forced stop and automatic recovery passed');
    assert.equal((await cmd('restart',ac)).status,200);
    await wait(async()=>{const d=await diag();return d.state==='live'&&d.worker.runId!==recovered.worker.runId&&d.recovery.retries===0},35000);
    console.log('Manual FFmpeg restart recovered without stopping session');
    assert.equal((await cmd('stop',ac)).status,200);
    await sleep(5000);assert.equal((await diag()).state,'idle');assert.equal((await diag()).worker.pid,null);
    console.log('Manual stop prevents automatic resurrection');
    const records=await wait(async()=>{const r=await (await req('/api/recordings','GET',vc)).json();return r.length>=(process.env.MEDIAMTX_BIN?2:1)?r:null});
    const file=records[0];assert(await probe(path.join(dir,'recordings',file.id+'.mp4'))>0);
    assert.equal((await req(file.url)).status,401);
    const range=await fetch(base+file.url,{headers:{Cookie:vc,Range:'bytes=0-99'}});assert.equal(range.status,206);assert.equal((await range.arrayBuffer()).byteLength,100);
    console.log('Actual HLS generated, finalized MP4 probe OK, session access and byte-range passed');
    assert.equal((await req('/api/logout','POST',vc,{})).status,200);assert.equal((await req('/api/status','GET',vc)).status,401);
    const recoverDir=path.join(dir,'recovery');await mkdir(path.join(recoverDir,'recordings'),{recursive:true});
    await copyFile(path.join(dir,'recordings',file.id+'.mp4'),path.join(recoverDir,'recordings',file.id+'.partial.mp4'));
    const recover=new MediaWorker({data:recoverDir,secret,api:'http://127.0.0.1:1',rtsp:'rtsp://127.0.0.1:1'});
    await recover.init();assert.equal((await recover.recordings()).length,1);
    console.log('Fragmented MP4 startup recovery passed (simulated unfinalized filename)');

  }catch(e){console.error(log.replaceAll(secret,'[redacted]'));throw e}
  finally{await kill(publisher);await kill(mtx);await kill(server);await rm(dir,{recursive:true,force:true})}
});
