import {randomBytes,timingSafeEqual,createHash} from 'node:crypto';
import {Journal,RecoveryPolicy,intSetting} from './supervision.mjs';
import {MediaWorker} from './media.mjs';
const token=()=>randomBytes(32).toString('hex');
const hash=x=>createHash('sha256').update(String(x??'')).digest();
const eq=(a,b)=>timingSafeEqual(hash(a),hash(b));
export async function channelEngine({id,data,secret,env,audit}){
 const demoAllowed=env.ENABLE_TEST_PATTERN==='true';
const worker=new MediaWorker({data,secret,api:env.MEDIAMTX_API||'http://127.0.0.1:9997',rtsp:env.RTSP_BASE||'rtsp://127.0.0.1:8554',minFree:intSetting(env.MIN_FREE_MB,256,1,1000000),channel:id});
const journal=new Journal(data);
const policy=new RecoveryPolicy({max:intSetting(env.RECOVERY_MAX,4,1,10),baseMs:intSetting(env.RECOVERY_BASE_MS,3000,1000,30000),windowMs:intSetting(env.RECOVERY_WINDOW_MS,900000,60000,3600000)});
const grace=intSetting(env.WATCHDOG_START_MS,25000,10000,120000),stale=intSetting(env.WATCHDOG_STALE_MS,15000,5000,120000);
await worker.init();await journal.init();worker.on('event',(code,id)=>journal.add(code,id));journal.add('CONTROL_STARTED');

let profile="single",armed=null,source={online:false,ready:false},busy=false,mode='idle',lastNote='',shuttingDown=false;
let initialPending=false,seenExit=null,readyRun=null,missing=0,previousSource=null,diskState=null,sourceSince=null,lastTick=null,tickError=false;
const startedAt=Date.now();
function resetRecovery(){policy.reset();initialPending=true;seenExit=worker.lastExit;readyRun=null;missing=0;}
function scheduleRecovery(id){initialPending=false;if(policy.schedule()){journal.add('RECOVERY_SCHEDULED',id);lastNote='자동 복구 대기 중';}else{journal.add('CIRCUIT_OPEN',id);lastNote='자동 복구 한도 도달 · 관리자 확인 필요';}}
async function startWorker(){try{await worker.start(mode==='demo',profile);lastNote='';}catch{journal.add('START_FAILED');scheduleRecovery();}}
async function status(){
  const run=worker.current;const ready=mode!=='idle'&&await worker.playlistReady(stale)&&worker.current===run&&!worker.stopping,recovery=policy.snapshot();
  const engineState=mode==='idle'?(worker.child||worker.finalizing?'stopping':'idle'):policy.blocked?'blocked':worker.stopping?'stopping':ready?'live':recovery.recovering?'recovering':worker.child||worker.finalizing||worker.starting?'starting':mode==='obs'&&!source.ready?'awaiting-input':'starting';
  return {version:'1.8.0',channel:id,profile,mode,engineState,engineOnline:source.online,inputReady:source.ready,workerRunning:Boolean(worker.child),recording:Boolean(worker.child&&await worker.recordingBytes()>0),ready,streamUrl:ready?'/media/'+id+'/'+run.id+'/'+(run.profile==='abr'?'master.m3u8':'index.m3u8'):null,armed:Boolean(armed&&armed.until>Date.now()),publishExpires:armed?.until??null,started:worker.current?.started??null,freeMB:await worker.freeMB().catch(()=>null),note:lastNote||worker.lastError||'',demoAllowed,attemptCount:recovery.retries};
}
async function diagnostics(){
  const statusSnapshot=await status(),disk=await worker.disk().catch(()=>null);
  return {version:'1.8.0',channel:id,profile,generatedAt:new Date().toISOString(),state:statusSnapshot.engineState,mode,routerOnline:source.online,inputReady:source.ready,sourceSince,controlUptimeSec:Math.floor((Date.now()-startedAt)/1000),lastTick,controlRssMB:Math.round(process.memoryUsage().rss/1048576),controlCpuSeconds:Math.round((process.cpuUsage().user+process.cpuUsage().system)/10000)/100,worker:{pid:worker.child?.pid??null,runId:worker.current?.id??null,started:worker.current?.started??null,progress:worker.child?worker.progress:null,playlistAgeMs:await worker.playlistAge(),recordingBytes:await worker.recordingBytes()},disk,diskMinimumMB:worker.minFree,recovery:policy.snapshot(),watchdog:{startupMs:grace,staleMs:stale},journalWriteFailed:journal.writeFailed,events:journal.list()};
}
async function safeStop(reason,code,note){
  armed=null;mode='idle';initialPending=false;policy.reset();worker.stop(reason);journal.add(code);lastNote=note;await worker.kick(source.source);
}
async function tick(){
  if(busy||shuttingDown)return;busy=true;
  try{
    source=await worker.sourceState();
    if(!previousSource||source.online!==previousSource.online)journal.add(source.online?'ROUTER_ONLINE':'ROUTER_OFFLINE');
    if(source.online){if(source.ready&&!sourceSince){sourceSince=Date.now();journal.add('SOURCE_READY');}else if(!source.ready&&sourceSince){sourceSince=null;journal.add('SOURCE_LOST');}}
    previousSource=source;
    const disk=await worker.disk().catch(()=>null),state=!disk?'unknown':disk.freeMB<worker.minFree?'low':'ok';
    if(state!==diskState){if(state==='unknown')journal.add('DISK_UNAVAILABLE');else if(state==='ok'&&diskState)journal.add('DISK_RESTORED');else if(state==='low'&&mode==='idle')journal.add('DISK_LOW');diskState=state;}
    if(armed&&armed.until<=Date.now())await safeStop('key-expired','KEY_EXPIRED','송출 키 만료');
    if(mode!=='idle'&&state==='low')await safeStop('disk-low','DISK_LOW','저장공간 부족으로 작업 중지');
    if(mode!=='idle'){
      if(mode==='obs'&&source.online){missing=source.ready?0:missing+1;if(missing>=2&&worker.child&&!worker.stopping){worker.stop('input-lost');lastNote='OBS 입력 재연결 대기';}}
      if(worker.lastExit&&worker.lastExit!==seenExit){
        const e=worker.lastExit;seenExit=e;
        if(!e.expected)scheduleRecovery(e.id);
        else if(e.reason==='input-lost'||e.reason==='manual-restart')initialPending=true;
      }
      if(worker.child&&!worker.stopping){
        const age=await worker.playlistAge(),id=worker.current?.id;
        if((age===null&&Date.now()-worker.current.started>grace)||(age!==null&&age>=stale)){
          journal.add('HLS_STALLED',id);lastNote='HLS 갱신 중단 · 복구 준비';worker.stop('watchdog');
        }else if(age!==null&&age<stale&&readyRun!==id){
          readyRun=id;journal.add('HLS_READY',id);if(policy.recovering){journal.add('RECOVERED',id);policy.recovered();}lastNote='';
        }
      }
      if(state==='ok'&&(mode==='demo'||(armed&&source.ready))&&!worker.child&&!worker.finalizing&&!worker.starting&&!policy.blocked){
        if(initialPending){initialPending=false;await startWorker();}
        else if(policy.consume()){journal.add('RECOVERY_ATTEMPT');await startWorker();}
      }
    }
    lastTick=Date.now();tickError=false;
  }finally{busy=false}
}
const interval=setInterval(()=>tick().catch(()=>{lastNote='상태 조회 오류';if(!tickError){journal.add('TICK_ERROR');tickError=true;}}),2000);

 async function command(name,body={}){const reply=(status,body)=>({status,body});
    if(name==='arm'){
      if(busy||mode!=='idle'||worker.child||worker.finalizing||worker.starting)return reply(409,{error:'이전 방송 종료 후 준비하세요.'});
      busy=true;try{source=await worker.sourceState();if(!source.online)return reply(503,{error:'MediaMTX 연결 불가'});if(source.ready)return reply(409,{error:'이전 OBS 송출을 종료하세요.'});
      armed={key:token(),until:Date.now()+3600000};mode='obs';profile=body.profile==='abr'?'abr':'single';resetRecovery();journal.add('OBS_ARMED');lastNote='OBS 송출 대기';await audit('arm:'+id);return reply(200,{user:'publisher',key:armed.key,expires:armed.until,path:id,scheme:env.PUBLIC_RTMP_SCHEME==='rtmps'?'rtmps':'rtmp',port:Number(env.PUBLIC_RTMP_PORT||1935)});}finally{busy=false}
    }
    if(name==='demo'){
      if(!demoAllowed)return reply(403,{error:'테스트 패턴 비활성'});
      if(busy||mode!=='idle'||worker.child||worker.finalizing||worker.starting)return reply(409,{error:'기존 방송 종료 후 실행'});
      busy=true;try{if(await worker.freeMB()<worker.minFree)return reply(503,{error:'저장공간 부족'});mode='demo';profile=body.profile==='abr'?'abr':'single';resetRecovery();lastNote='';journal.add('DEMO_STARTED');initialPending=false;await startWorker();await audit('demo:start:'+id);return reply(200,{ok:true})}finally{busy=false}
    }
    if(name==='stop'){
      if(busy||worker.starting)return reply(409,{error:'작업 전환 중, 다시 시도하세요.'});
      busy=true;try{armed=null;mode='idle';initialPending=false;policy.reset();worker.stop('manual-stop');journal.add('MANUAL_STOP');source=await worker.sourceState();const kicked=await worker.kick(source.source);lastNote=source.ready&&!kicked?'OBS에서 방송 중지도 진행하세요.':'방송 중지 요청 완료';await audit('stop:'+id);return reply(200,{ok:true,note:lastNote})}finally{busy=false}
    }
    if(name==='restart'){
      if(busy||mode==='idle'||worker.finalizing||worker.starting||worker.stopping)return reply(409,{error:'재시작할 방송이 없거나 작업 전환 중입니다.'});
      busy=true;try{if(await worker.freeMB()<worker.minFree)return reply(503,{error:'저장공간 부족'});resetRecovery();journal.add('MANUAL_RESTART',worker.current?.id);worker.stop('manual-restart');lastNote='관리자 재시작 요청';await audit('restart:'+id);return reply(200,{ok:true,note:lastNote});}finally{busy=false}
    }

 return reply(404,{error:'알 수 없는 작업'});
 }
 function publish(a){return a.action==='publish'&&a.path===id&&a.protocol==='rtmp'&&a.user==='publisher'&&armed&&armed.until>Date.now()&&mode==='obs'&&eq(a.password,armed.key)?armed.until:null;}
 async function close(){shuttingDown=true;clearInterval(interval);armed=null;const until=Date.now()+11000;while(worker.starting&&Date.now()<until)await new Promise(r=>setTimeout(r,100));worker.stop('shutdown');while((worker.child||worker.finalizing||worker.starting)&&Date.now()<until)await new Promise(r=>setTimeout(r,200));journal.add('CONTROL_STOPPED');await journal.flush();}
 return {id,data,worker,status,diagnostics,command,publish,close};
}
