import {spawn} from 'node:child_process';
import {mkdir,readdir,stat,rename,rm,statfs} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
export const validId = id => /^[0-9]{13}-[a-f0-9]{8}$/.test(id);
export function workerArgs({demo,source,id}) {
  const args=['-hide_banner','-loglevel','warning','-nostdin','-y'];
  if(demo)args.push('-re','-f','lavfi','-i','testsrc2=size=640x360:rate=25','-f','lavfi','-i','sine=frequency=440:sample_rate=48000');
  else args.push('-rtsp_transport','tcp','-timeout','5000000','-i',source);
  const output = () => demo
    ? ['-map','0:v:0','-map','1:a:0','-c:v','libx264','-preset','ultrafast','-threads','2','-pix_fmt','yuv420p','-g','50','-keyint_min','50','-sc_threshold','0','-c:a','aac','-b:a','96k']
    : ['-map','0:v:0','-map','0:a:0?','-c','copy'];
  args.push(...output(),'-f','hls','-hls_time','2','-hls_list_size','6','-hls_delete_threshold','2','-hls_flags','delete_segments+temp_file','-hls_segment_filename',`hls/${id}/seg_%09d.ts`,`hls/${id}/index.m3u8`);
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
export class MediaWorker {
  constructor({data,secret,api,rtsp,minFree=256}) {
    Object.assign(this,{data,secret,api,rtsp,minFree});this.child=null;this.current=null;this.finalizing=false;this.starting=false;this.lastError=null;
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
  async freeMB(){const info=await statfs(this.data);return Math.floor(Number(info.bavail)*Number(info.bsize)/1048576)}
  async sourceState(){
    try {
      const res=await fetch(this.api+'/v3/paths/list',{headers:{Authorization:'Basic '+Buffer.from('engine:'+this.secret).toString('base64')},signal:AbortSignal.timeout(2000)});
      if(!res.ok)throw Error('api');
      const raw=await res.json(),p=(raw.items||[]).find(x=>x.name==='live');
      return {online:true,ready:Boolean(p?.ready),source:p?.source??null};
    }catch{return {online:false,ready:false,source:null}}
  }
  async kick(source){
    if(!source?.id||!/^rtmp/i.test(source.type??'')||!/^[a-f0-9-]{36}$/i.test(source.id))return false;
    try{const res=await fetch(this.api+'/v3/rtmpconns/kick/'+source.id,{method:'POST',headers:{Authorization:'Basic '+Buffer.from('engine:'+this.secret).toString('base64')},signal:AbortSignal.timeout(2000)});return res.ok}catch{return false}
  }
  async start(demo=false){
    if(this.child||this.finalizing||this.starting)throw Error('기존 작업 종료 중');
    this.starting=true;
    try{
      if(await this.freeMB()<this.minFree)throw Error('저장공간 부족');
      const id=Date.now()+'-'+randomUUID().slice(0,8);
      await mkdir(path.join(this.data,'hls',id),{recursive:true});
      const u=new URL(this.rtsp+'/live');u.username='engine';u.password=this.secret;
      const proc=spawn('ffmpeg',workerArgs({demo,source:u.toString(),id}),{cwd:this.data,stdio:['ignore','ignore','pipe']});
      this.child=proc;this.current={id,demo,started:Date.now()};this.lastError=null;
      // Drain stderr, intentionally do not persist FFmpeg URLs/credentials.
      proc.stderr.resume();
      proc.on('error',()=>{this.lastError='FFmpeg 실행 실패'});
      proc.on('close',async code=>{
        this.child=null;this.finalizing=true;
        try{await this.finalize(id)}catch{this.lastError='녹화 검수 실패'}
        this.finalizing=false;
        if(code!==0&&code!==255&&!this.lastError)this.lastError='FFmpeg 작업 종료 (코드 '+code+')';
        if(this.current?.id===id)this.current=null;
        setTimeout(()=>rm(path.join(this.data,'hls',id),{recursive:true,force:true}).catch(()=>{}),15000).unref();
      });
      return id;
    }finally{this.starting=false}
  }
  stop(){const proc=this.child;if(proc){proc.kill('SIGINT');setTimeout(()=>{if(this.child===proc)proc.kill('SIGKILL')},8000).unref()}}
  async finalize(id){
    if(!validId(id))return false;
    const partial=path.join(this.data,'recordings',id+'.partial.mp4');
    const duration=await probe(partial);
    if(!duration)return false;
    await rename(partial,path.join(this.data,'recordings',id+'.mp4'));return true;
  }
  async playlistReady(){
    if(!this.current||!this.child||this.finalizing)return false;
    try{const s=await stat(path.join(this.data,'hls',this.current.id,'index.m3u8'));return Date.now()-s.mtimeMs<15000&&s.size>0}catch{return false}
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
