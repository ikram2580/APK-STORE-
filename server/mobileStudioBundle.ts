import AdmZip from 'adm-zip';
import crypto from 'crypto';
import esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';
import {
  AppCapabilitiesConfig,
  buildSmartCapabilityEngineScript,
  shieldHtmlDocument,
  shieldJsModule,
} from './securityShield.ts';
import { buildTechModulesRuntimeCode } from './techModules.ts';

interface CachedMobileBundle {
  cssText: string;
  jsCode: string;
  version: string;
  builtAt: number;
}

let cachedBundle: CachedMobileBundle | null = null;
const cachedHtmlDocs = new Map<
  string,
  { html: string; version: string; builtAt: number; bundleSha256: string }
>();
const CACHE_TTL_MS = 1000 * 60 * 10;

async function ensureCompiledStudioAssets(): Promise<CachedMobileBundle> {
  if (cachedBundle && Date.now() - cachedBundle.builtAt < CACHE_TTL_MS) {
    return cachedBundle;
  }

  const rootDir = process.cwd();
  const distAssetsDir = path.join(rootDir, 'dist', 'assets');

  let cssText = '';
  if (fs.existsSync(distAssetsDir)) {
    const cssFiles = fs
      .readdirSync(distAssetsDir)
      .filter((name) => name.toLowerCase().endsWith('.css'))
      .sort();
    for (const file of cssFiles) {
      try {
        cssText += fs.readFileSync(path.join(distAssetsDir, file), 'utf8') + '\n';
      } catch {
        // ignore unreadable css chunk
      }
    }
  }

  if (!cssText.trim()) {
    try {
      const vite = await import('vite');
      await vite.build({
        root: rootDir,
        logLevel: 'silent',
      });
      if (fs.existsSync(distAssetsDir)) {
        const cssFiles = fs
          .readdirSync(distAssetsDir)
          .filter((name) => name.toLowerCase().endsWith('.css'))
          .sort();
        for (const file of cssFiles) {
          cssText += fs.readFileSync(path.join(distAssetsDir, file), 'utf8') + '\n';
        }
      }
    } catch (err) {
      console.warn('[MobileStudioBundle] CSS build fallback warning:', err);
    }
  }

  const result = await esbuild.build({
    entryPoints: [path.join(rootDir, 'src', 'main.tsx')],
    bundle: true,
    write: false,
    minify: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2018', 'chrome70'],
    jsx: 'automatic',
    define: {
      'process.env.NODE_ENV': '"production"',
    },
    loader: {
      '.png': 'dataurl',
      '.jpg': 'dataurl',
      '.jpeg': 'dataurl',
      '.webp': 'dataurl',
      '.svg': 'dataurl',
    },
    plugins: [
      {
        name: 'stub-css-for-inline-style',
        setup(build) {
          build.onResolve({ filter: /\.css$/ }, (args) => ({
            path: args.path,
            namespace: 'vexo-empty-css',
          }));
          build.onLoad({ filter: /.*/, namespace: 'vexo-empty-css' }, () => ({
            contents: '',
            loader: 'js',
          }));
        },
      },
    ],
  });

  const jsFile = result.outputFiles?.[0];
  if (!jsFile?.text) {
    throw new Error('Failed to bundle VEXO Studio mobile script.');
  }

  const cleanCss = cssText.trim();
  const hash = crypto
    .createHash('sha256')
    .update(cleanCss)
    .update('\n')
    .update(jsFile.text)
    .digest('hex')
    .slice(0, 12);

  cachedBundle = {
    cssText: cleanCss,
    jsCode: jsFile.text,
    version: `v-${hash}`,
    builtAt: Date.now(),
  };
  return cachedBundle;
}

export function invalidateMobileStudioBundleCache(): void {
  cachedBundle = null;
  cachedHtmlDocs.clear();
}

export async function getMobileStudioVersionInfo(): Promise<{
  version: string;
  builtAt: number;
}> {
  const compiled = await ensureCompiledStudioAssets();
  return {
    version: compiled.version,
    builtAt: compiled.builtAt,
  };
}

function buildMobileBridgeScript(
  studioOrigin: string,
  botUsername: string,
  studioVersion: string,
  fixSeq = 1
): string {
  const originJson = JSON.stringify(studioOrigin.replace(/\/+$/, ''));
  const botJson = JSON.stringify(botUsername || 'apk_creator20_bot');
  const verJson = JSON.stringify(studioVersion || 'v-1');
  const seqNum = Number.isFinite(fixSeq) ? Math.max(1, Math.floor(fixSeq)) : 1;

  return `(function(){
var DEFAULT_ORIGIN=${originJson};
var BOT_USER=${botJson};
var STUDIO_VERSION=${verJson};
var STUDIO_FIX_SEQ=${seqNum};
var STORE_KEY='vexo_mobile_studio_origin';
function resolveOrigin(){
  try{
    var s=localStorage.getItem(STORE_KEY);
    if(s&&/^https?:\\/\\//i.test(s.trim()))return s.trim().replace(/\\/+$/,'');
  }catch(_){}
  return DEFAULT_ORIGIN;
}
var meta=window.__VEXO_MOBILE_APP__={
  mobileApp:true,
  studioOrigin:resolveOrigin(),
  studioVersion:STUDIO_VERSION,
  studioFixSeq:STUDIO_FIX_SEQ,
  latestServerVersion:null,
  pendingUpdateVersion:null,
  pendingUpdateInfo:null,
  botUsername:BOT_USER,
  cookieGate:false,
  botActivated:false,
  lastError:null
};
var isEmbeddedWebView=(function(){
  var p=window.location.protocol;
  var h=(window.location.hostname||'').toLowerCase();
  var curOrigin=window.location.origin||'';
  var targetOrg=resolveOrigin();
  if(p==='file:'||p==='content:'||p==='data:'||p==='blob:'||p.indexOf('about')===0){return true;}
  if(h==='appassets.androidplatform.net'||h==='localhost'||h==='127.0.0.1'){
    return !targetOrg||curOrigin!==targetOrg;
  }
  if(targetOrg&&curOrigin&&curOrigin!==targetOrg){
    try{
      var th=new URL(targetOrg).hostname.toLowerCase();
      if(h.replace('ais-dev-','ais-pre-')===th.replace('ais-dev-','ais-pre-'))return false;
    }catch(_){}
    return true;
  }
  return false;
})();
if(!isEmbeddedWebView)return;

function rewriteApiUrl(u){
  if(typeof u!=='string')return u;
  if(u.indexOf('/api/')===0){
    var org=resolveOrigin();
    if(org)return org+u;
  }
  return u;
}

function isStudioApiTarget(rawUrl,resolvedUrl){
  if(typeof rawUrl==='string'&&rawUrl.indexOf('/api/')===0)return true;
  var org=resolveOrigin();
  if(org&&typeof resolvedUrl==='string'&&resolvedUrl.indexOf(org+'/api/')===0)return true;
  return false;
}

function getHostBearerHeader(){
  try{
    var raw=localStorage.getItem('vexo_host_session_v1');
    if(!raw)return '';
    var parsed=JSON.parse(raw);
    if(parsed&&parsed.token&&(!parsed.expiresAt||parsed.expiresAt>Date.now())){
      return 'Bearer '+String(parsed.token);
    }
  }catch(_){}
  return '';
}

var origFetch=window.fetch;
if(typeof origFetch==='function'){
  window.fetch=function(input,init){
    var url=typeof input==='string'?input:(input&&input.url?input.url:'');
    var target=rewriteApiUrl(url);
    var isApi=isStudioApiTarget(url,target);
    var nextInit=init?Object.assign({},init):{};
    if(isApi){
      if(!nextInit.credentials){nextInit.credentials='include';}
      var authHdr=getHostBearerHeader();
      if(authHdr){
        var hdrs=new Headers(nextInit.headers||((typeof input!=='string'&&input&&input.headers)?input.headers:undefined));
        if(!hdrs.has('Authorization')){hdrs.set('Authorization',authHdr);}
        nextInit.headers=hdrs;
      }
    }
    var reqArg=(typeof input==='string')?target:(target!==url?new Request(target,input):input);
    return origFetch.call(window,reqArg,nextInit).then(function(resp){
      if(!isApi)return resp;
      var ct=(resp.headers&&resp.headers.get('content-type'))||'';
      if(ct.indexOf('text/html')!==-1){
        return resp.text().then(function(txt){
          if(/cookie check|action required to load your app|authenticate in new window/i.test(txt)){
            meta.cookieGate=true;
            meta.lastError='Server requires browser cookie on this URL';
            return new Response(JSON.stringify({ok:false,cookieGate:true,error:'Studio server requires browser sign-in or public URL.'}),{
              status:401,
              headers:{'Content-Type':'application/json'}
            });
          }
          return new Response(txt,{status:resp.status,headers:resp.headers});
        });
      }
      if(resp.ok){meta.cookieGate=false;}
      return resp;
    });
  };
}

if(window.XMLHttpRequest&&window.XMLHttpRequest.prototype){
  var origOpen=window.XMLHttpRequest.prototype.open;
  var origSend=window.XMLHttpRequest.prototype.send;
  var origSetHdr=window.XMLHttpRequest.prototype.setRequestHeader;
  window.XMLHttpRequest.prototype.setRequestHeader=function(k,v){
    if(typeof k==='string'&&k.toLowerCase()==='authorization'){this.__vexoHasAuth=true;}
    return origSetHdr.apply(this,arguments);
  };
  window.XMLHttpRequest.prototype.open=function(method,url){
    var args=Array.prototype.slice.call(arguments);
    var target=typeof url==='string'?rewriteApiUrl(url):url;
    if(typeof url==='string'){args[1]=target;}
    this.__vexoIsApi=isStudioApiTarget(url,target);
    this.__vexoHasAuth=false;
    var ret=origOpen.apply(this,args);
    try{
      if(this.__vexoIsApi){this.withCredentials=true;}
    }catch(_){}
    return ret;
  };
  window.XMLHttpRequest.prototype.send=function(){
    try{
      if(this.__vexoIsApi&&!this.__vexoHasAuth){
        var ah=getHostBearerHeader();
        if(ah){origSetHdr.call(this,'Authorization',ah);}
      }
    }catch(_){}
    return origSend.apply(this,arguments);
  };
}

var IDB_NAME='vexo_studio_self_ota';
var IDB_STORE='bundles';
var IDB_KEY='latest';
var pendingBundleHtml=null;
var wakeTimer=null;

function openOtaDb(cb){
  try{
    if(!window.indexedDB){cb(null);return;}
    var req=window.indexedDB.open(IDB_NAME,1);
    req.onupgradeneeded=function(){
      var db=req.result;
      if(!db.objectStoreNames.contains(IDB_STORE)){db.createObjectStore(IDB_STORE);}
    };
    req.onsuccess=function(){cb(req.result);};
    req.onerror=function(){cb(null);};
  }catch(_){cb(null);}
}

function idbGetLatest(cb){
  openOtaDb(function(db){
    if(!db){cb(null);return;}
    try{
      var tx=db.transaction(IDB_STORE,'readonly');
      var r=tx.objectStore(IDB_STORE).get(IDB_KEY);
      r.onsuccess=function(){cb(r.result||null);};
      r.onerror=function(){cb(null);};
    }catch(_){cb(null);}
  });
}

function idbPutLatest(record,cb){
  openOtaDb(function(db){
    if(!db){if(cb)cb();return;}
    try{
      var tx=db.transaction(IDB_STORE,'readwrite');
      tx.objectStore(IDB_STORE).put(record,IDB_KEY);
      tx.oncomplete=function(){if(cb)cb();};
      tx.onerror=function(){if(cb)cb();};
    }catch(_){if(cb)cb();}
  });
}

function purgeOldStudioStorage(cb){
  var finished=false;
  var finish=function(){if(finished)return;finished=true;if(cb)cb();};
  var safety=setTimeout(finish,3500);
  var keep={'vexo_mobile_studio_origin':1,'vexo_host_session_v1':1,'vexo_ota_min_seq':1};
  try{
    for(var i=localStorage.length-1;i>=0;i--){
      var k=localStorage.key(i)||'';
      if(k&&!keep[k]&&(k.indexOf('vexo_ota_')===0||k.indexOf('_vx_tmp_')===0||k.indexOf('vexo_cache_')===0)){localStorage.removeItem(k);}
    }
  }catch(_){}
  try{if(window.sessionStorage)window.sessionStorage.clear();}catch(_){}

  var tasks=[];
  try{
    if(window.caches&&typeof window.caches.keys==='function'){
      tasks.push(window.caches.keys().then(function(names){
        return Promise.all(names.map(function(n){return window.caches.delete(n);}));
      }).catch(function(){}));
    }
  }catch(_){}
  try{
    if(navigator.serviceWorker&&typeof navigator.serviceWorker.getRegistrations==='function'){
      tasks.push(navigator.serviceWorker.getRegistrations().then(function(regs){
        return Promise.all(regs.map(function(r){return r.unregister();}));
      }).catch(function(){}));
    }
  }catch(_){}
  tasks.push(new Promise(function(res){
    openOtaDb(function(db){
      if(!db)return res();
      try{
        var tx=db.transaction(IDB_STORE,'readwrite');
        tx.objectStore(IDB_STORE).clear();
        tx.oncomplete=res;tx.onerror=res;tx.onabort=res;
      }catch(_){res();}
    });
  }));
  Promise.all(tasks).then(function(){clearTimeout(safety);finish();},function(){clearTimeout(safety);finish();});
}

function verifyBundleSha256(html,expectedHex){
  if(!expectedHex)return Promise.resolve(true);
  try{
    if(!window.crypto||!window.crypto.subtle||typeof TextEncoder!=='function')return Promise.resolve(false);
    var bytes=new TextEncoder().encode(html);
    return window.crypto.subtle.digest('SHA-256',bytes).then(function(buf){
      var arr=new Uint8Array(buf),hex='';
      for(var i=0;i<arr.length;i++){var h=arr[i].toString(16);hex+=(h.length===1?'0':'')+h;}
      return hex.toLowerCase()===String(expectedHex).toLowerCase();
    }).catch(function(){return false;});
  }catch(_){return Promise.resolve(false);}
}

function applyHtmlBundleNow(html,version){
  if(!html||typeof html!=='string')return false;
  if(html.indexOf('__VEXO_MOBILE_APP__')===-1||html.indexOf('id="root"')===-1)return false;
  try{sessionStorage.setItem('vexo_ota_tried',version||'');}catch(_){}
  if(wakeTimer){try{clearInterval(wakeTimer);}catch(_){}}
  try{
    document.open('text/html','replace');
    document.write(html);
    document.close();
    return true;
  }catch(_){
    return false;
  }
}

window.__VEXO_MOBILE_OTA_APPLY__=function(){
  if(pendingBundleHtml){
    return applyHtmlBundleNow(pendingBundleHtml,meta.pendingUpdateVersion||'');
  }
  return false;
};

function checkServerManifest(autoApplyBoot){
  var org=resolveOrigin();
  var authHdr=getHostBearerHeader();
  if(!org||!authHdr||navigator.onLine===false||typeof origFetch!=='function'){
    return Promise.resolve({ok:false,updated:false});
  }
  return origFetch.call(window,org+'/api/ota/studio-manifest?v='+encodeURIComponent(STUDIO_VERSION)+'&seq='+encodeURIComponent(String(STUDIO_FIX_SEQ)),{
    method:'GET',
    credentials:'include',
    headers:{'Authorization':authHdr},
    cache:'no-store'
  }).then(function(r){
    var ct=(r.headers&&r.headers.get('content-type'))||'';
    if(!r.ok||ct.indexOf('application/json')===-1){
      if(ct.indexOf('text/html')!==-1){meta.cookieGate=true;}
      return {ok:false,updated:false};
    }
    return r.json().then(function(manifest){
      meta.cookieGate=false;
      if(manifest&&typeof manifest.botActive==='boolean'){meta.botActivated=manifest.botActive;}
      var remoteVer=manifest&&manifest.version?String(manifest.version):'';
      var remoteSeq=manifest&&typeof manifest.fixSeq==='number'?manifest.fixSeq:1;
      var minSeq=manifest&&typeof manifest.minRequiredFixSeq==='number'?manifest.minRequiredFixSeq:1;
      var isFixUpdate=Boolean((manifest&&manifest.updateKind==='fix_update')||STUDIO_FIX_SEQ<minSeq);
      var needsPurge=Boolean(isFixUpdate||(manifest&&manifest.purgeOldCache));
      if(remoteVer){meta.latestServerVersion=remoteVer;}
      if(!remoteVer||(remoteVer===STUDIO_VERSION&&remoteSeq<=STUDIO_FIX_SEQ)){
        return {ok:true,updated:false,version:STUDIO_VERSION};
      }
      var bundleHref=rewriteApiUrl(manifest.bundleUrl||'/api/ota/studio-bundle');
      return origFetch.call(window,bundleHref,{
        method:'GET',
        credentials:'include',
        headers:{'Authorization':getHostBearerHeader()},
        cache:'no-store'
      }).then(function(br){
        var bct=(br.headers&&br.headers.get('content-type'))||'';
        var hdrSha=br.headers?br.headers.get('X-Bundle-Sha256'):'';
        if(!br.ok||bct.indexOf('text/html')===-1)return {ok:false,updated:false};
        return br.text().then(function(html){
          if(/cookie check|action required to load your app/i.test(html)){
            meta.cookieGate=true;
            return {ok:false,updated:false};
          }
          if(html.indexOf('__VEXO_MOBILE_APP__')===-1||html.indexOf('id="root"')===-1){
            return {ok:false,updated:false};
          }
          var expectedSha=(manifest&&manifest.bundleSha256)||hdrSha||'';
          return verifyBundleSha256(html,expectedSha).then(function(shaOk){
            if(!shaOk)return {ok:false,updated:false};
            var storeNew=function(){
              try{
                if(minSeq>0)localStorage.setItem('vexo_ota_min_seq',String(minSeq));
              }catch(_){}
              idbPutLatest({
                version:remoteVer,
                fixSeq:remoteSeq,
                updateKind:isFixUpdate?'fix_update':'patch',
                sha256:expectedSha,
                html:html,
                savedAt:Date.now()
              });
            };
            if(needsPurge){
              purgeOldStudioStorage(storeNew);
            }else{
              storeNew();
            }
            pendingBundleHtml=html;
            meta.pendingUpdateVersion=remoteVer;
            var infoDetail={
              version:remoteVer,
              fixSeq:remoteSeq,
              updateKind:isFixUpdate?'fix_update':'patch',
              fixUpdateRequired:isFixUpdate,
              purgeOldCache:needsPurge,
              releaseNotes:(manifest&&manifest.releaseNotes)||'',
              requiresApkReinstall:Boolean(manifest&&manifest.requiresApkReinstall),
              studioApkUrl:(manifest&&manifest.studioApkUrl)||null,
              bundleSha256:expectedSha||null,
              techModulesCount:Array.isArray(manifest&&manifest.techModules)?manifest.techModules.length:0
            };
            meta.pendingUpdateInfo=infoDetail;
            try{
              window.dispatchEvent(new CustomEvent('vexo-studio-ota-ready',{detail:infoDetail}));
            }catch(_){}
            if(autoApplyBoot){
              var tried='';
              try{tried=sessionStorage.getItem('vexo_ota_tried')||'';}catch(_){}
              if(tried!==remoteVer){
                applyHtmlBundleNow(html,remoteVer);
              }
            }
            return {ok:true,updated:true,version:remoteVer,fixUpdateRequired:isFixUpdate};
          });
        });
      });
    });
  }).catch(function(){
    return {ok:false,updated:false};
  });
}

window.__VEXO_MOBILE_OTA_CHECK__=function(autoApply){
  return checkServerManifest(Boolean(autoApply));
};

function wakeBot(){
  var org=resolveOrigin();
  var authHdr=getHostBearerHeader();
  if(!org||!authHdr||navigator.onLine===false)return;
  var wakeEndpoint=org+'/api/telegram/activate';
  try{
    origFetch.call(window,wakeEndpoint,{
      method:'POST',
      credentials:'include',
      headers:{'Authorization':authHdr},
      cache:'no-store'
    })
      .then(function(r){
        var ct=(r.headers&&r.headers.get('content-type'))||'';
        if(r.ok&&ct.indexOf('application/json')!==-1){
          return r.json().then(function(d){
            meta.botActivated=Boolean(d&&d.active);
            meta.cookieGate=false;
          });
        }
        if(ct.indexOf('text/html')!==-1){meta.cookieGate=true;}
      })
      .catch(function(){});
  }catch(_){}
}

idbGetLatest(function(cached){
  var tried='';
  var minSeqStored=0;
  try{
    tried=sessionStorage.getItem('vexo_ota_tried')||'';
    minSeqStored=parseInt(localStorage.getItem('vexo_ota_min_seq')||'0',10)||0;
  }catch(_){}
  if(cached&&cached.version&&cached.html&&(!minSeqStored||(cached.fixSeq&&cached.fixSeq>=minSeqStored))&&(cached.version!==STUDIO_VERSION||(cached.fixSeq&&cached.fixSeq>STUDIO_FIX_SEQ))&&tried!==cached.version){
    verifyBundleSha256(cached.html,cached.sha256||'').then(function(ok){
      if(ok&&applyHtmlBundleNow(cached.html,cached.version))return;
      if(!ok){purgeOldStudioStorage(function(){checkServerManifest(false);});return;}
      checkServerManifest(false);
    });
    return;
  }
  checkServerManifest(false);
});
wakeBot();
document.addEventListener('visibilitychange',function(){if(!document.hidden){wakeBot();checkServerManifest(false);}},false);
window.addEventListener('online',function(){wakeBot();checkServerManifest(false);},false);
wakeTimer=setInterval(function(){if(!document.hidden){wakeBot();checkServerManifest(false);}},180000);
})();`;
}

function buildBootSplashMarkup(title: string): string {
  const safeName = title || 'Vexo';
  return `<div id="vx-boot-splash" style="min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;background:#0B111E;color:#F1F5F9;font-family:system-ui,-apple-system,sans-serif;text-align:center;">
  <div style="width:56px;height:56px;border-radius:14px;background:linear-gradient(135deg,#0EA5E9,#1E293B);border:1px solid rgba(56,189,248,0.45);display:flex;align-items:center;justify-content:center;box-shadow:0 12px 30px rgba(14,165,233,0.2);">
    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#E0F2FE" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5l8 14L20 5"/><path d="M8.5 5L12 11.2 15.5 5"/></svg>
  </div>
  <div style="font-size:18px;font-weight:700;letter-spacing:-0.01em;">${safeName}</div>
  <div id="vx-boot-status" style="font-size:12px;color:#94A3B8;">Loading workspace...</div>
</div>`;
}

const BOOT_DIAGNOSTIC_SCRIPT = `(function(){
function showFail(msg){
  try{
    var s=document.getElementById('vx-boot-status');
    var r=document.getElementById('root');
    if(!document.getElementById('vx-boot-splash')&&r&&r.children.length>0)return;
    if(s){s.style.color='#FCA5A5';s.textContent='Startup issue: '+String(msg||'Check connection & reload');}
    if(r&&!document.getElementById('vx-boot-retry')){
      var btn=document.createElement('button');
      btn.id='vx-boot-retry';
      btn.type='button';
      btn.textContent='Reload App';
      btn.style.cssText='margin-top:8px;padding:10px 18px;border-radius:10px;border:0;background:#0EA5E9;color:#04101E;font-weight:700;font-size:13px;cursor:pointer;';
      btn.onclick=function(){window.location.reload();};
      var sp=document.getElementById('vx-boot-splash');
      if(sp)sp.appendChild(btn);
    }
  }catch(_){}
}
window.addEventListener('error',function(e){showFail(e&&e.message?e.message:'Script error');});
window.addEventListener('unhandledrejection',function(e){
  var r=e&&e.reason;
  if(r&&typeof r==='object'&&r.message)showFail(r.message);
});
setTimeout(function(){
  if(document.getElementById('vx-boot-splash')){
    showFail('Waiting too long to mount UI. Tap Reload App.');
  }
},10000);
})();`;

export async function buildMobileStudioHtmlDocument(opts: {
  appName?: string;
  studioOrigin: string;
  botUsername: string;
  capabilities?: AppCapabilitiesConfig;
  fixSeq?: number;
  techModules?: string[];
}): Promise<{ html: string; version: string; builtAt: number; bundleSha256: string }> {
  const { cssText, jsCode, version, builtAt } = await ensureCompiledStudioAssets();
  const safeTitle = (opts.appName || 'Vexo').replace(/[<>&"']/g, '');
  const cacheKey = JSON.stringify({
    version,
    appName: safeTitle,
    studioOrigin: opts.studioOrigin,
    botUsername: opts.botUsername,
    caps: opts.capabilities || null,
    fixSeq: opts.fixSeq || 1,
    techModules: Array.isArray(opts.techModules) ? opts.techModules : null,
  });
  const cachedDoc = cachedHtmlDocs.get(cacheKey);
  if (cachedDoc) {
    return cachedDoc;
  }

  const safeCss = cssText.replace(/<\/style/gi, '<\\/style');
  const safeBridge = buildMobileBridgeScript(
    opts.studioOrigin,
    opts.botUsername,
    version,
    opts.fixSeq || 1
  ).replace(/<\/script/gi, '<\\/script');
  const capScript = opts.capabilities
    ? buildSmartCapabilityEngineScript(opts.capabilities, safeTitle)
    : '';
  const techRuntime = buildTechModulesRuntimeCode(opts.techModules, safeTitle).code.replace(
    /<\/script/gi,
    '<\\/script'
  );
  const safeBundleJs = jsCode.replace(/<\/script/gi, '<\\/script');

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0B111E">
<title>${safeTitle}</title>
<style>
html,body{margin:0;padding:0;min-height:100%;background:#0B111E;color:#F1F5F9;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;}
${safeCss}
</style>
${capScript}
<script>${techRuntime}</script>
<script>${BOOT_DIAGNOSTIC_SCRIPT}</script>
<script>${safeBridge}</script>
</head>
<body class="bg-[#0B111E] text-[#F1F5F9] antialiased selection:bg-[#0EA5E9] selection:text-[#04101E]">
<div id="root">${buildBootSplashMarkup(safeTitle)}</div>
<script>${safeBundleJs}</script>
</body>
</html>`;

  const bundleSha256 = crypto.createHash('sha256').update(html, 'utf8').digest('hex');
  const built = { html, version, builtAt, bundleSha256 };
  if (cachedHtmlDocs.size >= 16) {
    cachedHtmlDocs.clear();
  }
  cachedHtmlDocs.set(cacheKey, built);
  return built;
}

export async function buildMobileStudioZipPackage(opts: {
  appName: string;
  studioOrigin: string;
  botUsername: string;
  capabilities?: AppCapabilitiesConfig;
  fixSeq?: number;
  techModules?: string[];
  privateHostSession?: {
    email: string;
    token: string;
  };
}): Promise<{ filename: string; bytes: Buffer; version: string }> {
  const { cssText, jsCode, version } = await ensureCompiledStudioAssets();
  const safeTitle = (opts.appName || 'Vexo').replace(/[<>&"']/g, '');
  const safeCss = cssText.replace(/<\/style/gi, '<\\/style');
  const safeBridge = buildMobileBridgeScript(
    opts.studioOrigin,
    opts.botUsername,
    version,
    opts.fixSeq || 1
  ).replace(/<\/script/gi, '<\\/script');
  const indexHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0B111E">
<title>${safeTitle}</title>
<style>
html,body{margin:0;padding:0;min-height:100%;background:#0B111E;color:#F1F5F9;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;}
${safeCss}
</style>
<script>${BOOT_DIAGNOSTIC_SCRIPT}</script>
<script>${safeBridge}</script>
</head>
<body class="bg-[#0B111E] text-[#F1F5F9] antialiased selection:bg-[#0EA5E9] selection:text-[#04101E]">
<div id="root">${buildBootSplashMarkup(safeTitle)}</div>
<script src="./app.js"></script>
</body>
</html>`;

  const jsonVault =
    opts.privateHostSession?.token && opts.privateHostSession?.email
      ? {
          'host-session.json': JSON.stringify({
            email: opts.privateHostSession.email,
            token: opts.privateHostSession.token,
          }),
        }
      : undefined;

  const shieldedHtml = shieldHtmlDocument(
    Buffer.from(indexHtml, 'utf8'),
    safeTitle,
    undefined,
    true,
    jsonVault,
    opts.capabilities,
    opts.techModules && opts.techModules.length > 0
      ? {
          appId: 'vexo_studio',
          otaBaseUrl: '',
          versionCode: opts.fixSeq || 1,
          versionName: version,
          techModules: opts.techModules,
        }
      : undefined
  );
  const shieldedJs = shieldJsModule(Buffer.from(jsCode, 'utf8'));

  const zip = new AdmZip();
  zip.addFile('index.html', shieldedHtml);
  zip.addFile('app.js', shieldedJs);
  return {
    filename: 'vexo-studio.zip',
    bytes: zip.toBuffer(),
    version,
  };
}
