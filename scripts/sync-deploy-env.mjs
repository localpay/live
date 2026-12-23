// Runs only on the approved dedicated deployment host, never in the Pages build.
// All managed credentials are passed as step-scoped SYNC_* environment variables.
import {readFileSync,lstatSync,realpathSync,openSync,writeFileSync,fsyncSync,closeSync,renameSync,unlinkSync} from 'node:fs';
import {join,isAbsolute} from 'node:path';
import {randomBytes} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const fail=message=>{throw new Error(message)};
const own=(env,key)=>env['SYNC_'+key]??'';
const secret=(env,key,n)=>{
  const value=own(env,key);
  // A deliberately restricted alphabet keeps Compose and Node dotenv interpretation identical.
  if(value.length<n||value.length>256||!/^[\x21-\x7e]+$/.test(value)||/['"\\]/.test(value))fail(key+' must be '+n+'–256 printable ASCII characters, without quotes, backslash or spaces');
  return value;
};
const safeFile=file=>{
  try{const s=lstatSync(file);if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1)fail('Unsafe environment file type');return readFileSync(file,'utf8')}
  catch(e){if(e.code==='ENOENT')return null;throw e}
};
function atomic(file,value){
  const tmp=file+'.tmp-'+randomBytes(12).toString('hex');let fd;
  try{fd=openSync(tmp,'wx',0o600);writeFileSync(fd,value,'utf8');fsyncSync(fd);closeSync(fd);fd=undefined;renameSync(tmp,file)}
  finally{if(fd!==undefined)closeSync(fd);try{unlinkSync(tmp)}catch(e){if(e.code!=='ENOENT')throw e}}
}
export function renderEnv(existing,env){
  const profile=own(env,'PAGES_PROFILE');
  if(!['none','dashboard','local'].includes(profile))fail('STREAMING_PAGES_PROFILE must be explicitly set to none, dashboard or local');
  const enabled=profile!=='none';
  const number=own(env,'ADMIN_LOGIN_NUMBER');if(!/^\d{6,32}$/.test(number))fail('ADMIN_LOGIN_NUMBER must be 6–32 digits');
  const admin=secret(env,'ADMIN_PASSWORD',24),viewer=secret(env,'VIEWER_PASSWORD',24),engine=secret(env,'ENGINE_SECRET',24);
  const entries={ADMIN_LOGIN_NUMBER:number,ADMIN_PASSWORD:admin,VIEWER_PASSWORD:viewer,ENGINE_SECRET:engine,PAGES_GATEWAY_ENABLED:String(enabled)};
  const pagesAdmin=own(env,'PAGES_ADMIN_ENABLED');
  if(enabled){
    if(!['true','false'].includes(pagesAdmin))fail('PAGES_ADMIN_ENABLED must be explicitly true or false');
    entries.PAGES_GATEWAY_SECRET=secret(env,'PAGES_GATEWAY_SECRET',32);
    entries.PAGES_ADMIN_ENABLED=pagesAdmin;
  } else {
    if(pagesAdmin&&pagesAdmin!=='false')fail('PAGES_ADMIN_ENABLED must not be true when Pages profile is none');
    entries.PAGES_ADMIN_ENABLED='false';
    // If supplied, rotate even while the gateway is disabled; otherwise preserve local value.
    if(own(env,'PAGES_GATEWAY_SECRET'))entries.PAGES_GATEWAY_SECRET=secret(env,'PAGES_GATEWAY_SECRET',32);
  }
  const secrets=[admin,viewer,engine,...(entries.PAGES_GATEWAY_SECRET?[entries.PAGES_GATEWAY_SECRET]:[])];
  if(new Set(secrets).size!==secrets.length)fail('Managed secrets must be distinct');
  const defaults=existing===null?'# K-LIVE private production environment\nENABLE_TEST_PATTERN=false\nWEB_BIND=127.0.0.1\nWEB_PORT=8080\nRTMP_BIND=127.0.0.1\nRTMP_PORT=1935\nSECURE_COOKIE=true\nALLOW_LEGACY_VIEWER=false\nMIN_FREE_MB=256\n':existing;
  // Preserve every unmanaged assignment and comment. Reject multiline/ambiguous files instead of
  // accidentally deleting lines that are part of a quoted value. No shell sourcing or expansion.
  const retained=[];
  for(const line of defaults.replace(/\r\n/g,'\n').split('\n')){
    if(/^\s*(?:#.*)?$/.test(line)){retained.push(line);continue}
    const m=line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if(!m)fail('Existing .env has an unsupported line; normalize it locally before synchronization');
    const rhs=m[2];
    if((rhs.startsWith("'")&&!/^'(?:[^'\\]|\\.)*'\s*(?:#.*)?$/.test(rhs))||
       (rhs.startsWith('"')&&!/^"(?:[^"\\]|\\.)*"\s*(?:#.*)?$/.test(rhs)))fail('Existing .env contains multiline or ambiguous quoting; no changes made');
    if(!Object.hasOwn(entries,m[1]))retained.push(line);
  }
  const prefix=retained.join('\n').replace(/\n*$/,'');
  return (prefix?prefix+'\n':'')+Object.entries(entries).map(([k,v])=>k+"='"+v+"'").join('\n')+'\n';
}
export function syncEnv(directory,env){
  if(!directory||!isAbsolute(directory))fail('STREAMING_PROJECT_DIR must be an absolute directory');
  const dir=realpathSync(directory);
  if(!lstatSync(join(dir,'compose.yaml')).isFile())fail('Approved project compose.yaml not found');
  const file=join(dir,'.env'),backup=join(dir,'.env.previous');
  const old=safeFile(file),next=renderEnv(old,env);
  if(old===next&&((lstatSync(file).mode&0o777)===0o600))return false;
  if(old!==null){safeFile(backup);atomic(backup,old)}
  atomic(file,next);
  return true;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{if(process.env.DEPLOY_APPROVED!=='yes')fail('Approved deployment required');const changed=syncEnv(process.argv[2],process.env);console.log(changed?'Private .env synchronized (values hidden).':'Private .env already up to date.')}
  catch(e){console.error(e.code?'Private environment synchronization failed: filesystem operation.':e.message);process.exitCode=1}
}
