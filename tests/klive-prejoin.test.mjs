import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile,readdir} from 'node:fs/promises';
import vm from 'node:vm';
const root='apps/web/meeting/';
test('minimal home and prejoin IDs, no admin navigation or SFU copy',async()=>{
 const html=await readFile(root+'index.html','utf8'), home=html.split('<section id="lobby"')[1].split('<section id="prejoin"')[0];
 assert(!home.includes('SFU'));assert(!html.includes('href="/admin/'));
 assert(home.includes('id="create"')&&home.includes('id="join"'));assert(!home.includes('id="name"'));
 const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]);assert.equal(ids.length,new Set(ids).size);
 for(const id of ['prejoin-submit','prep-background','prep-filter','camera-select','mic-select','preview-video'])assert(ids.includes(id));
 assert((await readdir(root+'effects')).length>=10);
 assert(!html.includes('>K.</span>'));assert(html.includes('id="preview-mic"'));
 const css=await readFile(root+'prejoin.css','utf8');assert.match(css, /preview-dock button\{position:static;inset:auto/);
 for(const asset of ['coast','mountains','office','studio','forest','space','abstract','peach','portrait']){const b=await readFile(root+'effects/'+asset+'.webp');assert.equal(b.toString('ascii',0,4),'RIFF');assert.equal(b.toString('ascii',8,12),'WEBP');}

});
test('effect processor uses processed canvas track, stops on release, and rejects no-mask result',async()=>{
 const source=await readFile(root+'effects.js','utf8');let closed=0,stopped=0,draws=0,mask=true;const operations=[];
 const raw={readyState:'live'},output={stop(){stopped++}},ctx={filter:'none',drawImage(){draws++;operations.push([this.globalCompositeOperation,this.filter])},clearRect(){}};
 class Stream{constructor(tracks){this.tracks=tracks}getTracks(){return this.tracks}}
 class Model{setOptions(){}onResults(cb){this.cb=cb}async send(){this.cb({image:{width:640,height:360},segmentationMask:mask?{}:null})}close(){closed++}}
 class Image{width=640;height=360;set src(v){queueMicrotask(()=>this.onload())}}
 const document={body:{append(){}},createElement(tag){return tag==='canvas'?{getContext:()=>ctx,captureStream:()=>new Stream([output])}:{readyState:2,play:async()=>{},pause(){},remove(){}}}};
 const window={SelfieSegmentation:Model};vm.runInNewContext(source,{window,document,Image,MediaStream:Stream,Promise,setTimeout,clearTimeout,queueMicrotask,Error});
 const f=window.KLiveEffects;
 let state=f.select(f.initial(),'background','bg:coast');state=f.select(state,'filter','bright');assert.equal(state.background,'bg:coast');assert.equal(state.filter,'bright');assert.equal(f.select(state,'filter','none').background,'bg:coast');assert.equal(f.select(state,'background','none').filter,'bright');
 const p=await f.create(raw,state);assert.equal(p.stream.getTracks()[0],output);assert(draws>=3);assert(operations.some(([op,filter])=>op==='source-in'&&filter.includes('brightness')));assert(operations.some(([op,filter])=>op==='destination-over'&&filter==='none'));
 assert.equal(p.setFilter('grayscale'),true);await new Promise(r=>setTimeout(r,85));assert(operations.some(([op,filter])=>op==='source-in'&&filter==='grayscale(1)'));assert.equal(p.stream.getTracks()[0],output);assert.equal(closed,0);
 assert.equal(p.setFilter('none'),true);await new Promise(r=>setTimeout(r,85));assert(operations.some(([op,filter])=>op==='source-in'&&filter==='none'));assert.equal(p.background,'bg:coast');
 p.stop();await new Promise(r=>setTimeout(r,0));assert.equal(stopped,1);assert.equal(closed,1);
 mask=false;await assert.rejects(f.create(raw,'bg:coast'),/인물 분리 결과/);
 const filter=await f.create(raw,'bright');assert.equal(filter.stream.getTracks()[0],output);filter.stop();
});
