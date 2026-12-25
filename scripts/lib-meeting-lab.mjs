// Test lab: the real Worker/Room code, the built Pages files with their real headers, and an SFU emulator
// (a separate Chromium page that relays actual RTP). No Cloudflare account or secret is used.
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {createHash} from 'node:crypto';
import Worker,{Room,Plan,Gate} from '../cloud-meeting/index.mjs';
class Storage{constructor(){this.m=new Map()}async get(k){return this.m.get(k)}async put(k,v){this.m.set(k,structuredClone(v))}async deleteAll(){this.m.clear()}async setAlarm(){}async deleteAlarm(){}}
function binding(Type,env){const m=new Map();return {idFromName:x=>x,get(id){if(!m.has(id)){const sockets=[],o=new Type({storage:new Storage(),getWebSockets:()=>[...sockets]},env);o.sockets=sockets;m.set(id,o)}return {object:m.get(id),fetch:(url,opts)=>m.get(id).fetch(url instanceof Request?url:new Request(url,opts))}}}}
// Minimal WebSocket endpoint (small text frames) so the Room's real push and remote-control relay are exercised.
function accept(room,req,socket){
 socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')+'\r\n\r\n');
 let tag={id:null,at:Date.now()},data=Buffer.alloc(0);
 const ws={send(text){const b=Buffer.from(text),h=b.length<126?Buffer.from([129,b.length]):Buffer.from([129,126,b.length>>8,b.length&255]);socket.write(Buffer.concat([h,b]))},close(){socket.end()},serializeAttachment(v){tag=v},deserializeAttachment(){return tag}};
 room.sockets.push(ws);socket.on('error',()=>{});socket.on('close',()=>{const i=room.sockets.indexOf(ws);if(i>=0)room.sockets.splice(i,1)});
 socket.on('data',chunk=>{data=Buffer.concat([data,chunk]);while(data.length>=6){let n=data[1]&127,at=2;if(n===126){if(data.length<8)return;n=data.readUInt16BE(2);at=4}if(data.length<at+4+n)return;const op=data[0]&15,mask=data.subarray(at,at+4),body=Buffer.from(data.subarray(at+4,at+4+n));data=data.subarray(at+4+n);for(let i=0;i<n;i++)body[i]^=mask[i%4];if(op===8)socket.end();else if(op===1)room.webSocketMessage(ws,body.toString())}})
}
// Stands in for the Android app: same bridge methods and events, with a real peer connection and a drawn "phone screen".
const phoneApp=()=>{
 const log=window.appLog={inputs:[],asks:[],calls:[],consent:'allow',control:false};let pc,stream,timer,seq;
 const on=e=>setTimeout(()=>window.KLiveNative.on(e),30),note=(n,...a)=>log.calls.push([n,...a]);
 const stop=()=>{clearInterval(timer);pc?.close();pc=null;stream=null;log.control=false};
 window.KLiveAndroid={reset(){note('reset');stop()},shareStart(){const c=document.createElement('canvas');c.width=590;c.height=1280;const x=c.getContext('2d');let n=0;timer=setInterval(()=>{x.fillStyle='#1d6';x.fillRect(0,0,590,1280);x.fillStyle='#fff';x.font='60px sans-serif';x.fillText('PHONE '+(++n),120,600)},100);stream=c.captureStream(10);on({type:'captured'})},
  shareStop(){note('shareStop');stop()},
  async offer(s,servers){JSON.parse(servers);seq=s;pc?.close();const p=pc=new RTCPeerConnection({bundlePolicy:'max-bundle'}),t=p.addTransceiver(stream.getVideoTracks()[0],{direction:'sendonly'});p.onconnectionstatechange=()=>{if(p===pc&&['connected','failed'].includes(p.connectionState))on({type:p.connectionState,seq:s})};await p.setLocalDescription(await p.createOffer());await new Promise(r=>setTimeout(r,400));on({type:'offer',seq:s,mid:t.mid,sdp:p.localDescription.sdp})},
  answer(s,sdp){if(s===seq)pc.setRemoteDescription({type:'answer',sdp})},
  askControl(id,name){log.asks.push(name);if(log.consent==='wait')return;if(log.consent==='unsupported'){on({type:'answer',ask:id,accept:false,reason:'unsupported'});return}log.control=log.consent==='allow';on({type:'answer',ask:id,accept:log.control})},cancelAsk(){note('cancelAsk')},controlEnd(){log.control=false},
  input(j){if(log.control)log.inputs.push(JSON.parse(j))},setMeeting(v){note('setMeeting',v)},shareText(t){note('shareText',t)},saveFile(n){note('saveFile',n)}};
 log.drop=()=>on({type:'failed',seq});log.userStop=()=>{stop();on({type:'stopped'})};log.userEndsControl=()=>{log.control=false;on({type:'controlStopped'})};
};
const emulator=()=>{
 const sessions=new Map();let n=0;
 const gather=pc=>new Promise(r=>{if(pc.iceGatheringState==='complete')r();else{pc.addEventListener('icegatheringstatechange',()=>pc.iceGatheringState==='complete'&&r());setTimeout(r,1500)}});
 const d=pc=>({type:pc.localDescription.type,sdp:pc.localDescription.sdp});
 window.sfuCall=async(method,path,body)=>{
  if(path==='/sessions/new'){const id='lab'+(++n);sessions.set(id,{pc:new RTCPeerConnection({bundlePolicy:'max-bundle'}),pub:new Map()});return {sessionId:id}}
  const [,,id,...rest]=path.split('/'),s=sessions.get(id),op=rest.join('/');if(!s)return {errorCode:'session_error',errorDescription:'unknown session'};
  if(op==='tracks/new'&&body.tracks[0].location==='local'){
   await s.pc.setRemoteDescription(body.sessionDescription);for(const t of body.tracks){const track=s.pc.getTransceivers().find(x=>x.mid===t.mid).receiver.track;s.pub.set(t.trackName,track);if(track.kind==='audio'){const a=new Audio();a.srcObject=new MediaStream([track]);a.muted=true;a.play().catch(()=>{});(window.sinks??=[]).push(a)}}
   await s.pc.setLocalDescription(await s.pc.createAnswer());await gather(s.pc);return {sessionDescription:d(s.pc),requiresImmediateRenegotiation:false,tracks:body.tracks.map(({mid,trackName})=>({mid,trackName}))}}
  if(op==='tracks/new'){const made=body.tracks.map(t=>({t,trans:s.pc.addTransceiver(sessions.get(t.sessionId).pub.get(t.trackName),{direction:'sendonly'})}));
   await s.pc.setLocalDescription(await s.pc.createOffer());await gather(s.pc);return {sessionDescription:d(s.pc),requiresImmediateRenegotiation:true,tracks:made.map(({t,trans})=>({mid:trans.mid,sessionId:t.sessionId,trackName:t.trackName}))}}
  if(op==='renegotiate'){await s.pc.setRemoteDescription(body.sessionDescription);return {}}
  if(op==='tracks/close'){for(const t of body.tracks)await s.pc.getTransceivers().find(x=>x.mid===t.mid)?.sender.replaceTrack(null);return {tracks:body.tracks}}
  if(op==='tracks/update')return {tracks:body.tracks};
  return {errorCode:'unsupported'};
 };
};
export async function lab(){
 const executablePath=process.env.CHROMIUM_BIN||undefined;
 const browser=await chromium.launch({headless:true,executablePath,args:['--no-sandbox','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--auto-select-desktop-capture-source=Entire screen','--enable-features=SharedArrayBuffer']});
 const code='fake-test-create-code-1234',env={SFU_APP_ID:'fake-id',SFU_APP_SECRET:'fake-secret',KLIVE_CREATE_CODE:code};
 const calls=[];let sfu;
 class LabRoom extends Room{async provider(method,path,body){await this.save();calls.push(method+' '+path);return sfu.evaluate(([m,p,b])=>window.sfuCall(m,p,b),[method,path,body])}}
 env.ROOMS=binding(LabRoom,env);env.PLANS=binding(Plan,env);env.GATE=binding(Gate,env);
 const text=await readFile('dist/_headers','utf8'),headers=Object.fromEntries(text.split('\n').slice(1).filter(l=>l.includes(':')).map(l=>[l.slice(0,l.indexOf(':')).trim(),l.slice(l.indexOf(':')+1).trim()]));
 const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.wasm':'application/wasm','.webp':'image/webp','.svg':'image/svg+xml','.mp4':'video/mp4'};
 const server=createServer(async(req,res)=>{try{
  const url=new URL(req.url,'http://127.0.0.1:'+server.address().port);
  if(url.pathname.startsWith('/meeting/api/')||url.pathname==='/meeting/health'){const chunks=[];for await(const c of req)chunks.push(c);const r=await Worker.fetch(new Request(url,{method:req.method,headers:req.headers,...(req.method==='POST'?{body:Buffer.concat(chunks)}:{})}),env);res.writeHead(r.status,Object.fromEntries(r.headers));res.end(await r.text());return}
  const file=resolve('dist',url.pathname==='/'?'index.html':'.'+url.pathname);if(!file.startsWith(resolve('dist')+'/'))throw Error();
  const bytes=await readFile(file);res.writeHead(200,{...headers,'Content-Type':types[extname(file)]||'application/octet-stream'});res.end(bytes)}catch{res.writeHead(404);res.end()}});
 server.on('upgrade',(req,socket)=>{const room=new URL(req.url,'http://x').searchParams.get('room');accept(env.ROOMS.get(room).object,req,socket)});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
 const relay=await browser.newContext({permissions:['camera','microphone']});sfu=await relay.newPage();await sfu.goto(url+'/meeting/health');await sfu.evaluate(emulator);await sfu.evaluate(()=>navigator.mediaDevices?.getUserMedia({audio:true}).then(s=>{window.keep=s}));
 async function user(name,{mobile=false,stalledIce=false,app=false,audio='raw'}={}){
  const context=await browser.newContext({...(mobile?{viewport:{width:390,height:844},isMobile:true,hasTouch:true}:{viewport:{width:1366,height:850}}),permissions:['camera','microphone','clipboard-read','clipboard-write']});
  const page=await context.newPage();page.problems=[];page.on('pageerror',e=>page.problems.push(e.message));page.on('console',m=>{if(/Content Security Policy|Refused to/.test(m.text()))page.problems.push(m.text())});
  page.on('dialog',d=>d.accept());
  // Reproduces phones whose candidate gathering never reports "complete".
  if(stalledIce)await page.addInitScript(()=>Object.defineProperty(RTCPeerConnection.prototype,'iceGatheringState',{get(){return this.localDescription?'gathering':'new'}}));
  if(mobile)await page.addInitScript(()=>{if(window.MediaDevices)delete MediaDevices.prototype.getDisplayMedia});
  // Every fake microphone plays the same beep, which the guard rightly treats as one room; only the audio step enables it.
  await page.addInitScript(m=>{try{if(!localStorage.getItem('klive-audio-mode'))localStorage.setItem('klive-audio-mode',m)}catch{}},audio);
  if(app)await page.addInitScript(phoneApp);
  await page.goto(url);await page.evaluate(n=>{document.getElementById('name').value=n},name);return page}
 return {browser,url,code,calls,user,close:async()=>{await browser.close();await new Promise(r=>server.close(r))}};
}
export const createRoom=async(p,code,{camera=true,mic=true,title='통합 시험'}={})=>{await p.locator('#nav-create').click();await p.locator('#room-title').fill(title);await p.locator('#create-code').fill(code);if(camera)await p.locator('#start-camera').check();if(mic)await p.locator('#preview-mic').click();await p.locator('#prejoin-submit').click();await p.locator('#meeting').waitFor();return p.evaluate(()=>auth.room)};
export const joinRoom=async(p,room,{camera=true,mic=true}={})=>{await p.locator('#nav-join').click();await p.locator('#room').fill(room);if(camera)await p.locator('#start-camera').check();if(mic)await p.locator('#preview-mic').click();await p.locator('#prejoin-submit').click();await p.locator('#meeting').waitFor()};
// Real playback check: decoded frames advance and received audio carries energy.
export const until=async(p,fn,arg,timeout=30000,label='condition')=>{const end=Date.now()+timeout;let last;for(;;){last=await p.evaluate(fn,arg).catch(e=>e.message);if(last===true)return;if(Date.now()>end)throw Error('Timed out: '+label+' '+JSON.stringify(last));await new Promise(r=>setTimeout(r,250))}};
export const receiving=(p,name,{audio=true,video=true,timeout=30000}={})=>until(p,async({name,audio,video})=>{
 const tile=[...document.querySelectorAll('#videos .tile')].find(t=>t.querySelector('.tile-name')?.textContent===name);if(!tile)return 'no tile';
 if(video){const v=tile.querySelector('video');if(v.classList.contains('off')||!v.videoWidth||v.paused)return 'video off';const a=v.getVideoPlaybackQuality().totalVideoFrames;await new Promise(r=>setTimeout(r,400));if(v.getVideoPlaybackQuality().totalVideoFrames<=a)return 'video frozen'}
 if(audio){const a=document.getElementById('audio-'+tile.id.slice(5));if(!a||a.paused||a.muted)return 'audio not playing';const energy=async()=>{let n=0;for(const r of (await sfu.sub.pc.getStats()).values())if(r.type==='inbound-rtp'&&r.kind==='audio')n+=r.totalAudioEnergy||0;return n};const e=await energy();await new Promise(r=>setTimeout(r,1300));if(await energy()<=e)return 'audio silent'}
 return true},{name,audio,video},timeout,'media from '+name);
