// Room + SFU authorization. No provider secrets or SDP persisted.
export const LIMIT=6, TIMEOUT=75000, LEASE=18000;
export class ApiError extends Error{constructor(message,status=400){super(message);this.status=status}}
const fail=(m,s)=>{throw new ApiError(m,s)};
export const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(24)),b=>b.toString(16).padStart(2,'0')).join('');
const equal=(a,b)=>{if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let v=0;for(let i=0;i<a.length;i++)v|=a.charCodeAt(i)^b.charCodeAt(i);return v===0};
const short=(v,n)=>typeof v==='string'?v.trim().slice(0,n):'';
export const validId=v=>typeof v==='string'&&/^[a-f0-9]{48}$/.test(v);
const validSession=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(v);
const validMid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,32}$/.test(v);
const coord=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1;
const iceServers=[{urls:'stun:stun.cloudflare.com:3478'}];
export function safePage(raw){if(typeof raw!=='string'||raw.length>1800||/[\x00-\x20\x7f\\]/.test(raw))return null;try{const u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||!u.hostname.includes('.')||u.hostname.endsWith('.local')||u.hostname.endsWith('.internal')||u.hostname.endsWith('.localhost')||/^[\d.]+$/.test(u.hostname)||u.hostname.includes(':'))return null;return u.href}catch{return null}}
function description(d,type){if(!d||d.type!==type||typeof d.sdp!=='string'||d.sdp.length>90000||!d.sdp.startsWith('v=0'))fail('잘못된 SDP');return {type,sdp:d.sdp}}
function participant(name,approved,now,media){return {id:random(),token:random(),name:short(name,40)||'참가자',approved,last:now,media,sharing:false,raised:false,queue:[],pub:null,sub:null,ticket:null}}
function count(r){return Object.values(r.people).filter(x=>x.approved).length}
function visible(p){return {id:p.id,name:p.name,sharing:p.sharing,raised:p.raised,media:p.media,publications:p.pub?.ready?p.pub.tracks.map(x=>({sessionId:p.pub.id,trackName:x.name,kind:x.name==='mic'?'audio':'video'})):[]}}
function snapshot(r){if(!r.collab)return null;let {last,...v}=r.collab;return v}
function auth(r,d){let p=validId(d.id)&&r.people[d.id];if(!p||!equal(p.token,d.token))fail('인증 실패',403);return p}
function ensureApproved(p){if(!p.approved)fail('방장 승인 필요',403)}
function stateSession(q){return {id:q.sessionId,tracks:[],ready:false,pending:false}}
function responseTracks(v,expected){if(!Array.isArray(v.tracks)||v.tracks.length!==expected.length)fail('SFU 트랙 결과 불일치',502);return v.tracks.map((t,i)=>{if(t.errorCode||t.errorDescription||!validMid(t.mid)||t.trackName&&t.trackName!==expected[i].trackName||t.sessionId&&expected[i].sessionId&&t.sessionId!==expected[i].sessionId)fail('SFU 트랙 처리 실패',502);return t})}
function checkProvider(x){if(!x||typeof x!=='object'||x.errorCode||x.errorDescription)fail('SFU 요청 실패',502);return x}
async function forceClose(provider,s){if(!s?.tracks?.length)return;const r=checkProvider(await provider('PUT','/sessions/'+s.id+'/tracks/close',{tracks:s.tracks.map(x=>({mid:x.mid})),force:true}));if(!Array.isArray(r.tracks)||r.tracks.length!==s.tracks.length||r.tracks.some(x=>x.errorCode||x.errorDescription))fail('SFU 종료 확인 실패',502)}
function revoke(r,p){for(const key of ['pub','sub']){if(p[key]?.tracks?.length)r.cleanup.push(p[key]);p[key]=null}p.media=false;p.sharing=false;p.ticket=null;if(r.collab?.leader===p.id)r.collab=null}
function remove(r,p){revoke(r,p);delete r.people[p.id]}
export async function drainCleanup(r,provider){const keep=[];for(const s of r.cleanup){try{await forceClose(provider,s)}catch{keep.push(s)}}r.cleanup=keep}
export async function expire(r,now,provider){if(!r)return;const host=r.people[r.host];if(!host||now-host.last>TIMEOUT){for(const p of Object.values(r.people))remove(r,p);r.closed=true}else for(const p of Object.values(r.people))if(now-p.last>TIMEOUT)remove(r,p);if(r.collab&&(!r.people[r.collab.leader]||now-r.collab.last>LEASE))r.collab=null;await drainCleanup(r,provider)}
export function createRoom(d,room,now){const p=participant(d.name,true,now,d.media!==false);return {rid:room,host:p.id,title:short(d.title,60)||'Koring 회의',locked:false,people:{[p.id]:p},collab:null,rev:0,closed:false,cleanup:[]}}
function joinResult(r,p,attached=false){return {room:r.rid,id:p.id,token:p.token,host:p.id===r.host,title:r.title,iceServers,attached,name:p.name}}
export async function handle(r,op,d,provider,now=Date.now()){
 if(!r||r.closed)fail('회의실이 없거나 종료되었습니다.',404);
 if(op==='create_result')return joinResult(r,r.people[r.host]);
 if(op==='plan_live')return {live:true};
 if(op==='join'){if(r.locked)fail('회의실 잠김',403);if(count(r)>=LIMIT)fail('최대 6명',409);if(Object.keys(r.people).length>=18)fail('대기 인원 초과',429);const p=participant(d.name,false,now,d.media!==false);r.people[p.id]=p;return joinResult(r,p)}
 if(op==='media_resume'){const p=Object.values(r.people).find(m=>m.ticket&&m.ticket.expires>=now&&equal(m.ticket.value,d.ticket));if(!p||!p.approved||p.media)fail('연결 코드 만료',403);p.ticket=null;p.media=true;p.last=now;return joinResult(r,p,true)}
 const p=auth(r,d);p.last=now;const host=p.id===r.host;
 if(op==='poll'||op==='collab_poll'){const messages=op==='poll'?p.queue.splice(0):[];return {approved:p.approved,host,locked:r.locked,title:r.title,people:p.approved?Object.values(r.people).filter(x=>x.approved).map(visible):[],pending:host?Object.values(r.people).filter(x=>!x.approved).map(visible):[],messages,collab:p.approved?snapshot(r):null}}
 if(op==='leave'){if(host){for(const q of Object.values(r.people))remove(r,q);r.closed=true}else remove(r,p);await drainCleanup(r,provider);return {ok:true}}
 if(['allow','reject','kick','lock'].includes(op)){if(!host)fail('방장 권한 필요',403);if(op==='lock'){r.locked=d.locked===true;return {ok:true}}const q=validId(d.target)&&r.people[d.target];if(!q||q===p)fail('대상 없음',404);if(op==='allow'){if(!q.approved&&count(r)>=LIMIT)fail('최대 6명',409);q.approved=true}else{remove(r,q);await drainCleanup(r,provider)}return {ok:true}}
 ensureApproved(p);
 if(op==='media_ticket'){if(p.media)fail('이미 미디어 연결 중',409);const value=r.rid+'.'+random();p.ticket={value,expires:now+45000};return {ticket:value}}
 if(op==='media_detach'){revoke(r,p);p.raised=false;p.queue=[];await drainCleanup(r,provider);return {ok:true}}
 if(op==='hand'||op==='share'){const k=op==='hand'?'raised':'sharing';if(typeof d[k]!=='boolean')fail('잘못된 상태');p[k]=d[k];return {ok:true}}
 if(op==='collab_start'||op==='collab_update'||op==='collab_stop'){
  if(op==='collab_stop'){if(r.collab&&r.collab.leader!==p.id&&!host)fail('공유자 또는 방장만 중지',403);r.collab=null;return {ok:true}}
  const url=safePage(d.url);if(!url)fail('공개 HTTPS 주소만 허용');if(op==='collab_start'){if(r.collab&&r.collab.leader!==p.id)fail('다른 공유자 진행 중',409);r.collab={leader:p.id,name:p.name,url,x:0,y:0,rev:++r.rev,last:now}}
  else{if(r.collab?.leader!==p.id)fail('공유자 권한 필요',403);if(!coord(d.x)||!coord(d.y))fail('잘못된 위치');if(r.collab.url!==url||Math.abs(r.collab.x-d.x)>.002||Math.abs(r.collab.y-d.y)>.002){Object.assign(r.collab,{url,x:d.x,y:d.y,rev:++r.rev})}r.collab.last=now}
  return {collab:snapshot(r)}
 }
 if(op==='send'){
  let payload=d.payload;if(d.kind==='chat'){if(typeof payload!=='string'||!payload.trim()||payload.length>2000)fail('채팅 길이 초과')}
  else if(d.kind==='pointer'){let q=validId(d.target)&&r.people[d.target];if(!q?.approved||!q.sharing||!coord(payload?.x)||!coord(payload?.y))fail('잘못된 포인터');payload={target:q.id,x:payload.x,y:payload.y}}
  else fail('SFU 모드에서는 메시지가 아닌 SDP/ICE 직접 교환을 허용하지 않습니다.',400);
  for(const q of Object.values(r.people))if(q.approved&&q!==p){if(q.queue.length>=100)q.queue.shift();q.queue.push({from:p.id,name:p.name,kind:d.kind,payload})}return {ok:true}
 }
 if(!op.startsWith('sfu_'))fail('지원하지 않는 요청',404);
 if(!p.media)fail('미디어 참가자가 아닙니다.',403);if(!p.rate||now-p.rate.at>=60000)p.rate={at:now,n:0};if(++p.rate.n>40)fail('SFU 요청 빈도 초과',429);
 const role=d.role;if(!['pub','sub'].includes(role))fail('잘못된 연결 종류');
 if(op==='sfu_new'){
  if(p[role]){r.cleanup.push(p[role]);p[role]=null;await drainCleanup(r,provider)}
  if(r.cleanup.length>=20)fail('이전 미디어 종료를 기다려 주세요.',503);
  const v=checkProvider(await provider('POST','/sessions/new'));if(!validSession(v.sessionId))fail('SFU 세션 오류',502);p[role]=stateSession(v);return {sessionId:v.sessionId}
 }
 const s=p[role];if(!s||s.id!==d.sessionId)fail('본인 세션만 요청 가능',403);
 if(op==='sfu_reset'){r.cleanup.push(s);p[role]=null;await drainCleanup(r,provider);return {ok:true}}
 if(op==='sfu_publish'){
  if(role!=='pub'||s.pending||!Array.isArray(d.tracks)||d.tracks.length<1||d.tracks.length>2||s.tracks.length+d.tracks.length>2)fail('발행 트랙 제한');
  const tracks=d.tracks.map(t=>{if(!['camera','mic'].includes(t.trackName)||!validMid(t.mid)||s.tracks.some(x=>x.name===t.trackName||x.mid===t.mid))fail('잘못된 발행 트랙');return {location:'local',mid:t.mid,trackName:t.trackName}});
  if(new Set(tracks.map(t=>t.trackName)).size!==tracks.length||new Set(tracks.map(t=>t.mid)).size!==tracks.length)fail('중복 트랙');
  // Record requested mids before upstream call so cleanup can revoke even a partially successful call.
  s.tracks.push(...tracks.map(t=>({mid:t.mid,name:t.trackName})));s.pending=true;s.ready=false;
  const v=checkProvider(await provider('POST','/sessions/'+s.id+'/tracks/new',{sessionDescription:description(d.sessionDescription,'offer'),tracks}));
  const result=responseTracks(v,tracks);if(result.some((t,i)=>t.mid!==tracks[i].mid))fail('SFU 발행 mid 불일치',502);
  return {sessionDescription:description(v.sessionDescription,'answer'),tracks:result}
 }
 if(op==='sfu_ready'){if(role!=='pub'||!s.pending||!s.tracks.length)fail('발행 연결 없음');s.pending=false;s.ready=true;return {ok:true}}
 if(op==='sfu_subscribe'){
  if(role!=='sub'||s.pending||s.tracks.length||!Array.isArray(d.tracks)||d.tracks.length===0||d.tracks.length>10)fail('수신 연결 제한');
  const allowed=Object.values(r.people).filter(q=>q.approved&&q!==p&&q.pub?.ready).flatMap(q=>q.pub.tracks.map(t=>({sessionId:q.pub.id,trackName:t.name,owner:q.id})));
  const tracks=d.tracks.map(t=>{const a=allowed.find(x=>x.sessionId===t.sessionId&&x.trackName===t.trackName);if(!a)fail('같은 방의 승인된 발행만 구독 가능',403);return {location:'remote',sessionId:a.sessionId,trackName:a.trackName}});
  if(new Set(tracks.map(t=>t.sessionId+':'+t.trackName)).size!==tracks.length)fail('중복 구독');s.pending=true;
  const v=checkProvider(await provider('POST','/sessions/'+s.id+'/tracks/new',{tracks}));
  // Keep every returned receiving mid, even on partial success, for forced cleanup.
  if(Array.isArray(v.tracks))s.tracks=v.tracks.filter(t=>validMid(t.mid)).map(t=>({mid:t.mid,name:t.trackName||''}));
  const result=responseTracks(v,tracks);return {sessionDescription:description(v.sessionDescription,'offer'),requiresImmediateRenegotiation:true,tracks:result.map((t,i)=>({mid:t.mid,sessionId:tracks[i].sessionId,trackName:tracks[i].trackName}))}
 }
 if(op==='sfu_answer'){if(role!=='sub'||!s.pending||!s.tracks.length)fail('대기 중인 수신 협상 없음');checkProvider(await provider('PUT','/sessions/'+s.id+'/renegotiate',{sessionDescription:description(d.sessionDescription,'answer')}));s.pending=false;s.ready=true;return {ok:true}}
 fail('지원하지 않는 SFU 요청',404)
}
