const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {spawn}=require('child_process');const {mkdtempSync,rmSync,writeFileSync}=require('fs');const {tmpdir}=require('os');const {join}=require('path');const {randomBytes}=require('crypto');const assert=require('assert/strict');
(async()=>{let s,b,lk;const dir=mkdtempSync(join(tmpdir(),'kse-meet-'));const admin=randomBytes(24).toString('hex'),viewer=randomBytes(24).toString('hex'),employee=randomBytes(24).toString('hex'),employee2=randomBytes(24).toString('hex');const base='http://127.0.0.1:18785';const errors=[],admissionResponses=new WeakMap(),meetingPolls=new WeakMap();
try{
 const sfuMode=!!process.env.LIVEKIT_BIN;const sfuEnv={MEETING_SFU_ENABLED:'false'};
 if(sfuMode){const lkSecret=randomBytes(24).toString('hex');const config=join(dir,'livekit.yaml');writeFileSync(config,JSON.stringify({port:17880,bind_addresses:['127.0.0.1'],rtc:{tcp_port:17881,udp_port:17882,use_external_ip:false,node_ip:'127.0.0.1'},keys:{'kse-ci':lkSecret},logging:{level:'warn'}}),{mode:0o600});
 lk=spawn(process.env.LIVEKIT_BIN,['--config',config],{stdio:['ignore','ignore','inherit']});
 let ready=false;for(let i=0;i<50;i++){if(lk.exitCode!==null)throw Error('LiveKit startup failed');try{await fetch('http://127.0.0.1:17880');ready=true;break}catch{}await new Promise(r=>setTimeout(r,200))}assert(ready,'LiveKit not ready');
 Object.assign(sfuEnv,{MEETING_SFU_ENABLED:'true',MEETING_SFU_PUBLIC_URL:'ws://127.0.0.1:17880',MEETING_SFU_API_URL:'http://127.0.0.1:17880',MEETING_SFU_API_KEY:'kse-ci',MEETING_SFU_API_SECRET:lkSecret,MEETING_EGRESS_ENABLED:'false',MEETING_EXTERNAL_ENABLED:'false'});
 }
 s=spawn(process.execPath,['apps/api/server.mjs'],{env:{...process.env,...sfuEnv,ADMIN_LOGIN_NUMBER:'12345678',ADMIN_PASSWORD:admin,VIEWER_PASSWORD:viewer,ENGINE_SECRET:randomBytes(24).toString('hex'),PORT:'18785',AUTH_PORT:'18786',DATA_DIR:dir,ENABLE_TEST_PATTERN:'true',MIN_FREE_MB:'10'},stdio:['ignore','pipe','inherit']});s.stdout.resume();
 await new Promise(r=>setTimeout(r,900));b=await chromium.launch({executablePath:process.env.CHROMIUM_BIN||undefined,headless:true,args:[...JSON.parse(process.env.CHROMIUM_EXTRA_ARGS||'[]'),'--no-sandbox','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required','--disable-dev-shm-usage','--disable-features=WebRtcHideLocalIpsWithMdns','--allow-loopback-in-peer-connection','--force-webrtc-ip-handling-policy=default']});
 async function context(){const c=await b.newContext({viewport:{width:1440,height:900},permissions:['camera','microphone']});const p=await c.newPage();p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>{if(/^SFU (media reconciliation|roster UI|enterprise UI):/.test(m.text()))errors.push(m.text())});p.on('response',async r=>{if(new URL(r.url()).pathname.endsWith('/poll')){try{const d=await r.json();meetingPolls.set(p,{status:r.status(),admitted:d.admitted,peers:d.peers?.map(x=>({id:x.id,reaction:x.reaction?.kind})),error:d.error})}catch{meetingPolls.set(p,{status:r.status()})}return}if(!new URL(r.url()).pathname.endsWith('/admission'))return;try{const d=await r.json();admissionResponses.set(p,{status:r.status(),waiting:d.waiting?.length,hostControl:d.room?.hostControl,error:d.error})}catch{admissionResponses.set(p,{status:r.status()})}});await p.addInitScript(()=>{const Orig=window.RTCPeerConnection;window.__pcs=[];window.RTCPeerConnection=class extends Orig{constructor(...args){super(...args);window.__pcs.push(this)}}});await p.goto(base);return p}
 async function login(p,pw,who='admin',id=''){if(who==='admin'){await p.goto(base+'/admin/');await p.locator('#username').fill('12345678');await p.locator('#password').fill(pw);await p.locator('#login-form button').click();await p.locator('#console').waitFor({state:'visible'})}else{await p.locator('#kl-login-toggle').click();await p.locator('#kl-username').fill(id);await p.locator('#kl-password').fill(pw);await p.locator('#kl-login-form button').click();await p.locator('#meeting-surface').waitFor({state:'visible'})}}
 // Exercise the same visible approval controls as a real host. No force click,
 // direct admission API, or skipped assertion.
 async function enterGuest(p){
  const [response]=await Promise.all([p.waitForResponse(r=>/^\/api\/meetings\/[a-f0-9]{24}\/join$/.test(new URL(r.url()).pathname)&&r.request().method()==='POST'),p.locator('#kl-prejoin-enter').click()]);
  assert.equal(response.status(),200,'guest join must succeed');
  const j=await response.json();assert.equal(j.admitted,false);assert.match(j.member,/^[a-f0-9]{24}$/);
  return {member:j.member,room:new URL(response.url()).pathname.split('/')[3]};
 }
 async function approveGuest(host,guest,joined,name){
  await guest.locator('#meet-wait').waitFor({state:'visible'});
  assert(!await guest.locator('#meet-active').isVisible(),'guest must remain in the waiting room');
  try{
   // Verify the authenticated host actually receives the pending ID; then
   // require the corresponding visible approval control (not a direct API call).
   const response=await host.waitForResponse(async r=>{
    if(new URL(r.url()).pathname!=='/api/meetings/'+joined.room+'/admission'||!r.ok())return false;
    const d=await r.json();return d.waiting?.some(x=>x.id===joined.member);
   },{timeout:20000});
   const d=await response.json();assert.equal(d.waiting.find(x=>x.id===joined.member).name,name);
   const row=host.locator('#meet-waiting [data-waiting-id="'+joined.member+'"]');
   await row.waitFor({state:'attached',timeout:10000});
   assert.equal(await row.locator('b').textContent(),name);
   const toggle=host.locator('#meet-side-toggle');
   if(await toggle.getAttribute('aria-expanded')!=='true')await toggle.click();
   await host.locator('#kl-panel-people').waitFor({state:'visible'});
   await row.getByRole('button',{name:'승인',exact:true}).click({timeout:20000});
   await guest.locator('#meet-active').waitFor({state:'visible',timeout:20000});
   await guest.locator('#meet-wait').waitFor({state:'hidden'});
   await row.waitFor({state:'detached',timeout:20000});
   console.log('Waiting room admission UI verified:',name);
  }catch(err){
   for(const [label,p] of [['host',host],['guest',guest]])console.error('Admission UI diagnostics',label,await p.evaluate(()=>{const get=id=>document.getElementById(id),visible=id=>!!get(id)?.getClientRects().length;return {status:get('meet-status')?.textContent,retryReason:get('meet-status')?.title,error:get('meet-error')?.textContent,active:visible('meet-active'),waiting:visible('meet-wait'),panel:visible('kl-panel-people'),panelExpanded:get('meet-side-toggle')?.getAttribute('aria-expanded'),waitingBox:visible('meet-waiting-box'),waitingRows:get('meet-waiting')?.children.length}}).catch(()=>({closed:true})));
   console.error('Host admission API diagnostics',admissionResponses.get(host)||'no response');
   throw err;
  }
 }
 const a=await context();await login(a,admin);const result=await a.evaluate(async({employee,employee2})=>{for(const [id,name,pw] of [['emp01','조달 직원',employee],['emp02','교육 직원',employee2]]){const r=await fetch('/api/admin/users',{method:'POST',headers:{'Content-Type':'application/json','X-Komsco-Request':'1'},body:JSON.stringify({id,name,password:pw,enabled:true,department:'조달관리부',site:'본사'})});if(!r.ok)throw Error(await r.text())}return true},{employee,employee2});assert(result);
 await a.goto(base);await a.locator('#meeting-surface').waitFor({state:'visible'});await a.locator('#kl-test').click();await a.locator('#meet-test-camera').click();await a.waitForFunction(()=>document.getElementById('meet-test-video').videoWidth>0,{}, {polling:200});await a.locator('#meet-device-close').click();assert(await a.evaluate(()=>document.getElementById('meet-test-video').srcObject===null));console.log('Prejoin camera preview and cleanup passed');await a.locator('#meet-channel option').first().waitFor({state:'attached'});await a.locator('#meet-title').fill('조달관리부 화상회의');if(sfuMode)await a.locator('#meet-mode').selectOption('sfu');await a.locator('#meet-create-form button').click();await a.locator('#meet-active').waitFor({state:'visible'});
 const e=await context();await e.setViewportSize({width:390,height:844});assert(await e.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));const code=(await a.locator('#meet-room-code').textContent()).match(/\d{11}/)[0];await e.locator('#kl-room-code').fill(code);await e.locator('#kl-join-form button').click();await e.locator('#kl-username').fill('emp01');await e.locator('#kl-password').fill(employee);await e.locator('#kl-login-form button').click();await e.locator('#kl-prejoin').waitFor();await e.locator('#kl-preview-toggle').click();await e.waitForFunction(()=>document.getElementById('kl-preview-video').videoWidth>0,{}, {polling:200});const eJoined=await enterGuest(e);await e.locator('#meet-wait').waitFor({state:'visible'});assert(await e.evaluate(()=>document.getElementById('kl-preview-video').srcObject===null));await e.setViewportSize({width:1440,height:900});assert(!await e.locator('#meet-active').isVisible());
 await approveGuest(a,e,eJoined,'조달 직원');
 const f=await context();await login(f,employee2,'employee','emp02');const rid=await a.evaluate(async()=>{const r=await fetch('/api/meetings');return (await r.json()).find(x=>!x.ended).id});await f.goto(base+'/?meeting='+rid);await f.locator('#kl-prejoin').waitFor();const fJoined=await enterGuest(f);await f.locator('#meet-wait').waitFor();console.log('Admin login + employee login, numeric meeting code and invite prejoin verified');await approveGuest(a,f,fJoined,'교육 직원');
 await Promise.all([a,e,f].map(async p=>{await p.locator('#meet-cam').click();await p.locator('#meet-cam[aria-pressed=true]').waitFor();await p.locator('#meet-mic').click();await p.locator('#meet-mic[aria-pressed=true]').waitFor()}));
 if(!sfuMode){await Promise.all([a,e,f].map(p=>p.waitForFunction(()=>window.__pcs.filter(x=>x.connectionState==='connected').length===2,{}, {timeout:40000})));
 for(const p of [a,e,f])await p.waitForFunction(async()=>{const pcs=window.__pcs.filter(x=>x.connectionState==='connected');if(pcs.length!==2)return false;for(const pc of pcs){const stats=await pc.getStats();if(![...stats.values()].some(x=>x.type==='inbound-rtp'&&x.kind==='video'&&x.bytesReceived>1000&&x.framesDecoded>0)||![...stats.values()].some(x=>x.type==='inbound-rtp'&&x.kind==='audio'&&x.bytesReceived>0))return false}return true},{},{timeout:40000});
 }else{for(const p of [a,e,f])await p.waitForFunction(async()=>{let audio=0,video=0;for(const pc of __pcs){if(pc.connectionState!=='connected')continue;for(const st of (await pc.getStats()).values()){if(st.type==='inbound-rtp'&&st.kind==='audio'&&st.bytesReceived>0)audio++;if(st.type==='inbound-rtp'&&st.kind==='video'&&st.framesDecoded>0)video++}}return audio>=2&&video>=2},{},{timeout:60000})}
 await a.locator('#kl-video-fit').click();assert(await a.evaluate(()=>document.body.classList.contains('kl-video-fill')));await a.locator('#kl-video-fit').click();await a.locator('#kl-self-mirror').click();assert(!await a.evaluate(()=>document.body.classList.contains('kl-self-mirrored')));await a.locator('#kl-self-mirror').click();await a.locator('#meet-layout-switch').click();await a.locator('.meet-pinned').waitFor();await a.locator('#meet-layout-switch').click();if(process.env.KLIVE_CAPTURE_DIR)await a.screenshot({path:process.env.KLIVE_CAPTURE_DIR+'/desktop-call.png',fullPage:true});
 // Subscribe to the response and the short-lived visible reaction before
 // clicking, so the five-second window cannot be missed by test scheduling.
 const reactionPath='/api/meetings/'+eJoined.room+'/reaction',pollPath='/api/meetings/'+eJoined.room+'/poll';
 const reactionLocator=p=>p.locator('[data-peer="'+eJoined.member+'"] .kl-reaction-float').filter({hasText:'👏'});
 const reactionPoll=p=>p.waitForResponse(async r=>{
  if(new URL(r.url()).pathname!==pollPath||!r.ok())return false;
  try{return (await r.json()).peers?.some(x=>x.id===eJoined.member&&x.reaction?.kind==='clap')}catch{return false}
 },{timeout:15000});
 try{
  await Promise.all([
   e.waitForResponse(r=>new URL(r.url()).pathname===reactionPath&&r.request().method()==='POST',{timeout:15000}).then(async sent=>{assert.equal(sent.status(),200,'reaction POST must be accepted');assert.equal((await sent.json()).ok,true)}),
   reactionPoll(a),reactionPoll(f),
   reactionLocator(a).waitFor({state:'visible',timeout:15000}),
   reactionLocator(f).waitFor({state:'visible',timeout:15000}),
   e.locator('[data-reaction=clap]').click()
  ]);
  for(const p of [a,f])await p.waitForFunction(id=>{const x=document.querySelector('[data-peer="'+id+'"] .kl-reaction-float');return !!x&&x.hidden},eJoined.member,{timeout:10000});
  console.log((sfuMode?'SFU':'P2P')+' reaction: POST, two remote poll responses, visible tiles, expiry verified');
 }catch(err){
  for(const [label,p] of [['host',a],['sender',e],['guest',f]]){
   console.error('Reaction diagnostics',label,meetingPolls.get(p)||'no poll',await p.evaluate(()=>({status:document.getElementById('meet-status')?.textContent,retry:document.getElementById('meet-status')?.title,error:document.getElementById('meet-error')?.textContent,note:document.getElementById('meet-media-note')?.textContent,tiles:[...document.querySelectorAll('.meet-tile')].map(t=>({id:t.dataset.peer,hidden:t.classList.contains('meet-hidden-video'),reaction:t.querySelector('.kl-reaction-float')?.textContent,reactionHidden:t.querySelector('.kl-reaction-float')?.hidden})),rtc:window.__pcs.map(pc=>pc.connectionState)})).catch(()=>({closed:true})));
  }
  console.error('Browser errors',errors);throw err;
 }
 await a.locator('#meet-effects').click();await a.locator('#meet-background').selectOption('office');await a.locator('#meet-brightness').fill('115');await a.locator('#meet-quality-mode').selectOption('1');await a.locator('#meet-apply-video').click();await a.waitForFunction(()=>document.getElementById('meet-effect-status').textContent.includes('기기 내 영상 효과 송출 중'));await a.waitForFunction(()=>{const v=document.querySelector('[data-own=true] video');return v?.srcObject?.getVideoTracks()[0]?.getSettings().width===480&&v.videoWidth>0});await e.waitForFunction(()=>{const tile=[...document.querySelectorAll('.meet-tile')].find(t=>t.querySelector('.meet-tile-footer b')?.textContent==='관리자');const v=tile?.querySelector('video');if(!v?.videoWidth)return false;const c=document.createElement('canvas');c.width=v.videoWidth;c.height=v.videoHeight;const x=c.getContext('2d');x.drawImage(v,0,0);const p=x.getImageData(12,12,1,1).data;return p[2]>p[1]&&p[1]>p[0]},{},{timeout:20000});await a.locator('#meet-device-close').click();await a.locator('#meet-auto-speaker').click();assert.equal(await a.locator('#meet-auto-speaker').getAttribute('aria-pressed'),'false');await a.locator('#meet-auto-speaker').click();console.log('v1.9 reaction expiry, canvas video effect track + remote composite, quality selection, speaker toggle passed');
 console.log((sfuMode?'SFU':'P2P')+' — 3 browser participants; six directed inbound audio/video streams verified by WebRTC RTP bytes and decoded frames.');
 await e.locator('#kl-chat-toggle').click();await e.locator('#meet-chat-input').fill('회의 채팅 시험');await e.locator('#meet-chat-form button').click();await a.locator('#kl-chat-toggle').click();await f.locator('#kl-chat-toggle').click();await a.locator('#meet-chat').getByText('회의 채팅 시험',{exact:true}).waitFor();await f.locator('#meet-chat').getByText('회의 채팅 시험',{exact:true}).waitFor();
 await e.locator('#meet-hand').click();await a.locator('#kl-tab-people').click();await a.locator('#meet-participants').getByText('손들기',{exact:false}).waitFor();
 await e.setViewportSize({width:390,height:844});assert(await e.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));await e.locator('#meet-side-toggle').click();await e.locator('#meet-side').waitFor();if(process.env.KLIVE_CAPTURE_DIR)await e.screenshot({path:process.env.KLIVE_CAPTURE_DIR+'/mobile-call.png',fullPage:true});await e.locator('#meet-side-toggle').click();await a.locator('#meet-lock').click();await a.getByText('잠금 해제',{exact:true}).waitFor();
 // Audio safety: exactly one playout element per remote participant, never local loopback.
 await e.setViewportSize({width:1440,height:900});
 for(let i=0;i<50;i++){const count=await e.locator('#meet-audio-bus audio').count();if(count===2)break;if(i===49){console.log('Audio router diagnostics',JSON.stringify(await e.evaluate(()=>({count:document.querySelectorAll('#meet-audio-bus audio').length,bus:document.getElementById('meet-audio-bus').outerHTML,rtc:__pcs.map(p=>({state:p.connectionState,transceivers:p.getTransceivers().map(t=>({direction:t.currentDirection,kind:t.receiver.track.kind,muted:t.receiver.track.muted,state:t.receiver.track.readyState}))})),note:document.getElementById('meet-media-note').textContent,error:document.getElementById('meet-error').textContent}))),errors);assert.equal(count,2)}await new Promise(r=>setTimeout(r,200))}
 assert(await e.evaluate(()=>[...document.querySelectorAll('#meet-grid video')].every(v=>v.muted&&!(v.srcObject?.getAudioTracks?.().length))));
 assert(await e.evaluate(()=>[...document.querySelectorAll('#meet-audio-bus audio')].every(a=>a.muted)));
 await e.locator('#meet-audio-settings').click();await e.locator('#meet-audio-mode').selectOption('half');
 await e.locator('#meet-sound').click();await e.locator('#meet-sound[aria-pressed=true]').waitFor();assert(await e.evaluate(()=>[...document.querySelectorAll('#meet-audio-bus audio')].every(a=>a.muted)));
 await e.locator('#meet-mic').click();await e.locator('#meet-mic[aria-pressed=false]').waitFor();await e.waitForFunction(()=>[...document.querySelectorAll('#meet-audio-bus audio')].some(a=>!a.muted&&a.volume<=.8),{}, {polling:200});
 await e.locator('#meet-mic').click();await e.locator('#meet-mic[aria-pressed=true]').waitFor();await e.waitForFunction(()=>[...document.querySelectorAll('#meet-audio-bus audio')].every(a=>a.muted),{}, {polling:200});
 await e.locator('#meet-audio-off').click();await e.locator('#meet-audio-group:not([disabled])').waitFor();await f.locator('#meet-audio-off').click();await f.locator('#meet-audio-settings').click();await f.locator('#meet-audio-group:not([disabled])').waitFor();
 await e.locator('#meet-audio-group').fill('ROOM-1');await f.locator('#meet-audio-group').fill('room-1');
 await e.locator('#meet-sound').click();await e.locator('#meet-sound[aria-pressed=true]').waitFor();await f.locator('#meet-sound').click();await f.waitForFunction(()=>document.getElementById('meet-error').textContent.includes('같은 회의실 코드에 이미 오디오 단말이 있습니다.'),{}, {polling:200});assert.equal(await f.locator('#meet-sound').getAttribute('aria-pressed'),'false');
 await e.locator('#meet-audio-off').click();await e.locator('#meet-audio-group:not([disabled])').waitFor();
 await f.locator('#meet-sound').click();await f.locator('#meet-sound[aria-pressed=true]').waitFor();
 await f.locator('#meet-audio-off').click();await f.locator('#meet-audio-group:not([disabled])').waitFor();await f.locator('#meet-audio-group').fill('');await e.locator('#meet-audio-group').fill('');
 await e.locator('#meet-mic').click();await e.locator('#meet-mic[aria-pressed=true]').waitFor();
 await a.locator('#meet-mute-all').click();await e.locator('#meet-mic[disabled][aria-pressed=false]').waitFor();
 await a.locator('#meet-allow-all').click();await e.locator('#meet-mic:not([disabled])[aria-pressed=false]').waitFor();
 await e.locator('#meet-audio-off').click();await e.locator('#meet-audio-group:not([disabled])').waitFor();
 await e.locator('#meet-test-mic').click();await e.waitForFunction(()=>document.getElementById('meet-device-check').textContent.includes('4초 동안'),{}, {polling:100});
 await e.locator('#meet-diagnose').click();await e.waitForFunction(()=>document.getElementById('meet-diagnose-result').textContent.includes('스피커 시험음은 별도 확인'),{},{timeout:12000});await e.locator('#meet-device-close').click();await f.locator('#meet-device-close').click();
 console.log('Audio isolation, half duplex, one audio endpoint per room code, host mute and explicit re-enable, local microphone test passed');
 // Collaboration in two browsers, including real upload, note and board.
 await e.setViewportSize({width:1440,height:900});
 await a.locator('#meet-open-ws').click();await e.locator('#meet-open-ws').click();
 await a.locator('#kl-work-tab-2').click();await e.locator('#kl-work-tab-2').click();await e.locator('#meet-note').fill('협업 시험 발언');await e.locator('#meet-note-form button').click();await a.locator('#meet-notes').getByText('협업 시험 발언',{exact:false}).waitFor();
 await a.locator('#kl-work-tab-1').click();await e.locator('#kl-work-tab-1').click();await e.locator('#meet-file').setInputFiles({name:'meeting-test.txt',mimeType:'text/plain',buffer:Buffer.from('test content')});await e.locator('#meet-file-form button').click();await a.locator('#meet-files').getByText('meeting-test.txt',{exact:false}).waitFor();
 await a.locator('#kl-work-tab-0').click();await e.locator('#kl-work-tab-0').click();await e.locator('#meet-board').scrollIntoViewIfNeeded();const box=await e.locator('#meet-board').boundingBox();await e.mouse.move(box.x+20,box.y+20);await e.mouse.down();await e.mouse.move(box.x+100,box.y+80,{steps:12});await e.mouse.up();
 await a.waitForFunction(()=>{const c=document.getElementById('meet-board');return c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(v=>v!==0)});
 await a.locator('#meet-ws-close').click();await e.locator('#meet-ws-close').click();console.log('Workspace file sharing, manual transcript and synchronized whiteboard UI passed.');
 // v2.0 actual child-room movement, voting and caption; root room is locked in earlier test.
 await a.locator('#meet-caption-toggle').click();await a.waitForFunction(()=>!document.getElementById('meet-live-caption').hidden&&document.getElementById('meet-live-caption').textContent.includes('협업 시험 발언'));
 await a.locator('#meet-enterprise-toggle').click();await e.locator('#meet-enterprise-toggle').click();
 await a.locator('#meet-poll-question').fill('회의 운영 만족?');await a.locator('#meet-poll-choices').fill('찬성\n반대');await a.locator('#meet-poll-form button').click();
 await e.locator('#meet-poll-list .kl-enterprise-card').filter({hasText:'회의 운영 만족?'}).waitFor();
 await e.locator('#meet-poll-list .kl-poll-choice').filter({hasText:'찬성'}).getByRole('button',{name:'선택',exact:true}).click();
 await a.locator('#meet-poll-list').getByText('1표',{exact:true}).waitFor();await a.locator('#meet-poll-list').getByRole('button',{name:'투표 종료'}).click();await e.locator('#meet-poll-list').getByText('1표',{exact:true}).waitFor();
 await a.locator('#meet-group-title').fill('분임회의 1');await a.locator('#meet-group-members label').filter({hasText:'조달 직원'}).locator('input').check();await a.locator('#meet-group-members label').filter({hasText:'교육 직원'}).locator('input').check();await a.locator('#meet-group-form button').click();
 await e.locator('#meet-group-list').getByText('분임회의 1',{exact:true}).waitFor();await f.locator('#meet-enterprise-toggle').click();await f.locator('#meet-group-list').getByText('분임회의 1',{exact:true}).waitFor();
 // Unlock main for approved return, then accept both explicit media-stopping moves.
 await a.locator('#meet-lock').click();await a.getByText('회의 잠금',{exact:true}).waitFor();
 for(const p of [e,f]){p.once('dialog',d=>d.accept());await p.locator('#meet-group-list').getByRole('button',{name:'이동'}).click();await p.locator('#meet-return-main').waitFor({state:'visible'});assert.equal(await p.locator('#meet-cam').getAttribute('aria-pressed'),'false');assert.equal(await p.locator('#meet-mic').getAttribute('aria-pressed'),'false')}
 await a.waitForFunction(()=>document.getElementById('meet-count').textContent==='1');
 for(const p of [e,f]){await p.locator('#meet-cam').click();await p.locator('#meet-cam[aria-pressed=true]').waitFor()}
 for(const p of [e,f])await p.waitForFunction(async()=>{const pcs=__pcs.filter(x=>x.connectionState==='connected');if(pcs.length!==1)return false;return [...(await pcs[0].getStats()).values()].some(x=>x.type==='inbound-rtp'&&x.kind==='video'&&x.framesDecoded>0)},{},{timeout:30000});
 await e.locator('#kl-chat-toggle').click();await e.locator('#meet-chat-input').fill('소회의실 전용 채팅');await e.locator('#meet-chat-form button').click();await f.locator('#kl-chat-toggle').click();await f.locator('#meet-chat').getByText('소회의실 전용 채팅',{exact:true}).waitFor();assert.equal(await a.locator('#meet-chat').getByText('소회의실 전용 채팅',{exact:true}).count(),0);
 for(const p of [e,f]){p.once('dialog',d=>d.accept());await p.locator('#meet-return-main').click();await p.locator('#meet-active').waitFor();await p.waitForFunction(()=>document.getElementById('meet-return-main').hidden&&document.getElementById('meet-call-title').textContent==='조달관리부 화상회의')}
 await a.waitForFunction(()=>document.getElementById('meet-count').textContent==='3');console.log('Enterprise voting, caption, isolated two-browser breakout RTP and chat, explicit return to main passed');
 // End by host, remote media must close.
 a.once('dialog',d=>d.accept());await a.locator('#meet-end').click();await e.locator('#meeting-home').waitFor({state:'visible'});await f.locator('#meeting-home').waitFor({state:'visible'});assert(await e.evaluate(()=>__pcs.every(p=>p.connectionState==='closed')));await e.goto(base+'/admin/');await e.locator('#login-panel').waitFor();assert(!await e.locator('#console').isVisible());assert.equal(await e.evaluate(async()=> (await fetch('/api/admin/meeting-statistics')).status),403);await a.goto(base+'/admin/');await a.locator('#console').waitFor();await a.locator('#monitor-nav').click();await a.waitForFunction(()=>Number(document.getElementById('meet-stat-visits').textContent)>=7);assert.deepEqual(errors,[]);console.log('Admin-only meeting statistics UI passed');console.log('Lobby admission, chat, hand raise, lock, host end, peer teardown and mobile layout passed');
}catch(e){console.error(e);process.exitCode=1}finally{if(b)await b.close();if(s&&s.exitCode===null&&s.signalCode===null){s.kill('SIGTERM');await new Promise(r=>s.once('close',r))};if(lk&&lk.exitCode===null){lk.kill('SIGTERM');await new Promise(r=>lk.once('close',r))}rmSync(dir,{recursive:true,force:true})}})();
