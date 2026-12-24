import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const base='apps/web/meeting/';
const code=await readFile(base+'home.js','utf8');
test('portal includes guide player, three real work actions and responsive rail without admin navigation',async()=>{
 const html=await readFile(base+'index.html','utf8'),css=await readFile(base+'home.css','utf8'),home=html.split('<section id="lobby"')[1].split('<section id="prejoin"')[0];
 for(const id of ['guide-frame','guide-video','guide-placeholder','create','join','home-collab','nav-create','nav-join','nav-collab','nav-history','nav-settings','plans-personal','plans-scheduled','plans-history','diagnose'])assert(home.includes('id="'+id+'"'),id);
 assert.match(home,/data-src="\/meeting\/guide\/guide.mp4"/);assert.match(home,/<video[^>]+controls playsinline preload="metadata" hidden/);assert.doesNotMatch(home,/<video[^>]+autoplay/);
 assert.match(css,/\.guide-frame\{aspect-ratio:16\/9/);assert.match(css,/\.portal-cards\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);assert.match(css,/\.portal-rail\{width:100%;top:auto;left:0;right:0;bottom:0;flex-direction:row/);
 assert(!home.includes('/admin/'));assert.match(home,/최대 20명/);
});
function fixture(type,status=200){
 const handlers={},nodes=new Map(),observers=[],events=[],doc={dataset:{theme:'light'}};
 const get=id=>{if(!nodes.has(id))nodes.set(id,{id,hidden:false,open:false,dataset:{},attrs:{},addEventListener(k,f){handlers[id+':'+k]=f},setAttribute(k,v){this.attrs[k]=v},click(){this.onclick?.()},showModal(){this.open=true},close(){this.open=false},pause(){events.push('pause')},scrollIntoView(){events.push('scroll')}});return nodes.get(id)};
 get('guide-video').dataset.src='/meeting/guide/guide.mp4';get('guide-video').hidden=true;
 get('create').onclick=()=>events.push('create');get('join').onclick=()=>events.push('join');
 get('theme').onclick=()=>{doc.dataset.theme='dark';events.push('theme')};get('diagnose').onclick=()=>events.push('diagnose');get('plans-history').onclick=()=>events.push('history');
 const context={document:{getElementById:get,documentElement:doc},location:{origin:'https://k-live.pages.dev'},URL,fetch:async()=>({ok:status===200,headers:{get:()=>type}}),MutationObserver:class{constructor(fn){this.fn=fn}observe(){observers.push(this.fn)}},window:{KLivePrejoin:{open:(create,opts)=>events.push([create,opts.title])}}};
 vm.runInNewContext(code,context);
 return {get,events,handlers,observers};
}
test('MP4 guide loads only when media exists, displays native video and pauses on navigation',async()=>{
 const f=fixture('video/mp4');await new Promise(r=>setImmediate(r));
 assert.equal(f.get('guide-video').src,'/meeting/guide/guide.mp4');f.handlers['guide-video:loadedmetadata']();
 assert.equal(f.get('guide-video').hidden,false);assert.equal(f.get('guide-placeholder').hidden,true);
 f.get('lobby').hidden=true;f.observers[0]();assert(f.events.includes('pause'));
 f.handlers['guide-video:error']();assert.equal(f.get('guide-video').hidden,true);assert.equal(f.get('guide-placeholder').hidden,false);
 for(const [type,status] of [['text/html',200],['video/mp4',404]]){const absent=fixture(type,status);await new Promise(r=>setImmediate(r));assert.equal(absent.get('guide-video').src,undefined);assert.equal(absent.get('guide-video').hidden,true)}
});
test('rail destinations delegate to actual prejoin, history, collaboration and settings handlers',async()=>{
 const f=fixture('text/html'),g=f.get;
 g('nav-create').click();g('nav-join').click();assert.deepEqual(f.events.slice(0,2),['create','join']);
 g('nav-collab').click();assert(g('home-menu').open);g('collab-start').click();assert(!g('home-menu').open);assert.deepEqual(f.events[2],[true,'협업 회의']);
 g('nav-history').click();g('plans-history').click();assert(!g('home-menu').open);assert.equal(f.events.at(-1),'history');
 g('nav-settings').click();g('home-dark').click();assert.equal(g('home-dark').attrs['aria-checked'],'true');await g('diagnose').onclick();assert.equal(f.events.at(-1),'scroll');
});
