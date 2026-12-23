import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const root='apps/web/meeting/';
test('room name remains available to history and invite but default brand does not duplicate',async()=>{
 const html=await readFile(root+'index.html','utf8'),js=await readFile(root+'meet.js','utf8');
 assert.match(html,/<h2 id="title" hidden>K-LIVE<\/h2>/);
 const title={textContent:'',hidden:false},ctx={$:()=>title};vm.createContext(ctx);
 vm.runInContext(js.match(/^function setMeetingTitle\(value\).*$/m)[0],ctx);
 for(const name of [undefined,'K-LIVE',' K-LIVE ','k-live','K-LIVE 화상회의']){ctx.setMeetingTitle(name);assert.equal(title.hidden,true);assert(title.textContent)}
 ctx.setMeetingTitle('주간 부서장 회의');assert.equal(title.hidden,false);assert.equal(title.textContent,'주간 부서장 회의');
 assert.match(js,/setMeetingTitle\(d.title\)/);
});
test('security switch structure preserves native form state and existing host-only permission API',async()=>{
 const js=await readFile(root+'workspace.js','utf8'),css=await readFile(root+'workspace.css','utf8');
 const node=(tag,text,cls)=>({tag,textContent:text,className:cls,children:[],attributes:{},append(...children){this.children.push(...children)},setAttribute(k,v){this.attributes[k]=v}});
 const input=(value,type)=>({...node('input'),value,type,checked:false}),button=(text,fn)=>({text,fn});
 let shown,args,closed=false;const security={},ctx={node,input,button,$:()=>security,state:{host:true,locked:false,policy:{chat:true,share:false}},show:(...x)=>{shown=x},api:async(...x)=>{args=x},D:{close(){closed=true}}};
 vm.createContext(ctx);vm.runInContext(js.match(/^function securitySwitch\(text,control\).*$/m)[0],ctx);
 vm.runInContext(js.split('\n').find(l=>l.startsWith("$('security').onclick=")),ctx);
 security.onclick();
 const list=shown[2],chat=list.children[0].children[1].children[0],share=list.children[1].children[1].children[0];
 assert.equal(list.className,'security-switch-list');assert.equal(chat.attributes.role,'switch');assert.equal(chat.checked,true);assert.equal(share.checked,false);
 chat.checked=false;share.checked=true;await shown[3].fn();assert.equal(args[0],'policy');assert.equal(args[1].chat,false);assert.equal(args[1].share,true);assert(closed);
 shown=null;ctx.state.host=false;security.onclick();assert.equal(shown,null);
 assert.match(css,/\.security-switch-row\{display:flex;align-items:center;justify-content:space-between/);
 assert.match(css,/\.security-switch-input:checked\+\.security-switch-track/);
});
