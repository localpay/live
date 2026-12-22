'use strict';
(()=>{
const $=id=>document.getElementById(id),show=(id,v=true)=>{$(id).hidden=!v},txt=(id,v)=>{$(id).textContent=v};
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
function cleanup(){clearTimeout(timer);timer=null;for(const p of peers.values())p.pc.close();peers.clear();for(const t of [localAudio,localVideo,screenTrack])if(t)t.stop();localAudio=localVideo=screenTrack=null;tiles.clear();$('meet-grid').replaceChildren();$('meet-chat').replaceChildren();$('meet-participants').replaceChildren();$('meet-waiting').replaceChildren();hand=false;sound=false;cursor=0;admitted=false;ice=[];chatLast=0;failures=0;devicesBusy=false;updateButtons()}
async function leave(notify=true){const old=room,mid=member;epoch++;room=null;member=null;joining=false;cleanup();show('meeting-call',false);show('meeting-home');if(old&&mid&&notify)api(path(old.id,'leave'),'POST',{member:mid},true).catch(()=>{});if(old&&enabled&&!$('meeting-nav').hidden&&!document.querySelector('[data-view="meetings"]').hidden)loadRooms().catch(error)}
async function loadRooms(){
 if(!enabled||room)return;const e=epoch,[list,channels]=await Promise.all([api('meetings'),api('channels')]);if(e!==epoch||room||!enabled)return;
 const sel=$('meet-channel'),selected=sel.value;sel.replaceChildren(...channels.map(c=>new Option(c.title,c.id)));if(channels.some(c=>c.id===selected))sel.value=selected;
 const names=new Map(channels.map(c=>[c.id,c.title]));const area=$('meet-rooms');area.replaceChildren();
 for(const r of list.filter(x=>!x.ended)){const card=el('article',undefined,'meet-room');const flag=el('span',r.locked?'잠금':r.lobby?'승인 대기실':'권한 기반 입장','meet-room-tag');card.append(flag,el('h3',r.title),el('p',(names.get(r.channel)||r.channel)+' · 주최 '+r.host,'muted'),el('p',r.participants+' / '+r.capacity+'명','muted'),btn('회의 입장',()=>join(r).catch(error),'primary'));if(r.hostControl)card.append(btn('종료',()=>{if(confirm('이 회의방을 종료하시겠습니까?'))api(path(r.id,'manage'),'POST',{action:'end'}).then(loadRooms).catch(error)},'danger'));area.append(card)}
 if(!area.children.length)area.append(el('p','진행 중인 회의가 없습니다.','muted'));
 const history=$('meet-history');history.replaceChildren();const table=el('table'),head=el('tr');for(const x of ['회의명','주최자','개설 시각','종료 시각'])head.append(el('th',x));const thead=el('thead');thead.append(head);table.append(thead);const body=el('tbody');for(const r of list.filter(x=>x.ended).slice(0,30)){const tr=el('tr');for(const v of [r.title,r.host,date(r.created),date(r.ended)])tr.append(el('td',v));body.append(tr)}table.append(body);history.append(table);
 const invite=new URLSearchParams(location.search).get('meeting');if(invite&&list.some(r=>r.id===invite&&!r.ended)){const target=list.find(r=>r.id===invite);if(!window.KomscoMeeting.invited){window.KomscoMeeting.invited=true;await join(target)}}
}
async function join(r){
 if(room||joining)return;error('');joining=true;const e=++epoch;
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
  if(e!==epoch||!room)return;failures=0;room=d.room;txt('meet-status',d.admitted?(d.room.locked?'회의 잠금 · ':'')+'회의 진행 중':'주최자 입장 승인 대기');
  show('meet-lock',d.admitted&&d.room.hostControl);show('meet-end',d.admitted&&d.room.hostControl);txt('meet-lock',d.room.locked?'잠금 해제':'회의 잠금');
  if(d.admitted){if(!admitted){admitted=true;ice=d.ice;show('meet-wait',false);show('meet-active');syncLocal()}
   const roster=d.peers;for(const id of [...peers.keys()])if(!roster.some(x=>x.id===id))drop(id);
   for(const x of roster){if(x.id===member)continue;const p=peer(x.id,x.name);if(member<x.id&&!p.offerStarted&&!p.pc.remoteDescription)sendOffer(x.id,p)}
   for(const ev of d.events){if(e!==epoch)return;try{await handleEvent(ev,roster)}catch(err){error(err)}cursor=ev.seq}
   if(e!==epoch||!room)return;renderRoster(d);
  }
 }catch(err){if(e!==epoch)return;if([401,403,404,410,409].includes(err.status)||++failures>=3){error(err);await leave(false);return}txt('meet-status','연결 재시도 중')}
 if(e===epoch&&room)timer=setTimeout(()=>poll(e),650);
}
async function replace(kind,track){await Promise.all([...peers.values()].map(p=>p[kind].replaceTrack(track).catch(error)))}
async function device(kind){
 if(!admitted||devicesBusy)return;devicesBusy=true;const e=epoch;
 try{
  if(!navigator.mediaDevices)throw Error('카메라·마이크에는 HTTPS 또는 localhost가 필요합니다.');
  if(kind==='audio'&&localAudio){localAudio.stop();localAudio=null;await replace('audio',null)}
  else if(kind==='video'&&localVideo){localVideo.stop();localVideo=null;if(!screenTrack)await replace('video',null)}
  else{const stream=await navigator.mediaDevices.getUserMedia(kind==='audio'?{audio:{echoCancellation:true,noiseSuppression:true},video:false}:{audio:false,video:{width:{ideal:640},height:{ideal:360},frameRate:{ideal:24,max:30}}});const track=kind==='audio'?stream.getAudioTracks()[0]:stream.getVideoTracks()[0];if(e!==epoch||!room){stream.getTracks().forEach(t=>t.stop());return}
   if(kind==='audio'){localAudio=track;await replace('audio',track)}else{localVideo=track;if(!screenTrack)await replace('video',track)}
   track.onended=()=>{if(kind==='audio'&&localAudio===track){localAudio=null;replace('audio',null)}else if(kind==='video'&&localVideo===track){localVideo=null;if(!screenTrack)replace('video',null)}syncLocal();announce()}
  }
  if(e===epoch){syncLocal();await announce();txt('meet-media-note','장치 설정이 반영되었습니다.')}
 }catch(err){if(e===epoch)error(err)}finally{if(e===epoch)devicesBusy=false}
}
async function stopShare(){if(screenTrack){screenTrack.stop();screenTrack=null;await replace('video',localVideo);syncLocal();await announce()}}
async function share(){if(!admitted||devicesBusy)return;devicesBusy=true;const e=epoch;try{if(screenTrack){await stopShare();return}if(!navigator.mediaDevices?.getDisplayMedia)throw Error('이 브라우저는 화면 공유를 지원하지 않습니다.');const stream=await navigator.mediaDevices.getDisplayMedia({video:true,audio:false});if(e!==epoch||!room){stream.getTracks().forEach(t=>t.stop());return}screenTrack=stream.getVideoTracks()[0];screenTrack.onended=()=>{if(e===epoch)stopShare().catch(error)};await replace('video',screenTrack);syncLocal();await announce()}catch(err){if(e===epoch)error(err)}finally{if(e===epoch)devicesBusy=false}}
function init(){
 $('meet-refresh').onclick=()=>loadRooms().catch(error);
 $('meet-create-form').onsubmit=async ev=>{ev.preventDefault();const b=ev.target.querySelector('button[type="submit"]');b.disabled=true;try{const r=await api('meetings','POST',{title:$('meet-title').value,channel:$('meet-channel').value,lobby:$('meet-lobby').value==='true'});$('meet-title').value='';await join(r)}catch(err){error(err)}finally{b.disabled=false}};
 $('meet-leave').onclick=()=>leave(true);$('meet-end').onclick=()=>{if(confirm('모든 참가자의 회의를 종료할까요?'))manage('end')};$('meet-lock').onclick=()=>manage(room.locked?'unlock':'lock');
 $('meet-invite').onclick=async()=>{if(!room)return;const u=new URL(location.href);u.search='';u.searchParams.set('meeting',room.id);try{await navigator.clipboard.writeText(u.href);txt('meet-media-note','초대 링크를 복사했습니다.')}catch{window.prompt('초대 링크 복사',u.href)}};
 $('meet-mic').onclick=()=>device('audio');$('meet-cam').onclick=()=>device('video');$('meet-share').onclick=()=>share();$('meet-hand').onclick=()=>{hand=!hand;updateButtons();announce()};
 $('meet-sound').onclick=()=>{sound=!sound;for(const [id,t] of tiles)if(id!==member){t.video.muted=!sound;t.video.play().catch(error)}updateButtons()};
 $('meet-chat-form').onsubmit=async ev=>{ev.preventDefault();const input=$('meet-chat-input'),v=input.value;try{await act('chat',{text:v});input.value=''}catch(err){error(err)}};
 window.addEventListener('pagehide',()=>{if(room&&member)api(path(room.id,'leave'),'POST',{member},true).catch(()=>{});cleanup()});
}
init();
window.KomscoMeeting={invited:false,setEnabled(v){enabled=!!v;if(!enabled)leave(false)},open(){if(enabled&&!room)loadRooms().catch(error)},leave};
})();
