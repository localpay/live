'use strict';
(function(g){
 const profiles=[{label:'절약',width:320,height:180,fps:12,bitrate:180000},{label:'표준',width:480,height:270,fps:18,bitrate:450000},{label:'고화질',width:640,height:360,fps:24,bitrate:900000}];
 const reactions={like:'👍',clap:'👏',heart:'❤️',laugh:'😄',yes:'✅'};
 const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
 // A deliberate green-screen mode, not AI person segmentation.
 function keyAlpha(r,g,b){return Math.round(255*(1-clamp((g-Math.max(r,b)-18)/48,0,1)*clamp((g-65)/45,0,1)))}
 function keyPixels(data){for(let i=0;i<data.length;i+=4){data[i+3]=keyAlpha(data[i],data[i+1],data[i+2]);if(data[i+3]<255)data[i+1]=Math.min(data[i+1],Math.max(data[i],data[i+2])+20)}return data}
 class Quality{
  constructor(){this.index=2;this.good=0;this.bad=0}
  sample({rtt=0,loss=0,bandwidth=Infinity,known=true}={}){
   if(!known)return this.index;
   const poor=rtt>350||loss>.08||bandwidth<350000,yes=rtt<160&&loss<.02&&bandwidth>1200000;
   this.bad=poor?this.bad+1:0;this.good=yes?this.good+1:0;
   if(this.bad>=2){this.index=Math.max(0,this.index-1);this.bad=0;this.good=0}
   if(this.good>=5){this.index=Math.min(2,this.index+1);this.good=0}
   return this.index
  }
 }
 class Speaker{
  constructor(){this.id=null;this.until=0;this.last=0}
  pick(levels,t){const best=levels.filter(x=>x.level>=.025).sort((a,b)=>b.level-a.level)[0],cur=levels.find(x=>x.id===this.id);
   if(!cur&&this.id){this.id=null;this.until=0}
   if(best){this.last=t;if(!this.id||best.id===this.id||t>=this.until&&best.level>(cur?.level||0)*1.25){this.id=best.id;this.until=t+1400}}
   else if(t-this.last>2200){this.id=null;this.until=0}
   return this.id
  }
 }
 let loader=null;
 function loadModel(){if(g.SelfieSegmentation)return Promise.resolve();if(!loader)loader=new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='/vendor/seg/selfie_segmentation.js';script.onload=()=>g.SelfieSegmentation?resolve():reject(Error('인물 분리 모델 초기화 실패'));script.onerror=()=>reject(Error('인물 분리 모델 파일 없음'));document.head.append(script)}).catch(e=>{loader=null;throw e});return loader}
 function timeout(p,ms){let timer;return Promise.race([p,new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('인물 분리 모델 응답 시간 초과')),ms))]).finally(()=>clearTimeout(timer))}
 class CameraFX{
  constructor(){this.raw=null;this.video=null;this.output=null;this.timer=null;this.mode='off';this.light=100;this.profile=profiles[2];this.model=null;this.serial=0}
  async start(raw,mode,light,profile,onFailure){
   this.stop();const serial=this.serial;this.raw=raw;this.mode=mode;this.light=light;this.profile=profile;
   if(mode==='off'&&light===100)return raw;
   const canvas=document.createElement('canvas'),fg=document.createElement('canvas'),ctx=canvas.getContext('2d'),f=fg.getContext('2d',{willReadFrequently:true});
   if(!canvas.captureStream||!ctx||!f)throw Error('이 브라우저는 영상 효과 송출을 지원하지 않습니다.');
   const video=document.createElement('video');this.video=video;video.muted=true;video.playsInline=true;video.srcObject=new MediaStream([raw]);await video.play();
   if(this.video!==video)throw Error('영상 효과 시작 취소');
   if(mode.startsWith('ai-'))return this.startAI(video,canvas,ctx,serial,onFailure);
   const draw=()=>{
    const p=this.profile,w=p.width,h=p.height;if(canvas.width!==w||canvas.height!==h){canvas.width=fg.width=w;canvas.height=fg.height=h}
    const vW=video.videoWidth||w,vH=video.videoHeight||h,scale=Math.min(w/vW,h/vH),dw=vW*scale,dh=vH*scale,x=(w-dw)/2,y=(h-dh)/2;
    f.clearRect(0,0,w,h);f.filter='none';f.drawImage(video,x,y,dw,dh);
    ctx.fillStyle='#17243a';ctx.fillRect(0,0,w,h);
    if(this.mode!=='off'){
     const img=f.getImageData(0,0,w,h);keyPixels(img.data);f.putImageData(img,0,0);
     if(this.mode==='blur'){ctx.filter='blur(12px)';ctx.drawImage(video,-16,-16,w+32,h+32);ctx.filter='none'}
     else{const grad=ctx.createLinearGradient(0,0,w,h);grad.addColorStop(0,this.mode==='office'?'#d9eafb':'#13475b');grad.addColorStop(1,this.mode==='office'?'#9da9ca':'#75b1ad');ctx.fillStyle=grad;ctx.fillRect(0,0,w,h)}
    }
    ctx.filter='brightness('+this.light+'%)';ctx.drawImage(fg,0,0);ctx.filter='none'
   };
   draw();this.output=canvas.captureStream(24).getVideoTracks()[0];if(!this.output)throw Error('영상 효과 출력 생성 실패');
   const tick=()=>{if(this.video!==video)return;try{draw();this.timer=setTimeout(tick,1000/this.profile.fps)}catch(e){this.stop();onFailure?.(e)}};
   this.timer=setTimeout(tick,1000/profile.fps);return this.output
  }
  async startAI(video,canvas,ctx,serial,onFailure){
   await timeout(loadModel(),15000);if(serial!==this.serial)throw Error('인물 분리 취소');
   const model=new g.SelfieSegmentation({locateFile:name=>'/vendor/seg/'+name});this.model=model;model.setOptions({modelSelection:1,selfieMode:false});let rendered=false;
   model.onResults(({image,segmentationMask})=>{if(serial!==this.serial)return;
    const p=this.profile,w=p.width,h=p.height;if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
    const iw=video.videoWidth||w,ih=video.videoHeight||h,k=Math.min(w/iw,h/ih),dw=iw*k,dh=ih*k,x=(w-dw)/2,y=(h-dh)/2;
    ctx.clearRect(0,0,w,h);ctx.globalCompositeOperation='source-over';ctx.drawImage(segmentationMask,x,y,dw,dh);ctx.globalCompositeOperation='source-in';ctx.filter='brightness('+this.light+'%)';ctx.drawImage(image,x,y,dw,dh);ctx.filter='none';
    ctx.globalCompositeOperation='destination-over';
    if(this.mode==='ai-blur'){ctx.fillStyle='#17243a';ctx.filter='blur(16px)';ctx.drawImage(image,-18,-18,w+36,h+36);ctx.filter='none';ctx.fillRect(0,0,w,h)}
    else{const grad=ctx.createLinearGradient(0,0,w,h);grad.addColorStop(0,'#dfedfa');grad.addColorStop(1,'#7594ad');ctx.fillStyle=grad;ctx.fillRect(0,0,w,h)}
    ctx.globalCompositeOperation='source-over';rendered=true;
   });
   await timeout(model.send({image:video}),25000);if(serial!==this.serial||!rendered)throw Error('인물 분리 영상 생성 실패');
   this.output=canvas.captureStream(24).getVideoTracks()[0];if(!this.output)throw Error('영상 효과 출력 생성 실패');
   const tick=async()=>{if(serial!==this.serial)return;try{await timeout(model.send({image:video}),5000);if(serial===this.serial)this.timer=setTimeout(tick,1000/Math.min(15,this.profile.fps))}catch(err){if(serial===this.serial){this.stop();onFailure?.(err)}}};
   this.timer=setTimeout(tick,1000/15);return this.output
  }
  stop(){this.serial++;const model=this.model;this.model=null;if(model)try{Promise.resolve(model.close()).catch(()=>{})}catch{}clearTimeout(this.timer);this.timer=null;if(this.output)this.output.stop();this.output=null;if(this.video){this.video.pause();this.video.srcObject=null;this.video=null}this.raw=null}
 }
 const api={profiles,reactions,keyAlpha,keyPixels,Quality,Speaker,CameraFX};if(typeof module!=='undefined'&&module.exports)module.exports=api;else g.KomscoStudio=api;
})(typeof window!=='undefined'?window:globalThis);
