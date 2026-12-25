'use strict';
// K-LIVE Android app bridge and remote control. The app captures and sends the phone screen; this file negotiates
// the SFU session. Consent for control is asked by the app itself, never by this page.
window.KLiveNative=(()=>{
 const app=window.KLiveAndroid||null,W=window.KLiveWorkspace;
 let phase='idle',session=null,seq=0,failures=0,retry=null,asked='',target='idle',mine=null,failedAt=0;
 const call=(op,extra={})=>api(op,{...extra,generation});
 const tell=(name,...args)=>{try{return app?.[name](...args)}catch(e){console.warn('app bridge',name,e);return undefined}};
 const active=()=>phase!=='idle';
 // ---------- presenting this phone ----------
 async function start(){if(!app)return;if(!canPresent()||active())return;if(screen)await stopShare();phase='asking';tell('shareStart')}
 async function negotiate(){const now=++seq;clearTimeout(retry);try{const d=await call('sfu_new',{role:'screen'});if(now!==seq||!active())return;session=d.sessionId;tell('offer',now,JSON.stringify(d.iceServers||iceServers))}catch(e){again(now,e)}}
 function again(now,e){if(now!==seq||!active())return;seq++;failures++;if(failures>=8){stop();error('휴대폰 화면 공유 연결에 실패했습니다. 네트워크를 확인하고 다시 시도하세요.');return}status('화면 공유 재연결 중');clearTimeout(retry);retry=setTimeout(negotiate,Math.min(10000,800*2**failures))}
 async function publish(e){if(e.seq!==seq||!active())return;try{const v=await call('sfu_publish',{role:'screen',sessionId:session,sessionDescription:{type:'offer',sdp:e.sdp},tracks:[{mid:e.mid,trackName:'screen'}]});if(e.seq===seq&&active())tell('answer',e.seq,v.sessionDescription.sdp)}catch(x){again(e.seq,x)}}
 async function live(e){if(e.seq!==seq||!active()||phase==='live')return;try{await call('sfu_ready',{role:'screen',sessionId:session});await api('share',{sharing:true});if(e.seq!==seq||!active())return;const first=failures===0;phase='live';failures=0;if(first)W.notice('휴대폰 화면을 공유하고 있습니다.','다른 앱으로 이동해도 계속됩니다. 알림에서 중지할 수 있습니다.',{sound:false});schedulePoll(0)}catch(x){again(e.seq,x)}}
 async function stop(fromApp=false){if(!active())return;const old=session;phase='idle';session=null;seq++;failures=0;clearTimeout(retry);if(!fromApp)tell('shareStop');endTarget();if(auth&&!stopping){try{if(old)await call('sfu_reset',{role:'screen',sessionId:old})}catch{}try{await api('share',{sharing:false})}catch{}schedulePoll(0)}}
 // ---------- being controlled ----------
 function endTarget(){if(target!=='idle'){target='idle';tell('controlEnd')}if(asked){asked='';tell('cancelAsk')}}
 async function answered(e){if(e.ask!==asked){if(e.accept)tell('controlEnd');return}asked='';if(e.accept)target='starting';try{await api('control_answer',{ask:e.ask,accept:!!e.accept,...(e.reason?{reason:e.reason}:{})});schedulePoll(0)}catch(x){if(e.accept){target='idle';tell('controlEnd')}error(x)}}
 function input(e){if(target!=='idle')tell('input',JSON.stringify(e))}
 // ---------- controlling someone ----------
 const bar=$('control-bar');
 function sendInput(e){if(!mine)return;if(!socket||socket.readyState!==1){if(Date.now()-failedAt>3000){failedAt=Date.now();W.notice('실시간 연결을 다시 맺는 중입니다.','잠시 후 다시 조작하세요.',{sound:false})}return}socket.send(JSON.stringify({type:'input',e}))}
 function surface(tile){let s=tile.querySelector('.control-surface');if(s)return s;s=document.createElement('div');s.className='control-surface';s.setAttribute('aria-label','원격 휴대폰 화면');let path=null,began=0;
  const point=e=>{const v=tile.querySelector('video'),g=videoGeometry(v),x=(e.clientX-g.r.left-g.x)/g.w,y=(e.clientY-g.r.top-g.y)/g.h;return {x:+Math.max(0,Math.min(1,x)).toFixed(4),y:+Math.max(0,Math.min(1,y)).toFixed(4),inside:x>=0&&x<=1&&y>=0&&y<=1}};
  s.onpointerdown=e=>{e.preventDefault();if(e.button===2){sendInput({k:'key',v:'back'});return}const q=point(e);if(!q.inside)return;s.setPointerCapture(e.pointerId);path=[[q.x,q.y]];began=e.timeStamp};
  s.onpointermove=e=>{if(!path)return;const q=point(e),last=path[path.length-1];if(Math.hypot(q.x-last[0],q.y-last[1])>=.006)path.push([q.x,q.y])};
  s.onpointerup=e=>{if(!path)return;let p=path,ms=Math.round(e.timeStamp-began);path=null;const [x,y]=p[0];renderPointer(mine?.target,x,y);
   if(p.length===1)return sendInput({k:ms>=450?'long':'tap',x,y});
   if(p.length>40){const step=(p.length-1)/39;p=Array.from({length:40},(_,i)=>p[Math.round(i*step)])}sendInput({k:'path',p,ms:Math.max(40,Math.min(3000,ms))})};
  s.onpointercancel=()=>{path=null};s.oncontextmenu=e=>e.preventDefault();
  let wheel=0;s.addEventListener('wheel',e=>{e.preventDefault();if(e.timeStamp-wheel<260)return;wheel=e.timeStamp;const q=point(e),to=Math.max(.05,Math.min(.95,q.y+(e.deltaY>0?-.3:.3)));if(q.inside)sendInput({k:'path',p:[[q.x,q.y],[q.x,to]],ms:180})},{passive:false});
  tile.append(s);return s}
 function enter(c){mine=c;document.body.classList.add('controlling');$('control-name').textContent=c.targetName+'님의 휴대폰 제어 중';bar.hidden=false;$('notices').replaceChildren();W.closePanels();W.focusOn(c.target);mark()}
 function mark(){for(const t of $('videos').children){const on=!!mine&&t.id==='tile-'+mine.target;t.classList.toggle('controlled',on);if(on)surface(t);else t.querySelector('.control-surface')?.remove()}}
 function exit(){if(!mine)return;mine=null;document.body.classList.remove('controlling');bar.hidden=true;$('control-text').value='';mark();W.focusOn(null);W.notice('원격 제어가 끝났습니다.','',{sound:false})}
 for(const [id,v] of [['control-back','back'],['control-home','home'],['control-recents','recents']])$(id).onclick=()=>sendInput({k:'key',v});
 $('control-form').onsubmit=e=>{e.preventDefault();const box=$('control-text');if(box.value){sendInput({k:'text',v:box.value.slice(0,300)});box.value=''}};
 $('control-stop').onclick=()=>{api('control_stop').then(()=>schedulePoll(0)).catch(error)};
 function buttons(d){for(const p of d.people){const tile=document.getElementById('tile-'+p.id);if(!tile||p.id===auth.id)continue;let b=tile.querySelector('.tile-control');const can=p.publications?.some(t=>t.trackName==='screen')&&!d.control?.active;
  if(!can){b?.remove();continue}if(!b){b=document.createElement('button');b.type='button';b.className='tile-control';tile.append(b)}
  const waiting=d.control?.waiting===p.id;b.textContent=waiting?'승인 대기 중 · 취소':'원격 제어 요청';b.onclick=async()=>{b.disabled=true;try{await api(waiting?'control_stop':'control_request',waiting?{}:{target:p.id});if(!waiting)W.notice(p.name+'님에게 제어를 요청했습니다.','상대가 휴대폰에서 허용하면 시작됩니다.',{sound:false});schedulePoll(0)}catch(e){error(e)}finally{b.disabled=false}}}}
 function poll(d){const c=d.control?.active||null;
  if(active()&&(d.mediaPaused||!d.host&&d.policy?.share===false))stop();
  const ask=d.control?.ask;if(app&&ask&&ask.id!==asked&&active()){asked=ask.id;tell('askControl',ask.id,ask.name)}else if(!ask&&asked){asked='';tell('cancelAsk')}
  if(c?.target===auth.id){if(target==='idle')api('control_stop').catch(()=>{});else target='active'}else if(target==='active')endTarget();
  if(c?.controller===auth.id){if(!mine)enter(c);else mark()}else exit();
  buttons(d)}
 function on(e){if(e.type==='captured'){phase='connecting';failures=0;negotiate()}else if(e.type==='cancelled'){phase='idle';error(e.message||'화면 공유를 취소했습니다.')}else if(e.type==='offer')publish(e);else if(e.type==='connected')live(e);else if(e.type==='failed'){if(e.seq===seq&&active()){phase='connecting';again(e.seq)}}else if(e.type==='stopped')stop(true);else if(e.type==='answer')answered(e);else if(e.type==='controlStopped'){target='idle';if(auth)api('control_stop').then(()=>schedulePoll(0)).catch(()=>{})}}
 const begin=window.onKoringRoomStart,end=window.onKoringRoomEnd;
 window.onKoringRoomStart=d=>{begin?.(d);tell('setMeeting',true)};
 window.onKoringRoomEnd=d=>{if(active()){phase='idle';session=null;seq++;clearTimeout(retry);tell('shareStop')}endTarget();if(mine){mine=null;document.body.classList.remove('controlling');bar.hidden=true}tell('setMeeting',false);end?.(d)};
 tell('reset');
 return {available:!!app,get sharing(){return active()},start,stop,poll,on,input,denied:(name,why)=>why==='unsupported'?W.notice(name+'님의 앱은 화면 공유 전용입니다.','원격 제어를 받으려면 제어용 앱이 필요합니다.',{sound:false}):W.notice(name+'님이 제어 요청을 거절했습니다.'),undelivered:isActive=>{if(isActive&&Date.now()-failedAt>3000){failedAt=Date.now();W.notice('상대 휴대폰에 조작이 전달되지 않았습니다.','상대의 네트워크가 다시 연결되면 이어집니다.',{sound:false})}},saveFile:(name,data)=>tell('saveFile',name,data)};
})();
