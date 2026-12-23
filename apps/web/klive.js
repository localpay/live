'use strict';
(()=>{
const $=id=>document.getElementById(id),show=(id,v=true)=>{$(id).hidden=!v},txt=(id,v)=>{$(id).textContent=v};
let current=null,pending=null,selected=null,preview=null,previewGeneration=0,inCall=false;
const status=e=>txt('kl-status',e?.message||String(e||''));
async function api(p,method='GET',data){const r=await fetch('/api/'+p,{method,credentials:'same-origin',cache:'no-store',headers:method==='POST'?{'Content-Type':'application/json','X-Komsco-Request':'1'}:{},body:data===undefined?undefined:JSON.stringify(data)});let j;try{j=await r.json()}catch{throw Error('회의 서버가 연결되지 않았습니다. 관리자에게 문의하세요.')}if(!r.ok)throw Error(j.error||'서버 연결 실패');return j}
function stopPreview(){++previewGeneration;if(preview)preview.getTracks().forEach(t=>t.stop());preview=null;$('kl-preview-video').pause();$('kl-preview-video').srcObject=null;show('kl-preview-video',false);show('kl-preview-placeholder');txt('kl-preview-toggle','카메라 미리보기')}
function authForm(){show('kl-auth');$('kl-auth').scrollIntoView({block:'nearest'});$('kl-username').focus()}
function setSession(s){current=s?.meetingAvailable&&['employee','admin'].includes(s.role)?s:null;window.KomscoMeeting.setEnabled(!!current);show('kl-login-toggle',!current);show('kl-logout',!!current);show('kl-user',!!current);txt('kl-user',current?.displayName||'관리자');show('meeting-surface',!!current);if(current){show('kl-auth',false);window.KomscoMeeting.open()}else{show('kl-prejoin',false);stopPreview()}}
function parseCode(raw){const v=raw.trim();if(/^[a-f0-9]{24}$/i.test(v))return v.toLowerCase();if(/^[0-9\s-]+$/.test(v)){const n=v.replace(/[\s-]/g,'');if(/^\d{11}$/.test(n))return n}
 try{const u=new URL(v,location.origin);if(u.origin===location.origin||u.origin==='https://k-live.pages.dev'){const id=u.searchParams.get('meeting');if(/^[a-f0-9]{24}$/.test(id||''))return id}}catch{}
 throw Error('11자리 회의 번호 또는 K-LIVE 초대 링크를 입력하세요.')}
function prejoin(r){selected=r;stopPreview();txt('kl-prejoin-title',r.title);txt('kl-prejoin-info','회의 번호 '+(r.code||r.id)+' · 주최 '+r.host+' · '+r.participants+'/'+r.capacity+'명');show('kl-prejoin');$('kl-prejoin').scrollIntoView({block:'nearest'});status('')}
async function perform(action){if(!current){pending=action;authForm();return}pending=null;try{if(action.type==='join'){prejoin(await window.KomscoMeeting.find(action.code))}else if(action.type==='new'){show('kl-prejoin',false);stopPreview();$('new-meeting-card').scrollIntoView({block:'center'});$('meet-title').focus()}}catch(e){status(e)}}
$('kl-join-form').onsubmit=e=>{e.preventDefault();try{perform({type:'join',code:parseCode($('kl-room-code').value)})}catch(e){status(e)}};
$('kl-new').onclick=()=>perform({type:'new'});$('kl-test').onclick=()=>{$('meet-preflight').click()};$('kl-prejoin-devices').onclick=()=>{stopPreview();$('meet-preflight').click()};
$('kl-login-toggle').onclick=authForm;$('kl-auth-close').onclick=()=>{show('kl-auth',false);pending=null;txt('kl-auth-error','')};
$('kl-login-form').onsubmit=async e=>{e.preventDefault();const b=e.target.querySelector('button');b.disabled=true;txt('kl-auth-error','');try{const r=await api('login','POST',{role:'employee',username:$('kl-username').value,password:$('kl-password').value});if(!r.meetingAvailable)throw Error('회의 서비스 이용 권한 없음');setSession(r);status('');if(pending)await perform(pending)}catch(e){txt('kl-auth-error',e.message)}finally{$('kl-password').value='';b.disabled=false}};
$('kl-logout').onclick=async()=>{try{if(inCall&&!confirm('회의에서 나가고 로그아웃하시겠습니까?'))return;await window.KomscoMeeting.leave(true);await api('logout','POST',{});setSession(null);show('kl-home');status('로그아웃되었습니다.')}catch(e){status(e)}};
$('kl-preview-toggle').onclick=async()=>{if(preview){stopPreview();return}const gen=++previewGeneration;try{if(!navigator.mediaDevices?.getUserMedia)throw Error('HTTPS에서 카메라를 사용할 수 있습니다.');const st=await navigator.mediaDevices.getUserMedia({audio:false,video:{width:{ideal:640},height:{ideal:360},facingMode:'user'}});if(gen!==previewGeneration||$('kl-prejoin').hidden){st.getTracks().forEach(t=>t.stop());return}preview=st;$('kl-preview-video').srcObject=st;show('kl-preview-video');show('kl-preview-placeholder',false);await $('kl-preview-video').play();txt('kl-preview-toggle','미리보기 종료')}catch(e){status(e);stopPreview()}};
$('kl-prejoin-cancel').onclick=()=>{selected=null;stopPreview();show('kl-prejoin',false)};
$('kl-prejoin-enter').onclick=async()=>{if(!selected)return;const b=$('kl-prejoin-enter');b.disabled=true;stopPreview();try{const r=await window.KomscoMeeting.find(selected.id);await window.KomscoMeeting.join(r);selected=null;show('kl-prejoin',false)}catch(e){status(e)}finally{b.disabled=false}};
document.addEventListener('kl-prejoin',e=>prejoin(e.detail));
document.addEventListener('kl-meeting-state',e=>{inCall=e.detail.active;document.body.classList.toggle('kl-in-call',inCall);show('kl-home',!inCall);if(inCall){show('kl-auth',false);show('kl-prejoin',false);stopPreview();window.scrollTo(0,0)}else{document.body.classList.remove('kl-side-open');$('meet-side-toggle').setAttribute('aria-expanded','false')}});
$('meet-side-toggle').onclick=()=>{const v=document.body.classList.toggle('kl-side-open');$('meet-side-toggle').setAttribute('aria-expanded',String(v));if(v)$('meet-side').scrollIntoView({block:'nearest'})};
window.addEventListener('pagehide',stopPreview);
(async()=>{const invite=new URLSearchParams(location.search).get('meeting');if(invite){$('kl-room-code').value=invite;try{pending={type:'join',code:parseCode(invite)}}catch(e){status(e)}}
 try{const s=await api('session');setSession(s);if(pending)await perform(pending)}catch(e){status('회의 서버 연결이 필요합니다. '+e.message)}})();
})();
