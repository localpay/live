import {readFile,appendFile,rename,stat} from 'node:fs/promises';
import path from 'node:path';

export const EVENT_LABELS=Object.freeze({
  CONTROL_STARTED:['info','제어 서버 시작'],
  CONTROL_STOPPED:['info','제어 서버 종료'],
  ROUTER_ONLINE:['info','MediaMTX 연결 확인'],
  ROUTER_OFFLINE:['warn','MediaMTX 제어 연결 불가'],
  SOURCE_READY:['info','OBS 입력 신호 수신'],
  SOURCE_LOST:['warn','OBS 입력 신호 끊김'],
  OBS_ARMED:['info','송출 준비 및 키 발급'],
  KEY_EXPIRED:['warn','송출 키 만료'],
  DEMO_STARTED:['info','테스트 영상 시작 요청'],
  WORKER_STARTED:['info','FFmpeg 작업 시작'],
  WORKER_EXIT:['warn','FFmpeg 비정상 종료'],
  WORKER_STOPPED:['info','FFmpeg 작업 종료'],
  RECORDING_FINALIZED:['info','녹화 검수 완료'],
  RECORDING_PENDING:['warn','녹화 검수 미완료 · 원본 보존'],
  HLS_READY:['info','HLS 신호 정상'],
  HLS_STALLED:['error','HLS 갱신 중단 감지'],
  START_FAILED:['error','FFmpeg 작업 시작 실패'],
  RECOVERY_SCHEDULED:['warn','자동 복구 대기'],
  RECOVERY_ATTEMPT:['warn','자동 복구 실행'],
  RECOVERED:['info','HLS 재생 복구 완료'],
  CIRCUIT_OPEN:['error','자동 복구 한도 초과 · 관리자 확인 필요'],
  MANUAL_RESTART:['warn','관리자 작업자 재시작'],
  MANUAL_STOP:['info','관리자 방송 중지'],
  DISK_LOW:['error','저장공간 부족 · 작업 안전 중지'],
  DISK_UNAVAILABLE:['warn','저장공간 조회 불가'],
  DISK_RESTORED:['info','저장공간 정상'],
  TICK_ERROR:['error','상태 점검 오류']
});
const MAX_EVENTS=120;
export class Journal{
  constructor(data,{maxBytes=262144}={}){this.file=path.join(data,'engine-events.jsonl');this.events=[];this.chain=Promise.resolve();this.maxBytes=maxBytes;this.writeFailed=false;}
  async init(){
    for(const f of [this.file+'.1',this.file]){
      try{
        const s=await stat(f);if(s.size>this.maxBytes*2)continue;
        const lines=(await readFile(f,'utf8')).split('\n').slice(-MAX_EVENTS-1);
        for(const line of lines){try{const x=JSON.parse(line);if(EVENT_LABELS[x.code]&&Number.isFinite(Date.parse(x.at)))this.events.push({at:x.at,code:x.code,...(typeof x.runId==='string'&&/^\d{13}-[a-f0-9]{8}$/.test(x.runId)?{runId:x.runId}:{})});}catch{}}
      }catch(e){if(e.code!=='ENOENT')this.writeFailed=true}
    }
    this.events=this.events.slice(-MAX_EVENTS);
  }
  add(code,runId){
    if(!EVENT_LABELS[code])return;
    const entry={at:new Date().toISOString(),code,...(typeof runId==='string'&&/^\d{13}-[a-f0-9]{8}$/.test(runId)?{runId}:{})};
    this.events.push(entry);if(this.events.length>MAX_EVENTS)this.events.shift();
    // Fixed event codes only: never retain raw FFmpeg messages, URLs, request bodies or secrets.
    this.chain=this.chain.then(async()=>{
      try{
        const s=await stat(this.file).catch(e=>{if(e.code==='ENOENT')return null;throw e});
        if(s&&s.size>=this.maxBytes)await rename(this.file,this.file+'.1');
        await appendFile(this.file,JSON.stringify(entry)+'\n',{mode:0o600});
        this.writeFailed=false;
      }catch{this.writeFailed=true}
    });
  }
  list(){return this.events.slice().reverse().map(e=>({...e,severity:EVENT_LABELS[e.code][0],message:EVENT_LABELS[e.code][1]}))}
  flush(){return this.chain}
}
export function intSetting(value,fallback,min,max){
  const n=Number(value);return Number.isInteger(n)&&n>=min&&n<=max?n:fallback;
}
export class RecoveryPolicy{
  constructor({max=4,windowMs=900000,baseMs=3000,capMs=30000}={}){
    this.max=max;this.windowMs=windowMs;this.baseMs=baseMs;this.capMs=capMs;
    this.reset();
  }
  reset(){this.attempts=[];this.nextAt=0;this.blocked=false;this.recovering=false;this.total=0}
  prune(now){this.attempts=this.attempts.filter(t=>now-t<this.windowMs)}
  schedule(now=Date.now()){
    if(this.blocked)return false;
    this.prune(now);
    if(this.attempts.length>=this.max){this.blocked=true;this.nextAt=0;return false;}
    this.recovering=true;
    this.nextAt=now+Math.min(this.capMs,this.baseMs*2**this.attempts.length);
    return true;
  }
  due(now=Date.now()){return !this.blocked&&this.recovering&&this.nextAt>0&&now>=this.nextAt}
  consume(now=Date.now()){
    if(!this.due(now))return false;
    this.prune(now);if(this.attempts.length>=this.max){this.blocked=true;this.nextAt=0;return false}
    this.attempts.push(now);this.total++;this.nextAt=0;return true;
  }
  recovered(){this.recovering=false;this.nextAt=0}
  snapshot(now=Date.now()){this.prune(now);return {enabled:!this.blocked,blocked:this.blocked,recovering:this.recovering,retries:this.attempts.length,max:this.max,total:this.total,nextAt:this.nextAt||null,windowMs:this.windowMs}}
}
