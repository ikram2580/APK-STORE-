import dns from 'node:dns/promises';
import net from 'node:net';
import { resolveGitHubRepoPreview } from './githubPreview.ts';
import {
  analyzeTextCapabilities,
  AppCapabilitiesConfig,
  extractHtmlUiBlueprint,
  HtmlUiBlueprint,
} from './securityShield.ts';

export interface WebsiteBundleResult {
  filename: string;
  bytes: Buffer;
  normalizedUrl: string;
  finalUrl: string;
  hostname: string;
  siteTitle: string;
  siteDescription: string;
  themeColor: string;
  mode: 'embed' | 'redirect';
  renderInlineHtml?: boolean;
  githubWarning?: string;
  probeSucceeded: boolean;
  capabilities: AppCapabilitiesConfig;
}

interface WebsiteProbeResult {
  finalUrl: string;
  title: string;
  description: string;
  themeColor: string;
  headings: string[];
  textSample: string;
  embedBlocked: boolean;
  probeSucceeded: boolean;
  uiBlueprint?: HtmlUiBlueprint;
  capabilities?: AppCapabilitiesConfig;
}

const DISALLOWED_BARE_EXTENSIONS = new Set([
  'html',
  'htm',
  'zip',
  'apk',
  'xapk',
  'apks',
  'apkm',
  'aab',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'svg',
  'json',
  'js',
  'ts',
  'css',
  'txt',
  'pdf',
]);

function isPrivateOrReservedIp(rawHostOrIp: string): boolean {
  const cleaned = rawHostOrIp.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (!cleaned) return true;

  if (
    cleaned === 'localhost' ||
    cleaned.endsWith('.localhost') ||
    cleaned.endsWith('.local') ||
    cleaned.endsWith('.internal') ||
    cleaned.endsWith('.arpa')
  ) {
    return true;
  }

  let ipTarget = cleaned;
  if (ipTarget.startsWith('::ffff:')) {
    ipTarget = ipTarget.slice('::ffff:'.length);
  }

  const family = net.isIP(ipTarget);
  if (family === 4) {
    const parts = ipTarget.split('.').map((n) => parseInt(n, 10));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a === 127) return true; // loopback 127.0.0.0/8
    if (a === 169 && b === 254) return true; // link-local / cloud metadata 169.254.0.0/16
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918 172.16.0.0/12
    if (a === 192 && b === 0 && parts[2] === 0) return true; // IETF protocol assignments
    if (a === 192 && b === 0 && parts[2] === 2) return true; // TEST-NET-1
    if (a === 192 && b === 168) return true; // RFC1918 192.168.0.0/16
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
    if (a >= 224) return true; // multicast & reserved
    return false;
  }

  if (family === 6) {
    if (ipTarget === '::' || ipTarget === '::1') return true;
    if (ipTarget.startsWith('fc') || ipTarget.startsWith('fd')) return true; // ULA fc00::/7
    if (/^fe[89ab][0-9a-f]/i.test(ipTarget) || ipTarget.startsWith('fe80:')) return true; // link-local
    if (ipTarget.startsWith('ff')) return true; // multicast
    return false;
  }

  return false;
}

export function normalizeWebsiteInputUrl(raw: string): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed || trimmed.length > 1024 || /\s/.test(trimmed)) {
    return null;
  }
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code < 32 || (code >= 127 && code <= 159)) {
      return null;
    }
  }

  let candidate = trimmed;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
  const hasUnknownScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https?:\/\//i.test(trimmed);

  if (hasUnknownScheme) {
    return null;
  }

  if (!hasScheme) {
    // Reject obvious bare filenames (e.g. "index.html", "app.zip", "my.apk")
    const hostPortion = trimmed.split(/[/?#]/)[0].split(':')[0].toLowerCase();
    const lastLabel = hostPortion.includes('.') ? hostPortion.split('.').pop() || '' : '';
    if (!trimmed.includes('/') && DISALLOWED_BARE_EXTENSIONS.has(lastLabel)) {
      return null;
    }
    const bareDomainRegex =
      /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+(?::\d{1,5})?(?:[/?#].*)?$/i;
    if (!bareDomainRegex.test(trimmed)) {
      return null;
    }
    candidate = `https://${trimmed}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    if (!host || (!host.includes('.') && net.isIP(host) === 0)) {
      return null;
    }
    if (isPrivateOrReservedIp(host)) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

async function assertSafePublicUrl(urlString: string): Promise<URL> {
  const parsed = new URL(urlString);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS website links are supported.');
  }
  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrReservedIp(host)) {
    throw new Error('Private, local, or loopback addresses cannot be packaged.');
  }
  if (net.isIP(host.replace(/^\[|\]$/g, '')) === 0) {
    const resolved = await dns.lookup(host, { all: true, verbatim: true });
    if (!resolved || resolved.length === 0) {
      throw new Error('Website domain could not be resolved.');
    }
    for (const addr of resolved) {
      if (isPrivateOrReservedIp(addr.address)) {
        throw new Error('Website resolves to a restricted internal network address.');
      }
    }
  }
  return parsed;
}

function escapeHtmlText(value: string): string {
  return (value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlAttr(value: string): string {
  return escapeHtmlText(value).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function decodeHtmlEntitiesQuick(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&nbsp;/gi, ' ');
}

function detectEmbedBlocked(headers: Headers): boolean {
  const xfo = (headers.get('x-frame-options') || '').toLowerCase();
  if (xfo.includes('deny') || xfo.includes('sameorigin')) {
    return true;
  }
  const csp = (headers.get('content-security-policy') || '').toLowerCase();
  if (csp.includes('frame-ancestors')) {
    const match = /frame-ancestors\s+([^;]+)/i.exec(csp);
    if (match) {
      const directive = match[1].trim();
      if (directive !== '*' && !directive.split(/\s+/).includes('*')) {
        return true;
      }
    }
  }
  return false;
}

async function readUpToBytes(resp: Response, maxBytes: number): Promise<string> {
  if (!resp.body) return '';
  const reader = resp.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { value, done } = await reader.read();
      if (done || !value) break;
      const take = Math.min(value.byteLength, maxBytes - total);
      chunks.push(take === value.byteLength ? value : value.subarray(0, take));
      total += take;
      if (total >= maxBytes) break;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function fetchWebsiteMetadata(targetUrl: string): Promise<WebsiteProbeResult> {
  let currentUrl = targetUrl;
  let resp: Response | null = null;

  try {
    for (let hop = 0; hop <= 3; hop++) {
      await assertSafePublicUrl(currentUrl);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5500);
      try {
        resp = await fetch(currentUrl, {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          },
        });
      } finally {
        clearTimeout(timer);
      }

      if (resp.status >= 300 && resp.status < 400) {
        const loc = resp.headers.get('location');
        await resp.body?.cancel().catch(() => undefined);
        if (!loc) break;
        const resolvedNext = new URL(loc, currentUrl).toString();
        if (!normalizeWebsiteInputUrl(resolvedNext)) {
          break;
        }
        currentUrl = resolvedNext;
        continue;
      }
      break;
    }

    if (!resp) {
      return {
        finalUrl: currentUrl,
        title: '',
        description: '',
        themeColor: '',
        headings: [],
        textSample: '',
        embedBlocked: false,
        probeSucceeded: false,
      };
    }

    const embedBlocked = detectEmbedBlocked(resp.headers);
    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    let html = '';
    if (contentType.includes('html') || contentType === '') {
      html = await readUpToBytes(resp, 245_760);
    } else {
      await resp.body?.cancel().catch(() => undefined);
    }

    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
    const ogTitleMatch =
      /<meta[^>]+(?:property|name)=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(html) ||
      /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']og:title["']/i.exec(html);
    const descMatch =
      /<meta[^>]+name=["'](?:description|og:description)["'][^>]+content=["']([^"']+)["']/i.exec(
        html
      ) ||
      /<meta[^>]+content=["']([^"']+)["'][^>]+name=["'](?:description|og:description)["']/i.exec(
        html
      );
    const themeMatch =
      /<meta[^>]+name=["']theme-color["'][^>]+content=["'](#[0-9a-f]{3,8})["']/i.exec(html) ||
      /<meta[^>]+content=["'](#[0-9a-f]{3,8})["'][^>]+name=["']theme-color["']/i.exec(html);

    const headings: string[] = [];
    const hRegex = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi;
    let hm: RegExpExecArray | null;
    while ((hm = hRegex.exec(html)) !== null && headings.length < 6) {
      const cleanH = decodeHtmlEntitiesQuick(hm[1].replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();
      if (cleanH.length >= 2 && cleanH.length <= 120) {
        headings.push(cleanH);
      }
    }

    const bodyOnly = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ');
    const textSample = decodeHtmlEntitiesQuick(bodyOnly).replace(/\s+/g, ' ').trim().slice(0, 600);

    const title = decodeHtmlEntitiesQuick(
      (titleMatch?.[1] || ogTitleMatch?.[1] || '').replace(/\s+/g, ' ').trim()
    ).slice(0, 100);
    const description = decodeHtmlEntitiesQuick(
      (descMatch?.[1] || '').replace(/\s+/g, ' ').trim()
    ).slice(0, 220);
    const themeColor = themeMatch?.[1] || '';

    const hexColors = (html.slice(0, 60_000).match(/#[0-9a-fA-F]{6}\b/g) || []).filter(
      (c) => c.toLowerCase() !== '#ffffff' && c.toLowerCase() !== '#000000'
    );
    const uiBlueprint = html
      ? extractHtmlUiBlueprint(html, {
          palette: hexColors.slice(0, 4),
          themeColor,
          headings,
          title,
          description,
          features: ['Live Website Shell'],
        })
      : undefined;

    let spaBundleSample = '';
    try {
      const originHost = new URL(currentUrl).hostname.toLowerCase();
      const scriptHrefs: string[] = [];
      const addAssetUrl = (rawRef: string) => {
        try {
          const absUrl = new URL(rawRef, currentUrl);
          if (
            (absUrl.protocol === 'https:' || absUrl.protocol === 'http:') &&
            absUrl.hostname.toLowerCase() === originHost &&
            !scriptHrefs.includes(absUrl.toString())
          ) {
            scriptHrefs.push(absUrl.toString());
          }
        } catch {
          // ignore malformed asset URL
        }
      };
      const scriptTagRegex = /<script\b[^>]*\bsrc=["']([^"']+\.(?:m?js)(?:\?[^"']*)?)["']/gi;
      let sm: RegExpExecArray | null;
      while ((sm = scriptTagRegex.exec(html)) !== null && scriptHrefs.length < 3) {
        addAssetUrl(sm[1]);
      }
      const preloadRegex =
        /<link\b[^>]*\brel=["'][^"']*modulepreload[^"']*["'][^>]*\bhref=["']([^"']+\.(?:m?js)(?:\?[^"']*)?)["']/gi;
      const preloads: string[] = [];
      while ((sm = preloadRegex.exec(html)) !== null) {
        preloads.push(sm[1]);
      }
      for (let pi = preloads.length - 1; pi >= 0 && scriptHrefs.length < 5; pi--) {
        addAssetUrl(preloads[pi]);
      }
      if (scriptHrefs.length > 0) {
        const fetchedChunks = await Promise.all(
          scriptHrefs.map(async (jsUrl) => {
            try {
              await assertSafePublicUrl(jsUrl);
              const ctrl = new AbortController();
              const tm = setTimeout(() => ctrl.abort(), 2200);
              try {
                const jr = await fetch(jsUrl, {
                  method: 'GET',
                  redirect: 'manual',
                  signal: ctrl.signal,
                  headers: { Accept: 'application/javascript,text/javascript,*/*' },
                });
                if (!jr.ok) {
                  await jr.body?.cancel().catch(() => undefined);
                  return '';
                }
                return await readUpToBytes(jr, 180_000);
              } finally {
                clearTimeout(tm);
              }
            } catch {
              return '';
            }
          })
        );
        spaBundleSample = fetchedChunks.filter(Boolean).join('\n').slice(0, 380_000);
      }
    } catch {
      spaBundleSample = '';
    }

    const capabilities = analyzeTextCapabilities(
      `${html}\n${title}\n${description}\n${headings.join(' ')}\n${spaBundleSample}`,
      true
    );

    return {
      finalUrl: currentUrl,
      title,
      description,
      themeColor,
      headings,
      textSample,
      embedBlocked,
      probeSucceeded: resp.status > 0 && resp.status < 500,
      uiBlueprint,
      capabilities,
    };
  } catch {
    return {
      finalUrl: currentUrl,
      title: '',
      description: '',
      themeColor: '',
      headings: [],
      textSample: '',
      embedBlocked: false,
      probeSucceeded: false,
      capabilities: analyzeTextCapabilities('', true),
    };
  }
}

export async function buildWebsiteApkBundle(
  rawUrl: string,
  appName: string
): Promise<WebsiteBundleResult> {
  const normalizedUrl = normalizeWebsiteInputUrl(rawUrl);
  if (!normalizedUrl) {
    throw new Error('Please send a valid http:// or https:// website URL (e.g. https://example.com).');
  }

  // Validate DNS early so private/internal hosts are always rejected clearly
  await assertSafePublicUrl(normalizedUrl);

  const ghResolved = await resolveGitHubRepoPreview(normalizedUrl);
  if (ghResolved) {
    const ghCaps = analyzeTextCapabilities(
      `${ghResolved.html}\n${ghResolved.title}\n${ghResolved.description}`,
      true
    );
    const safeGhBase = `${ghResolved.owner}_${ghResolved.repo}`
      .replace(/[^a-z0-9.-]+/gi, '_')
      .slice(0, 48);
    return {
      filename: `${safeGhBase}_index.html`,
      bytes: Buffer.from(ghResolved.html, 'utf8'),
      normalizedUrl,
      finalUrl: ghResolved.rawBaseUrl + pathBaseFromEntry(ghResolved.entryPath),
      hostname: `${ghResolved.owner}.github.io`,
      siteTitle: ghResolved.title || appName || ghResolved.repo,
      siteDescription: ghResolved.description,
      themeColor: /^#[0-9a-f]{3,8}$/i.test(ghResolved.themeColor)
        ? ghResolved.themeColor
        : '#0EA5E9',
      mode: 'embed',
      renderInlineHtml: true,
      githubWarning: ghResolved.unbuiltSpaWarning,
      probeSucceeded: true,
      capabilities: ghCaps,
    };
  }

  const probe = await fetchWebsiteMetadata(normalizedUrl);
  const parsed = new URL(probe.finalUrl || normalizedUrl);
  const hostname = parsed.hostname.replace(/^www\./i, '');
  const safeFileBase =
    hostname
      .replace(/[^a-z0-9.-]+/gi, '_')
      .replace(/^[._-]+|[._-]+$/g, '')
      .slice(0, 48) || 'website';

  const siteTitle = probe.title || appName || hostname;
  const siteDescription = probe.description || `Android Web Application for ${hostname}`;
  const themeColor = /^#[0-9a-f]{3,8}$/i.test(probe.themeColor) ? probe.themeColor : '#0b1220';
  const mode: 'embed' | 'redirect' = probe.embedBlocked ? 'redirect' : 'embed';

  const urlStr = parsed.toString();
  const urlXorKey = (Math.floor(Math.random() * 200) + 27) & 0xff;
  const urlEncodedArr: number[] = [];
  for (let i = 0; i < urlStr.length; i++) {
    urlEncodedArr.push(urlStr.charCodeAt(i) ^ ((urlXorKey + i * 5) & 0xff));
  }
  const urlDecoderJs = `(function(a,k){var s='';for(var i=0;i<a.length;i++){s+=String.fromCharCode(a[i]^((k+i*5)&255));}return s;})([${urlEncodedArr.join(',')}],${urlXorKey})`;

  const semanticHintText = [siteTitle, siteDescription, ...probe.headings, probe.textSample]
    .filter(Boolean)
    .join(' · ')
    .slice(0, 900);
  const detectedCaps =
    probe.capabilities ||
    analyzeTextCapabilities(`${siteTitle} ${siteDescription} ${probe.headings.join(' ')}`, true);
  const capsMetaTag = `\n<meta name="vx-caps-meta" content="${Buffer.from(JSON.stringify(detectedCaps), 'utf8').toString('base64')}">`;
  const uiMetaTag = probe.uiBlueprint
    ? `\n<meta name="vx-ui-meta" content="${Buffer.from(JSON.stringify(probe.uiBlueprint), 'utf8').toString('base64')}">${capsMetaTag}`
    : capsMetaTag;

  const displayTitle = escapeHtmlText((appName || 'Mobile App').slice(0, 80));
  const offlineCss =
    `#vx-off{position:fixed;inset:0;z-index:2147483640;display:none;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:28px;text-align:center;background:radial-gradient(circle at top,rgba(56,189,248,0.14),${escapeHtmlAttr(themeColor)} 70%);color:#f8fafc;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;}` +
    `#vx-off.on{display:flex;}` +
    `.vx-ico{width:62px;height:62px;border-radius:18px;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.14);}` +
    `.vx-t{margin:0;font-size:19px;font-weight:700;letter-spacing:-0.01em;}` +
    `.vx-d{margin:0;font-size:13.5px;line-height:1.5;color:#cbd5e1;max-width:290px;}` +
    `.vx-btn{margin-top:6px;padding:11px 26px;border:0;border-radius:12px;background:#38bdf8;color:#082f49;font-size:14px;font-weight:700;cursor:pointer;box-shadow:0 6px 18px rgba(56,189,248,0.28);}` +
    `.vx-btn:active{transform:scale(0.97);}`;
  const offlineMarkup =
    `<section id="vx-off" aria-live="polite">` +
    `<div class="vx-ico"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="2" y1="2" x2="22" y2="22"/><path d="M8.5 16.5a5 5 0 0 1 7 0"/><path d="M2 8.82a15 15 0 0 1 4.17-2.65"/><path d="M10.66 5c4.01-.36 8.14.9 11.34 3.76"/><path d="M16.85 11.25a10 10 0 0 1 2.22 1.68"/><path d="M5 13a10 10 0 0 1 5.24-2.76"/><line x1="12" y1="20" x2="12.01" y2="20"/></svg></div>` +
    `<h2 class="vx-t">${displayTitle}</h2>` +
    `<p class="vx-d">ইন্টারনেট সংযোগ পাওয়া যায়নি। Wi-Fi বা মোবাইল ডেটা চালু করে আবার চেষ্টা করুন।</p>` +
    `<button id="vx-retry" type="button" class="vx-btn">Retry</button>` +
    `</section>`;

  const iframeAllowPolicy =
    'accelerometer; autoplay; camera; clipboard-read; clipboard-write; display-capture; encrypted-media; fullscreen; geolocation; gyroscope; hid; magnetometer; microphone; midi; payment; picture-in-picture; screen-wake-lock; serial; speaker-selection; storage-access; usb; web-share; window-management';

  const noCacheMeta =
    `\n<meta http-equiv="Cache-Control" content="no-cache, no-store, must-revalidate">\n` +
    `<meta http-equiv="Pragma" content="no-cache">\n` +
    `<meta http-equiv="Expires" content="0">`;

  const html =
    mode === 'embed'
      ? `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">
<meta name="theme-color" content="${escapeHtmlAttr(themeColor)}">
<meta name="description" content="${escapeHtmlAttr(siteDescription)}">${noCacheMeta}${uiMetaTag}
<title>${displayTitle}</title>
<style>
  html,body{margin:0;padding:0;width:100%;height:100%;background:${escapeHtmlAttr(themeColor)};overflow:hidden;-webkit-tap-highlight-color:transparent;touch-action:manipulation;}
  #app-frame{position:fixed;inset:0;width:100%;height:100%;height:100dvh;border:0;display:block;background:${escapeHtmlAttr(themeColor)};transform:translateZ(0);-webkit-transform:translateZ(0);will-change:transform;-webkit-overflow-scrolling:touch;}
  ${offlineCss}
</style>
</head>
<body>
<p data-vx-hint="1" style="display:none">${escapeHtmlText(semanticHintText)}</p>
<iframe
  id="app-frame"
  loading="eager"
  title="${displayTitle}"
  allow="${iframeAllowPolicy}"
  allowfullscreen
  referrerpolicy="no-referrer-when-downgrade"></iframe>
${offlineMarkup}
<script>
(function(){
  var frame=document.getElementById('app-frame');
  var offBox=document.getElementById('vx-off');
  var retryBtn=document.getElementById('vx-retry');
  var target=${urlDecoderJs};
  var lastSync=Date.now();
  var hiddenAt=0;
  var syncing=false;
  function showOff(){
    if(frame){frame.setAttribute('src','about:blank');}
    if(offBox){offBox.classList.add('on');}
  }
  function loadFrame(){
    if(!frame)return;
    lastSync=Date.now();
    if(offBox){offBox.classList.remove('on');}
    try{frame.src=target;}catch(_){frame.setAttribute('src',target);}
  }
  function probeNet(reloadAfter){
    if(navigator.onLine===false){showOff();return;}
    if(syncing)return;
    syncing=true;
    try{
      if(typeof fetch==='function'){
        var ctrl=typeof AbortController==='function'?new AbortController():null;
        var tm=ctrl?setTimeout(function(){try{ctrl.abort();}catch(_){}},3500):0;
        fetch(target,{mode:'no-cors',cache:'reload',signal:ctrl?ctrl.signal:undefined})
          .then(function(){
            if(tm)clearTimeout(tm);
            syncing=false;
            if(reloadAfter){loadFrame();}
          })
          .catch(function(){
            if(tm)clearTimeout(tm);
            syncing=false;
            showOff();
          });
      }else{
        syncing=false;
        if(reloadAfter){loadFrame();}
      }
    }catch(_){syncing=false;}
  }
  function boot(){
    if(navigator.onLine===false){showOff();return;}
    loadFrame();
    probeNet(false);
  }
  if(frame){frame.addEventListener('error',showOff,false);}
  if(retryBtn){retryBtn.addEventListener('click',function(){probeNet(true);},false);}
  window.addEventListener('offline',showOff,false);
  window.addEventListener('online',function(){probeNet(true);},false);
  window.addEventListener('pageshow',function(e){if(e&&e.persisted){probeNet(true);}},false);
  document.addEventListener('visibilitychange',function(){
    if(document.hidden){hiddenAt=Date.now();return;}
    if(navigator.onLine===false){showOff();return;}
    var now=Date.now();
    if((hiddenAt&&now-hiddenAt>=15000)||(now-lastSync>=60000)){
      hiddenAt=0;
      probeNet(true);
    }
  },false);
  boot();
})();
</script>
</body>
</html>`
      : `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">
<meta name="theme-color" content="${escapeHtmlAttr(themeColor)}">
<meta name="description" content="${escapeHtmlAttr(siteDescription)}">${noCacheMeta}${uiMetaTag}
<title>${displayTitle}</title>
<style>
  html,body{margin:0;padding:0;width:100%;height:100%;background:${escapeHtmlAttr(themeColor)};overflow:hidden;}
  ${offlineCss}
</style>
</head>
<body>
<p data-vx-hint="1" style="display:none">${escapeHtmlText(semanticHintText)}</p>
${offlineMarkup}
<script>
(function(){
  var offBox=document.getElementById('vx-off');
  var retryBtn=document.getElementById('vx-retry');
  var target=${urlDecoderJs};
  function showOff(){if(offBox){offBox.classList.add('on');}}
  function go(){try{window.location.replace(target);}catch(_){window.location.href=target;}}
  function launch(){
    if(navigator.onLine===false){showOff();return;}
    if(typeof fetch!=='function'){go();return;}
    var ctrl=typeof AbortController==='function'?new AbortController():null;
    var tm=setTimeout(function(){if(ctrl){try{ctrl.abort();}catch(_){}}showOff();},2800);
    fetch(target,{mode:'no-cors',cache:'reload',signal:ctrl?ctrl.signal:undefined})
      .then(function(){clearTimeout(tm);go();})
      .catch(function(){clearTimeout(tm);showOff();});
  }
  if(retryBtn){retryBtn.addEventListener('click',launch,false);}
  window.addEventListener('offline',showOff,false);
  window.addEventListener('online',launch,false);
  window.addEventListener('pageshow',function(e){if(e&&e.persisted){launch();}},false);
  launch();
})();
</script>
</body>
</html>`;

  return {
    filename: `${safeFileBase}_website.html`,
    bytes: Buffer.from(html, 'utf8'),
    normalizedUrl,
    finalUrl: urlStr,
    hostname,
    siteTitle,
    siteDescription,
    themeColor,
    mode,
    renderInlineHtml: false,
    probeSucceeded: probe.probeSucceeded,
    capabilities: detectedCaps,
  };
}

function pathBaseFromEntry(entryPath: string): string {
  const parts = (entryPath || '').split('/');
  return parts[parts.length - 1] || 'index.html';
}
