import {readdir,mkdir,copyFile,lstat,readFile,writeFile,stat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const manifest='SNAPSHOT-MANIFEST.json';
const digest=async p=>{const h=createHash('sha256');for await(const b of createReadStream(p))h.update(b);return h.digest('hex')};
async function files(root,relative=''){
 const result=[];for(const name of await readdir(path.join(root,relative))){if(name==='hls'||name===manifest)continue;const rel=path.join(relative,name),s=await lstat(path.join(root,rel));if(s.isSymbolicLink()||(!s.isFile()&&!s.isDirectory()))throw Error('Unsupported snapshot entry');if(s.isDirectory())result.push(...await files(root,rel));else result.push(rel)}return result.sort();
}
async function empty(dir){await mkdir(dir,{recursive:true,mode:0o700});if((await readdir(dir)).length)throw Error('Destination must be empty')}
async function copy(src,dest,entries){for(const n of entries){const target=path.join(dest,n);await mkdir(path.dirname(target),{recursive:true,mode:0o700});await copyFile(path.join(src,n),target)}}
export async function createSnapshot(source,target){
 source=path.resolve(source);target=path.resolve(target);if(target===source||target.startsWith(source+path.sep))throw Error('Separate snapshot path required');
 await stat(path.join(source,'portal.sqlite'));await empty(target);const names=await files(source);await copy(source,target,names);
 const entries=[];for(const name of names)entries.push({name,sha256:await digest(path.join(target,name))});
 await writeFile(path.join(target,manifest),JSON.stringify({version:1,createdAt:new Date().toISOString(),entries},null,2),{mode:0o600,flag:'wx'});return entries.length;
}
export async function restoreSnapshot(source,target){
 source=path.resolve(source);target=path.resolve(target);if(target===source||target.startsWith(source+path.sep))throw Error('Separate restore directory required');
 const m=JSON.parse(await readFile(path.join(source,manifest),'utf8'));if(m.version!==1||!Array.isArray(m.entries))throw Error('Invalid manifest');
 const names=await files(source),expected=m.entries.map(x=>x.name).sort();if(JSON.stringify(names)!==JSON.stringify(expected)||!names.includes('portal.sqlite'))throw Error('Snapshot content mismatch');
 for(const x of m.entries){if(!/^[a-f0-9]{64}$/.test(x.sha256)||await digest(path.join(source,x.name))!==x.sha256)throw Error('Snapshot checksum mismatch')}
 await empty(target);await copy(source,target,names);return names.length;
}
if(process.argv[1]&&path.resolve(process.argv[1])===path.resolve(fileURLToPath(import.meta.url))){
 const [mode,src,dst,confirm]=process.argv.slice(2);if(!src||!dst||confirm!=='--offline-confirmed'||!['create','restore'].includes(mode))throw Error('Usage: node scripts/ha-snapshot.mjs create|restore SOURCE EMPTY_DEST --offline-confirmed (stop the source and fence prior active first)');
 const n=await (mode==='create'?createSnapshot:restoreSnapshot)(src,dst);console.log('Verified offline snapshot files:',n);
}
