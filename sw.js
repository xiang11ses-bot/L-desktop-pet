
/* L · Pocket Companion — Service Worker（离线优先 · 安全更新）
 * 改了 sw.js 本身或想强制所有设备换新缓存时，把 VERSION 加 1 即可。
 * 发版四件套一起 bump：本文件 VERSION、index 的 L_SW_VER、meta l-version＋L_VERSION、index 尾部 L_MAIN_END 标记。 */
const VERSION='v231';
const SHELL_VER='20261226-139';
const BAD_SHELLS=['20261226-87'];
const STUCK_VER='20261226-138'; /* <=138 鎖屏卡住更新套不上,導航救援直拉新殼 */ /* -87 開站即無限遞迴崩潰，絕不再餵給頁面，走救援頁直拉新殼 */ /* 與 index meta l-version 一起 bump；安裝時核對，CDN 還沒同步到新 index 就不把舊外殼裝成新版 */
const CACHE='l-companion-'+VERSION;          // 程序外壳（随版本更换）
const RUNTIME='l-companion-runtime';         // 运行时资源（图片、字体等，跨版本保留）
const KEEP=[CACHE,RUNTIME];
const RUNTIME_MAX=150;                       // 运行时缓存最多条数，防止撑爆 iPhone 存储
const CORE=['./index.html','./manifest.json','./idle.png','./avatar.png'];
/* 页面里实际使用的是带 ?v=9 的地址，且表情立绘会随机切换：一并预缓存，首次联网后断网也能完整显示 */
const MOODS=['idle','happy','cute','shy','smile','worry','okfine','eyes_closed','side','cry'];
const ASSETS=['avatar','cute'].concat(MOODS).map(n=>'./'+n+'.png?v=9').concat(['./avatar.png','./cute.png']);
const FONT_HOSTS=['fonts.googleapis.com','fonts.gstatic.com'];
/* 同源下的 AI / 接口路径：永远不缓存、不拦截，避免旧缓存伪装成功 */
const NO_CACHE=/^\/(api|v1|ai|chat|completions?)(\/|$)/i;
/* 完整性校验：截断的 index.html 绝不写进缓存（旧缓存继续可用） */
function shellHeadTail(buf){const dec=new TextDecoder();const head=dec.decode(buf.slice(0,8192));
const tail=dec.decode(buf.slice(Math.max(0,buf.byteLength-1048576)));return{head,tail}}
function shellCompleteBuf(buf){if(!buf||buf.byteLength<500000)return false;const{head,tail}=shellHeadTail(buf);
return head.includes('L · Pocket Companion')||tail.includes('L_MAIN_END_')?(/L_MAIN_END_\d{8}/.test(tail)&&/<\/html>\s*$/.test(tail.trimEnd())):false}
function shellVerBuf(buf){try{const{head}=shellHeadTail(buf);const m=head.match(/l-version" content="([\d-]+)"/);return m?m[1]:null}catch(_){return null}}
function verCmpSw(a,b){const pa=String(a).split('-'),pb=String(b).split('-');
return pa[0]!==pb[0]?(pa[0]>pb[0]?1:-1):(Number(pa[1]||0)-Number(pb[1]||0))}
let __shellP=null;
function fetchShellBuf(){if(!__shellP){__shellP=(async()=>{
/* -115: 停滯逾時串流下載。舊版 arrayBuffer 總量等，慢網路卡住導航不放行、更新沒反應。 */
const ctl=(()=>{try{return new AbortController()}catch(_){return null}})();
let stall=null;const arm=()=>{if(stall)clearTimeout(stall);stall=setTimeout(()=>{try{ctl&&ctl.abort()}catch(_){}},20000)};
try{arm();const res=await fetch('./index.html?lfresh='+Date.now()+'-'+Math.random(),{cache:'no-store',signal:ctl?ctl.signal:undefined});
if(!res.ok)throw new Error('shell HTTP '+res.status);
let buf;
if(res.body&&res.body.getReader){const rd=res.body.getReader(),parts=[];let total=0;
for(;;){const x=await rd.read();if(x.done)break;arm();parts.push(x.value);total+=x.value.length}
buf=new Uint8Array(total);let off=0;for(const p of parts){buf.set(p,off);off+=p.length}buf=buf.buffer;
}else buf=await res.arrayBuffer();
if(!shellCompleteBuf(buf))throw new Error('index.html 不完整');return buf}
finally{if(stall)clearTimeout(stall)}
})().finally(()=>{__shellP=null})}return __shellP}
async function cacheShellBuf(buf,v){const cache=await caches.open(CACHE);
await cache.put('./index.html',shellResponse(buf));
try{await cache.put('./__l_shell_ver',new Response(JSON.stringify({ver:v,ok:1})))}catch(_){}
try{const keys=await caches.keys();
await Promise.all(keys.filter(k=>k.startsWith('l-companion-')&&!KEEP.includes(k)).map(k=>caches.delete(k)))}catch(_){}}
async function cachedShellInfo(){
 /* -115: 所有外殼快取取實測版本最高者。舊版只認自己快取，新殼在別的快取也被舊殼蓋住、更新循環。 */
 try{const keys=await caches.keys();let best=null;
  for(const k of keys){if(!k.startsWith('l-companion-')||k.endsWith('-runtime'))continue;
   const c=await caches.open(k);const hit=await c.match('./index.html');if(!hit)continue;
   let v=null;try{const buf=await hit.clone().arrayBuffer();v=shellVerBuf(buf)}catch(_){}
   if(!v){try{const m=await c.match('./__l_shell_ver');if(m){const j=JSON.parse(await m.text());if(j&&j.ok)v=j.ver}}catch(_){}}
   if(v&&(!best||verCmpSw(v,best.ver)>0))best={res:hit,ver:v,own:k===CACHE,cache:c}}
  if(best){try{await best.cache.put('./__l_shell_ver',new Response(JSON.stringify({ver:best.ver,ok:1})))}catch(_){}
   return{res:best.res,ver:best.ver,own:best.own}}}catch(_){}
 return null}
async function autoUpd153(){try{const c=await caches.open('sy-update-pref153');const r=await c.match('./__auto_update');if(!r)return true;return (await r.text())!=='0'}catch(_){return true}}
async function ensureShell(){try{const info=await cachedShellInfo();
if(info&&info.ver&&verCmpSw(info.ver,STUCK_VER)>0&&!BAD_SHELLS.includes(info.ver)&&!(await autoUpd153()))return; /* -153 關自動更新：不背景換殼，壞殼救援除外 */
 if(info&&info.ver&&verCmpSw(info.ver,SHELL_VER)>=0)return;
 const buf=await fetchShellBuf();const v=shellVerBuf(buf);
 if(!v||verCmpSw(v,SHELL_VER)<0)return; /* Pages 未同步就等下次；比自己新也收，不卡等號 */
 try{await cacheShellBuf(buf,v)}catch(_){/* 存儲滿寫不進也導航,救援頁直拉進站 */}
 const cs=await self.clients.matchAll({type:'window',includeUncontrolled:true});
 cs.forEach(c=>c.postMessage({type:'SW_UPDATED',version:VERSION}));
 if(info&&(BAD_SHELLS.includes(info.ver)||verCmpSw(info.ver,STUCK_VER)<=0)){for(const c of cs){try{await c.navigate(c.url)}catch(_){}}}
}catch(_){}}
function shellResponse(buf){return new Response(buf,{headers:{'Content-Type':'text/html;charset=utf-8'}})}
const OFFLINE_HTML='<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>离线</title><body style="font-family:-apple-system,sans-serif;text-align:center;padding:40vh 24px 0;color:#555">您已离线，且没有缓存 APP；<br>请联网后重新打开 APP。</body>';
const RESCUE_HTML='<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>载入中</title><body style="font-family:-apple-system,sans-serif;text-align:center;padding:34vh 24px 0;color:#555;background:#f6f7f9"><div id="m">正在载入新版…<br><span style="font-size:13px;color:#999">资料都在，不要清除网站数据。</span></div><script>var RUN=0;function ok(t){return t&&t.length>500000&&t.indexOf("mainApp")>0&&t.indexOf("__appReady")>0}function enter(t){if(t.indexOf("<base")<0)t=t.replace(/<head[^>]*>/i,"$&<base href=\""+location.origin+location.pathname.replace(/[^/]*$/,"")+"\">");document.open();document.write(t);document.close()}function go(){var m=document.getElementById("m"),run=++RUN,tries=0;function attempt(){if(run!==RUN)return;if(++tries>6){m.innerHTML="载入还没成功，网络可能不稳。<br><span style=\"font-size:13px;color:#999\">资料都在，不要清除网站数据。</span><br><br><a href=\"?__syold160=1\" style=\"font-size:14px;color:#555\">先进入旧版</a><br><br><button onclick=\"go()\" style=\"font-size:15px;padding:10px 26px;border-radius:20px;border:0;background:#555;color:#fff\">重新载入</button>";return}m.innerHTML="正在载入新版…"+(tries>1?"（第 "+tries+" 次）":"")+"<br><span style=\"font-size:13px;color:#999\">资料都在，不要清除网站数据。</span>";fetch("./index.html?__lrescue="+Date.now(),{cache:"no-store"}).then(function(r){if(!r.ok)throw 0;return r.text()}).then(function(t){if(run!==RUN)return;if(!ok(t))throw 0;enter(t)}).catch(function(){if(run===RUN)setTimeout(attempt,1500)})}attempt()}go();<\/script></body>';
function rescueRes(){return new Response(RESCUE_HTML,{status:200,headers:{'Content-Type':'text/html;charset=utf-8'}})}

/* ---------- 安装：把新版本完整缓存好；失败则放弃本次更新，旧版本继续可用 ---------- */
self.addEventListener('install',event=>{
/* 救殼：立刻激活。舊版 install 要先下完 4.7MB 外殼才 skipWaiting，
   崩潰版頁面 1 秒多就被系統殺掉，安裝永遠完不成、新 SW 永遠接管不了。
   外殼改走激活後背景 ensureShell + 導航救援頁，絕不拿激活等下載。 */
event.waitUntil(self.skipWaiting());
});

/* ---------- 激活：新版缓存就绪后才清理旧缓存 ---------- */
self.addEventListener('activate',event=>{
event.waitUntil((async()=>{
/* 舊快取等新殼寫入後才清（cacheShellBuf），激活當下不清，避免沒殼可用 */
/* 清掉舊版誤快取的 sw.js 版本檢查回應（v16 病因：ignoreSearch 匹配到舊 sw.js） */
try{const rt=await caches.open(RUNTIME);const reqs=await rt.keys();
await Promise.all(reqs.filter(r=>{try{const u=new URL(r.url);return u.pathname.endsWith('/sw.js')||u.searchParams.has('__vcheck')}catch(_){return false}}).map(r=>rt.delete(r)))}catch(_){}
await self.clients.claim();
const notify=async()=>{const cs=await self.clients.matchAll({type:'window',includeUncontrolled:true});
cs.forEach(c=>c.postMessage({type:'SW_UPDATED',version:VERSION}))};
await notify();
ensureShell(); /* 背景下新殼，不擋激活 */
})());
});

/* ---------- 页面消息：SKIP_WAITING 立即启用新版 / GET_VERSION 查询版本 ---------- */
self.addEventListener('message',event=>{
const d=event.data||{};
if(d.type==='SKIP_WAITING')self.skipWaiting();
if(d.type==='GET_VERSION'&&event.source)event.source.postMessage({type:'SW_VERSION',version:VERSION});
});

/* ---------- 请求拦截 ---------- */
self.addEventListener('fetch',event=>{
const req=event.request;
if(req.method!=='GET')return;                       // POST（AI 请求等）一律放行
if(req.headers.has('range'))return;                 // 音视频分段请求交给浏览器
const url=new URL(req.url);
const sameOrigin=url.origin===self.location.origin;
if(sameOrigin&&url.searchParams.has('__lrescue')){event.respondWith((async()=>{try{const buf=await fetchShellBuf();const v=shellVerBuf(buf);
if(!v||BAD_SHELLS.includes(v))return new Response('',{status:503,statusText:'Rescue pending'});
event.waitUntil(cacheShellBuf(buf,v));return shellResponse(buf)}catch(_){return new Response('',{status:503,statusText:'Rescue pending'})}})());return}
if(sameOrigin&&(url.pathname.endsWith('/sw.js')||url.searchParams.has('__vcheck')))return; /* 版本檢查直通網路，絕不攔截/快取 */
if(!sameOrigin&&!FONT_HOSTS.includes(url.hostname))return;   // 其他跨域（含 AI 服务）不拦截
if(sameOrigin&&NO_CACHE.test(url.pathname))return;           // 同源接口不缓存
if(req.mode==='navigate'){event.respondWith(handleNavigate(event));return}
event.respondWith(handleAsset(event,req,sameOrigin));
});

const isCore=url=>CORE.concat(ASSETS).some(f=>new URL(f,self.location).href===url)||url===new URL('./',self.location).href;

/* 打开页面：外壳优先读缓存，同时后台检查更新 */
async function handleNavigate(event){
const navUrl=new URL(event.request.url);
const info=await cachedShellInfo();
if(info&&(BAD_SHELLS.includes(info.ver)||(verCmpSw(info.ver,STUCK_VER)<=0&&!navUrl.searchParams.has('__syold160')))){event.waitUntil(ensureShell());return rescueRes()}
if(navUrl.searchParams.has('lfresh')){
 try{const buf=await fetchShellBuf();const v=shellVerBuf(buf);
 if(v&&!BAD_SHELLS.includes(v)&&verCmpSw(v,SHELL_VER)>=0){await cacheShellBuf(buf,v);return shellResponse(buf)}}catch(_){}
 if(info)return info.res;
 return rescueRes();
}
if(info){event.waitUntil(ensureShell());return info.res}
try{const buf=await fetchShellBuf();const v=shellVerBuf(buf);
if(!v||BAD_SHELLS.includes(v))return rescueRes();
await cacheShellBuf(buf,v);return shellResponse(buf)}catch(_){
return new Response(OFFLINE_HTML,{status:200,headers:{'Content-Type':'text/html;charset=utf-8'}})}
}

/* 其他资源：优先缓存，同时后台刷新（stale-while-revalidate） */
async function handleAsset(event,req,sameOrigin){
const cached=(await caches.match(req))||(sameOrigin&&/\.png$/i.test(new URL(req.url).pathname)?await caches.match(req,{ignoreSearch:true}):undefined);   // 仅立绘图片可忽略版本参数；sw.js/其他一律精確匹配，避免讀到舊版
if(cached)return cached; /* 快取優先且不背景重抓：每次開站重抓全部圖標/字體正是鎖屏卡的原因之一；資源帶版本號、隨 SW 版換快取 */
const fetching=fetch(req,{cache:'no-cache'}).then(async res=>{
if(res&&(res.status===200||res.type==='opaque')){
const name=sameOrigin&&isCore(req.url)?CACHE:RUNTIME;
try{
const cache=await caches.open(name);
await cache.put(req,res.clone());
if(name===RUNTIME)trimRuntime(cache);
}catch(_){/* 存储空间不足时忽略，不影响正常显示 */}
}
return res;
}).catch(()=>null);
const res=await fetching;
return res||new Response('',{status:504,statusText:'Offline'});
}

async function trimRuntime(cache){
try{
const keys=await cache.keys();
for(let i=0;i<keys.length-RUNTIME_MAX;i++)await cache.delete(keys[i]);
}catch(_){}
}

self.addEventListener('notificationclick',event=>{
event.notification.close();
const d=event.notification.data||{};
event.waitUntil((async()=>{
const cs=await self.clients.matchAll({type:'window',includeUncontrolled:true});
for(const c of cs){try{await c.focus();if(d.push)c.postMessage({type:'SY_PUSH_OPEN',url:d.url});else if(d.call)c.postMessage({type:'SY_CALL_CLICK',callId:d.callId});return}catch(_){}}
await self.clients.openWindow(d.url||'./');
})());
});

/* 通話中不再來電通知:頁面把忙線狀態寫進 Cache + postMessage,SW 推播先查 */
let syCallBusy141=false;
self.addEventListener('message',event=>{
 const d=event.data||{};
 if(d.type==='SY_CALL_BUSY')syCallBusy141=!!d.busy;
});
async function syCallBusyCheck141(){
 if(syCallBusy141)return true;
 try{
  const c=await caches.open('sy-call-state');
  const r=await c.match('./__sy_call_busy');
  if(r&&(await r.text())==='1')return true;
 }catch(_){}
 return false;
}
self.addEventListener('push',event=>{
 let d={};try{d=event.data?event.data.json():{}}catch(_){d={title:'私屿',body:event.data?event.data.text():''}}
 const data=d.data||{};
 const isCall=!!data.call||String(d.tag||'').indexOf('incoming-call')>=0
  ||String(d.title||'').indexOf('来电')>=0||String(d.body||'').indexOf('正在呼叫')>=0;
 event.waitUntil((async()=>{
  if(isCall&&await syCallBusyCheck141())return; /* 通話中:不發來電通知 */
  await self.registration.showNotification(d.title||'私屿',{body:d.body||'',icon:'./avatar.png',badge:'./avatar.png',tag:d.tag||'sy-push',requireInteraction:!!d.requireInteraction,renotify:true,vibrate:[400,250,400],data:{...data,url:data.url||'./'}});
 })());
});
self.addEventListener('pushsubscriptionchange',event=>{
 event.waitUntil((async()=>{try{const key=event.oldSubscription&&event.oldSubscription.options.applicationServerKey;if(key)await self.registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key})}catch(_){}})());
});
