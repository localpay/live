import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,lstatSync,existsSync,symlinkSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {parseEnv} from 'node:util';
import {spawnSync} from 'node:child_process';
import {renderEnv,syncEnv} from '../scripts/sync-deploy-env.mjs';
const sample={SYNC_ADMIN_LOGIN_NUMBER:'00123456',SYNC_ADMIN_PASSWORD:'test-admin-1234567890123456$#',SYNC_VIEWER_PASSWORD:'test-viewer-1234567890123456',SYNC_ENGINE_SECRET:'test-engine-1234567890123456',SYNC_PAGES_GATEWAY_SECRET:'test-gateway-1234567890123456789012345',SYNC_PAGES_ADMIN_ENABLED:'true',SYNC_PAGES_PROFILE:'dashboard'};
function fixture(t){const dir=mkdtempSync(join(tmpdir(),'klive-env-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));writeFileSync(join(dir,'compose.yaml'),'services: {}\n');return dir}
test('production env fresh creation, literal values, private mode, idempotence',t=>{
 const dir=fixture(t),f=join(dir,'.env');assert.equal(syncEnv(dir,sample),true);const raw=readFileSync(f,'utf8'),parsed=parseEnv(raw);
 assert.equal(parsed.ADMIN_LOGIN_NUMBER,'00123456');assert.equal(parsed.ADMIN_PASSWORD,sample.SYNC_ADMIN_PASSWORD);assert.equal(parsed.PAGES_GATEWAY_ENABLED,'true');assert.equal(parsed.PAGES_ADMIN_ENABLED,'true');assert.equal(parsed.ALLOW_LEGACY_VIEWER,'false');assert.equal(lstatSync(f).mode&0o777,0o600);
 assert.equal(syncEnv(dir,sample),false);assert(!existsSync(join(dir,'.env.previous')));
});
test('rotation preserves other profile variables and private backup; duplicate managed entries removed',t=>{
 const dir=fixture(t),f=join(dir,'.env'),old='# operator comment\r\nMEETING_SFU_ENABLED=true\r\nMEETING_SFU_API_SECRET=abc\r\nADMIN_PASSWORD=old\r\nexport ADMIN_PASSWORD = other\r\nRTMP_PORT=9999\r\n';writeFileSync(f,old);
 syncEnv(dir,sample);const next=readFileSync(f,'utf8');assert(next.includes('# operator comment\nMEETING_SFU_ENABLED=true\nMEETING_SFU_API_SECRET=abc\n'));assert.equal(parseEnv(next).RTMP_PORT,'9999');assert.equal(next.match(/^ADMIN_PASSWORD=/gm).length,1);assert.equal(readFileSync(join(dir,'.env.previous'),'utf8'),old);assert.equal(lstatSync(join(dir,'.env.previous')).mode&0o777,0o600);
});
test('bad or missing secret, number, profile or opt-in refuses and leaves original untouched',t=>{
 const dir=fixture(t),f=join(dir,'.env'),old='WEB_PORT=1234\n';writeFileSync(f,old);
 for(const bad of [{SYNC_ADMIN_PASSWORD:''},{SYNC_ADMIN_PASSWORD:'short'},{SYNC_ADMIN_PASSWORD:sample.SYNC_VIEWER_PASSWORD},{SYNC_ADMIN_LOGIN_NUMBER:'abc'},{SYNC_PAGES_PROFILE:''},{SYNC_PAGES_ADMIN_ENABLED:''},{SYNC_PAGES_GATEWAY_SECRET:''},{SYNC_ADMIN_PASSWORD:'123456789012345678901234\ninjection=1'},{SYNC_ADMIN_PASSWORD:"123456789012345678901234'"}]){
  assert.throws(()=>syncEnv(dir,{...sample,...bad}));assert.equal(readFileSync(f,'utf8'),old);assert(!existsSync(join(dir,'.env.previous')));
 }
});
test('none profile disables Pages and does not require gateway secret; local profile retains enablement',()=>{
 const p=parseEnv(renderEnv(null,{...sample,SYNC_PAGES_PROFILE:'none',SYNC_PAGES_ADMIN_ENABLED:'false',SYNC_PAGES_GATEWAY_SECRET:''}));
 assert.equal(p.PAGES_GATEWAY_ENABLED,'false');assert.equal(p.PAGES_ADMIN_ENABLED,'false');assert.equal(p.PAGES_GATEWAY_SECRET,undefined);
 assert.equal(parseEnv(renderEnv(null,{...sample,SYNC_PAGES_PROFILE:'local'})).PAGES_GATEWAY_ENABLED,'true');
});
test('symlink and multiline dotenv fail closed',t=>{
 const dir=fixture(t),target=join(dir,'target'),f=join(dir,'.env');writeFileSync(target,'keep');symlinkSync(target,f);assert.throws(()=>syncEnv(dir,sample));assert.equal(readFileSync(target,'utf8'),'keep');rmSync(f);
 const old="UNMANAGED='first\nADMIN_PASSWORD=value\nlast'\n";writeFileSync(f,old);assert.throws(()=>syncEnv(dir,sample));assert.equal(readFileSync(f,'utf8'),old);
});
test('CLI requires approval and does not log generated secret values',t=>{
 const dir=fixture(t),script=resolve('scripts/sync-deploy-env.mjs');
 const run=approve=>spawnSync(process.execPath,[script,dir],{encoding:'utf8',env:{...process.env,...sample,DEPLOY_APPROVED:approve}});
 const a=run('no');assert.equal(a.status,1);assert(!existsSync(join(dir,'.env')));
 const b=run('yes');assert.equal(b.status,0);assert(existsSync(join(dir,'.env')));
 for(const v of [sample.SYNC_ADMIN_LOGIN_NUMBER,sample.SYNC_ADMIN_PASSWORD,sample.SYNC_VIEWER_PASSWORD,sample.SYNC_ENGINE_SECRET,sample.SYNC_PAGES_GATEWAY_SECRET])assert(!(b.stdout+b.stderr).includes(v));
});
test('deploy script uses .env explicitly, Pages dashboard gateway, and removes inherited managed credentials',t=>{
 const dir=fixture(t);writeFileSync(join(dir,'.env'),'ADMIN_PASSWORD=private\n');
 const bin=join(dir,'bin'); // isolated fake binaries: never contact Docker or any remote service
 mkdirSync(bin);
 const log=join(dir,'args');writeFileSync(join(bin,'docker'),'#!/bin/sh\n[ -z "${ADMIN_PASSWORD+x}" ] || exit 9\nprintf "%s\\n" "$*" >> "$TEST_LOG"\n',{mode:0o700});
 writeFileSync(join(bin,'curl'),'#!/bin/sh\nexit 0\n',{mode:0o700});
 const env={...process.env,PATH:bin+':'+process.env.PATH,TEST_LOG:log,PROJECT_DIR:dir,ADMIN_PASSWORD:'inherited-test-only',DEPLOY_IMAGE:'ghcr.io/test/engine@sha256:'+'a'.repeat(64),DEPLOY_APPROVED:'yes',DEPLOY_HEALTH_URL:'https://example.invalid/healthz',DEPLOY_PAGES_PROFILE:'dashboard',DEPLOY_MEETING_PROFILE:'none'};
 const r=spawnSync('sh',[resolve('scripts/deploy-release.sh')],{env,encoding:'utf8'});assert.equal(r.status,0,r.stderr);const args=readFileSync(log,'utf8');assert(args.includes('--env-file .env'));assert(args.includes('-f compose.pages-gateway.yaml'));assert(!args.includes('compose.pages.yaml'));assert(!args.includes('inherited-test-only'));
});
