import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import {
  AppCapabilitiesConfig,
  BrandAdSettings,
  LoadedProjectSource,
  PreviewAppEntry,
} from '../types/studio';
import {
  sanitizeApkFilename,
  saveVerifiedApkBuffer,
  VerifiedApkDownloadResult,
} from './apkDownload';

export interface StudioPendingOtaInfo {
  version: string;
  fixSeq?: number;
  updateKind?: 'patch' | 'fix_update';
  fixUpdateRequired?: boolean;
  purgeOldCache?: boolean;
  releaseNotes?: string;
  requiresApkReinstall?: boolean;
  studioApkUrl?: string | null;
  bundleSha256?: string | null;
  techModulesCount?: number;
}

export interface MobileAppRuntimeMeta {
  mobileApp: boolean;
  studioOrigin: string;
  studioVersion?: string;
  studioFixSeq?: number;
  latestServerVersion?: string | null;
  pendingUpdateVersion?: string | null;
  pendingUpdateInfo?: StudioPendingOtaInfo | null;
  botUsername: string;
  cookieGate?: boolean;
  botActivated?: boolean;
  lastError?: string | null;
}

declare global {
  interface Window {
    __VEXO_MOBILE_APP__?: MobileAppRuntimeMeta;
    __VEXO_MOBILE_OTA_CHECK__?: (
      autoApply?: boolean
    ) => Promise<{ ok: boolean; updated: boolean; version?: string; fixUpdateRequired?: boolean }>;
    __VEXO_MOBILE_OTA_APPLY__?: () => boolean;
  }
}

export const MOBILE_ORIGIN_STORAGE_KEY = 'vexo_mobile_studio_origin';
const DIRECT_APK_COMPILER_URL = 'https://app-creator-x.ueu.workers.dev/api/v1/build';

export function getMobileAppRuntime(): MobileAppRuntimeMeta | null {
  if (typeof window === 'undefined') return null;
  if (window.__VEXO_MOBILE_APP__?.mobileApp) {
    return window.__VEXO_MOBILE_APP__;
  }
  const proto = window.location.protocol;
  if (
    proto === 'file:' ||
    proto === 'content:' ||
    window.location.hostname === 'appassets.androidplatform.net'
  ) {
    const savedOrigin = (() => {
      try {
        return localStorage.getItem(MOBILE_ORIGIN_STORAGE_KEY) || '';
      } catch {
        return '';
      }
    })();
    return {
      mobileApp: true,
      studioOrigin: savedOrigin,
      botUsername: 'apk_creator20_bot',
      cookieGate: false,
      botActivated: false,
    };
  }
  return null;
}

export function isMobileStandaloneApp(): boolean {
  return Boolean(getMobileAppRuntime()?.mobileApp);
}

export function getConfiguredStudioOrigin(): string {
  const runtime = getMobileAppRuntime();
  try {
    const saved = localStorage.getItem(MOBILE_ORIGIN_STORAGE_KEY);
    if (saved && /^https?:\/\//i.test(saved.trim())) {
      return saved.trim().replace(/\/+$/, '');
    }
  } catch {
    // ignore storage errors
  }
  if (runtime?.studioOrigin && /^https?:\/\//i.test(runtime.studioOrigin)) {
    return runtime.studioOrigin.replace(/\/+$/, '');
  }
  if (typeof window !== 'undefined' && /^https?:$/i.test(window.location.protocol)) {
    const h = window.location.hostname.toLowerCase();
    if (h !== 'appassets.androidplatform.net' && h !== 'localhost' && h !== '127.0.0.1') {
      return window.location.origin.replace('://ais-dev-', '://ais-pre-');
    }
  }
  return '';
}

export function setConfiguredStudioOrigin(nextUrl: string): string {
  const clean = nextUrl.trim().replace(/\/+$/, '');
  try {
    if (clean && /^https?:\/\//i.test(clean)) {
      localStorage.setItem(MOBILE_ORIGIN_STORAGE_KEY, clean);
    } else if (!clean) {
      localStorage.removeItem(MOBILE_ORIGIN_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
  if (window.__VEXO_MOBILE_APP__) {
    window.__VEXO_MOBILE_APP__.studioOrigin = clean;
    window.__VEXO_MOBILE_APP__.cookieGate = false;
  }
  return clean;
}

export async function triggerStudioLiveUpdateCheck(
  autoApply = false
): Promise<{ ok: boolean; updated: boolean; version?: string; fixUpdateRequired?: boolean }> {
  if (typeof window === 'undefined') return { ok: false, updated: false };
  if (typeof window.__VEXO_MOBILE_OTA_CHECK__ === 'function') {
    return window.__VEXO_MOBILE_OTA_CHECK__(autoApply);
  }
  return { ok: false, updated: false };
}

export function getPendingStudioOtaInfo(): StudioPendingOtaInfo | null {
  const rt = getMobileAppRuntime();
  if (!rt) return null;
  if (rt.pendingUpdateInfo) return rt.pendingUpdateInfo;
  if (rt.pendingUpdateVersion) {
    return { version: rt.pendingUpdateVersion, updateKind: 'patch' };
  }
  return null;
}

export function applyPendingStudioLiveUpdate(): boolean {
  if (typeof window !== 'undefined' && typeof window.__VEXO_MOBILE_OTA_APPLY__ === 'function') {
    return window.__VEXO_MOBILE_OTA_APPLY__();
  }
  return false;
}

function uint8ToB64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

function utf8ToB64(text: string): string {
  return uint8ToB64(new TextEncoder().encode(text));
}

function b64ToUint8(b64: string): Uint8Array {
  const clean = b64.includes(',') ? b64.split(',')[1] || '' : b64;
  const bin = atob(clean.trim());
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function guessAssetMimeClient(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.ico')) return 'image/x-icon';
  if (lower.endsWith('.woff2')) return 'font/woff2';
  if (lower.endsWith('.woff')) return 'font/woff';
  if (lower.endsWith('.ttf')) return 'font/ttf';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.json')) return 'application/json';
  return 'application/octet-stream';
}

function normalizePosixPath(p: string): string {
  const parts = p.replace(/\\/g, '/').split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.join('/');
}

function resolveLocalEntry(
  baseEntry: string,
  refPath: string,
  byLower: Map<string, Uint8Array>,
  rootPrefix: string
): Uint8Array | undefined {
  const cleanNoQuery = refPath.split('?')[0].split('#')[0].trim();
  if (!cleanNoQuery) return undefined;

  const baseDir = baseEntry.includes('/') ? baseEntry.slice(0, baseEntry.lastIndexOf('/') + 1) : '';
  const relCandidate = cleanNoQuery.startsWith('/')
    ? normalizePosixPath(cleanNoQuery.slice(1)).toLowerCase()
    : normalizePosixPath(baseDir + cleanNoQuery).toLowerCase();

  const hit1 = byLower.get(relCandidate);
  if (hit1) return hit1;

  if (rootPrefix && cleanNoQuery.startsWith('/')) {
    const hit2 = byLower.get(normalizePosixPath(rootPrefix + cleanNoQuery.slice(1)).toLowerCase());
    if (hit2) return hit2;
  }
  if (rootPrefix && !cleanNoQuery.startsWith('.')) {
    const hit3 = byLower.get(normalizePosixPath(rootPrefix + cleanNoQuery).toLowerCase());
    if (hit3) return hit3;
  }
  return undefined;
}

function buildLocalZipPreviewEntries(zipBytes: Uint8Array): {
  previewHtml: string;
  previewEntries: PreviewAppEntry[];
  fileCount: number;
  entryFiles: string[];
  suggestedTitle: string;
} {
  const rawMap = unzipSync(zipBytes);
  const allEntries: Array<[string, Uint8Array]> = [];
  const byLower = new Map<string, Uint8Array>();
  const topFolders = new Set<string>();

  for (const [rawName, data] of Object.entries(rawMap)) {
    if (
      !rawName ||
      rawName.endsWith('/') ||
      rawName.includes('..') ||
      rawName.startsWith('__MACOSX/') ||
      rawName.split('/').pop()?.startsWith('._')
    ) {
      continue;
    }
    allEntries.push([rawName, data]);
    byLower.set(rawName.toLowerCase(), data);
    const slash = rawName.indexOf('/');
    topFolders.add(slash > 0 ? rawName.slice(0, slash + 1) : '');
  }

  const rootPrefix = topFolders.size === 1 ? Array.from(topFolders)[0] : '';
  const htmlEntries = allEntries.filter(([name]) => /\.html?$/i.test(name));
  if (htmlEntries.length === 0) {
    throw new Error('No index.html or .html entry file found inside the uploaded ZIP archive.');
  }

  htmlEntries.sort(([a], [b]) => {
    const aScore = /^index\.html?$/i.test(a) ? 0 : /(^|\/)index\.html?$/i.test(a) ? 1 : 2;
    const bScore = /^index\.html?$/i.test(b) ? 0 : /(^|\/)index\.html?$/i.test(b) ? 1 : 2;
    if (aScore !== bScore) return aScore - bScore;
    return a.split('/').length - b.split('/').length;
  });

  const dataUriCache = new Map<string, string>();
  const getDataUri = (name: string, bytes: Uint8Array) => {
    const key = name.toLowerCase();
    let cached = dataUriCache.get(key);
    if (!cached) {
      cached = `data:${guessAssetMimeClient(name)};base64,${uint8ToB64(bytes)}`;
      dataUriCache.set(key, cached);
    }
    return cached;
  };

  const renderEntryHtml = (entryName: string, rawBytes: Uint8Array): string => {
    let html = strFromU8(rawBytes);

    html = html.replace(
      /<link\b([^>]*?)\bhref=["']([^"']+)["']([^>]*)>/gi,
      (full: string, before: string, href: string, after: string) => {
        if (/^(https?:)?\/\//i.test(href) || /^data:/i.test(href)) return full;
        const attrs = `${before} ${after}`;
        const isCss = /rel=["'][^"']*stylesheet/i.test(attrs);
        const isIcon = /rel=["'][^"']*(?:icon|apple-touch-icon)/i.test(attrs);
        if (!isCss && !isIcon) return full;
        const asset = resolveLocalEntry(entryName, href, byLower, rootPrefix);
        if (!asset || asset.byteLength > 8 * 1024 * 1024) return full;
        if (isIcon) {
          return `<link${before}href="${getDataUri(href, asset)}"${after}>`;
        }
        return `<style>${strFromU8(asset)}</style>`;
      }
    );

    html = html.replace(
      /(<(?:img|source|audio|video)\b[^>]*?\bsrc=["'])([^"']+)(["'][^>]*>)/gi,
      (full: string, prefix: string, src: string, suffix: string) => {
        if (/^(https?:)?\/\//i.test(src) || /^data:/i.test(src) || /^blob:/i.test(src)) return full;
        const asset = resolveLocalEntry(entryName, src, byLower, rootPrefix);
        if (!asset || asset.byteLength > 10 * 1024 * 1024) return full;
        return `${prefix}${getDataUri(src, asset)}${suffix}`;
      }
    );

    html = html.replace(
      /<script\b([^>]*?)\bsrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
      (full: string, before: string, src: string, after: string) => {
        if (/^(https?:)?\/\//i.test(src) || /^data:/i.test(src)) return full;
        const asset = resolveLocalEntry(entryName, src, byLower, rootPrefix);
        if (!asset || asset.byteLength > 10 * 1024 * 1024) return full;
        const js = strFromU8(asset).replace(/<\/script>/gi, '<\\/script>');
        const attrs = `${before} ${after}`.replace(/\bsrc=["'][^"']+["']/i, '');
        return `<script${attrs}>${js}</script>`;
      }
    );

    return html;
  };

  const previewEntries: PreviewAppEntry[] = htmlEntries.slice(0, 12).map(([name, bytes]) => {
    const rendered = renderEntryHtml(name, bytes);
    const tMatch = /<title[^>]*>([^<]+)<\/title>/i.exec(rendered);
    const label =
      (tMatch?.[1]?.trim() && tMatch[1].trim().length <= 36 ? tMatch[1].trim() : '') ||
      name.replace(/\/index\.html?$/i, '').replace(/\.html?$/i, '').split('/').pop() ||
      name;
    return {
      id: name,
      label,
      filename: name,
      previewHtml: rendered,
    };
  });

  const primary = previewEntries[0];
  return {
    previewHtml: primary.previewHtml,
    previewEntries,
    fileCount: allEntries.length,
    entryFiles: allEntries.slice(0, 80).map(([n]) => n),
    suggestedTitle: primary.label,
  };
}

export async function analyzeFilesLocally(
  files: File[]
): Promise<LoadedProjectSource & { suggestedAppName: string }> {
  if (!files || files.length === 0) {
    throw new Error('Select an .html, .zip, or web project file first.');
  }

  // Case 1: Single ZIP archive uploaded -> unpack locally with fflate
  const singleZip = files.length === 1 && /\.zip$/i.test(files[0].name) ? files[0] : null;
  if (singleZip) {
    const zipBytes = new Uint8Array(await singleZip.arrayBuffer());
    const unpacked = buildLocalZipPreviewEntries(zipBytes);
    const fallbackName = singleZip.name.replace(/\.zip$/i, '').replace(/[_-]+/g, ' ').trim();
    const suggestedAppName = (unpacked.suggestedTitle || fallbackName || 'My Android App').slice(0, 40);

    return {
      kind: 'file',
      filename: singleZip.name,
      base64: uint8ToB64(zipBytes),
      sourceSizeBytes: zipBytes.byteLength,
      previewHtml: unpacked.previewHtml,
      previewEntries: unpacked.previewEntries,
      activeEntryIndex: 0,
      fileCount: unpacked.fileCount,
      entryFiles: unpacked.entryFiles,
      summary: {
        title: suggestedAppName,
        description: `Mobile ZIP project (${singleZip.name})`,
        headings: [],
        themeColor: '#0EA5E9',
        textExcerpt: '',
        fileCount: unpacked.fileCount,
        detectedFeatures: ['Offline ZIP Bundle'],
        detectedPalette: ['#0EA5E9', '#0B111E'],
      },
      suggestedAppName,
    };
  }

  // Case 2: Multiple web files selected -> pack into local ZIP bundle with fflate
  if (files.length > 1) {
    const zipEntries: Record<string, Uint8Array> = {};
    for (const f of files) {
      const safeName = (f.webkitRelativePath || f.name).replace(/^\/+/, '');
      if (/\.zip$/i.test(f.name)) {
        const inner = unzipSync(new Uint8Array(await f.arrayBuffer()));
        const prefix = f.name.replace(/\.zip$/i, '');
        for (const [k, v] of Object.entries(inner)) {
          if (!k.endsWith('/') && !k.includes('..')) {
            zipEntries[`${prefix}/${k.replace(/^\/+/, '')}`] = v;
          }
        }
      } else {
        zipEntries[safeName] = new Uint8Array(await f.arrayBuffer());
      }
    }
    const zipBytes = zipSync(zipEntries);
    const unpacked = buildLocalZipPreviewEntries(zipBytes);
    const suggestedAppName = (unpacked.suggestedTitle || 'Multi App Bundle').slice(0, 40);
    return {
      kind: 'file',
      filename: 'multi-app-bundle.zip',
      base64: uint8ToB64(zipBytes),
      sourceSizeBytes: zipBytes.byteLength,
      previewHtml: unpacked.previewHtml,
      previewEntries: unpacked.previewEntries,
      activeEntryIndex: 0,
      fileCount: unpacked.fileCount,
      entryFiles: unpacked.entryFiles,
      summary: {
        title: suggestedAppName,
        description: `Bundled ${files.length} web files`,
        headings: [],
        themeColor: '#0EA5E9',
        textExcerpt: '',
        fileCount: unpacked.fileCount,
        detectedFeatures: ['Multi-File App'],
        detectedPalette: ['#0EA5E9', '#0B111E'],
      },
      suggestedAppName,
    };
  }

  // Case 3: Single HTML file
  const htmlFile = files[0];
  if (!/\.(?:html?|txt)$/i.test(htmlFile.name)) {
    throw new Error('Select a .zip or .html file to open on mobile.');
  }

  const rawText = await htmlFile.text();
  const titleMatch = rawText.match(/<title[^>]*>([^<]+)<\/title>/i);
  const cleanedTitle = titleMatch ? titleMatch[1].trim() : '';
  const baseName = htmlFile.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  const suggestedAppName = (cleanedTitle || baseName || 'My Android App').slice(0, 40);

  return {
    kind: 'file',
    filename: htmlFile.name,
    base64: utf8ToB64(rawText),
    sourceSizeBytes: htmlFile.size,
    previewHtml: rawText,
    previewEntries: [
      {
        id: 'entry-0',
        label: suggestedAppName,
        filename: htmlFile.name,
        previewHtml: rawText,
      },
    ],
    activeEntryIndex: 0,
    fileCount: 1,
    entryFiles: [htmlFile.name],
    summary: {
      title: suggestedAppName,
      description: `Offline mobile HTML (${htmlFile.name})`,
      headings: [],
      themeColor: '#0EA5E9',
      textExcerpt: '',
      fileCount: 1,
      detectedFeatures: [],
      detectedPalette: ['#0EA5E9', '#0B111E'],
    },
    suggestedAppName,
  };
}

function buildBrandWidgetInjectionHtml(brandAd?: BrandAdSettings): string {
  if (!brandAd || brandAd.enabled === false || !brandAd.url) return '';
  const safeHref = brandAd.url.replace(/"/g, '&quot;');
  const safeLabel = (brandAd.label || 'Vexo').replace(/[<>&]/g, '');
  return `<a href="${safeHref}" target="_blank" rel="noopener noreferrer" style="position:fixed;right:12px;bottom:14px;z-index:2147483647;padding:7px 12px;border-radius:999px;background:rgba(15,23,42,0.9);border:1px solid rgba(56,189,248,0.5);color:#e0f2fe;font:600 11px/1 system-ui,sans-serif;text-decoration:none;box-shadow:0 6px 20px rgba(0,0,0,0.4);">${safeLabel}</a>`;
}

export function buildWebsiteWrapperHtml(
  websiteUrl: string,
  appName: string,
  brandAd?: BrandAdSettings
): string {
  const escapedTitle = appName.replace(/[<>&"']/g, '');
  const safeUrl = websiteUrl.replace(/"/g, '&quot;');
  const badgeHtml = buildBrandWidgetInjectionHtml(brandAd);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">
<title>${escapedTitle}</title>
<style>html,body,iframe{margin:0;padding:0;width:100%;height:100%;border:0;background:#0B111E;overflow:hidden;}</style>
</head>
<body>
<iframe id="vxFrame" src="${safeUrl}" allow="microphone;camera;geolocation;fullscreen;clipboard-read;clipboard-write" allowfullscreen></iframe>
${badgeHtml}
</body>
</html>`;
}

function injectBadgeIntoHtmlString(html: string, brandAd?: BrandAdSettings): string {
  const badge = buildBrandWidgetInjectionHtml(brandAd);
  if (!badge) return html;
  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, `${badge}</body>`);
  }
  return `${html}${badge}`;
}

function xorEncodeStrClient(text: string): { arr: number[]; key: number } {
  const rnd = new Uint8Array(1);
  crypto.getRandomValues(rnd);
  const key = (rnd[0] % 200) + 19;
  const arr: number[] = [];
  for (let i = 0; i < text.length; i++) {
    arr.push(text.charCodeAt(i) ^ ((key + i * 3) & 0xff));
  }
  return { arr, key };
}

function buildClientRuntimeGuardHtml(): string {
  const guardCode = `(function(){try{var d=document,w=window,nv=navigator;var b=function(e){e.preventDefault();return false;};var isEd=function(el){if(!el)return false;var t=(el.tagName||'').toUpperCase();return t==='INPUT'||t==='TEXTAREA'||t==='SELECT'||Boolean(el.isContentEditable);};['contextmenu','dragstart'].forEach(function(ev){d.addEventListener(ev,b,false);});['selectstart','copy','cut'].forEach(function(ev){d.addEventListener(ev,function(e){if(!isEd(e.target))return b(e);},false);});w.addEventListener('beforeprint',b,false);d.addEventListener('keydown',function(e){var k=(e.key||'').toUpperCase();if(k==='F12'||((e.ctrlKey||e.metaKey)&&e.shiftKey&&(k==='I'||k==='J'||k==='C'||k==='K'))||((e.ctrlKey||e.metaKey)&&(k==='U'||k==='S'||k==='P'))){e.preventDefault();return false;}},false);if(w.top!==w.self){try{w.top.location=w.self.location;}catch(_){d.documentElement.textContent='';return;}}var rt=['__frida','frida','__xposed','XposedBridge','__lsposed','__edxposed','__magisk','SubstrateHook','eruda','VConsole','__vconsole','__mt_inject','mtmanager','luckypatcher','gameguardian','httpcanary'];for(var i=0;i<rt.length;i++){if(rt[i] in w||rt[i] in d||nv.webdriver){d.documentElement.textContent='';return;}}if(typeof MutationObserver==='function'&&d.documentElement){var rx=/frida|xposed|substrate|lsposed|bin\\.mt|mt_inject|mtmanager|eruda|vconsole|spy-debugger|chii|modmenu|luckypatcher|gameguardian/i;var mo=new MutationObserver(function(ms){for(var m=0;m<ms.length;m++){var ad=ms[m].addedNodes;for(var k=0;k<ad.length;k++){var nd=ad[k];if(!nd||nd.nodeType!==1)continue;var s=(nd.getAttribute&&nd.getAttribute('src'))||'',id=nd.id||'',cl=typeof nd.className==='string'?nd.className:'';if(rx.test(s)||rx.test(id)||rx.test(cl)){d.documentElement.textContent='';mo.disconnect();return;}}}});mo.observe(d.documentElement,{childList:true,subtree:true});}}catch(_){}})();`;
  const r = new Uint8Array(2);
  crypto.getRandomValues(r);
  const k = (r[0] % 210) + 21;
  const step = (r[1] % 7) + 3;
  const bytes: number[] = [];
  for (let i = 0; i < guardCode.length; i++) {
    bytes.push(guardCode.charCodeAt(i) ^ ((k + i * step) & 0xff));
  }
  return `<script>(function(w){var f=''['\\x63\\x6f\\x6e\\x73\\x74\\x72\\x75\\x63\\x74\\x6f\\x72']['\\x66\\x72\\x6f\\x6d\\x43\\x68\\x61\\x72\\x43\\x6f\\x64\\x65'],a=[${bytes.join(',')}],s='';for(var i=0;i<a.length;i++){s+=f(a[i]^((${k}+i*${step})&255));}(0,w['\\x65\\x76\\x61\\x6c'])(s);})(typeof globalThis!=='undefined'?globalThis:this||self);</script>`;
}

export function shieldClientHtmlDocument(rawHtml: string): string {
  const cleaned = rawHtml
    .replace(/<!--(?!\[if[\s\S]*?\]>)[\s\S]*?-->/gi, '')
    .replace(/<meta[^>]+name=["'](?:author|developer|creator|generator)["'][^>]*>/gi, '')
    .replace(/<meta[^>]+content=["'][^"']*["'][^>]+name=["'](?:author|developer|creator|generator)["'][^>]*>/gi, '')
    .replace(/\/\*#\s*sourceMappingURL=.*?\*\//gi, '')
    .replace(/\/\/#\s*sourceMappingURL=.*$/gim, '');

  const guardTag = buildClientRuntimeGuardHtml();
  const guarded = /<head[^>]*>/i.test(cleaned)
    ? cleaned.replace(/<head([^>]*)>/i, `<head$1>${guardTag}`)
    : /<html[^>]*>/i.test(cleaned)
      ? cleaned.replace(/<html([^>]*)>/i, `<html$1><head>${guardTag}</head>`)
      : `<!doctype html><html><head><meta charset="utf-8">${guardTag}</head><body>${cleaned}</body></html>`;

  const plainBytes = new TextEncoder().encode(guarded);
  const key = new Uint8Array(32);
  const seed = new Uint8Array(4);
  crypto.getRandomValues(key);
  crypto.getRandomValues(seed);

  let st = ((seed[0] << 24) | (seed[1] << 16) | (seed[2] << 8) | seed[3]) >>> 0 || 0x9e3779b9;
  const enc = new Uint8Array(plainBytes.length);
  let prev = key[0] ^ seed[1];
  for (let i = 0; i < plainBytes.length; i++) {
    st = (st ^ ((st << 13) >>> 0)) >>> 0;
    st = (st ^ (st >>> 17)) >>> 0;
    st = (st ^ ((st << 5) >>> 0)) >>> 0;
    const m = (key[i % key.length] ^ (st & 0xff) ^ prev ^ ((i * 29) & 0xff)) & 0xff;
    enc[i] = (plainBytes[i] ^ m) & 0xff;
    prev = (prev + enc[i] + key[i % key.length]) & 0xff;
  }

  const b64 = uint8ToB64(enc).replace(/=+$/, '');
  const splitN = 6;
  const stepLen = Math.max(1, Math.floor(b64.length / splitN));
  const chunks: string[] = [];
  for (let i = 0; i < splitN; i++) {
    const start = i * stepLen;
    const end = i === splitN - 1 ? b64.length : (i + 1) * stepLen;
    chunks.push(b64.slice(start, end));
  }

  const docX = xorEncodeStrClient('document');
  const wrX = xorEncodeStrClient('write');
  const opX = xorEncodeStrClient('open');
  const clX = xorEncodeStrClient('close');
  const scX = xorEncodeStrClient('scripts');
  const csX = xorEncodeStrClient('currentScript');
  const hdX = xorEncodeStrClient('head');
  const bdX = xorEncodeStrClient('body');
  const chX = xorEncodeStrClient('children');
  const gaX = xorEncodeStrClient('getAttribute');
  const cnX = xorEncodeStrClient('content');
  const dvX = xorEncodeStrClient('@PAPA_X_20');
  const natX = xorEncodeStrClient('[native code]');
  const deX = xorEncodeStrClient('documentElement');
  const tcX = xorEncodeStrClient('textContent');

  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><meta name="author" content="@PAPA_X_20"><meta name="developer" content="@PAPA_X_20"><style>html,body{margin:0;padding:0;height:100%;background:transparent;}</style></head><body><script>(function(w){'use strict';var f=''['\\x63\\x6f\\x6e\\x73\\x74\\x72\\x75\\x63\\x74\\x6f\\x72']['\\x66\\x72\\x6f\\x6d\\x43\\x68\\x61\\x72\\x43\\x6f\\x64\\x65'],xd=function(a,k){var r='';for(var i=0;i<a.length;i++){r+=f(a[i]^((k+i*3)&255));}return r;};var d=w[xd([${docX.arr.join(',')}],${docX.key})],wr=xd([${wrX.arr.join(',')}],${wrX.key}),op=xd([${opX.arr.join(',')}],${opX.key}),cl=xd([${clX.arr.join(',')}],${clX.key}),sc=xd([${scX.arr.join(',')}],${scX.key}),cs=xd([${csX.arr.join(',')}],${csX.key}),hd=xd([${hdX.arr.join(',')}],${hdX.key}),bd=xd([${bdX.arr.join(',')}],${bdX.key}),ch=xd([${chX.arr.join(',')}],${chX.key}),ga=xd([${gaX.arr.join(',')}],${gaX.key}),cn=xd([${cnX.arr.join(',')}],${cnX.key}),dv=xd([${dvX.arr.join(',')}],${dvX.key}),nat=xd([${natX.arr.join(',')}],${natX.key});var wp=function(){try{d[xd([${deX.arr.join(',')}],${deX.key})][xd([${tcX.arr.join(',')}],${tcX.key})]='';}catch(_){}};if(!d||d[wr].toString().indexOf(nat)===-1||d[op].toString().indexOf(nat)===-1||!d[sc]||d[sc].length!==1||d[sc][0]!==d[cs]||!d[hd]||!d[hd][ch]||d[hd][ch].length!==5||!d[bd]||!d[bd][ch]||d[bd][ch].length!==1||d[hd][ch][2][ga](cn)!==dv||d[hd][ch][3][ga](cn)!==dv){wp();return;}var k=[${Array.from(key).join(',')}],sd=[${Array.from(seed).join(',')}],p=${chunks.map((c) => JSON.stringify(c)).join('+')};while(p.length%4){p+='=';}var bin=w.atob(p),c=new Uint8Array(bin.length);for(var i=0;i<bin.length;i++){c[i]=bin.charCodeAt(i);}var st=(((sd[0]<<24)|(sd[1]<<16)|(sd[2]<<8)|sd[3])>>>0)||0x9e3779b9,pv=k[0]^sd[1],o=new Uint8Array(c.length);for(var j=0;j<c.length;j++){st=(st^((st<<13)>>>0))>>>0;st=(st^(st>>>17))>>>0;st=(st^((st<<5)>>>0))>>>0;var kb=k[j%k.length],m=(kb^(st&255)^pv^((j*29)&255))&255;o[j]=(c[j]^m)&255;pv=(pv+c[j]+kb)&255;}k=sd=null;var html=new TextDecoder('utf-8').decode(o);d[op]();d[wr](html);d[cl]();})(typeof globalThis!=='undefined'?globalThis:this||self);</script></body></html>`;
}

function buildCanvasIconPngBlob(appName: string): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 512;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(null);
        return;
      }
      const grad = ctx.createLinearGradient(0, 0, 512, 512);
      grad.addColorStop(0, '#0F172A');
      grad.addColorStop(1, '#0284C7');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 512, 512);

      const initials =
        (appName || 'VX')
          .trim()
          .split(/\s+/)
          .map((w) => w[0] || '')
          .join('')
          .toUpperCase()
          .slice(0, 2) || 'VX';
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 200px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(initials, 256, 268);

      canvas.toBlob(
        (b) => resolve(b && b.size > 0 ? b : null),
        'image/png'
      );
    } catch {
      resolve(null);
    }
  });
}

async function normalizeAnyIconBase64ToPngBlob(iconBase64: string): Promise<Blob | null> {
  try {
    const cleanB64 = iconBase64.includes(',') ? iconBase64.split(',')[1] || '' : iconBase64;
    const bytes = b64ToUint8(cleanB64);
    if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50) {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      return new Blob([copy.buffer], { type: 'image/png' });
    }
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const srcUrl = URL.createObjectURL(new Blob([copy.buffer]));
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image decode failed'));
        el.src = srcUrl;
      });
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 512;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, 512, 512);
      return await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b && b.size > 0 ? b : null), 'image/png')
      );
    } finally {
      URL.revokeObjectURL(srcUrl);
    }
  } catch {
    return null;
  }
}

export async function generateLocalFallbackIconBase64(appName: string): Promise<string> {
  const blob = await buildCanvasIconPngBlob(appName);
  if (!blob) throw new Error('Unable to generate app icon.');
  const buf = new Uint8Array(await blob.arrayBuffer());
  return uint8ToB64(buf);
}

export async function compileApkDirectViaWorker(opts: {
  appName: string;
  htmlContent?: string;
  sourceBase64?: string;
  filename?: string;
  websiteUrl?: string;
  iconBase64?: string;
  capabilities?: AppCapabilitiesConfig;
  brandAd?: BrandAdSettings;
}): Promise<VerifiedApkDownloadResult & { packageName: string }> {
  const cleanName = opts.appName.trim().slice(0, 48) || 'Vexo App';
  const slug =
    cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '')
      .slice(0, 18) || 'mobileapp';
  const packageName = `com.vexo.${slug}${Math.floor(100 + Math.random() * 899)}`;

  let payloadBlob: Blob;
  let uploadName = opts.filename || 'index.html';
  const isZipSource = uploadName.toLowerCase().endsWith('.zip') && Boolean(opts.sourceBase64);

  if (opts.websiteUrl) {
    const html = shieldClientHtmlDocument(
      buildWebsiteWrapperHtml(opts.websiteUrl, cleanName, opts.brandAd)
    );
    payloadBlob = new Blob([html], { type: 'text/html' });
    uploadName = 'index.html';
  } else if (isZipSource && opts.sourceBase64) {
    const bytes = b64ToUint8(opts.sourceBase64);
    const unzipped = unzipSync(bytes);
    const protectedEntries: Record<string, Uint8Array> = {};
    for (const [entryName, entryBytes] of Object.entries(unzipped)) {
      if (!entryName || entryName.includes('..') || /\.map$/i.test(entryName)) continue;
      if (/\.html?$/i.test(entryName)) {
        const htmlTxt = injectBadgeIntoHtmlString(strFromU8(entryBytes), opts.brandAd);
        protectedEntries[entryName] = strToU8(shieldClientHtmlDocument(htmlTxt));
      } else {
        protectedEntries[entryName] = entryBytes;
      }
    }
    const zipped = zipSync(protectedEntries);
    const copy = new Uint8Array(zipped.byteLength);
    copy.set(zipped);
    payloadBlob = new Blob([copy.buffer], { type: 'application/zip' });
    uploadName = uploadName.toLowerCase().endsWith('.zip') ? uploadName : 'app.zip';
  } else if (opts.htmlContent) {
    const finalHtml = shieldClientHtmlDocument(
      injectBadgeIntoHtmlString(opts.htmlContent, opts.brandAd)
    );
    payloadBlob = new Blob([finalHtml], { type: 'text/html' });
    uploadName = uploadName.toLowerCase().endsWith('.html') ? uploadName : 'index.html';
  } else if (opts.sourceBase64) {
    const bytes = b64ToUint8(opts.sourceBase64);
    const isZip = uploadName.toLowerCase().endsWith('.zip');
    if (isZip) {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      payloadBlob = new Blob([copy.buffer], { type: 'application/zip' });
    } else {
      const shieldedHtml = shieldClientHtmlDocument(
        injectBadgeIntoHtmlString(strFromU8(bytes), opts.brandAd)
      );
      payloadBlob = new Blob([shieldedHtml], { type: 'text/html' });
    }
  } else {
    throw new Error('No HTML, ZIP, or Website URL provided to compile.');
  }

  let iconBlob: Blob | null = null;
  if (opts.iconBase64) {
    iconBlob = await normalizeAnyIconBase64ToPngBlob(opts.iconBase64);
  }
  if (!iconBlob) {
    iconBlob = await buildCanvasIconPngBlob(cleanName);
  }

  const form = new FormData();
  form.append('app_name', cleanName);
  form.append('package_name', packageName);
  form.append('html', payloadBlob, uploadName);
  if (iconBlob && iconBlob.size > 0) {
    form.append('icon', iconBlob, 'icon.png');
  }

  // Must use credentials: 'omit' because worker returns Access-Control-Allow-Origin: *
  const resp = await fetch(DIRECT_APK_COMPILER_URL, {
    method: 'POST',
    credentials: 'omit',
    body: form,
  });
  const ct = resp.headers.get('content-type') || '';
  if (!resp.ok || !ct.includes('application/vnd.android.package-archive')) {
    const msg = await resp.text().catch(() => '');
    throw new Error(msg || `Direct mobile APK build failed (${resp.status}).`);
  }

  const ab = await resp.arrayBuffer();
  const safeName = sanitizeApkFilename(cleanName);
  const dl = await saveVerifiedApkBuffer(ab, safeName, ct);
  return {
    ...dl,
    packageName,
  };
}
