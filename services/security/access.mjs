import {createPublicKey,verify} from 'node:crypto';
// Only fixed, administrator configured Cloudflare team origin. No token-supplied URLs.
export function accessVerifier({team,audience,fetchKeys=async url=>{
 const r=await fetch(url,{signal:AbortSignal.timeout(5000),redirect:'error'});if(!r.ok)throw Error('JWKS');return r.json();
 },now=()=>Date.now()}){
 if(!/^[a-z0-9][a-z0-9-]{0,62}$/.test(team)||typeof audience!=='string'||!audience||audience.length>256)throw Error('Invalid Cloudflare Access settings');
 const issuer='https://'+team+'.cloudflareaccess.com';let keys=[],updated=0,pending=null;
 async function refresh(){if(!pending)pending=(async()=>{const j=await fetchKeys(issuer+'/cdn-cgi/access/certs');if(!Array.isArray(j.keys)||j.keys.length>50)throw Error('keys');keys=j.keys.filter(k=>k.kty==='RSA');updated=now();})().finally(()=>pending=null);return pending}
 return async token=>{
  try{
   if(typeof token!=='string'||token.length>16384)return null;
   const parts=token.split('.');if(parts.length!==3||parts.some(p=>!p||!/^[A-Za-z0-9_-]+$/.test(p)))return null;
   const [a,b,c]=parts,h=JSON.parse(Buffer.from(a,'base64url')),p=JSON.parse(Buffer.from(b,'base64url'));const time=Math.floor(now()/1000);
   if(h.alg!=='RS256'||typeof h.kid!=='string'||p.iss!==issuer||!Array.isArray(p.aud)||!p.aud.includes(audience)||!Number.isFinite(p.exp)||p.exp<=time||!Number.isFinite(p.iat)||p.iat>time+30||(p.nbf!==undefined&&(!Number.isFinite(p.nbf)||p.nbf>time))||typeof p.email!=='string'||!p.email.includes('@')||typeof p.sub!=='string'||!p.sub)return null;
   if(!updated||now()-updated>300000)await refresh();
   let jwk=keys.find(k=>k.kid===h.kid);
   if(!jwk&&now()-updated>15000){await refresh();jwk=keys.find(k=>k.kid===h.kid);}
   if(!jwk||!verify('RSA-SHA256',Buffer.from(a+'.'+b),createPublicKey({key:jwk,format:'jwk'}),Buffer.from(c,'base64url')))return null;
   return {email:p.email.toLowerCase(),sub:p.sub,expires:p.exp};
  }catch{return null}
 };
}
