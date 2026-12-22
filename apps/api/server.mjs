import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes,timingSafeEqual,createHash} from 'node:crypto';
import {readFile,stat,appendFile,mkdir} from 'node:fs/promises';
import {createReadStream,existsSync} from 'node:fs';
import {MediaWorker,validId} from '../../services/engine/media.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const env=process.env,secret=env.ENGINE_SECRET,admin=env.ADMIN_PASSWORD,viewer=env.VIEWER_PASSWORD;
if([secret,admin,viewer].some(v=>!v||v.length<24)||new Set([secret,admin,viewer]).size!==3)throw Error('Set three distinct secrets of at least 24 characters using scripts/init.mjs');
const data=path.resolve(env.DATA_DIR||'data'),port=Number(env.PORT||8080),secure=env.SECURE_COOKIE==='true';
const authPort=Number(env.AUTH_PORT||9001),demoAllowed=env.ENABLE_TEST_PATTERN==='true';
const worker=new MediaWorker({data,secret,api:env.MEDIAMTX_API||'http://127.0.0.1:9997',rtsp:env.RTSP_BASE||'rtsp://127.0.0.1:8554',minFree:Number(env.MIN_FREE_MB||256)});
await worker.init();
const sessions=new Map(),attempts=new Map(); let armed=null,source={online:false,ready:false},attemptCount=0,retryAt=0,busy=false,mode='idle',lastNote='',shuttingDown=false;
const hash=s=>createHash('sha256').update(String(s??'')).digest();
const eq=(a,b)=>timingSafeEqual(hash(a),hash(b));
const token=()=>randomBytes(32).toString('hex');
function json(res,status,body){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(body))}
function cookie(req){return /(?:^|;\s*)komsco_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie||'')?.[1]}
function session(req){const s=sessions.get(cookie(req));return s&&s.exp>Date.now()?s:null}
function cookieHeader(value,maxAge){return `komsco_session=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure?'; Secure':''}`}
async function body(req){let n=0,b='';for await(const c of req){n+=c.length;if(n>8192)throw Error('payload too large');b+=c}return JSON.parse(b||'{}')}
async function audit(action){await appendFile(path.join(data,'audit.jsonl'),JSON.stringify({at:new Date().toISOString(),action})+'\n').catch(()=>{})}
const baseHeaders=res=>{res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")};
async function status(){
  const ready=await worker.playlistReady();
  const recording=worker.current&&worker.child?await stat(path.join(data,'recordings',worker.current.id+'.partial.mp4')).then(x=>x.size>0).catch(()=>false):false;
  return {version:'0.1.0',mode,engineOnline:source.online,inputReady:source.ready,workerRunning:Boolean(worker.child),recording,ready,streamUrl:ready?'/media/'+worker.current.id+'/index.m3u8':null,armed:Boolean(armed&&armed.until>Date.now()),publishExpires:armed?.until??null,started:worker.current?.started??null,freeMB:await worker.freeMB().catch(()=>null),note:lastNote||worker.lastError||'',demoAllowed,attemptCount};
}
async function tick(){
  if(busy||shuttingDown)return;busy=true;
  try{
    source=await worker.sourceState();
    if(armed&&armed.until<=Date.now()){armed=null;mode='idle';worker.stop();await worker.kick(source.source);lastNote='송출 키 만료';}
    if(worker.child&&await worker.freeMB()<worker.minFree){armed=null;worker.stop();await worker.kick(source.source);mode='idle';lastNote='저장공간 부족으로 작업 중지';}
    if(mode==='obs'&&armed&&source.ready&&!worker.child&&!worker.finalizing&&!worker.starting&&Date.now()>=retryAt){
      if(attemptCount<4){attemptCount++;retryAt=Date.now()+5000*attemptCount;try{await worker.start(false);lastNote=''}catch(e){lastNote=e.message}}
      else lastNote='재시작 한도 도달. 방송 중지 후 다시 준비하세요.';
    }
    if(mode==='obs'&&worker.child&&!source.ready&&source.online)worker.stop();
    if(await worker.playlistReady()){attemptCount=0;retryAt=0}
    if(mode==='demo'&&!worker.child&&!worker.finalizing&&!worker.starting)mode='idle';
    for(const [k,v] of sessions)if(v.exp<=Date.now())sessions.delete(k);
    for(const [k,v] of attempts)if(v.until<=Date.now())attempts.delete(k);
  }finally{busy=false}
}
const interval=setInterval(()=>tick().catch(()=>{lastNote='상태 조회 오류'}),2000);
async function serveFile(req,res,file,mime,range=false){
  const s=await stat(file);if(!s.isFile())throw Error('not found');
  const h={'Content-Type':mime,'Cache-Control':'private, no-store','Accept-Ranges':range?'bytes':'none'};
  let start=0,end=s.size-1,statusCode=200;
  if(range&&req.headers.range){
    const m=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if(!m||(!m[1]&&!m[2])){res.writeHead(416,{'Content-Range':'bytes */'+s.size});return res.end()}
    if(!m[1]){const n=Number(m[2]);start=Math.max(0,s.size-n)}else{start=Number(m[1]);if(m[2])end=Math.min(Number(m[2]),end)}
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>end||start>=s.size){res.writeHead(416,{'Content-Range':'bytes */'+s.size});return res.end()}
    statusCode=206;h['Content-Range']=`bytes ${start}-${end}/${s.size}`;
  }
  h['Content-Length']=Math.max(0,end-start+1);res.writeHead(statusCode,h);
  if(req.method==='HEAD'||!s.size)return res.end();
  const stream=createReadStream(file,{start,end});stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);
}
const files={'/':'index.html','/index.html':'index.html','/app.js':'app.js','/style.css':'style.css','/preview-config.js':'preview-config.js'};
const web=http.createServer(async(req,res)=>{
  baseHeaders(res);
  try{
    const u=new URL(req.url,'http://localhost'),p=u.pathname,method=req.method;
    if(p==='/healthz'&&method==='GET')return json(res,200,{ok:true,component:'control',version:'0.1.0'});
    if(method==='POST'&&req.headers['x-komsco-request']!=='1')return json(res,403,{error:'요청 검증 실패'});
    if(p==='/api/login'&&method==='POST'){
      let key=req.socket.remoteAddress||'local',a=attempts.get(key);
      if(a&&a.until>Date.now()&&a.count>=8)return json(res,429,{error:'잠시 후 다시 시도하세요.'});
      const b=await body(req),role=b.role==='admin'?'admin':b.role==='viewer'?'viewer':null;
      if(!role||!eq(b.password,role==='admin'?admin:viewer)){if(!a||a.until<=Date.now())a={count:0,until:Date.now()+300000};a.count++;attempts.set(key,a);return json(res,401,{error:'인증 실패'})}
      if(sessions.size>=1000)return json(res,503,{error:'세션 한도 초과'});
      sessions.delete(cookie(req));const id=token();sessions.set(id,{role,exp:Date.now()+8*3600000});attempts.delete(key);res.setHeader('Set-Cookie',cookieHeader(id,28800));await audit('login:'+role);return json(res,200,{role});
    }
    if(p==='/api/session'&&method==='GET')return json(res,200,{role:session(req)?.role??null});
    if(p==='/api/logout'&&method==='POST'){sessions.delete(cookie(req));res.setHeader('Set-Cookie',cookieHeader('',0));return json(res,200,{ok:true})}
    if((method==='GET'||method==='HEAD')&&files[p])return await serveFile(req,res,path.join(root,'apps/web',files[p]),p.endsWith('.js')?'text/javascript; charset=utf-8':p.endsWith('.css')?'text/css; charset=utf-8':'text/html; charset=utf-8');
    if(p==='/vendor/hls.min.js'&&method==='GET'){
      const f=path.join(root,'node_modules/hls.js/dist/hls.min.js');
      if(!existsSync(f))return json(res,404,{error:'hls.js 미설치: npm install 필요'});
      return await serveFile(req,res,f,'text/javascript; charset=utf-8');
    }
    const s=session(req);if(!s)return json(res,401,{error:'로그인 필요'});
    if(p==='/api/status'&&method==='GET')return json(res,200,await status());
    if(p==='/api/recordings'&&method==='GET')return json(res,200,await worker.recordings());
    if(p==='/api/admin/arm'&&method==='POST'&&s.role==='admin'){
      if(busy||mode!=='idle'||worker.child||worker.finalizing||worker.starting)return json(res,409,{error:'이전 방송 종료 후 준비하세요.'});
      busy=true;try{source=await worker.sourceState();if(!source.online)return json(res,503,{error:'MediaMTX 연결 불가'});if(source.ready)return json(res,409,{error:'이전 OBS 송출을 종료하세요.'});
      armed={key:token(),until:Date.now()+3600000};mode='obs';attemptCount=0;retryAt=0;lastNote='OBS 송출 대기';await audit('arm');return json(res,200,{user:'publisher',key:armed.key,expires:armed.until,path:'live',port:Number(env.PUBLIC_RTMP_PORT||1935)});}finally{busy=false}
    }
    if(p==='/api/admin/demo'&&method==='POST'&&s.role==='admin'){
      if(!demoAllowed)return json(res,403,{error:'테스트 패턴 비활성'});
      if(busy||mode!=='idle'||worker.child||worker.finalizing||worker.starting)return json(res,409,{error:'기존 방송 종료 후 실행'});
      busy=true;try{mode='demo';lastNote='';await worker.start(true);await audit('demo:start');return json(res,200,{ok:true})}catch(e){mode='idle';return json(res,503,{error:e.message})}finally{busy=false}
    }
    if(p==='/api/admin/stop'&&method==='POST'&&s.role==='admin'){
      if(busy||worker.starting)return json(res,409,{error:'작업 전환 중, 다시 시도하세요.'});
      busy=true;try{armed=null;mode='idle';worker.stop();source=await worker.sourceState();const kicked=await worker.kick(source.source);lastNote=source.ready&&!kicked?'OBS에서 방송 중지도 진행하세요.':'방송 중지 요청 완료';await audit('stop');return json(res,200,{ok:true,note:lastNote})}finally{busy=false}
    }
    if(p.startsWith('/api/admin/'))return json(res,403,{error:'관리자 권한 필요'});
    const h=/^\/media\/([^/]+)\/(index\.m3u8|seg_\d{9}\.ts)$/.exec(p);
    if(h&&validId(h[1])&&(method==='GET'||method==='HEAD')&&h[1]===worker.current?.id)
      return await serveFile(req,res,path.join(data,'hls',h[1],h[2]),h[2].endsWith('.m3u8')?'application/vnd.apple.mpegurl':'video/mp2t');
    const r=/^\/recordings\/([^/]+)\.mp4$/.exec(p);
    if(r&&validId(r[1])&&(method==='GET'||method==='HEAD'))
      return await serveFile(req,res,path.join(data,'recordings',r[1]+'.mp4'),'video/mp4',true);
    return json(res,404,{error:'찾을 수 없음'});
  }catch(e){if(!res.headersSent)json(res,e.code==='ENOENT'?404:400,{error:e.code==='ENOENT'?'아직 준비되지 않음':'요청 처리 실패'});else res.destroy()}
});
const auth=http.createServer(async(req,res)=>{
  try{
    const u=new URL(req.url,'http://localhost');
    if(req.method!=='POST'||u.pathname!=='/internal/auth'||!eq(u.searchParams.get('key'),secret))return json(res,403,{error:'Forbidden'});
    const a=await body(req);let allow=false;
    if(a.user==='engine'&&eq(a.password,secret))allow=a.action==='api'||(a.action==='read'&&a.path==='live'&&a.protocol==='rtsp');
    if(a.action==='publish'&&a.path==='live'&&a.protocol==='rtmp'&&a.user==='publisher'&&armed&&armed.until>Date.now()&&mode==='obs'&&eq(a.password,armed.key))allow=true;
    return json(res,allow?200:403,allow&&a.action==='publish'?{expireAt:new Date(armed.until).toISOString()}:{});
  }catch{return json(res,403,{error:'Forbidden'})}
});
web.requestTimeout=10000;auth.requestTimeout=5000;
web.listen(port,env.BIND_HOST||'127.0.0.1',()=>console.log('KOMSCO v0.1 control ready on '+port));
auth.listen(authPort,env.AUTH_BIND||'127.0.0.1');
async function shutdown(){shuttingDown=true;clearInterval(interval);armed=null;worker.stop();web.close();auth.close();const until=Date.now()+11000;while((worker.child||worker.finalizing||worker.starting)&&Date.now()<until)await new Promise(r=>setTimeout(r,200));process.exit(0)}
process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);
