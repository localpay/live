// Closed-loop acoustic simulation: two devices, network delay, loudspeaker-to-microphone paths and synthetic singing.
import {test} from 'node:test';
import assert from 'node:assert/strict';
await import('../apps/web/meeting/voice-guard.js');
const G=globalThis.KLiveGuard,fs=48000,B=128;
let seed=7;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
function voice(sec,{f0=220,sing=false,gap=.3,amp=.12,s=1}={}){seed=s*7919;const n=sec*fs,o=new Float32Array(n);let ph=0,i=0;while(i<n){const len=Math.floor((sing?.5+rnd()*1.3:.12+rnd()*.22)*fs),f=f0*2**((Math.floor(rnd()*(sing?12:5)))/12),form=[400+rnd()*500,900+rnd()*1400,2600],a=amp*(.6+rnd()*.4);for(let j=0;j<len&&i<n;j++,i++){const t=j/fs,e=Math.min(1,t/.03,(len-j)/fs/.05),fr=f*(1+(sing?.006*Math.sin(2*Math.PI*5.5*t):.02*Math.sin(9*t)));ph+=2*Math.PI*fr/fs;let y=0;for(let h=1;h<=14;h++){const q=h*fr;let g=0;for(const F of form)g+=1/(1+((q-F)/140)**2);y+=Math.sin(h*ph)*(g+.05)/h**.5}o[i]=y*a*e*.5}i+=Math.floor(rnd()*gap*fs*(rnd()<.2?4:1))}return o}
class Room{constructor(gain,delay,taps=5,s=3){seed=s*131;this.t=[[delay,gain]];for(let i=0;i<taps;i++)this.t.push([delay+Math.floor((.002+rnd()*.03)*fs),gain*(rnd()-.5)*1.1]);this.b=new Float32Array(1<<16);this.i=0}run(x){this.b[this.i]=x;let y=0;for(const [d,g] of this.t)y+=g*this.b[(this.i-d)&65535];this.i=(this.i+1)&65535;return y}}
class Delay{constructor(ms){this.d=Math.round(ms*fs/1000);this.b=new Float32Array(1<<17);this.i=0}run(x){this.b[this.i]=x;const y=this.b[(this.i-this.d)&131071];this.i=(this.i+1)&131071;return y}}
const rms=(a,f=0,t=a.length)=>{let s=0;for(let i=f;i<t;i++)s+=a[i]*a[i];return 10*Math.log10(s/(t-f)+1e-12)};
const clip=x=>Math.max(-1,Math.min(1,x));
// Two devices. acoustic: own speaker->own mic gain, cross: other speaker->this mic, direct: other person's voice->this mic
function call(A,Bv,{guard=true,own=1.3,cross=0,direct=0,net=180,mode='auto',agc=1}){const n=A.length,P=[0,1].map(i=>({g:guard?new G(fs,mode,e=>P[i].ev.push([+(P[i].t/fs).toFixed(2),e])):null,ev:[],t:0,own:new Room(own,480,5,3+i),cross:new Room(cross,700,5,9+i),dir:new Room(direct,140,3,20+i),net:new Delay(net+i*25),mute:false,out:new Float32Array(n),spk:new Float32Array(n),mic:new Float32Array(n)}));if(guard)P.forEach(p=>p.g.use(0,true));
 const V=[A,Bv];for(let i=0;i+B<=n;i+=B){const rx=[new Float32Array(B),new Float32Array(B)],mic=[new Float32Array(B),new Float32Array(B)];
  for(let j=0;j<B;j++){for(const k of [0,1]){const o=P[1-k];rx[k][j]=o.net.run(i?o.out[i-B+j]:0)}
   const s=[0,1].map(k=>{const p=P[k],h=p.ev.findLast(x=>x[1].type==='howl');return p.mute?0:clip(rx[k][j])*(h&&i/fs-h[0]<20?.35:1)});for(const k of [0,1]){const p=P[k];p.spk[i+j]=s[k];mic[k][j]=clip(V[k][i+j]+p.own.run(s[k])+p.cross.run(s[1-k])+p.dir.run(V[1-k][i+j])+(rnd()-.5)*4e-4);p.mic[i+j]=mic[k][j]}}
  for(const k of [0,1]){const p=P[k];p.t=i;if(guard){const o=new Float32Array(B);p.g.process(mic[k],[rx[k]],o);p.out.set(o,i);p.mute=p.g.slots[0].duck}else for(let j=0;j<B;j++)p.out[i+j]=clip(mic[k][j]*agc)}}return P}

const S=14,quiet=new Float32Array(S*fs),sing=voice(S,{sing:true,s:2,f0:260}),loud=voice(S,{sing:true,s:4,f0:330,amp:.5}),talk=voice(S,{s:5,f0:130,gap:.5}),late=fs*9;
const level=(P,k)=>rms(P[k].spk,late);
for(const [name,source,o] of [['one device leaks its speaker',sing,{own:1.3}],['two devices in one room',sing,{own:.05,cross:1.2,direct:.5}],['very loud singing in one room',loud,{own:.3,cross:2,direct:1}]])test('singing does not howl: '+name,()=>{
 const before=call(source,quiet,{...o,guard:false});assert(level(before,1)>-6,'simulation must howl without the guard');const after=call(source,quiet,o);for(const k of [0,1])assert(level(after,k)<-18,name+' '+level(after,k))});
test('normal use is left alone: both voices arrive, no false alarms, singing keeps its shape',()=>{
 for(const own of [0,.04]){const P=call(sing,talk,{own});assert(level(P,0)>-42&&level(P,1)>-36);assert.deepEqual(P.flatMap(p=>p.ev),[])}
 const P=call(sing,quiet,{own:0,mode:'music'});let a=0,b=0,c=0;for(let i=fs*3;i<sing.length;i++){a+=sing[i]*P[0].out[i];b+=sing[i]**2;c+=P[0].out[i]**2}assert(a/Math.sqrt(b*c)>.98)});
test('a steady feedback tone is notched while a vibrato note is not',()=>{
 const run=(f)=>{const g=new G(fs),o=new Float32Array(B);let ph=0;for(let i=0;i<fs*3;i+=B){const x=new Float32Array(B);for(let j=0;j<B;j++){const t=(i+j)/fs;ph+=2*Math.PI*f(t)/fs;x[j]=.06*Math.sin(ph)}g.process(x,[],o)}return g.notches.map(n=>Math.round(n.hz))};
 const cut=run(()=>1870);assert.equal(cut.length,1);assert(Math.abs(cut[0]-1870)<15);assert.deepEqual(run(t=>880*(1+.008*Math.sin(2*Math.PI*5.5*t))),[])});
