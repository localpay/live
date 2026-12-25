'use strict';
// Invitation sharing. No external SDK: mail/SMS app links, the OS share sheet and the clipboard.
window.KLiveShare=(()=>{
 const U=KoringUI;
 const formatCode=code=>/^[0-9A-Z]{8}$/.test(code||'')?code.slice(0,4)+'-'+code.slice(4):String(code||'');
 // Accepts a code (any case, spaces, hyphen), an invitation link, or a whole pasted invitation message.
 function parseCode(value){
  const raw=String(value||'').trim(),link=raw.match(/#(plan=)?([a-f0-9]{48}|[0-9A-Za-z]{8})(?![0-9A-Za-z])/);
  if(link)return (link[1]||'')+(link[2].length===8?link[2].toUpperCase():link[2]);
  const compact=raw.replace(/[\s-]/g,'');return compact.length===8?compact.toUpperCase():raw;
 }
 function message(info){
  const lines=['[K-LIVE 화상회의 초대]','회의: '+(info.title||'K-LIVE')];
  if(info.starts)lines.push('일시: '+new Date(info.starts*1000).toLocaleString('ko-KR',{dateStyle:'full',timeStyle:'short'}));
  if(info.code)lines.push('회의 코드: '+formatCode(info.code));
  if(info.pin)lines.push('입장 비밀번호: '+info.pin);else if(info.pinRequired)lines.push('입장 비밀번호: 주최자에게 문의');
  lines.push('참여 링크: '+info.link,'링크 접속 후 방장이 승인하면 입장합니다.');return lines.join('\n');
 }
 const encode=text=>encodeURIComponent(text.replace(/\n/g,'\r\n'));
 const mailLink=info=>'mailto:?subject='+encodeURIComponent('[K-LIVE] '+(info.title||'화상회의')+' 초대')+'&body='+encode(message(info));
 const smsLink=info=>'sms:?&body='+encodeURIComponent(message(info));
 const mobile=()=>/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)||(/Mac/i.test(navigator.userAgent)&&navigator.maxTouchPoints>1);
 async function copy(text,holder=document.body){
  try{await navigator.clipboard.writeText(text);return true}catch{}
  // In-app browsers often block the Clipboard API. The field must sit inside an open modal to receive focus.
  const area=document.createElement('textarea');area.value=text;area.readOnly=true;area.className='copy-buffer';holder.append(area);
  let ok=false;try{area.focus();area.select();area.setSelectionRange(0,text.length);ok=document.execCommand('copy')}catch{}area.remove();
  if(!ok)window.prompt('아래 내용을 길게 눌러 복사하세요.',text);return ok;
 }
 // getInfo is read on every use so a renamed meeting or PIN choice is always current.
 function panel(getInfo){
  const root=U.node('div','share-panel'),grid=U.node('div','share-actions'),status=U.node('p','share-status');status.setAttribute('role','status');
  const say=text=>{status.textContent=text};
  const copyAll=async(done)=>{if(await copy(message(getInfo()),root))say(done);else say('자동 복사가 차단되었습니다. 표시된 내용을 직접 복사하세요.')};
  const item=(tag,label,fn)=>{const e=U.node(tag,'secondary share-action',label);if(tag==='button')e.type='button';e.onclick=fn;grid.append(e);return e};
  const mail=item('a','이메일',()=>{mail.href=mailLink(getInfo());say('메일 앱을 엽니다. 열리지 않으면 초대문 복사를 이용하세요.')});mail.href=mailLink(getInfo());
  const sms=item('a','문자',e=>{if(!mobile()){e.preventDefault();return copyAll('PC에서는 문자 앱을 열 수 없어 초대문을 복사했습니다. 문자 창에 붙여넣으세요.')}sms.href=smsLink(getInfo());say('문자 앱을 엽니다.')});sms.href=smsLink(getInfo());
  item('button','카카오톡',async()=>{
   if(window.KLiveAndroid?.shareText){window.KLiveAndroid.shareText(message(getInfo()));say('공유 창을 열었습니다.');return}
   if(mobile()&&navigator.share){try{await navigator.share({text:message(getInfo())});say('공유 창을 열었습니다.');return}catch(e){if(e?.name==='AbortError'){say('공유를 취소했습니다.');return}}}
   await copyAll('초대문을 복사했습니다. 카카오톡 대화창에 붙여넣으세요.');
  });
  item('button','링크 복사',async()=>{say(await copy(getInfo().link,root)?'초대 링크를 복사했습니다.':'자동 복사가 차단되었습니다. 표시된 링크를 직접 복사하세요.')});
  const all=U.node('button','primary share-all','초대문 전체 복사');all.type='button';all.onclick=()=>copyAll('회의 정보와 링크를 복사했습니다.');
  root.append(grid,all,status);return root;
 }
 return {formatCode,parseCode,message,mailLink,smsLink,copy,panel};
})();
