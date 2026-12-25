'use strict';
// Routes the microphone through voice-guard.js and applies what it reports to remote playback.
window.KLiveAudio=(()=>{
 const KEY='klive-audio-mode',MODES=['auto','music','raw'],SLOTS=8;
 let mode='auto';try{const saved=localStorage.getItem(KEY);if(MODES.includes(saved))mode=saved}catch{}
 let ctx=null,node=null,out=null,mic=null,micTrack=null,loading=null,failed=false,trim=1,trimTimer=null,told=0;
 const remotes=new Map(),silenced=new Set(),allowed=new Set();
 const usable=()=>mode!=='raw'&&!failed&&!!node&&ctx?.state==='running';
 // Automatic gain is off in every mode: it turns returned sound up again. The guard levels the voice instead.
 const constraints=()=>({echoCancellation:mode!=='raw',noiseSuppression:mode==='auto',autoGainControl:false,channelCount:1});
 function refresh(){if(auth&&!stopping)syncLocalMedia()}
 function prepare(){if(failed||mode==='raw'||!window.AudioWorkletNode)return Promise.resolve();
  if(ctx){if(ctx.state!=='running')ctx.resume().catch(()=>{});return loading}
  loading=(async()=>{try{ctx=new AudioContext({latencyHint:'interactive'});ctx.onstatechange=refresh;ctx.resume().catch(()=>{});await ctx.audioWorklet.addModule('/meeting/voice-guard.js');
   node=new AudioWorkletNode(ctx,'klive-voice-guard',{numberOfInputs:1+SLOTS,numberOfOutputs:1,outputChannelCount:[1],channelCount:1,channelCountMode:'explicit',processorOptions:{mode}});
   node.port.onmessage=e=>report(e.data);node.onprocessorerror=()=>{failed=true;for(const id of [...silenced])hear(id);refresh()};out=ctx.createMediaStreamDestination();node.connect(out);for(const id of remotes.keys())plug(id);refresh()
  }catch(e){failed=true;console.warn('voice guard unavailable',e);refresh()}})();return loading}
 // The track to send. Falls back to the plain microphone whenever the guard cannot run, so nobody goes silent.
 function outgoing(track){if(!track){mic?.disconnect();mic=null;micTrack=null;return null}if(!usable())return track;
  if(micTrack!==track){mic?.disconnect();mic=ctx.createMediaStreamSource(new MediaStream([track]));mic.connect(node,0,0);micTrack=track}return out.stream.getAudioTracks()[0]}
 function plug(id){const r=remotes.get(id);if(!node||!r||r.source)return;const taken=new Set([...remotes.values()].filter(x=>x.source).map(x=>x.slot)),slot=Array.from({length:SLOTS},(_,i)=>i).find(i=>!taken.has(i));if(slot===undefined)return;
  try{r.source=ctx.createMediaStreamSource(new MediaStream([r.track]));r.slot=slot;r.source.connect(node,0,slot+1);node.port.postMessage({type:'use',slot,on:!allowed.has(id)})}catch{r.source=null}}
 function drop(id){const r=remotes.get(id);remotes.delete(id);silenced.delete(id);if(r?.source){r.source.disconnect();node?.port.postMessage({type:'use',slot:r.slot,on:false});for(const other of remotes.keys())plug(other)}}
 function remote(id,track){const r=remotes.get(id);if(r?.track===track)return;if(r)drop(id);remotes.set(id,{track,source:null,slot:-1});plug(id)}
 const muted=id=>!speakerOn||silenced.has(id);
 function apply(id){const a=$('audio-'+id);if(a){a.muted=muted(id);if(!a.muted)a.play().catch(()=>{})}}
 function hear(id){silenced.delete(id);apply(id)}
 function allow(id){allowed.add(id);const r=remotes.get(id);if(r?.source)node.port.postMessage({type:'use',slot:r.slot,on:false});hear(id)}
 function report(e){const W=window.KLiveWorkspace;
  if(e.type==='return'){const id=[...remotes].find(([,r])=>r.source&&r.slot===e.slot)?.[0];if(!id||allowed.has(id))return;if(!e.on){hear(id);return}silenced.add(id);apply(id);const r=remotes.get(id);if(!r.told){r.told=true;const name=roster.find(p=>p.id===id)?.name||'상대';W?.notice('내 소리가 '+name+'님 기기로 되돌아와 그 기기의 소리를 껐습니다.','같은 공간에 있다면 그대로 두세요. 하울링이 멈춥니다.',{action:()=>allow(id),label:'그래도 듣기',sound:false})}}
  else if(e.type==='howl'){trim=.35;W?.applyVolume();clearTimeout(trimTimer);trimTimer=setTimeout(()=>{trim=1;W?.applyVolume()},20000);if(Date.now()-told>45000){told=Date.now();W?.notice('하울링을 감지해 소리를 줄였습니다.','이어폰을 쓰거나, 같은 공간에서는 한 기기만 마이크와 스피커를 켜세요.',{sound:false})}}}
 async function setMode(next){if(!MODES.includes(next)||next===mode)return;mode=next;try{localStorage.setItem(KEY,mode)}catch{}node?.port.postMessage({type:'mode',mode});if(mode==='raw')for(const id of [...silenced])hear(id);else await prepare()}
 function stop(){mic?.disconnect();mic=null;micTrack=null;for(const id of [...remotes.keys()])drop(id);allowed.clear();silenced.clear();clearTimeout(trimTimer);trim=1;if(ctx?.state==='running')ctx.suspend().catch(()=>{})}
 new MutationObserver(()=>{for(const id of [...remotes.keys()])if(!$('audio-'+id))drop(id)}).observe($('remote-audio'),{childList:true});
 document.addEventListener('click',()=>{if(auth&&ctx&&ctx.state!=='running')ctx.resume().catch(()=>{})},true);
 return {constraints,prepare,outgoing,remote,muted,setMode,stop,get mode(){return mode},get trim(){return trim},get active(){return usable()&&!!micTrack}};
})();
