import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
import Worker,{Room,Plan,Gate} from '../cloud-meeting/index.mjs';
class Storage{constructor(){this.m=new Map()}async get(k){return this.m.get(k)}async put(k,v){this.m.set(k,structuredClone(v))}async deleteAll(){this.m.clear()}async setAlarm(){}async deleteAlarm(){}}
function binding(Type,env){let m=new Map();return {idFromName:x=>x,get(id){if(!m.has(id))m.set(id,new Type({storage:new Storage(),getWebSockets:()=>[]},env));return {fetch:(url,opts)=>m.get(id).fetch(url instanceof Request?url:new Request(url,opts))}}}}
const env={SFU_APP_ID:'fake-id',SFU_APP_SECRET:'fake-secret',KLIVE_CREATE_CODE:'fake-test-create-code-1234'};env.ROOMS=binding(Room,env);env.PLANS=binding(Plan,env);env.GATE=binding(Gate,env);
const code=env.KLIVE_CREATE_CODE;
const server=createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://127.0.0.1:'+server.address().port);
 if(url.pathname.startsWith('/meeting/api/')||url.pathname==='/meeting/health'){
  const chunks=[];for await(const c of req)chunks.push(c);
  const r=await Worker.fetch(new Request(url,{method:req.method,headers:req.headers,...(req.method==='POST'?{body:Buffer.concat(chunks)}:{})}),env);
  res.writeHead(r.status,Object.fromEntries(r.headers));res.end(await r.text());return;
 }
 const path=url.pathname==='/'?'index.html':url.pathname.slice(1);
 const file=resolve('dist',path);if(!file.startsWith(resolve('dist')+'/')){res.writeHead(404);res.end();return}
 const bytes=await readFile(file);res.writeHead(200,{'Content-Type':({'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8'})[extname(file)]||'application/octet-stream'});res.end(bytes)
 }catch{res.writeHead(404);res.end()}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;try{
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_BIN||undefined,args:['--no-sandbox']});
 const host=await browser.newContext({viewport:{width:1366,height:900},permissions:['clipboard-read','clipboard-write']});
 const guest=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const h=await host.newPage(),g=await guest.newPage(),url='http://127.0.0.1:'+server.address().port;
 for(const p of [h,g]){await p.goto(url);await p.waitForFunction(()=>document.getElementById('connection').textContent==='회의 서버 준비 완료');assert.equal(await p.locator('#start-mic').isChecked(),false);assert.equal(await p.locator('#start-camera').isChecked(),false);assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))}
 for(const [p,mobile] of [[h,false],[g,true]]){
  await p.locator('#guide-frame').waitFor({state:'visible'});
  assert(await p.locator('#guide-placeholder').isVisible()||await p.locator('#guide-video').isVisible());
  assert(await p.locator('.portal-rail').isVisible());
  assert(await p.evaluate(mobile=>{const rail=document.querySelector('.portal-rail'),r=rail.getBoundingClientRect();return getComputedStyle(rail).flexDirection===(mobile?'row':'column')&&Math.abs(r.right-innerWidth)<2&&Math.abs(r.bottom-innerHeight)<2&&document.documentElement.scrollWidth<=innerWidth},mobile));
 }
 await h.locator('#nav-history').click();await h.locator('#plans-history').click();await h.locator('#manage-view').waitFor({state:'visible'});await h.locator('#manage-back').click();
 await h.locator('#nav-settings').click();await h.locator('#home-dark').click();assert.equal(await h.locator('#home-dark').getAttribute('aria-checked'),'true');await h.locator('#home-dark').click();await h.locator('#home-menu-close').click();
 await h.locator('#home-collab').click();await h.locator('#collab-start').click();await h.locator('#prejoin').waitFor({state:'visible'});assert.equal(await h.locator('#room-title').inputValue(),'협업 회의');await h.locator('#prejoin-back').click();
 await h.locator('#nav-create').click();await h.locator('#name').fill('주최자');await h.locator('#room-title').fill('통합 시험');await h.locator('#create-code').fill(code);await h.locator('#prejoin-submit').click();await h.locator('#meeting').waitFor();
 h.on('dialog',async d=>{if(d.type()==='confirm')await d.accept();else await d.dismiss()});await h.locator('#room-panel').click();await h.locator('#invite').click();
 const share=h.locator('#dialog-content .share-panel');await share.waitFor({state:'visible'});
 assert.match(await share.getByText('이메일',{exact:true}).getAttribute('href'),/^mailto:\?subject=/);
 await share.getByText('카카오톡',{exact:true}).click();await share.getByText(/카카오톡 대화창에 붙여넣으세요/).waitFor();assert.match(await h.evaluate(()=>navigator.clipboard.readText()),/회의 코드: [2-9A-Z]{4}-[2-9A-Z]{4}/);
 await share.getByText('문자',{exact:true}).click();await share.getByText(/문자 창에 붙여넣으세요/).waitFor();
 await share.getByRole('button',{name:'링크 복사',exact:true}).click();await share.getByText('초대 링크를 복사했습니다.').waitFor();
 const invite=await h.evaluate(()=>navigator.clipboard.readText());assert.match(invite,/\/#[2-9A-HJKMNP-Z]{8}$/);assert(invite.startsWith(url+'/#'));
 await g.locator('#nav-join').click();await g.locator('#name').fill('참가자');await g.locator('#room').fill(invite);const [joined]=await Promise.all([g.waitForResponse(r=>new URL(r.url()).pathname==='/meeting/api/join'&&r.request().method()==='POST'),g.locator('#prejoin-submit').click()]);assert.equal(joined.status(),200);const guestId=(await joined.json()).id;assert.equal(typeof guestId,'string');
 await g.locator('#waiting').waitFor({state:'visible'});await g.waitForFunction(()=>document.getElementById('status').textContent==='방장 승인 대기 중');assert(await g.locator('#chat-open').isDisabled());
 // The share dialog is still open: the admission notice must stay clickable above it.
 const notice=h.locator('#admission-alert');await notice.waitFor({state:'visible'});await notice.getByText('참가자',{exact:true}).waitFor();assert.equal(await h.locator('#waiting-badge').textContent(),'1');assert.match(await h.title(),/^\(1\) 입장 승인 요청/);
 if(process.env.SHOT_DIR)await h.screenshot({path:process.env.SHOT_DIR+'/alert-dialog.png'});
 const other=await guest.newPage();await other.goto(invite);await other.locator('#name').fill('둘째');await other.locator('#prejoin-submit').click();await other.locator('#waiting').waitFor({state:'visible'});
 await h.locator('[data-admit-id]').nth(1).waitFor();const second=h.locator('.admission-row').filter({hasText:'둘째'});await second.getByRole('button',{name:'거절',exact:true}).click();await second.waitFor({state:'detached'});await other.locator('#lobby').waitFor({state:'visible',timeout:15000});await other.close();
 await h.locator('#dialog-close').click();await notice.waitFor({state:'visible'});if(process.env.SHOT_DIR)await h.screenshot({path:process.env.SHOT_DIR+'/alert.png'});
 const pending=h.locator('#pending [data-waiting-id='+JSON.stringify(guestId)+']');await pending.waitFor({state:'visible'});await pending.getByRole('button',{name:'승인',exact:true}).click();await g.locator('#waiting').waitFor({state:'hidden'});await pending.waitFor({state:'detached'});await notice.waitFor({state:'hidden'});assert.equal(await h.locator('#waiting-badge').isHidden(),true);await g.waitForFunction(()=>!document.getElementById('chat-open').disabled);await g.locator('#chat-open').click();await h.locator('#chat-open').click();await g.locator('#chat #message').waitFor();await g.waitForFunction(()=>!document.getElementById('message').disabled);
 await g.locator('#message').fill('연결 확인');await g.locator('#chat button').click();await h.locator('#chatlog').getByText('연결 확인',{exact:true}).waitFor();await g.locator('#panel-close').click();await h.locator('#panel-close').click();
 await g.locator('#speaker').click();assert.match(await g.locator('#speaker').textContent(),/꺼짐/);await h.locator('#leave').click();await g.locator('#lobby').waitFor({timeout:15000});
 console.log('Chromium PC/mobile: actual UI create, share actions, invite paste, admission notice, lobby approval, chat, speaker toggle, host leave and responsive checks passed (mock DO storage, no media).');
}finally{await browser?.close();await new Promise(r=>server.close(r))}
