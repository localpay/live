import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
const base=process.env.LOAD_URL||'http://127.0.0.1:8080',password=process.env.LOAD_VIEWER_PASSWORD,channel=process.env.LOAD_CHANNEL||'live';
const count=Number(process.env.LOAD_VIEWERS||320),seconds=Number(process.env.LOAD_SECONDS||60);
if(!password||!Number.isInteger(count)||count<1||count>900||!Number.isInteger(seconds)||seconds<10||seconds>7200)throw Error('Set LOAD_VIEWER_PASSWORD, LOAD_VIEWERS (1-900), LOAD_SECONDS (10-7200). Use dedicated test instance only.');
const origin=new URL(base);if(!['http:','https:'].includes(origin.protocol))throw Error('invalid URL');
async function request(url,opts={}){const target=new URL(url,origin);if(target.origin!==origin.origin)throw Error('cross-origin media');const r=await fetch(target,{...opts,signal:AbortSignal.timeout(10000),redirect:'error'});if(!r.ok)throw Error('HTTP '+r.status);return r}
async function login(){const r=await request('/api/login',{method:'POST',headers:{'X-Komsco-Request':'1','Content-Type':'application/json'},body:JSON.stringify({role:'viewer',password})});return r.headers.get('set-cookie').split(';')[0]}
const cookies=[];for(let i=0;i<count;i+=40)cookies.push(...await Promise.all(Array.from({length:Math.min(40,count-i)},login)));
assert.equal(new Set(cookies).size,count);
const st=await(await request('/api/status?channel='+encodeURIComponent(channel),{headers:{Cookie:cookies[0]}})).json();
if(!st.ready)throw Error('Start dedicated test broadcast first');
let playlist=st.streamUrl;const master=await(await request(playlist,{headers:{Cookie:cookies[0]}})).text();
if(master.includes('#EXT-X-STREAM-INF')){const v=master.split('\n').filter(x=>x.trim().endsWith('.m3u8')).at(-1);playlist=new URL(v,new URL(playlist,origin)).pathname}
let bytes=0,ok=0,fail=0,rounds=0,peak=0,active=0,unique=new Set(),latencies=[],errors={};
const start=performance.now(),end=start+seconds*1000;
async function cycle(cookie){
 const t=performance.now();active++;peak=Math.max(peak,active);
 try{const m=await(await request(playlist,{headers:{Cookie:cookie}})).text();const seg=m.split('\n').filter(x=>x.trim().endsWith('.ts')).at(-1);if(!seg)throw Error('segment missing');unique.add(seg);const url=new URL(seg,new URL(playlist,origin)).pathname;const buf=await(await request(url,{headers:{Cookie:cookie}})).arrayBuffer();if(!buf.byteLength)throw Error('empty segment');bytes+=buf.byteLength;ok++}
 catch(e){fail++;errors[e.message]=(errors[e.message]||0)+1}finally{active--;latencies.push(performance.now()-t)}
}
while(performance.now()<end){const t=performance.now();await Promise.all(cookies.map(cycle));rounds++;const wait=Math.min(2000-(performance.now()-t),end-performance.now());if(wait>0)await new Promise(r=>setTimeout(r,wait))}
latencies.sort((a,b)=>a-b);const duration=(performance.now()-start)/1000;
const result={viewers:count,distinctSessions:new Set(cookies).size,peakInFlight:peak,seconds:Math.round(duration*10)/10,rounds,playlistAndSegmentSuccess:ok,failures:fail,successPercent:+(100*ok/(ok+fail)).toFixed(3),distinctSegments:unique.size,totalMiB:+(bytes/1048576).toFixed(2),throughputMbps:+(bytes*8/duration/1e6).toFixed(2),p95CycleMs:Math.round(latencies[Math.floor(latencies.length*.95)]||0),errors};
console.log(JSON.stringify(result,null,2));
await Promise.allSettled(cookies.map(cookie=>request('/api/logout',{method:'POST',headers:{Cookie:cookie,'X-Komsco-Request':'1'}})));
if(result.successPercent<99||unique.size<2||peak<count)process.exitCode=1;
