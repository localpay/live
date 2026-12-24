// Opt-in staging/production verification. Generates REAL Cloudflare SFU traffic.
// npm ci; npx playwright install chromium
// KLIVE_TEST_URL=https://<approved-staging-origin> KLIVE_TEST_CREATE_CODE=<secret> KLIVE_TEST_CONFIRM=RUN_20 node scripts/test-cloud-meeting-20-live.mjs
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
const base=process.env.KLIVE_TEST_URL,code=process.env.KLIVE_TEST_CREATE_CODE;
if(process.env.KLIVE_TEST_CONFIRM!=='RUN_20'||!base||!code){console.error('Set KLIVE_TEST_URL, KLIVE_TEST_CREATE_CODE and KLIVE_TEST_CONFIRM=RUN_20. Real SFU traffic may incur charges.');process.exit(2)}
const url=new URL(base);if(url.protocol!=='https:'||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('HTTPS origin required');
const seconds=Math.max(60,Math.min(1800,Number(process.env.KLIVE_TEST_SECONDS)||300));
const health=await fetch(new URL('/meeting/health',url));const config=await health.json();assert.equal(config.configured,true);assert.equal(config.version,'2.6.0');assert.equal(config.limit,20);
const report={version:config.version,participants:20,durationSeconds:seconds,startedAt:new Date().toISOString(),samples:[],passed:false};
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_BIN||undefined,args:['--no-sandbox','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required']});
const contexts=[];let host;
async function prepare(i){const context=await browser.newContext({viewport:{width:i>15?390:1280,height:850},permissions:['camera','microphone']});contexts.push(context);const page=await context.newPage();await page.goto(url.href);await page.locator(i===0?'#create':'#join').click();await page.locator('#name').fill('부하검증 '+String(i+1).padStart(2,'0'));await page.locator('#start-camera').check();await page.locator('#preview-mic').click();return page}
async function snapshot(page){return page.evaluate(async()=>{const media=typeof sfu!=='undefined'?sfu:null;if(!media)return {connected:false};const summary=async p=>{if(!p)return {state:'none',tracks:0,receiving:0,packets:0,lost:0};let stats=await p.pc.getStats();let records=[...stats.values()].filter(r=>r.type==='inbound-rtp');return {state:p.pc.connectionState,tracks:p.tracks.size,receiving:records.filter(r=>r.packetsReceived>0).length,packets:records.reduce((n,r)=>n+(r.packetsReceived||0),0),lost:records.reduce((n,r)=>n+Math.max(0,r.packetsLost||0),0)}};return {connected:typeof roster!=='undefined'&&roster.length===20,published:media.pub?.pc.connectionState||'none',audio:await summary(media.sub),video:await summary(media.view),videoCap:window.KLiveWorkspace?.networkCap||8} })}
try{
 host=await prepare(0);await host.locator('#room-title').fill('K-LIVE 20인 부하 검증 (테스트)');await host.locator('#create-code').fill(code);await host.locator('#prejoin-submit').click();await host.waitForFunction(()=>typeof auth!=='undefined'&&!!auth?.room,{},{timeout:30000});const room=await host.evaluate(()=>auth.room);
 const guests=await Promise.all(Array.from({length:19},(_,i)=>prepare(i+1)));
 await Promise.all(guests.map(async p=>{await p.locator('#room').fill(room);await p.locator('#prejoin-submit').click();await p.locator('#meeting').waitFor({timeout:45000})}));
 await host.locator('#room-panel').click();const approve=host.getByRole('button',{name:'대기자 19명 일괄 승인'});await approve.waitFor({timeout:45000});await approve.click();await host.locator('#panel-close').click();
 const pages=[host,...guests];
 await Promise.all(pages.map(p=>p.waitForFunction(()=>typeof sfu!=='undefined'&&sfu?.pub?.pc.connectionState==='connected'&&sfu?.sub?.pc.connectionState==='connected'&&sfu.sub.tracks.size===19&&sfu?.view?.pc.connectionState==='connected'&&sfu.view.tracks.size>=1&&roster.length===20,{},{timeout:120000})));
 const end=Date.now()+seconds*1000;let prev;
 while(Date.now()<end){const all=await Promise.all(pages.map(snapshot));let deltaLost=0,deltaPackets=0;if(prev)for(let i=0;i<all.length;i++){for(const kind of ['audio','video']){const a=all[i][kind],b=prev[i][kind];if(a.packets>=b.packets){deltaPackets+=a.packets-b.packets;deltaLost+=Math.max(0,a.lost-b.lost)}}}prev=all;
 const sample={at:new Date().toISOString(),connected:all.filter(p=>p.connected&&p.published==='connected'&&p.audio.state==='connected'&&p.audio.tracks===19&&p.audio.receiving===19&&p.video.state==='connected'&&p.video.receiving>=1).length,audioTracks:all.reduce((n,p)=>n+p.audio.tracks,0),videoTracks:all.reduce((n,p)=>n+p.video.tracks,0),packetLoss:deltaPackets+deltaLost?deltaLost/(deltaPackets+deltaLost):null};report.samples.push(sample);console.log(JSON.stringify(sample));await new Promise(r=>setTimeout(r,10000))}
 // Exercise an actual page switch; audio connection must not be recreated.
 const original=await host.evaluate(()=>sfu.sub.id);await host.locator('#page-next').click();await new Promise(r=>setTimeout(r,6000));assert.equal(await host.evaluate(()=>sfu.sub.id),original);
 const good=report.samples.filter(x=>x.connected===20).length;report.passed=good>=Math.ceil(report.samples.length*.95)&&report.samples.filter(x=>x.packetLoss!==null).every(x=>x.packetLoss<=.05);if(!report.passed)process.exitCode=1;
}catch(e){report.failure='Live verification failed; inspect the staging browser and Worker logs.';console.error(report.failure);process.exitCode=1}
finally{if(host)try{await host.evaluate(()=>finish(true))}catch{};await Promise.allSettled(contexts.map(c=>c.close()));await browser.close();await writeFile('klive-20-live-report.json',JSON.stringify(report,null,2));console.log('Report saved: klive-20-live-report.json (no credentials or meeting identifier)')}
