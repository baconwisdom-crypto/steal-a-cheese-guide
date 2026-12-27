/* Shared runtime. Site-specific values live in config/site.json monetization. */
(function (root) {
 'use strict';
 const sizes={banner728:[728,90],banner320:[320,50],rectangle:[300,250],rail:[160,600]};
 const timestamp=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(s)?Date.parse(s):NaN;
 function validate(c){
  if(!c)return;
  if(!['off','scheduled','on'].includes(c.mode))throw Error('Invalid monetization.mode');
  if(c.mode==='off')return;
  if(!Array.isArray(c.hosts)||!c.hosts.length||c.hosts.some(h=>typeof h!=='string'||!/^[a-z0-9.-]+$/.test(h)))throw Error('Exact production hosts required');
  if(c.mode==='scheduled'&&!Number.isFinite(timestamp(c.enableAt)))throw Error('enableAt requires an ISO timestamp with timezone');
  if(!c.units||!Object.keys(c.units).length)throw Error('At least one verified ad unit required');
  const keys=new Set();
  for(const [name,u] of Object.entries(c.units)){
   if(!sizes[name]&&name!=='native')throw Error('Unknown ad format: '+name);
   if(!u||!/^https:\/\/[^\s<>"']+$/.test(u.scriptUrl||''))throw Error('HTTPS scriptUrl required: '+name);
   if(name==='native'?!/^[a-zA-Z][\w-]*$/.test(u.containerId||''):!/^[a-f0-9]{32}$/i.test(u.key||''))throw Error('Invalid provider identifier: '+name);
   if(name!=='native'){
    const key=u.key.toLowerCase();
    if(keys.has(key))throw Error('Duplicate banner code: '+name);
    keys.add(key);
   }
  }
 }
 function eligible(c,host,now){try{validate(c)}catch{return false}return !!c&&c.mode!=='off'&&c.hosts.includes(host)&&(c.mode==='on'||now>=timestamp(c.enableAt))}
 function choose(c,slot,width,height,viewportWidth){
  let name;
  switch(slot){
   case 'topSticky': name=viewportWidth>=320 && width>=320 && 'banner320';break;
   case 'homeBanner':
   case 'articleBottom': name=width>=728 && 'banner728';break;
   case 'articleLeft': name=viewportWidth>=1280 && height>=700 && width>=160 && 'rail';break;
   case 'articleAfterAnswer': name='native';break;
   case 'homeSidebar':
   case 'articleMiddle': name=width>=300 && 'rectangle';break;
   default: return null;
  }
  return name&&c.units[name]?name:null;
 }
 function start(c,env=root){
  const doc=env.document;
  if(!c||c.mode==='off')return ()=>{};
  try{validate(c)}catch(e){env.console.error(e.message);return ()=>{}};
  if(env.location.protocol!=='https:'||!c.hosts.includes(env.location.hostname))return ()=>{};
  let stopped=false,timer,retry,serverTime=NaN,anchor=0;
  const clock=()=>serverTime+(env.performance.now()-anchor);
  // Keep existing desktop slots. The dedicated banner precedes the hero or guide tools.
  const main=doc.querySelector('main');
  const home=main?.querySelector('[data-live-ad="homeBanner"]');
  const article=main?.querySelector('[data-live-ad="articleMiddle"],[data-live-ad="articleBottom"],[data-live-ad="articleAfterAnswer"]');
  if(c.units.banner320 && (home||article) && !main.querySelector('[data-live-ad="topSticky"]')){
   const holder=doc.createElement('div'),unit=doc.createElement('div');
   holder.className='sticky-ad';
   unit.dataset.liveAd='topSticky';unit.hidden=true;
   unit.setAttribute('aria-label','Advertisement');holder.append(unit);
   const head=main.querySelector(':scope > .article-head,:scope > h1');
   if(!home&&head)head.after(holder);
   else (main.querySelector('.sidebar-content')||main).prepend(holder);
  }
  const slots=[...doc.querySelectorAll('[data-live-ad]')];
  function refresh(){
   if(stopped)return;
   const active=eligible(c,env.location.hostname,clock());
   const assigned=new Set();
   for(const el of slots){
    if(el.dataset.dismissed)continue;
    if(el.dataset.liveAd==='topSticky'){
     const header=doc.querySelector('.site-header,body > header');
     const offset=Math.ceil(header?.getBoundingClientRect().height||0)+4;
     if(el.parentElement.style.top!==offset+'px')el.parentElement.style.top=offset+'px';
    }
    // Hidden slots still obtain the available parent width, never force overflow.
    const parent=el.parentElement,style=env.getComputedStyle(parent);
    const width=el.dataset.liveAd==='articleLeft'&&env.innerWidth>=1280&&env.innerHeight>=700?160:parent.clientWidth-parseFloat(style.paddingLeft||0)-parseFloat(style.paddingRight||0);
    const fit=['articleMiddle','homeSidebar'].includes(el.dataset.liveAd)&&env.innerWidth>=300?Math.max(300,width):width;
    let format=active?choose(c,el.dataset.liveAd,fit,env.innerHeight,env.innerWidth):null;
    if(assigned.has(format))format=null;
    if(format)assigned.add(format);
    if((el.dataset.loadedFormat||null)===format&&el.hidden===!format)continue;
    el.replaceChildren();el.hidden=true;delete el.dataset.loadedFormat;
    if(!format)continue;
    const u=c.units[format];
    if(format==='native'){
     const container=doc.createElement('div');container.id=u.containerId;
     // A native container ID must be unique on a page.
     if(doc.getElementById(u.containerId))continue;
     const script=doc.createElement('script');script.async=true;script.src=u.scriptUrl;
     el.append(container,script);
    }else{
     const [w,h]=sizes[format],frame=doc.createElement('iframe');
     frame.title='Advertisement';frame.width=String(w);frame.height=String(h);frame.style.border='0';
     frame.setAttribute('scrolling','no');
     // Isolate each provider atOptions global and document.write from the article.
     const options=JSON.stringify({key:u.key,format:'iframe',width:w,height:h,params:{}}).replace(/</g,'\\u003c');
     frame.srcdoc='<!doctype html><html><head><base target="_blank"></head><body style="margin:0"><script>var atOptions='+options+';<\/script><script src="'+u.scriptUrl+'"><\/script></body></html>';
     el.append(frame);
    }
    el.hidden=false;el.dataset.loadedFormat=format;
    if(el.dataset.liveAd==='topSticky'){
     const close=doc.createElement('button');
     close.className='ad-close';close.type='button';close.textContent='×';
     close.setAttribute('aria-label','Close advertisement');
     close.onclick=()=>{el.dataset.dismissed='true';el.hidden=true;el.replaceChildren()};
     el.append(close);
    }
   }
   doc.querySelectorAll('.article-shell,.article-layout').forEach(shell=>shell.classList.toggle('live-ads',!!shell.querySelector('[data-live-ad="articleLeft"]:not([hidden])')));
   timer=env.setTimeout(refresh,1000);
  }
  async function sync(){
   try{
    const response=await env.fetch(env.location.href,{method:'HEAD',cache:'no-store',credentials:'omit',signal:env.AbortSignal.timeout(10000)});
    const date=Date.parse(response.headers.get('date')),age=Number(response.headers.get('age')||0);
    if(!response.ok||!Number.isFinite(date)||!Number.isFinite(age)||age<0)throw Error('Server clock unavailable');
    serverTime=date+age*1000;anchor=env.performance.now();
   }catch(e){env.console.warn('Ads remain closed until server time is available');
    if(!stopped){env.clearTimeout(retry);retry=env.setTimeout(sync,60000)}
   }
   if(!stopped){env.clearTimeout(timer);refresh()}
  }
  const onVisible=()=>{if(doc.visibilityState==='visible')sync()};
  doc.addEventListener('visibilitychange',onVisible);sync();
  return ()=>{stopped=true;env.clearTimeout(timer);env.clearTimeout(retry);doc.removeEventListener('visibilitychange',onVisible)};
 }
 const api={validate,timestamp,eligible,choose,start};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;
 else root.SiteAds=api;
})(typeof window==='undefined'?globalThis:window);
