'use strict';
const $=id=>document.getElementById(id),preview=window.KOMSCO_PREVIEW===true;
let role=null,latest=null,player=null,currentUrl=null,requestBusy=false,refreshing=false,loggedIn=false;
const show=(id,value=true)=>{$(id).hidden=!value};
const txt=(id,value)=>{$(id).textContent=value};
const formatDate=v=>v?new Date(v).toLocaleString('ko-KR'):'—';
function message(text){txt('message',text);show('message',Boolean(text))}
async function api(p,method='GET',body){
  const res=await fetch('/api/'+p,{method,credentials:'same-origin',headers:method==='POST'?{'Content-Type':'application/json','X-Komsco-Request':'1'}:{},body:body?JSON.stringify(body):undefined,cache:'no-store'});
  const j=await res.json();if(!res.ok){if(res.status===401&&p!=='login')loginView();throw Error(j.error||'요청 실패')}return j;
}
function loginView(){role=null;loggedIn=false;show('console',false);show('login-panel');show('logout',false);destroyPlayer();$('record-player').pause();$('record-player').removeAttribute('src');$('record-player').load();$('record-list').replaceChildren();show('key-box',false);txt('obs-url','');}
function openConsole(r){role=r;loggedIn=true;show('console');show('login-panel',false);show('logout',!preview);show('admin-controls',role==='admin'&&!preview);show('viewer-info',role!=='admin'&&!preview);txt('role-label',preview?'읽기 전용 미리보기':role==='admin'?'방송 관리자':'시청자');if(r!=='admin')show('key-box',false)}
function destroyPlayer(){if(player){player.destroy();player=null}const v=$('video');v.pause();v.removeAttribute('src');v.load();currentUrl=null}
function play(url,force=false){
  if(url===currentUrl&&!force)return;
  destroyPlayer();if(!url){show('video-empty');return}
  currentUrl=url;const v=$('video');show('video-empty',false);
  if(window.Hls&&Hls.isSupported()){player=new Hls({enableWorker:true});player.loadSource(url);player.attachMedia(v);player.on(Hls.Events.MANIFEST_PARSED,()=>v.play().catch(()=>{}));player.on(Hls.Events.ERROR,(_,data)=>{if(data.fatal){txt('media-note','재생 오류 · 재생 갱신을 누르세요.');destroyPlayer();show('video-empty');txt('video-title','재생 연결 실패')}})}
  else if(v.canPlayType('application/vnd.apple.mpegurl')){v.src=url;v.play().catch(()=>{})}
  else{show('video-empty');txt('video-title','HLS 플레이어 미설치');txt('video-caption','npm install 또는 Docker 빌드 후 다시 시도하세요.')}
}
function render(s){
  latest=s;txt('connection',preview?'정적 미리보기':s.engineOnline?'MediaMTX 연결':'제어 서버 연결');$('connection').classList.toggle('up',s.engineOnline&&!preview);
  txt('input',s.inputReady?'수신 중':s.mode==='demo'?'테스트':'대기');txt('input-detail',s.engineOnline?'MediaMTX 온라인':preview?'미리보기':'MediaMTX 미연결');
  txt('play-state',s.ready?'재생 가능':'대기');txt('rec-state',s.recording?'녹화 중':'대기');txt('space',s.freeMB==null?'—':(s.freeMB/1024).toFixed(1)+' GB');
  txt('mode',({idle:'대기',obs:'OBS 송출',demo:'테스트 패턴'})[s.mode]||'대기');txt('worker',s.workerRunning?'실행 중':'정지');txt('start-at',formatDate(s.started));txt('live-label',s.ready?'LIVE':'OFFLINE');$('live-dot').classList.toggle('on',s.ready);
  txt('video-title',s.ready?'재생 연결 중':s.armed?'OBS 송출 대기':'방송 대기 중');txt('video-caption',preview?'실제 서버 연결 시 영상 재생 가능':'송출 준비 또는 테스트 패턴을 실행하세요.');
  txt('media-note',s.ready?'HLS 신호 수신 중':s.note||'재생 신호 대기');
  $('arm').disabled=requestBusy||s.mode!=='idle'||!s.engineOnline;$('demo').disabled=requestBusy||s.mode!=='idle'||!s.demoAllowed;$('stop').disabled=requestBusy||s.mode==='idle'&&!s.workerRunning;
  if(!s.armed){show('key-box',false);txt('obs-url','')}
  if(!preview)play(s.streamUrl);
}
async function refresh(){if(preview||!loggedIn||refreshing||requestBusy)return;refreshing=true;try{render(await api('status'));if(!document.querySelector('[data-view="recordings"]').hidden)await recordings()}catch(e){message(e.message)}finally{refreshing=false}}
async function recordings(){const list=preview?[]:await api('recordings'),tb=$('record-list');tb.replaceChildren();if(!list.length){const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=3;td.textContent='검증된 녹화 영상이 없습니다.';tr.append(td);tb.append(tr);return}
 for(const item of list){const tr=document.createElement('tr'),a=document.createElement('td'),b=document.createElement('td'),c=document.createElement('td');a.textContent=formatDate(item.created);b.textContent=(item.bytes/1048576).toFixed(2)+' MB';const play=document.createElement('button');play.className='ghost';play.textContent='재생';play.onclick=()=>{const v=$('record-player');v.src=item.url;show('record-player');v.play().catch(()=>{})};const dl=document.createElement('a');dl.href=item.url;dl.download=item.id+'.mp4';dl.textContent='다운로드';c.append(play,dl);tr.append(a,b,c);tb.append(tr)}}
async function command(name){
 if(preview||role!=='admin'||requestBusy)return;requestBusy=true;message('');if(latest)render(latest);
 try{const r=await api('admin/'+name,'POST',{});if(name==='arm'){const host=location.hostname.includes(':')?'['+location.hostname+']':location.hostname;txt('obs-url','rtmp://'+host+':'+r.port+'/live?user='+r.user+'&pass='+r.key);txt('expiry','만료 '+formatDate(r.expires));show('key-box');message('송출 URL 발급 완료. OBS에서 방송을 시작하세요.')}else{if(name==='stop'){show('key-box',false);txt('obs-url','')}message(r.note||'작업 요청 완료. 상태를 확인하세요.')}}catch(e){message(e.message)}finally{requestBusy=false;await refresh()}
}
document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>{if(!loggedIn)return;document.querySelectorAll('[data-page]').forEach(n=>n.classList.toggle('active',n===b));document.querySelectorAll('[data-view]').forEach(n=>n.hidden=n.dataset.view!==b.dataset.page);txt('heading',({overview:'운영 대시보드',recordings:'녹화 보관함',guide:'송출 가이드'})[b.dataset.page]);if(b.dataset.page==='recordings')recordings().catch(e=>message(e.message));else{$('record-player').pause()}}));
$('login-form').addEventListener('submit',async e=>{e.preventDefault();const submit=e.target.querySelector('button');submit.disabled=true;try{const r=await api('login','POST',{role:$('role').value,password:$('password').value});$('password').value='';openConsole(r.role);await refresh()}catch(e){txt('login-message',e.message)}finally{submit.disabled=false}});
$('logout').onclick=async()=>{try{await api('logout','POST',{})}finally{loginView()}};
$('arm').onclick=()=>command('arm');$('demo').onclick=()=>command('demo');$('stop').onclick=()=>command('stop');
$('copy-url').onclick=async()=>{try{await navigator.clipboard.writeText($('obs-url').textContent);message('송출 URL 복사됨')}catch{message('주소를 직접 선택하여 복사하세요.')}};
$('reload-video').onclick=()=>{if(latest?.streamUrl)play(latest.streamUrl,true)};$('refresh-recordings').onclick=()=>recordings().catch(e=>message(e.message));
function clock(){txt('clock',new Date().toLocaleTimeString('ko-KR',{hour12:false}))}clock();setInterval(clock,1000);
if(preview){openConsole('viewer');show('preview-banner');render({mode:'idle',engineOnline:false,ready:false,freeMB:null,demoAllowed:false});txt('video-title','정적 미리보기');txt('video-caption','내부 서버에서 영상이 재생됩니다.')}
else{api('session').then(r=>{if(r.role){openConsole(r.role);refresh()}else loginView()}).catch(()=>loginView());setInterval(refresh,2500)}
