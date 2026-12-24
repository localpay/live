'use strict';
(()=>{
 const el=id=>document.getElementById(id),lobby=el('lobby'),dialog=el('home-menu'),video=el('guide-video'),placeholder=el('guide-placeholder');
 let checked=false;
 function showGuide(){video.hidden=false;placeholder.hidden=true}
 function hideGuide(){video.hidden=true;placeholder.hidden=false}
 // The movie is optional. Verify actual media instead of treating a Pages HTML fallback as video.
 async function loadGuide(){
  if(checked||lobby.hidden)return;checked=true;
  try{const url=new URL(video.dataset.src,location.origin);if(url.origin!==location.origin)return;
   const res=await fetch(url,{method:'HEAD',cache:'no-cache'});
   const type=(res.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
   if(res.ok&&(type==='video/mp4'||type==='application/octet-stream'))video.src=url.pathname;
  }catch{hideGuide()}
 }
 video.addEventListener('loadedmetadata',showGuide);video.addEventListener('error',hideGuide);
 function syncHome(){if(lobby.hidden){video.pause();if(dialog.open)dialog.close()}else loadGuide()}
 new MutationObserver(syncHome).observe(lobby,{attributes:true,attributeFilter:['hidden']});
 syncHome();
 function syncTheme(){el('home-dark').setAttribute('aria-checked',String(document.documentElement.dataset.theme==='dark'))}
 new MutationObserver(syncTheme).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});syncTheme();
 function openMenu(kind,title){
  if(lobby.hidden)return;el('home-menu-title').textContent=title;
  for(const key of ['collab','history','settings'])el('home-menu-'+key).hidden=key!==kind;
  if(!dialog.open)dialog.showModal();
 }
 function closeMenu(){if(dialog.open)dialog.close()}
 el('home-menu-close').onclick=closeMenu;
 el('nav-create').onclick=()=>el('create').click();el('nav-join').onclick=()=>el('join').click();
 el('home-collab').onclick=el('nav-collab').onclick=()=>openMenu('collab','협업 멀티플레이');
 el('nav-history').onclick=()=>openMenu('history','나의 회의');
 el('nav-settings').onclick=()=>openMenu('settings','설정');
 el('collab-start').onclick=()=>{closeMenu();window.KLivePrejoin.open(true,{title:'협업 회의'})};
 el('collab-join').onclick=()=>{closeMenu();el('join').click()};
 for(const id of ['plans-personal','plans-scheduled','plans-history']){const button=el(id),action=button.onclick;button.onclick=()=>{closeMenu();action?.call(button)}}
 el('home-dark').onclick=()=>{el('theme').click();syncTheme()};
 const diagnose=el('diagnose'),action=diagnose.onclick;diagnose.onclick=async()=>{closeMenu();await action?.call(diagnose);el('error').scrollIntoView({block:'nearest'})};
})();
