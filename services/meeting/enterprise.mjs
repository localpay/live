import {randomBytes} from 'node:crypto';
const fail=(status,message)=>{throw Object.assign(Error(message),{status})};
const key=()=>randomBytes(12).toString('hex'),actor=s=>s.role==='admin'?'admin':'employee:'+s.employee;
const label=(v,n)=>typeof v==='string'&&v.trim()&&v.trim().length<=n?v.trim():fail(400,'입력값을 확인하세요.');
const DAY=86400000;
export class Enterprise{
 constructor({db,meetings,now=()=>Date.now(),audit=async()=>{}}){
  Object.assign(this,{db,meetings,now,audit});meetings.enterprise=this;
  db.exec(`CREATE TABLE IF NOT EXISTS meeting_breakouts(child TEXT PRIMARY KEY,parent TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS meeting_breakout_members(child TEXT NOT NULL,parent TEXT NOT NULL,actor TEXT NOT NULL,PRIMARY KEY(child,actor));
CREATE INDEX IF NOT EXISTS meeting_breakout_parent ON meeting_breakout_members(parent,actor);
CREATE TABLE IF NOT EXISTS meeting_polls(id TEXT PRIMARY KEY,rid TEXT NOT NULL,question TEXT NOT NULL,choices TEXT NOT NULL,created INTEGER NOT NULL,closed INTEGER);
CREATE INDEX IF NOT EXISTS meeting_polls_room ON meeting_polls(rid,created);
CREATE TABLE IF NOT EXISTS meeting_votes(pid TEXT NOT NULL,actor TEXT NOT NULL,choice INTEGER NOT NULL,PRIMARY KEY(pid,actor));
CREATE TABLE IF NOT EXISTS meeting_attendance(mid TEXT PRIMARY KEY,rid TEXT NOT NULL,site TEXT NOT NULL,department TEXT NOT NULL,joined INTEGER NOT NULL,left_at INTEGER);
CREATE INDEX IF NOT EXISTS meeting_attendance_date ON meeting_attendance(joined);
CREATE TABLE IF NOT EXISTS meeting_auto_minutes(rid TEXT PRIMARY KEY,status TEXT NOT NULL,updated INTEGER NOT NULL);`);
  db.prepare('UPDATE meeting_attendance SET left_at=coalesce((SELECT ended FROM meetings WHERE id=rid),joined) WHERE left_at IS NULL').run();
  db.prepare('UPDATE meeting_polls SET closed=? WHERE closed IS NULL').run(now());
  db.prepare("UPDATE meeting_auto_minutes SET status='failed',updated=? WHERE status='working'").run(now());
 }
 parent(rid){return this.db.prepare('SELECT parent FROM meeting_breakouts WHERE child=?').get(rid)?.parent||null}
 assigned(rid,who){return !!this.db.prepare('SELECT 1 FROM meeting_breakout_members WHERE child=? AND actor=?').get(rid,who)}
 canAccess(s,r){const parent=this.parent(r.id);return !parent||(!s.external&&(this.meetings.isHost(r,s)||(this.assigned(r.id,actor(s))&&!this.meetings.live.get(parent)?.blocked.has(actor(s)))))}
 mayReturn(s,r){return !!this.db.prepare('SELECT 1 FROM meeting_breakout_members WHERE parent=? AND actor=? LIMIT 1').get(r.id,actor(s))}
 checkJoin(s,r){const parent=this.parent(r.id)||r.id;for(const [id,rt] of this.meetings.live){if(id===r.id||((this.parent(id)||id)!==parent))continue;if([...rt.members.values()].some(m=>m.identity===actor(s)))fail(409,'기존 회의 연결을 종료한 뒤 이동하세요.')}if(this.parent(r.id)&&!this.meetings.live.has(parent))fail(410,'본회의가 종료되었습니다.')}
 admit(r,m){this.db.prepare('INSERT OR IGNORE INTO meeting_attendance VALUES(?,?,?,?,?,NULL)').run(m.id,r.id,m.site||'미지정',m.department||'미지정',this.now())}
 departed(m){this.db.prepare('UPDATE meeting_attendance SET left_at=? WHERE mid=? AND left_at IS NULL').run(this.now(),m.id)}
 onEnd(rid){this.db.prepare('UPDATE meeting_attendance SET left_at=? WHERE rid=? AND left_at IS NULL').run(this.now(),rid);this.db.prepare('UPDATE meeting_polls SET closed=? WHERE rid=? AND closed IS NULL').run(this.now(),rid);for(const c of this.db.prepare('SELECT child FROM meeting_breakouts WHERE parent=?').all(rid)){if(this.meetings.live.has(c.child))this.meetings.endRoom(c.child)}}
 groupView(r,m,s){const parent=this.parent(r.id);if(parent)return {parent,groups:[],assigned:null};
  const host=this.meetings.isHost(r,s),all=this.db.prepare('SELECT b.child AS id,m.title FROM meeting_breakouts b JOIN meetings m ON m.id=b.child WHERE b.parent=? AND m.ended IS NULL').all(r.id);
  const groups=all.filter(g=>host||this.assigned(g.id,m.identity)).map(g=>({...g,count:[...this.meetings.live.get(g.id)?.members.values()||[]].filter(x=>x.admitted).length}));
  return {parent:null,groups,assigned:host?null:groups[0]||null};
 }
 polls(rid,m,host){const polls=this.db.prepare('SELECT * FROM meeting_polls WHERE rid=? ORDER BY created DESC LIMIT 20').all(rid);
  if(!polls.length)return [];
  const counts=new Map();for(const row of this.db.prepare('SELECT v.pid,v.choice,count(*) AS n FROM meeting_votes v JOIN meeting_polls p ON p.id=v.pid WHERE p.rid=? AND (?=1 OR p.closed IS NOT NULL) GROUP BY v.pid,v.choice').all(rid,host?1:0))counts.set(row.pid+':'+row.choice,row.n);
  const mine=new Map(m?this.db.prepare('SELECT v.pid,v.choice FROM meeting_votes v JOIN meeting_polls p ON p.id=v.pid WHERE p.rid=? AND v.actor=?').all(rid,m.identity).map(x=>[x.pid,x.choice]):[]);
  return polls.map(p=>{const choices=JSON.parse(p.choices);return {id:p.id,question:p.question,choices,closed:p.closed!==null,mine:mine.get(p.id)??null,counts:host||p.closed!==null?choices.map((_,i)=>counts.get(p.id+':'+i)||0):null}})}
 view(r,m,s){return {...this.groupView(r,m,s),polls:this.polls(r.id,m,this.meetings.isHost(r,s)),caption:this.caption(r.id)}}
 caption(rid){try{return this.db.prepare('SELECT speaker,content,at,source FROM meeting_notes WHERE rid=? ORDER BY id DESC LIMIT 1').get(rid)||null}catch{return null}}
 async actions(s,keyValue,rid,b){
  const [r,rt,m]=this.meetings.member(s,keyValue,rid,b.member);if(!m.admitted)fail(403,'입장 승인 필요');m.enterpriseRate??=[];this.meetings.limit(m.enterpriseRate,40,60000);const host=this.meetings.isHost(r,s);
  if(b.action==='vote'){const p=this.db.prepare('SELECT * FROM meeting_polls WHERE id=? AND rid=?').get(b.id,rid);if(!p||p.closed!==null)fail(409,'종료 또는 미등록 투표');if(!Number.isInteger(b.choice)||b.choice<0||b.choice>=JSON.parse(p.choices).length)fail(400,'선택지 오류');this.db.prepare('INSERT INTO meeting_votes VALUES (?,?,?) ON CONFLICT(pid,actor) DO UPDATE SET choice=excluded.choice').run(p.id,m.identity,b.choice);return {ok:true}}
  if(!host||s.external)fail(403,'주최자 권한 필요');
  if(b.action==='poll-create'){const question=label(b.question,150),choices=Array.isArray(b.choices)?b.choices.map(x=>label(x,80)):[];if(choices.length<2||choices.length>6||new Set(choices).size!==choices.length)fail(400,'서로 다른 선택지 2~6개 필요');if(this.db.prepare('SELECT count(*) AS n FROM meeting_polls WHERE rid=?').get(rid).n>=20||this.db.prepare('SELECT id FROM meeting_polls WHERE rid=? AND closed IS NULL').get(rid))fail(409,'진행 중인 투표를 닫거나 투표 한도 확인');const pid=key();this.db.prepare('INSERT INTO meeting_polls VALUES (?,?,?,?,?,NULL)').run(pid,rid,question,JSON.stringify(choices),this.now());return {id:pid}}
  if(b.action==='poll-close'){const q=this.db.prepare('UPDATE meeting_polls SET closed=? WHERE rid=? AND id=? AND closed IS NULL').run(this.now(),rid,b.id);if(!q.changes)fail(404,'진행 중인 투표 없음');return {ok:true}}
  if(b.action==='group-create'){
   if(this.parent(rid)||r.external)fail(403,'내부 본회의만 소회의실 생성 가능');const title=label(b.title,50);
   const targets=Array.isArray(b.targets)?[...new Set(b.targets)]:[];if(!targets.length||targets.length>5)fail(400,'참가자 1~5명 선택');const members=targets.map(id=>rt.members.get(id));if(members.some(x=>!x?.admitted||x.host))fail(400,'승인된 일반 참가자만 배정 가능');
   const alive=this.db.prepare('SELECT count(*) AS n FROM meeting_breakouts b JOIN meetings m ON m.id=b.child WHERE b.parent=? AND m.ended IS NULL').get(rid).n;if(alive>=5)fail(409,'활성 소회의실 5개 한도');
   for(const x of members)if(this.db.prepare('SELECT 1 FROM meeting_breakout_members a JOIN meetings m ON m.id=a.child WHERE a.parent=? AND a.actor=? AND m.ended IS NULL').get(rid,x.identity))fail(409,'이미 활성 소회의실에 배정된 참가자');
   // P2P child room is an independent media/signaling room, not a visual filter.
   const child=await this.meetings.create(s,{title,channel:r.channel,mode:'mesh',lobby:false},{parent:r,actors:members.map(x=>x.identity)});
   return {room:child}
  }
  if(b.action==='group-close'){const parent=this.parent(b.id);if(parent!==rid||!this.meetings.live.has(b.id))fail(404,'해당 본회의의 활성 소회의실 없음');await this.meetings.endRoom(b.id);return {ok:true}}
  fail(400,'지원하지 않는 협업 작업')
 }
 registerChild(child,parent,actors){this.db.prepare('INSERT INTO meeting_breakouts VALUES (?,?)').run(child,parent);for(const who of actors)this.db.prepare('INSERT INTO meeting_breakout_members VALUES (?,?,?)').run(child,parent,who)}
 statistics(days=30){days=Number(days);if(!Number.isInteger(days)||days<1||days>90)fail(400,'조회 기간 1~90일');const since=this.now()-days*DAY,now=this.now(),db=this.db;
  const sites=db.prepare('SELECT site,count(*) AS visits,count(DISTINCT rid) AS rooms,round(sum(max(0,coalesce(left_at,?)-joined))/60000.0,1) AS minutes FROM meeting_attendance WHERE joined>=? GROUP BY site ORDER BY visits DESC,site').all(now,since);
  const departments=db.prepare('SELECT site,department,count(*) AS visits,round(sum(max(0,coalesce(left_at,?)-joined))/60000.0,1) AS minutes FROM meeting_attendance WHERE joined>=? GROUP BY site,department ORDER BY visits DESC,site,department LIMIT 200').all(now,since);
  return {days,since,until:now,rooms:db.prepare('SELECT count(*) AS n FROM meetings WHERE created>=?').get(since).n,active:this.meetings.live.size,visits:sites.reduce((n,x)=>n+x.visits,0),sites,departments};
 }
 autoMinutes(workspace,s,session,rid){if(s.external)return;this.db.prepare("INSERT INTO meeting_auto_minutes VALUES (?,'working',?) ON CONFLICT(rid) DO UPDATE SET status='working',updated=excluded.updated").run(rid,this.now());
  if(!workspace.aiURL||!workspace.model){this.setMinutes(rid,'failed');return}
  Promise.resolve().then(()=>workspace.action(s,session,rid,{action:'summarize'})).then(()=>this.setMinutes(rid,'complete'),()=>this.setMinutes(rid,'failed')).catch(()=>{})}
 setMinutes(rid,status){this.db.prepare('UPDATE meeting_auto_minutes SET status=?,updated=? WHERE rid=?').run(status,this.now(),rid)}
 cleanup(days){const cutoff=this.now()-days*DAY;this.db.prepare('DELETE FROM meeting_votes WHERE pid IN(SELECT p.id FROM meeting_polls p JOIN meetings m ON m.id=p.rid WHERE m.ended<?)').run(cutoff);for(const [table,col] of [['meeting_polls','rid'],['meeting_auto_minutes','rid'],['meeting_breakout_members','child'],['meeting_breakouts','child']]){if(table==='meeting_breakouts')continue;this.db.prepare('DELETE FROM '+table+' WHERE '+col+' IN (SELECT id FROM meetings WHERE ended<?)').run(cutoff)}this.db.prepare('DELETE FROM meeting_attendance WHERE left_at<?').run(cutoff)}
}
