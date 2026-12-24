import http from 'node:http';
import https from 'node:https';
import {accessVerifier} from '../../services/security/access.mjs';
import {SFU} from '../../services/meeting/sfu.mjs';
import {Enterprise} from '../../services/meeting/enterprise.mjs';
import {Workspace} from '../../services/meeting/workspace.mjs';
import {MeetingEgress} from '../../services/meeting/egress.mjs';
import {Meetings} from '../../services/meeting/rooms.mjs';
import {Retention} from '../../services/storage/retention.mjs';
import path from 'node:path';
import {isIP} from 'node:net';
import {fileURLToPath} from 'node:url';
import {randomBytes,timingSafeEqual,createHash} from 'node:crypto';
import {readFile,stat,appendFile,mkdir} from 'node:fs/promises';
import {createReadStream,existsSync} from 'node:fs';
import {channelEngine} from '../../services/engine/channel.mjs';
import {PortalStore,validChannel,canAccess} from '../../services/portal/store.mjs';
import {validId} from '../../services/engine/media.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const env=process.env,secret=env.ENGINE_SECRET,admin=env.ADMIN_PASSWORD,viewer=env.VIEWER_PASSWORD;
if([secret,admin,viewer].some(v=>!v||v.length<24)||new Set([secret,admin,viewer]).size!==3)throw Error('Set three distinct secrets of at least 24 characters using scripts/init.mjs');
const adminNumber=env.ADMIN_LOGIN_NUMBER||'',pagesEnabled=env.PAGES_GATEWAY_ENABLED==='true',pagesSecret=env.PAGES_GATEWAY_SECRET||'',pagesAdmin=env.PAGES_ADMIN_ENABLED==='true';
if(adminNumber&&!/^\d{6,32}$/.test(adminNumber))throw Error('ADMIN_LOGIN_NUMBER must be 6-32 digits');
if(pagesEnabled&&(pagesSecret.length<32||[secret,admin,viewer].includes(pagesSecret)||!adminNumber))throw Error('Pages gateway requires separate >=32 character secret and admin login number');
const data=path.resolve(env.DATA_DIR||'data'),port=Number(env.PORT||8080),secure=env.SECURE_COOKIE==='true';
const standby=env.HA_ROLE==='standby';
if(env.HA_ROLE&&!['active','standby'].includes(env.HA_ROLE))throw Error('invalid HA_ROLE');
const tlsEnabled=Boolean(env.HTTPS_CERT_FILE&&env.HTTPS_KEY_FILE);
if(Boolean(env.HTTPS_CERT_FILE)!==Boolean(env.HTTPS_KEY_FILE))throw Error('HTTPS cert/key pair required');
const externalEnabled=env.CF_ACCESS_ENABLED==='true';
const verifyAccess=externalEnabled?accessVerifier({team:env.CF_ACCESS_TEAM,audience:env.CF_ACCESS_AUD}):null;
const authPort=Number(env.AUTH_PORT||9001),demoAllowed=env.ENABLE_TEST_PATTERN==='true';
const sessions=new Map(),attempts=new Map();
const hash=s=>createHash('sha256').update(String(s??'')).digest();
const eq=(a,b)=>timingSafeEqual(hash(a),hash(b));
const token=()=>randomBytes(32).toString('hex');
function json(res,status,body){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(body))}
function cookie(req){return /(?:^|;\s*)komsco_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie||'')?.[1]}
function session(req){const s=sessions.get(cookie(req));if(!s||s.exp<=Date.now()||Boolean(s.external)!==Boolean(req.externalIdentity)||Boolean(s.pages)!==Boolean(req.pagesGateway))return null;const employee=s.employee?store.user(s.employee):null;if(s.employee&&!employee?.enabled)return null;if(s.pages&&s.role==='employee'&&!employee?.external_email)return null;if(s.pages&&s.role==='admin'&&!pagesAdmin)return null;
 if(req.externalIdentity&&(!employee||s.role!=='employee'||employee.external_email!==req.externalIdentity.email||s.subject!==req.externalIdentity.sub))return null;
 return {...s,employeeRecord:employee,external:!!req.externalIdentity};
}
function cookieHeader(value,maxAge,req){return `komsco_session=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure||tlsEnabled||req?.externalIdentity||req?.pagesGateway?'; Secure':''}`}
async function body(req,max=8192){let n=0,b='';for await(const c of req){n+=c.length;if(n>max)throw Error('payload too large');b+=c}return JSON.parse(b||'{}')}
async function audit(action){await appendFile(path.join(data,'audit.jsonl'),JSON.stringify({at:new Date().toISOString(),action})+'\n').catch(()=>{})}
await mkdir(data,{recursive:true});
const store=new PortalStore(data),channels=new Map();
async function addEngine(id){const channelData=id==='live'?data:path.join(data,'channels',id);await mkdir(channelData,{recursive:true});const engine=await channelEngine({id,data:channelData,secret,env,audit});channels.set(id,engine);return engine}
for(const c of store.channels())await addEngine(c.id);
const maintenance=setInterval(()=>{for(const [k,v] of sessions)if(v.exp<=Date.now()){sessions.delete(k);meetings.revokeSession(k)};for(const [k,v] of attempts)if(v.until<=Date.now())attempts.delete(k)},30000).unref();
const retention=new Retention(store,channels,audit);const retentionTimer=setInterval(()=>{if(!standby)retention.run().catch(()=>{})},3600000).unref();
function allowed(s,id){return canAccess(store.channel(id),s.employeeRecord,s.role,s.external||(s.pages&&s.role==='employee'));}
const sfu=new SFU(env);
const meetings=new Meetings({db:store.db,authorize:allowed,audit,env,sfu,sessionFor:key=>{
 const s=sessions.get(key);if(!s||s.exp<=Date.now()||(s.external&&(!sfu.external||s.externalMeetingUntil<Date.now())))return null;
 const employeeRecord=s.employee?store.user(s.employee):null;if(s.employee&&(!employeeRecord?.enabled||(s.pages&&!employeeRecord.external_email)||(s.external&&employeeRecord.external_email!==s.externalEmail)))return null;
 return {...s,employeeRecord};
}});
const enterprise=new Enterprise({db:store.db,meetings,audit});
const workspace=new Workspace({db:store.db,meetings,env});
const egress=new MeetingEgress({db:store.db,sfu,meetings,data,env,channels,audit});if(!standby)await egress.init();
const meetingTimer=setInterval(()=>{if(!standby){meetings.sweep();sfu.reconcile(meetings);egress.refresh().catch(()=>{})}},5000).unref();
const workspaceTimer=setInterval(()=>{if(!standby&&retention.policy().enabled){workspace.cleanup(retention.policy().days);enterprise.cleanup(retention.policy().days);egress.cleanup(retention.policy().days).catch(()=>{})}},3600000).unref();

const baseHeaders=res=>{res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' "+(sfu.enabled?sfu.url+' '+sfu.url.replace(/^ws/,'http'):'')+"; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")};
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
const files={'/admin/':'admin/index.html','/admin/index.html':'admin/index.html','/klive.js':'klive.js','/klive.css':'klive.css','/':'index.html','/index.html':'index.html','/app.js':'app.js','/meeting.js':'meeting.js','/meeting-studio.js':'meeting-studio.js','/meeting-audio.js':'meeting-audio.js','/meeting.css':'meeting.css','/style.css':'style.css','/preview-config.js':'preview-config.js'};
const handler=async(req,res)=>{
  baseHeaders(res);
  try{
    const u=new URL(req.url,'http://localhost'),p=u.pathname,method=req.method;
    if(p==='/healthz'&&method==='GET')return json(res,200,{ok:true,component:'control',version:'2.0.0',haRole:standby?'standby':'active'});
    if(method==='POST'&&req.headers['x-komsco-request']!=='1')return json(res,403,{error:'요청 검증 실패'});
    if(req.externalIdentity&&p.startsWith('/api/admin/'))return json(res,403,{error:'외부 관리 접근 금지'});
    if(p==='/admin'&&['GET','HEAD'].includes(method)){res.writeHead(308,{Location:'/admin/'});return res.end()}
    if(p==='/api/login'||p==='/api/admin-login'){if(method!=='POST')return json(res,405,{error:'요청 방식 오류'});
      const consoleLogin=p==='/api/admin-login';
      let key=req.pagesGateway?'pages:'+req.pagesClientIP:req.externalIdentity?'cf:'+req.externalIdentity.sub:req.socket.remoteAddress||'local',a=attempts.get(key);
      if(a&&a.until>Date.now()&&a.count>=8)return json(res,429,{error:'잠시 후 다시 시도하세요.'});
      const b=await body(req),role=b.role==='admin'?'admin':b.role==='viewer'?'viewer':b.role==='employee'?'employee':null;
      const employee=role==='employee'?await store.authenticate(b.username,b.password):null;
      if(consoleLogin&&(!adminNumber||role!=='admin'))return json(res,403,{error:'관리자 로그인번호가 서버에 설정되어야 합니다.'});
      if(req.externalIdentity&&(role!=='employee'||!employee||store.user(employee.id)?.external_email!==req.externalIdentity.email))return json(res,403,{error:'외부 접근 승인 계정 필요'});
      if(!role||(role==='employee'?!employee:role==='viewer'?(env.ALLOW_LEGACY_VIEWER==='false'||!eq(b.password,viewer)):(!eq(b.password,admin)||(adminNumber&&!eq(b.username,adminNumber))))){if(!a||a.until<=Date.now())a={count:0,until:Date.now()+300000};a.count++;attempts.set(key,a);return json(res,401,{error:'인증 실패'})}
      if(req.pagesGateway&&(role==='viewer'||(role==='admin'&&(!consoleLogin||!pagesAdmin))||(role==='employee'&&!store.user(employee?.id||'')?.external_email)))return json(res,403,{error:'승인된 K-LIVE 계정 또는 관리자 설정 필요'});
      if(sessions.size>=1000)return json(res,503,{error:'세션 한도 초과'});
      sessions.delete(cookie(req));meetings.revokeSession(cookie(req));const id=token();sessions.set(id,{role,adminConsole:consoleLogin,pages:!!req.pagesGateway,employee:employee?.id??null,external:!!req.externalIdentity,subject:req.externalIdentity?.sub??null,externalEmail:req.externalIdentity?.email??null,externalMeetingUntil:Date.now()+30000,exp:Date.now()+8*3600000});attempts.delete(key);res.setHeader('Set-Cookie',cookieHeader(id,28800,req));await audit('login:'+role);return json(res,200,{role,adminConsole:consoleLogin,displayName:employee?.name??null,meetingAvailable:!standby&&(!req.externalIdentity||sfu.external)&&role!=='viewer'});
    }
    if(p==='/api/session'&&method==='GET')return json(res,200,{role:session(req)?.role??null,adminConsole:session(req)?.adminConsole===true,displayName:session(req)?.employee?store.user(session(req).employee)?.name:null,meetingAvailable:!standby&&(!req.externalIdentity||sfu.external)&&['admin','employee'].includes(session(req)?.role)});
    if(p==='/api/logout'&&method==='POST'){sessions.delete(cookie(req));meetings.revokeSession(cookie(req));res.setHeader('Set-Cookie',cookieHeader('',0,req));return json(res,200,{ok:true})}
    if((method==='GET'||method==='HEAD')&&files[p])return await serveFile(req,res,path.join(root,'apps/web',files[p]),p.endsWith('.js')?'text/javascript; charset=utf-8':p.endsWith('.css')?'text/css; charset=utf-8':'text/html; charset=utf-8');
    if(p==='/vendor/bootstrap.min.css'&&method==='GET')return await serveFile(req,res,path.join(root,'node_modules/bootstrap/dist/css/bootstrap.min.css'),'text/css; charset=utf-8');
    if(method==='GET'&&p.startsWith('/vendor/seg/')){
      const name=p.slice('/vendor/seg/'.length);if(['LICENSE.txt','NOTICE.txt'].includes(name))return await serveFile(req,res,path.join(root,'docs','MEDIAPIPE-'+name),'text/plain; charset=utf-8');
      const allowed=/^selfie_segmentation(?:_landscape)?\.tflite$|^selfie_segmentation\.(js|binarypb)$|^selfie_segmentation_solution_(?:simd_)?wasm_bin\.(js|wasm|data)$/;
      if(!allowed.test(name))return json(res,404,{error:'모델 파일 없음'});
      const mime=name.endsWith('.js')?'text/javascript; charset=utf-8':name.endsWith('.wasm')?'application/wasm':'application/octet-stream';
      return await serveFile(req,res,path.join(root,'node_modules/@mediapipe/selfie_segmentation',name),mime);
    }
    if(p==='/vendor/livekit.js'&&method==='GET')return await serveFile(req,res,path.join(root,'node_modules/livekit-client/dist/livekit-client.umd.js'),'text/javascript; charset=utf-8');
    if(p==='/vendor/hls.min.js'&&method==='GET'){
      const f=path.join(root,'node_modules/hls.js/dist/hls.min.js');
      if(!existsSync(f))return json(res,404,{error:'hls.js 미설치: npm install 필요'});
      return await serveFile(req,res,f,'text/javascript; charset=utf-8');
    }
    const s=session(req);if(!s)return json(res,401,{error:'로그인 필요'});
    if(p==='/api/meetings'||p.startsWith('/api/meetings/')){
      if(standby)return json(res,503,{error:'대기 서버에서 회의 기능은 사용할 수 없습니다.'});
      if((s.external&&!sfu.external)||!['admin','employee'].includes(s.role))return json(res,403,{error:'내부 임직원 회의 서비스만 지원합니다.'});
      try{
        if(s.external)sessions.get(cookie(req)).externalMeetingUntil=Date.now()+30000;
        if(p==='/api/meetings/config'&&method==='GET')return json(res,200,{admin:s.role==='admin'&&!s.external,sfu:sfu.enabled,capacity:sfu.capacity||6,external:sfu.external,egress:sfu.recording,broadcast:!!egress.base});
        if(p==='/api/meetings/schedule'&&method==='GET')return json(res,200,workspace.schedule(s));
        if(p==='/api/meetings/schedule'&&method==='POST'){const b=await body(req);return json(res,200,b.action?await workspace.scheduled(s,b):await workspace.plan(s,b))}
        const w=/^\/api\/meetings\/([a-f0-9]{24})\/(workspace|egress)(?:\/([a-f0-9]{24}))?$/.exec(p);
        if(w){const [,rid,kind,fid]=w,key=cookie(req),mid=u.searchParams.get('member');
          if(method==='GET'){workspace.access(s,key,rid,mid);
            if(fid&&kind==='workspace'){const f=workspace.download(s,key,rid,mid,fid);res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(f.name),'Cache-Control':'no-store'});return res.end(f.bytes)}
            if(fid&&kind==='egress')return await serveFile(req,res,await egress.file(rid,fid),'video/mp4',true);
            return json(res,200,kind==='workspace'?workspace.get(s,key,rid,mid):egress.list(rid));
          }
          if(method==='POST'&&!fid){const b=await body(req,kind==='workspace'?3000000:8192);return json(res,200,kind==='workspace'?await workspace.action(s,key,rid,b):await egress.action(s,key,rid,b))}
          return json(res,405,{error:'요청 방식 오류'});
        }
        if(p==='/api/meetings'&&method==='GET')return json(res,200,meetings.list(s));
        if(p==='/api/meetings'&&method==='POST')return json(res,201,await meetings.create(s,await body(req)));
        const m=/^\/api\/meetings\/([a-f0-9]{24})\/(join|poll|admission|signal|chat|state|leave|manage|credential|audio|reaction|enterprise)$/.exec(p);
        if(!m)return json(res,404,{error:'회의 API 없음'});
        const [,rid,action]=m,key=cookie(req);
        if(action==='admission'&&method==='GET')return json(res,200,meetings.admission(s,key,rid,u.searchParams.get('member')));
        if(action==='poll'&&method==='GET'){const d=meetings.poll(s,key,rid,u.searchParams.get('member'),Number(u.searchParams.get('since')||0));return json(res,200,{...d,recording:egress.list(rid).some(x=>['starting','active','stopping','unknown'].includes(x.status))});}
        if(method!=='POST'||action==='poll'||action==='admission')return json(res,405,{error:'요청 방식 오류'});
        if(action==='join')return json(res,200,await meetings.join(s,key,rid));
        const b=await body(req,action==='signal'?65536:8192);
        if(action==='enterprise')return json(res,200,await enterprise.actions(s,key,rid,b));
        if(action==='manage'){const result=await meetings.manage(s,rid,b);if(b.action==='end'&&b.autoMinutes===true)enterprise.autoMinutes(workspace,s,key,rid);return json(res,200,result);}
        return json(res,200,await meetings[action](s,key,rid,b));
      }catch(e){return json(res,e.status||400,{error:e.status?e.message:'회의 요청 처리 실패'})}
    }
    if(standby&&p.startsWith('/api/admin/')&&method==='POST')return json(res,503,{error:'대기 서버는 변경 작업 금지'});
    const id=u.searchParams.get('channel')||'live',engine=channels.get(id),isAdmin=s.role==='admin';
    if(p==='/api/channels'&&method==='GET'){
      const list=store.channels().filter(c=>allowed(s,c.id)&&channels.has(c.id));return json(res,200,await Promise.all(list.map(async c=>({...(isAdmin?c:{id:c.id,title:c.title,visibility:c.visibility}),status:await channels.get(c.id).status()}))));
    }
    if(p==='/api/schedule'&&method==='GET')return json(res,200,store.schedules().filter(x=>allowed(s,x.channel)));
    if(p==='/api/vod'&&method==='GET'){
      const result=[];for(const [cid,e] of channels){if(!allowed(s,cid))continue;for(const r of await e.worker.recordings()){const meta=store.vod(cid,r.id);if(meta?.published||isAdmin)result.push({...r,channel:cid,url:'/recordings/'+cid+'/'+r.id+'.mp4',title:meta?.title||'방송 녹화',published:!!meta?.published});}}
      return json(res,200,result.sort((a,b)=>b.created.localeCompare(a.created)));
    }
    if(p.startsWith('/api/admin/')&&!isAdmin)return json(res,403,{error:'관리자 권한 필요'});
    if(p==='/api/admin/meeting-statistics'&&method==='GET'){if(!s.adminConsole)return json(res,403,{error:'관리자 콘솔 인증 필요'});try{meetings.sweep();return json(res,200,enterprise.statistics(Number(u.searchParams.get('days')||30)))}catch(e){return json(res,e.status||400,{error:e.message})}}
    if(p==='/api/admin/retention'&&method==='GET')return json(res,200,{...await retention.preview(),meeting:{...workspace.usage(),...await egress.usage()}});
    if(p==='/api/admin/retention'&&method==='POST'){if(retention.busy)return json(res,409,{error:'정리 작업 중'});const b=await body(req);const config=retention.save(b);await audit('retention:policy');return json(res,200,config);}
    if(p==='/api/admin/retention/run'&&method==='POST'){const b=await body(req);if(b.confirm!==true)return json(res,400,{error:'삭제 확인 필요'});const result=await retention.run();if(retention.policy().enabled){workspace.cleanup(retention.policy().days);enterprise.cleanup(retention.policy().days);await egress.cleanup(retention.policy().days)}return json(res,200,result);}
    if(p==='/api/admin/channels'&&method==='POST'){
      const b=await body(req);if(channels.size>=8)return json(res,409,{error:'최대 8개 채널'});if(!validChannel(b.id)||channels.has(b.id))return json(res,400,{error:'중복 또는 잘못된 채널 ID'});
      store.createChannel(b);try{await addEngine(b.id)}catch(e){store.removeChannel(b.id);throw e}await audit('channel:create:'+b.id);return json(res,201,{ok:true});
    }
    if(p==='/api/admin/channel-settings'&&method==='POST'){const b=await body(req);store.updateChannel(b);meetings.sweep();await audit('channel:update:'+b.id);return json(res,200,{ok:true});}
    if(p==='/api/admin/users'&&method==='GET')return json(res,200,store.users());
    if(p==='/api/admin/users'&&method==='POST'){const b=await body(req);await store.saveUser(b);for(const [k,v] of sessions)if(v.employee===b.id){sessions.delete(k);meetings.revokeSession(k)};await audit('employee:update');return json(res,200,{ok:true});}
    if(p==='/api/admin/schedule'&&method==='POST'){store.saveSchedule(await body(req));await audit('schedule:update');return json(res,200,{ok:true});}
    if(p==='/api/admin/vod'&&method==='POST'){
      if(retention.busy)return json(res,409,{error:'보존 정책 작업 중'});
      const b=await body(req),e=channels.get(b.channel);if(!e||!validId(b.id)||!(await e.worker.recordings()).some(r=>r.id===b.id))return json(res,404,{error:'검증된 녹화 없음'});
      store.saveVod(b);await audit('vod:'+b.channel+':'+(b.published?'publish':'unpublish'));return json(res,200,{ok:true});
    }
    if(p==='/api/status'&&method==='GET'){if(!engine||!allowed(s,id))return json(res,404,{error:'채널 없음'});return json(res,200,await engine.status());}
    if(p==='/api/recordings'&&method==='GET'){if(!engine||!allowed(s,id))return json(res,404,{error:'채널 없음'});const list=await engine.worker.recordings();return json(res,200,list.filter(r=>isAdmin||store.vod(id,r.id)?.published).map(r=>({...r,url:'/recordings/'+id+'/'+r.id+'.mp4'})));}
    if(p.startsWith('/api/admin/')){
      if(!engine)return json(res,404,{error:'채널 없음'});
      const name=p.slice('/api/admin/'.length);
      if(method==='GET'&&['diagnostics','diagnostics/download'].includes(name)){if(name.endsWith('/download'))res.setHeader('Content-Disposition','attachment; filename="komsco-engine-diagnostics.json"');return json(res,200,await engine.diagnostics());}
      if(method==='POST'&&['arm','demo','stop','restart'].includes(name)){if(name==='arm'&&req.pagesGateway&&!env.PAGES_RTMP_HOST)return json(res,503,{error:'승인된 RTMPS 송출 호스트(PAGES_RTMP_HOST) 미설정'});if(store.db.prepare("SELECT id FROM meeting_egress WHERE channel=? AND status IN ('starting','active','stopping','unknown')").get(id))return json(res,409,{error:'회의 중계 작업을 먼저 종료하세요.'});const result=await engine.command(name,await body(req));return json(res,result.status,name==='arm'&&result.status<300?{...result.body,publishHost:env.PAGES_RTMP_HOST||null}:result.body);}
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
};
const web=http.createServer((req,res)=>{if(tlsEnabled&&req.url!=='/healthz'){baseHeaders(res);return json(res,426,{error:'HTTPS required'})}return handler(req,res)});
const tls=tlsEnabled?https.createServer({cert:await readFile(env.HTTPS_CERT_FILE),key:await readFile(env.HTTPS_KEY_FILE),minVersion:'TLSv1.2'},(req,res)=>{res.setHeader('Strict-Transport-Security','max-age=86400');return handler(req,res)}):null;
const external=externalEnabled?http.createServer(async(req,res)=>{baseHeaders(res);const identity=await verifyAccess(req.headers['cf-access-jwt-assertion']);if(!identity)return json(res,403,{error:'Cloudflare Access 인증 필요'});req.externalIdentity=identity;return handler(req,res)}):null;
const pages=pagesEnabled?http.createServer((req,res)=>{
  baseHeaders(res);
  const url=new URL(req.url,'http://localhost'),ip=req.headers['x-klive-client-ip'];
  if(!eq(req.headers['x-klive-gateway'],pagesSecret)||typeof ip!=='string'||!isIP(ip)||!/^\/(api|media|recordings)\//.test(url.pathname))return json(res,403,{error:'Pages gateway authorization required'});
  req.pagesGateway=true;req.pagesClientIP=ip;return handler(req,res);
}):null;
const auth=http.createServer(async(req,res)=>{
  try{
    const u=new URL(req.url,'http://localhost');
    if(req.method!=='POST'||u.pathname!=='/internal/auth'||!eq(u.searchParams.get('key'),secret))return json(res,403,{error:'Forbidden'});
    const a=await body(req);let allow=false;
    if(a.user==='engine'&&eq(a.password,secret))allow=a.action==='api'||(a.action==='read'&&channels.has(a.path)&&a.protocol==='rtsp');
    const expires=standby?null:channels.get(a.path)?.publish(a);if(expires)allow=true;
    return json(res,allow?200:403,allow&&expires?{expireAt:new Date(expires).toISOString()}:{});

  }catch{return json(res,403,{error:'Forbidden'})}
});
web.requestTimeout=10000;auth.requestTimeout=5000;
web.listen(port,env.BIND_HOST||'127.0.0.1',()=>console.log('KOMSCO v2.0 control ready on '+port));
if(tls)tls.listen(Number(env.HTTPS_PORT||8443),env.BIND_HOST||'127.0.0.1');
if(pages)pages.listen(Number(env.PAGES_GATEWAY_PORT||8091),env.PAGES_GATEWAY_BIND||'127.0.0.1');
if(external)external.listen(Number(env.CF_ACCESS_PORT||8090),env.CF_ACCESS_BIND||'127.0.0.1');
auth.listen(authPort,env.AUTH_BIND||'127.0.0.1');
let shuttingDown=false;async function shutdown(){if(shuttingDown)return;shuttingDown=true;clearInterval(maintenance);clearInterval(retentionTimer);clearInterval(meetingTimer);clearInterval(workspaceTimer);await meetings.close();web.close();tls?.close();external?.close();pages?.close();auth.close();await Promise.all([...channels.values()].map(c=>c.close()));store.close();process.exit(0)}
process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);
