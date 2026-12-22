import path from 'node:path';
import {mkdir,stat,unlink,statfs,readdir} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomBytes} from 'node:crypto';
const exec=promisify(execFile);
const fail=(status,message)=>{throw Object.assign(Error(message),{status})};
export class MeetingEgress{
 constructor({db,sfu,meetings,data,env,channels,audit}){Object.assign(this,{db,sfu,meetings,data,env,channels,audit});this.pending=new Set();this.maxBytes=Number(env.MEETING_RECORD_MAX_GB||20)*1024**3;if(!Number.isFinite(this.maxBytes)||this.maxBytes<1024**3||this.maxBytes>100000*1024**3)throw Error('Invalid meeting recording quota');this.dir=path.join(data,'meeting-recordings');this.base=env.MEETING_BROADCAST_RTMP_BASE||'';if(this.base){const u=new URL(this.base);if(!['rtmp:','rtmps:'].includes(u.protocol)||u.username||u.password||u.search||u.hash||u.pathname!=='/')throw Error('Invalid meeting broadcast base')}
  db.exec("CREATE TABLE IF NOT EXISTS meeting_egress(id TEXT PRIMARY KEY,rid TEXT NOT NULL,kind TEXT NOT NULL,remote TEXT NOT NULL DEFAULT '',status TEXT NOT NULL,created INTEGER NOT NULL,channel TEXT,file TEXT);");
 }
 async usage(){let bytes=0;for(const f of await readdir(this.dir).catch(()=>[])){if(!/^[a-f0-9]{24}\.mp4$/.test(f))continue;const s=await stat(path.join(this.dir,f)).catch(()=>null);if(s?.isFile())bytes+=s.size}return {bytes,quotaBytes:this.maxBytes}}
 async init(){await mkdir(this.dir,{recursive:true});this.db.prepare("UPDATE meeting_egress SET status='unknown' WHERE status IN ('starting','active','stopping')").run()}
 list(rid){return this.db.prepare('SELECT id,kind,status,created,channel FROM meeting_egress WHERE rid=? ORDER BY created DESC LIMIT 30').all(rid)}
 async action(s,key,rid,b){if(b.action==='recover'){
   if(s.role!=='admin'||s.external||b.confirm!==true||!this.sfu.recording||!this.meetings.roomAllowed(s,this.meetings.row(rid)))fail(403,'내부 관리자 확인 필요');
   const job=this.db.prepare("SELECT * FROM meeting_egress WHERE id=? AND rid=? AND status='unknown'").get(b.id,rid);if(!job)fail(409,'상태 불명 작업 없음');if(this.pending.has(rid))fail(409,'처리 중');
   const remote=await this.sfu.status(rid);if(remote.some(x=>[0,1,2].includes(x.status)))fail(409,'원격 녹화/방송 작업을 먼저 종료하세요.');
   if(job.kind==='broadcast'){const engine=this.channels.get(job.channel);if(!engine||(await engine.command('stop')).status!==200)fail(409,'방송 종료 확인 필요')}
   this.db.prepare("UPDATE meeting_egress SET status='failed' WHERE id=? AND status='unknown'").run(job.id);await this.audit('meeting-egress:recover:'+rid);return {ok:true}
  }const [r,rt,m]=this.meetings.member(s,key,rid,b.member);if(!m.admitted||!this.meetings.isHost(r,s)||s.external||r.mode!=='sfu'||!this.sfu.recording)fail(403,'SFU 주최자 및 녹화 설정 필요');
  if(b.action==='stop'){const job=this.db.prepare('SELECT * FROM meeting_egress WHERE id=? AND rid=?').get(b.id,rid);if(!job?.remote||!['active','starting','unknown'].includes(job.status))fail(409,'실행 중인 작업 없음');await this.sfu.stop(job.remote);this.db.prepare("UPDATE meeting_egress SET status='stopping' WHERE id=?").run(job.id);return {ok:true}}
  if(!['record','broadcast'].includes(b.action)||b.consent!==true)fail(400,'녹화·방송 사전 고지 및 동의 확인 필요');
  if(b.action==='broadcast'&&(s.role!=='admin'||!this.base||r.external))fail(403,'관리자 방송 승인 및 내부 회의 필요');
  if(this.pending.has(rid)||this.db.prepare("SELECT id FROM meeting_egress WHERE rid=? AND kind=? AND status IN ('starting','active','stopping','unknown')").get(rid,b.action))fail(409,'작업 중');
  if(this.db.prepare("SELECT count(*) AS n FROM meeting_egress WHERE status IN ('starting','active','stopping','unknown')").get().n>=4)fail(409,'전체 녹화/중계 작업 한도');
  const fs=await statfs(this.dir);if((await this.usage()).bytes>=this.maxBytes||fs.bavail*fs.bsize<1024**3)fail(503,'녹화 저장 여유 부족');this.pending.add(rid);
  const id=randomBytes(12).toString('hex'),file=b.action==='record'?id+'.mp4':null,channel=b.action==='broadcast'?r.channel:null;let engine,armed=false;
  this.db.prepare('INSERT INTO meeting_egress(id,rid,kind,status,created,channel,file) VALUES (?,?,?,?,?,?,?)').run(id,rid,b.action,'starting',Date.now(),channel,file);
  try{let job;if(b.action==='record')job=await this.sfu.startRecording(rid,'/data/meeting-recordings/'+file);else{
    engine=this.channels.get(channel);if(!engine)fail(404,'채널 없음');const result=await engine.command('arm',{profile:'abr'});if(result.status!==200)fail(result.status,result.body.error);armed=true;const u=new URL(this.base);u.pathname='/'+channel;u.searchParams.set('user',result.body.user);u.searchParams.set('pass',result.body.key);job=await this.sfu.startBroadcast(rid,u.toString());
   }this.db.prepare("UPDATE meeting_egress SET remote=?,status='active' WHERE id=?").run(job.egressId,id);await this.audit('meeting-egress:'+b.action+':'+rid);return {ok:true,id}
  }catch(e){this.db.prepare("UPDATE meeting_egress SET status='unknown' WHERE id=?").run(id);if(armed)await engine.command('stop').catch(()=>{});fail(e.status||502,'녹화/방송 시작 실패; 원격 작업 상태를 운영자가 확인하세요.')}finally{this.pending.delete(rid)}
 }
 async refresh(){if(!this.sfu.recording||this.refreshing)return;this.refreshing=true;try{
  const usage=await this.usage();const disk=await statfs(this.dir);const over=usage.bytes>=usage.quotaBytes||disk.bavail*disk.bsize<512*1024**2;
  const jobs=this.db.prepare("SELECT * FROM meeting_egress WHERE status IN ('active','stopping','unknown','starting') AND remote<>''").all();for(const rid of new Set(jobs.map(x=>x.rid))){let list;try{list=await this.sfu.status(rid)}catch{continue}
   for(const job of jobs.filter(x=>x.rid===rid)){const info=list.find(x=>x.egressId===job.remote);if(!info)continue;if(over&&job.kind==='record'&&[0,1].includes(info.status)){await this.sfu.stop(job.remote).catch(()=>{});continue}let status=info.status===3?'complete':info.status>=4?'failed':info.status===2?'stopping':info.status===1?'active':'starting';
    if(status==='complete'&&job.kind==='record'){const file=await stat(path.join(this.dir,job.file)).catch(()=>null);if(!file?.isFile()||!file.size)status='unknown';else try{const probe=await exec('ffprobe',['-v','error','-show_entries','format=duration','-of','json',path.join(this.dir,job.file)],{timeout:10000,maxBuffer:4096});if(!(Number(JSON.parse(probe.stdout).format.duration)>0))status='failed'}catch{status='failed'}}
    if(['complete','failed'].includes(status)&&job.kind==='broadcast'){const engine=this.channels.get(job.channel);if(engine){const r=await engine.command('stop').catch(()=>null);if(r?.status!==200)continue}}
    this.db.prepare('UPDATE meeting_egress SET status=? WHERE id=?').run(status,job.id)
   }
  }
 }finally{this.refreshing=false}}
 async file(rid,jid){const job=this.db.prepare("SELECT * FROM meeting_egress WHERE id=? AND rid=? AND status='complete' AND kind='record'").get(jid,rid);if(!job||!job.file||!/^[a-f0-9]{24}\.mp4$/.test(job.file))fail(404,'완료 녹화 없음');return path.join(this.dir,job.file)}
 async cleanup(days){const cutoff=Date.now()-days*86400000;for(const job of this.db.prepare("SELECT * FROM meeting_egress WHERE status IN ('complete','failed') AND kind='record' AND created<?").all(cutoff)){if(!job.file||!/^[a-f0-9]{24}\.mp4$/.test(job.file))continue;try{await unlink(path.join(this.dir,job.file));this.db.prepare("UPDATE meeting_egress SET status='expired' WHERE id=?").run(job.id)}catch(e){if(e.code==='ENOENT')this.db.prepare("UPDATE meeting_egress SET status='expired' WHERE id=?").run(job.id)}}}
}
