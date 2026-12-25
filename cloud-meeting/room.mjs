// Room + SFU authorization. No provider secrets or SDP persisted.
export const LIMIT=20, VIDEO_LIMIT=8, TIMEOUT=90000, HOST_TIMEOUT=300000, AWAY=25000, HOST_AWAY=60000, LEASE=18000;
export class ApiError extends Error{constructor(message,status=400){super(message);this.status=status}}
const fail=(m,s)=>{throw new ApiError(m,s)};
export const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(24)),b=>b.toString(16).padStart(2,'0')).join('');
const equal=(a,b)=>{if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let v=0;for(let i=0;i<a.length;i++)v|=a.charCodeAt(i)^b.charCodeAt(i);return v===0};
const short=(v,n)=>typeof v==='string'?v.trim().slice(0,n):'';
export const validId=v=>typeof v==='string'&&/^[a-f0-9]{48}$/.test(v);
// Invitation codes: 8 characters without look-alikes (0/O, 1/I/L). 31^8 is about 8.5e11.
const CODE='23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export function inviteCode(){let s='';while(s.length<8)for(const b of crypto.getRandomValues(new Uint8Array(12)))if(b<248&&s.length<8)s+=CODE[b%31];return s}
// Older 48-character room and plan links stay valid.
export const validCode=v=>typeof v==='string'&&(/^[2-9A-HJKMNP-Z]{8}$/.test(v)||validId(v));
export function normalizeCode(v){if(typeof v!=='string'||v.length>64)return '';const s=v.replace(/[\s-]/g,'');return s.length===8?s.toUpperCase():s}
const validSession=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(v);
const validMid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,32}$/.test(v);
const coord=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1;
const iceServers=[{urls:'stun:stun.cloudflare.com:3478'}];
export function safePage(raw){if(typeof raw!=='string'||raw.length>1800||/[\x00-\x20\x7f\\]/.test(raw))return null;try{const u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||!u.hostname.includes('.')||u.hostname.endsWith('.local')||u.hostname.endsWith('.internal')||u.hostname.endsWith('.localhost')||/^[\d.]+$/.test(u.hostname)||u.hostname.includes(':'))return null;return u.href}catch{return null}}
function description(d,type){if(!d||d.type!==type||typeof d.sdp!=='string'||d.sdp.length>90000||!d.sdp.startsWith('v=0'))fail('잘못된 SDP');return {type,sdp:d.sdp}}
function participant(name,approved,now,media){return {id:random(),token:random(),name:short(name,40)||'참가자',approved,last:now,media,sharing:false,raised:false,queue:[],pub:null,sub:null,screen:null,ticket:null}}
// Sequenced delivery: a message stays queued until the receiver acknowledges it, so a lost response loses nothing.
function enqueue(q,m){q.seq=(q.seq||0)+1;q.queue.push({...m,seq:q.seq})}
const gone=(p,host,now)=>now-p.last>(host?HOST_TIMEOUT:TIMEOUT)||!!p.away&&now-p.away>(host?HOST_AWAY:AWAY);
function count(r){return Object.values(r.people).filter(x=>x.approved).length}
const zone=p=>p.zone||'main';
const sameZone=(a,b)=>zone(a)===zone(b);
function visible(p){return {id:p.id,name:p.name,zone:zone(p),mic:!!p.mic,camera:!!p.camera,sharing:p.sharing,raised:p.raised,media:p.media,publications:[p.pub,p.screen].filter(Boolean).flatMap(s=>s.tracks.filter(x=>x.ready===true||(x.ready===undefined&&s.ready)).map(x=>({sessionId:s.id,trackName:x.name,kind:x.name==='mic'?'audio':'video',layers:x.layers||[]})))}}
function snapshot(r,p){if(!r.collab||(p&&!sameZone(p,r.people[r.collab.leader]||{})))return null;let {last,...v}=r.collab;return v}
function auth(r,d){let p=validId(d.id)&&r.people[d.id];if(!p||!equal(p.token,d.token))fail('인증 실패',403);return p}
function ensureApproved(p){if(!p.approved)fail('방장 승인 필요',403)}
function stateSession(q){return {id:q.sessionId,tracks:[],ready:false,pending:false}}
function responseTracks(v,expected){if(!Array.isArray(v.tracks)||v.tracks.length!==expected.length)fail('SFU 트랙 결과 불일치',502);return v.tracks.map((t,i)=>{if(t.errorCode||t.errorDescription||!validMid(t.mid)||t.trackName&&t.trackName!==expected[i].trackName||t.sessionId&&expected[i].sessionId&&t.sessionId!==expected[i].sessionId)fail('SFU 트랙 처리 실패',502);return t})}
function checkProvider(x){if(!x||typeof x!=='object'||x.errorCode||x.errorDescription)fail('SFU 요청 실패',502);return x}
async function forceClose(provider,s){if(!s?.tracks?.length)return;let r;try{r=checkProvider(await provider('PUT','/sessions/'+s.id+'/tracks/close',{tracks:s.tracks.map(x=>({mid:x.mid})),force:true}))}catch(e){try{if((await provider('GET','/sessions/'+s.id))?.gone)return}catch{}throw e}if(r.gone)return;const mids=new Set(s.tracks.map(x=>x.mid));if(!Array.isArray(r.tracks)||r.tracks.length!==mids.size||r.tracks.some(x=>!mids.delete(x.mid)||((x.errorCode||x.errorDescription)&&x.errorCode!=='close_track_error'))||mids.size)fail('SFU 종료 확인 실패',502)}
// Remote control exists only between one viewer and the member who is presenting a phone screen and accepted on that phone.
const ASK_TTL=180000;
const presentsPhone=p=>!!p?.approved&&!!p.screen?.tracks.some(t=>t.ready);
function dropControl(r,p){if(r.control&&(r.control.controller===p.id||r.control.target===p.id))r.control=null;if(r.ask&&(r.ask.from===p.id||r.ask.target===p.id))r.ask=null}
function controlView(r,p,now){if(r.ask&&now-r.ask.at>ASK_TTL)r.ask=null;const c=r.control,a=r.ask,target=c&&r.people[c.target];return {active:c&&target&&sameZone(target,p)?{controller:c.controller,controllerName:r.people[c.controller]?.name||'',target:c.target,targetName:target.name}:null,ask:a?.target===p.id?{id:a.id,name:r.people[a.from]?.name||''}:null,waiting:a?.from===p.id?a.target:null}}
const KEYS=['back','home','recents'];
// Validates one input event from the accepted controller. Returns the receiving member and a clean copy, or null.
export function controlInput(r,id,e){const c=r?.control;if(!c||r.closed||c.controller!==id||!e||typeof e!=='object')return null;let out=null;
 if(['tap','long'].includes(e.k)&&coord(e.x)&&coord(e.y))out={k:e.k,x:e.x,y:e.y};
 else if(e.k==='path'&&Array.isArray(e.p)&&e.p.length>=2&&e.p.length<=40&&e.p.every(q=>Array.isArray(q)&&q.length===2&&q.every(coord))&&Number.isInteger(e.ms))out={k:'path',p:e.p,ms:Math.max(40,Math.min(3000,e.ms))};
 else if(e.k==='key'&&KEYS.includes(e.v))out={k:'key',v:e.v};
 else if(e.k==='text'&&typeof e.v==='string'&&e.v&&e.v.length<=300)out={k:'text',v:e.v};
 return out&&{to:c.target,event:out}}
function revoke(r,p){dropControl(r,p);for(const key of ['pub','sub','view','screen']){if(p[key]?.tracks?.length)r.cleanup.push(p[key]);p[key]=null}p.media=false;p.sharing=false;p.camera=false;p.mic=false;p.ticket=null;if(r.collab?.leader===p.id)r.collab=null}
function remove(r,p){revoke(r,p);delete r.people[p.id]}
export async function drainCleanup(r,provider){const keep=[];for(let i=0;i<r.cleanup.length;i+=4){const batch=r.cleanup.slice(i,i+4);const result=await Promise.allSettled(batch.map(s=>forceClose(provider,s)));for(let j=0;j<batch.length;j++)if(result[j].status==='rejected')keep.push(batch[j])}r.cleanup=keep}
export async function expire(r,now,provider,cleanup=true){if(!r)return false;const before=Object.keys(r.people).length,hadCollab=!!r.collab;const host=r.people[r.host];if(!host||gone(host,true,now)){for(const p of Object.values(r.people))remove(r,p);r.closed=true}else for(const p of Object.values(r.people))if(gone(p,p===host,now))remove(r,p);if(r.collab&&(!r.people[r.collab.leader]||now-r.collab.last>LEASE))r.collab=null;if(cleanup)await drainCleanup(r,provider);return before!==Object.keys(r.people).length||hadCollab!==!!r.collab}
export function createRoom(d,room,now){const p=participant(d.name,true,now,d.media!==false);return {rid:room,host:p.id,title:short(d.title,60)||'Koring 회의',locked:false,people:{[p.id]:p},collab:null,rev:0,closed:false,cleanup:[],groups:[],assignments:{},breakouts:false,generation:0,policy:{chat:true,share:true},boards:{}}}
export async function pinDigest(room,pin){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(room+':'+pin))),b=>b.toString(16).padStart(2,'0')).join('')}
function joinResult(r,p,attached=false){return {limit:LIMIT,pinRequired:!!r.pinHash,room:r.rid,id:p.id,token:p.token,host:p.id===r.host,title:r.title,iceServers,attached,name:p.name}}
export async function handle(r,op,d,provider,now=Date.now()){
 if(!r||r.closed)fail('회의실이 없거나 종료되었습니다.',404);
 if(op==='create_result')return joinResult(r,r.people[r.host]);
 if(op==='plan_live')return {live:true};
 if(op==='join'){if(r.pinHash&&!(typeof d.pin==='string'&&/^\d{6,12}$/.test(d.pin)&&equal(await pinDigest(r.rid,d.pin),r.pinHash)))fail('회의 입장 비밀번호 확인',403);if(r.locked)fail('회의실 잠김',403);if(count(r)>=LIMIT)fail('최대 20명',409);if(Object.keys(r.people).length>=40)fail('대기 인원 초과',429);const p=participant(d.name,false,now,d.media!==false);r.people[p.id]=p;return joinResult(r,p)}
 if(op==='media_resume'){const p=Object.values(r.people).find(m=>m.ticket&&m.ticket.expires>=now&&equal(m.ticket.value,d.ticket));if(!p||!p.approved||p.media)fail('연결 코드 만료',403);p.ticket=null;p.media=true;p.last=now;return joinResult(r,p,true)}
 const p=auth(r,d);p.last=now;p.away=op==='media_detach'&&d.away===true?now:0;const host=p.id===r.host;
 r.groups??=[];r.assignments??={};r.policy??={chat:true,share:true};r.boards??={};r.generation??=0;
 if(op==='poll'||op==='collab_poll'){let messages=[];if(op==='poll'){if(Number.isInteger(d.ack)){p.queue=p.queue.filter(m=>m.seq>d.ack);messages=[...p.queue]}else messages=p.queue.splice(0)}return {limit:LIMIT,approved:p.approved,host,locked:r.locked,title:r.title,people:p.approved?Object.values(r.people).filter(x=>x.approved&&sameZone(x,p)).map(visible):[],allPeople:host?Object.values(r.people).filter(x=>x.approved).map(x=>({id:x.id,name:x.name,zone:zone(x)})):[],groups:r.groups,assignments:host?r.assignments:{},breakouts:!!r.breakouts,generation:r.generation,mediaPaused:!!r.mediaPaused,zone:zone(p),policy:r.policy,board:p.approved?(r.boards[zone(p)]||{revision:0,strokes:[]}):null,pending:host?Object.values(r.people).filter(x=>!x.approved).map(visible):[],messages,collab:p.approved?snapshot(r,p):null,control:p.approved?controlView(r,p,now):null}}
 if(op==='leave'){if(host){for(const q of Object.values(r.people))remove(r,q);r.closed=true}else remove(r,p);await drainCleanup(r,provider);return {ok:true}}
 if(op==='allow_many'){if(!host)fail('방장 권한 필요',403);if(!Array.isArray(d.targets)||d.targets.length>LIMIT||new Set(d.targets).size!==d.targets.length||d.targets.some(id=>!validId(id)||!r.people[id]))fail('대기자 확인');const targets=d.targets.map(id=>r.people[id]).filter(q=>!q.approved);if(count(r)+targets.length>LIMIT)fail('회의 정원 초과',409);for(const q of targets)q.approved=true;return {ok:true,count:targets.length}}
 if(['allow','reject','kick','lock'].includes(op)){if(!host)fail('방장 권한 필요',403);if(op==='lock'){r.locked=d.locked===true;return {ok:true}}const q=validId(d.target)&&r.people[d.target];if(!q||q===p)fail('대상 없음',404);if(op==='allow'){if(!q.approved&&count(r)>=LIMIT)fail('최대 20명',409);q.approved=true}else{remove(r,q);await drainCleanup(r,provider)}return {ok:true}}
 ensureApproved(p);
 if(op==='profile'){p.name=short(d.name,40)||p.name;return {ok:true}}
 if(op==='media_state'){p.mic=d.mic===true;p.camera=d.camera===true;return {ok:true}}
 if(op==='policy'){if(!host)fail('방장 권한 필요',403);for(const key of ['chat','share'])if(typeof d[key]==='boolean')r.policy[key]=d[key];return {ok:true}}
 if(op==='mute_request'){if(!host)fail('방장 권한 필요',403);for(const q of Object.values(r.people))if(q!==p&&q.approved&&(!d.target||q.id===d.target)){enqueue(q,{from:p.id,name:p.name,kind:'mute_request',payload:null});if(q.queue.length>100)q.queue.shift()}return {ok:true}}
 if(op==='breakout_config'){
  if(!host)fail('방장 권한 필요',403);if(r.breakouts)fail('소회의실 종료 후 변경하세요.',409);
  if(!Array.isArray(d.groups)||d.groups.length>5)fail('최대 5개 소회의실');
  const groups=d.groups.map(g=>({id:short(g.id,24),name:short(g.name,40)}));
  if(groups.some(g=>!/^g[a-z0-9]+$/.test(g.id)||!g.name)||new Set(groups.map(g=>g.id)).size!==groups.length)fail('소회의실 이름 확인');
  r.groups=groups;r.assignments={};r.boards={main:r.boards.main||{revision:0,strokes:[]}};for(const q of Object.values(r.people)){const id=d.assignments?.[q.id];if(q.approved&&groups.some(g=>g.id===id))r.assignments[q.id]=id}return {ok:true}
 }
 if(op==='breakout_start'||op==='breakout_stop'){
  if(!host)fail('방장 권한 필요',403);const active=op==='breakout_start';if(active&&!r.groups.length)fail('소회의실을 추가하세요');
  // Close all old provider tracks before moving anyone, even when a previous close failed.
  r.mediaPaused=true;r.generation++;for(const q of Object.values(r.people)){const enabled=q.media;revoke(r,q);q.media=enabled;q.queue=[]}r.collab=null;
  await drainCleanup(r,provider);if(r.cleanup.length)fail('기존 미디어 종료 확인 중입니다. 다시 시도하세요.',503);
  r.breakouts=active;for(const q of Object.values(r.people))q.zone=active?(r.assignments[q.id]||'main'):'main';r.mediaPaused=false;return {ok:true}
 }
 if(op==='board'){
  if(!host&&!r.policy.share)fail('공유 권한이 제한되었습니다.',403);
  const key=zone(p),b=r.boards[key]??={revision:0,strokes:[]};
  if(d.clear===true){if(!host)fail('방장만 보드를 지울 수 있습니다.',403);b.strokes=[]}
  else{const t=d.stroke;if(!t||![t.x,t.y,t.x2,t.y2].every(coord)||!['#14253b','#206dcb','#c53b50','#138579','#e1a12b'].includes(t.color))fail('잘못된 보드 좌표');b.strokes.push({x:t.x,y:t.y,x2:t.x2,y2:t.y2,color:t.color});if(b.strokes.length>100)b.strokes.shift()}b.revision++;return {ok:true}
 }
 if(op==='control_request'){const q=validId(d.target)&&r.people[d.target];if(!q||q===p||!sameZone(q,p)||!presentsPhone(q))fail('앱에서 휴대폰 화면을 공유 중인 참가자만 제어할 수 있습니다.',409);if(r.control)fail('이미 원격 제어가 진행 중입니다.',409);if(r.ask&&now-r.ask.at<=ASK_TTL&&r.ask.from!==p.id)fail('다른 참가자의 제어 요청을 확인하는 중입니다.',409);r.ask={id:random(),from:p.id,target:q.id,at:now};return {ok:true}}
 if(op==='control_answer'){const a=r.ask;if(!a||a.target!==p.id||a.id!==d.ask||now-a.at>ASK_TTL)fail('제어 요청이 만료되었습니다.',409);r.ask=null;const q=r.people[a.from];if(d.accept===true){if(!q?.approved||!sameZone(q,p)||!presentsPhone(p))fail('제어를 시작할 수 없습니다.',409);r.control={controller:a.from,target:p.id,at:now}}else if(q)enqueue(q,{from:p.id,name:p.name,kind:'control_denied',payload:d.reason==='unsupported'?'unsupported':null});return {ok:true}}
 if(op==='control_stop'){const c=r.control,a=r.ask;if(c&&(host||[c.controller,c.target].includes(p.id)))r.control=null;if(a&&(host||[a.from,a.target].includes(p.id)))r.ask=null;return {ok:true}}
 if(op==='media_ticket'){if(p.media)fail('이미 미디어 연결 중',409);const value=r.rid+'.'+random();p.ticket={value,expires:now+45000};return {ticket:value}}
 if(op==='media_detach'){revoke(r,p);p.raised=false;p.queue=[];await drainCleanup(r,provider);return {ok:true}}
 if(op==='hand'||op==='share'){if(op==='share'&&d.sharing&&!host&&!r.policy.share)fail('화면 공유 제한',403);const k=op==='hand'?'raised':'sharing';if(typeof d[k]!=='boolean')fail('잘못된 상태');p[k]=d[k];return {ok:true}}
 if(op==='collab_start'||op==='collab_update'||op==='collab_stop'){
  if(op==='collab_stop'){if(r.collab&&r.collab.leader!==p.id&&!host)fail('공유자 또는 방장만 중지',403);r.collab=null;return {ok:true}}
  if(!host&&!r.policy.share)fail('공유 권한 제한',403);const url=safePage(d.url);if(!url)fail('공개 HTTPS 주소만 허용');if(op==='collab_start'){if(r.collab&&r.collab.leader!==p.id)fail('다른 공유자 진행 중',409);r.collab={leader:p.id,name:p.name,url,x:0,y:0,rev:++r.rev,last:now}}
  else{if(r.collab?.leader!==p.id)fail('공유자 권한 필요',403);if(!coord(d.x)||!coord(d.y))fail('잘못된 위치');if(r.collab.url!==url||Math.abs(r.collab.x-d.x)>.002||Math.abs(r.collab.y-d.y)>.002){Object.assign(r.collab,{url,x:d.x,y:d.y,rev:++r.rev})}r.collab.last=now}
  return {collab:snapshot(r)}
 }
 if(op==='send'){
  let payload=d.payload;if(d.kind==='chat'){if(!host&&!r.policy.chat)fail('채팅 제한',403);if(typeof payload!=='string'||!payload.trim()||payload.length>2000)fail('채팅 길이 초과')}
  else if(d.kind==='reaction'){if(!['👍','👏','❤️','😊','🎉','🙌','😮','👋'].includes(payload))fail('잘못된 리액션')}
  else if(d.kind==='file'){if(!host&&!r.policy.chat)fail('채팅 제한',403);if(!payload||typeof payload.data!=='string'||payload.data.length>10924||!/^[A-Za-z0-9+/]*={0,2}$/.test(payload.data)||payload.data.length%4!==0||Math.floor(payload.data.length*3/4)-(payload.data.endsWith('==')?2:payload.data.endsWith('=')?1:0)>8192||!short(payload.name,100))fail('파일 최대 8KB');payload={name:short(payload.name,100),data:payload.data}}
  else if(d.kind==='youtube'){if(!host&&!r.policy.share)fail('공유 권한 제한',403);if(typeof payload!=='string'||!/^[A-Za-z0-9_-]{11}$/.test(payload))fail('유튜브 영상 ID 확인')}
  else if(d.kind==='pointer'){let q=validId(d.target)&&r.people[d.target];if(!q?.approved||!sameZone(q,p)||!q.sharing||!coord(payload?.x)||!coord(payload?.y))fail('잘못된 포인터');payload={target:q.id,x:payload.x,y:payload.y}}
  else fail('SFU 모드에서는 메시지가 아닌 SDP/ICE 직접 교환을 허용하지 않습니다.',400);
  const privateMessage=['chat','file'].includes(d.kind)&&d.target;
  if(privateMessage){const q=r.people[d.target];if(!q?.approved||!sameZone(q,p)||q===p)fail('같은 소회의실의 참가자만 선택할 수 있습니다.',403)}
  for(const q of Object.values(r.people))if(q.approved&&q!==p&&sameZone(q,p)&&(!privateMessage||q.id===d.target)){enqueue(q,{from:p.id,name:p.name,kind:d.kind,payload,private:!!privateMessage});while(q.queue.length>100||new TextEncoder().encode(JSON.stringify(q.queue)).length>14000)q.queue.shift()}return {ok:true}
 }
 if(!op.startsWith('sfu_'))fail('지원하지 않는 요청',404);
 if(d.generation!==undefined&&d.generation!==r.generation)fail('미디어 세대 변경',409);if(r.mediaPaused)fail('미디어 재연결 대기 중',503);if(!p.media)fail('미디어 참가자가 아닙니다.',403);if(!p.rate||now-p.rate.at>=60000)p.rate={at:now,n:0};if(++p.rate.n>90)fail('SFU 요청 빈도 초과',429);
 const role=d.role;if(!['pub','sub','view','screen'].includes(role))fail('잘못된 연결 종류');if(role==='screen'&&op!=='sfu_reset'&&!host&&!r.policy.share)fail('화면 공유 제한',403);
 if(op==='sfu_new'){
  if(p[role]){if(p[role].tracks.length)r.cleanup.push(p[role]);p[role]=null;await drainCleanup(r,provider)}
  if(r.cleanup.length>=60)fail('이전 미디어 종료를 기다려 주세요.',503);
  const v=checkProvider(await provider('POST','/sessions/new'));if(!validSession(v.sessionId))fail('SFU 세션 오류',502);p[role]=stateSession(v);return {sessionId:v.sessionId}
 }
 const s=p[role];if(!s||s.id!==d.sessionId)fail('본인 세션만 요청 가능',403);
 if(op==='sfu_reset'){r.cleanup.push(s);p[role]=null;if(role==='screen'){p.sharing=false;dropControl(r,p)}await drainCleanup(r,provider);return {ok:true}}
 if(op==='sfu_publish'){
  if(!['pub','screen'].includes(role)||s.pending||!Array.isArray(d.tracks)||d.tracks.length<1||d.tracks.length>2||s.tracks.length+d.tracks.length>(role==='screen'?1:2))fail('발행 트랙 제한');
  const tracks=d.tracks.map(t=>{if(!(role==='screen'?['screen']:['camera','mic']).includes(t.trackName)||!validMid(t.mid)||s.tracks.some(x=>x.name===t.trackName||x.mid===t.mid))fail('잘못된 발행 트랙');return {location:'local',mid:t.mid,trackName:t.trackName}});
  if(new Set(tracks.map(t=>t.trackName)).size!==tracks.length||new Set(tracks.map(t=>t.mid)).size!==tracks.length)fail('중복 트랙');
  // Record requested mids before upstream call so cleanup can revoke even a partially successful call.
  const offer=description(d.sessionDescription,'offer');
  for(const t of s.tracks)t.ready??=s.ready;
  s.tracks.push(...tracks.map(t=>({mid:t.mid,name:t.trackName,ready:false,layers:t.trackName==='camera'&&offer.sdp.includes('a=simulcast:send')&&offer.sdp.includes('a=rid:q send')&&offer.sdp.includes('a=rid:h send')?['q','h']:[]})));s.pending=true;
  const v=checkProvider(await provider('POST','/sessions/'+s.id+'/tracks/new',{sessionDescription:offer,tracks}));
  const result=responseTracks(v,tracks);if(result.some((t,i)=>t.mid!==tracks[i].mid))fail('SFU 발행 mid 불일치',502);
  return {sessionDescription:description(v.sessionDescription,'answer'),tracks:result}
 }
 if(op==='sfu_ready'){if(!['pub','screen'].includes(role)||!s.pending||!s.tracks.length)fail('발행 연결 없음');s.pending=false;s.ready=true;for(const t of s.tracks){t.ready=true;if(t.name==='camera'&&Array.isArray(d.layers))t.layers=(t.layers||[]).filter(rid=>d.layers.includes(rid))}return {ok:true}}
 if(op==='sfu_unsubscribe'){
  if(!['sub','view'].includes(role)||s.pending||!Array.isArray(d.mids)||!d.mids.length||new Set(d.mids).size!==d.mids.length||d.mids.some(mid=>!s.tracks.some(t=>t.mid===mid)))fail('본인 수신 트랙만 종료 가능',403);
  await forceClose(provider,{id:s.id,tracks:s.tracks.filter(t=>d.mids.includes(t.mid))});s.tracks=s.tracks.filter(t=>!d.mids.includes(t.mid));return {ok:true}
 }
 if(op==='sfu_layer'){
  if(!['sub','view'].includes(role)||s.pending||!Array.isArray(d.tracks)||!d.tracks.length||d.tracks.length>VIDEO_LIMIT||new Set(d.tracks.map(t=>t.mid)).size!==d.tracks.length)fail('레이어 변경 요청 확인');
  const tracks=d.tracks.map(t=>{const owned=s.tracks.find(x=>x.mid===t.mid&&x.name==='camera');const q=owned&&Object.values(r.people).find(x=>x.pub?.id===owned.source&&x.approved&&sameZone(x,p));if(!q||!q.pub.tracks.some(x=>x.name==='camera'&&x.layers?.includes(t.rid)))fail('레이어 권한 없음',403);return {mid:t.mid,simulcast:{preferredRid:t.rid,priorityOrdering:'asciibetical',ridNotAvailable:'asciibetical'}}});
  const v=checkProvider(await provider('PUT','/sessions/'+s.id+'/tracks/update',{tracks}));if(!Array.isArray(v.tracks)||v.tracks.length!==tracks.length||tracks.some(t=>!v.tracks.some(x=>x.mid===t.mid&&!x.errorCode&&!x.errorDescription)))fail('화질 변경 실패',502);return {ok:true}
 }
 if(op==='sfu_subscribe'){
  if(!['sub','view'].includes(role)||s.pending||!Array.isArray(d.tracks)||d.tracks.length===0||d.tracks.length>LIMIT-1+VIDEO_LIMIT)fail('수신 연결 제한');
  const allowed=Object.values(r.people).filter(q=>q.approved&&q!==p&&sameZone(q,p)).flatMap(q=>visible(q).publications);
  const tracks=d.tracks.map(t=>{const a=allowed.find(x=>x.sessionId===t.sessionId&&x.trackName===t.trackName);if(!a)fail('같은 방의 승인된 발행만 구독 가능',403);if(role==='view'&&a.trackName==='mic')fail('영상 수신 전용',403);if(a.trackName!=='mic'&&role==='sub'&&p.view)fail('중복 영상 수신 금지',403);if(role==='view'&&p.sub?.tracks.some(x=>x.name!=='mic'))fail('중복 영상 수신 금지',403);
   return {location:'remote',sessionId:a.sessionId,trackName:a.trackName,...(a.layers.includes(t.rid)?{simulcast:{preferredRid:t.rid,priorityOrdering:'asciibetical',ridNotAvailable:'asciibetical'}}:{})}});
  const keys=tracks.map(t=>t.sessionId+':'+t.trackName);if(new Set(keys).size!==tracks.length||tracks.some(t=>s.tracks.some(x=>x.source===t.sessionId&&x.name===t.trackName)))fail('중복 구독');
  if(s.tracks.filter(x=>x.name==='mic').length+tracks.filter(x=>x.trackName==='mic').length>LIMIT-1||s.tracks.filter(x=>x.name!=='mic').length+tracks.filter(x=>x.trackName!=='mic').length>VIDEO_LIMIT)fail('수신 트랙 한도 초과',409);
  s.pending=true;
  const v=checkProvider(await provider('POST','/sessions/'+s.id+'/tracks/new',{tracks}));
  // Retain all returned mids including partial results for cleanup without losing existing subscriptions.
  if(Array.isArray(v.tracks))for(const [i,t] of v.tracks.entries())if(validMid(t.mid)&&!s.tracks.some(x=>x.mid===t.mid))s.tracks.push({mid:t.mid,name:tracks[i]?.trackName||t.trackName||'',source:tracks[i]?.sessionId||''});
  const result=responseTracks(v,tracks);if(new Set(result.map(t=>t.mid)).size!==result.length)fail('중복 수신 mid',502);
  const needsAnswer=!!v.sessionDescription||v.requiresImmediateRenegotiation===true;
  if(!needsAnswer){if(!s.ready)fail('최초 수신에 SDP 필요',502);s.pending=false}
  return {...(needsAnswer?{sessionDescription:description(v.sessionDescription,'offer')}:{}),requiresImmediateRenegotiation:needsAnswer,tracks:result.map((t,i)=>({mid:t.mid,sessionId:tracks[i].sessionId,trackName:tracks[i].trackName}))}
 }
 if(op==='sfu_answer'){if(!['sub','view'].includes(role)||!s.pending||!s.tracks.length)fail('대기 중인 수신 협상 없음');checkProvider(await provider('PUT','/sessions/'+s.id+'/renegotiate',{sessionDescription:description(d.sessionDescription,'answer')}));s.pending=false;s.ready=true;return {ok:true}}
 fail('지원하지 않는 SFU 요청',404)
}
