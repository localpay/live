'use strict';
window.KLivePrejoin=(()=>{
 let mode=false,opts={},processor=null,revision=0,raw=null,busy=false,selected=KLiveEffects.initial(),syncBg,syncFilter,acquireId=0;
 const root=$('prejoin'),pv=$('preview-video'),msg=$('preview-message'),err=$('prejoin-error');
 function display(stream){pv.srcObject=stream||null;pv.hidden=!stream;$('preview-placeholder').hidden=!!stream}
 function stopProcessing(){revision++;processor?.stop();processor=null;display(null)}
 function syncControls(){const camera=!!raw&&raw.readyState==='live',mic=$('start-mic').checked;$('preview-start').textContent=camera?'카메라 끄기':'카메라 켜기';$('preview-start').setAttribute('aria-pressed',String(camera));$('preview-mic').textContent=mic?'마이크 끄기':'마이크 켜기';$('preview-mic').setAttribute('aria-pressed',String(mic))}
 function stop(){acquireId++;stopProcessing();raw?.stop();raw=null;previewStream=null;syncControls()}
 async function render(){stopProcessing();const r=revision;if(!raw||raw.readyState!=='live'){msg.textContent=!KLiveEffects.active(selected)?'':'카메라를 켜면 효과를 미리 볼 수 있습니다.';return}
 if(!KLiveEffects.active(selected)){display(new MediaStream([raw]));msg.textContent='';return}
 msg.textContent='영상 효과 적용 중…';try{const p=await KLiveEffects.create(raw,selected,{valid:()=>r===revision&&!root.hidden,onError:e=>{if(r!==revision)return;stopProcessing();msg.textContent='영상 효과 중단: '+e.message;$('start-camera').checked=false}});if(r!==revision){p.stop();return}processor=p;display(p.stream);msg.textContent='효과 적용 완료'}catch(e){if(r!==revision)return;msg.textContent='효과 적용 실패: '+e.message;$('start-camera').checked=false}}
 async function camera(){const id=++acquireId;stopProcessing();raw?.stop();raw=null;previewStream=null;try{const t=await acquire('video');if(id!==acquireId||root.hidden){t.stop();return}raw=t;previewStream=new MediaStream([raw]);syncControls();$('start-camera').checked=true;await refreshDevices();await render()}catch(e){if(id===acquireId){msg.textContent='카메라 연결 실패: '+describe(e);$('start-camera').checked=false;syncControls()}}}
 function tab(name){for(const b of root.querySelectorAll('[data-prep-tab]'))b.setAttribute('aria-selected',String(b.dataset.prepTab===name));for(const n of ['details','background','filter'])$('prep-'+n).hidden=n!==name}
 function choose(type,v){const before=selected;selected=KLiveEffects.select(selected,type,v);effectSettings=KLiveEffects.normalize(selected);syncBg?.();syncFilter?.();if(type==='filter'&&before.background===selected.background&&KLiveEffects.active(selected)&&processor?.background===selected.background&&processor.setFilter?.(selected.filter)){msg.textContent='효과 적용 완료';return}render()}
 syncBg=KLiveEffects.mount($('prep-background'),'background',()=>selected.background,v=>choose('background',v));syncFilter=KLiveEffects.mount($('prep-filter'),'filter',()=>selected.filter,v=>choose('filter',v));
 function open(create,options={}){if(auth||busy)return;stop();mode=create;opts=options;err.textContent='';msg.textContent='';error('');$('lobby').hidden=true;$('manage-view').hidden=true;root.hidden=false;$('prejoin-title').textContent=create?'새 회의 준비':'회의 참여 준비';$('prejoin-submit').textContent=create?'회의 시작':'회의 참여';$('prep-title-row').hidden=!create||!!options.submit;$('prep-code-row').hidden=!create||!!options.submit;$('prep-room-row').hidden=create||!!options.submit;$('prep-pin-row').hidden=!!options.submit;if(options.title)$('room-title').value=options.title;$('start-camera').checked=false;$('start-mic').checked=false;syncControls();selected=KLiveEffects.normalize(effectSettings);syncBg();syncFilter();tab('details');refreshDevices();window.scrollTo(0,0)}
 function closeForEntry(){stop();root.hidden=true;err.textContent='';busy=false;$('prejoin-submit').disabled=false;$('prejoin-back').disabled=false}
 $('prejoin-back').onclick=()=>{if(busy)return;closeForEntry();$('create-code').value='';$('room-pin').value='';$(opts.returnTo||'lobby').hidden=false;error('')};
 $('preview-start').onclick=()=>{if(raw){stop();$('start-camera').checked=false;msg.textContent=''}else camera()};
 $('preview-mic').onclick=()=>{$('start-mic').checked=!$('start-mic').checked;syncControls()};$('start-mic').onchange=syncControls;
 $('camera-select').onchange=()=>{if(raw)camera()};
 for(const b of root.querySelectorAll('[data-prep-tab]'))b.onclick=()=>tab(b.dataset.prepTab);
 $('create').onclick=()=>open(true);$('join').onclick=()=>open(false);
 $('prejoin-submit').onclick=async()=>{if(busy)return;err.textContent='';tab('details');if(!$('name').value.trim()){err.textContent='표시 이름을 입력하세요.';return}if(!opts.submit&&!mode&&!$('room').value.trim()){err.textContent='초대 링크 또는 회의 코드를 입력하세요.';return}busy=true;$('prejoin-submit').disabled=true;$('prejoin-back').disabled=true;try{effectSettings=KLiveEffects.normalize(selected);await (opts.submit?opts.submit():join(mode))}catch(e){err.textContent=e.message||String(e)}finally{busy=false;$('prejoin-submit').disabled=false;$('prejoin-back').disabled=false}};
 if(initial&&!initial.startsWith('resume=')&&!initial.startsWith('plan='))open(false);
 return {open,stop,closeForEntry};
})();
