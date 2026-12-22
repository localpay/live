import {readdir,stat,unlink} from 'node:fs/promises';
import path from 'node:path';
import {validId} from '../engine/media.mjs';
const hour=3600000,day=24*hour;
export function validatePolicy(b){
 if(typeof b.enabled!=='boolean'||!Number.isInteger(b.days)||b.days<1||b.days>3650||!Number.isFinite(b.quotaGB)||b.quotaGB<0||b.quotaGB>100000||b.quotaGB!==0&&b.quotaGB<0.01)throw Error('invalid retention policy');
 return {enabled:b.enabled,days:b.days,quotaGB:b.quotaGB};
}
export class Retention{
 constructor(store,channels,audit){Object.assign(this,{store,channels,audit});this.busy=false;this.last=null;}
 policy(){return JSON.parse(this.store.setting('retention')||'{"enabled":false,"days":90,"quotaGB":0}')}
 save(b){const p=validatePolicy(b);this.store.setSetting('retention',JSON.stringify(p));return p;}
 async plan(now=Date.now()){
  const p=this.policy(),files=[];let partialBytes=0;
  for(const [cid,e] of this.channels){const dir=path.join(e.data,'recordings');
   for(const n of await readdir(dir)){const partial=n.endsWith('.partial.mp4'),id=n.slice(0,partial?-12:-4);if(!n.endsWith('.mp4')||!validId(id))continue;const file=path.join(dir,n),s=await stat(file).catch(()=>null);if(!s?.isFile())continue;if(partial){partialBytes+=s.size;continue;}const meta=this.store.vod(cid,id);files.push({channel:cid,id,bytes:s.size,created:Number(id.slice(0,13)),mtime:s.mtimeMs,protected:!!meta?.published||e.worker.current?.id===id||now-s.mtimeMs<hour,file});}
  }
  const totalBytes=files.reduce((a,b)=>a+b.bytes,partialBytes),protectedBytes=files.filter(x=>x.protected).reduce((a,b)=>a+b.bytes,partialBytes);
  let remaining=totalBytes;const candidates=[];
  for(const x of files.filter(x=>!x.protected).sort((a,b)=>a.created-b.created)){const expired=now-x.created>=p.days*day,over=p.quotaGB>0&&remaining>p.quotaGB*1024**3;if(expired||over){candidates.push({...x,reason:expired?'age':'quota'});remaining-=x.bytes}}
  return {policy:p,totalBytes,protectedBytes,partialBytes,remainingBytes:remaining,quotaUnmet:p.quotaGB>0&&remaining>p.quotaGB*1024**3,candidates};
 }
 async preview(){const r=await this.plan();return {...r,candidates:r.candidates.map(({file,...x})=>x),last:this.last}}
 async run(){if(this.busy||!this.policy().enabled)return {skipped:true};this.busy=true;let deleted=0,bytes=0,errors=0;
  try{const plan=await this.plan();for(const x of plan.candidates){if(!this.policy().enabled)break;if(this.store.vod(x.channel,x.id)?.published||this.channels.get(x.channel)?.worker.current?.id===x.id)continue;
   try{await unlink(x.file);this.store.removeVod(x.channel,x.id);deleted++;bytes+=x.bytes;await this.audit('retention:delete:'+x.channel+':'+x.id)}catch{errors++}}
   return this.last={at:Date.now(),deleted,bytes,errors};
  }finally{this.busy=false}
 }
}
