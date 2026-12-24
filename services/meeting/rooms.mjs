import {randomBytes,createHmac} from 'node:crypto';
const id=()=>randomBytes(12).toString('hex');
const fail=(status,message)=>{const e=Error(message);e.status=status;throw e};
const label=(x,n)=>typeof x==='string'&&x.trim()&&x.trim().length<=n?x.trim():fail(400,'입력값을 확인하세요.');
const LIMIT=6,WAIT_LIMIT=12,TTL=25000,ROOM_TTL=4*3600000;
const identity=s=>s.role==='admin'?'admin':'employee:'+s.employee;
export class Meetings{
 constructor({db,authorize,sessionFor,audit,env={},sfu=null,now=()=>Date.now()}){
  Object.assign(this,{db,authorize,sessionFor,audit,now,sfu});this.live=new Map();this.lastSweep=-Infinity;
  db.exec(`CREATE TABLE IF NOT EXISTS meetings(id TEXT PRIMARY KEY,title TEXT NOT NULL,channel TEXT NOT NULL,owner TEXT NOT NULL,owner_name TEXT NOT NULL,lobby INTEGER NOT NULL,locked INTEGER NOT NULL DEFAULT 0,created INTEGER NOT NULL,expires INTEGER NOT NULL,ended INTEGER);`);
  const cols=db.prepare('PRAGMA table_info(meetings)').all().map(x=>x.name);if(!cols.includes('mode'))db.exec("ALTER TABLE meetings ADD COLUMN mode TEXT NOT NULL DEFAULT 'mesh'");if(!cols.includes('external'))db.exec('ALTER TABLE meetings ADD COLUMN external INTEGER NOT NULL DEFAULT 0');
  // Meetings are live sessions, not resumed after a process restart or promotion.
  db.prepare('UPDATE meetings SET ended=? WHERE ended IS NULL').run(now());
  const urls=(env.MEETING_TURN_URLS||'').split(',').map(x=>x.trim()).filter(Boolean);
  this.turnSecret=env.MEETING_TURN_SECRET||'';if(urls.length>4||urls.some(x=>!/^turns?:[a-zA-Z0-9.\-:\[\]]+(?:\?transport=(udp|tcp))?$/.test(x))||(urls.length&&this.turnSecret.length<32))throw Error('Invalid meeting TURN configuration');
  this.turnUrls=urls;
 }
 entitled(s,channel){return !!s&&(!s.external||this.sfu?.external)&&['employee','admin'].includes(s.role)&&this.authorize(s,channel)}
 roomAllowed(s,r){return !!r&&this.entitled(s,r.channel)&&(!s.external||r.external===1)&&(!this.enterprise||this.enterprise.canAccess(s,r))}
 capacity(r){return r.mode==='sfu'?this.sfu?.capacity||LIMIT:LIMIT}
 row(id){return this.db.prepare('SELECT * FROM meetings WHERE id=?').get(id)}
 publicRoom(r,s){const rt=this.live.get(r.id);return {id:r.id,code:parseInt(r.id.slice(0,9),16).toString().padStart(11,'0'),title:r.title,channel:r.channel,host:r.owner_name,created:r.created,expires:r.expires,ended:r.ended,locked:!!r.locked,lobby:!!r.lobby,hostControl:identity(s)===r.owner||s.role==='admin',participants:rt?[...rt.members.values()].filter(m=>m.admitted).length:0,capacity:this.capacity(r),mode:r.mode,external:!!r.external,parent:this.enterprise?.parent(r.id)||null}}
 ice(m){if(!this.turnUrls.length)return [];const username=Math.floor((this.now()+ROOM_TTL+60000)/1000)+':'+m.id;return [{urls:this.turnUrls,username,credential:createHmac('sha1',this.turnSecret).update(username).digest('base64')}]}
 sweep(){
  const t=this.now();this.lastSweep=t;
  for(const [rid,rt] of this.live){const r=this.row(rid);if(!r||r.ended||r.expires<=t){this.endRoom(rid);continue}
   for(const [mid,m] of rt.members){const s=this.sessionFor(m.session);if(m.last+TTL<t||!this.roomAllowed(s,r)||identity(s)!==m.identity){this.enterprise?.departed(m);rt.members.delete(mid);if(r.mode==='sfu')this.sfu?.remove(rid,mid)}}
  }
 }
 revokeSession(key){if(!key)return;for(const [rid,rt] of this.live){const r=this.row(rid);for(const [mid,m] of rt.members){if(m.session!==key)continue;this.enterprise?.departed(m);rt.members.delete(mid);if(r?.mode==='sfu')this.sfu?.remove(rid,mid)}}}
 endRoom(rid){this.db.prepare('UPDATE meetings SET ended=? WHERE id=? AND ended IS NULL').run(this.now(),rid);this.live.delete(rid);this.enterprise?.onEnd(rid);if(this.row(rid)?.mode==='sfu')return this.sfu?.end(rid)}
 list(s){this.sweep();return this.db.prepare('SELECT * FROM meetings ORDER BY ended IS NOT NULL, created DESC LIMIT 300').all().filter(r=>this.roomAllowed(s,r)).map(r=>this.publicRoom(r,s))}
 async create(s,b,internal=null){
  this.sweep();if(this.live.size>=20)fail(409,'동시 회의방 한도');
  if(s.external||!this.entitled(s,b.channel))fail(403,'회의 채널 권한 없음');
  const mode=b.mode==='sfu'?'sfu':'mesh';if(mode==='sfu'&&!this.sfu?.enabled)fail(503,'SFU 서버 미설정');if(b.external===true&&(mode!=='sfu'||!this.sfu?.external||!this.db.prepare('SELECT external FROM channels WHERE id=?').get(b.channel)?.external))fail(403,'외부 회의 미승인');
  const r={id:id(),mode,external:b.external===true?1:0,title:label(b.title,100),channel:b.channel,owner:internal?.parent.owner||identity(s),owner_name:internal?.parent.owner_name||s.employeeRecord?.name||'관리자',lobby:b.external===true||b.lobby!==false?1:0,created:this.now()};
  this.db.prepare('INSERT INTO meetings(id,title,channel,owner,owner_name,lobby,created,expires,mode,external) VALUES (?,?,?,?,?,?,?,?,?,?)').run(r.id,r.title,r.channel,r.owner,r.owner_name,r.lobby,r.created,internal?Math.min(r.created+ROOM_TTL,internal.parent.expires):r.created+ROOM_TTL,r.mode,r.external);
  if(internal)this.enterprise.registerChild(r.id,internal.parent.id,internal.actors);
  this.live.set(r.id,{members:new Map(),blocked:new Set(),chat:[],chatSeq:0});if(mode==='sfu'){try{await this.sfu.create(r.id)}catch{this.endRoom(r.id);fail(503,'SFU 연결 실패')}}await this.audit('meeting:create:'+r.id);return this.publicRoom(this.row(r.id),s)
 }
 room(s,rid){if(this.now()-this.lastSweep>=500)this.sweep();const r=this.row(rid);if(!r||!this.roomAllowed(s,r))fail(404,'회의방 없음 또는 접근 권한 없음');if(r.ended||!this.live.has(rid))fail(410,'회의가 종료되었습니다.');if(r.expires<=this.now()){this.endRoom(rid);fail(410,'회의가 종료되었습니다.');}return [r,this.live.get(rid)]}
 member(s,sessionKey,rid,mid){const [r,rt]=this.room(s,rid),m=rt.members.get(mid);if(!m||m.last+TTL<this.now()||m.session!==sessionKey||m.identity!==identity(s))fail(410,'회의 연결이 종료되었습니다.');m.last=this.now();return [r,rt,m]}
 isHost(r,s){return s.role==='admin'||identity(s)===r.owner}
 async join(s,sessionKey,rid){
  this.sweep();const [r,rt]=this.room(s,rid),who=identity(s),host=this.isHost(r,s);
  if(rt.blocked.has(who)&&!host)fail(403,'회의 입장이 제한되었습니다.');
  for(const m of rt.members.values())if(m.session===sessionKey){m.last=this.now();return {member:m.id,admitted:m.admitted}}
  if([...rt.members.values()].some(m=>m.identity===who))fail(409,'동일 계정이 이미 입장했습니다.');
  if(r.locked&&!host)fail(403,'회의가 잠겨 있습니다.');
  this.enterprise?.checkJoin(s,r);
  const admitted=host||!r.lobby||!!this.enterprise?.mayReturn(s,r);
  if(admitted&&[...rt.members.values()].filter(x=>x.admitted).length>=this.capacity(r))fail(409,'회의 참가 인원 한도');
  if(!admitted&&[...rt.members.values()].filter(x=>!x.admitted).length>=(r.mode==='sfu'?100:WAIT_LIMIT))fail(409,'대기실 한도');
  const m={id:id(),session:sessionKey,identity:who,name:s.employeeRecord?.name||'관리자',host,admitted,site:s.employeeRecord?.site||'미지정',department:s.employeeRecord?.department||'미지정',last:this.now(),seq:0,ack:0,events:[],rate:[],chatRate:[],reactionRate:[],reaction:null,audioGroup:'',audioConnected:false,hostMuted:false,state:{mic:false,cam:false,hand:false,share:false}};
  rt.members.set(m.id,m);if(admitted)this.enterprise?.admit(r,m);await this.audit('meeting:join:'+r.id);return {member:m.id,admitted}
 }
 roster(rt,admitted){return [...rt.members.values()].filter(m=>m.admitted===admitted).map(m=>({id:m.id,name:m.name,host:m.host,audioConnected:m.audioConnected,hostMuted:m.hostMuted,reaction:m.reaction&&m.reaction.until>this.now()?m.reaction:null,...m.state}))}
 // Admission control must remain responsive even while the media transport is negotiating.
 // Read-only with respect to the signaling queue/cursor; the member heartbeat is renewed.
 admission(s,key,rid,mid){
  const [r,rt,m]=this.member(s,key,rid,mid);
  if(!m.admitted||!this.isHost(r,s))fail(403,'회의 주최자 권한 필요');
  return {room:{id:r.id,hostControl:true},admitted:true,waiting:this.roster(rt,false)};
 }
 poll(s,key,rid,mid,since=0){
  const [r,rt,m]=this.member(s,key,rid,mid);if(!Number.isSafeInteger(since)||since<0||since>m.seq||since<m.ack)fail(409,'신호 순서 오류');
  m.ack=since;m.events=m.events.filter(x=>x.seq>since);
  const result={room:this.publicRoom(r,s),self:m.id,admitted:m.admitted,audio:{connected:m.audioConnected,group:m.audioGroup,hostMuted:m.hostMuted}};
  if(!m.admitted)return result;
  if(!m.ice)m.ice=this.ice(m);
  return {...result,peers:this.roster(rt,true),waiting:this.isHost(r,s)?this.roster(rt,false):[],events:m.events,chat:rt.chat,ice:m.ice,enterprise:this.enterprise?.view(r,m,s)}
 }
 limit(list,max,window){const t=this.now();while(list.length&&list[0]<=t-window)list.shift();if(list.length>=max)fail(429,'요청이 너무 많습니다.');list.push(t)}
 async credential(s,key,rid,b){const [r,rt,m]=this.member(s,key,rid,b.member);if(!m.admitted||r.mode!=='sfu'||!this.sfu?.enabled)fail(403,'SFU 승인 필요');this.limit(m.rate,8,60000);return this.sfu.credential(r,m)}
 signal(s,key,rid,b){
  const [r,rt,m]=this.member(s,key,rid,b.member);if(!m.admitted||r.mode==='sfu')fail(403,'P2P 신호 전송 불가');this.limit(m.rate,180,30000);
  const to=rt.members.get(b.to);if(!to||!to.admitted||to.id===m.id)fail(404,'대상 참가자 없음');
  let payload;
  if(b.kind==='offer'||b.kind==='answer'){if(typeof b.sdp!=='string'||b.sdp.length>48000||!b.sdp.startsWith('v=0'))fail(400,'잘못된 세션 설명');payload={sdp:b.sdp}}
  else if(b.kind==='ice'){const c=b.candidate;if(!c||typeof c.candidate!=='string'||c.candidate.length>4096||!(c.sdpMid===null||c.sdpMid===undefined||typeof c.sdpMid==='string'&&c.sdpMid.length<=32)||!(c.sdpMLineIndex===null||c.sdpMLineIndex===undefined||Number.isInteger(c.sdpMLineIndex)&&c.sdpMLineIndex>=0&&c.sdpMLineIndex<16))fail(400,'잘못된 ICE');payload={candidate:{candidate:c.candidate,sdpMid:c.sdpMid??null,sdpMLineIndex:c.sdpMLineIndex??null}}}
  else fail(400,'지원하지 않는 신호');
  // Bound queued private signaling. A slow recipient reconnects rather than leaking/growing unbounded.
  if(to.events.length>=160||to.events.reduce((n,x)=>n+JSON.stringify(x).length,0)>512000){this.enterprise?.departed(to);rt.members.delete(to.id);fail(409,'상대 연결 만료');}
  to.events.push({seq:++to.seq,from:m.id,kind:b.kind,...payload});return {ok:true}
 }
 chat(s,key,rid,b){const [,rt,m]=this.member(s,key,rid,b.member);if(!m.admitted)fail(403,'입장 승인 필요');this.limit(m.chatRate,20,60000);rt.chat.push({id:++rt.chatSeq,from:m.name,text:label(b.text,500),at:this.now()});if(rt.chat.length>100)rt.chat.shift();return {ok:true}}
 reaction(s,key,rid,b){const [,rt,m]=this.member(s,key,rid,b.member);if(!m.admitted)fail(403,'입장 승인 필요');if(!['like','clap','heart','laugh','yes'].includes(b.kind))fail(400,'지원하지 않는 반응');this.limit(m.reactionRate,8,10000);m.reaction={kind:b.kind,until:this.now()+5000};return {ok:true}}
 async audio(s,key,rid,b){
  const [r,rt,m]=this.member(s,key,rid,b.member);if(!m.admitted)fail(403,'입장 승인 필요');if(typeof b.connected!=='boolean')fail(400,'오디오 상태 오류');
  const group=typeof b.group==='string'?b.group.trim().toUpperCase():'';if(group&&!/^[A-Z0-9가-힣_-]{1,32}$/.test(group))fail(400,'회의실 코드: 한글·영문·숫자·_- 32자 이내');
  if(b.connected&&group&&[...rt.members.values()].some(x=>x.id!==m.id&&x.admitted&&x.audioConnected&&x.audioGroup===group))fail(409,'같은 회의실 코드에 이미 오디오 단말이 있습니다. 영상 전용으로 참여하세요.');
  const old=m.audioConnected;m.audioConnected=b.connected;m.audioGroup=group;if(!m.audioConnected)m.state.mic=false;
  if(r.mode==='sfu'&&this.sfu?.audioPermission&&old!==m.audioConnected){try{await this.sfu.audioPermission(rid,m.id,m.audioConnected&&!m.hostMuted)}catch{if(b.connected){m.audioConnected=false;m.state.mic=false;fail(503,'SFU 오디오 권한 연결 실패')} /* disconnect locally immediately; reconcile retries server-side */}}
  return {connected:m.audioConnected,group:m.audioGroup,hostMuted:m.hostMuted}
 }
 state(s,key,rid,b){const [,rt,m]=this.member(s,key,rid,b.member);if(!m.admitted)fail(403,'입장 승인 필요');if(typeof b.mic==='boolean')m.state.mic=b.mic&&m.audioConnected&&!m.hostMuted;for(const k of ['cam','hand','share'])if(typeof b[k]==='boolean')m.state[k]=b[k];return {ok:true,hostMuted:m.hostMuted,audioConnected:m.audioConnected}}
 leave(s,key,rid,b){const [r,rt,m]=this.member(s,key,rid,b.member);this.enterprise?.departed(m);rt.members.delete(m.id);if(r.mode==='sfu')this.sfu?.remove(rid,m.id);return {ok:true}}
 async manage(s,rid,b){
  this.sweep();const [r,rt]=this.room(s,rid);if(!this.isHost(r,s))fail(403,'회의 주최자 권한 필요');
  if(b.action==='end'){await this.endRoom(rid);await this.audit('meeting:end:'+rid);return {ok:true}}
  if(b.action==='lock'||b.action==='unlock'){this.db.prepare('UPDATE meetings SET locked=? WHERE id=?').run(b.action==='lock'?1:0,rid);return {ok:true}}
  if(['mute','allow-mic','mute-all','allow-all'].includes(b.action)){
   const all=b.action.endsWith('-all'),targets=all?[...rt.members.values()].filter(x=>x.admitted&&!x.host):[rt.members.get(b.target)];
   if(!all&&(!targets[0]?.admitted||targets[0].host))fail(403,'참가자 음성 제어 권한 없음');
   const muted=b.action==='mute'||b.action==='mute-all';
   for(const m of targets){m.hostMuted=muted;if(muted)m.state.mic=false}
   let failures=0;if(r.mode==='sfu'&&this.sfu?.audioPermission){const results=await Promise.allSettled(targets.map(m=>this.sfu.audioPermission(rid,m.id,m.audioConnected&&!m.hostMuted)));failures=results.filter(x=>x.status==='rejected').length}
   await this.audit('meeting:'+b.action+':'+rid);return {ok:true,affected:targets.length,pending:failures}
  }
  const target=rt.members.get(b.target);if(!target)fail(404,'참가자 없음');if(target.host)fail(403,'주최자에게 적용할 수 없습니다.');
  if(b.action==='admit'){if(target.admitted)return {ok:true};if([...rt.members.values()].filter(x=>x.admitted).length>=this.capacity(r))fail(409,'회의 참가 인원 한도');target.admitted=true;this.enterprise?.admit(r,target)}
  else if(b.action==='deny'||b.action==='kick'){rt.blocked.add(target.identity);this.enterprise?.departed(target);rt.members.delete(target.id);if(r.mode==='sfu')await this.sfu?.remove(rid,target.id)}
  else fail(400,'지원하지 않는 관리 작업');
  await this.audit('meeting:'+b.action+':'+rid);return {ok:true}
 }
 async close(){await Promise.all([...this.live.keys()].map(rid=>this.endRoom(rid)))}
}
