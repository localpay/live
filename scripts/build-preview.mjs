import {cp,mkdir,writeFile,rm,copyFile} from 'node:fs/promises';
const pages=process.argv.includes('--pages');
await rm('dist',{recursive:true,force:true});await mkdir('dist',{recursive:true});
await cp('apps/web','dist',{recursive:true});
await writeFile('dist/preview-config.js','window.KOMSCO_PREVIEW = '+(!pages)+';\n');
await mkdir('dist/vendor',{recursive:true});
await cp('node_modules/@mediapipe/selfie_segmentation','dist/vendor/seg',{recursive:true,filter:src=>!/(?:package\.json|index\.d\.ts|README\.md)$/.test(src)});
await copyFile('docs/MEDIAPIPE-LICENSE.txt','dist/vendor/seg/LICENSE.txt');
await copyFile('docs/MEDIAPIPE-NOTICE.txt','dist/vendor/seg/NOTICE.txt');
await copyFile('node_modules/bootstrap/dist/css/bootstrap.min.css','dist/vendor/bootstrap.min.css');
await copyFile('node_modules/bootstrap/LICENSE','dist/vendor/bootstrap-LICENSE.txt');
if(pages){
 await copyFile('apps/web/meeting/index.html','dist/index.html');
 await copyFile('node_modules/livekit-client/dist/livekit-client.umd.js','dist/vendor/livekit.js');
 await copyFile('node_modules/hls.js/dist/hls.min.js','dist/vendor/hls.min.js');
 await writeFile('dist/_routes.json',JSON.stringify({version:1,include:['/api/*','/media/*','/recordings/*','/meeting/api/*','/meeting/ws','/meeting/health'],exclude:[]},null,2));
}else{
 await writeFile('dist/vendor/livekit.js','/* Static preview: no SFU. */');
 await writeFile('dist/vendor/hls.min.js','/* Static preview: no media engine. */');
}
let connect="'self'";if(pages&&process.env.KLIVE_SFU_PUBLIC_URL){const u=new URL(process.env.KLIVE_SFU_PUBLIC_URL);if(u.protocol!=='wss:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error('KLIVE_SFU_PUBLIC_URL must be a wss origin');connect+=' '+u.origin+' '+u.origin.replace(/^wss:/,'https:')}
await writeFile('dist/_headers', "/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n  X-Frame-Options: DENY\n  Permissions-Policy: camera=(self), microphone=(self), display-capture=(self)\n  Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src "+connect+"; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'\n");
