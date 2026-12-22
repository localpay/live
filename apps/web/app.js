'use strict';
const $=id=>document.getElementById(id),preview=window.KOMSCO_PREVIEW===true;
let channel='live',channelList=[],authEpoch=0,role=null,latest=null,player=null,currentUrl=null,requestBusy=false,refreshing=false,loggedIn=false;
const show=(id,value=true)=>{$(id).hidden=!value};
const txt=(id,value)=>{$(id).textContent=value};
const formatDate=v=>v?new Date(v).toLocaleString('ko-KR'):'—';
function message(text){txt('message',text);show('message',Boolean(text))}
async function api(p,method='GET',body){
  const res=await fetch('/api/'+p+(p.includes('?')?'&':'?')+'channel='+encodeURIComponent(channel),{method,credentials:'same-origin',headers:method==='POST'?{'Content-Type':'application/json','X-Komsco-Request':'1'}:{},body:body?JSON.stringify(body):undefined,cache:'no-store'});
  const j=await res.json();if(!res.ok){if(res.status===401&&p!=='login')loginView();throw Error(j.error||'요청 실패')}return j;
}
function loginView(){message("");authEpoch++;channel='live';channelList=[];latest=null;show('channel-toolbar',false);show('accounts-nav',false);$('user-list').replaceChildren();$('portal-channels').replaceChildren();$('schedule-list').replaceChildren();show('monitor-nav',false);document.querySelectorAll('[id^="mon-"]').forEach(n=>n.replaceChildren());$('restart-worker').disabled=true;role=null;loggedIn=false;show('console',false);show('login-panel');show('logout',false);destroyPlayer();$('record-player').pause();$('record-player').removeAttribute('src');$('record-player').load();$('record-list').replaceChildren();show('key-box',false);txt('obs-url','');}
function openConsole(r){authEpoch++;show('accounts-nav',r==='admin'&&!preview);show('channel-admin',r==='admin'&&!preview);show('schedule-form',r==='admin'&&!preview);document.querySelectorAll('[data-page]').forEach(n=>n.classList.toggle('active',n.dataset.page==='overview'));document.querySelectorAll('[data-view]').forEach(n=>n.hidden=n.dataset.view!=='overview');txt('heading','운영 대시보드');show('monitor-nav',r==='admin'&&!preview);role=r;loggedIn=true;show('console');show('login-panel',false);show('logout',!preview);show('admin-controls',role==='admin'&&!preview);show('viewer-info',role!=='admin'&&!preview);txt('role-label',preview?'읽기 전용 미리보기':role==='admin'?'방송 관리자':role==='employee'?'임직원':'시청자');if(r!=='admin'){show('key-box',false);if(!preview)setPage('portal')}if(!preview){show('channel-toolbar');loadChannels().catch(e=>message(e.message))}}
function destroyPlayer(){if(player){player.destroy();player=null}const v=$('video');v.pause();v.removeAttribute('src');v.load();currentUrl=null;$('quality').replaceChildren(new Option('자동','-1'));$('quality').disabled=true}
function play(url,force=false){
  if(url===currentUrl&&!force)return;
  destroyPlayer();if(!url){show('video-empty');return}
  currentUrl=url;const v=$('video');show('video-empty',false);
  if(window.Hls&&Hls.isSupported()){player=new Hls({enableWorker:true});player.loadSource(url);player.attachMedia(v);player.on(Hls.Events.MANIFEST_PARSED,()=>{if(!player)return;const q=$('quality');q.replaceChildren(new Option('자동','-1'));player.levels.forEach((l,i)=>q.append(new Option(l.height?l.height+'p':Math.round(l.bitrate/1000)+' kbps',String(i))));q.disabled=player.levels.length<2;v.play().catch(()=>{})});player.on(Hls.Events.ERROR,(_,data)=>{if(data.fatal){txt('media-note','재생 오류 · 재생 갱신을 누르세요.');destroyPlayer();show('video-empty');txt('video-title','재생 연결 실패')}})}
  else if(v.canPlayType('application/vnd.apple.mpegurl')){v.src=url;v.play().catch(()=>{})}
  else{show('video-empty');txt('video-title','HLS 플레이어 미설치');txt('video-caption','npm install 또는 Docker 빌드 후 다시 시도하세요.')}
}
function render(s){
  latest=s;txt('profile-label',s.profile==='abr'?'ABR 다중 화질':'HLS 단일 화질');txt('connection',preview?'정적 미리보기':s.engineOnline?'MediaMTX 연결':'제어 서버 연결');$('connection').classList.toggle('up',s.engineOnline&&!preview);
  txt('input',s.inputReady?'수신 중':s.mode==='demo'?'테스트':'대기');txt('input-detail',s.engineOnline?'MediaMTX 온라인':preview?'미리보기':'MediaMTX 미연결');
  txt('play-state',s.ready?'재생 가능':'대기');txt('rec-state',s.recording?'녹화 중':'대기');txt('space',s.freeMB==null?'—':(s.freeMB/1024).toFixed(1)+' GB');
  txt('mode',({idle:'대기',obs:'OBS 송출',demo:'테스트 패턴'})[s.mode]||'대기');txt('worker',s.workerRunning?'실행 중':'정지');txt('start-at',formatDate(s.started));txt('live-label',s.ready?'LIVE':'OFFLINE');$('live-dot').classList.toggle('on',s.ready);
  txt('video-title',s.ready?'재생 연결 중':s.armed?'OBS 송출 대기':'방송 대기 중');txt('video-caption',preview?'실제 서버 연결 시 영상 재생 가능':'송출 준비 또는 테스트 패턴을 실행하세요.');
  txt('media-note',s.ready?'HLS 신호 수신 중':s.note||'재생 신호 대기');
  $('arm').disabled=requestBusy||s.mode!=='idle'||!s.engineOnline;$('demo').disabled=requestBusy||s.mode!=='idle'||!s.demoAllowed;$('stop').disabled=requestBusy||s.mode==='idle'&&!s.workerRunning;
  if(!s.armed){show('key-box',false);txt('obs-url','')}
  if(!preview&&!document.querySelector('[data-view="overview"]').hidden)play(s.streamUrl);
}
async function refresh(){if(preview||!loggedIn||refreshing||requestBusy)return;refreshing=true;try{if(!channel){if(!document.querySelector('[data-view="portal"]').hidden)await portal();return}const c=channel,epoch=authEpoch;const r=await api('status');if(!loggedIn||c!==channel||epoch!==authEpoch)return;render(r);if(!document.querySelector('[data-view="recordings"]').hidden)await recordings();if(role==='admin'&&!document.querySelector('[data-view="monitor"]').hidden)await monitor();if(!document.querySelector('[data-view="portal"]').hidden)await portal()}catch(e){message(e.message)}finally{refreshing=false}}
const stateNames={idle:'대기',live:'정상 송출',starting:'시작 중','awaiting-input':'입력 대기',recovering:'자동 복구',blocked:'복구 제한',stopping:'종료 중'};
const seconds=v=>v==null?'—':(v/1000).toFixed(1)+'초';
async function monitor(){
 if(role!=='admin'||preview)return;
 const c=channel,epoch=authEpoch,d=await api('admin/diagnostics');if(role!=='admin'||!loggedIn||c!==channel||epoch!==authEpoch)return;
 const w=d.worker,r=d.recovery;
 txt('mon-state',stateNames[d.state]||d.state);$('mon-state').dataset.state=d.state;
 txt('mon-router',d.routerOnline?'라우터 연결 · '+(d.inputReady?'입력 수신':'입력 대기'):'라우터 미연결');
 txt('mon-age',seconds(w.playlistAgeMs));txt('mon-watchdog','감시 기준 '+seconds(d.watchdog.staleMs));
 txt('mon-retries',r.retries+' / '+r.max+'회');txt('mon-retry-note',Math.round(r.windowMs/60000)+'분 이내 · 누적 '+r.total+'회');
 txt('mon-memory',d.controlRssMB+' MB');txt('mon-uptime','가동 '+Math.floor(d.controlUptimeSec/60)+'분 '+d.controlUptimeSec%60+'초');
 txt('mon-poll','최근 점검 '+formatDate(d.lastTick));txt('mon-fps',w.progress?(w.progress.fps??'—')+' fps / '+(w.progress.speed??'—')+'×':'—');
 txt('mon-bytes',(w.recordingBytes/1048576).toFixed(2)+' MB');txt('mon-disk',d.disk?(d.disk.freeMB/1024).toFixed(1)+' / '+(d.disk.totalMB/1024).toFixed(1)+' GB':'조회 불가');
 txt('mon-cpu',d.controlCpuSeconds+'초');txt('mon-run',w.runId||'—');
 txt('mon-recovery',r.blocked?'자동 복구가 제한되었습니다. 원인을 확인한 후 재시작하세요.':r.nextAt?'다음 재시도 예정 '+formatDate(r.nextAt):r.recovering?'복구 중 · 새 HLS 신호 대기':'자동 감시 활성 · 이상 발생 시 복구');
 $('restart-worker').disabled=requestBusy||d.mode==='idle'||d.state==='stopping';
 txt('mon-journal',d.journalWriteFailed?'이력 파일 저장 오류 · 화면에는 최근 이벤트 표시':'최근 최대 120건 · 최신순');
 const tb=$('mon-events');tb.replaceChildren();
 for(const e of d.events){const tr=document.createElement('tr');for(const [i,v] of [formatDate(e.at),({info:'정보',warn:'주의',error:'오류'})[e.severity]||e.severity,e.message,e.runId||'—'].entries()){const td=document.createElement('td');td.textContent=v;if(i===1)td.dataset.level=e.severity;tr.append(td)}tb.append(tr)}
}
function cell(tr,value){const td=document.createElement('td');td.textContent=value;tr.append(td);return td}
function button(label,handler){const b=document.createElement('button');b.type='button';b.className='ghost';b.textContent=label;b.onclick=handler;return b}
async function recordings(){const epoch=authEpoch,list=preview?[]:await api('vod');if(epoch!==authEpoch)return;const tb=$('record-list');tb.replaceChildren();
 if(!list.length){const tr=document.createElement('tr'),td=cell(tr,'시청 가능한 영상이 없습니다.');td.colSpan=4;tb.append(tr);return}
 for(const item of list){const tr=document.createElement('tr');cell(tr,(channelList.find(c=>c.id===item.channel)?.title||item.channel)+' / '+item.title);cell(tr,formatDate(item.created));cell(tr,(item.bytes/1048576).toFixed(2)+' MB');const c=cell(tr,'');c.append(button('재생',()=>{const v=$('record-player');v.src=item.url;show('record-player');v.play().catch(()=>{})}));const dl=document.createElement('a');dl.href=item.url;dl.download=item.id+'.mp4';dl.textContent='다운로드';c.append(dl);
 if(role==='admin')c.append(button(item.published?'공개 취소':'검수 / 공개',async()=>{const title=item.published?item.title:prompt('공개할 영상 제목',item.title);if(title===null||!title.trim())return;try{await api('admin/vod','POST',{id:item.id,channel:item.channel,title,published:!item.published});await recordings()}catch(e){message(e.message)}}));tb.append(tr)}
}
async function loadChannels(){const epoch=authEpoch,list=await api('channels');if(epoch!==authEpoch)return;channelList=list;if(!list.some(c=>c.id===channel)){channel=list[0]?.id||'';destroyPlayer();latest=null;}const select=$('channel-select'),scheduleValue=$('schedule-channel').value;select.replaceChildren();$('schedule-channel').replaceChildren();for(const c of list){select.append(new Option(c.title+' ('+c.id+')',c.id));$('schedule-channel').append(new Option(c.title,c.id))}select.value=channel;if(list.some(c=>c.id===scheduleValue))$('schedule-channel').value=scheduleValue;
 txt('channel-label','채널 / '+(channel||'없음'));txt('channel-description',list.find(c=>c.id===channel)?.visibility==='admin'?'관리자 전용':'전체 임직원');document.querySelector('.diag-download').href='/api/admin/diagnostics/download?channel='+encodeURIComponent(channel);return list}
async function portal(){if(preview)return;const epoch=authEpoch,list=await loadChannels();if(!list||epoch!==authEpoch)return;const area=$('portal-channels');area.replaceChildren();for(const c of list){const card=document.createElement('article');card.className='channel-card';const tag=document.createElement('span');tag.className=c.status.ready?'channel-live':'muted';tag.textContent=c.status.ready?'● LIVE':'방송 대기';const title=document.createElement('h3');title.textContent=c.title;const detail=document.createElement('p');detail.className='muted';detail.textContent=c.id+' · '+(c.status.profile==='abr'?'ABR':'단일 화질');card.append(tag,title,detail,button('방송 입장',()=>{if(requestBusy)return;selectChannel(c.id);setPage('overview')}));area.append(card)}if(!list.length)area.textContent='공개된 방송 채널이 없습니다.';
 const schedule=await api('schedule');if(epoch!==authEpoch)return;const target=$('schedule-list');target.replaceChildren();for(const v of schedule){const row=document.createElement('div');row.className='schedule-row';const label=document.createElement('div');const b=document.createElement('b');b.textContent=v.title;const p=document.createElement('p');p.className='muted';p.textContent=(channelList.find(c=>c.id===v.channel)?.title||v.channel)+' · '+formatDate(v.starts)+' ~ '+formatDate(v.ends);label.append(b,p);row.append(label);if(role==='admin')row.append(button('삭제',async()=>{if(confirm('이 편성을 삭제할까요?')){try{await api('admin/schedule','POST',{id:v.id,delete:true});await portal()}catch(e){message(e.message)}}}));target.append(row)}if(!schedule.length)target.textContent='등록된 방송 편성이 없습니다.';
}
async function users(){if(role!=='admin')return;const epoch=authEpoch,list=await api('admin/users');if(epoch!==authEpoch||role!=='admin')return;const tb=$('user-list');tb.replaceChildren();for(const u of list){const tr=document.createElement('tr');cell(tr,u.id);cell(tr,u.name);cell(tr,u.enabled?'사용':'중지');cell(tr,'').append(button('수정',()=>{$('user-id').value=u.id;$('user-name').value=u.name;$('user-enabled').value=String(!!u.enabled);$('user-password').value='';$('user-id').focus()}));tb.append(tr)}}
function selectChannel(id){if(requestBusy||!channelList.some(c=>c.id===id))return;channel=id;latest=null;for(const k of ['arm','demo','stop','restart-worker'])$(k).disabled=true;destroyPlayer();$('channel-select').value=id;show('key-box',false);txt('obs-url','');txt('channel-label','채널 / '+id);document.querySelector('.diag-download').href='/api/admin/diagnostics/download?channel='+encodeURIComponent(id);refresh()}
function setPage(page){if(!loggedIn||(['monitor','accounts'].includes(page)&&role!=='admin'))return;document.querySelectorAll('[data-page]').forEach(n=>n.classList.toggle('active',n.dataset.page===page));document.querySelectorAll('[data-view]').forEach(n=>n.hidden=n.dataset.view!==page);txt('heading',({overview:'운영 대시보드',monitor:'엔진 관제',portal:'사내 방송 포털',accounts:'직원 계정 관리',recordings:'녹화 보관함',guide:'송출 가이드'})[page]);if(page!=='overview')destroyPlayer();else if(latest)render(latest);if(page==='portal'){if(preview)$('portal-channels').textContent='정적 미리보기 · 실제 방송 채널은 내부 서버에서 조회됩니다.';else portal().catch(e=>message(e.message))};if(page==='accounts')users().catch(e=>message(e.message));if(page==='monitor')monitor().catch(e=>message(e.message));if(page==='recordings')recordings().catch(e=>message(e.message));else $('record-player').pause()}
function submitForm(id,action){$(id).addEventListener('submit',async e=>{e.preventDefault();const b=e.target.querySelector('[type="submit"]');b.disabled=true;try{await action();message('저장 완료')}catch(e){message(e.message)}finally{b.disabled=false}})}
submitForm('channel-form',async()=>{await api('admin/channels','POST',{id:$('new-channel').value,title:$('new-channel-title').value,visibility:$('new-channel-visibility').value});$('channel-form').reset();await portal()});
$('channel-update').onclick=async()=>{try{await api('admin/channel-settings','POST',{id:$('new-channel').value,title:$('new-channel-title').value,visibility:$('new-channel-visibility').value});await portal();message('채널 설정 저장 완료')}catch(e){message(e.message)}};
submitForm('schedule-form',async()=>{await api('admin/schedule','POST',{channel:$('schedule-channel').value,title:$('schedule-title').value,starts:new Date($('schedule-start').value).getTime(),ends:new Date($('schedule-end').value).getTime()});$('schedule-form').reset();await portal()});
submitForm('user-form',async()=>{try{await api('admin/users','POST',{id:$('user-id').value,name:$('user-name').value,password:$('user-password').value,enabled:$('user-enabled').value==='true'});$('user-form').reset();await users()}finally{$('user-password').value=''}});
$('quality').onchange=()=>{if(player)player.currentLevel=Number($('quality').value)};$('channel-select').onchange=()=>selectChannel($('channel-select').value);$('refresh-portal').onclick=()=>portal().catch(e=>message(e.message));$('role').onchange=()=>show('employee-login',$('role').value==='employee');
async function command(name){
 if(preview||role!=='admin'||requestBusy||!channel)return;requestBusy=true;$('channel-select').disabled=true;message('');if(latest)render(latest);
 try{const r=await api('admin/'+name,'POST',{profile:$('profile').value});if(name==='arm'){const host=location.hostname.includes(':')?'['+location.hostname+']':location.hostname;txt('obs-url','rtmp://'+host+':'+r.port+'/'+r.path+'?user='+r.user+'&pass='+r.key);txt('expiry','만료 '+formatDate(r.expires));show('key-box');message('송출 URL 발급 완료. OBS에서 방송을 시작하세요.')}else{if(name==='stop'){show('key-box',false);txt('obs-url','')}message(r.note||'작업 요청 완료. 상태를 확인하세요.')}}catch(e){message(e.message)}finally{requestBusy=false;$('channel-select').disabled=false;await refresh()}
}
document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>setPage(b.dataset.page)));
$('login-form').addEventListener('submit',async e=>{e.preventDefault();const submit=e.target.querySelector('button');submit.disabled=true;try{const r=await api('login','POST',{role:$('role').value,username:$('username').value,password:$('password').value});$('password').value='';openConsole(r.role);await refresh()}catch(e){txt('login-message',e.message)}finally{submit.disabled=false}});
$('logout').onclick=async()=>{try{await api('logout','POST',{})}finally{loginView()}};
$('restart-worker').onclick=()=>{if(confirm('현재 재생이 잠시 중단될 수 있습니다. FFmpeg 작업자를 재시작하시겠습니까?'))command('restart')};$('refresh-monitor').onclick=()=>monitor().catch(e=>message(e.message));
$('arm').onclick=()=>command('arm');$('demo').onclick=()=>command('demo');$('stop').onclick=()=>command('stop');
$('copy-url').onclick=async()=>{try{await navigator.clipboard.writeText($('obs-url').textContent);message('송출 URL 복사됨')}catch{message('주소를 직접 선택하여 복사하세요.')}};
$('reload-video').onclick=()=>{if(latest?.streamUrl)play(latest.streamUrl,true)};$('refresh-recordings').onclick=()=>recordings().catch(e=>message(e.message));
function clock(){txt('clock',new Date().toLocaleTimeString('ko-KR',{hour12:false}))}clock();setInterval(clock,1000);
if(preview){openConsole('viewer');show('preview-banner');render({mode:'idle',engineOnline:false,ready:false,freeMB:null,demoAllowed:false});txt('video-title','정적 미리보기');txt('video-caption','내부 서버에서 영상이 재생됩니다.')}
else{api('session').then(r=>{if(r.role){openConsole(r.role);refresh()}else loginView()}).catch(()=>loginView());setInterval(refresh,2500)}
