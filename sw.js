
/* L · Pocket Companion — Service Worker（离线优先 · 安全更新）
 * 改了 sw.js 本身或想强制所有设备换新缓存时，把 VERSION 加 1 即可。
 * 发版四件套一起 bump：本文件 VERSION、index 的 L_SW_VER、meta l-version＋L_VERSION、index 尾部 L_MAIN_END 标记。 */
const VERSION='v108';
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
function shellComplete(t){return typeof t==='string'&&t.length>500000&&t.includes('L · Pocket Companion')&&/L_MAIN_END_\d{8}/.test(t)&&/<\/html>\s*$/.test(t)}
async function validShell(res){try{return shellComplete(await res.clone().text())}catch(_){return false}}
const OFFLINE_HTML='<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>离线</title><body style="font-family:-apple-system,sans-serif;text-align:center;padding:40vh 24px 0;color:#555">您已离线，且没有缓存 APP；<br>请联网后重新打开 APP。</body>';

/* ---------- 安装：把新版本完整缓存好；失败则放弃本次更新，旧版本继续可用 ---------- */
self.addEventListener('install',event=>{
event.waitUntil((async()=>{
try{
const cache=await caches.open(CACHE);
const res=await fetch('./index.html?lfresh='+Date.now()+'-'+Math.random(),{cache:'no-store'});
if(!res.ok||!(await validShell(res)))throw new Error('index.html 预缓存不完整，放弃本次更新');
await cache.put('./index.html',res.clone());
await cache.put('./',res);
/* 圖標/立繪不擋安裝：逐個抓完才 skipWaiting 會讓更新在 4G 上拖很久、頁面先刷回舊版。
   外殼就緒立刻接管，資源背景補（失敗也沒關係，運行時快取會填） */
(async()=>{try{const c=await caches.open(CACHE);
for(const f of CORE.slice(1).concat(ASSETS)){try{if(!(await c.match(f)))await c.add(new Request(f,{cache:'reload'}))}catch(_){}}}catch(_){}})();
}catch(err){
try{await caches.delete(CACHE)}catch(_){}
throw err; // 安装失败 → 浏览器继续使用旧版 Service Worker，不影响现有使用
}
await self.skipWaiting(); /* 新版缓存就绪立即接管，页面收到通知后自动刷新一次（打字中延后） */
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
if(navUrl.searchParams.has('lfresh')||navUrl.searchParams.has('v')){
 try{const res=await fetch('./index.html?lfresh='+Date.now()+'-'+Math.random(),{cache:'no-store'});
 if(res&&res.ok&&(await validShell(res))){const cache=await caches.open(CACHE);
 await cache.put('./index.html',res.clone());await cache.put('./',res.clone());return res}}catch(_){}
}
const cached=(await caches.match('./index.html'))||(await caches.match('./'));
if(cached&&(await validShell(cached)))return cached /* 不再每次開站背景下載 3.7MB 外殼跟鎖屏搶網路/CPU；新版由頁面更新檢查+SW 安裝接管 */
/* 无缓存 / 缓存已被截断污染：绕过 HTTP 缓存抓一份完整的并修复缓存 */
try{
const res=await fetch('./index.html?lfresh='+Date.now(),{cache:'no-store'});
if(res&&res.ok&&(await validShell(res))){
 const cache=await caches.open(CACHE);
 await cache.put('./index.html',res.clone());await cache.put('./',res.clone());
 return res;
}
if(cached)return cached;
if(res&&res.ok)return res;
throw new Error('shell fetch failed');
}catch(_){
if(cached)return cached;
return new Response(OFFLINE_HTML,{status:200,headers:{'Content-Type':'text/html;charset=utf-8'}});
}
}

/* 后台更新外壳；内容真的变了才通知页面「新版本已下载」 */
async function updateShell(){
try{
const res=await fetch('./index.html?lfresh='+Date.now()+'-'+Math.random(),{cache:'no-store'});
if(!res.ok||!(res.headers.get('content-type')||'').includes('text/html'))return;
const cache=await caches.open(CACHE);
const oldRes=await cache.match('./index.html');
/* ETag 沒變就不用把 3.7MB 外殼整份讀出來驗完整性+算 SHA-256（每次開站都跑會跟鎖屏搶 CPU/網路） */
const etag=res.headers.get('etag'),oldEtag=oldRes&&oldRes.headers.get('etag');
if(etag&&oldEtag&&etag===oldEtag)return;
if(!(await validShell(res)))return;   // 截断文件不进缓存，旧版继续可用   // 防止把断网认证页等写进缓存
const [nb,ob]=await Promise.all([res.clone().arrayBuffer(),oldRes?oldRes.arrayBuffer():Promise.resolve(null)]);
let changed=!ob;
if(ob){
const h=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b))).join(',');
changed=(await h(nb))!==(await h(ob));
}
if(!changed)return;
const verOf=async r=>{try{const m=(await r.clone().text()).match(/l-version" content="([\d-]+)"/);return m?m[1]:null}catch(_){return null}};
const newVer=await verOf(res),oldVer=oldRes?await verOf(oldRes):null;
const cmp=(a,b)=>{const pa=a.split('-'),pb=b.split('-');return pa[0]!==pb[0]?(pa[0]>pb[0]?1:-1):(Number(pa[1]||0)-Number(pb[1]||0))};
const newer=!oldVer||!newVer||cmp(newVer,oldVer)>0;
await cache.put('./index.html',res.clone());
await cache.put('./',res);
if(!newer||!newVer)return; /* 同版內容差異（CDN 抖動）不通知、不重載 */
const cs=await self.clients.matchAll({type:'window',includeUncontrolled:true});
cs.forEach(c=>c.postMessage({type:'SHELL_UPDATED',version:VERSION,shellVersion:newVer}));
}catch(_){/* 网络不可用：保持现有缓存 */}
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

