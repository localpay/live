import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const source=await readFile('apps/web/meeting.js','utf8');
const slice=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b));
test('SFU UI renders reactions and collaboration before media and survives failed media attachment',()=>{
 const calls=[],d={peers:[{id:'guest',reaction:{kind:'clap',until:5000}}]};
 const context={renderSFUTiles:()=>{calls.push('tiles');return {remote:d.peers,visible:new Set(['guest'])}},renderReactions:r=>{assert.equal(r[0].reaction.kind,'clap');calls.push('reaction')},renderRoster:()=>calls.push('roster'),renderEnterprise:()=>calls.push('enterprise'),renderSFUMedia:()=>{calls.push('media');throw Error('remote attachment failed')},sfuMediaError:e=>calls.push(e.message),console,error:e=>{throw e}};
 vm.createContext(context);vm.runInContext(slice('function renderSFUControl(d){','function renderSFUMedia(remote,visible){'),context);
 context.renderSFUControl(d);
 assert.deepEqual(calls,['tiles','reaction','roster','enterprise','media','remote attachment failed']);
});
test('reaction lifetime is not extended by repeated snapshots, and can be cleared independently of media',()=>{
 const t={reaction:{hidden:true,textContent:''}},timers=new Map();let id=0;
 const context={tiles:new Map([['guest',t]]),studio:{reactions:{clap:'👏',heart:'❤️'}},setTimeout:(fn,ms)=>{assert.equal(ms,5000);timers.set(++id,fn);return id},clearTimeout:i=>timers.delete(i)};
 vm.createContext(context);vm.runInContext(slice('function clearReaction(t){','function renderRoster(d){'),context);
 const first=[{id:'guest',reaction:{kind:'clap',until:5000}}];
 context.renderReactions(first);assert.equal(t.reaction.textContent,'👏');assert.equal(t.reaction.hidden,false);
 const timer=t.reactionTimer;context.renderReactions(structuredClone(first));assert.equal(t.reactionTimer,timer);
 timers.get(timer)();assert.equal(t.reaction.hidden,true);context.renderReactions(first);assert.equal(t.reaction.hidden,true);
 context.renderReactions([{id:'guest',reaction:{kind:'heart',until:6000}}]);assert.equal(t.reaction.hidden,false);assert.equal(t.reaction.textContent,'❤️');
 context.renderReactions([{id:'guest',reaction:null}]);assert.equal(t.reaction.hidden,true);assert.equal(t.reaction.textContent,'');
});
test('SFU reconciles desired subscription once and keeps remaining media alive after one failed publication',()=>{
 const calls=[],t={video:{muted:false,isConnected:true}},v1={kind:'video',trackSid:'v1',isDesired:true,isSubscribed:false,track:{attach(){throw Error('bad track')}}},v2={kind:'video',trackSid:'v2',isDesired:false,isSubscribed:false,track:{attach(node){calls.push('attach good');assert.equal(node,t.video)},detach(){calls.push('detach good')}}},audio={kind:'audio',source:'microphone',trackSid:'a',track:{mediaStreamTrack:{kind:'audio'}}};
 for(const pub of [v1,v2])pub.setSubscribed=function(want){calls.push(this.trackSid+':'+want);this.isDesired=want};
 const context={sfuRoom:{remoteParticipants:new Map([['guest',{trackPublications:new Map([['v1',v1],['v2',v2],['a',audio]])}]])},sfuAttachments:new Map(),tiles:new Map([['guest',t]]),audioRouter:{attach(){calls.push('audio')},remove(){}},LivekitClient:{Track:{Source:{Microphone:'microphone'}}},sfuMediaError:e=>calls.push(e.message)};
 vm.createContext(context);vm.runInContext(slice('function renderSFUMedia(remote,visible){','function renderPlans(plans)'),context);
 const roster=[{id:'guest'}],visible=new Set(['guest']);
 context.renderSFUMedia(roster,visible);context.renderSFUMedia(roster,visible);
 assert.equal(calls.filter(x=>x==='v2:true').length,1);assert.equal(calls.filter(x=>x==='v1:true').length,0);
 assert.equal(calls.filter(x=>x==='attach good').length,1);assert.equal(calls.filter(x=>x==='audio').length,2);assert(calls.includes('bad track'));assert.equal(t.video.muted,true);
 context.renderSFUMedia(roster,new Set());
 assert(calls.includes('v1:false'));assert(calls.includes('v2:false'));assert(calls.includes('detach good'));
});
test('browser verifies exact sender POST, both remote polls and actual reaction tiles before expiry',async()=>{
 const src=await readFile('scripts/test-meeting-browser.cjs','utf8');
 assert.match(src,/reactionPoll\(a\),reactionPoll\(f\)/);
 assert.match(src,/reactionLocator\(a\)\.waitFor\(\{state:'visible'/);
 assert.match(src,/reactionLocator\(f\)\.waitFor\(\{state:'visible'/);
 assert.match(src,/assert.equal\(sent.status\(\),200/);
});
test('SFU forced mic stop is immediate, pending media cleanup blocks reopening, and old room completion is ignored',async()=>{
 let resolve,stops=0,refreshes=0;
 const context={forcedMicStopping:false,epoch:2,stopMic:()=>{stops++;return new Promise(r=>{resolve=r})},refreshAudio:()=>refreshes++,error:()=>{}};
 vm.createContext(context);vm.runInContext(slice('function stopMicFromHost(){','async function stopMic(){'),context);
 context.stopMicFromHost();assert.equal(stops,1);assert.equal(context.forcedMicStopping,true);
 context.stopMicFromHost();assert.equal(stops,1);
 context.epoch=3;context.forcedMicStopping=false;resolve();await new Promise(r=>setImmediate(r));
 assert.equal(refreshes,0);assert.equal(context.forcedMicStopping,false);
 context.stopMicFromHost();assert.equal(stops,2);resolve();await new Promise(r=>setImmediate(r));assert.equal(refreshes,1);assert.equal(context.forcedMicStopping,false);
});
