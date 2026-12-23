import {existsSync,writeFileSync} from 'node:fs';
import {randomBytes,randomInt} from 'node:crypto';
const number=()=>String(randomInt(10000000,100000000));
const gen=()=>randomBytes(24).toString('hex');
const args=process.argv.slice(2);
if(args.includes('--local')) {
  if(existsSync('.env.local')) throw Error('.env.local exists; not overwritten');
  writeFileSync('.env.local',`ADMIN_LOGIN_NUMBER=${number()}\nADMIN_PASSWORD=${gen()}\nVIEWER_PASSWORD=${gen()}\nENGINE_SECRET=${gen()}\nENABLE_TEST_PATTERN=true\nBIND_HOST=127.0.0.1\nPORT=8080\nAUTH_BIND=127.0.0.1\nAUTH_PORT=9001\nMEDIAMTX_API=http://127.0.0.1:9997\nRTSP_BASE=rtsp://127.0.0.1:8554\nDATA_DIR=./data\n`,{mode:0o600,flag:'wx'});
  console.log('Created .env.local (private). Start: node --env-file=.env.local apps/api/server.mjs');
} else {
  if(existsSync('.env')) throw Error('.env already exists; not overwritten');
  writeFileSync('.env',`ADMIN_LOGIN_NUMBER=${number()}\nADMIN_PASSWORD=${gen()}\nVIEWER_PASSWORD=${gen()}\nENGINE_SECRET=${gen()}\nENABLE_TEST_PATTERN=true\nWEB_BIND=127.0.0.1\nWEB_PORT=8080\nRTMP_BIND=127.0.0.1\nRTMP_PORT=1935\nSECURE_COOKIE=false\nMIN_FREE_MB=256\n`,{mode:0o600,flag:'wx'});
  console.log('Created .env (private). Start: docker compose up -d --build');
}
