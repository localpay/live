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
});
test('effect processor uses processed canvas track, stops on release, and rejects no-mask result',async()=>{
 const source=await readFile(root+'effects.js','utf8');let closed=0,stopped=0,draws=0,mask=true;
 const raw={readyState:'live'},output={stop(){stopped++}},ctx={filter:'none',drawImage(){draws++},clearRect(){}};
 class Stream{constructor(tracks){this.tracks=tracks}getTracks(){return this.tracks}}
 class Model{setOptions(){}onResults(cb){this.cb=cb}async send(){this.cb({image:{width:640,height:360},segmentationMask:mask?{}:null})}close(){closed++}}
 class Image{width=640;height=360;set src(v){queueMicrotask(()=>this.onload())}}
 const document={body:{append(){}},createElement(tag){return tag==='canvas'?{getContext:()=>ctx,captureStream:()=>new Stream([output])}:{readyState:2,play:async()=>{},pause(){},remove(){}}}};
 const window={SelfieSegmentation:Model};vm.runInNewContext(source,{window,document,Image,MediaStream:Stream,Promise,setTimeout,clearTimeout,queueMicrotask,Error});
 const f=window.KLiveEffects;const p=await f.create(raw,'bg:coast');assert.equal(p.stream.getTracks()[0],output);assert(draws>=3);p.stop();await new Promise(r=>setTimeout(r,0));assert.equal(stopped,1);assert.equal(closed,1);
 mask=false;await assert.rejects(f.create(raw,'bg:coast'),/인물 분리 결과/);
 const filter=await f.create(raw,'bright');assert.equal(filter.stream.getTracks()[0],output);filter.stop();
});
