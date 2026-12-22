'use strict';
(()=>{
const $=id=>document.getElementById(id),show=(id,v=true)=>{$(id).hidden=!v},txt=(id,v)=>{$(id).textContent=v};
let sfuRoom=null,sfuConfig={},page=0,wsRoom=null,wsMember=null,wsHost=false,wsTimer=null,wsEpoch=0,wsData=null,sttTimer=null,sttRecorder=null,sttGeneration=0,sttBusy=false;
let enabled=false,room=null,member=null,epoch=0,timer=null,admitted=false,cursor=0,ice=[],localAudio=null,localVideo=null,screenTrack=null,hand=false,sound=false,failures=0,devicesBusy=false,joining=false,peers=new Map(),tiles=new Map(),chatLast=0;
const date=v=>new Date(v).toLocaleString('ko-KR');
const el=(tag,text,cls)=>{const x=document.createElement(tag);if(text!==undefined)x.textContent=text;if(cls)x.className=cls;return x};
const btn=(text,fn,cls='ghost')=>{const b=el('button',text,cls);b.type='button';b.onclick=fn;return b};
const error=e=>txt('meet-error',e?.message||String(e||''));
async function api(s,method='GET',data,keepalive=false){const r=await fetch('/api/'+s,{method,credentials:'same-origin',cache:'no-store',keepalive,headers:method==='POST'?{'Content-Type':'application/json','X-Komsco-Request':'1'}:{},body:data===undefined?undefined:JSON.stringify(data)});const j=await r.json();if(!r.ok){const e=Error(j.error||'회의 요청 실패');e.status=r.status;throw e}return j}
const path=(r,action)=>'meetings/'+r+'/'+action;
const act=(action,data={})=>api(path(room.id,action),'POST',{member,...data});
function updateButtons(){for(const [id,active,on,off] of [['meet-mic',!!localAudio,'마이크 끄기','마이크 켜기'],['meet-cam',!!localVideo,'카메라 끄기','카메라 켜기'],['meet-share',!!screenTrack,'공유 중지','화면 공유'],['meet-hand',hand,'손 내리기','손들기'],['meet-sound',sound,'소리 끄기','소리 재생']]){const b=$(id);b.setAttribute('aria-pressed',String(active));b.querySelector('span').textContent=active?on:off}}
function localStream(){return new MediaStream([localAudio,screenTrack||localVideo].filter(Boolean))}
function tile(id,name,own=false){let t=tiles.get(id);if(t)return t;const box=el('div',undefined,'meet-tile');box.dataset.peer=id;const video=el('video');video.autoplay=true;video.playsInline=true;video.muted=own||!sound;const avatar=el('div',name.slice(0,1),'meet-avatar');const footer=el('div',undefined,'meet-tile-footer'),n=el('b',own?'나':name),state=el('span','연결 대기');footer.append(n,state);box.append(video,avatar,footer);$('meet-grid').append(box);t={box,video,avatar,state};tiles.set(id,t);return t}
function syncLocal(){if(!member)return;const t=tile(member,'나',true);t.video.srcObject=localStream();t.video.hidden=!(screenTrack||localVideo);t.avatar.hidden=!!(screenTrack||localVideo);t.state.textContent=[localAudio?'마이크 켜짐':'음소거',screenTrack?'화면 공유':localVideo?'카메라 켜짐':'카메라 꺼짐'].join(' · ');t.video.play().catch(()=>{});updateButtons()}
async function announce(){if(!room||!admitted)return;try{await act('state',{mic:!!localAudio,cam:!!localVideo,share:!!screenTrack,hand})}catch(e){error(e)}}
function drop(id){const p=peers.get(id);if(p){p.pc.close();peers.delete(id)}tiles.get(id)?.box.remove();tiles.delete(id)}
function cleanup(){closeWorkspace();sfuAttachments.clear();if(sfuRoom){sfuRoom.disconnect().catch(()=>{});sfuRoom=null}page=0;show('meet-pagebar',false);txt('meet-recording-indicator','');clearTimeout(timer);timer=null;for(const p of peers.values())p.pc.close();peers.clear();for(const t of [localAudio,localVideo,screenTrack])if(t)t.stop();localAudio=localVideo=screenTrack=null;tiles.clear();$('meet-grid').replaceChildren();$('meet-chat').replaceChildren();$('meet-participants').replaceChildren();$('meet-waiting').replaceChildren();hand=false;sound=false;cursor=0;admitted=false;ice=[];chatLast=0;failures=0;devicesBusy=false;updateButtons()}
async function leave(notify=true){const old=room,mid=member;epoch++;room=null;member=null;joining=false;cleanup();show('meeting-call',false);show('meeting-home');if(old&&mid&&notify)api(path(old.id,'leave'),'POST',{member:mid},true).catch(()=>{});if(old&&enabled&&!$('meeting-nav').hidden&&!document.querySelector('[data-view="meetings"]').hidden)loadRooms().catch(error)}
async function loadRooms(){
 if(!enabled||room)return;const e=epoch,[list,channels,config,plans]=await Promise.all([api('meetings'),api('channels'),api('meetings/config'),api('meetings/schedule')]);if(e!==epoch||room||!enabled)return;
 sfuConfig=config;const mode=$('meet-mode'),oldMode=mode.value;mode.replaceChildren(new Option('소회의 · 6인 P2P','mesh'));if(config.sfu)mode.append(new Option('대규모 · SFU '+config.capacity+'인 설정','sfu'));if(oldMode==='sfu'&&config.sfu)mode.value='sfu';$('meet-external').disabled=!config.external||mode.value!=='sfu';renderPlans(plans);
 const sel=$('meet-channel'),selected=sel.value;sel.replaceChildren(...channels.map(c=>new Option(c.title,c.id)));if(channels.some(c=>c.id===selected))sel.value=selected;
 const names=new Map(channels.map(c=>[c.id,c.title]));const area=$('meet-rooms');area.replaceChildren();
 for(const r of list.filter(x=>!x.ended)){const card=el('article',undefined,'meet-room');const flag=el('span',r.locked?'잠금':r.lobby?'승인 대기실':'권한 기반 입장','meet-room-tag');card.append(flag,el('h3',r.title),el('p',(names.get(r.channel)||r.channel)+' · 주최 '+r.host,'muted'),el('p',r.participants+' / '+r.capacity+'명 · '+r.mode.toUpperCase(),'muted'),btn('회의 입장',()=>join(r).catch(error),'primary'));if(r.hostControl)card.append(btn('종료',()=>{if(confirm('이 회의방을 종료하시겠습니까?'))api(path(r.id,'manage'),'POST',{action:'end'}).then(loadRooms).catch(error)},'danger'));area.append(card)}
 if(!area.children.length)area.append(el('p','진행 중인 회의가 없습니다.','muted'));
 const history=$('meet-history');history.replaceChildren();const table=el('table'),head=el('tr');for(const x of ['회의명','주최자','개설 시각','종료 시각','자료'])head.append(el('th',x));const thead=el('thead');thead.append(head);table.append(thead);const body=el('tbody');for(const r of list.filter(x=>x.ended).slice(0,30)){const tr=el('tr');for(const v of [r.title,r.host,date(r.created),date(r.ended)])tr.append(el('td',v));{const td=el('td');if(r.hostControl)td.append(btn('회의 자료',()=>openWorkspace(r.id,null,true)));tr.append(td)}body.append(tr)}table.append(body);history.append(table);
 const invite=new URLSearchParams(location.search).get('meeting');if(invite&&list.some(r=>r.id===invite&&!r.ended)){const target=list.find(r=>r.id===invite);if(!window.KomscoMeeting.invited){window.KomscoMeeting.invited=true;await join(target)}}
}
async function join(r){
 if(room||joining)return;closeWorkspace();error('');joining=true;const e=++epoch;
 try{const j=await api(path(r.id,'join'),'POST',{});if(e!==epoch||!enabled){api(path(r.id,'leave'),'POST',{member:j.member},true).catch(()=>{});return}room=r;member=j.member;cursor=0;show('meeting-home',false);show('meeting-call');show('meet-wait');show('meet-active',false);txt('meet-call-title',r.title);txt('meet-status','회의 입장 확인 중');poll(e)}
 finally{joining=false}
}
function peer(id,name){
 if(peers.has(id))return peers.get(id);
 const pc=new RTCPeerConnection({iceServers:ice,bundlePolicy:'max-bundle'}),p={pc,remote:new MediaStream(),pending:[],offerStarted:false};peers.set(id,p);const t=tile(id,name);t.video.srcObject=p.remote;t.video.hidden=true;
 p.audio=pc.addTransceiver('audio',{direction:'sendrecv'}).sender;p.video=pc.addTransceiver('video',{direction:'sendrecv'}).sender;
 if(localAudio)p.audio.replaceTrack(localAudio).catch(error);if(screenTrack||localVideo)p.video.replaceTrack(screenTrack||localVideo).catch(error);
 pc.ontrack=ev=>{if(!p.remote.getTracks().some(x=>x.id===ev.track.id))p.remote.addTrack(ev.track);ev.track.onunmute=()=>{if(ev.track.kind==='video'){t.video.hidden=false;t.avatar.hidden=true}t.video.play().catch(()=>{})};t.video.play().catch(()=>{})};
 pc.onicecandidate=ev=>{if(ev.candidate&&room&&peers.get(id)===p)act('signal',{kind:'ice',to:id,candidate:ev.candidate.toJSON()}).catch(e=>{if(e.status!==404&&e.status!==410)error(e)})};
 pc.onconnectionstatechange=()=>{t.box.dataset.connection=pc.connectionState;if(pc.connectionState==='failed')txt('meet-media-note','일부 연결 실패 · 네트워크/TURN 설정을 확인하고 다시 입장하세요.')};
 return p
}
async function sendOffer(id,p){if(p.offerStarted)return;p.offerStarted=true;try{await p.pc.setLocalDescription(await p.pc.createOffer());if(peers.get(id)===p&&room)await act('signal',{to:id,kind:'offer',sdp:p.pc.localDescription.sdp})}catch(e){if(room&&peers.has(id))error(e)}}
async function handleEvent(ev,roster){
 const info=roster.find(x=>x.id===ev.from);if(!info||ev.from===member)return;const p=peer(ev.from,info.name);
 if(ev.kind==='ice'){if(p.pc.remoteDescription)await p.pc.addIceCandidate(ev.candidate);else p.pending.push(ev.candidate);return}
 if(ev.kind==='offer'&&p.pc.signalingState!=='stable')throw Error('회의 신호 충돌 · 다시 입장해 주세요.');
 await p.pc.setRemoteDescription({type:ev.kind,sdp:ev.sdp});for(const c of p.pending.splice(0))await p.pc.addIceCandidate(c);
 if(ev.kind==='offer'){await p.pc.setLocalDescription(await p.pc.createAnswer());if(room&&peers.get(ev.from)===p)await act('signal',{to:ev.from,kind:'answer',sdp:p.pc.localDescription.sdp})}
}
async function manage(action,target){try{await api(path(room.id,'manage'),'POST',{action,target});if(action==='end')await leave(false)}catch(e){error(e)}}
function renderRoster(d){
 const roster=d.peers;txt('meet-count',roster.length);const area=$('meet-participants');area.replaceChildren();
 for(const info of roster){const row=el('div',undefined,'meet-person'),text=el('div');text.append(el('b',info.name+(info.id===member?' (나)':'')),el('small',[info.host?'주최자':'참가자',info.mic?'마이크':'음소거',info.hand?'손들기':'',info.share?'공유 중':''].filter(Boolean).join(' · ')));row.append(text);
  if(d.room.hostControl&&!info.host&&info.id!==member)row.append(btn('퇴장',()=>{if(confirm(info.name+' 참가자를 퇴장시키시겠습니까?'))manage('kick',info.id)},'danger'));area.append(row);
  if(info.id!==member){const t=tiles.get(info.id);if(t){t.state.textContent=[info.mic?'마이크':'음소거',info.share?'화면 공유':info.cam?'카메라':'카메라 꺼짐',info.hand?'손들기':''].filter(Boolean).join(' · ');t.video.hidden=!(info.cam||info.share);t.avatar.hidden=!t.video.hidden}}
 }
 const waiting=$('meet-waiting');waiting.replaceChildren();show('meet-waiting-box',d.room.hostControl);for(const x of d.waiting){const row=el('div',undefined,'meet-person');row.append(el('b',x.name),btn('승인',()=>manage('admit',x.id),'secondary'),btn('거절',()=>manage('deny',x.id),'danger'));waiting.append(row)}
 if(!waiting.children.length)waiting.append(el('p','대기 중인 참가자 없음','muted'));
 const chat=$('meet-chat');for(const x of d.chat){if(x.id<=chatLast)continue;const row=el('div',undefined,'meet-message');row.append(el('b',x.from),el('small',new Date(x.at).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'})),el('p',x.text));chat.append(row);chatLast=x.id;while(chat.children.length>100)chat.firstChild.remove();chat.scrollTop=chat.scrollHeight}
}
async function poll(e){if(e!==epoch||!room)return;
 try{
  const d=await api(path(room.id,'poll')+'?member='+encodeURIComponent(member)+'&since='+cursor);
  if(e!==epoch||!room)return;failures=0;room=d.room;txt('meet-recording-indicator',d.recording?'녹화/중계 진행 또는 상태 확인 중':'');txt('meet-status',d.admitted?(d.room.locked?'회의 잠금 · ':'')+'회의 진행 중':'주최자 입장 승인 대기');
  show('meet-lock',d.admitted&&d.room.hostControl);show('meet-end',d.admitted&&d.room.hostControl);txt('meet-lock',d.room.locked?'잠금 해제':'회의 잠금');
  if(d.admitted){if(!admitted){admitted=true;ice=d.ice;show('meet-wait',false);show('meet-active');syncLocal();if(room.mode==='sfu')await connectSFU(e)}
   const roster=d.peers;if(room.mode==='sfu'){renderSFU(roster);renderRoster(d);if(wsRoom===room.id)show('meet-workspace');}else{for(const id of [...peers.keys()])if(!roster.some(x=>x.id===id))drop(id);
   for(const x of roster){if(x.id===member)continue;const p=peer(x.id,x.name);if(member<x.id&&!p.offerStarted&&!p.pc.remoteDescription)sendOffer(x.id,p)}
   for(const ev of d.events){if(e!==epoch)return;try{await handleEvent(ev,roster)}catch(err){error(err)}cursor=ev.seq}
   if(e!==epoch||!room)return;renderRoster(d);}
  }
 }catch(err){if(e!==epoch)return;if([401,403,404,410,409].includes(err.status)||++failures>=3){error(err);await leave(false);return}txt('meet-status','연결 재시도 중')}
 if(e===epoch&&room)timer=setTimeout(()=>poll(e),650);
}
async function replace(kind,track){if(sfuRoom){const sources=LivekitClient.Track.Source,src=kind==='audio'?sources.Microphone:track&&track===screenTrack?sources.ScreenShare:sources.Camera;const p=sfuRoom.localParticipant;for(const old of kind==='audio'?[sources.Microphone]:[sources.Camera,sources.ScreenShare]){const existing=p.getTrackPublication(old);if(existing?.track)await p.unpublishTrack(existing.track,false)}if(track)await p.publishTrack(track,{source:src,simulcast:kind==='video'});return}await Promise.all([...peers.values()].map(p=>p[kind].replaceTrack(track).catch(error)))}
async function device(kind){
 if(!admitted||devicesBusy||(room?.mode==='sfu'&&!sfuRoom))return;devicesBusy=true;const e=epoch;
 try{
  if(!navigator.mediaDevices)throw Error('카메라·마이크에는 HTTPS 또는 localhost가 필요합니다.');
  if(kind==='audio'&&localAudio){stopSTT();localAudio.stop();localAudio=null;await replace('audio',null)}
  else if(kind==='video'&&localVideo){localVideo.stop();localVideo=null;if(!screenTrack)await replace('video',null)}
  else{const stream=await navigator.mediaDevices.getUserMedia(kind==='audio'?{audio:{echoCancellation:true,noiseSuppression:true},video:false}:{audio:false,video:{width:{ideal:640},height:{ideal:360},frameRate:{ideal:24,max:30}}});const track=kind==='audio'?stream.getAudioTracks()[0]:stream.getVideoTracks()[0];if(e!==epoch||!room){stream.getTracks().forEach(t=>t.stop());return}
   if(kind==='audio'){localAudio=track;await replace('audio',track)}else{localVideo=track;if(!screenTrack)await replace('video',track)}
   track.onended=()=>{if(kind==='audio'&&localAudio===track){localAudio=null;replace('audio',null)}else if(kind==='video'&&localVideo===track){localVideo=null;if(!screenTrack)replace('video',null)}syncLocal();announce()}
  }
  if(e===epoch){syncLocal();await announce();txt('meet-media-note','장치 설정이 반영되었습니다.')}
 }catch(err){if(e===epoch)error(err)}finally{if(e===epoch)devicesBusy=false}
}
async function stopShare(){if(screenTrack){screenTrack.stop();screenTrack=null;await replace('video',localVideo);syncLocal();await announce()}}
async function share(){if(!admitted||devicesBusy||(room?.mode==='sfu'&&!sfuRoom))return;devicesBusy=true;const e=epoch;try{if(screenTrack){await stopShare();return}if(!navigator.mediaDevices?.getDisplayMedia)throw Error('이 브라우저는 화면 공유를 지원하지 않습니다.');const stream=await navigator.mediaDevices.getDisplayMedia({video:true,audio:false});if(e!==epoch||!room){stream.getTracks().forEach(t=>t.stop());return}screenTrack=stream.getVideoTracks()[0];screenTrack.onended=()=>{if(e===epoch)stopShare().catch(error)};await replace('video',screenTrack);syncLocal();await announce()}catch(err){if(e===epoch)error(err)}finally{if(e===epoch)devicesBusy=false}}
function init(){
 $('meet-refresh').onclick=()=>loadRooms().catch(error);
 $('meet-create-form').onsubmit=async ev=>{ev.preventDefault();const b=ev.target.querySelector('button[type="submit"]');b.disabled=true;try{const r=await api('meetings','POST',{title:$('meet-title').value,channel:$('meet-channel').value,lobby:$('meet-lobby').value==='true',mode:$('meet-mode').value,external:$('meet-external').checked});$('meet-title').value='';await join(r)}catch(err){error(err)}finally{b.disabled=false}};
 $('meet-leave').onclick=()=>leave(true);$('meet-end').onclick=()=>{if(confirm('모든 참가자의 회의를 종료할까요?'))manage('end')};$('meet-lock').onclick=()=>manage(room.locked?'unlock':'lock');
 $('meet-invite').onclick=async()=>{if(!room)return;const u=new URL(location.href);u.search='';u.searchParams.set('meeting',room.id);try{await navigator.clipboard.writeText(u.href);txt('meet-media-note','초대 링크를 복사했습니다.')}catch{window.prompt('초대 링크 복사',u.href)}};
 $('meet-mic').onclick=()=>device('audio');$('meet-cam').onclick=()=>device('video');$('meet-share').onclick=()=>share();$('meet-hand').onclick=()=>{hand=!hand;updateButtons();announce()};
 $('meet-sound').onclick=()=>{sound=!sound;for(const [id,t] of tiles)if(id!==member){t.video.muted=sfuRoom?true:!sound;t.video.play().catch(error)}if(sfuRoom){for(const a of $('meet-grid').querySelectorAll('audio')){a.muted=!sound;a.play().catch(()=>{})}sfuRoom.startAudio().catch(error)}updateButtons()};
 $('meet-chat-form').onsubmit=async ev=>{ev.preventDefault();const input=$('meet-chat-input'),v=input.value;try{await act('chat',{text:v});input.value=''}catch(err){error(err)}};
 window.addEventListener('pagehide',()=>{if(room&&member)api(path(room.id,'leave'),'POST',{member},true).catch(()=>{});cleanup()});
}
async function connectSFU(e){
 if(!window.LivekitClient)throw Object.assign(Error('SFU 클라이언트 미설치'),{status:410});const cfg=await act('credential');if(e!==epoch)return;const lk=new LivekitClient.Room({adaptiveStream:true,dynacast:true,videoCaptureDefaults:{resolution:{width:640,height:360,frameRate:24}}});sfuRoom=lk;
 try{await lk.connect(cfg.url,cfg.token,{autoSubscribe:true});if(e!==epoch){await lk.disconnect();return}lk.on(LivekitClient.RoomEvent.Disconnected,()=>{if(sfuRoom===lk&&room){error('SFU 연결 종료 · 다시 입장하세요.');leave(true)}})}catch(err){sfuRoom=null;await lk.disconnect().catch(()=>{});throw Object.assign(Error('SFU 접속 실패 · 네트워크 및 서버 확인'),{status:410})}
}
let sfuAttachments=new Map();
function renderSFU(roster){if(!sfuRoom)return;const remote=roster.filter(x=>x.id!==member);page=Math.min(page,Math.max(0,Math.ceil(remote.length/11)-1));const visible=new Set(remote.slice(page*11,page*11+11).map(x=>x.id));show('meet-pagebar',remote.length>11);txt('meet-page-label',(page+1)+' / '+Math.max(1,Math.ceil(remote.length/11)));
 for(const [id,t] of tiles){if(id!==member&&!remote.some(x=>x.id===id)){t.box.remove();tiles.delete(id)}}
 for(const x of remote){const t=tile(x.id,x.name),p=sfuRoom.remoteParticipants.get(x.id);t.box.classList.toggle('meet-hidden-video',!visible.has(x.id));if(!p)continue;for(const pub of p.trackPublications.values()){const k=pub.trackSid;if(pub.kind==='video'){if(pub.isSubscribed!==visible.has(x.id))pub.setSubscribed(visible.has(x.id));if(pub.track&&visible.has(x.id)&&sfuAttachments.get(k)?.track!==pub.track){sfuAttachments.get(k)?.track?.detach(t.video);pub.track.attach(t.video);t.video.muted=true;sfuAttachments.set(k,{track:pub.track,node:t.video})}}else if(pub.kind==='audio'&&pub.track&&sfuAttachments.get(k)?.track!==pub.track){const prior=sfuAttachments.get(k);if(prior){prior.track.detach(prior.node);prior.node.remove()}const a=pub.track.attach();a.muted=!sound;t.box.append(a);sfuAttachments.set(k,{track:pub.track,node:a})}}}
 for(const [k,{node,track}] of sfuAttachments)if(!node.isConnected||![...sfuRoom.remoteParticipants.values()].some(p=>p.trackPublications.has(k))){track.detach(node);if(node.tagName==='AUDIO')node.remove();sfuAttachments.delete(k)}
}
function renderPlans(plans){const a=$('meet-schedule-list');a.replaceChildren();for(const p of plans){const c=el('article',undefined,'meet-room');c.append(el('h3',p.title),el('p',date(p.starts)+' ~ '+date(p.ends),'muted'),el('span',p.mode.toUpperCase()));if(p.hostControl&&!p.room){c.append(btn('예약 회의 시작',async()=>{try{const r=await api('meetings/schedule','POST',{action:'start',id:p.id});await join(r)}catch(e){error(e)}}),btn('예약 취소',async()=>{try{await api('meetings/schedule','POST',{action:'cancel',id:p.id});await loadRooms()}catch(e){error(e)}}))}a.append(c)}}
function wsURL(kind='workspace',fid=''){return path(wsRoom,kind)+(fid?'/'+fid:'')+'?member='+encodeURIComponent(wsMember||'')}
async function wsAct(action,extra={}){const result=await api(path(wsRoom,'workspace'),'POST',{member:wsMember,action,...extra});await refreshWorkspace(wsEpoch);return result}
function stopSTT(){sttGeneration++;clearTimeout(sttTimer);if(sttRecorder?.state==='recording')sttRecorder.stop();sttRecorder=null;txt('meet-stt','내 마이크 음성인식 시작')}
function closeWorkspace(){wsEpoch++;clearTimeout(wsTimer);stopSTT();wsRoom=wsMember=null;wsData=null;show('meet-workspace',false);$('meet-minutes').value='';$('meet-notes').replaceChildren();$('meet-files').replaceChildren();$('meet-egress-list').replaceChildren()}
function openWorkspace(id,mid,host){closeWorkspace();wsRoom=id;wsMember=mid;wsHost=host;show('meet-workspace');show('meet-file-form',!!mid);show('meet-note-form',!!mid);show('meet-clear',host);show('meet-approve',host);show('meet-summarize',host);show('meet-record-start',!!mid&&host&&room?.mode==='sfu'&&sfuConfig.egress);show('meet-broadcast-start',!!mid&&host&&room?.mode==='sfu'&&sfuConfig.broadcast);refreshWorkspace(wsEpoch)}
function drawBoard(strokes){const c=$('meet-board'),ctx=c.getContext('2d');ctx.clearRect(0,0,c.width,c.height);ctx.strokeStyle='#2363a0';ctx.lineWidth=3;ctx.lineCap='round';for(const pts of strokes){ctx.beginPath();pts.forEach(([x,y],i)=>i?ctx.lineTo(x*c.width,y*c.height):ctx.moveTo(x*c.width,y*c.height));ctx.stroke()}}
async function refreshWorkspace(e){if(!wsRoom||e!==wsEpoch)return;clearTimeout(wsTimer);try{const [d,jobs]=await Promise.all([api(wsURL()),api(wsURL('egress'))]);if(e!==wsEpoch)return;const prev=wsData;wsData=d;if(!prev||prev.board.revision!==d.board.revision)drawBoard(d.board.strokes);
 const f=$('meet-files');f.replaceChildren();for(const x of d.files){const row=el('div',undefined,'meet-person'),a=el('a',x.name+' ('+Math.ceil(x.size/1024)+' KB)');a.href='/api/'+wsURL('workspace',x.id);row.append(a);if(wsHost)row.append(btn('삭제',()=>wsAct('delete-file',{id:x.id}).catch(error),'danger'));f.append(row)}
 if(!prev||prev.notes.at(-1)?.id!==d.notes.at(-1)?.id){const n=$('meet-notes');n.replaceChildren(...d.notes.map(x=>el('p',x.speaker+' · '+x.content)));n.scrollTop=n.scrollHeight}
 if(d.minutes&&(!prev?.minutes||prev.minutes.created!==d.minutes.created||prev.minutes.approved!==d.minutes.approved))$('meet-minutes').value=d.minutes.draft;
 show('meet-stt',!!wsMember&&d.stt);$('meet-summarize').disabled=!d.ai; $('meet-approve').disabled=!d.minutes;txt('meet-ws-note',d.minutes?.approved?'주최자 확정 회의록':d.ai?'AI 생성 내용은 반드시 검토하세요.':'사내 AI 서버 설정 후 초안 생성 가능');
 const j=$('meet-egress-list');j.replaceChildren();for(const x of jobs){const row=el('div',undefined,'meet-person');row.append(el('span',({record:'녹화',broadcast:'방송'}[x.kind]||x.kind)+' · '+({starting:'준비 중',active:'진행 중',stopping:'종료 처리',unknown:'상태 확인 필요',complete:'완료',failed:'실패',expired:'보존기간 만료'}[x.status]||x.status)));if(x.kind==='record'&&x.status==='complete'){const a=el('a','다운로드');a.href='/api/'+wsURL('egress',x.id);row.append(a)}if(wsHost&&wsMember&&['active','starting','unknown'].includes(x.status))row.append(btn('중지',()=>egressAct('stop',x.id).catch(error),'danger'));if(sfuConfig.admin&&x.status==='unknown')row.append(btn('상태 복구',async()=>{if(!confirm('원격 작업이 실제 종료되었음을 확인했습니까?'))return;try{await api(path(wsRoom,'egress'),'POST',{action:'recover',id:x.id,confirm:true});await refreshWorkspace(wsEpoch)}catch(e){error(e)}},'secondary'));j.append(row)}
 if(wsMember)txt('meet-recording-indicator',jobs.some(x=>['active','starting','stopping','unknown'].includes(x.status))?'녹화/중계 진행 또는 상태 확인 중':'');
 }catch(err){if(e===wsEpoch)error(err)}if(e===wsEpoch&&wsRoom)wsTimer=setTimeout(()=>refreshWorkspace(e),2500)}
async function egressAct(action,id){if(action!=='stop'&&!confirm('모든 참가자에게 녹화 또는 방송 사실을 안내하고 필요한 동의를 확인했습니까?'))return;await api(path(wsRoom,'egress'),'POST',{member:wsMember,action,id,consent:true});await refreshWorkspace(wsEpoch)}
function b64(blob){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=reject;r.readAsDataURL(blob)})}
function startSTT(){if(sttRecorder||sttTimer){stopSTT();return}if(!localAudio||!window.MediaRecorder){error('마이크를 먼저 켜 주세요.');return}if(!confirm('내 마이크 음성을 승인된 사내 음성인식 서버로 전송하고 발언 기록에 저장합니다. 동의합니까?'))return;const gen=++sttGeneration;txt('meet-stt','음성인식 중지');
 const next=()=>{if(gen!==sttGeneration||!localAudio||!wsRoom)return;try{const rec=new MediaRecorder(new MediaStream([localAudio]));sttRecorder=rec;let chunks=[];rec.ondataavailable=e=>chunks.push(e.data);rec.onstop=async()=>{if(gen!==sttGeneration)return;sttRecorder=null;try{const blob=new Blob(chunks,{type:rec.mimeType.split(';')[0]});if(blob.size&&!sttBusy){sttBusy=true;const rid=wsRoom,mid=wsMember,data=await b64(blob);if(gen!==sttGeneration||rid!==wsRoom)return;await api(path(rid,'workspace'),'POST',{member:mid,action:'transcribe',consent:true,mime:blob.type,base64:data});}}catch(e){error(e)}finally{sttBusy=false;if(gen===sttGeneration)sttTimer=setTimeout(next,50)}};rec.start();sttTimer=setTimeout(()=>{if(rec.state==='recording')rec.stop()},8000)}catch(e){error(e);stopSTT()}};next()
}
function workspaceInit(){
 $('meet-external').onchange=()=>{if($('meet-external').checked)$('meet-lobby').value='true'};$('meet-mode').onchange=()=>{$('meet-external').disabled=!sfuConfig.external||$('meet-mode').value!=='sfu';if($('meet-external').disabled)$('meet-external').checked=false};
 $('meet-schedule-form').onsubmit=async e=>{e.preventDefault();try{await api('meetings/schedule','POST',{title:$('meet-title').value,channel:$('meet-channel').value,starts:new Date($('meet-start').value).getTime(),ends:new Date($('meet-finish').value).getTime(),mode:$('meet-mode').value,external:$('meet-external').checked});await loadRooms()}catch(e){error(e)}};
 $('meet-prev').onclick=()=>{page=Math.max(0,page-1)};$('meet-next').onclick=()=>page++;
 $('meet-open-ws').onclick=()=>openWorkspace(room.id,member,room.hostControl);$('meet-ws-close').onclick=closeWorkspace;
 $('meet-file-form').onsubmit=async e=>{e.preventDefault();try{const f=$('meet-file').files[0];if(!f||f.size>2*1024*1024)throw Error('파일당 2 MiB 한도');await wsAct('upload',{name:f.name,base64:await b64(f)});$('meet-file').value=''}catch(err){error(err)}};
 $('meet-note-form').onsubmit=e=>{e.preventDefault();wsAct('note',{text:$('meet-note').value}).then(()=>$('meet-note').value='').catch(error)};
 $('meet-clear').onclick=()=>wsAct('clear-board').catch(error);$('meet-summarize').onclick=async()=>{const b=$('meet-summarize');b.disabled=true;b.textContent='초안 생성 중…';try{await wsAct('summarize')}catch(e){error(e)}finally{b.textContent='회의록 초안 생성';b.disabled=!wsData?.ai}};$('meet-approve').onclick=()=>wsAct('approve',{text:$('meet-minutes').value}).catch(error);
 $('meet-export').onclick=()=>{const u=URL.createObjectURL(new Blob([$ ('meet-minutes').value],{type:'text/plain;charset=utf-8'}));const a=el('a');a.href=u;a.download='meeting-minutes.txt';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)};
 $('meet-stt').onclick=startSTT;$('meet-record-start').onclick=()=>egressAct('record').catch(error);$('meet-broadcast-start').onclick=()=>egressAct('broadcast').catch(error);
 const c=$('meet-board');let pts=null;const point=e=>{const r=c.getBoundingClientRect();return [Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))]};c.onpointerdown=e=>{if(!wsMember)return;pts=[point(e)];c.setPointerCapture(e.pointerId)};c.onpointermove=e=>{if(pts&&pts.length<150){pts.push(point(e));drawBoard([...(wsData?.board.strokes||[]),pts])}};c.onpointerup=()=>{if(pts?.length>1)wsAct('stroke',{points:pts}).catch(error);pts=null};c.onpointercancel=()=>{pts=null}
}
init();workspaceInit();
window.KomscoMeeting={invited:false,setEnabled(v){enabled=!!v;if(!enabled)leave(false)},open(){if(enabled&&!room)loadRooms().catch(error)},leave};
})();
