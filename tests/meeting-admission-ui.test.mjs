import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
test('host admission renders independently of media and preserves pending controls across polls',async()=>{
 const source=await readFile('apps/web/meeting.js','utf8');
 const body=source.slice(source.indexOf('function renderWaiting(d){'),source.indexOf('function renderRoster(d){'));
 const node=(tag,text,cls)=>({tag,text,className:cls,dataset:{},children:[],append(...v){this.children.push(...v)},replaceChildren(){this.children=[]}});
 const waiting=node('div'),events=[],calls=[],context={waitingKey:null,waitingIds:new Set(),$:()=>waiting,show:(id,v)=>{context.visible=v},el:node,btn:(text,fn)=>({text,fn}),manage:(...a)=>calls.push(a),document:{dispatchEvent(e){events.push(e)}},CustomEvent:class{constructor(type,opts){this.type=type;this.detail=opts.detail}}};
 vm.createContext(context);vm.runInContext(body,context);
 const data={admitted:true,room:{hostControl:true},waiting:[{id:'g1',name:'조달 직원'}]};
 context.renderWaiting(data);assert.equal(context.visible,true);assert.equal(waiting.children.length,1);assert.equal(events.length,1);
 const row=waiting.children[0];context.renderWaiting(structuredClone(data));assert.equal(waiting.children[0],row);assert.equal(events.length,1);
 row.children[1].fn();assert.deepEqual(calls,[['admit','g1']]);
 context.renderWaiting({...data,waiting:[{id:'g1',name:'조달 직원'},{id:'g2',name:'교육 직원'}]});assert.equal(events.length,2);
 context.renderWaiting({...data,waiting:[]});assert.equal(waiting.children[0].text,'대기 중인 참가자 없음');
 context.renderWaiting({...data,room:{hostControl:false}});assert.equal(context.visible,false);assert.equal(waiting.children.length,0);
 const poll=source.slice(source.indexOf('async function pollAdmission(e)'),source.indexOf('function renderRoster(d)'));
 assert.match(poll,/renderWaiting\(d\)/);assert.match(poll,/path\(room.id,'admission'\)/);
 assert.match(source,/if\(r.hostControl&&j.admitted\)pollAdmission\(e\);poll\(e\)/);
 assert.match(source,/clearTimeout\(admissionTimer\)/);
});
test('browser integration tests still require visible host approval and guest admission',async()=>{
 const testCode=await readFile('scripts/test-meeting-browser.cjs','utf8');
 assert.match(testCode,/await approveGuest\(a,e,eJoined,'조달 직원'\)/);
 assert.match(testCode,/await approveGuest\(a,f,fJoined,'교육 직원'\)/);
 assert.match(testCode,/row\.getByRole\('button',\{name:'승인',exact:true\}\)\.click/);
 assert.match(testCode,/guest\.locator\('#meet-active'\)\.waitFor/);
 const ui=await readFile('apps/web/klive.js','utf8');
 assert.match(ui,/kl-waiting-changed/);
});

test('cloud admission test locates the visible waiting notice, not duplicate hidden status',async()=>{
 const testCode=await readFile('scripts/test-cloud-meeting-browser.mjs','utf8');
 assert.match(testCode,/locator\('#waiting'\)\.waitFor\(\{state:'visible'\}\)/);
 assert.doesNotMatch(testCode,/getByText\('방장 승인 대기 중'/);
 assert.match(testCode,/data-waiting-id/);
 assert.match(testCode,/pending.getByRole\('button',\{name:'승인',exact:true\}\).click/);
 const workspace=await readFile('apps/web/meeting/workspace.js','utf8');
 assert.match(workspace,/r.dataset.waitingId=p.id/);
});
test('admission polling refreshes despite a blocked media loop, retries and ignores previous room responses',async()=>{
 const source=await readFile('apps/web/meeting.js','utf8');
 const code=source.slice(source.indexOf('async function pollAdmission(e)'),source.indexOf('function renderRoster(d)'));
 const data={room:{hostControl:true},admitted:true,waiting:[{id:'g',name:'직원'}]};
 const rendered=[],timers=[];let resolveApi;
 const context={epoch:7,room:{id:'r',hostControl:true},member:'h',path:(r,a)=>r+'/'+a,api:async()=>data,renderWaiting:d=>rendered.push(d),setTimeout:fn=>{timers.push(fn);return timers.length},console:{warn(){}},admissionTimer:null,encodeURIComponent};
 vm.createContext(context);vm.runInContext(code,context);
 await context.pollAdmission(7);assert.equal(rendered[0],data);assert.equal(timers.length,1);
 context.api=async()=>{throw Error('temporary network failure')};await timers.shift()();assert.equal(rendered.length,1);assert.equal(timers.length,1);
 context.api=()=>new Promise(r=>{resolveApi=r});const inflight=timers.shift()();context.epoch=8;resolveApi(data);await inflight;
 assert.equal(rendered.length,1);assert.equal(timers.length,0);
});
