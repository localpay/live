'use strict';
(()=>{
const $=id=>document.getElementById(id),show=(id,v=true)=>{$(id).hidden=!v},txt=(id,v)=>{$(id).textContent=v};
let sfuRoom=null,sfuConfig={},page=0,wsRoom=null,wsMember=null,wsHost=false,wsTimer=null,wsEpoch=0,wsData=null,sttTimer=null,sttRecorder=null,sttGeneration=0,sttBusy=false;
let audioConnected=false,audioBusy=false,forcedMicStopping=false,disconnecting=false,hostMuted=false,audioEpoch=0,lastAudioAction=0,halfDuplex=false,guardLatched=false,testTrack=null,testCamera=null,testTimer=null,testGeneration=0,pinId=null,focusLayout=false,lastQuality=0;
let waitingKey=null,waitingIds=new Set(),admissionTimer=null;
let enabled=false,room=null,member=null,epoch=0,timer=null,admitted=false,cursor=0,ice=[],localAudio=null,localVideo=null,screenTrack=null,hand=false,sound=false,failures=0,devicesBusy=false,joining=false,peers=new Map(),tiles=new Map(),chatLast=0;
const studio=window.KomscoStudio, fx=new studio.CameraFX();let rawCamera=null,facing='user',effects={mode:'off',light:100},quality=new studio.Quality(),qualityMode='auto',speaker=new studio.Speaker(),speakerId=null,autoSpeaker=true,lastRoster=[],localLevel=0,diagPeak=0,diagSettings=null,diagnosing=false,qualityBusy=false;
const profile=()=>studio.profiles[qualityMode==='auto'?quality.index:Number(qualityMode)];
function optionalText(id,v){if($(id))txt(id,v)}
function stopCameraCapture(){const raw=rawCamera;rawCamera=null;fx.stop();if(raw)raw.stop();if(localVideo)localVideo.stop();localVideo=null}
const date=v=>new Date(v).toLocaleString('ko-KR');
const el=(tag,text,cls)=>{const x=document.createElement(tag);if(text!==undefined)x.textContent=text;if(cls)x.className=cls;return x};
const btn=(text,fn,cls='ghost')=>{const b=el('button',text,cls);b.type='button';b.onclick=fn;return b};
const error=e=>txt('meet-error',e?.message||String(e||''));
const audioRouter=new KomscoAudio.AudioRouter({container:$('meet-audio-bus'),onError:e=>{txt('meet-device-check','오디오 재생/장치 오류: '+(e?.message||e));txt('meet-media-note','스피커 출력 오류: 오디오 연결을 끄고 장치 설정 후 다시 켜 주세요.')},onLevel:r=>{localLevel=testTrack?0:r;if(diagnosing)diagPeak=Math.max(diagPeak,r);$('meet-mic-meter').value=Math.min(1,r*3);$('meet-test-meter').value=Math.min(1,r*3)},onTrip:()=>{guardLatched=true;show('meet-feedback-alert');txt('meet-feedback-alert','지속적인 큰 단일음이 감지되어 마이크와 스피커를 자동 차단했습니다. 회의실 장치를 확인하고 오디오 설정에서 보호를 수동 해제하세요.');disconnectAudio().catch(error)}});
async function api(s,method='GET',data,keepalive=false){const r=await fetch('/api/'+s,{method,credentials:'same-origin',cache:'no-store',keepalive,headers:method==='POST'?{'Content-Type':'application/json','X-Komsco-Request':'1'}:{},body:data===undefined?undefined:JSON.stringify(data)});const j=await r.json();if(!r.ok){const e=Error(j.error||'회의 요청 실패');e.status=r.status;throw e}return j}
const path=(r,action)=>'meetings/'+r+'/'+action;
const act=(action,data={})=>api(path(room.id,action),'POST',{member,...data});
function updateButtons(){for(const [id,active,on,off] of [['meet-mic',!!localAudio,'마이크 끄기','마이크 켜기'],['meet-cam',!!localVideo,'카메라 끄기','카메라 켜기'],['meet-share',!!screenTrack,'공유 중지','화면 공유'],['meet-hand',hand,'손 내리기','손들기'],['meet-sound',sound,'소리 끄기','소리 재생']]){const b=$(id);b.setAttribute('aria-pressed',String(active));b.querySelector('span').textContent=active?on:off}}
function localStream(){return new MediaStream([screenTrack||localVideo].filter(Boolean))}
function tile(id,name,own=false){let t=tiles.get(id);if(t)return t;const box=el('div',undefined,'meet-tile');box.dataset.peer=id;box.dataset.own=String(own);const video=el('video');video.autoplay=true;video.playsInline=true;video.muted=true;const avatar=el('div',name.slice(0,1),'meet-avatar');avatar.dataset.tone=String([...name].reduce((n,c)=>n+c.codePointAt(0),0)%5);const footer=el('div',undefined,'meet-tile-footer'),n=el('b',own?'나':name),state=el('span','연결 대기');footer.append(n,state);const pin=btn('고정',()=>{pinId=pinId===id?null:id;focusLayout=!!pinId;updateLayout()});pin.className='meet-pin';box.append(video,avatar,pin,footer);$('meet-grid').append(box);const reaction=el('span',undefined,'kl-reaction-float');reaction.hidden=true;box.append(reaction);t={box,video,avatar,state,reaction};tiles.set(id,t);return t}
function syncLocal(){if(!member)return;const t=tile(member,'나',true);t.video.srcObject=localStream();t.video.hidden=!(screenTrack||localVideo);t.avatar.hidden=!!(screenTrack||localVideo);t.box.dataset.mic=String(!!localAudio);t.box.dataset.share=String(!!screenTrack);t.box.dataset.hand=String(hand);t.state.textContent=[localAudio?'마이크 켜짐':'음소거',screenTrack?'화면 공유':localVideo?'카메라 켜짐':'카메라 꺼짐'].join(' · ');t.video.play().catch(()=>{});updateButtons();refreshAudio()}
async function announce(){if(!room||!admitted)return;try{await act('state',{mic:!!localAudio,cam:!!localVideo,share:!!screenTrack,hand})}catch(e){error(e)}}
function drop(id){audioRouter.remove(id);const p=peers.get(id);if(p){p.pc.close();peers.delete(id)}const t=tiles.get(id);if(t){clearReaction(t);t.box.remove()}tiles.delete(id)}
function cleanup(){resetEnterprise();stopCameraCapture();quality=new studio.Quality();speaker=new studio.Speaker();speakerId=null;lastRoster=[];localLevel=0;audioEpoch++;audioBusy=false;forcedMicStopping=false;disconnecting=false;audioConnected=false;hostMuted=false;guardLatched=false;pinId=null;focusLayout=false;stopDeviceTest();audioRouter.close();show('meet-device-panel',false);show('meet-feedback-alert',false);$('meet-audio-group').disabled=false;txt('meet-aec-status','마이크를 켜면 에코 제거 설정을 확인합니다.');txt('meet-net-quality','');closeWorkspace();sfuAttachments.clear();lastSFUMediaError='';if(sfuRoom){sfuRoom.disconnect().catch(()=>{});sfuRoom=null}page=0;show('meet-pagebar',false);txt('meet-recording-indicator','');clearTimeout(timer);timer=null;for(const p of peers.values())p.pc.close();peers.clear();for(const t of [localAudio,localVideo,screenTrack])if(t)t.stop();localAudio=localVideo=screenTrack=null;for(const t of tiles.values())clearReaction(t);tiles.clear();$('meet-grid').replaceChildren();$('meet-chat').replaceChildren();$('meet-participants').replaceChildren();$('meet-waiting').replaceChildren();clearTimeout(admissionTimer);admissionTimer=null;waitingKey=null;waitingIds.clear();show('meet-waiting-box',false);hand=false;sound=false;cursor=0;admitted=false;ice=[];chatLast=0;failures=0;devicesBusy=false;updateButtons();refreshAudio()}
async function leave(notify=true){const old=room,mid=member;epoch++;room=null;member=null;joining=false;cleanup();show('meeting-call',false);show('meeting-home');document.dispatchEvent(new CustomEvent('kl-meeting-state',{detail:{active:false}}));if(old&&mid&&notify)api(path(old.id,'leave'),'POST',{member:mid},true).catch(()=>{});if(old&&enabled&&!document.querySelector('[data-view="meetings"]').hidden)loadRooms().catch(error)}
async function loadRooms(){
 if(!enabled||room)return;const e=epoch,[list,channels,config,plans]=await Promise.all([api('meetings'),api('channels'),api('meetings/config'),api('meetings/schedule')]);if(e!==epoch||room||!enabled)return;
 sfuConfig=config;const mode=$('meet-mode'),oldMode=mode.value;mode.replaceChildren(new Option('소회의 · 6인 P2P','mesh'));if(config.sfu)mode.append(new Option('대규모 · SFU '+config.capacity+'인 설정','sfu'));if(oldMode==='sfu'&&config.sfu)mode.value='sfu';$('meet-external').disabled=!config.external||mode.value!=='sfu';renderPlans(plans);
 const sel=$('meet-channel'),selected=sel.value;sel.replaceChildren(...channels.map(c=>new Option(c.title,c.id)));if(channels.some(c=>c.id===selected))sel.value=selected;
 const names=new Map(channels.map(c=>[c.id,c.title]));const area=$('meet-rooms');area.replaceChildren();
 for(const r of list.filter(x=>!x.ended)){const card=el('article',undefined,'meet-room');const flag=el('span',r.locked?'잠금':r.lobby?'승인 대기실':'권한 기반 입장','meet-room-tag');card.append(flag,el('h3',r.title),el('p',(names.get(r.channel)||r.channel)+' · 주최 '+r.host,'muted'),el('p',r.participants+' / '+r.capacity+'명 · '+r.mode.toUpperCase(),'muted'),el('p','회의 번호 '+(r.code||r.id),'muted'),btn('회의 입장',()=>{if(document.body.classList.contains('klive'))document.dispatchEvent(new CustomEvent('kl-prejoin',{detail:r}));else join(r).catch(error)},'primary'));if(r.hostControl)card.append(btn('종료',()=>{if(confirm('이 회의방을 종료하시겠습니까?'))api(path(r.id,'manage'),'POST',{action:'end'}).then(loadRooms).catch(error)},'danger'));area.append(card)}
 if(!area.children.length)area.append(el('p','진행 중인 회의가 없습니다.','muted'));
 const history=$('meet-history');history.replaceChildren();const table=el('table'),head=el('tr');for(const x of ['회의명','주최자','개설 시각','종료 시각','자료'])head.append(el('th',x));const thead=el('thead');thead.append(head);table.append(thead);const body=el('tbody');for(const r of list.filter(x=>x.ended).slice(0,30)){const tr=el('tr');for(const v of [r.title,r.host,date(r.created),date(r.ended)])tr.append(el('td',v));{const td=el('td');if(r.hostControl)td.append(btn('회의 자료',()=>openWorkspace(r.id,null,true)));tr.append(td)}body.append(tr)}table.append(body);history.append(table);
 const invite=new URLSearchParams(location.search).get('meeting');if(!document.body.classList.contains('klive')&&invite&&list.some(r=>r.id===invite&&!r.ended)){const target=list.find(r=>r.id===invite);if(!window.KomscoMeeting.invited){window.KomscoMeeting.invited=true;await join(target)}}
}
async function join(r){
 if(room||joining)return;stopDeviceTest();show('meet-device-panel',false);closeWorkspace();error('');joining=true;const e=++epoch;
 try{const j=await api(path(r.id,'join'),'POST',{});if(e!==epoch||!enabled){api(path(r.id,'leave'),'POST',{member:j.member},true).catch(()=>{});return}room=r;member=j.member;cursor=0;show('meeting-home',false);show('meeting-call');show('meet-wait');show('meet-active',false);txt('meet-call-title',r.title);if($('meet-room-code'))txt('meet-room-code','회의 번호 '+(r.code||r.id));document.dispatchEvent(new CustomEvent('kl-meeting-state',{detail:{active:true}}));txt('meet-status','회의 입장 확인 중');if(r.hostControl&&j.admitted)pollAdmission(e);poll(e)}
 finally{joining=false}
}
function peer(id,name){
 if(peers.has(id))return peers.get(id);
 const pc=new RTCPeerConnection({iceServers:ice,bundlePolicy:'max-bundle'}),p={pc,remote:new MediaStream(),pending:[],offerStarted:false};peers.set(id,p);const t=tile(id,name);t.video.srcObject=p.remote;t.video.hidden=true;
 if(member<id){p.audio=pc.addTransceiver('audio',{direction:'sendrecv'}).sender;p.video=pc.addTransceiver('video',{direction:'sendrecv'}).sender;
 if(localAudio)p.audio.replaceTrack(localAudio).catch(error);if(screenTrack||localVideo)p.video.replaceTrack(screenTrack||localVideo).catch(error);}
 pc.ontrack=ev=>{ev.track.onunmute=()=>syncPeerTracks(id,p);syncPeerTracks(id,p,ev.track)};
 pc.onicecandidate=ev=>{if(ev.candidate&&room&&peers.get(id)===p)act('signal',{kind:'ice',to:id,candidate:ev.candidate.toJSON()}).catch(e=>{if(e.status!==404&&e.status!==410)error(e)})};
 pc.onconnectionstatechange=()=>{t.box.dataset.connection=pc.connectionState;if(pc.connectionState==='failed')txt('meet-media-note','일부 연결 실패 · 네트워크/TURN 설정을 확인하고 다시 입장하세요.')};
 return p
}
// A browser can create additional transceivers when accepting an offer after
// pre-allocating senders. Select the actively negotiated, unmuted receiver,
// not an unused receiver or just the last ontrack event.
function syncPeerTracks(id,p,observed){if(peers.get(id)!==p)return;
 const tracks=p.pc.getTransceivers().filter(x=>['recvonly','sendrecv'].includes(x.currentDirection)).map(x=>x.receiver.track).filter(x=>x.readyState==='live');
 if(observed&&observed.readyState==='live'&&!tracks.includes(observed))tracks.push(observed);
 const select=kind=>{const list=tracks.filter(x=>x.kind===kind);return list.find(x=>!x.muted)||list[0]};
 const audio=select('audio');if(audio)audioRouter.attach(id,audio);
 const video=select('video'),t=tiles.get(id);if(video&&t){if(!p.remote.getVideoTracks().includes(video)){for(const x of p.remote.getTracks())p.remote.removeTrack(x);p.remote.addTrack(video)}if(!video.muted){t.video.hidden=false;t.avatar.hidden=true;t.video.play().catch(()=>{})}}
}
async function sendOffer(id,p){if(p.offerStarted)return;p.offerStarted=true;try{await p.pc.setLocalDescription(await p.pc.createOffer());if(peers.get(id)===p&&room)await act('signal',{to:id,kind:'offer',sdp:p.pc.localDescription.sdp})}catch(e){if(room&&peers.has(id))error(e)}}
async function handleEvent(ev,roster){
 const info=roster.find(x=>x.id===ev.from);if(!info||ev.from===member)return;const p=peer(ev.from,info.name);
 if(ev.kind==='ice'){if(p.pc.remoteDescription)await p.pc.addIceCandidate(ev.candidate);else p.pending.push(ev.candidate);return}
 if(ev.kind==='offer'&&p.pc.signalingState!=='stable')throw Error('회의 신호 충돌 · 다시 입장해 주세요.');
 await p.pc.setRemoteDescription({type:ev.kind,sdp:ev.sdp});for(const c of p.pending.splice(0))await p.pc.addIceCandidate(c);
 if(ev.kind==='offer'){for(const tr of p.pc.getTransceivers()){const kind=tr.receiver.track.kind;if(!['audio','video'].includes(kind))continue;tr.direction='sendrecv';p[kind]=tr.sender;await tr.sender.replaceTrack(kind==='audio'?localAudio:screenTrack||localVideo)}await p.pc.setLocalDescription(await p.pc.createAnswer());if(room&&peers.get(ev.from)===p)await act('signal',{to:ev.from,kind:'answer',sdp:p.pc.localDescription.sdp})}
}
async function manage(action,target){try{const result=await api(path(room.id,'manage'),'POST',{action,target,autoMinutes:action==='end'&&!!$('meet-auto-minutes')?.checked});if(result.pending)txt('meet-media-note','일부 SFU 오디오 권한 변경 확인 대기 중');if(action==='end')await leave(false)}catch(e){error(e)}}
// Admission is independent of RTP setup. Keep unchanged buttons in the DOM
// so a polling refresh cannot replace a button while a host is clicking it.
function renderWaiting(d){
 const host=!!(d.admitted&&d.room.hostControl),list=host?(d.waiting||[]):[],waiting=$('meet-waiting');
 show('meet-waiting-box',host);
 const key=JSON.stringify([host,list.map(x=>[x.id,x.name])]);
 if(waitingKey===key)return;
 const hasNew=list.some(x=>!waitingIds.has(x.id));waitingIds=new Set(list.map(x=>x.id));waitingKey=key;
 waiting.replaceChildren();
 for(const x of list){const row=el('div',undefined,'meet-person');row.dataset.waitingId=x.id;row.append(el('b',x.name),btn('승인',()=>manage('admit',x.id),'secondary'),btn('거절',()=>manage('deny',x.id),'danger'));waiting.append(row)}
 if(host&&!list.length)waiting.append(el('p','대기 중인 참가자 없음','muted'));
 if(hasNew)document.dispatchEvent(new CustomEvent('kl-waiting-changed',{detail:{count:list.length}}));
}
// The host's admission roster uses its own read-only API and loop. Never
// wait for SDP/ICE/SFU operations before updating the approval buttons.
async function pollAdmission(e){
 if(e!==epoch||!room||!room.hostControl)return;
 try{
  const d=await api(path(room.id,'admission')+'?member='+encodeURIComponent(member));
  if(e!==epoch||!room)return;
  renderWaiting(d);
 }catch(err){
  if(e!==epoch||!room)return;
  if([401,403,404,410].includes(err.status)){renderWaiting({admitted:false,room:{hostControl:false}});return}
  // Transient failures must not discard the last known roster.
  console.warn('Admission roster retry:',err?.message||'unknown error');
 }
 if(e===epoch&&room)admissionTimer=setTimeout(()=>pollAdmission(e),650);
}
// Render the server's reaction on the corresponding tile, even if an SFU
// publication is missing or its attachment failed. Expire locally as a fallback.
function clearReaction(t){
 clearTimeout(t.reactionTimer);t.reactionTimer=null;t.reactionKey=null;
 t.reaction.textContent='';t.reaction.hidden=true;
}
function renderReactions(roster){
 for(const info of roster){
  const t=tiles.get(info.id);if(!t)continue;
  const emoji=studio.reactions[info.reaction?.kind];
  if(!emoji){clearReaction(t);continue}
  const key=info.reaction.kind+':'+info.reaction.until;
  if(t.reactionKey===key)continue;
  clearReaction(t);t.reactionKey=key;t.reaction.textContent=emoji;t.reaction.hidden=false;
  t.reactionTimer=setTimeout(()=>{if(t.reactionKey===key){t.reaction.hidden=true;t.reaction.textContent='';t.reactionTimer=null}},5000);
 }
}
function renderRoster(d){
 const roster=d.peers;renderReactions(roster);lastRoster=roster;audioRouter.setRoster(roster,member);txt('meet-count',roster.length);show('meet-host-audio',d.room.hostControl);const query=$('meet-roster-search').value.trim().toLowerCase();const area=$('meet-participants');area.replaceChildren();
 for(const info of roster){const matches=!query||info.name.toLowerCase().includes(query);const row=el('div',undefined,'meet-person'),text=el('div');row.dataset.mic=String(info.mic);const avatar=el('span',info.name.slice(0,1),'kl-roster-avatar');avatar.dataset.tone=String([...info.name].reduce((n,c)=>n+c.codePointAt(0),0)%5);row.append(avatar);text.className='kl-roster-info';text.append(el('b',info.name+(info.id===member?' (나)':'')),el('small',[info.host?'주최자':'참가자',info.hostMuted?'진행자 음소거':info.mic?'마이크':info.audioConnected?'음소거':'영상 전용',info.hand?'손들기':'',info.share?'공유 중':''].filter(Boolean).join(' · ')));row.append(text);
  if(d.room.hostControl&&!info.host&&info.id!==member){const actions=el('div',undefined,'meet-person-actions');actions.append(btn(info.hostMuted?'발언 허용':'음소거',()=>manage(info.hostMuted?'allow-mic':'mute',info.id),'secondary'),btn('퇴장',()=>{if(confirm(info.name+' 참가자를 퇴장시키시겠습니까?'))manage('kick',info.id)},'danger'));row.append(actions)}if(matches)area.append(row);
  if(info.id!==member){const t=tiles.get(info.id);if(t){t.box.dataset.mic=String(info.mic);t.box.dataset.share=String(info.share);t.box.dataset.hand=String(info.hand);t.state.textContent=[info.mic?'마이크':'음소거',info.share?'화면 공유':info.cam?'카메라':'카메라 꺼짐',info.hand?'손들기':''].filter(Boolean).join(' · ');t.video.hidden=!(info.cam||info.share);t.avatar.hidden=!t.video.hidden}}
 }
 updateSpeaker(roster);updateLayout(roster);updateQuality();
 const chat=$('meet-chat');for(const x of d.chat){if(x.id<=chatLast)continue;const row=el('div',undefined,'meet-message');row.append(el('b',x.from),el('small',new Date(x.at).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'})),el('p',x.text));chat.append(row);document.dispatchEvent(new CustomEvent('kl-chat-message',{detail:{from:x.from}}));chatLast=x.id;while(chat.children.length>100)chat.firstChild.remove();chat.scrollTop=chat.scrollHeight}
}
async function poll(e){if(e!==epoch||!room)return;
 try{
  const d=await api(path(room.id,'poll')+'?member='+encodeURIComponent(member)+'&since='+cursor);
  if(e!==epoch||!room)return;failures=0;room=d.room;const wasMuted=hostMuted;hostMuted=!!d.audio?.hostMuted;if(hostMuted&&!wasMuted){if(localAudio||audioBusy){if(room.mode==='sfu')stopMicFromHost();else await stopMic();txt('meet-media-note','진행자가 마이크를 음소거했습니다. 발언 허용 후 직접 켜세요.')}}if(audioConnected&&!d.audio?.connected&&!audioBusy&&Date.now()-lastAudioAction>1600){if(room.mode==='sfu')disconnectAudio(false).catch(error);else await disconnectAudio(false)}refreshAudio();txt('meet-recording-indicator',d.recording?'녹화/중계 진행 또는 상태 확인 중':'');txt('meet-status',d.admitted?(d.room.locked?'회의 잠금 · ':'')+'회의 진행 중':'주최자 입장 승인 대기');$('meet-status').title='';
  show('meet-lock',d.admitted&&d.room.hostControl);show('meet-end',d.admitted&&d.room.hostControl);txt('meet-lock',d.room.locked?'잠금 해제':'회의 잠금');
  if(d.admitted){if(!admitted){admitted=true;ice=d.ice;if(room.mode==='sfu')await connectSFU(e);if(e!==epoch||!room)return;show('meet-wait',false);show('meet-active');syncLocal()}
   const roster=d.peers;if(room.mode==='sfu'){renderSFUControl(d);if(wsRoom===room.id)show('meet-workspace');}else{renderEnterprise(d);for(const id of [...peers.keys()])if(!roster.some(x=>x.id===id))drop(id);
   for(const x of roster){if(x.id===member)continue;const p=peer(x.id,x.name);if(member<x.id&&!p.offerStarted&&!p.pc.remoteDescription)sendOffer(x.id,p)}
   for(const ev of d.events){if(e!==epoch)return;try{await handleEvent(ev,roster)}catch(err){error(err)}cursor=ev.seq}
   if(e!==epoch||!room)return;for(const [id,p] of peers)syncPeerTracks(id,p);renderRoster(d);}
  }
 }catch(err){if(e!==epoch)return;if([401,403,404,410,409].includes(err.status)||++failures>=3){error(err);await leave(false);return}txt('meet-status','연결 재시도 중');$('meet-status').title=err?.message||'회의 연결 실패'}
 if(e===epoch&&room)timer=setTimeout(()=>poll(e),650);
}
async function replace(kind,track){if(sfuRoom){const sources=LivekitClient.Track.Source,src=kind==='audio'?sources.Microphone:track&&track===screenTrack?sources.ScreenShare:sources.Camera;const p=sfuRoom.localParticipant;for(const old of kind==='audio'?[sources.Microphone]:[sources.Camera,sources.ScreenShare]){const existing=p.getTrackPublication(old);if(existing?.track)await p.unpublishTrack(existing.track,false)}if(track)await p.publishTrack(track,{source:src,simulcast:kind==='video'});return}await Promise.all([...peers.values()].map(p=>p[kind]?.replaceTrack(track).catch(error)))}
async function startCamera(){
 const p=profile(),selected=$('meet-camera-device').value,gen=epoch;
 if(!navigator.mediaDevices?.getUserMedia)throw Error('카메라는 HTTPS 또는 localhost에서 이용하세요.');
 const stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{width:{ideal:p.width},height:{ideal:p.height},frameRate:{ideal:p.fps,max:30},...(selected?{deviceId:{exact:selected}}:{facingMode:{ideal:facing}})}});
 const raw=stream.getVideoTracks()[0];if(gen!==epoch||!room){raw.stop();return}
 rawCamera=raw;if(effects.mode.startsWith('ai-')){optionalText('meet-effect-status','AI 인물 분리 모델 준비 중…');txt('meet-media-note','AI 영상 효과 준비 중 · 카메라 송출 전 대기') }
 try{const track=await fx.start(raw,effects.mode,effects.light,p,err=>{if(rawCamera===raw){error(err);stopCameraCapture();if(!screenTrack)replace('video',null);syncLocal();announce()}});if(gen!==epoch||rawCamera!==raw){track.stop();return}localVideo=track;
 raw.onended=()=>{if(rawCamera===raw){stopCameraCapture();if(!screenTrack)replace('video',null);syncLocal();announce()}};
 if(!screenTrack)await replace('video',track);optionalText('meet-effect-status',(effects.mode==='off'&&effects.light===100?'원본 카메라 송출 중':'기기 내 영상 효과 송출 중')+' · '+({user:'전면',environment:'후면'}[raw.getSettings().facingMode]||'카메라 방향 확인 불가'));
 }catch(err){if(rawCamera===raw){stopCameraCapture();if(!screenTrack)await replace('video',null);optionalText('meet-effect-status','영상 효과 실패 · 원본 영상은 자동 송출하지 않습니다. 효과를 끄고 다시 켜세요.')}throw err}
}
async function device(kind,restart=false){
 if(kind==='audio')return toggleMic();
 if(!admitted||devicesBusy||(room?.mode==='sfu'&&!sfuRoom))return;devicesBusy=true;const e=epoch;
 try{stopDeviceTest();const was=!!localVideo;if(was){stopCameraCapture();if(!screenTrack)await replace('video',null)}
 if(!was||restart)await startCamera();
 if(e===epoch){syncLocal();await announce();txt('meet-media-note','장치 설정이 반영되었습니다.')}
 }catch(err){if(e===epoch){syncLocal();await announce();error(err)}}finally{if(e===epoch)devicesBusy=false}
}
async function stopShare(){if(screenTrack){screenTrack.stop();screenTrack=null;await replace('video',localVideo);syncLocal();await announce()}}
async function share(){if(!admitted||devicesBusy||(room?.mode==='sfu'&&!sfuRoom))return;devicesBusy=true;const e=epoch;try{if(screenTrack){await stopShare();return}if(!navigator.mediaDevices?.getDisplayMedia)throw Error('이 브라우저는 화면 공유를 지원하지 않습니다.');const stream=await navigator.mediaDevices.getDisplayMedia({video:true,audio:false});if(e!==epoch||!room){stream.getTracks().forEach(t=>t.stop());return}screenTrack=stream.getVideoTracks()[0];screenTrack.onended=()=>{if(e===epoch)stopShare().catch(error)};await replace('video',screenTrack);syncLocal();await announce()}catch(err){if(e===epoch)error(err)}finally{if(e===epoch)devicesBusy=false}}
function refreshAudio(){
 audioRouter.setState({enabled:audioConnected&&sound&&!guardLatched,half:halfDuplex,talking:!!localAudio,volume:Number($('meet-volume').value)/100});
 $('meet-audio-group').disabled=audioConnected||audioBusy||disconnecting;$('meet-mic').disabled=forcedMicStopping||(hostMuted&&!localAudio);
 const badge=$('meet-audio-badge');badge.dataset.state=guardLatched?'protected':audioConnected?'active':'off';
 badge.textContent=guardLatched?'음성 보호 작동':audioConnected?(halfDuplex?'교대 발언':'오디오 연결'):'영상 전용';
 $('meet-mic').setAttribute('aria-label',hostMuted?'진행자 음소거':localAudio?'마이크 끄기':'마이크 켜기');
 $('meet-sound').title=halfDuplex&&localAudio?'교대 발언: 발언 중 스피커 자동 차단':sound?'스피커 끄기':'스피커 켜기';
 updateButtons();
}
async function ensureAudio(){
 if(!admitted||!room||disconnecting||forcedMicStopping)throw Error('회의 입장 또는 오디오 종료 확인 후 이용하세요.');
 if(room.mode==='sfu'&&!sfuRoom)throw Error('SFU 연결을 기다려 주세요.');
 if(guardLatched)throw Error('오디오 설정에서 음성 보호를 수동 해제하세요.');
 if(audioConnected)return;const rid=room.id,mid=member,gen=audioEpoch,e=epoch;
 const r=await act('audio',{connected:true,group:$('meet-audio-group').value});if(gen!==audioEpoch||e!==epoch||rid!==room?.id){api(path(rid,'audio'),'POST',{member:mid,connected:false,group:''}).catch(()=>{});throw Error('오디오 연결 취소')}
 audioConnected=r.connected;hostMuted=!!r.hostMuted;lastAudioAction=Date.now();refreshAudio()
}
// Stop the physical microphone immediately. The pending SFU unpublication
// may finish later, but cannot reopen a microphone or block room polling.
function stopMicFromHost(){
 if(forcedMicStopping)return;
 const e=epoch;forcedMicStopping=true;
 stopMic().catch(err=>{if(e===epoch)error(err)}).finally(()=>{if(e===epoch){forcedMicStopping=false;refreshAudio()}});
}
async function stopMic(){
 const e=epoch,old=localAudio;localAudio=null;stopSTT();audioRouter.stopMonitor();if(old){old.enabled=false;old.stop();try{await replace('audio',null)}catch(err){if(e===epoch)error(err)}}if(e!==epoch)return;refreshAudio();if(room&&admitted){syncLocal();await announce()}
}
async function disconnectAudio(notify=true){
 if(disconnecting)return;disconnecting=true;audioEpoch++;const e=epoch,rid=room?.id,mid=member,was=audioConnected||audioBusy||disconnecting;audioConnected=false;sound=false;audioRouter.setState({enabled:false});audioRouter.stopSpeakerTest();lastAudioAction=Date.now();
 const pending=stopMic();refreshAudio();await pending;if(notify&&was&&rid&&mid)try{await api(path(rid,'audio'),'POST',{member:mid,connected:false,group:$('meet-audio-group').value})}catch(e){error(e)}
 if(e===epoch){disconnecting=false;refreshAudio()}
}
function describeAEC(track){const a=track.getSettings();txt('meet-aec-status','에코 제거 '+((a.echoCancellation===true||a.echoCancellation==='all'||a.echoCancellation==='remote-only')?'활성':a.echoCancellation===false?'비활성':'확인 불가')+' · 소음 억제 '+(a.noiseSuppression===true?'활성':'확인 필요')+' · 자동 이득 '+(a.autoGainControl===true?'활성':'확인 필요'));return a}
async function toggleMic(){
 if(audioBusy||disconnecting||forcedMicStopping||!admitted)return;if(localAudio){audioBusy=true;try{await stopMic()}finally{audioBusy=false;refreshAudio()}return}
 if(hostMuted){error('진행자가 마이크를 음소거했습니다.');return}
 audioBusy=true;const gen=audioEpoch,e=epoch;let stream=null;
 try{stopDeviceTest();audioRouter.stopSpeakerTest();await ensureAudio();if(hostMuted)throw Error('진행자 음소거 상태입니다.');
  if(!navigator.mediaDevices?.getUserMedia)throw Error('HTTPS 또는 localhost에서 마이크를 사용할 수 있습니다.');
  stream=await navigator.mediaDevices.getUserMedia({audio:KomscoAudio.constraints($('meet-input-device').value),video:false});const track=stream.getAudioTracks()[0];
  if(gen!==audioEpoch||e!==epoch||hostMuted||!audioConnected||!room){track.stop();return}
  const settings=describeAEC(track);if(!halfDuplex&&settings.echoCancellation!==true&&settings.echoCancellation!=='all'&&settings.echoCancellation!=='remote-only'){track.stop();throw Error('에코 제거를 확인할 수 없습니다. 오디오 설정에서 교대 발언 모드를 선택하세요.')}
  // In half-duplex, mute remote playback before any local microphone publication.
  if(halfDuplex)audioRouter.setState({half:true,talking:true});localAudio=track;refreshAudio();await replace('audio',track);
  if(gen!==audioEpoch||e!==epoch||hostMuted||!audioConnected){track.stop();if(localAudio===track)await stopMic();return}
  track.onended=()=>{if(localAudio===track)stopMic().catch(error)};audioRouter.monitor(track).catch(e=>txt('meet-device-check','입력 분석 미지원: '+e.message));syncLocal();await announce();refreshDevices().catch(()=>{});txt('meet-media-note','마이크 연결 완료');
 }catch(err){if(e===epoch){if(stream&&!localAudio)stream.getTracks().forEach(t=>t.stop());if(localAudio)await stopMic();if(audioConnected&&!sound)await disconnectAudio();error(err)}}finally{if(e===epoch){audioBusy=false;refreshAudio()}}
}
async function toggleSound(){
 if(audioBusy||disconnecting||!admitted)return;if(sound){sound=false;refreshAudio();return}audioBusy=true;try{stopDeviceTest();await ensureAudio();if(!audioConnected||disconnecting)return;sound=true;refreshAudio();if(halfDuplex&&localAudio)txt('meet-media-note','교대 발언 중에는 스피커가 자동 차단됩니다.')}catch(e){error(e)}finally{audioBusy=false;refreshAudio()}
}
function stopDeviceTest(){
 diagnosing=false;testGeneration++;clearTimeout(testTimer);if(testTrack){testTrack.stop();testTrack=null;audioRouter.stopMonitor()}if(testCamera){testCamera.getTracks().forEach(t=>t.stop());testCamera=null}const v=$('meet-test-video');v.pause();v.srcObject=null;show('meet-test-video',false);audioRouter.stopSpeakerTest();
}
async function refreshDevices(){
 if(!navigator.mediaDevices?.enumerateDevices)throw Error('장치 조회를 지원하지 않습니다.');const all=await navigator.mediaDevices.enumerateDevices();
 for(const [id,kind,label] of [['meet-input-device','audioinput','마이크'],['meet-output-device','audiooutput','스피커'],['meet-camera-device','videoinput','카메라']]){
  const sel=$(id),old=sel.value;sel.replaceChildren(new Option('시스템 기본 '+label,''));const seen=new Set(['','default']);
  for(const d of all.filter(x=>x.kind===kind)){if(seen.has(d.deviceId))continue;seen.add(d.deviceId);sel.append(new Option(d.label||label+' '+sel.options.length,d.deviceId))}
  if([...sel.options].some(x=>x.value===old))sel.value=old;else if(old){sel.value='';if(id==='meet-input-device'&&localAudio)await stopMic();if(id==='meet-output-device'){sound=false;audioRouter.setSink('');refreshAudio()}}
  if(id==='meet-output-device')sel.disabled=typeof HTMLMediaElement.prototype.setSinkId!=='function'
 }
}
async function testMicrophone(diagnostic=false){
 if(localAudio||audioBusy){error('회의 마이크를 끈 뒤 테스트하세요.');return}stopDeviceTest();const gen=testGeneration;if(diagnostic){diagnosing=true;diagPeak=0;diagSettings=null;optionalText('meet-diagnose-result','4초 동안 평소 목소리로 말해 주세요.')}
 try{if(!navigator.mediaDevices?.getUserMedia)throw Error('HTTPS 또는 localhost가 필요합니다.');const st=await navigator.mediaDevices.getUserMedia({audio:KomscoAudio.constraints($('meet-input-device').value),video:false});if(gen!==testGeneration){st.getTracks().forEach(t=>t.stop());return}testTrack=st.getAudioTracks()[0];diagSettings=describeAEC(testTrack);await audioRouter.monitor(testTrack,{test:true});if(gen!==testGeneration)return;txt('meet-device-check','4초 동안 말을 해 보세요. 입력 막대만 표시되며 전송하지 않습니다.');refreshDevices().catch(()=>{});testTimer=setTimeout(()=>{if(diagnostic){const aec=[true,'all','remote-only'].includes(diagSettings?.echoCancellation);optionalText('meet-diagnose-result','입력 '+(diagPeak<.008?'매우 작음 — 장치 확인':diagPeak>.65?'매우 큼 — 입력 낮추기':'감지됨')+' · 에코 제거 '+(aec?'활성 확인':'미확인 — 교대 발언 권장')+' · 스피커 시험음은 별도 확인')}stopDeviceTest();txt('meet-device-check','마이크 테스트 종료')},4000)}
 catch(e){if(gen===testGeneration){stopDeviceTest();error(e)}}
}
async function testCameraPreview(){
 if(localVideo||devicesBusy){error('회의 카메라를 먼저 끈 뒤 테스트하세요.');return}stopDeviceTest();const gen=testGeneration;try{const stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{width:{ideal:640},height:{ideal:360},...($('meet-camera-device').value?{deviceId:{exact:$('meet-camera-device').value}}:{})}});if(gen!==testGeneration){stream.getTracks().forEach(t=>t.stop());return}testCamera=stream;const v=$('meet-test-video');v.muted=true;v.srcObject=stream;show('meet-test-video');await v.play();if(gen!==testGeneration)return;txt('meet-device-check','카메라 미리보기: 서버 전송 없이 10초 뒤 종료합니다.');refreshDevices().catch(()=>{});testTimer=setTimeout(()=>{stopDeviceTest();txt('meet-device-check','카메라 테스트 종료')},10000)}catch(e){if(gen===testGeneration){stopDeviceTest();error(e)}}
}
function openDevicePanel(){show('meet-device-panel');refreshDevices().catch(e=>txt('meet-device-check',e.message));$('meet-device-panel').scrollIntoView({block:'nearest'})}
function updateLayout(roster=[]){
 $('meet-grid').dataset.count=String([...tiles.values()].filter(t=>!t.box.classList.contains('meet-hidden-video')).length);$('meet-grid').dataset.focus=String(focusLayout);
 if(pinId&&!tiles.has(pinId))pinId=null;if(pinId&&tiles.get(pinId)?.box.classList.contains('meet-hidden-video'))pinId=null;const highlighted=focusLayout?(pinId||roster.find(x=>x.share)?.id||(autoSpeaker&&tiles.has(speakerId)&&!tiles.get(speakerId).box.classList.contains('meet-hidden-video')?speakerId:null)||[...tiles.keys()].find(x=>x!==member)||member):null;
 for(const [id,t] of tiles){t.box.classList.toggle('meet-pinned',id===highlighted);t.box.querySelector('.meet-pin').textContent=pinId===id?'고정 해제':'고정'}
 $('meet-layout-switch').setAttribute('aria-pressed',String(focusLayout));$('meet-layout-switch').textContent=focusLayout?'갤러리 보기':'발표자 강조';
}
function updateSpeaker(roster){
 const levels=[];for(const x of roster){if(!x.mic||!x.audioConnected||x.hostMuted)continue;
 let level=x.id===member?localLevel:0;
 if(x.id!==member){if(sfuRoom)level=sfuRoom.remoteParticipants.get(x.id)?.audioLevel||0;else{for(const rec of peers.get(x.id)?.pc.getReceivers()||[]){if(rec.track.kind==='audio'){for(const src of rec.getSynchronizationSources?.()||[])if(performance.now()-src.timestamp<1500)level=Math.max(level,src.audioLevel||0)}}}}
 levels.push({id:x.id,level})}
 speakerId=speaker.pick(levels,performance.now());for(const [id,t] of tiles)t.box.dataset.speaking=String(autoSpeaker&&speakerId===id);
}
async function tuneCamera(){
 const raw=rawCamera;if(!raw||qualityBusy)return;const p=profile(),gen=epoch;qualityBusy=true;try{await raw.applyConstraints({width:{ideal:p.width},height:{ideal:p.height},frameRate:{ideal:p.fps,max:p.fps}});if(raw!==rawCamera||gen!==epoch)return;fx.profile=p;
 for(const peer of peers.values()){const sender=peer.video;if(!sender?.track||screenTrack)continue;try{const params=sender.getParameters();if(params.encodings?.length){for(const enc of params.encodings)enc.maxBitrate=p.bitrate;await sender.setParameters(params)}}catch{}}
 optionalText('meet-effect-status','카메라 화질: '+p.label+' · '+p.width+'×'+p.height+' 목표');
 }catch{optionalText('meet-effect-status','카메라 장치가 요청 화질을 지원하지 않아 현재 화질을 유지합니다.')}finally{qualityBusy=false}
}
async function updateQuality(){if(Date.now()-lastQuality<3000)return;lastQuality=Date.now();const e=epoch;let rtt=[],jitter=[],loss=[],bw=[];try{
 if(sfuRoom){const status=sfuRoom.localParticipant.connectionQuality;txt('meet-net-quality','연결 품질: '+({excellent:'우수',good:'양호',poor:'불안정',lost:'연결 끊김'}[status]||'측정 대기')+' · '+profile().label);
 const before=quality.index;if(qualityMode==='auto'&&['excellent','good','poor','lost'].includes(status)){quality.sample(status==='poor'||status==='lost'?{rtt:400}:{rtt:status==='excellent'?80:190});if(before!==quality.index)await tuneCamera()}return}
 for(const [id,p] of peers){for(const st of (await p.pc.getStats()).values()){
 if(st.type==='candidate-pair'&&st.state==='succeeded'&&st.nominated){if(typeof st.currentRoundTripTime==='number')rtt.push(st.currentRoundTripTime*1000);if(typeof st.availableOutgoingBitrate==='number')bw.push(st.availableOutgoingBitrate)}
 if(st.type==='inbound-rtp'&&st.kind==='audio'&&typeof st.jitter==='number')jitter.push(st.jitter*1000);
 if(st.type==='remote-inbound-rtp'&&st.kind==='video'&&typeof st.fractionLost==='number')loss.push(Math.max(0,st.fractionLost))
 }}
 if(e!==epoch)return;const before=quality.index;if(qualityMode==='auto')quality.sample({rtt:Math.max(0,...rtt),loss:Math.max(0,...loss),bandwidth:Math.min(Infinity,...bw),known:rtt.length>0||loss.length>0||bw.length>0});if(before!==quality.index)await tuneCamera();
 if(e===epoch)txt('meet-net-quality',(rtt.length?'RTT 최대 '+Math.round(Math.max(...rtt))+'ms'+(jitter.length?' · 지터 '+Math.round(Math.max(...jitter))+'ms':''):'연결 품질 측정 대기')+' · '+profile().label)
 }catch{}}
function audioInit(){
 $('meet-preflight').onclick=openDevicePanel;$('meet-audio-settings').onclick=openDevicePanel;$('meet-device-close').onclick=()=>{stopDeviceTest();show('meet-device-panel',false)};
 $('meet-device-refresh').onclick=()=>refreshDevices().catch(error);$('meet-test-mic').onclick=()=>testMicrophone(false);$('meet-test-camera').onclick=testCameraPreview;
 $('meet-test-speaker').onclick=async()=>{if(localAudio||audioBusy||testTrack){error('마이크 및 마이크 테스트를 먼저 종료하세요.');return}try{await audioRouter.speakerTest();txt('meet-device-check','짧은 테스트 음을 재생했습니다. 실제 출력 여부를 확인하세요.')}catch(e){error(e)}};
 $('meet-input-device').onchange=()=>{stopDeviceTest();if(localAudio)stopMic().catch(error);txt('meet-device-check','장치 변경: 마이크를 다시 켜세요.')};
 $('meet-camera-device').onchange=()=>{stopDeviceTest();if(localVideo)device('video',true).catch(error)};
 $('meet-output-device').onchange=()=>{audioRouter.setSink($('meet-output-device').value);txt('meet-device-check','스피커 출력 장치 변경')};
 $('meet-volume').oninput=()=>{txt('meet-volume-label',$('meet-volume').value+'%');refreshAudio()};
 $('meet-audio-mode').onchange=async()=>{halfDuplex=$('meet-audio-mode').value==='half';if(!halfDuplex&&localAudio&&![true,'all','remote-only'].includes(localAudio.getSettings().echoCancellation)){sound=false;await stopMic()}refreshAudio()};
 $('meet-audio-off').onclick=()=>disconnectAudio().catch(error);$('meet-reset-guard').onclick=()=>{if(audioConnected||localAudio||sound){error('오디오 연결을 해제한 뒤 보호를 해제하세요.');return}guardLatched=false;audioRouter.resetGuard();show('meet-feedback-alert',false);refreshAudio();txt('meet-device-check','보호 해제됨. 마이크·스피커는 직접 다시 연결하세요.')};
 $('meet-mute-all').onclick=()=>manage('mute-all');$('meet-allow-all').onclick=()=>manage('allow-all');
 $('meet-layout-switch').onclick=()=>{focusLayout=!focusLayout;pinId=null;updateLayout()};
 document.addEventListener('keydown',e=>{if(!admitted||e.repeat||e.ctrlKey||e.metaKey||!e.altKey||/INPUT|TEXTAREA|SELECT|BUTTON/.test(e.target.tagName)||e.target.isContentEditable)return;const key=e.key.toLowerCase();if(['m','v','s'].includes(key)){e.preventDefault();if(key==='m')toggleMic();if(key==='v')device('video');if(key==='s')toggleSound()}});
 if($('meet-auto-speaker')){
 $('meet-auto-speaker').onclick=()=>{autoSpeaker=!autoSpeaker;$('meet-auto-speaker').setAttribute('aria-pressed',String(autoSpeaker));updateSpeaker(lastRoster);updateLayout(lastRoster)};
 $('meet-camera-flip').onclick=()=>{facing=facing==='user'?'environment':'user';$('meet-camera-device').value='';optionalText('meet-effect-status',facing==='user'?'전면 카메라 요청':'후면 카메라 요청');if(localVideo)device('video',true)};
 $('meet-effects').onclick=openDevicePanel;
 $('meet-brightness').oninput=()=>txt('meet-brightness-label',$('meet-brightness').value+'%');
 $('meet-apply-video').onclick=async()=>{if(devicesBusy)return;effects={mode:$('meet-background').value,light:Number($('meet-brightness').value)};qualityMode=$('meet-quality-mode').value;if(localVideo)await device('video',true);else optionalText('meet-effect-status','설정 저장 · 카메라를 켜면 적용됩니다.')};
 $('meet-diagnose').onclick=()=>testMicrophone(true);$('meet-diagnose-speaker').onclick=()=>{$('meet-speaker-confirm').checked=false;$('meet-test-speaker').click()};
 document.querySelectorAll('[data-reaction]').forEach(b=>b.onclick=()=>{if(admitted)act('reaction',{kind:b.dataset.reaction}).catch(error)});
 }
 navigator.mediaDevices?.addEventListener?.('devicechange',()=>refreshDevices().catch(()=>{}));refreshAudio()
}
let enterpriseViewKey='',groupRosterKey='',captionOn=false,moving=false,scheduleEditing=null;
function resetEnterprise(){enterpriseViewKey=groupRosterKey='';captionOn=false;if(!$('meet-enterprise-panel'))return;show('meet-enterprise-panel',false);show('meet-live-caption',false);show('meet-return-main',false);$('meet-enterprise-toggle').setAttribute('aria-expanded','false');$('meet-caption-toggle').setAttribute('aria-pressed','false');$('meet-auto-minutes').checked=false;txt('meet-enterprise-alert','');$('meet-poll-list').replaceChildren();$('meet-group-list').replaceChildren();$('meet-group-members').replaceChildren();$('meet-poll-form').reset();$('meet-group-form').reset()}
async function enterpriseAction(action,data={}){try{await act('enterprise',{action,...data})}catch(e){optionalText('meet-enterprise-alert',e.message);error(e)}}
async function switchRoom(target){
 if(moving||!room||!admitted||!confirm('회의방을 이동합니다. 현재 마이크와 카메라가 종료됩니다. 계속할까요?'))return;
 moving=true;const old=room.id,mid=member;
 try{await leave(false);try{await api(path(old,'leave'),'POST',{member:mid})}catch(e){if(e.status!==410)throw e}const list=await api('meetings'),dest=list.find(x=>x.id===target&&!x.ended);if(!dest)throw Error('이동 대상 회의가 종료되었거나 권한이 없습니다.');await join(dest)}
 catch(e){error(e)}finally{moving=false}
}
function renderPollCards(target,polls,live=false,host=false){target.replaceChildren();for(const p of polls||[]){const c=el('article',undefined,'kl-enterprise-card');c.append(el('h4',p.question),el('small',p.closed?'투표 종료':'투표 진행 중'));p.choices.forEach((choice,i)=>{const row=el('div',undefined,'kl-poll-choice');row.append(el('span',choice+(p.mine===i?' · 내 선택':'')));if(p.counts)row.append(el('b',String(p.counts[i])+'표'));if(live&&!p.closed)row.append(btn(p.mine===i?'선택됨':'선택',()=>enterpriseAction('vote',{id:p.id,choice:i}),p.mine===i?'secondary':'ghost'));c.append(row)});if(live&&host&&!p.closed)c.append(btn('투표 종료',()=>enterpriseAction('poll-close',{id:p.id}),'danger'));target.append(c)}if(!target.children.length)target.append(el('p','등록된 투표가 없습니다.','muted'))}
function renderEnterprise(d){if(!$('meet-enterprise-panel')||!d.enterprise)return;
 const v=d.enterprise,host=d.room.hostControl;show('meet-poll-form',host);show('meet-group-form',host&&!v.parent&&!d.room.external);show('meet-auto-minutes-wrap',host);show('meet-return-main',!!v.parent);if(v.parent)$('meet-return-main').onclick=()=>switchRoom(v.parent);
 const cap=v.caption;show('meet-live-caption',captionOn&&!!cap);if(captionOn&&cap)txt('meet-live-caption',new Date(cap.at).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'})+' · '+cap.speaker+' · '+cap.content+(cap.source==='manual'?' (수기 입력)':''));
 const gkey=JSON.stringify(d.peers.filter(x=>!x.host).map(x=>[x.id,x.name]));
 if(gkey!==groupRosterKey){groupRosterKey=gkey;const old=new Set([...$('meet-group-members').querySelectorAll('input:checked')].map(x=>x.value));$('meet-group-members').replaceChildren();for(const x of d.peers.filter(x=>!x.host)){const l=el('label'),input=el('input');input.type='checkbox';input.value=x.id;input.checked=old.has(x.id);l.append(input,document.createTextNode(' '+x.name));$('meet-group-members').append(l)}}
 const k=JSON.stringify([v.parent,v.groups,v.assigned,v.polls,host]);if(k===enterpriseViewKey)return;enterpriseViewKey=k;
 renderPollCards($('meet-poll-list'),v.polls,true,host);const g=$('meet-group-list');g.replaceChildren();for(const x of v.groups){const c=el('article',undefined,'kl-enterprise-card');c.append(el('h4',x.title),el('p',x.count+'명 입장 중'),btn('이동',()=>switchRoom(x.id),'secondary'));if(host)c.append(btn('소회의실 종료',()=>{if(confirm('소회의실을 종료하시겠습니까?'))enterpriseAction('group-close',{id:x.id})},'danger'));g.append(c)}
 if(!g.children.length)g.append(el('p',v.parent?'이 회의는 소회의실입니다.':'배정된 소회의실 없음','muted'));optionalText('meet-enterprise-alert',v.assigned?'소회의실 배정: '+v.assigned.title:v.polls.some(p=>!p.closed)?'진행 중인 투표가 있습니다.':'');
}
function saveText(filename,content,type='text/plain;charset=utf-8'){const u=URL.createObjectURL(new Blob([content],{type})),a=el('a');a.href=u;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)}
function scheduleLink(p){const u=new URL('/',location.origin);u.searchParams.set('schedule',p.id);return u.href}
function calendarFile(p){const safe=x=>String(x).replace(/\\/g,'\\\\').replace(/\r\n|\r|\n/g,'\\n').replace(/[,;]/g,'\\$&');const stamp=n=>new Date(n).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
 // Invite URL remains access-controlled; calendar file does not contain a password.
 const fold=line=>{let out='',n=0;for(const ch of line){const len=new TextEncoder().encode(ch).length;if(n+len>75){out+='\r\n ';n=1}out+=ch;n+=len}return out};saveText('K-LIVE-'+p.id+'.ics',['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//KOMSCO//K-LIVE Enterprise//KO','CALSCALE:GREGORIAN','BEGIN:VEVENT','UID:'+p.id+'@k-live.pages.dev','DTSTAMP:'+stamp(Date.now()),'DTSTART:'+stamp(p.starts),'DTEND:'+stamp(p.ends),'SUMMARY:'+safe(p.title),'URL:'+scheduleLink(p),'END:VEVENT','END:VCALENDAR',''].map(fold).join('\r\n'),'text/calendar;charset=utf-8')}
function enterpriseInit(){if(!$('meet-enterprise-panel'))return;
 const open=on=>{show('meet-enterprise-panel',on);$('meet-enterprise-toggle').setAttribute('aria-expanded',String(on));if(on)$('meet-enterprise-panel').scrollIntoView({block:'nearest'})};
 $('meet-enterprise-toggle').onclick=()=>open($('meet-enterprise-panel').hidden);$('meet-enterprise-close').onclick=()=>open(false);$('meet-caption-toggle').onclick=()=>{captionOn=!captionOn;$('meet-caption-toggle').setAttribute('aria-pressed',String(captionOn));if(!captionOn)show('meet-live-caption',false)};
 $('meet-poll-form').onsubmit=async e=>{e.preventDefault();const b=e.submitter;b.disabled=true;try{await act('enterprise',{action:'poll-create',question:$('meet-poll-question').value,choices:$('meet-poll-choices').value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)});e.target.reset()}catch(err){optionalText('meet-enterprise-alert',err.message);error(err)}finally{b.disabled=false}};
 $('meet-group-form').onsubmit=async e=>{e.preventDefault();const b=e.submitter;b.disabled=true;try{await act('enterprise',{action:'group-create',title:$('meet-group-title').value,targets:[...$('meet-group-members').querySelectorAll('input:checked')].map(x=>x.value)});e.target.reset()}catch(err){optionalText('meet-enterprise-alert',err.message);error(err)}finally{b.disabled=false}};
 if($('meet-schedule-edit-cancel'))$('meet-schedule-edit-cancel').onclick=()=>{scheduleEditing=null;$('meet-schedule-form').querySelector('button[type=submit]').textContent='위 회의명·범위로 예약';show('meet-schedule-edit-cancel',false)};
 if($('meet-transcript-export'))$('meet-transcript-export').onclick=()=>{if(wsData)saveText('K-LIVE-transcript.txt',wsData.notes.map(n=>date(n.at)+' '+n.speaker+' · '+n.content).join('\n'))};
}
function init(){
 $('meet-refresh').onclick=()=>loadRooms().catch(error);
 $('meet-create-form').onsubmit=async ev=>{ev.preventDefault();const b=ev.target.querySelector('button[type="submit"]');b.disabled=true;try{const r=await api('meetings','POST',{title:$('meet-title').value,channel:$('meet-channel').value,lobby:$('meet-lobby').value==='true',mode:$('meet-mode').value,external:$('meet-external').checked});$('meet-title').value='';await join(r)}catch(err){error(err)}finally{b.disabled=false}};
 $('meet-leave').onclick=()=>leave(true);$('meet-end').onclick=()=>{if(confirm('모든 참가자의 회의를 종료할까요?'))manage('end')};$('meet-lock').onclick=()=>manage(room.locked?'unlock':'lock');
 $('meet-invite').onclick=async()=>{if(!room)return;const u=new URL('/',location.origin);u.searchParams.set('meeting',room.id);try{await navigator.clipboard.writeText(u.href);txt('meet-media-note','초대 링크를 복사했습니다.')}catch{window.prompt('초대 링크 복사',u.href)}};
 $('meet-mic').onclick=()=>device('audio');$('meet-cam').onclick=()=>device('video');$('meet-share').onclick=()=>share();$('meet-hand').onclick=()=>{hand=!hand;updateButtons();announce()};
 $('meet-sound').onclick=()=>toggleSound();
 $('meet-chat-form').onsubmit=async ev=>{ev.preventDefault();const input=$('meet-chat-input'),v=input.value;try{await act('chat',{text:v});input.value=''}catch(err){error(err)}};
 window.addEventListener('pagehide',()=>{if(room&&member)api(path(room.id,'leave'),'POST',{member},true).catch(()=>{});cleanup()});
}
async function connectSFU(e){
 if(!window.LivekitClient)throw Object.assign(Error('SFU 클라이언트 미설치'),{status:410});const cfg=await act('credential');if(e!==epoch)return;const lk=new LivekitClient.Room({adaptiveStream:true,dynacast:true,videoCaptureDefaults:{resolution:{width:640,height:360,frameRate:24}}});sfuRoom=lk;
 try{await lk.connect(cfg.url,cfg.token,{autoSubscribe:true});if(e!==epoch){await lk.disconnect();return}lk.on(LivekitClient.RoomEvent.Disconnected,()=>{if(sfuRoom===lk&&room){error('SFU 연결 종료 · 다시 입장하세요.');leave(true)}})}catch(err){sfuRoom=null;await lk.disconnect().catch(()=>{});throw Object.assign(Error('SFU 접속 실패 · 네트워크 및 서버 확인'),{status:410})}
}
let sfuAttachments=new Map();
function renderSFUTiles(roster){
 const remote=roster.filter(x=>x.id!==member),ids=new Set(remote.map(x=>x.id));
 page=Math.min(page,Math.max(0,Math.ceil(remote.length/11)-1));
 const visible=new Set(remote.slice(page*11,page*11+11).map(x=>x.id));
 show('meet-pagebar',remote.length>11);txt('meet-page-label',(page+1)+' / '+Math.max(1,Math.ceil(remote.length/11)));
 for(const [id,t] of tiles)if(id!==member&&!ids.has(id)){clearReaction(t);t.box.remove();tiles.delete(id);try{audioRouter.remove(id)}catch(err){sfuMediaError(err)}}
 for(const x of remote){const t=tile(x.id,x.name);t.box.classList.toggle('meet-hidden-video',!visible.has(x.id))}
 return {remote,visible};
}
let lastSFUMediaError='';
function sfuMediaError(err){
 const msg=err?.message||String(err);
 if(lastSFUMediaError===msg)return;lastSFUMediaError=msg;
 console.warn('SFU media reconciliation:',msg);
 txt('meet-media-note','일부 미디어 동기화 지연 · 회의 제어는 계속 작동합니다.');
}
function renderSFUControl(d){
 const {remote,visible}=renderSFUTiles(d.peers);
 // All UI updates happen before interacting with LiveKit publications.
 renderReactions(d.peers);
 try{renderRoster(d)}catch(err){console.warn('SFU roster UI:',err?.message);error(err)}
 try{renderEnterprise(d)}catch(err){console.warn('SFU enterprise UI:',err?.message);error(err)}
 try{renderSFUMedia(remote,visible)}catch(err){sfuMediaError(err)}
}
function renderSFUMedia(remote,visible){
 if(!sfuRoom)return;
 const participants=sfuRoom.remoteParticipants,liveTracks=new Set();
 for(const p of participants.values())for(const pub of p.trackPublications.values())liveTracks.add(pub.trackSid);
 // Detach obsolete tracks before attaching replacements; a failed detach
 // must not prevent the remaining participants' video/audio from updating.
 for(const [k,{node,track}] of sfuAttachments){
  if(!node.isConnected||!liveTracks.has(k)){try{track.detach(node)}catch(err){sfuMediaError(err)}sfuAttachments.delete(k)}
 }
 for(const x of remote){
  const t=tiles.get(x.id),p=participants.get(x.id);if(!t)continue;
  try{
   if(!p){audioRouter.remove(x.id);continue}
   const pubs=[...p.trackPublications.values()];
   const audio=pubs.find(pub=>pub.kind==='audio'&&pub.track&&pub.source===LivekitClient.Track.Source.Microphone);
   if(audio)audioRouter.attach(x.id,audio.track.mediaStreamTrack);else audioRouter.remove(x.id);
   for(const pub of pubs){
    if(pub.kind!=='video')continue;
    try{
     const want=visible.has(x.id),k=pub.trackSid;
     // isSubscribed denotes received media, not the requested subscription.
     // Using it here re-issued Subscribe on every poll while SDP was pending.
     if(pub.isDesired!==want)pub.setSubscribed(want);
     const prior=sfuAttachments.get(k);
     if(!want||!pub.track){if(prior){prior.track.detach(prior.node);sfuAttachments.delete(k)}continue}
     if(prior?.track!==pub.track){if(prior)prior.track.detach(prior.node);pub.track.attach(t.video);t.video.muted=true;sfuAttachments.set(k,{track:pub.track,node:t.video})}
    }catch(err){sfuMediaError(err)}
   }
  }catch(err){sfuMediaError(err)}
 }
}
function renderPlans(plans){const a=$('meet-schedule-list');a.replaceChildren();const localTime=n=>{const d=new Date(n);return new Date(n-d.getTimezoneOffset()*60000).toISOString().slice(0,16)};
 for(const p of plans){const c=el('article',undefined,'meet-room');c.append(el('h3',p.title),el('p',date(p.starts)+' ~ '+date(p.ends),'muted'),el('span',p.mode.toUpperCase()+' · '+(p.room?'개설됨':p.ends<Date.now()?'기한 종료':'예약')));
 c.append(btn('초대 링크 복사',async()=>{const u=scheduleLink(p);try{await navigator.clipboard.writeText(u);optionalText('meet-error','예약 초대 링크를 복사했습니다.')}catch{prompt('초대 링크 복사',u)}}),btn('캘린더 저장',()=>calendarFile(p)));
 if(p.hostControl&&!p.room&&p.ends>=Date.now()){c.append(btn('예약 회의 시작',async()=>{try{const r=await api('meetings/schedule','POST',{action:'start',id:p.id});await join(r)}catch(e){error(e)}}),btn('예약 수정',()=>{scheduleEditing=p.id;$('meet-title').value=p.title;$('meet-start').value=localTime(p.starts);$('meet-finish').value=localTime(p.ends);$('meet-schedule-form').querySelector('button').textContent='예약 수정 저장';if($('meet-schedule-edit-cancel'))show('meet-schedule-edit-cancel');$('meet-schedule-form').scrollIntoView({block:'center'});$('meet-start').focus()}),btn('예약 취소',async()=>{if(!confirm('이 예약을 취소하시겠습니까?'))return;try{await api('meetings/schedule','POST',{action:'cancel',id:p.id});if(scheduleEditing===p.id){scheduleEditing=null;$('meet-schedule-form').querySelector('button').textContent='위 회의명·범위로 예약';if($('meet-schedule-edit-cancel'))show('meet-schedule-edit-cancel',false)}await loadRooms()}catch(e){error(e)}}))}
 if(p.room)c.append(btn('회의 입장',async()=>{try{const r=await window.KomscoMeeting.find(p.room);document.dispatchEvent(new CustomEvent('kl-prejoin',{detail:r}))}catch(e){error(e)}}));a.append(c)}if(!a.children.length)a.append(el('p','예약된 회의가 없습니다.','muted'))}
function wsURL(kind='workspace',fid=''){return path(wsRoom,kind)+(fid?'/'+fid:'')+'?member='+encodeURIComponent(wsMember||'')}
async function wsAct(action,extra={}){const result=await api(path(wsRoom,'workspace'),'POST',{member:wsMember,action,...extra});await refreshWorkspace(wsEpoch);return result}
function stopSTT(){sttGeneration++;clearTimeout(sttTimer);if(sttRecorder?.state==='recording')sttRecorder.stop();sttRecorder=null;txt('meet-stt','내 마이크 음성인식 시작')}
function closeWorkspace(){const preview=$('meet-recording-preview');if(preview){preview.pause();preview.removeAttribute('src');preview.load();preview.hidden=true}wsEpoch++;clearTimeout(wsTimer);stopSTT();wsRoom=wsMember=null;wsData=null;show('meet-workspace',false);$('meet-minutes').value='';$('meet-notes').replaceChildren();$('meet-files').replaceChildren();$('meet-egress-list').replaceChildren()}
function openWorkspace(id,mid,host){closeWorkspace();wsRoom=id;wsMember=mid;wsHost=host;show('meet-workspace');show('meet-file-form',!!mid);show('meet-note-form',!!mid);show('meet-clear',host);show('meet-approve',host);show('meet-summarize',host);show('meet-record-start',!!mid&&host&&room?.mode==='sfu'&&sfuConfig.egress);show('meet-broadcast-start',!!mid&&host&&room?.mode==='sfu'&&sfuConfig.broadcast);refreshWorkspace(wsEpoch)}
function drawBoard(strokes){const c=$('meet-board'),ctx=c.getContext('2d');ctx.clearRect(0,0,c.width,c.height);ctx.strokeStyle='#2363a0';ctx.lineWidth=3;ctx.lineCap='round';for(const pts of strokes){ctx.beginPath();pts.forEach(([x,y],i)=>i?ctx.lineTo(x*c.width,y*c.height):ctx.moveTo(x*c.width,y*c.height));ctx.stroke()}}
async function refreshWorkspace(e){if(!wsRoom||e!==wsEpoch)return;clearTimeout(wsTimer);try{const [d,jobs]=await Promise.all([api(wsURL()),api(wsURL('egress'))]);if(e!==wsEpoch)return;const prev=wsData;wsData=d;if(!prev||prev.board.revision!==d.board.revision)drawBoard(d.board.strokes);
 const f=$('meet-files');f.replaceChildren();for(const x of d.files){const row=el('div',undefined,'meet-person'),a=el('a',x.name+' ('+Math.ceil(x.size/1024)+' KB)');a.href='/api/'+wsURL('workspace',x.id);row.append(a);if(wsHost)row.append(btn('삭제',()=>wsAct('delete-file',{id:x.id}).catch(error),'danger'));f.append(row)}
 if(!prev||prev.notes.at(-1)?.id!==d.notes.at(-1)?.id){const n=$('meet-notes');n.replaceChildren(...d.notes.map(x=>el('p',x.speaker+' · '+x.content)));n.scrollTop=n.scrollHeight}
 if(d.minutes&&(!prev?.minutes||prev.minutes.created!==d.minutes.created||prev.minutes.approved!==d.minutes.approved))$('meet-minutes').value=d.minutes.draft;
 show('meet-stt',!!wsMember&&d.stt);$('meet-summarize').disabled=!d.ai; $('meet-approve').disabled=!d.minutes;if($('meet-archived-polls'))renderPollCards($('meet-archived-polls'),d.polls);txt('meet-ws-note',d.autoMinutes==='working'?'자동 회의록 초안 생성 중…':d.autoMinutes==='failed'?'자동 초안 생성 실패 · 수동 생성 후 검토하세요.':d.minutes?.approved?'주최자 확정 회의록':d.ai?'AI 생성 내용은 반드시 검토하세요.':'사내 AI 서버 설정 후 초안 생성 가능');
 const j=$('meet-egress-list');j.replaceChildren();for(const x of jobs){const row=el('div',undefined,'meet-person');row.append(el('span',({record:'녹화',broadcast:'방송'}[x.kind]||x.kind)+' · '+({starting:'준비 중',active:'진행 중',stopping:'종료 처리',unknown:'상태 확인 필요',complete:'완료',failed:'실패',expired:'보존기간 만료'}[x.status]||x.status)));if(x.kind==='record'&&x.status==='complete'){const a=el('a','다운로드');a.href='/api/'+wsURL('egress',x.id);a.download='K-LIVE-'+x.id+'.mp4';row.append(a);if($('meet-recording-preview'))row.append(btn('다시보기',()=>{const v=$('meet-recording-preview');v.src=a.href;show('meet-recording-preview');v.play().catch(()=>{});v.scrollIntoView({block:'nearest'})},'secondary'))}if(wsHost&&wsMember&&['active','starting','unknown'].includes(x.status))row.append(btn('중지',()=>egressAct('stop',x.id).catch(error),'danger'));if(sfuConfig.admin&&x.status==='unknown')row.append(btn('상태 복구',async()=>{if(!confirm('원격 작업이 실제 종료되었음을 확인했습니까?'))return;try{await api(path(wsRoom,'egress'),'POST',{action:'recover',id:x.id,confirm:true});await refreshWorkspace(wsEpoch)}catch(e){error(e)}},'secondary'));j.append(row)}
 if(wsMember)txt('meet-recording-indicator',jobs.some(x=>['active','starting','stopping','unknown'].includes(x.status))?'녹화/중계 진행 또는 상태 확인 중':'');
 }catch(err){if(e===wsEpoch)error(err)}if(e===wsEpoch&&wsRoom)wsTimer=setTimeout(()=>refreshWorkspace(e),2500)}
async function egressAct(action,id){if(action!=='stop'&&!confirm('모든 참가자에게 녹화 또는 방송 사실을 안내하고 필요한 동의를 확인했습니까?'))return;await api(path(wsRoom,'egress'),'POST',{member:wsMember,action,id,consent:true});await refreshWorkspace(wsEpoch)}
function b64(blob){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=reject;r.readAsDataURL(blob)})}
function startSTT(){if(sttRecorder||sttTimer){stopSTT();return}if(!localAudio||!window.MediaRecorder){error('마이크를 먼저 켜 주세요.');return}if(!confirm('내 마이크 음성을 승인된 사내 음성인식 서버로 전송하고 발언 기록에 저장합니다. 동의합니까?'))return;const gen=++sttGeneration;txt('meet-stt','음성인식 중지');
 const next=()=>{if(gen!==sttGeneration||!localAudio||!wsRoom)return;try{const rec=new MediaRecorder(new MediaStream([localAudio]));sttRecorder=rec;let chunks=[];rec.ondataavailable=e=>chunks.push(e.data);rec.onstop=async()=>{if(gen!==sttGeneration)return;sttRecorder=null;try{const blob=new Blob(chunks,{type:rec.mimeType.split(';')[0]});if(blob.size&&!sttBusy){sttBusy=true;const rid=wsRoom,mid=wsMember,data=await b64(blob);if(gen!==sttGeneration||rid!==wsRoom)return;await api(path(rid,'workspace'),'POST',{member:mid,action:'transcribe',consent:true,mime:blob.type,base64:data});}}catch(e){error(e)}finally{sttBusy=false;if(gen===sttGeneration)sttTimer=setTimeout(next,50)}};rec.start();sttTimer=setTimeout(()=>{if(rec.state==='recording')rec.stop()},8000)}catch(e){error(e);stopSTT()}};next()
}
function workspaceInit(){
 $('meet-external').onchange=()=>{if($('meet-external').checked)$('meet-lobby').value='true'};$('meet-mode').onchange=()=>{$('meet-external').disabled=!sfuConfig.external||$('meet-mode').value!=='sfu';if($('meet-external').disabled)$('meet-external').checked=false};
 $('meet-schedule-form').onsubmit=async e=>{e.preventDefault();try{await api('meetings/schedule','POST',{...(scheduleEditing?{action:'edit',id:scheduleEditing}:{}),title:$('meet-title').value,channel:$('meet-channel').value,starts:new Date($('meet-start').value).getTime(),ends:new Date($('meet-finish').value).getTime(),mode:$('meet-mode').value,external:$('meet-external').checked});scheduleEditing=null;$('meet-schedule-form').querySelector('button').textContent='위 회의명·범위로 예약';if($('meet-schedule-edit-cancel'))show('meet-schedule-edit-cancel',false);await loadRooms()}catch(e){error(e)}};
 $('meet-prev').onclick=()=>{page=Math.max(0,page-1)};$('meet-next').onclick=()=>page++;
 $('meet-open-ws').onclick=()=>{if(admitted&&room){openWorkspace(room.id,member,room.hostControl);if(document.body.classList.contains('klive'))$('meet-workspace').scrollIntoView({block:'start'})}};$('meet-ws-close').onclick=closeWorkspace;
 $('meet-file-form').onsubmit=async e=>{e.preventDefault();try{const f=$('meet-file').files[0];if(!f||f.size>2*1024*1024)throw Error('파일당 2 MiB 한도');await wsAct('upload',{name:f.name,base64:await b64(f)});$('meet-file').value=''}catch(err){error(err)}};
 $('meet-note-form').onsubmit=e=>{e.preventDefault();wsAct('note',{text:$('meet-note').value}).then(()=>$('meet-note').value='').catch(error)};
 $('meet-clear').onclick=()=>wsAct('clear-board').catch(error);$('meet-summarize').onclick=async()=>{const b=$('meet-summarize');b.disabled=true;b.textContent='초안 생성 중…';try{await wsAct('summarize')}catch(e){error(e)}finally{b.textContent='회의록 초안 생성';b.disabled=!wsData?.ai}};$('meet-approve').onclick=()=>wsAct('approve',{text:$('meet-minutes').value}).catch(error);
 $('meet-export').onclick=()=>{const u=URL.createObjectURL(new Blob([$ ('meet-minutes').value],{type:'text/plain;charset=utf-8'}));const a=el('a');a.href=u;a.download='meeting-minutes.txt';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)};
 $('meet-stt').onclick=startSTT;$('meet-record-start').onclick=()=>egressAct('record').catch(error);$('meet-broadcast-start').onclick=()=>egressAct('broadcast').catch(error);
 const c=$('meet-board');let pts=null;const point=e=>{const r=c.getBoundingClientRect();return [Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))]};c.onpointerdown=e=>{if(!wsMember)return;pts=[point(e)];c.setPointerCapture(e.pointerId)};c.onpointermove=e=>{if(pts&&pts.length<150){pts.push(point(e));drawBoard([...(wsData?.board.strokes||[]),pts])}};c.onpointerup=()=>{if(pts?.length>1)wsAct('stroke',{points:pts}).catch(error);pts=null};c.onpointercancel=()=>{pts=null}
}
init();workspaceInit();audioInit();enterpriseInit();
window.KomscoMeeting={async findSchedule(id){if(!enabled)throw Error('임직원 로그인 필요');const list=await api('meetings/schedule'),p=list.find(x=>x.id===id);if(!p)throw Error('예약 없음 또는 접근 권한 없음');if(!p.room)throw Error('예약 회의: '+p.title+' · '+date(p.starts)+' 시작 예정. 주최자 개설 후 링크로 다시 접속하세요.');return this.find(p.room)},async find(code){if(!enabled)throw Error('임직원 로그인 필요');const value=String(code).trim(),list=await api('meetings');const matches=list.filter(r=>!r.ended&&(r.id===value||r.code===value));if(matches.length!==1)throw Error('회의 번호를 확인하거나 새 초대 링크를 요청하세요.');return matches[0]},join,invited:false,setEnabled(v){enabled=!!v;if(!enabled){scheduleEditing=null;if($('meet-schedule-edit-cancel'))$('meet-schedule-edit-cancel').click();leave(false)}},open(){if(enabled&&!room)loadRooms().catch(error)},leave};
})();
