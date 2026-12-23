import {test} from 'node:test';import assert from 'node:assert/strict';
import {onRequest} from '../functions/[[path]].js';
const root='https://k-live.pages.dev';
const req=(path,opts={})=>new Request(root+path,opts);
test('cloud meeting isolated from local media gateway and uses same-origin private service binding',async()=>{
 const received=[];const env={KLIVE_MEETING:{fetch:async r=>{received.push(r);return new Response('{"configured":true}') }}};
 const call=request=>onRequest({request,env,next:()=>new Response('static')});
 const success=await call(req('/meeting/api/join',{method:'POST',headers:{Origin:root,'Content-Type':'application/json'},body:'{}'}));assert.equal(success.status,200);
 assert.equal(new URL(received[0].url).pathname,'/meeting/api/join');
 assert.equal((await call(req('/meeting/health'))).status,200);
 assert.equal((await call(req('/meeting/api/join',{method:'POST',headers:{Origin:'https://bad.example'},body:'{}'}))).status,403);
 assert.equal(received.length,2);
 assert.equal((await call(req('/api/session'))).status,503); // unchanged admin origin settings
 assert.equal(await (await call(req('/meeting/style.css'))).text(),'static');
 assert.equal((await onRequest({request:req('/meeting/health'),env:{},next:()=>null})).status,503);
});
