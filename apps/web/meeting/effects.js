'use strict';
window.KLiveEffects=(()=>{
 const base='/meeting/effects/', backgrounds=[['none','없음'],['bg:blur','배경 흐림','abstract'],['bg:coast','해변','coast'],['bg:mountains','산','mountains'],['bg:office','회의실','office'],['bg:studio','라운지','studio'],['bg:forest','숲','forest'],['bg:space','우주','space'],['bg:abstract','블루','abstract'],['bg:peach','피치','peach']];
 const filters=[['none','없음','none'],['natural','자연스럽게','brightness(1.04) saturate(1.05)'],['bright','밝게','brightness(1.18) contrast(1.04)'],['soft','부드럽게','contrast(.88) brightness(1.08)'],['warm','따뜻하게','sepia(.23) saturate(1.25)'],['cool','차갑게','hue-rotate(12deg) saturate(.85)'],['vivid','선명하게','contrast(1.14) saturate(1.3)'],['sepia','필름','sepia(.85)'],['grayscale','흑백','grayscale(1)'],['dream','드림','hue-rotate(26deg) saturate(1.4)'],['retro','레트로','sepia(.35) contrast(.9) saturate(.8)']];
 let loader,custom=null;
 const isBackground=m=>typeof m==='string'&&m.startsWith('bg:');
 const initial=()=>({background:'none',filter:'none'});
 function normalize(value){if(typeof value==='string')value=isBackground(value)?{background:value}:{filter:value};value=value||{};return {background:backgrounds.some(x=>x[0]===value.background)||value.background==='bg:custom'?value.background:'none',filter:filters.some(x=>x[0]===value.filter)?value.filter:'none'}}
 function select(state,type,mode){if(type!=='background'&&type!=='filter')throw Error('잘못된 효과 종류');return normalize({...normalize(state),[type]:mode})}
 const active=state=>{const s=normalize(state);return s.background!=='none'||s.filter!=='none'};
 const filterCSS=mode=>filters.find(f=>f[0]===mode)?.[2]||'none';
 const timeout=(p,ms,label)=>new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error(label)),ms);Promise.resolve(p).then(resolve,reject).finally(()=>clearTimeout(t))});
 function load(){if(window.SelfieSegmentation)return Promise.resolve();return loader??=new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='/vendor/seg/selfie_segmentation.js';s.onload=resolve;s.onerror=()=>reject(Error('인물 분리 모델 다운로드 실패'));document.head.append(s)}).catch(e=>{loader=null;throw e})}
 function image(src){return new Promise((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=()=>reject(Error('배경 이미지 읽기 실패'));im.src=src})}
 function cover(ctx,im,w,h){const iw=im.videoWidth||im.width,ih=im.videoHeight||im.height;if(!iw||!ih)return;const scale=Math.max(w/iw,h/ih);ctx.drawImage(im,(w-iw*scale)/2,(h-ih*scale)/2,iw*scale,ih*scale)}
 async function create(track,settings,{width=640,height=360,onError=()=>{},valid=()=>true}={}){
  const config=normalize(settings),mode=config.background;let chosenFilter=config.filter;
  if(!active(config))return {stream:new MediaStream([track]),stop(){}};
  const canvas=document.createElement('canvas');let w=0,h=0;
  const ctx=canvas.getContext('2d');if(!ctx||!canvas.captureStream)throw Error('이 브라우저는 영상 효과 송출을 지원하지 않습니다.');
  if(chosenFilter!=='none'&&!('filter' in ctx))throw Error('이 브라우저는 화면 필터를 지원하지 않습니다.');
  const v=document.createElement('video');v.className='effect-source';v.muted=true;v.playsInline=true;v.autoplay=true;v.srcObject=new MediaStream([track]);document.body.append(v);
  // Follow the camera's own shape: phones deliver portrait frames and may rotate during the call.
  const fit=()=>{const vw=v.videoWidth||width,vh=v.videoHeight||height,scale=Math.min(1,Math.min(width,960)/Math.max(vw,vh)),nw=Math.round(vw*scale/2)*2,nh=Math.round(vh*scale/2)*2;if(nw!==w||nh!==h){canvas.width=w=nw;canvas.height=h=nh}};fit();
  let model,stream,timer,stopped=false,produced=false,inFlight=null;
  const stop=()=>{if(stopped)return;stopped=true;clearTimeout(timer);stream?.getTracks().forEach(t=>t.stop());v.pause();v.srcObject=null;v.remove();if(model){Promise.resolve(inFlight).catch(()=>{}).then(()=>model.close()).catch(()=>{})}};
  const check=()=>{if(stopped||!valid()||track.readyState!=='live')throw Error('영상 효과 취소')};
  try{
   await timeout(v.play(),10000,'카메라 영상 준비 시간 초과');if(v.readyState<2)await timeout(new Promise(r=>v.addEventListener('loadeddata',r,{once:true})),10000,'카메라 영상 준비 시간 초과');check();
   let frame;
   if(isBackground(mode)){
    await timeout(load(),20000,'인물 분리 모델 다운로드 시간 초과');check();
    if(mode==='bg:blur'&&!('filter' in ctx))throw Error('이 브라우저는 배경 흐림을 지원하지 않습니다.');let bg=mode==='bg:blur'?null:mode==='bg:custom'?custom:await image(base+mode.slice(3)+'.webp');if(mode==='bg:custom'&&!bg)throw Error('사용자 배경을 선택하세요.');
    model=new window.SelfieSegmentation({locateFile:n=>'/vendor/seg/'+n});model.setOptions({modelSelection:1,selfieMode:false});
    model.onResults(({image:im,segmentationMask:mask})=>{if(stopped||!valid()||!mask||!im)return;ctx.clearRect(0,0,w,h);ctx.globalCompositeOperation='source-over';ctx.filter='none';ctx.drawImage(mask,0,0,w,h);ctx.globalCompositeOperation='source-in';ctx.filter=filterCSS(chosenFilter);ctx.drawImage(im,0,0,w,h);ctx.filter='none';ctx.globalCompositeOperation='destination-over';if(bg)cover(ctx,bg,w,h);else{ctx.filter='blur(18px)';ctx.drawImage(im,-20,-20,w+40,h+40);ctx.filter='none'}ctx.globalCompositeOperation='source-over';produced=true});
    frame=async()=>{check();fit();produced=false;inFlight=model.send({image:v});await timeout(inFlight,25000,'인물 분리 처리 시간 초과');if(!produced)throw Error('인물 분리 결과가 없습니다.')};
   }else{
    if(!('filter' in ctx))throw Error('이 브라우저는 화면 필터를 지원하지 않습니다.');
    frame=async()=>{check();fit();ctx.filter=filterCSS(chosenFilter);ctx.drawImage(v,0,0,w,h)};
   }
   await frame();check();stream=canvas.captureStream(isBackground(mode)?12:20);
   async function tick(){if(stopped)return;try{await frame();timer=setTimeout(tick,isBackground(mode)?65:45)}catch(e){const report=valid()&&!stopped;stop();if(report)onError(e)}}
   timer=setTimeout(tick,50);return {stream,stop,background:mode,setFilter(next){if(stopped)return false;if(next!=='none'&&!('filter' in ctx))return false;chosenFilter=normalize({filter:next}).filter;return true}};
  }catch(e){stop();throw e}
 }
 function mount(root,type,get,set){root.replaceChildren();const grid=document.createElement('div');grid.className='effects-grid';const entries=type==='background'?backgrounds:filters;
  function sync(){for(const b of grid.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.mode===get()))}
  for(const [mode,label,value] of entries){const b=document.createElement('button');b.type='button';b.className='effect-card';b.dataset.mode=mode;const im=document.createElement('img');im.className='effect-thumb';im.alt='';im.src=base+(type==='filter'?'portrait.webp':mode==='none'?'none.svg':mode==='bg:blur'?'office.webp':value+'.webp');if(type==='filter'&&mode!=='none')im.style.filter=value;if(mode==='bg:blur')im.classList.add('blur-thumbnail');const t=document.createElement('span');t.textContent=label;b.append(im,t);b.onclick=()=>{set(mode);sync()};grid.append(b)}root.append(grid);
  if(type==='background'){const label=document.createElement('label');label.className='effect-custom';label.textContent='내 이미지 추가 (5MB 이하)';const file=document.createElement('input');file.type='file';file.accept='image/png,image/jpeg,image/webp';file.onchange=async()=>{try{const f=file.files[0];if(!f)return;if(f.size>5*1024*1024)throw Error('이미지는 5MB 이하로 선택하세요.');const u=URL.createObjectURL(f);try{custom=await image(u)}finally{URL.revokeObjectURL(u)}set('bg:custom');sync()}catch(e){error(e)}};label.append(file);root.append(label)}sync();return sync;
 }
 return {create,mount,isBackground,initial,normalize,select,active};
})();
