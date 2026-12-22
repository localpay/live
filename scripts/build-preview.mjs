import {cp,mkdir,writeFile} from 'node:fs/promises';
await mkdir('dist',{recursive:true});
await cp('apps/web','dist',{recursive:true});
await writeFile('dist/preview-config.js','window.KOMSCO_PREVIEW = true;\n');
// A harmless script stub: no player is loaded for the read-only static preview.
await mkdir('dist/vendor',{recursive:true});
await writeFile('dist/vendor/livekit.js','/* Static preview: no SFU. */');
await writeFile('dist/vendor/hls.min.js','/* Static preview: no media engine. */\n');
await writeFile('dist/_headers','/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n  X-Frame-Options: DENY\n  Content-Security-Policy: default-src \'self\'; script-src \'self\'; style-src \'self\'; img-src \'self\' data:; media-src \'self\'; connect-src \'self\'; frame-ancestors \'none\'; base-uri \'none\'\n');
