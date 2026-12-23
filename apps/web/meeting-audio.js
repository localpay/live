'use strict';
(function(global){
 // No microphone node is ever connected to an audio destination.
 const constraints=id=>({echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:{ideal:1},...(id?{deviceId:{exact:id}}:{})});
 const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
 function analyse(samples,bins,rate,fftSize){
  let squares=0;for(const v of samples)squares+=v*v;const rms=Math.sqrt(squares/Math.max(1,samples.length));
  const resolution=rate/fftSize,lo=Math.max(1,Math.ceil(250/resolution)),hi=Math.min(bins.length-1,Math.floor(5000/resolution));
  let total=0,peak=0,index=0;const power=new Float64Array(bins.length);
  for(let i=1;i<bins.length;i++){const v=Number.isFinite(bins[i])?10**(bins[i]/10):0;power[i]=v;total+=v;if(i>=lo&&i<=hi&&v>peak){peak=v;index=i}}
  const band=(power[index-1]||0)+peak+(power[index+1]||0);
  return {rms,ratio:total>0?band/total:0,hz:index*resolution};
 }
 class ToneGuard{
  constructor(){this.reset()}
  reset(){this.since=null;this.hz=0}
  check(data,playing,now){
   if(!playing||data.rms<.16||data.ratio<.78||data.hz<250||data.hz>5000){this.reset();return false}
   if(this.since===null||Math.abs(data.hz-this.hz)>55){this.since=now;this.hz=data.hz;return false}
   return now-this.since>=1400;
  }
 }
 class AudioRouter{
  constructor({container,onError,onLevel,onTrip}){
   Object.assign(this,{container,onError,onLevel,onTrip});this.entries=new Map();this.allowed=new Set();this.volume=.55;this.sink='';this.enabled=false;this.half=false;this.talking=false;this.testActive=false;this.latched=false;this.guard=new ToneGuard();this.ctx=null;this.meter=null;
  }
  async context(){if(!this.ctx){const C=global.AudioContext||global.webkitAudioContext;if(!C)throw Error('입력 신호 측정을 지원하지 않는 브라우저입니다.');this.ctx=new C()}if(this.ctx.state==='suspended')await this.ctx.resume();return this.ctx}
  attach(id,track){
   if(!id||!track||track.kind!=='audio')return;const prior=this.entries.get(id);if(prior?.track===track)return;
   this.remove(id);const a=document.createElement('audio');a.autoplay=false;a.playsInline=true;a.muted=true;a.volume=0;a.srcObject=new MediaStream([track]);a.dataset.meetAudio=id;this.container.append(a);
   const entry={a,track,ready:false,sinkVersion:0,blocked:false};this.entries.set(id,entry);this.route(entry);
  }
  async route(entry){const rev=++entry.sinkVersion;entry.ready=false;entry.blocked=false;entry.a.muted=true;entry.a.pause();
   try{if(typeof entry.a.setSinkId==='function'){if(this.sink||entry.a.sinkId)await entry.a.setSinkId(this.sink||'')}else if(this.sink)throw Error('이 브라우저에서는 출력 장치 선택을 지원하지 않습니다.');if(entry.sinkVersion!==rev||!entry.a.isConnected)return;entry.ready=true;this.apply()}
   catch(e){if(entry.sinkVersion===rev)this.onError(e)}
  }
  remove(id){const x=this.entries.get(id);if(!x)return;x.sinkVersion++;x.a.muted=true;x.a.pause();x.a.srcObject=null;x.a.remove();this.entries.delete(id);this.apply()}
  setSink(id){this.sink=id||'';for(const x of this.entries.values())this.route(x)}
  setRoster(roster,self){this.allowed=new Set(roster.filter(x=>x.id!==self&&x.mic&&x.audioConnected&&!x.hostMuted).map(x=>x.id));this.apply()}
  setState({enabled=this.enabled,half=this.half,talking=this.talking,volume=this.volume}={}){if(enabled&&!this.enabled)for(const x of this.entries.values())x.blocked=false;Object.assign(this,{enabled,half,talking,volume:clamp(Number(volume)||0,0,.8)});this.apply()}
  canPlay(id,x){return this.enabled&&!this.latched&&!this.testActive&&!(this.half&&this.talking)&&this.volume>0&&this.allowed.has(id)&&x.ready&&!x.blocked&&x.track.readyState==='live'}
  apply(){const count=[...this.entries].filter(([id,x])=>this.canPlay(id,x)).length,volume=count?this.volume/Math.sqrt(count):0;
   for(const [id,x] of this.entries){const play=this.canPlay(id,x);x.a.volume=play?volume:0;x.a.muted=!play;if(play&&x.a.paused&&!x.playPending){x.playPending=true;Promise.resolve(x.a.play()).catch(e=>{if(this.canPlay(id,x)){x.blocked=true;x.a.muted=true;x.a.volume=0;this.onError(e)}}).finally(()=>{x.playPending=false})}else if(!play&&!x.a.paused)x.a.pause()}
  }
  playing(){return [...this.entries.values()].some(x=>!x.a.muted&&!x.a.paused&&x.a.volume>0)}
  async monitor(track,{test=false}={}){
   this.stopMonitor();const marker={};this.meter=marker;const ctx=await this.context();
   if(this.meter!==marker||track.readyState!=='live')return;
   const source=ctx.createMediaStreamSource(new MediaStream([track])),analyser=ctx.createAnalyser();analyser.fftSize=2048;analyser.smoothingTimeConstant=0;source.connect(analyser);
   const samples=new Float32Array(analyser.fftSize),bins=new Float32Array(analyser.frequencyBinCount);Object.assign(marker,{source,analyser,timer:setInterval(()=>{
    if(this.meter!==marker||track.readyState!=='live')return;analyser.getFloatTimeDomainData(samples);analyser.getFloatFrequencyData(bins);const data=analyse(samples,bins,ctx.sampleRate,analyser.fftSize);this.onLevel(data.rms);
    if(!test&&!this.latched&&this.guard.check(data,this.playing(),performance.now())){this.latched=true;this.apply();this.onTrip(data)}
   },100)});
  }
  stopMonitor(){if(this.meter){clearInterval(this.meter.timer);this.meter.source?.disconnect();this.meter.analyser?.disconnect();this.meter=null}this.guard.reset();this.onLevel(0)}
  resetGuard(){this.latched=false;this.guard.reset();this.apply()}
  async speakerTest(){
   this.stopSpeakerTest();this.testActive=true;this.apply();
   // Very short, low-amplitude tone with fades, routed to the selected output.
   const rate=16000,n=rate*.65,buf=new ArrayBuffer(44+n*2),v=new DataView(buf),ascii=(i,s)=>{for(let j=0;j<s.length;j++)v.setUint8(i+j,s.charCodeAt(j))};
   ascii(0,'RIFF');v.setUint32(4,36+n*2,true);ascii(8,'WAVE');ascii(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);ascii(36,'data');v.setUint32(40,n*2,true);
   for(let i=0;i<n;i++){const envelope=Math.min(1,i/800,(n-i)/800);v.setInt16(44+i*2,Math.round(32767*.08*envelope*Math.sin(2*Math.PI*440*i/rate)),true)}
   const url=URL.createObjectURL(new Blob([buf],{type:'audio/wav'})),a=new Audio(url),test={a,url};this.test=test;a.volume=Math.min(.5,this.volume);a.onended=()=>{if(this.test===test)this.stopSpeakerTest()};
   try{if(typeof a.setSinkId==='function'){if(this.sink||a.sinkId)await a.setSinkId(this.sink||'')}else if(this.sink)throw Error('출력 장치 선택 미지원');if(this.test!==test)return;await a.play()}catch(e){if(this.test===test)this.stopSpeakerTest();throw e}
  }
  stopSpeakerTest(){if(this.test){this.test.a.pause();this.test.a.src='';URL.revokeObjectURL(this.test.url);this.test=null}this.testActive=false;this.apply()}
  close(){this.enabled=false;this.half=false;this.talking=false;this.stopSpeakerTest();for(const id of [...this.entries.keys()])this.remove(id);this.stopMonitor();this.allowed.clear();this.latched=false;if(this.ctx){this.ctx.close().catch(()=>{});this.ctx=null}}
 }
 const api={constraints,analyse,ToneGuard,AudioRouter};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else global.KomscoAudio=api;
})(typeof window!=='undefined'?window:globalThis);
