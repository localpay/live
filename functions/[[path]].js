// Cloudflare Pages Function. Never put origin credentials into public JS or build output.
export async function onRequest({request,env,next}){
 const url=new URL(request.url),path=url.pathname;

 const fail=(status,error)=>new Response(JSON.stringify({error}),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
 if(path==='/meeting/health'||path==='/meeting/ws'||/^\/meeting\/api\/[a-z_]+$/.test(path)){
  const host=env.KLIVE_PUBLIC_HOST||'k-live.pages.dev';
  if(url.protocol!=='https:'||url.host!==host)return fail(403,'승인된 K-LIVE 주소에서 접속하세요.');
  const origin=request.headers.get('Origin');
  if((request.method==='POST'||path==='/meeting/ws')&&origin!==url.origin)return fail(403,'동일 출처 요청 필요');
  if(!env.KLIVE_MEETING)return fail(503,'Cloudflare Pages에 KLIVE_MEETING 서비스 바인딩을 설정하세요.');
  try{return await env.KLIVE_MEETING.fetch(request)}catch{return fail(502,'회의 Worker 연결 실패');}
 }
 if(!/^\/(api|media|recordings)\//.test(path))return next();
 if(!['GET','HEAD','POST'].includes(request.method))return fail(405,'지원하지 않는 요청');
 const host=env.KLIVE_PUBLIC_HOST||'k-live.pages.dev';
 if(url.protocol!=='https:'||url.host!==host)return fail(403,'승인된 K-LIVE 주소에서 접속하세요.');
 if(request.method==='POST'&&(request.headers.get('Origin')!==url.origin||request.headers.get('X-Komsco-Request')!=='1'))return fail(403,'동일 출처 요청 필요');
 let origin;try{origin=new URL(env.KLIVE_ORIGIN);if(origin.protocol!=='https:'||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash||origin.host===url.host)throw Error()}catch{return fail(503,'회의 서버 주소 미설정')};
 if(!env.KLIVE_GATEWAY_SECRET||env.KLIVE_GATEWAY_SECRET.length<32||!env.CF_ACCESS_CLIENT_ID||!env.CF_ACCESS_CLIENT_SECRET)return fail(503,'승인된 서버 연결 미설정');
 const ip=request.headers.get('CF-Connecting-IP');if(!ip)return fail(403,'클라이언트 확인 실패');
 const h=new Headers();for(const name of ['Cookie','Content-Type','Range','X-Komsco-Request']){const v=request.headers.get(name);if(v)h.set(name,v)}
 h.set('X-KLive-Gateway',env.KLIVE_GATEWAY_SECRET);h.set('X-KLive-Client-IP',ip);h.set('CF-Access-Client-Id',env.CF_ACCESS_CLIENT_ID);h.set('CF-Access-Client-Secret',env.CF_ACCESS_CLIENT_SECRET);
 // Only a fixed, configured upstream. No redirects, URL supplied by user, or forwarded identity headers.
 const upstream=new URL(origin.origin);upstream.pathname=path;upstream.search=url.search;
 try{const r=await fetch(upstream,{method:request.method,headers:h,body:request.method==='POST'?request.body:undefined,redirect:'manual',cf:{cacheTtl:0,cacheEverything:false}});
  if(r.status>=300&&r.status<400)return fail(502,'원본 서버 접근 정책을 확인하세요.');
  const out=new Headers();for(const name of ['Content-Type','Content-Length','Content-Range','Accept-Ranges','Content-Disposition','Set-Cookie']){const v=r.headers.get(name);if(v)out.set(name,v)}
  out.set('Cache-Control','private, no-store');out.set('X-Content-Type-Options','nosniff');return new Response(r.body,{status:r.status,headers:out});
 }catch{return fail(502,'회의 서버에 연결할 수 없습니다.')}
}
