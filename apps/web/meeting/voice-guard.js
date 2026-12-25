'use strict';
// Microphone guard, run as an AudioWorklet after the browser's own echo canceller.
//  1. Echo gate     - what the speaker just played and the microphone picked up again is not sent.
//  2. Return check  - a remote stream that only carries my own voice back (devices in one room) is reported, so its playback stops.
//  3. Howl notches  - a pure, unusually steady tone is cut at its frequency within a fraction of a second.
//  4. Loop probe   - sound that stays at full level is briefly turned down; if it collapses it was a loop and stays down.
//  5. Slow leveller and limiter - replaces automatic gain control, which amplifies feedback.
(function(root){
const SLOTS=8,BANDS=[300,750,1700,3400],HIST=256,WIN=125,FLOOR=1e-7;
const db=p=>10*Math.log10(Math.max(FLOOR,p));
class Biquad{constructor(){this.b0=1;this.b1=this.b2=this.a1=this.a2=0;this.z1=this.z2=0}
 set(b0,b1,b2,a0,a1,a2){this.b0=b0/a0;this.b1=b1/a0;this.b2=b2/a0;this.a1=a1/a0;this.a2=a2/a0;return this}
 bandpass(fs,f,q){const w=2*Math.PI*f/fs,a=Math.sin(w)/(2*q),c=Math.cos(w);return this.set(a,0,-a,1+a,-2*c,1-a)}
 cut(fs,f,q,gain){const A=10**(gain/40),w=2*Math.PI*f/fs,a=Math.sin(w)/(2*q),c=Math.cos(w);return this.set(1+a*A,-2*c,1-a*A,1+a/A,-2*c,1-a/A)}
 run(x){const y=this.b0*x+this.z1;this.z1=this.b1*x-this.a1*y+this.z2;this.z2=this.b2*x-this.a2*y;return y}}
// 20 ms band energies of one signal, kept for the last five seconds.
// Analysis runs on every fourth-sample average to stay light on phones.
class Envelope{constructor(fs){this.f=BANDS.map(x=>new Biquad().bandpass(fs/4,x,1));this.part=0;this.n=0;this.m=0;this.acc=new Float64Array(5);this.bands=BANDS.map(()=>new Float32Array(HIST).fill(-70));this.level=new Float32Array(HIST).fill(-70)}
 add(v){this.part+=v;if(++this.n<4)return;const x=this.part/4;this.part=this.n=0;this.m++;this.acc[4]+=x*x;for(let i=0;i<4;i++){const y=this.f[i].run(x);this.acc[i]+=y*y}}
 close(at){const n=this.m||1;this.m=0;for(let i=0;i<4;i++)this.bands[i][at]=db(this.acc[i]/n);this.level[at]=db(this.acc[4]/n);this.acc.fill(0)}
 clear(){this.level.fill(-70);for(const b of this.bands)b.fill(-70);this.acc.fill(0)}}
// Similarity of two envelopes when `late` lags `early` by `lag` frames (Pearson, pooled over bands).
function similar(early,late,at,lag){let sum=0,ea=0,eb=0;for(let b=0;b<4;b++){const p=early.bands[b],q=late.bands[b];let mp=0,mq=0;for(let i=0;i<WIN;i++){mp+=Math.max(-62,p[(at-i-lag+2*HIST)%HIST]);mq+=Math.max(-62,q[(at-i+HIST)%HIST])}mp/=WIN;mq/=WIN;for(let i=0;i<WIN;i++){const u=Math.max(-62,p[(at-i-lag+2*HIST)%HIST])-mp,v=Math.max(-62,q[(at-i+HIST)%HIST])-mq;sum+=u*v;ea+=u*u;eb+=v*v}}
 const n=WIN*4;return ea/n<9||eb/n<9?0:sum/Math.sqrt(ea*eb)}
const activity=(e,at)=>{let n=0;for(let i=0;i<WIN;i++)if(e.level[(at-i+HIST)%HIST]>-52)n++;return n/WIN};
const N=2048,HOP=1024,window_=Float32Array.from({length:N},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/N));
function fft(re,im){for(let i=1,j=0;i<N;i++){let b=N>>1;for(;j&b;b>>=1)j^=b;j^=b;if(i<j){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t}}
 for(let len=2;len<=N;len<<=1){const h=len>>1,step=-2*Math.PI/len;for(let k=0;k<h;k++){const c=Math.cos(step*k),s=Math.sin(step*k);for(let i=k;i<N;i+=len){const x=re[i+h]*c-im[i+h]*s,y=re[i+h]*s+im[i+h]*c;re[i+h]=re[i]-x;im[i+h]=im[i]-y;re[i]+=x;im[i]+=y}}}}
class Guard{
 constructor(fs,mode='auto',report=()=>{}){this.fs=fs;this.report=report;this.frame=Math.round(fs*.02);this.count=0;this.at=0;this.frames=0;this.near=new Envelope(fs);this.sent=new Envelope(fs);this.far=new Envelope(fs);
  this.slots=Array.from({length:SLOTS},()=>({env:new Envelope(fs),used:false,hits:0,duck:false,lag:0,offset:0,odd:0,rest:0}));
  this.coupling=.12;this.gate=1;this.target=1;this.nearFast=0;this.farFast=0;this.farPeak=0;this.level=1;this.cap=2.5;this.brake=1;this.brakeTo=1;this.probe=null;this.trust=0;this.suspect=-1e6;this.ceiling=1;this.lastHowl=-1e6;this.quietUntil=0;
  this.ring=new Float32Array(N);this.ringAt=0;this.hop=0;this.track=[];this.notches=[];this.howls=[];this.setMode(mode)}
 setMode(mode){this.mode=mode;this.music=mode==='music'}
 use(slot,on){const s=this.slots[slot];if(!s)return;s.used=on;s.hits=0;s.odd=0;s.rest=0;if(s.duck){s.duck=false}s.env.clear()}
 process(mic,refs,out){const attack=1-Math.exp(-1/(this.fs*.004)),release=1-Math.exp(-1/(this.fs*.06)),open=1-Math.exp(-1/(this.fs*.006)),shut=1-Math.exp(-1/(this.fs*.03));
  const live=[];for(let k=0;k<SLOTS;k++)if(this.slots[k].used&&refs[k])live.push([this.slots[k],refs[k]]);
  for(let i=0;i<out.length;i++){const x=mic?mic[i]:0;let f=0;for(const [s,r] of live){const v=r[i]||0;s.env.add(v);if(!s.duck)f+=v}
   this.near.add(x);this.far.add(f);const nx=x*x,ff=f*f;
   this.nearFast+=(nx-this.nearFast)*(nx>this.nearFast?attack:release);this.farFast+=(ff-this.farFast)*(ff>this.farFast?attack:release);
   this.farPeak=Math.max(this.farFast,this.farPeak*(1-1/(this.fs*.18)));
   // Residual echo: loud speaker and a microphone level no higher than the learned speaker-to-microphone path.
   if((i&15)===0){const echo=this.farPeak*this.coupling*this.coupling*2.6,active=this.farPeak>3e-6;this.target=!active||this.nearFast>echo*2?1:this.nearFast>echo?.35:this.music?.12:.03;
    /* Both sides sounding: give up a little level for loop stability. */if(active&&this.target===1&&this.farPeak>3e-4)this.target=.8}
   this.gate+=(this.target-this.gate)*(this.target>this.gate?open:shut);
   let y=x;for(const n of this.notches)y=n.f.run(y);this.brake+=(this.brakeTo-this.brake)*shut;y*=this.gate*this.level*this.brake;
   const m=Math.abs(y);if(m>.7)y=Math.sign(y)*(.7+.25*Math.tanh((m-.7)/.25));
   out[i]=y;this.sent.add(y);this.ring[this.ringAt]=x;this.ringAt=(this.ringAt+1)%N;if(++this.hop===HOP){this.hop=0;this.listen()}
   if(++this.count===this.frame){this.count=0;this.close()}}
 }
 close(){this.at=(this.at+1)%HIST;this.frames++;for(const e of [this.near,this.sent,this.far])e.close(this.at);for(const s of this.slots)if(s.used)s.env.close(this.at);
  // Leveller: follows my own voice only, never what the speaker plays, and stays put after a howl.
  const n=this.near.level[this.at],f=this.far.level[this.at];if(!this.music&&n>-45&&f<-50&&this.frames>this.quietUntil){const want=Math.max(.5,Math.min(this.cap,10**((-21-n)/20)));this.level+=(want-this.level)*(want<this.level?.06:.006)}
  if(this.music)this.level+=(1-this.level)*.05;
  for(let k=0;k<SLOTS;k++){const s=this.slots[k];if(s.rest>0)s.rest--;if(s.duck)this.explain(s,k)}
  this.watch();
  if(this.frames%25===0&&this.frames>WIN)this.compare();
  for(const n of this.notches)if(this.frames-n.seen>400){n.gain+=3;n.seen=this.frames-300;if(n.gain>=-1)n.dead=true;else n.f.cut(this.fs,n.hz,n.q,n.gain)}
  this.notches=this.notches.filter(n=>!n.dead)}
 mean(n,back=0){let s=0;for(let i=0;i<n;i++)s+=this.near.level[(this.at-i-back+2*HIST)%HIST];return s/n}
 watch(){const p=this.probe;if(p){if(--p.left>0)return;const now=this.mean(8),fell=now<p.before-7;
   // Still at full scale: the loop may be stronger than the first step, so try once almost silent.
   if(!fell&&!p.deep&&now>-13){p.deep=true;p.left=40;this.brakeTo=p.depth=.02;return}
   this.probe=null;
   // A singer may simply pause during the probe. Only full-scale sound, or a second collapse soon after, counts as a loop.
   const sure=p.before>-6||this.frames-this.suspect<300;
   if(fell&&!sure){this.suspect=this.frames;this.brakeTo=this.ceiling;return}
   if(fell){this.lastHowl=this.frames;this.ceiling=Math.max(.06,this.ceiling*(p.deep?.25:.45));this.brakeTo=Math.min(this.ceiling,Math.max(.05,p.depth));this.quietUntil=this.frames+1500;this.cap=1;this.level=Math.min(1,this.level);this.trust=this.frames+60;this.report({type:'howl',level:Math.round(p.before)})}
   else{this.brakeTo=this.ceiling;this.trust=this.frames+350}return}
  if(this.frames>this.lastHowl+1000)this.ceiling=Math.min(1,this.ceiling*1.0006);if(this.brakeTo<this.ceiling&&this.frames>this.trust+150)this.brakeTo=Math.min(this.ceiling,this.brakeTo*1.004);
  if(this.frames<this.trust||this.frames<60)return;let lo=0,hi=-90;for(let i=0;i<45;i++){const v=this.near.level[(this.at-i+HIST)%HIST];if(v<lo)lo=v;if(v>hi)hi=v}
  let full=true;for(let i=0;i<22;i++)if(this.near.level[(this.at-i+HIST)%HIST]<-7)full=false;if(full||lo>-19&&hi-lo<6){const depth=this.brakeTo*.25;this.probe={before:this.mean(20),left:45,depth};this.brakeTo=depth}}
 // A muted remote starts saying something that is not my returned voice: hear it again at once.
 explain(s,k){if(this.frames-this.lastHowl<750)return;const now=s.env.level[this.at];let mine=-70;for(let d=-3;d<=3;d++)mine=Math.max(mine,this.near.level[(this.at-s.lag-d+2*HIST)%HIST]);s.odd=now>-48&&now>mine+s.offset+9?s.odd+1:Math.max(0,s.odd-1);if(s.odd>=5){s.duck=false;s.hits=0;s.odd=0;s.rest=150;this.report({type:'return',slot:k,on:false})}}
 compare(){const at=this.at,near=activity(this.near,at);
  if(near>.2)for(let k=0;k<SLOTS;k++){const s=this.slots[k];if(!s.used||s.rest||activity(s.env,at)<.2)continue;let best=0,lag=0;for(let l=3;l<=75;l++){const c=similar(this.near,s.env,at,l);if(c>best){best=c;lag=l}}
   // The remote's own echo of what I hear would peak at zero or negative lag; my returned voice always arrives later.
   if(best>.74&&best>similar(s.env,this.near,at,2)+.08){s.lag=lag;let d=0,n=0;for(let i=0;i<WIN;i++){const v=s.env.level[(at-i+HIST)%HIST],m=this.near.level[(at-i-lag+2*HIST)%HIST];if(v>-50&&m>-50){d+=v-m;n++}}s.offset=n?d/n:0;if(++s.hits>=2&&!s.duck){s.duck=true;s.odd=0;this.report({type:'return',slot:k,on:true})}}
   else if(best<.45){s.hits=Math.max(0,s.hits-1);if(s.duck&&!s.hits){s.duck=false;this.report({type:'return',slot:k,on:false})}}}
  if(activity(this.far,at)>.2){let best=0,lag=0;for(let l=0;l<=22;l++){const c=similar(this.far,this.near,at,l);if(c>best){best=c;lag=l}}
   if(best>.78){const r=[];for(let i=0;i<WIN;i++){const v=this.far.level[(at-i-lag+2*HIST)%HIST];if(v>-48)r.push(this.near.level[(at-i+HIST)%HIST]-v)}if(r.length>10){r.sort((a,b)=>a-b);const c=10**(r[Math.floor(r.length*.8)]/20);this.coupling+=(Math.max(.02,Math.min(3,c))-this.coupling)*.6}}
   else this.coupling=Math.max(.05,this.coupling*.985)}}
 listen(){const re=new Float32Array(N),im=new Float32Array(N);for(let i=0;i<N;i++)re[i]=this.ring[(this.ringAt+i)%N]*window_[i];fft(re,im);const half=N/2,p=new Float32Array(half);let total=0,hz=this.fs/N;const lo=Math.ceil(140/hz),hi=Math.min(half-3,Math.floor(9000/hz));let k=lo;for(let i=2;i<half;i++){p[i]=re[i]*re[i]+im[i]*im[i];total+=p[i];if(i>=lo&&i<=hi&&p[i]>p[k])k=i}
  const group=c=>{let s=0;for(let i=Math.max(2,Math.round(c)-3);i<=Math.min(half-1,Math.round(c)+3);i++)s+=p[i];return s},main=group(k),level=db(total/(N*N*.19));
  const a=Math.log(p[k-1]+1e-20),b=Math.log(p[k]+1e-20),c=Math.log(p[k+1]+1e-20),bin=k+Math.max(-.5,Math.min(.5,.5*(a-c)/(a-2*b+c||1)));
  const last=this.track[this.track.length-1];if(level<-46||main<total*.5||(last&&Math.abs(last.bin-bin)>.35)){this.track=[]}
  if(level>=-46&&main>=total*.5)this.track.push({bin,level,pure:Math.max(group(bin*2),group(bin*3),bin>16?group(bin/2):0)<main*.0012});if(this.track.length>24)this.track.shift();
  const t=this.track,n=t.length;if(n<9)return;const recent=t.slice(-9),pure=recent.filter(x=>x.pure).length>=8,holds=recent[8].level>recent[0].level-1.5;
  // Voices waver by several cents even on a held note; feedback does not.
  const steady=q=>{const m=q.reduce((s,x)=>s+x.bin,0)/q.length;return Math.sqrt(q.reduce((s,x)=>s+(x.bin-m)**2,0)/q.length)/m};
  if(holds&&(pure&&steady(recent)<.0022||n>=20&&steady(t.slice(-20))<.0007)){this.cutTone(bin*hz,recent[8].level);this.track=t.slice(-5)}}
 cutTone(hz,level){let n=this.notches.find(x=>Math.abs(x.hz/hz-1)<.03);if(n)n.gain=Math.max(-36,n.gain-9);else{n={hz,q:12,gain:-15,f:new Biquad()};this.notches.push(n);if(this.notches.length>8)this.notches.shift()}n.seen=this.frames;n.f.cut(this.fs,n.hz,n.q,n.gain);
  this.level=Math.min(this.level,1);this.quietUntil=this.frames+1500;this.cap=Math.max(1,this.cap*.8);this.howls=this.howls.filter(t=>this.frames-t<150);this.howls.push(this.frames);if(this.howls.length>=3){this.howls=[];this.level*=.6;this.report({type:'howl',hz:Math.round(hz),level:Math.round(level)})}}
}
if(typeof registerProcessor==='function')registerProcessor('klive-voice-guard',class extends AudioWorkletProcessor{
 constructor(o){super();this.alive=true;this.g=new Guard(sampleRate,o.processorOptions?.mode,e=>this.port.postMessage(e));this.port.onmessage=({data:d})=>{if(d.type==='mode')this.g.setMode(d.mode);else if(d.type==='use')this.g.use(d.slot,d.on);else if(d.type==='stop')this.alive=false}}
 process(inputs,outputs){const out=outputs[0][0];this.g.process(inputs[0][0],inputs.slice(1).map(x=>x[0]),out);for(let c=1;c<outputs[0].length;c++)outputs[0][c].set(out);return this.alive}});
root.KLiveGuard=Guard;
})(globalThis);
