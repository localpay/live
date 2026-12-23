'use strict';
// One publishing and one receiving SFU connection per endpoint; no mesh.
(function(root){
function waitState(pc,kind,ok,fail,timeout){return new Promise((resolve,reject)=>{const prop=kind==='icegatheringstatechange'?'iceGatheringState':'connectionState';let timer;function finish(err){clearTimeout(timer);pc.removeEventListener(kind,check);err?reject(err):resolve()}function check(){if(ok.includes(pc[prop]))finish();else if(fail.includes(pc[prop]))finish(Error('WebRTC 상태: '+pc[prop]))}timer=setTimeout(()=>finish(Error('WebRTC 연결 시간 초과: '+pc[prop])),timeout);pc.addEventListener(kind,check);check()})}
const gathered=pc=>waitState(pc,'icegatheringstatechange',['complete'],[],10000);
const connected=pc=>waitState(pc,'connectionstatechange',['connected'],['failed','closed'],18000);
const desc=pc=>({type:pc.localDescription.type,sdp:pc.localDescription.sdp});
class KoringSFUMedia{
 constructor({api,iceServers,render,remove,error,status}){Object.assign(this,{api,iceServers,render,remove,error,status});this.pub=null;this.sub=null;this.pubQueue=Promise.resolve();this.subQueue=Promise.resolve();this.closed=false;this.signature='';this.retryAt=0;this.want='';this.desired={mic:null,camera:null}}
 async newLink(role){const d=await this.api('sfu_new',{role});if(this.closed)throw Error('회의 종료');const pc=new RTCPeerConnection({iceServers:this.iceServers,iceTransportPolicy:'all'});return {id:d.sessionId,pc,trans:new Map(),streams:new Map()}}
 async call(op,role,link,extra={}){if(this.closed)throw Error('회의 종료');return this.api(op,{role,sessionId:link.id,...extra})}
 async reset(role,link){if(!link)return;link.pc.close();try{if(!this.closed)await this.api('sfu_reset',{role,sessionId:link.id})}catch{}}
 local(audio,video){this.desired={mic:audio||null,camera:video||null};const next=this.pubQueue.then(()=>this.reconcileLocal());this.pubQueue=next.catch(e=>this.error(e));return next}
 async reconcileLocal(){if(this.closed)return;const desired={...this.desired};if(!this.pub&&!desired.mic&&!desired.camera)return;
  try{
   if(!this.pub)this.pub=await this.newLink('pub');const p=this.pub,added=[];
   for(const [name,track] of Object.entries(desired)){let trans=p.trans.get(name);if(trans){if(trans.sender.track!==track)await trans.sender.replaceTrack(track)}else if(track){trans=p.pc.addTransceiver(track,{direction:'sendonly'});p.trans.set(name,trans);added.push({name,trans})}}
   if(!added.length)return;
   await p.pc.setLocalDescription(await p.pc.createOffer());await gathered(p.pc);
   const tracks=added.map(x=>({mid:x.trans.mid,trackName:x.name}));
   const v=await this.call('sfu_publish','pub',p,{sessionDescription:desc(p.pc),tracks});
   await p.pc.setRemoteDescription(v.sessionDescription);await connected(p.pc);await this.call('sfu_ready','pub',p);this.status('SFU 발행 연결');
  }catch(e){const p=this.pub;this.pub=null;await this.reset('pub',p);throw e}
 }
 roster(people,self){if(this.closed)return;const pub=people.filter(x=>x.id!==self&&x.media!==false).flatMap(person=>(person.publications||[]).map(track=>({...track,owner:person.id,name:person.name})));
  const signature=pub.map(x=>x.owner+':'+x.sessionId+':'+x.trackName).sort().join('|');if(signature===this.want&&Date.now()<this.retryAt)return;this.want=signature;
  if(signature===this.signature)return;this.retryAt=Date.now()+3000;
  const next=this.subQueue.then(()=>{if(this.closed||signature!==this.want||signature===this.signature)return;return this.reconcileSubscriptions(pub,signature)});this.subQueue=next.catch(e=>this.error(e));
 }
 async reconcileSubscriptions(pub,signature){const prior=this.sub;this.sub=null;this.signature='';await this.reset('sub',prior);if(prior)for(const id of prior.streams.keys())this.remove(id);if(this.closed)return;if(!pub.length){this.signature=signature;return}
  try{const p=this.sub=await this.newLink('sub'),byMid=new Map();
   for(const t of pub){if(!p.streams.has(t.owner)){const s=new MediaStream();p.streams.set(t.owner,s);this.render(t.owner,t.name,s)}}
   p.pc.ontrack=e=>{const t=byMid.get(e.transceiver.mid);if(!t||this.closed||this.sub!==p)return;const s=p.streams.get(t.owner);if(!s.getTracks().some(x=>x.id===e.track.id))s.addTrack(e.track);this.render(t.owner,t.name,s)};
   const v=await this.call('sfu_subscribe','sub',p,{tracks:pub.map(t=>({sessionId:t.sessionId,trackName:t.trackName}))});
   for(const t of v.tracks){const source=pub.find(x=>x.sessionId===t.sessionId&&x.trackName===t.trackName);if(!source)throw Error('수신 트랙 매핑 오류');byMid.set(t.mid,source)}
   await p.pc.setRemoteDescription(v.sessionDescription);await p.pc.setLocalDescription(await p.pc.createAnswer());await gathered(p.pc);await this.call('sfu_answer','sub',p,{sessionDescription:desc(p.pc)});await connected(p.pc);this.signature=signature;p.pc.addEventListener('connectionstatechange',()=>{if(this.sub===p&&['failed','closed'].includes(p.pc.connectionState)){this.signature='';this.retryAt=Date.now()+3000;}});this.status('SFU 수신 연결');
  }catch(e){const p=this.sub;this.sub=null;if(p)for(const id of p.streams.keys())this.remove(id);await this.reset('sub',p);this.retryAt=Date.now()+3000;throw e}
 }
 bitrate(){const sender=this.pub?.trans.get('camera')?.sender;if(sender){const p=sender.getParameters();if(p.encodings?.length){p.encodings[0].maxBitrate=({360:450000,720:1500000,1080:2800000})[root.KLiveWorkspace?.resolution?.height]||1500000;sender.setParameters(p).catch(()=>{})}}}
 close(){this.closed=true;for(const p of [this.pub,this.sub])p?.pc.close();this.pub=this.sub=null}
}
root.KoringSFUMedia=KoringSFUMedia;if(typeof module!=='undefined')module.exports={KoringSFUMedia,waitState};
})(typeof window!=='undefined'?window:globalThis);
