import {AccessToken, RoomServiceClient, EgressClient, EncodedFileOutput, StreamOutput, StreamProtocol, EncodedFileType, TrackSource} from 'livekit-server-sdk';
const fault=(message,status=503)=>Object.assign(Error(message),{status});
export class SFU {
 constructor(env){
  this.enabled=env.MEETING_SFU_ENABLED==='true';this.recording=this.enabled&&env.MEETING_EGRESS_ENABLED==='true';this.external=this.enabled&&env.MEETING_EXTERNAL_ENABLED==='true';this.url='';this.busy=false;
  if(!this.enabled)return;
  this.url=env.MEETING_SFU_PUBLIC_URL||'';const publicURL=new URL(this.url),internal=new URL(env.MEETING_SFU_API_URL||'');
  if(!['ws:','wss:'].includes(publicURL.protocol)||publicURL.username||publicURL.password||publicURL.pathname!=='/'||publicURL.search||publicURL.hash||(!['localhost','127.0.0.1','[::1]'].includes(publicURL.hostname)&&publicURL.protocol!=='wss:')||!['http:','https:'].includes(internal.protocol)||internal.username||internal.password)throw Error('Invalid SFU endpoint');
  if(this.external&&publicURL.protocol!=='wss:')throw Error('External meeting requires WSS');
  this.url=publicURL.origin;this.key=env.MEETING_SFU_API_KEY;this.secret=env.MEETING_SFU_API_SECRET;
  if(!this.key||!this.secret||this.secret.length<32)throw Error('Invalid SFU credentials');
  this.rooms=new RoomServiceClient(internal.origin,this.key,this.secret,{requestTimeout:5});
  this.egress=new EgressClient(internal.origin,this.key,this.secret,{requestTimeout:8});
  this.capacity=Number(env.MEETING_SFU_CAPACITY||50);if(!Number.isInteger(this.capacity)||this.capacity<7||this.capacity>100)throw Error('Invalid SFU capacity');
 }
 sources(mic){return [TrackSource.CAMERA,TrackSource.SCREEN_SHARE,...(mic?[TrackSource.MICROPHONE]:[])]}
 async audioPermission(rid,mid,mic){return this.rooms.updateParticipant(this.name(rid),mid,{permission:{canPublish:true,canSubscribe:true,canPublishData:false,canPublishSources:this.sources(mic)}})}
 name(rid){return 'kse-'+rid}
 async create(rid){if(!this.enabled)throw fault('SFU 미설정');await this.rooms.createRoom({name:this.name(rid),maxParticipants:this.capacity,emptyTimeout:600,departureTimeout:60})}
 async credential(r,m){const t=new AccessToken(this.key,this.secret,{identity:m.id,name:m.name,ttl:'60s'});t.addGrant({room:this.name(r.id),roomJoin:true,canPublish:true,canSubscribe:true,canPublishData:false,canPublishSources:this.sources(m.audioConnected&&!m.hostMuted)});return {url:this.url,token:await t.toJwt()}}
 async reconcile(meetings){if(!this.enabled||this.busy)return;this.busy=true;
  try{for(const r of await this.rooms.listRooms()){if(!/^kse-[a-f0-9]{24}$/.test(r.name))continue;const id=r.name.slice(4),rt=meetings.live.get(id);
   if(!rt||meetings.row(id)?.ended){await this.rooms.deleteRoom(r.name);continue}
   for(const p of await this.rooms.listParticipants(r.name)){if(p.kind===2)continue; // ingress/egress service identities are managed by the SFU
    const m=rt.members.get(p.identity);if(!m?.admitted)await this.rooms.removeParticipant(r.name,p.identity).catch(()=>{});
    else if(p.permission){const desired=this.sources(m.audioConnected&&!m.hostMuted),existing=p.permission.canPublishSources||[];if(desired.length!==existing.length||desired.some(x=>!existing.includes(x)))await this.audioPermission(id,p.identity,m.audioConnected&&!m.hostMuted).catch(()=>{})}
   }
  }}catch{}finally{this.busy=false}
 }
 async remove(rid,mid){if(this.enabled)await this.rooms.removeParticipant(this.name(rid),mid).catch(()=>{})}
 async end(rid){if(this.enabled)await this.rooms.deleteRoom(this.name(rid)).catch(()=>{})}
 async startRecording(rid,file){if(!this.recording)throw fault('회의 녹화 서비스 미설정');return this.egress.startRoomCompositeEgress(this.name(rid),new EncodedFileOutput({fileType:EncodedFileType.MP4,filepath:file}),{layout:'grid'})}
 async startBroadcast(rid,url){if(!this.recording)throw fault('중계 서비스 미설정');return this.egress.startRoomCompositeEgress(this.name(rid),new StreamOutput({protocol:StreamProtocol.RTMP,urls:[url]}),{layout:'grid'})}
 async stop(id){return this.egress.stopEgress(id)}
 async status(rid){return this.egress.listEgress({roomName:this.name(rid)})}
}
