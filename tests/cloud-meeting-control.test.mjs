import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRoom,handle,controlInput,inviteCode} from '../cloud-meeting/room.mjs';
const offer={type:'offer',sdp:'v=0\r\n'};
async function room(){
 let n=0;const provider=async(m,path,body)=>path==='/sessions/new'?{sessionId:'s'+(++n)}:path.endsWith('/tracks/new')?{sessionDescription:{type:'answer',sdp:'v=0\r\n'},tracks:body.tracks}:{tracks:body?.tracks};
 const r=createRoom({name:'host'},inviteCode(),0),call=(op,d,now=0)=>handle(r,op,d,provider,now),host={id:r.host,token:r.people[r.host].token},people=[];
 for(const name of ['phone','other']){const p=await call('join',{name});await call('allow',{...host,target:p.id});people.push(p)}
 const [phone,other]=people,share=async()=>{const s=await call('sfu_new',{...phone,role:'screen'}),d={...phone,role:'screen',sessionId:s.sessionId};await call('sfu_publish',{...d,sessionDescription:offer,tracks:[{mid:'0',trackName:'screen'}]});await call('sfu_ready',d);return d};
 return {r,call,host,phone,other,share}}
const start=async f=>{await f.call('control_request',{...f.host,target:f.phone.id});const {ask}=(await f.call('poll',f.phone)).control;await f.call('control_answer',{...f.phone,ask:ask.id,accept:true})};
const tap={k:'tap',x:.5,y:.5};
test('control requires a shared phone screen and acceptance by that phone only',async()=>{
 const f=await room();await assert.rejects(f.call('control_request',{...f.host,target:f.phone.id}),{status:409});await f.share();await f.call('control_request',{...f.host,target:f.phone.id});
 assert.equal(controlInput(f.r,f.host.id,tap),null);const {ask}=(await f.call('poll',f.phone)).control;assert.equal(ask.name,'host');assert.equal((await f.call('poll',f.other)).control.ask,null);
 for(const who of [f.host,f.other])await assert.rejects(f.call('control_answer',{...who,ask:ask.id,accept:true}),{status:409});await assert.rejects(f.call('control_answer',{...f.phone,ask:'x',accept:true}),{status:409});
 await assert.rejects(f.call('control_answer',{...f.phone,ask:ask.id,accept:true},181000),{status:409});
 await f.call('control_answer',{...f.phone,ask:ask.id,accept:true});assert.deepEqual(controlInput(f.r,f.host.id,tap),{to:f.phone.id,event:tap});assert.equal(controlInput(f.r,f.other.id,tap),null);assert.equal(controlInput(f.r,f.phone.id,tap),null);
 await assert.rejects(f.call('control_request',{...f.other,target:f.phone.id}),{status:409});await f.call('control_stop',f.other);assert(f.r.control);await f.call('control_stop',f.phone);assert.equal(controlInput(f.r,f.host.id,tap),null);
});
test('control ends with the share, a departure, or a breakout move, but survives a reconnect',async()=>{
 for(const end of [(f,s)=>f.call('sfu_reset',s),f=>f.call('leave',f.phone),f=>f.call('kick',{...f.host,target:f.phone.id}),f=>f.call('media_detach',f.phone)]){const f=await room(),s=await f.share();await start(f);assert(f.r.control);await end(f,s);assert.equal(f.r.control,null)}
 const f=await room();await f.share();await start(f);await f.share();assert(f.r.control);await f.call('breakout_config',{...f.host,groups:[{id:'g1',name:'a'}],assignments:{}});await f.call('breakout_start',f.host);assert.equal(f.r.control,null);
});
test('input events are validated and reduced to known fields',async()=>{
 const f=await room();await f.share();await start(f);const ok=e=>controlInput(f.r,f.host.id,e)?.event;
 assert.deepEqual(ok({...tap,extra:1}),tap);assert.equal(ok({k:'path',p:[[0,0],[1,1]],ms:99999}).ms,3000);
 for(const e of [null,{},{k:'tap',x:2,y:0},{k:'tap',x:'0',y:0},{k:'path',p:[[0,0]],ms:10},{k:'path',p:Array(41).fill([0,0]),ms:10},{k:'key',v:'power'},{k:'text',v:''},{k:'text',v:'a'.repeat(301)},{k:'shell',v:'x'}])assert.equal(ok(e),undefined,JSON.stringify(e));
});
test('screen publication is separate, limited to one track and respects the share policy',async()=>{
 const f=await room(),s=await f.share(),names=(await f.call('poll',f.host)).people.find(p=>p.id===f.phone.id).publications;assert.deepEqual(names.map(t=>[t.trackName,t.kind]),[['screen','video']]);
 await assert.rejects(f.call('sfu_publish',{...s,sessionDescription:offer,tracks:[{mid:'1',trackName:'screen'}]}));const p=await f.call('sfu_new',{...f.other,role:'pub'});await assert.rejects(f.call('sfu_publish',{...f.other,role:'pub',sessionId:p.sessionId,sessionDescription:offer,tracks:[{mid:'0',trackName:'screen'}]}));
 await f.call('policy',{...f.host,share:false});await assert.rejects(f.call('sfu_new',{...f.other,role:'screen'}),{status:403});
});
test('Android app: bridge methods match the page, consent is native and passwords are refused',async()=>{
 const dir='../../../../../main/java/kr/klive/meeting/',base='android/app/src/control/java/kr/klive/meeting/',[page,bridge,session,control,activity]=await Promise.all(['apps/web/meeting/native.js',...[dir+'Bridge',dir+'ControlSession','ControlService',dir+'MainActivity'].map(n=>base+n+'.java')].map(f=>readFile(f,'utf8')));
 for(const [,name] of page.matchAll(/tell\('(\w+)'/g))assert.match(bridge,new RegExp('public void '+name+'\\('),name);
 assert.doesNotMatch(bridge,/ControlSession\.begin/);assert.match(activity,/setPositiveButton\("허용"/);assert.match(session,/if \(controller == null\) return;/);assert.match(control,/node\.isPassword\(\)/);assert.match(control,/showBadge/);
});
test('self-install edition declares no accessibility service; its refusal is explained',async()=>{
 const [main,control]=await Promise.all(['main','control'].map(n=>readFile('android/app/src/'+n+'/AndroidManifest.xml','utf8')));assert.doesNotMatch(main,/ACCESSIBILITY|SMS|NOTIFICATION_LISTENER/);assert.match(control,/BIND_ACCESSIBILITY_SERVICE/);
 const f=await room();await f.share();await f.call('control_request',{...f.host,target:f.phone.id});const {ask}=(await f.call('poll',f.phone)).control;await f.call('control_answer',{...f.phone,ask:ask.id,accept:false,reason:'unsupported'});assert.equal((await f.call('poll',f.host)).messages.at(-1).payload,'unsupported');assert(!f.r.control);
});
