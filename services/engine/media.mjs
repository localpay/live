import {EventEmitter} from 'node:events';
import {spawn} from 'node:child_process';
import {mkdir,readdir,stat,rename,rm,statfs} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
export const validId = id => /^[0-9]{13}-[a-f0-9]{8}$/.test(id);
export const variants=demo=>demo?[["360p",360,800],["240p",240,400],["144p",144,200]]:[["1080p",1080,4500],["720p",720,2500],["480p",480,1000]];
export function workerArgs({demo,source,id,profile="single"}) {
  const args=['-hide_banner','-loglevel','warning','-nostdin','-y','-progress','pipe:1','-stats_period','2'];
  if(demo)args.push('-re','-f','lavfi','-i','testsrc2=size=640x360:rate=25','-f','lavfi','-i','sine=frequency=440:sample_rate=48000');
  else args.push('-rtsp_transport','tcp','-timeout','5000000','-i',source);
  const output = () => demo
    ? ['-map','0:v:0','-map','1:a:0','-c:v','libx264','-preset','ultrafast','-threads','2','-pix_fmt','yuv420p','-g','50','-keyint_min','50','-sc_threshold','0','-c:a','aac','-b:a','96k']
    : ['-map','0:v:0','-map','0:a:0?','-c','copy'];
  if(profile==='abr'){
    const levels=variants(demo),audio=demo?'1:a:0':'0:a:0';
    args.push('-filter_complex_threads','1','-filter_complex','[0:v:0]split=3[x0][x1][x2];'+levels.map(([,h],i)=>'[x'+i+']scale=-2:'+h+',setsar=1,fps=25[v'+i+']').join(';'));
    for(let i=0;i<levels.length;i++){const [,h,rate]=levels[i];args.push('-map','[v'+i+']','-map',audio,'-c:v:'+i,'libx264','-preset:v:'+i,'ultrafast','-threads:v:'+i,'2','-pix_fmt:v:'+i,'yuv420p','-b:v:'+i,rate+'k','-maxrate:v:'+i,rate+'k','-bufsize:v:'+i,(rate*2)+'k','-g:v:'+i,'50','-keyint_min:v:'+i,'50','-sc_threshold:v:'+i,'0','-c:a:'+i,'aac','-b:a:'+i,'96k');}
    args.push('-f','hls','-hls_time','2','-hls_list_size','6','-hls_delete_threshold','2','-hls_flags','delete_segments+temp_file+independent_segments','-master_pl_name','master.m3u8','-var_stream_map',levels.map(([name],i)=>'v:'+i+',a:'+i+',name:'+name).join(' '),'-hls_segment_filename',`hls/${id}/%v/seg_%09d.ts`,`hls/${id}/%v/index.m3u8`);
  }else args.push(...output(),'-f','hls' ,'-hls_time','2','-hls_list_size','6','-hls_delete_threshold','2','-hls_flags','delete_segments+temp_file','-hls_segment_filename',`hls/${id}/seg_%09d.ts`,`hls/${id}/index.m3u8`);
  args.push(...output(),'-movflags','+frag_keyframe+empty_moov+default_base_moof','-f','mp4',`recordings/${id}.partial.mp4`);
  return args;
}
export async function probe(file) {
  return new Promise(resolve=>{
    const proc=spawn('ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=codec_name:format=duration','-of','json',file],{stdio:['ignore','pipe','ignore']});
    let result='',done=false;const end=x=>{if(!done){done=true;clearTimeout(timer);resolve(x)}};
    const timer=setTimeout(()=>{proc.kill('SIGKILL');end(null)},5000);
    proc.stdout.on('data',d=>{result+=d; if(result.length>65536)proc.kill()});
    proc.on('error',()=>end(null));
    proc.on('close',code=>{try{const j=JSON.parse(result),duration=Number(j.format?.duration);end(code===0&&j.streams?.[0]?.codec_name==='h264'&&duration>0?duration:null)}catch{end(null)}});
  });
}
export class MediaWorker extends EventEmitter {
  constructor({data,secret,api,rtsp,minFree=256,channel="live"}) {
    super();Object.assign(this,{data,secret,api,rtsp,minFree,channel});this.child=null;this.current=null;this.finalizing=false;this.starting=false;this.lastError=null;this.stopping=false;this.stopReason=null;this.lastExit=null;this.progress=null;
  }
  async init() {
    await Promise.all(['hls','recordings'].map(x=>mkdir(path.join(this.data,x),{recursive:true})));
    // Recover fragment-based recordings after an unclean stop; invalid files are retained privately.
    for(const name of await readdir(path.join(this.data,'recordings'))) {
      if(name.endsWith('.partial.mp4')&&validId(name.slice(0,-12))) await this.finalize(name.slice(0,-12));
    }
    // These HLS files are transient, never reuse a previous process's sequence numbers.
    for(const id of await readdir(path.join(this.data,'hls')))if(validId(id))await rm(path.join(this.data,'hls',id),{recursive:true,force:true});
  }
  async disk(){const info=await statfs(this.data);return {freeMB:Math.floor(Number(info.bavail)*Number(info.bsize)/1048576),totalMB:Math.floor(Number(info.blocks)*Number(info.bsize)/1048576)}}
  async freeMB(){return (await this.disk()).freeMB}
  async sourceState(){
    try {
      const res=await fetch(this.api+'/v3/paths/list',{headers:{Authorization:'Basic '+Buffer.from('engine:'+this.secret).toString('base64')},signal:AbortSignal.timeout(2000)});
      if(!res.ok)throw Error('api');
      const raw=await res.json(),p=(raw.items||[]).find(x=>x.name===this.channel);
      return {online:true,ready:Boolean(p?.ready),source:p?.source??null};
    }catch{return {online:false,ready:false,source:null}}
  }
  async kick(source){
    if(!source?.id||!/^rtmp/i.test(source.type??'')||!/^[a-f0-9-]{36}$/i.test(source.id))return false;
    try{const res=await fetch(this.api+'/v3/rtmpconns/kick/'+source.id,{method:'POST',headers:{Authorization:'Basic '+Buffer.from('engine:'+this.secret).toString('base64')},signal:AbortSignal.timeout(2000)});return res.ok}catch{return false}
  }
  async start(demo=false,profile="single"){
    if(this.child||this.finalizing||this.starting)throw Error('기존 작업 종료 중');
    this.starting=true;
    try{
      if(await this.freeMB()<this.minFree)throw Error('저장공간 부족');
      const id=Date.now()+'-'+randomUUID().slice(0,8);
      await mkdir(path.join(this.data,'hls',id),{recursive:true});
      const u=new URL(this.rtsp+'/'+this.channel);u.username='engine';u.password=this.secret;
      const proc=spawn('ffmpeg',workerArgs({demo,source:u.toString(),id,profile}),{cwd:this.data,stdio:['ignore','pipe','pipe']});
      this.child=proc;this.current={id,demo,profile,started:Date.now()};this.lastError=null;this.stopping=false;this.stopReason=null;this.progress=null;
      this.emit('event','WORKER_STARTED',id);
      let buf='',sample={};
      proc.stdout.on('data',chunk=>{
        buf+=chunk.toString();if(buf.length>32768)buf='';
        let i;while((i=buf.indexOf('\n'))>=0){
          const line=buf.slice(0,i).trim();buf=buf.slice(i+1);
          const [k,v]=line.split('=',2);
          if(['frame','fps','speed','out_time_us'].includes(k)){
            const n=Number(String(v).replace(/x$/,''));if(Number.isFinite(n)&&n>=0)sample[k]=n;
          }else if(k==='progress'){
            this.progress={...sample,at:Date.now()};sample={};
          }
        }
      });
      // Drain stderr, intentionally do not persist FFmpeg URLs/credentials.
      proc.stderr.resume();
      proc.on('error',()=>{this.lastError='FFmpeg 실행 실패'});
      proc.on('close',async code=>{
        const expected=this.stopping&&['manual-stop','input-lost','disk-low','key-expired','shutdown','manual-restart'].includes(this.stopReason);
        this.lastExit={at:Date.now(),id,expected,reason:this.stopReason||'unexpected',code:Number.isInteger(code)?code:null};
        this.emit('event',expected?'WORKER_STOPPED':'WORKER_EXIT',id);
        this.child=null;this.finalizing=true;
        try{this.emit('event',await this.finalize(id)?'RECORDING_FINALIZED':'RECORDING_PENDING',id)}catch{this.lastError='녹화 검수 실패';this.emit('event','RECORDING_PENDING',id)}
        this.finalizing=false;this.stopping=false;this.stopReason=null;
        if(!expected&&!this.lastError)this.lastError='FFmpeg 작업 비정상 종료';
        if(this.current?.id===id)this.current=null;
        setTimeout(()=>rm(path.join(this.data,'hls',id),{recursive:true,force:true}).catch(()=>{}),15000).unref();
      });
      return id;
    }finally{this.starting=false}
  }
  stop(reason='manual-stop'){const proc=this.child;if(proc&&!this.stopping){this.stopping=true;this.stopReason=reason;proc.kill('SIGINT');setTimeout(()=>{if(this.child===proc)proc.kill('SIGKILL')},8000).unref()}}
  async finalize(id){
    if(!validId(id))return false;
    const partial=path.join(this.data,'recordings',id+'.partial.mp4');
    const duration=await probe(partial);
    if(!duration)return false;
    await rename(partial,path.join(this.data,'recordings',id+'.mp4'));return true;
  }
  async playlistAge(){
    if(!this.current||!this.child||this.finalizing)return null;
    try{
      const run=this.current,base=path.join(this.data,'hls',run.id);
      const names=run.profile==='abr'?variants(run.demo).map(([name])=>name+'/index.m3u8'):['index.m3u8'];
      if(run.profile==='abr'&&!(await stat(path.join(base,'master.m3u8'))).size)return null;
      const stats=await Promise.all(names.map(n=>stat(path.join(base,n))));
      return stats.every(s=>s.size>0)?Math.max(0,...stats.map(s=>Date.now()-s.mtimeMs)):null;
    }catch{return null}
  }
  async playlistReady(maxAge=15000){const age=await this.playlistAge();return age!==null&&age<maxAge&&!this.stopping}
  async recordingBytes(){
    if(!this.current)return 0;
    return stat(path.join(this.data,'recordings',this.current.id+'.partial.mp4')).then(x=>x.size).catch(()=>0)
  }
  async recordings(){
    const base=path.join(this.data,'recordings'),items=[];
    for(const n of (await readdir(base)).sort().reverse()){
      const id=n.slice(0,-4);
      if(!n.endsWith('.mp4')||!validId(id))continue;
      const s=await stat(path.join(base,n));items.push({id,bytes:s.size,created:new Date(Number(id.slice(0,13))).toISOString(),url:'/recordings/'+id+'.mp4'});
    }
    return items;
  }
}
