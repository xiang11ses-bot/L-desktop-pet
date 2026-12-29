/* L · Pocket Companion Service Worker v309 — 簡化版
 * 原則:有快取殼立刻進站(絕不等網路),新版背景下好下次換;
 * 殼完整性驗證後才寫快取;換殼前備份上一版;壞版 -87 永不餵;
 * assets/(塔羅拆檔)進 runtime 快取跨版保留,離線照用;
 * Web Push(自用推播)照舊。 */
const VERSION='v309';
const SHELL_VER='20261226-217';
const BAD_SHELLS=['20261226-87'];
const CACHE='l-companion-'+VERSION;
const RUNTIME='l-companion-runtime';
const PREV='l-companion-prev199';
const ENTERED='sy-entered218';
const KEEP=[CACHE,RUNTIME,PREV,ENTERED];
const RUNTIME_MAX=150;
const FONT_HOSTS=['fonts.googleapis.com','fonts.gstatic.com'];
const NO_CACHE=/^\/(api|v1|ai|chat|completions?)(\/|$)/i;

const race=(p,ms,fb)=>Promise.race([Promise.resolve(p).catch(()=>fb),
  new Promise(r=>setTimeout(()=>r(fb),ms))]);
function shellComplete(t){return typeof t==='string'&&t.length>500000
  &&t.includes('id="mainApp"')&&/L_MAIN_END_\d{8}/.test(t)
  &&/<\/html>\s*$/.test(t)}
function shellVer(t){
  const m=/l-version" content="([\d-]+)"/.exec(t||'')
    ||/L_VERSION='([\d-]+)'/.exec(t||'');
  return m?m[1]:null;
}
function verCmp(a,b){
  const pa=String(a).split('-'),pb=String(b).split('-');
  return pa[0]!==pb[0]?(pa[0]>pb[0]?1:-1)
    :(Number(pa[1]||0)-Number(pb[1]||0));
}
const OFFLINE_HTML='<!doctype html><meta charset="utf-8">'
  +'<meta name="viewport" content="width=device-width,initial-scale=1"><title>载入中</title>'
  +'<body style="font-family:-apple-system,sans-serif;text-align:center;padding:34vh 24px 0;'
  +'color:#fff;background:#2e2547">正在载入…<br>'
  +'<span style="font-size:13px;color:#8a81a3">资料都在，不要清除网站数据。</span>'
  +'<script>setTimeout(function(){location.replace(location.pathname+"?lfresh="+Date.now())},4000)<\/script></body>';
const offlineRes=()=>new Response(OFFLINE_HTML,
  {status:200,headers:{'Content-Type':'text/html;charset=utf-8'}});

/* 拉殼:停滯逾時(20秒沒數據才斷),驗完整+非壞版才收 */
async function fetchShell(){
  const ctl=(()=>{try{return new AbortController()}catch(_){return null}})();
  let stall=null;
  const arm=()=>{if(stall)clearTimeout(stall);
    stall=setTimeout(()=>{try{ctl&&ctl.abort()}catch(_){}},20000)};
  try{
    arm();
    const res=await fetch('./index.html?lfresh='+Date.now(),
      {cache:'no-store',signal:ctl?ctl.signal:undefined});
    if(!res||!res.ok)return null;
    arm();
    let text='';
    if(res.body&&res.body.getReader&&typeof TextDecoder!=='undefined'){
      const rd=res.body.getReader(),dec=new TextDecoder(),parts=[];
      for(;;){const x=await rd.read();if(x.done)break;arm();
        parts.push(dec.decode(x.value,{stream:true}))}
      parts.push(dec.decode());text=parts.join('');
    }else text=await res.text();
    if(!shellComplete(text))return null;
    const ver=shellVer(text);
    if(!ver||BAD_SHELLS.includes(ver))return null;
    return{res:new Response(text,{status:200,
      headers:{'Content-Type':'text/html;charset=utf-8'}}),ver};
  }catch(_){return null}finally{if(stall)clearTimeout(stall)}
}
/* 快取殼:所有殼快取取實測版本最高者(只讀殼頭找版號,不整包讀) */
async function cachedShell(){
  try{
    const keys=await race(caches.keys(),2500,[]);
    let best=null;
    for(const k of keys){
      if(!k.startsWith('l-companion-')||k===RUNTIME)continue;
      const c=await race(caches.open(k),1500,null);
      const hit=c&&await race(c.match('./index.html'),1500,null);
      if(!hit)continue;
      let ver=null;
      try{
        const head=await hit.clone().blob()
          .then(b=>b.slice(0,16384).text());
        ver=shellVer(head);
      }catch(_){}
      if(!ver){
        try{
          const m=await c.match('./__l_shell_ver');
          if(m){const j=JSON.parse(await m.text());
            if(j&&j.ok)ver=j.ver}
        }catch(_){}
      }
      if(ver&&(!best||verCmp(ver,best.ver)>0))
        best={res:hit,ver,own:k===CACHE};
    }
    return best;
  }catch(_){return null}
}
async function cleanupOld(){
  try{
    const keys=await race(caches.keys(),3000,[]);
    await Promise.all(keys.filter(k=>k.startsWith('l-companion-')
      &&!KEEP.includes(k)).map(k=>race(caches.delete(k),3000,null)));
  }catch(_){}
}
async function cacheShell(got,prev){
  try{
    if(prev&&prev.ver&&prev.ver!==got.ver){ /* 換殼前備份上一版 */
      const pc=await caches.open(PREV);
      await pc.put('./index.html',prev.res.clone());
      await pc.put('./__l_shell_ver',
        new Response(JSON.stringify({ver:prev.ver,ok:1})));
    }
  }catch(_){}
  try{
    const cache=await caches.open(CACHE);
    await cache.put('./index.html',got.res.clone());
    await cache.put('./__l_shell_ver',
      new Response(JSON.stringify({ver:got.ver,ok:1})));
    await cleanupOld();
    return true;
  }catch(_){return false}
}
async function autoUpdateOn(){
  try{
    const c=await caches.open('sy-update-pref153');
    const r=await c.match('./__auto_update');
    return !r||(await r.text())!=='0';
  }catch(_){return true}
}

self.addEventListener('install',e=>{e.waitUntil(self.skipWaiting())});
self.addEventListener('activate',e=>{
  e.waitUntil((async()=>{
    await self.clients.claim();
    try{
      const cs=await self.clients.matchAll({type:'window'});
      cs.forEach(c=>c.postMessage({type:'SW_UPDATED',version:VERSION}));
    }catch(_){}
  })());
});
let callBusy=false;
self.addEventListener('message',e=>{
  const d=e.data||{};
  if(d.type==='SKIP_WAITING')self.skipWaiting();
  if(d.type==='GET_VERSION'&&e.source)
    e.source.postMessage({type:'SW_VERSION',version:VERSION});
  if(d.type==='SY_CALL_BUSY')callBusy=!!d.busy;
  if(d.type==='ENTERED205')e.waitUntil((async()=>{
    try{
      for(const n of[ENTERED,CACHE]){
        const c=await caches.open(n);
        await c.put('./__sy_entered205',
          new Response(String(d.at||Date.now())));
      }
    }catch(_){}
  })());
});

let lastCheck=0;
async function updateShell(cached){
  try{
    if(Date.now()-lastCheck<60000)return;
    lastCheck=Date.now();
    const bad=cached&&BAD_SHELLS.includes(cached.ver);
    if(cached&&!bad&&verCmp(cached.ver,SHELL_VER)>=0)return;
    if(cached&&!bad&&!(await autoUpdateOn()))return; /* 關自動更新不換殼,壞殼除外 */
    const got=await fetchShell();
    if(!got||verCmp(got.ver,SHELL_VER)<0)return; /* Pages未同步等下次 */
    if(cached&&verCmp(got.ver,cached.ver)<=0&&!bad)return;
    if(!await cacheShell(got,cached))return;
    const cs=await self.clients.matchAll(
      {type:'window',includeUncontrolled:true});
    cs.forEach(c=>c.postMessage({type:'SW_UPDATED',version:VERSION}));
  }catch(_){}
}
async function handleNavigate(event){
  const cached=await cachedShell();
  if(cached&&!BAD_SHELLS.includes(cached.ver)){
    event.waitUntil(updateShell(cached));
    return cached.res;
  }
  const got=await fetchShell();
  if(got&&verCmp(got.ver,SHELL_VER)>=0){
    event.waitUntil(cacheShell(got,cached));
    return got.res;
  }
  if(cached){event.waitUntil(updateShell(cached));return offlineRes()}
  return offlineRes();
}
/* 資產:快取優先;assets/ 拆檔進 runtime 跨版保留不淘汰 */
async function handleAsset(req){
  const cached=await race(caches.match(req),2500,null)
    ||(/\.png$/i.test(new URL(req.url).pathname)
      ?await race(caches.match(req,{ignoreSearch:true}),2500,null)
      :null);
  if(cached)return cached;
  try{
    const res=await fetch(req,{cache:'no-cache'});
    if(res&&(res.status===200||res.type==='opaque')){
      try{
        const cache=await caches.open(RUNTIME);
        await race(cache.put(req,res.clone()),5000,null);
        trimRuntime(cache);
      }catch(_){}
    }
    return res;
  }catch(_){
    return new Response('',{status:504,statusText:'Offline'});
  }
}
async function trimRuntime(cache){
  try{
    const keys=await cache.keys();
    const droppable=keys.filter(
      r=>!new URL(r.url).pathname.includes('/assets/'));
    for(let i=0;i<keys.length-RUNTIME_MAX&&i<droppable.length;i++)
      await cache.delete(droppable[i]);
  }catch(_){}
}

self.addEventListener('fetch',event=>{
  if(!self.caches||typeof fetch!=='function')return;
  const req=event.request;
  if(req.method!=='GET'||req.headers.has('range'))return;
  const url=new URL(req.url);
  const sameOrigin=url.origin===self.location.origin;
  if(!sameOrigin&&!FONT_HOSTS.includes(url.hostname))return;
  if(sameOrigin&&NO_CACHE.test(url.pathname))return;
  if(sameOrigin&&(/\/app\//.test(url.pathname)
    ||/\.(apk|zip)$/i.test(url.pathname)
    ||url.pathname.endsWith('/sw.js')
    ||url.pathname.endsWith('/version.json')))return;
  if(req.mode==='navigate'){
    event.respondWith(handleNavigate(event).catch(()=>offlineRes()));
    return;
  }
  event.respondWith(handleAsset(req)
    .catch(()=>new Response('',{status:504,statusText:'Offline'})));
});

/* ---------- Web Push(自用推播,照舊) ---------- */
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  const d=event.notification.data||{};
  event.waitUntil((async()=>{
    const cs=await self.clients.matchAll(
      {type:'window',includeUncontrolled:true});
    for(const c of cs){
      try{await c.focus();
        if(d.push)c.postMessage({type:'SY_PUSH_OPEN',url:d.url});
        else if(d.call)
          c.postMessage({type:'SY_CALL_CLICK',callId:d.callId});
        return}catch(_){}
    }
    await self.clients.openWindow(d.url||'./');
  })());
});
async function callBusyCheck(){
  if(callBusy)return true;
  try{
    const c=await caches.open('sy-call-state');
    const r=await c.match('./__sy_call_busy');
    if(r&&(await r.text())==='1')return true;
  }catch(_){}
  return false;
}
self.addEventListener('push',event=>{
  let d={};
  try{d=event.data?event.data.json():{}}
  catch(_){d={title:'L',body:event.data?event.data.text():''}}
  const data=d.data||{};
  const isCall=!!data.call
    ||String(d.tag||'').indexOf('incoming-call')>=0
    ||String(d.title||'').indexOf('来电')>=0
    ||String(d.body||'').indexOf('正在呼叫')>=0;
  event.waitUntil((async()=>{
    if(isCall&&await callBusyCheck())return; /* 通話中不發來電通知 */
    await self.registration.showNotification(d.title||'L',{
      body:d.body||'',icon:'./avatar.png',badge:'./avatar.png',
      tag:d.tag||'sy-push',requireInteraction:!!d.requireInteraction,
      renotify:true,vibrate:[400,250,400],
      data:{...data,url:data.url||'./'}});
  })());
});
self.addEventListener('pushsubscriptionchange',event=>{
  event.waitUntil((async()=>{
    try{
      const key=event.oldSubscription
        &&event.oldSubscription.options.applicationServerKey;
      if(key)await self.registration.pushManager.subscribe(
        {userVisibleOnly:true,applicationServerKey:key});
    }catch(_){}
  })());
});
