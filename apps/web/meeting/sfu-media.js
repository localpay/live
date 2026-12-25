'use strict';
// K-LIVE 20: one publisher, independent audio and visible-video receivers.
// All provider requests are authenticated by the room backend.
(function(root){
const MAX_AUDIO=19,MAX_VIDEO=8;
const key=t=>t.sessionId+':'+t.trackName;
function waitState(pc,kind,ok,fail,timeout){return new Promise((resolve,reject)=>{const prop=kind==='icegatheringstatechange'?'iceGatheringState':'connectionState';let timer;function finish(err){clearTimeout(timer);pc.removeEventListener(kind,check);err?reject(err):resolve()}function check(){if(ok.includes(pc[prop]))finish();else if(fail.includes(pc[prop]))finish(Error('WebRTC 상태: '+pc[prop]))}timer=setTimeout(()=>finish(Error('WebRTC 연결 시간 초과: '+pc[prop])),timeout);pc.addEventListener(kind,check);check()})}
// Bounded candidate gathering. Phones on some carrier/VPN networks never report "complete"; the SFU has a public
// address, so the candidates found so far (or none) are enough to start connectivity checks.
function gathered(pc,limit=2500){return new Promise(resolve=>{if(pc.iceGatheringState==='complete'||pc.connectionState==='connected')return resolve();let timer=setTimeout(done,limit),soon=false;
 function done(){clearTimeout(timer);pc.removeEventListener('icegatheringstatechange',state);pc.removeEventListener('icecandidate',found);resolve()}
 function state(){if(pc.iceGatheringState==='complete')done()}
 function found(e){if(!soon&&/ typ (srflx|relay)/.test(e.candidate?.candidate||'')){soon=true;clearTimeout(timer);timer=setTimeout(done,250)}}
 pc.addEventListener('icegatheringstatechange',state);pc.addEventListener('icecandidate',found)})}
const connected=pc=>waitState(pc,'connectionstatechange',['connected'],['failed','closed'],18000);
const desc=pc=>({type:pc.localDescription.type,sdp:pc.localDescription.sdp});
function selectMedia(people,self,{videoIds,highIds=[],maxVideo=MAX_VIDEO}={}){
 const remote=people.filter(p=>p.id!==self&&p.media!==false);
 const order=videoIds||[...remote].sort((a,b)=>Number(!!b.sharing)-Number(!!a.sharing)).map(p=>p.id);
 const audio=remote.flatMap(p=>(p.publications||[]).filter(t=>t.trackName==='mic').map(t=>({...t,owner:p.id,name:p.name}))).slice(0,MAX_AUDIO);
 const video=[...new Set(order)].map(id=>remote.find(p=>p.id===id)).filter(Boolean).filter(p=>p.camera!==false||p.sharing).flatMap(p=>[(p.publications||[]).find(t=>t.trackName==='screen')||(p.publications||[]).find(t=>t.trackName==='camera')].filter(Boolean).map(t=>({...t,owner:p.id,name:p.name,rid:t.layers?.includes('q')?(p.sharing||highIds.includes(p.id)?'h':'q'):undefined}))).slice(0,Math.max(0,Math.min(MAX_VIDEO,maxVideo)));
 return {audio,video};
}
const signature=(tracks)=>tracks.map(t=>key(t)+':'+(t.rid||'')).sort().join('|');
class KoringSFUMedia{
 constructor({api,iceServers,render,remove,error,status,onCapacity=()=>{}}){Object.assign(this,{api,iceServers,render,remove,error,status,onCapacity});this.pub=null;this.sub=null;this.view=null;this.pubQueue=Promise.resolve();this.subQueue=Promise.resolve();this.viewQueue=Promise.resolve();this.closed=false;this.streams=new Map();this.desired={mic:null,camera:null};this.rx={sub:{want:'',signature:'',busy:false,at:0,failures:0},view:{want:'',signature:'',busy:false,at:0,failures:0}};this.pubBusy=false;this.pubFailures=0;this.pubAt=0;this.lastBitrate=0;this.quality=1;this.lastQuality=0;this.badSamples=0;this.goodSamples=0;this.receiveCap=8;this.receiveStats=new Map();this.receiveBad=0;this.receiveGood=0;this.receiveAt=0;this.receiveChanged=0}
 async newLink(role){const d=await this.api('sfu_new',{role});if(this.closed)throw Error('회의 종료');const pc=new RTCPeerConnection({iceServers:d.iceServers||this.iceServers,iceTransportPolicy:'all',bundlePolicy:'max-bundle'});return {id:d.sessionId,pc,trans:new Map(),tracks:new Map(),byMid:new Map(),streams:this.streams,disconnectedAt:0,addedTotal:0}}
 async call(op,role,link,extra={}){if(this.closed)throw Error('회의 종료');return this.api(op,{role,sessionId:link.id,...extra})}
 async reset(role,link){if(!link)return;link.pc.close();try{if(!this.closed)await this.api('sfu_reset',{role,sessionId:link.id})}catch{}}
 broken(link){if(!link)return false;const state=link.pc.connectionState;if(['failed','closed'].includes(state))return true;if(state==='disconnected'){link.disconnectedAt||=Date.now();return Date.now()-link.disconnectedAt>8000}link.disconnectedAt=0;return false}
 // One failed attempt is retried silently; the user hears about it only when it persists.
 problem(e){const n=Math.max(this.pubFailures,this.rx.sub.failures,this.rx.view.failures);this.status('영상·음성 재연결 중');if(n>=2){this.reported=true;this.error('영상·음성 연결이 지연되어 자동으로 다시 연결하고 있습니다. Wi-Fi와 모바일 데이터를 바꿔 보세요. ('+(e?.message||e)+')')}}
 settled(){if(this.reported&&!this.pubFailures&&!this.rx.sub.failures&&!this.rx.view.failures){this.reported=false;this.error('')}}
 backoff(n){return Math.min(20000,1000*2**Math.min(4,n))+Math.floor(Math.random()*800)}
 local(audio,video){this.desired={mic:audio||null,camera:video||null};this.pubAt=0;return this.pubBusy?this.pubQueue.then(()=>this.flushLocal()):this.flushLocal()}
 flushLocal(){if(this.closed||this.pubBusy)return this.pubQueue;this.pubBusy=true;const next=this.pubQueue.catch(()=>{}).then(()=>this.reconcileLocal());this.pubQueue=next.then(()=>{this.pubFailures=0;this.settled()},e=>{this.pubAt=Date.now()+this.backoff(++this.pubFailures);if(!this.closed)this.problem(e)}).finally(()=>{this.pubBusy=false});return next}
 async reconcileLocal(){if(this.closed)return;if(this.broken(this.pub)){const old=this.pub;this.pub=null;await this.reset('pub',old)}const desired={...this.desired};if(!this.pub&&!desired.mic&&!desired.camera)return;
  try{
   if(!this.pub)this.pub=await this.newLink('pub');const p=this.pub,added=[];
   for(const [name,track] of Object.entries(desired)){let trans=p.trans.get(name);if(trans){if(trans.sender.track!==track)await trans.sender.replaceTrack(track)}else if(track){
    if(name==='camera'&&root.KLiveWorkspace?.mobile!==true){try{trans=p.pc.addTransceiver(track,{direction:'sendonly',sendEncodings:[{rid:'q',scaleResolutionDownBy:2,maxBitrate:220000,maxFramerate:15},{rid:'h',scaleResolutionDownBy:1,maxBitrate:850000,maxFramerate:24}]})}catch{trans=p.pc.addTransceiver(track,{direction:'sendonly'})}}
    else trans=p.pc.addTransceiver(track,{direction:'sendonly'});
    p.trans.set(name,trans);added.push({name,trans})
   }}
   if(!added.length)return;
   await p.pc.setLocalDescription(await p.pc.createOffer());await gathered(p.pc);
   const tracks=added.map(x=>({mid:x.trans.mid,trackName:x.name}));const v=await this.call('sfu_publish','pub',p,{sessionDescription:desc(p.pc),tracks});
   await p.pc.setRemoteDescription(v.sessionDescription);await connected(p.pc);const layers=p.trans.get('camera')?.sender.getParameters?.().encodings?.map(x=>x.rid).filter(Boolean);await this.call('sfu_ready','pub',p,layers?{layers}:{});this.status('내 영상·음성 연결됨');
  }catch(e){const p=this.pub;this.pub=null;await this.reset('pub',p);throw e}
 }
 roster(people,self,options){if(this.closed)return;const selected=selectMedia(people,self,options);
  this.sampleReceive();this.queueReceive('sub',selected.audio);this.queueReceive('view',selected.video);
  if(!this.pubBusy&&Date.now()>=this.pubAt&&(this.broken(this.pub)||(!this.pub&&(this.desired.mic||this.desired.camera))||(this.pub&&Object.entries(this.desired).some(([k,t])=>(this.pub.trans.get(k)?.sender.track||null)!==t))))this.flushLocal().catch(()=>{});
  for(const [id,stream] of this.streams)if(!people.some(p=>p.id===id&&p.media!==false)&&!stream.getTracks().length){this.streams.delete(id);this.remove(id)}
 }
 queueReceive(role,tracks){const r=this.rx[role],sig=signature(tracks);if(r.want!==sig){r.want=sig;r.changed=Date.now()}const p=this[role];if(this.broken(p)){r.signature='!broken';r.at=Math.min(r.at,Date.now())}if(r.busy||r.signature===sig||Date.now()<r.at)return;
  // Coalesce gallery changes and spread negotiation bursts across devices.
  r.busy=true;const prop=role==='sub'?'subQueue':'viewQueue';
  this[prop]=this[prop].catch(()=>{}).then(()=>this.reconcileReceive(role,tracks,sig)).then(()=>{r.failures=0;r.at=Date.now()+700;this.settled()},e=>{r.at=Date.now()+this.backoff(++r.failures);if(!this.closed)this.problem(e)}).finally(()=>{r.busy=false});
 }
 stream(owner,name){let s=this.streams.get(owner);if(!s){s=new MediaStream();this.streams.set(owner,s);this.render(owner,name,s)}return s}
 attach(p,mid,track){const t=p.byMid.get(mid);if(!t||!track||this.closed)return;const s=this.stream(t.owner,t.name);if(!s.getTracks().some(x=>x.id===track.id))s.addTrack(track);t.media=track;this.render(t.owner,t.name,s)}
 detach(p,t){const s=this.streams.get(t.owner);if(t.media&&s)s.removeTrack(t.media);p.byMid.delete(t.mid);p.tracks.delete(key(t));if(s)this.render(t.owner,t.name,s)}
 async dropReceive(role){const p=this[role];this[role]=null;this.rx[role].signature='';if(p){for(const t of [...p.tracks.values()])this.detach(p,t);await this.reset(role,p)}}
 async reconcileReceive(role,desired,sig){if(this.closed)return;const r=this.rx[role];if(r.want!==sig)return;
  if(this.broken(this[role]))await this.dropReceive(role);
  if(!this[role]&&!desired.length){r.signature=sig;return}
  try{
   let p=this[role];if(p&&p.addedTotal+desired.filter(t=>!p.tracks.has(key(t))).length>(role==='view'?48:76)){await this.dropReceive(role);p=null}if(!p){p=this[role]=await this.newLink(role);p.pc.ontrack=e=>{if(this[role]===p)this.attach(p,e.transceiver.mid,e.track)}}
   const want=new Map(desired.map(t=>[key(t),t]));
   const gone=[...p.tracks.values()].filter(t=>!want.has(key(t)));
   if(gone.length){await this.call('sfu_unsubscribe',role,p,{mids:gone.map(t=>t.mid)});for(const t of gone)this.detach(p,t)}
   const additions=desired.filter(t=>!p.tracks.has(key(t)));
   if(additions.length){p.addedTotal+=additions.length;const v=await this.call('sfu_subscribe',role,p,{tracks:additions.map(t=>({sessionId:t.sessionId,trackName:t.trackName,...(t.rid?{rid:t.rid}:{})}))});
    for(const t of v.tracks){const source=additions.find(x=>key(x)===key(t));if(!source||p.byMid.has(t.mid))throw Error('수신 트랙 매핑 오류');const item={...source,mid:t.mid};p.byMid.set(t.mid,item);p.tracks.set(key(item),item);this.stream(item.owner,item.name)}
    if(v.sessionDescription){await p.pc.setRemoteDescription(v.sessionDescription);await p.pc.setLocalDescription(await p.pc.createAnswer());await gathered(p.pc);await this.call('sfu_answer',role,p,{sessionDescription:desc(p.pc)});await connected(p.pc)}
    else if(v.requiresImmediateRenegotiation||p.pc.connectionState!=='connected')throw Error('수신 SDP 누락');
    // Reused media sections may not emit another track event.
    for(const trans of p.pc.getTransceivers?.()||[])if(p.byMid.has(trans.mid)&&trans.receiver?.track)this.attach(p,trans.mid,trans.receiver.track);
   }
   const layers=desired.filter(t=>t.rid&&p.tracks.has(key(t))&&p.tracks.get(key(t)).rid!==t.rid);
   if(layers.length){try{await this.call('sfu_layer',role,p,{tracks:layers.map(t=>({mid:p.tracks.get(key(t)).mid,rid:t.rid}))});for(const t of layers)p.tracks.get(key(t)).rid=t.rid}catch{this.status('영상 화질 전환 지연 · 기존 영상 유지')}}
   r.signature=sig;this.status(role==='sub'?'음성 연결됨':'영상 연결됨');
  }catch(e){await this.dropReceive(role);throw e}
 }
 async sampleReceive(){if(this.closed||Date.now()-this.receiveAt<4000)return;this.receiveAt=Date.now();const links=[this.sub,this.view].filter(Boolean);if(!links.length)return;
  try{let lost=0,received=0;const current=new Map();for(const link of links){const stats=await link.pc.getStats();if(this.closed||!([this.sub,this.view].includes(link)))return;for(const r of stats.values()){if(r.type!=='inbound-rtp'||typeof r.packetsReceived!=='number'||typeof r.packetsLost!=='number')continue;const k=link.id+':'+r.id,old=this.receiveStats.get(k);current.set(k,{lost:r.packetsLost,received:r.packetsReceived});if(old&&r.packetsReceived>=old.received){lost+=Math.max(0,r.packetsLost-old.lost);received+=r.packetsReceived-old.received}}}this.receiveStats=current;if(received+lost<100)return;const ratio=lost/(received+lost);this.receiveBad=ratio>.08?this.receiveBad+1:0;this.receiveGood=ratio<.02?this.receiveGood+1:0;let cap=this.receiveCap;if(this.receiveBad>=2&&Date.now()-this.receiveChanged>12000){cap=Math.max(2,cap/2);this.receiveBad=0}else if(this.receiveGood>=5&&Date.now()-this.receiveChanged>22000){cap=Math.min(8,cap*2);this.receiveGood=0}if(cap!==this.receiveCap){this.receiveCap=cap;this.receiveChanged=Date.now();this.onCapacity(cap)}}catch{}
 }
 // Singing needs more than the default voice bitrate.
 async voiceRate(){const s=this.pub?.trans.get('mic')?.sender,want=root.KLiveAudio?.mode==='auto'?40000:96000;if(!s?.getParameters||this.pubBusy)return;try{const p=s.getParameters();if(!p.encodings?.length||p.encodings[0].maxBitrate===want)return;p.encodings[0].maxBitrate=want;await s.setParameters(p)}catch{}}
 async bitrate(){this.voiceRate();if(this.closed||this.pubBusy||Date.now()-this.lastBitrate<4000)return;const link=this.pub,sender=link?.trans.get('camera')?.sender;if(!sender?.getParameters)return;this.lastBitrate=Date.now();
  try{const stats=await link.pc.getStats();if(this.closed||link!==this.pub)return;let bad=false,measured=false;for(const r of stats.values()){if(r.type==='remote-inbound-rtp'&&(r.kind==='video'||r.mediaType==='video')){if(typeof r.fractionLost==='number'){measured=true;bad||=r.fractionLost>.05}if(typeof r.roundTripTime==='number'){measured=true;bad||=r.roundTripTime>.4}}if(r.type==='candidate-pair'&&r.state==='succeeded'&&r.nominated&&typeof r.availableOutgoingBitrate==='number'){measured=true;bad||=r.availableOutgoingBitrate<400000}}
   if(measured){this.badSamples=bad?this.badSamples+1:0;this.goodSamples=bad?0:this.goodSamples+1;if(this.badSamples>=2){this.quality=Math.max(.3,this.quality*.7);this.badSamples=0;this.lastQuality=Date.now()}else if(this.goodSamples>=4&&Date.now()-this.lastQuality>12000){this.quality=Math.min(1,this.quality+.15);this.goodSamples=0;this.lastQuality=Date.now()}}
   const params=sender.getParameters();if(!params.encodings?.length)return;const cap=({360:350000,720:850000,1080:1600000})[root.KLiveWorkspace?.resolution?.height]||850000;
   for(const e of params.encodings){e.maxBitrate=Math.round((e.rid==='q'?Math.min(220000,cap):cap)*this.quality);e.maxFramerate=e.rid==='q'?15:24}await sender.setParameters(params);
  }catch{}
 }
 close(){this.closed=true;for(const p of [this.pub,this.sub,this.view])p?.pc.close();this.pub=this.sub=this.view=null;this.streams.clear()}
}
root.KLiveSelectMedia=selectMedia;root.KoringSFUMedia=KoringSFUMedia;KoringSFUMedia.gathered=gathered;if(typeof module!=='undefined')module.exports={KoringSFUMedia,waitState,gathered,selectMedia};
})(typeof window!=='undefined'?window:globalThis);
