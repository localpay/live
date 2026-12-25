import {ApiError,random,validId,inviteCode,validCode,normalizeCode,controlInput,createRoom,handle,expire,drainCleanup,pinDigest} from './room.mjs';
const API='https://rtc.live.cloudflare.com/v1/apps/';
const MAX_BODY=112000;
const response=(obj,status=200)=>new Response(JSON.stringify(obj),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
function error(e){return response({error:e instanceof ApiError?e.message:'서버 처리 실패'},e instanceof ApiError?e.status:500)}
function deny(m,s=400){throw new ApiError(m,s)}
async function jsonBody(req){if(!req.headers.get('content-type')?.toLowerCase().startsWith('application/json'))deny('JSON 요청 필요',415);const reader=req.body?.getReader();if(!reader)deny('요청 없음');let chunks=[],n=0;while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>MAX_BODY){await reader.cancel();deny('요청 크기 한도',413)}chunks.push(value)}let bytes=new Uint8Array(n),offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.byteLength}let d;try{d=JSON.parse(new TextDecoder().decode(bytes))}catch{deny('잘못된 JSON')}if(!d||typeof d!=='object'||Array.isArray(d))deny('잘못된 요청');return d}
function stub(env,binding,id){return env[binding].get(env[binding].idFromName(id))}
const internal=(s,op,d)=>s.fetch('https://internal.invalid/'+op,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(d)});
// Short codes can collide; the Durable Object answers 409 when a code is already in use.
async function claim(env,binding,build){for(let i=0;i<6;i++){const code=inviteCode(),res=await internal(stub(env,binding,code),'_create',await build(code));if(res.status!==409)return {code,res}}deny('회의 코드를 발급하지 못했습니다. 다시 시도하세요.',503)}
function checkCreate(env,d){if(!env.SFU_APP_ID||!env.SFU_APP_SECRET)deny("SFU 서버 비밀키 설정 필요",503);if(!env.KLIVE_CREATE_CODE||env.KLIVE_CREATE_CODE.length<16)deny('관리자가 회의 생성 코드를 설정해야 합니다.',503);let got=typeof d.createCode==='string'?d.createCode:'',expected=env.KLIVE_CREATE_CODE;let v=got.length^expected.length;for(let i=0;i<expected.length;i++)v|=(got.charCodeAt(i)||0)^expected.charCodeAt(i);if(v!==0)deny('회의 생성 코드 확인 필요',403)}
function sameOrigin(req){let o=req.headers.get('origin');if(o&&o!==new URL(req.url).origin)deny('다른 출처 요청 거부',403)}
const OPS=new Set(['join','poll','collab_poll','leave','allow','allow_many','reject','kick','lock','hand','share','send','collab_start','collab_update','collab_stop','control_request','control_answer','control_stop','media_ticket','media_resume','media_detach','sfu_new','sfu_reset','sfu_publish','sfu_ready','sfu_subscribe','sfu_unsubscribe','sfu_layer','sfu_answer','profile','media_state','policy','mute_request','breakout_config','breakout_start','breakout_stop','board']);
export default{async fetch(req,env){try{
 const u=new URL(req.url);const route=u.pathname.startsWith('/meeting/')?u.pathname.slice(8):''; if(!route)deny('회의 API 전용',404);if(route==='/health')return response({version:'2.7.1',limit:20,transport:'cloudflare-realtime-sfu',configured:Boolean(env.SFU_APP_ID&&env.SFU_APP_SECRET&&env.KLIVE_CREATE_CODE?.length>=16),turn:Boolean(env.TURN_KEY_ID&&env.TURN_KEY_API_TOKEN),missing:[!env.SFU_APP_ID&&'SFU_APP_ID',!env.SFU_APP_SECRET&&'SFU_APP_SECRET',!(env.KLIVE_CREATE_CODE?.length>=16)&&'KLIVE_CREATE_CODE (16자 이상)'].filter(Boolean)});
 if(route==='/ws'){sameOrigin(req);if(req.headers.get('upgrade')?.toLowerCase()!=='websocket')deny('WebSocket 요청 필요',426);const room=normalizeCode(u.searchParams.get('room'));if(!validCode(room))deny('잘못된 방');return stub(env,'ROOMS',room).fetch(req)}
 if(!route.startsWith('/api/'))deny('지원하지 않는 요청',404)
 if(req.method!=='POST')deny('POST 요청 필요',405);sameOrigin(req);const d=await jsonBody(req),op=route.slice(5);
 if(['create','plan_create','join','plan_open','plan_info'].includes(op)){const ip=req.headers.get('CF-Connecting-IP')||'unknown';const id=await hash(ip);const r=await internal(stub(env,'GATE',id),'limit',{kind:op==='join'?'join':op==='plan_info'?'info':'create'});if(!r.ok)deny('요청 한도 초과. 잠시 후 다시 시도하세요.',429);}
 if(op==='create'){checkCreate(env,d);if(d.pin&&!(typeof d.pin==='string'&&/^\d{6,12}$/.test(d.pin)))deny('회의 비밀번호는 숫자 6~12자리');return (await claim(env,'ROOMS',async room=>({room,name:d.name,title:d.title,media:d.media,pinHash:d.pin?await pinDigest(room,d.pin):null}))).res}
 if(op==='plan_create'){checkCreate(env,d);return (await claim(env,'PLANS',plan=>({plan,kind:d.kind,title:d.title,starts:d.starts}))).res}
 if(['plan_info','plan_open','plan_update','plan_delete'].includes(op)){d.plan=normalizeCode(d.plan);if(!validCode(d.plan))deny('잘못된 예약 코드');return internal(stub(env,'PLANS',d.plan),op,d)}
 if(!OPS.has(op))deny('지원하지 않는 요청',404);
 const room=normalizeCode(op==='media_resume'?String(d.ticket||'').split('.')[0]:d.room);if(!validCode(room))deny('회의 코드 8자리를 확인하세요.');
 return internal(stub(env,'ROOMS',room),op,d)
 }catch(e){return error(e)}}};
export class Room {
 constructor(ctx,env){this.ctx=ctx;this.env=env;this.chain=Promise.resolve();this.state=null;this.loaded=false;this.nextAlarm=0;this.lastSaved=0}
 run(fn){const next=this.chain.then(fn);this.chain=next.catch(()=>{});return next}
 async load(){if(!this.loaded){this.state=await this.ctx.storage.get('room')||null;this.loaded=true}}
 async save(){if(this.state){await this.ctx.storage.put('room',this.state);this.lastSaved=Date.now()}}
 async provider(method,path,body){
  if(!this.env.SFU_APP_ID||!this.env.SFU_APP_SECRET)deny('SFU 서버 설정 필요',503);
  if(!/^[A-Za-z0-9_-]{1,160}$/.test(this.env.SFU_APP_ID))deny('SFU 앱 ID 설정 오류',503);
  await this.save(); // Persist in-flight resource ownership before external request.
  const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),10000);
  try{const res=await fetch(API+this.env.SFU_APP_ID+path,{method,headers:{authorization:'Bearer '+this.env.SFU_APP_SECRET,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:ac.signal});if(res.status===410&&(method==='GET'||path.endsWith('/tracks/close')))return {gone:true};let data;try{data=await res.json()}catch{deny('SFU 응답 형식 오류',502)}if(!res.ok||data.errorCode||data.errorDescription)deny('SFU API 처리 실패 ('+res.status+')',502);return data}finally{clearTimeout(timer)}
 }
 providerCall=(...args)=>this.provider(...args);
 // Optional TURN relay for networks that block UDP. Short-lived credentials, given only to approved members (sfu_new).
 async relay(){
  const {TURN_KEY_ID:id,TURN_KEY_API_TOKEN:token}=this.env;if(!id||!token||!/^[A-Za-z0-9_-]{1,160}$/.test(id))return null;
  if(this.turn&&Date.now()-this.turn.at<3600000)return this.turn.servers;
  const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),4000);
  try{const res=await fetch('https://rtc.live.cloudflare.com/v1/turn/keys/'+id+'/credentials/generate-ice-servers',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:'{"ttl":86400}',signal:ac.signal});if(!res.ok)throw Error();const data=await res.json();
   // Browsers block port 53 and would delay gathering.
   const servers=[data.iceServers].flat().filter(Boolean).map(s=>({...s,urls:[s.urls].flat().filter(u=>typeof u==='string'&&!/:53(\?|$)/.test(u))})).filter(s=>s.urls.length);if(!servers.length)throw Error();this.turn={at:Date.now(),servers};return servers
  }catch{return this.turn?.servers||null}finally{clearTimeout(timer)}
 }
 async schedule(){if(!this.state)return;if(this.state.closed&&!this.state.cleanup.length){for(const ws of this.ctx.getWebSockets())try{ws.close(1000,"room closed")}catch{}await this.ctx.storage.deleteAll();await this.ctx.storage.deleteAlarm();this.state=null;this.nextAlarm=0;return}if(!this.nextAlarm){this.nextAlarm=Date.now()+15000;await this.ctx.storage.setAlarm(this.nextAlarm)}}
 notify(){if(!this.state)return;for(const ws of this.ctx.getWebSockets()){try{const a=ws.deserializeAttachment();if(a?.id&&!this.state.people[a.id]){ws.close(1008,'membership ended');continue}if(a?.id)ws.send(JSON.stringify({type:'changed'}))}catch{}}}
 async fetch(req){return this.run(async()=>{try{
  await this.load();const pathname=new URL(req.url).pathname;const op=pathname==='/meeting/ws'?'ws':pathname.slice(1);
  if(op==='ws'){if(!this.state||this.state.closed)deny('회의 없음',404);if(this.ctx.getWebSockets().length>=64)deny('알림 연결 한도',429);const pair=new WebSocketPair(),client=pair[0],server=pair[1];this.ctx.acceptWebSocket(server);server.serializeAttachment({id:null,at:Date.now()});return new Response(null,{status:101,webSocket:client})}
  let d=await req.json();if(op==='_create'){if(this.state)deny('이미 존재하는 회의',409);this.state=createRoom(d,d.room,Date.now());this.state.pinHash=d.pinHash||null;const result=await handle(this.state,'create_result',d,this.providerCall);await this.save();await this.schedule();return response(result)}
  if(!this.state)deny('회의실 없음',404);const expired=await expire(this.state,Date.now(),this.providerCall,false);let result;
  try{result=await handle(this.state,op,d,this.providerCall);if(op==='sfu_new'){const iceServers=await this.relay();if(iceServers)result={...result,iceServers}}}finally{
   const polling=['poll','collab_poll','plan_live'].includes(op);
   if(!polling||expired||result?.messages?.length||Date.now()-this.lastSaved>=10000)await this.save();
   await this.schedule();
   const mediaPrivate=['sfu_subscribe','sfu_unsubscribe','sfu_layer','sfu_answer','sfu_publish'].includes(op)||(['sfu_new','sfu_reset'].includes(op)&&!['pub','screen'].includes(d.role));
   if(expired||(!polling&&!mediaPrivate))this.notify()
  }
  return response(result)
 }catch(e){return error(e)}})}
 async alarm(){return this.run(async()=>{this.nextAlarm=0;await this.load();if(!this.state)return;await expire(this.state,Date.now(),this.providerCall);for(const ws of this.ctx.getWebSockets()){try{const a=ws.deserializeAttachment();if(!a?.id&&Date.now()-(a?.at||0)>20000)ws.close(1008,'auth timeout')}catch{}}this.notify();await this.save();await this.schedule()})}
 // Remote-control input skips the operation queue so taps are not delayed by media negotiation.
 async relayInput(ws,id,msg){
  if(!this.loaded)await this.run(()=>this.load());
  const now=Date.now();this.inputRate=this.inputRate&&now-this.inputRate.at<1000?this.inputRate:{at:now,n:0};if(++this.inputRate.n>40)return;
  let d;try{d=JSON.parse(msg)}catch{return}if(d?.type!=='input')return;
  const found=controlInput(this.state,id,d.e);let sent=false;
  if(found)for(const peer of this.ctx.getWebSockets())try{if(peer.deserializeAttachment()?.id===found.to){peer.send(JSON.stringify({type:'input',e:found.event}));sent=true}}catch{}
  if(!sent)try{ws.send(JSON.stringify({type:'input_failed',active:!!found}))}catch{}
 }
 async webSocketMessage(ws,msg){const known=ws.deserializeAttachment()?.id;if(known&&typeof msg==='string'&&msg.length<=2048)return this.relayInput(ws,known,msg);return this.run(async()=>{await this.load();if(typeof msg!=='string'||msg.length>2048){ws.close(1008,'invalid message');return}try{const d=JSON.parse(msg),a=ws.deserializeAttachment();if(a?.id)return;const p=this.state?.people?.[d.id];if(!p||p.token!==d.token)throw Error();for(const old of this.ctx.getWebSockets())if(old!==ws&&old.deserializeAttachment()?.id===p.id)old.close(1000,'replaced');ws.serializeAttachment({id:p.id,at:Date.now()});ws.send(JSON.stringify({type:'changed'}))}catch{ws.close(1008,'auth failed')}})}
 webSocketClose(ws,code,reason){try{ws.close(code,reason)}catch{}}
 webSocketError(ws){try{ws.close(1011,'socket error')}catch{}}
}
const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,'0')).join('');
export class Plan{
 constructor(ctx,env){this.ctx=ctx;this.env=env;this.chain=Promise.resolve()}
 fetch(req){const next=this.chain.then(()=>this.work(req));this.chain=next.catch(()=>{});return next}
 async work(req){try{
 const d=await req.json(),op=new URL(req.url).pathname.slice(1);let p=await this.ctx.storage.get('plan');let now=Math.floor(Date.now()/1000);
 if(op==='_create'){if(p)deny('이미 예약됨',409);if(!['personal','scheduled'].includes(d.kind)||typeof d.title!=='string'||!d.title.trim()||d.title.length>60)deny('제목과 종류 확인');if(d.kind==='scheduled'&&(!Number.isInteger(d.starts)||d.starts<now-60||d.starts>now+31622400))deny('예약 시각 확인');let manage=random();p={plan:d.plan,digest:await hash(manage),title:d.title.trim(),kind:d.kind,starts:d.kind==='scheduled'?d.starts:0,room:null};await this.ctx.storage.put('plan',p);return response({plan:p.plan,manage,title:p.title,kind:p.kind,starts:p.starts})}
 if(!p)deny('예약 없음',404);let live=false;if(p.room){const r=await internal(stub(this.env,'ROOMS',p.room),'plan_live',{});live=r.ok}
 const info={title:p.title,kind:p.kind,starts:p.starts,room:live?p.room:null};
 if(op==='plan_info')return response(info);
 if(!validId(d.manage)||await hash(d.manage)!==p.digest)deny('예약 관리 권한 필요',403);
 if(op==='plan_delete'){if(live)deny('회의를 먼저 종료하세요',409);await this.ctx.storage.deleteAll();return response({ok:true})}
 if(op==='plan_update'){if(typeof d.title!=='string'||!d.title.trim()||d.title.length>60)deny('제목 확인');p.title=d.title.trim();await this.ctx.storage.put('plan',p);return response({...info,title:p.title})}
 if(op==='plan_open'){if(live)deny('회의 진행 중',409);if(p.kind==='scheduled'&&(now<p.starts-900||now>p.starts+3600))deny('예약 시작 15분 전~1시간 후 개설 가능',409);const {code:room,res:r}=await claim(this.env,'ROOMS',room=>({room,title:p.title,name:d.name}));if(r.ok){p.room=room;await this.ctx.storage.put('plan',p)}return r}
 deny('지원되지 않는 예약 기능',404)
 }catch(e){return error(e)}}
}

export class Gate {
 constructor(ctx){this.ctx=ctx;this.chain=Promise.resolve()}
 fetch(req){const next=this.chain.then(async()=>{const d=await req.json(),now=Date.now();let v=await this.ctx.storage.get('rate')||{start:now,create:0,join:0};if(now-v.start>=60000)v={start:now,create:0,join:0};const key=['join','info'].includes(d.kind)?d.kind:'create',limit=key==='create'?8:60;v[key]??=0;if(v[key]>=limit)return response({error:'rate limit'},429);v[key]++;await this.ctx.storage.put('rate',v);await this.ctx.storage.setAlarm(v.start+60000);return response({ok:true})});this.chain=next.catch(()=>{});return next}
 async alarm(){const next=this.chain.then(async()=>{const v=await this.ctx.storage.get('rate');if(v&&Date.now()>=v.start+60000)await this.ctx.storage.deleteAll()});this.chain=next.catch(()=>{});return next}
}
