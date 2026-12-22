import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes,timingSafeEqual,createHash} from 'node:crypto';
import {readFile,stat,appendFile,mkdir} from 'node:fs/promises';
import {createReadStream,existsSync} from 'node:fs';
import {channelEngine} from '../../services/engine/channel.mjs';
import {PortalStore,validChannel} from '../../services/portal/store.mjs';
import {validId} from '../../services/engine/media.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const env=process.env,secret=env.ENGINE_SECRET,admin=env.ADMIN_PASSWORD,viewer=env.VIEWER_PASSWORD;
if([secret,admin,viewer].some(v=>!v||v.length<24)||new Set([secret,admin,viewer]).size!==3)throw Error('Set three distinct secrets of at least 24 characters using scripts/init.mjs');
const data=path.resolve(env.DATA_DIR||'data'),port=Number(env.PORT||8080),secure=env.SECURE_COOKIE==='true';
const authPort=Number(env.AUTH_PORT||9001),demoAllowed=env.ENABLE_TEST_PATTERN==='true';
const sessions=new Map(),attempts=new Map();
const hash=s=>createHash('sha256').update(String(s??'')).digest();
const eq=(a,b)=>timingSafeEqual(hash(a),hash(b));
const token=()=>randomBytes(32).toString('hex');
function json(res,status,body){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(body))}
function cookie(req){return /(?:^|;\s*)komsco_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie||'')?.[1]}
function session(req){const s=sessions.get(cookie(req));return s&&s.exp>Date.now()&&(!s.employee||store.user(s.employee)?.enabled)?s:null}
function cookieHeader(value,maxAge){return `komsco_session=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure?'; Secure':''}`}
async function body(req){let n=0,b='';for await(const c of req){n+=c.length;if(n>8192)throw Error('payload too large');b+=c}return JSON.parse(b||'{}')}
async function audit(action){await appendFile(path.join(data,'audit.jsonl'),JSON.stringify({at:new Date().toISOString(),action})+'\n').catch(()=>{})}
await mkdir(data,{recursive:true});
const store=new PortalStore(data),channels=new Map();
async function addEngine(id){const channelData=id==='live'?data:path.join(data,'channels',id);await mkdir(channelData,{recursive:true});const engine=await channelEngine({id,data:channelData,secret,env,audit});channels.set(id,engine);return engine}
for(const c of store.channels())await addEngine(c.id);
const maintenance=setInterval(()=>{for(const [k,v] of sessions)if(v.exp<=Date.now())sessions.delete(k);for(const [k,v] of attempts)if(v.until<=Date.now())attempts.delete(k)},30000).unref();
function allowed(s,id){const c=store.channel(id);return Boolean(c&&(s.role==='admin'||c.visibility==='all'));}
const baseHeaders=res=>{res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")};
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
    if(p==='/healthz'&&method==='GET')return json(res,200,{ok:true,component:'control',version:'0.5.0'});
    if(method==='POST'&&req.headers['x-komsco-request']!=='1')return json(res,403,{error:'요청 검증 실패'});
    if(p==='/api/login'&&method==='POST'){
      let key=req.socket.remoteAddress||'local',a=attempts.get(key);
      if(a&&a.until>Date.now()&&a.count>=8)return json(res,429,{error:'잠시 후 다시 시도하세요.'});
      const b=await body(req),role=b.role==='admin'?'admin':b.role==='viewer'?'viewer':b.role==='employee'?'employee':null;
      const employee=role==='employee'?await store.authenticate(b.username,b.password):null;
      if(!role||(role==='employee'?!employee:role==='viewer'?(env.ALLOW_LEGACY_VIEWER==='false'||!eq(b.password,viewer)):!eq(b.password,admin))){if(!a||a.until<=Date.now())a={count:0,until:Date.now()+300000};a.count++;attempts.set(key,a);return json(res,401,{error:'인증 실패'})}
      if(sessions.size>=1000)return json(res,503,{error:'세션 한도 초과'});
      sessions.delete(cookie(req));const id=token();sessions.set(id,{role,employee:employee?.id??null,exp:Date.now()+8*3600000});attempts.delete(key);res.setHeader('Set-Cookie',cookieHeader(id,28800));await audit('login:'+role);return json(res,200,{role,displayName:employee?.name??null});
    }
    if(p==='/api/session'&&method==='GET')return json(res,200,{role:session(req)?.role??null,displayName:session(req)?.employee?store.user(session(req).employee)?.name:null});
    if(p==='/api/logout'&&method==='POST'){sessions.delete(cookie(req));res.setHeader('Set-Cookie',cookieHeader('',0));return json(res,200,{ok:true})}
    if((method==='GET'||method==='HEAD')&&files[p])return await serveFile(req,res,path.join(root,'apps/web',files[p]),p.endsWith('.js')?'text/javascript; charset=utf-8':p.endsWith('.css')?'text/css; charset=utf-8':'text/html; charset=utf-8');
    if(p==='/vendor/hls.min.js'&&method==='GET'){
      const f=path.join(root,'node_modules/hls.js/dist/hls.min.js');
      if(!existsSync(f))return json(res,404,{error:'hls.js 미설치: npm install 필요'});
      return await serveFile(req,res,f,'text/javascript; charset=utf-8');
    }
    const s=session(req);if(!s)return json(res,401,{error:'로그인 필요'});
    const id=u.searchParams.get('channel')||'live',engine=channels.get(id),isAdmin=s.role==='admin';
    if(p==='/api/channels'&&method==='GET'){
      const list=store.channels().filter(c=>allowed(s,c.id)&&channels.has(c.id));return json(res,200,await Promise.all(list.map(async c=>({...c,status:await channels.get(c.id).status()}))));
    }
    if(p==='/api/schedule'&&method==='GET')return json(res,200,store.schedules().filter(x=>allowed(s,x.channel)));
    if(p==='/api/vod'&&method==='GET'){
      const result=[];for(const [cid,e] of channels){if(!allowed(s,cid))continue;for(const r of await e.worker.recordings()){const meta=store.vod(cid,r.id);if(meta?.published||isAdmin)result.push({...r,channel:cid,url:'/recordings/'+cid+'/'+r.id+'.mp4',title:meta?.title||'방송 녹화',published:!!meta?.published});}}
      return json(res,200,result.sort((a,b)=>b.created.localeCompare(a.created)));
    }
    if(p.startsWith('/api/admin/')&&!isAdmin)return json(res,403,{error:'관리자 권한 필요'});
    if(p==='/api/admin/channels'&&method==='POST'){
      const b=await body(req);if(channels.size>=8)return json(res,409,{error:'최대 8개 채널'});if(!validChannel(b.id)||channels.has(b.id))return json(res,400,{error:'중복 또는 잘못된 채널 ID'});
      store.createChannel(b);try{await addEngine(b.id)}catch(e){store.removeChannel(b.id);throw e}await audit('channel:create:'+b.id);return json(res,201,{ok:true});
    }
    if(p==='/api/admin/channel-settings'&&method==='POST'){const b=await body(req);store.updateChannel(b);await audit('channel:update:'+b.id);return json(res,200,{ok:true});}
    if(p==='/api/admin/users'&&method==='GET')return json(res,200,store.users());
    if(p==='/api/admin/users'&&method==='POST'){const b=await body(req);await store.saveUser(b);for(const [k,v] of sessions)if(v.employee===b.id)sessions.delete(k);await audit('employee:update');return json(res,200,{ok:true});}
    if(p==='/api/admin/schedule'&&method==='POST'){store.saveSchedule(await body(req));await audit('schedule:update');return json(res,200,{ok:true});}
    if(p==='/api/admin/vod'&&method==='POST'){
      const b=await body(req),e=channels.get(b.channel);if(!e||!validId(b.id)||!(await e.worker.recordings()).some(r=>r.id===b.id))return json(res,404,{error:'검증된 녹화 없음'});
      store.saveVod(b);await audit('vod:'+b.channel+':'+(b.published?'publish':'unpublish'));return json(res,200,{ok:true});
    }
    if(p==='/api/status'&&method==='GET'){if(!engine||!allowed(s,id))return json(res,404,{error:'채널 없음'});return json(res,200,await engine.status());}
    if(p==='/api/recordings'&&method==='GET'){if(!engine||!allowed(s,id))return json(res,404,{error:'채널 없음'});const list=await engine.worker.recordings();return json(res,200,list.filter(r=>isAdmin||store.vod(id,r.id)?.published).map(r=>({...r,url:'/recordings/'+id+'/'+r.id+'.mp4'})));}
    if(p.startsWith('/api/admin/')){
      if(!engine)return json(res,404,{error:'채널 없음'});
      const name=p.slice('/api/admin/'.length);
      if(method==='GET'&&['diagnostics','diagnostics/download'].includes(name)){if(name.endsWith('/download'))res.setHeader('Content-Disposition','attachment; filename="komsco-engine-diagnostics.json"');return json(res,200,await engine.diagnostics());}
      if(method==='POST'&&['arm','demo','stop','restart'].includes(name)){const result=await engine.command(name,await body(req));return json(res,result.status,result.body);}
      return json(res,404,{error:'작업 없음'});
    }
    const h=/^\/media\/([a-z][a-z0-9-]{0,23})\/([^/]+)\/((?:(?:1080p|720p|480p|360p|240p|144p)\/)?(?:master\.m3u8|index\.m3u8|seg_\d{9}\.ts))$/.exec(p);
    if(h&&allowed(s,h[1])&&validId(h[2])&&(method==='GET'||method==='HEAD')){
      const e=channels.get(h[1]);if(e?.worker.current?.id===h[2])return await serveFile(req,res,path.join(e.data,'hls',h[2],h[3]),h[3].endsWith('.m3u8')?'application/vnd.apple.mpegurl':'video/mp2t');
    }
    const r=/^\/recordings\/(?:([a-z][a-z0-9-]{0,23})\/)?([^/]+)\.mp4$/.exec(p);
    if(r&&validId(r[2])&&(method==='GET'||method==='HEAD')){const cid=r[1]||'live',e=channels.get(cid);if(e&&allowed(s,cid)&&(isAdmin||store.vod(cid,r[2])?.published))return await serveFile(req,res,path.join(e.data,'recordings',r[2]+'.mp4'),'video/mp4',true);}
    return json(res,404,{error:'찾을 수 없음'});
  }catch(e){if(!res.headersSent)json(res,e.code==='ENOENT'?404:400,{error:e.code==='ENOENT'?'아직 준비되지 않음':'요청 처리 실패'});else res.destroy()}
});
const auth=http.createServer(async(req,res)=>{
  try{
    const u=new URL(req.url,'http://localhost');
    if(req.method!=='POST'||u.pathname!=='/internal/auth'||!eq(u.searchParams.get('key'),secret))return json(res,403,{error:'Forbidden'});
    const a=await body(req);let allow=false;
    if(a.user==='engine'&&eq(a.password,secret))allow=a.action==='api'||(a.action==='read'&&channels.has(a.path)&&a.protocol==='rtsp');
    const expires=channels.get(a.path)?.publish(a);if(expires)allow=true;
    return json(res,allow?200:403,allow&&expires?{expireAt:new Date(expires).toISOString()}:{});

  }catch{return json(res,403,{error:'Forbidden'})}
});
web.requestTimeout=10000;auth.requestTimeout=5000;
web.listen(port,env.BIND_HOST||'127.0.0.1',()=>console.log('KOMSCO v0.5 control ready on '+port));
auth.listen(authPort,env.AUTH_BIND||'127.0.0.1');
let shuttingDown=false;async function shutdown(){if(shuttingDown)return;shuttingDown=true;clearInterval(maintenance);web.close();auth.close();await Promise.all([...channels.values()].map(c=>c.close()));store.close();process.exit(0)}
process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);
