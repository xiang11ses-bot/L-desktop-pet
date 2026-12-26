
/* L · Pocket Companion — Service Worker（离线优先 · 安全更新）
 * 改了 sw.js 本身或想强制所有设备换新缓存时，把 VERSION 加 1 即可。
 * 发版四件套一起 bump：本文件 VERSION、index 的 L_SW_VER、meta l-version＋L_VERSION、index 尾部 L_MAIN_END 标记。 */
const VERSION='v169';
const SHELL_VER='20261226-77'; /* 與 index meta l-version 一起 bump；安裝時核對，CDN 還沒同步到新 index 就不把舊外殼裝成新版 */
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
async function fetchShellBuf(){const res=await fetch('./index.html?lfresh='+Date.now()+'-'+Math.random(),{cache:'no-store'});
if(!res.ok)throw new Error('shell HTTP '+res.status);const buf=await res.arrayBuffer();
if(!shellCompleteBuf(buf))throw new Error('index.html 不完整');return buf}
function shellResponse(buf){return new Response(buf,{headers:{'Content-Type':'text/html;charset=utf-8'}})}
const OFFLINE_HTML='<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>离线</title><body style="font-family:-apple-system,sans-serif;text-align:center;padding:40vh 24px 0;color:#555">您已离线，且没有缓存 APP；<br>请联网后重新打开 APP。</body>';

/* ---------- 安装：把新版本完整缓存好；失败则放弃本次更新，旧版本继续可用 ---------- */
self.addEventListener('install',event=>{
event.waitUntil((async()=>{
try{
const cache=await caches.open(CACHE);
const buf=await fetchShellBuf();
if(shellVerBuf(buf)!==SHELL_VER)throw new Error('CDN 外殼版本未同步，稍後重試安裝');
await cache.put('./index.html',shellResponse(buf));
/* 圖標/立繪不擋安裝，且優先從舊快取複製，不再每次更新把全部圖標重下載一遍跟外殼搶 4G */
(async()=>{try{const c=await caches.open(CACHE);
for(const f of CORE.slice(1).concat(ASSETS)){try{if(await c.match(f))continue;
const hit=await caches.match(f,{ignoreSearch:true});
if(hit)await c.put(f,hit);else await c.add(new Request(f,{cache:'reload'}))}catch(_){}}}catch(_){}})();
}catch(err){
try{await caches.delete(CACHE)}catch(_){}
throw err;
}
await self.skipWaiting();
})());
});

/* ---------- 激活：新版缓存就绪后才清理旧缓存 ---------- */
self.addEventListener('activate',event=>{
event.waitUntil((async()=>{
const keys=await caches.keys();
await Promise.all(keys.filter(k=>k.startsWith('l-companion-')&&!KEEP.includes(k)).map(k=>caches.delete(k)));
/* 清掉舊版誤快取的 sw.js 版本檢查回應（v16 病因：ignoreSearch 匹配到舊 sw.js） */
try{const rt=await caches.open(RUNTIME);const reqs=await rt.keys();
await Promise.all(reqs.filter(r=>{try{const u=new URL(r.url);return u.pathname.endsWith('/sw.js')||u.searchParams.has('__vcheck')}catch(_){return false}}).map(r=>rt.delete(r)))}catch(_){}
await self.clients.claim();
const notify=async()=>{const cs=await self.clients.matchAll({type:'window',includeUncontrolled:true});
cs.forEach(c=>c.postMessage({type:'SW_UPDATED',version:VERSION}))};
await notify();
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
const cached=await caches.match('./index.html');
if(navUrl.searchParams.has('lfresh')){
 /* 只有手動「点这里更新」才走這條硬抓；自動更新刷新不帶 lfresh，直接用已下載好的新外殼 */
 try{const buf=await fetchShellBuf();const v=shellVerBuf(buf);
 if(v&&verCmpSw(v,SHELL_VER)>=0){const cache=await caches.open(CACHE);
 await cache.put('./index.html',shellResponse(buf));return shellResponse(buf)}}catch(_){}
 if(cached)return cached;
}
if(cached)return cached; /* 入快取前已驗完整性，開站不再把 3.8MB 外殼整份讀出來驗一遍 */
try{const buf=await fetchShellBuf();const cache=await caches.open(CACHE);
await cache.put('./index.html',shellResponse(buf));return shellResponse(buf)}catch(_){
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

self.addEventListener('push',event=>{
 let d={};try{d=event.data?event.data.json():{}}catch(_){d={title:'私屿',body:event.data?event.data.text():''}}
 const data=d.data||{};
 event.waitUntil(self.registration.showNotification(d.title||'私屿',{body:d.body||'',icon:'./avatar.png',badge:'./avatar.png',tag:d.tag||'sy-push',requireInteraction:!!d.requireInteraction,renotify:true,vibrate:[400,250,400],data:{...data,url:data.url||'./'}}));
});
self.addEventListener('pushsubscriptionchange',event=>{
 event.waitUntil((async()=>{try{const key=event.oldSubscription&&event.oldSubscription.options.applicationServerKey;if(key)await self.registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key})}catch(_){}})());
});
