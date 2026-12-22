import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Journal,RecoveryPolicy,intSetting} from '../services/engine/supervision.mjs';
test('bounded exponential recovery, ready does not reset budget, circuit stays latched',()=>{
 const p=new RecoveryPolicy({max:4,baseMs:1000,windowMs:60000});
 let t=10000;
 for(let i=0;i<4;i++){assert(p.schedule(t));assert.equal(p.snapshot(t).nextAt,t+1000*2**i);assert(!p.consume(t));t+=1000*2**i;assert(p.consume(t));p.recovered();assert.equal(p.snapshot(t).retries,i+1);}
 assert(!p.schedule(t));assert(p.snapshot(t).blocked);assert(!p.schedule(t+120000));p.reset();assert(p.schedule(t+120000));
});
test('rolling recovery window frees expired attempts before latch',()=>{
 const p=new RecoveryPolicy({max:2,baseMs:1000,windowMs:60000});
 assert(p.schedule(1000));assert(p.consume(2000));p.recovered();assert.equal(p.snapshot(65000).retries,0);assert(p.schedule(65000));assert.equal(p.snapshot(65000).nextAt,66000);
 assert.equal(intSetting('invalid',15,5,25),15);
});
test('journal caps history, rotates, persists and rejects unknown or sensitive fields',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'kse-journal-'));
 try{
 const j=new Journal(dir,{maxBytes:1500});await j.init();for(let i=0;i<160;i++)j.add('HLS_READY','1700000000000-aabbccdd');j.add('WORKER_EXIT','secret-not-a-run-id');j.add('secret-code');await j.flush();
 assert.equal(j.list().length,120);assert.equal(j.list()[0].code,'WORKER_EXIT');assert(!('runId' in j.list()[0]));
 const reload=new Journal(dir,{maxBytes:1500});await reload.init();assert.equal(reload.list()[0].code,'WORKER_EXIT');assert(reload.list().length>0);
 for(const f of ['engine-events.jsonl','engine-events.jsonl.1'])assert(!(await readFile(path.join(dir,f),'utf8')).includes('secret'));
 }finally{await rm(dir,{recursive:true,force:true})}
});
