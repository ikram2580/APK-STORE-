import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import AdmZip from 'adm-zip';
import { Resvg } from '@resvg/resvg-js';
import {
  AD_BANNER_PRESETS,
  BrandAdCorner,
  BrandAdPosition,
  BrandAdPreset,
  BrandAdStyle,
  compressAdLogoPngDataUrl,
} from './adPresetStyles.ts';
import { generateAiLogoFromSite } from './aiLogoGenerator.ts';
import { extractAndAnalyzePackage } from './apkExtractor.ts';
import { renderInsideAppPreviewPng, renderLaunchPreviewPng } from './appPreviewRenderer.ts';
import {
  getBuildFullArchive,
  getRecentBuilds,
  getStudioPolicyConfig,
  recordCompletedBuild,
} from './botStore.ts';
import {
  createHostPairingCode,
  getActiveHostSessionCount,
  HOST_EMAIL,
  issueHostSessionToken,
  redeemHostPairingCode,
  revokeAllHostSessions,
  verifyHostBearerToken,
} from './googleAuthSync.ts';
import { trustedStudioCorsMiddleware } from './trustedCors.ts';
import {
  analyzeProjectCapabilities,
  AppCapabilitiesConfig,
  applySecurityShield,
  BrandAdConfig,
  CAPABILITY_ITEMS,
  extractHtmlSummary,
} from './securityShield.ts';
import {
  buildStealthPackageName,
  CREATOR_BUILD_API_URL,
  ensureTelegramBotActive,
} from './telegramBot.ts';
import { buildWebsiteApkBundle, normalizeWebsiteInputUrl } from './websiteToApp.ts';
import { buildMobileStudioZipPackage } from './mobileStudioBundle.ts';
import {
  bumpSemver,
  createOrRegisterOtaApp,
  generateAppId,
  getOtaApp,
  getStudioSelfReleaseConfig,
  isValidOtaId,
  OtaUpdateMode,
  saveStudioSelfApkBinary,
} from './otaStore.ts';
import {
  createRateLimitMiddleware,
  deriveAppClientToken,
  recordUnauthorizedBlocked,
} from './serverHardening.ts';
import { getDefaultEnabledTechModuleIds } from './techModules.ts';
import {
  buildGitHubPagesZip,
  deletePublishedPreview,
  listPublishedPreviews,
  publishBundleToGitHubRepo,
  publishLivePreview,
} from './githubPreview.ts';

interface CachedUploadSession {
  id: string;
  filename: string;
  bytes: Buffer;
  previewHtml?: string;
  createdAt: number;
}

const UPLOAD_CACHE = new Map<string, CachedUploadSession>();
const MAX_UPLOAD_CACHE_ENTRIES = 10;
const MAX_UPLOAD_CACHE_BYTES = 512 * 1024 * 1024;
const INLINE_BASE64_THRESHOLD_BYTES = 1_500_000;

function cacheUploadedSource(
  filename: string,
  bytes: Buffer,
  previewHtml?: string
): string {
  const id = `upl_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
  UPLOAD_CACHE.set(id, { id, filename, bytes, previewHtml, createdAt: Date.now() });

  let totalBytes = 0;
  for (const item of UPLOAD_CACHE.values()) {
    totalBytes += item.bytes.length;
  }

  for (const [oldKey, oldVal] of UPLOAD_CACHE.entries()) {
    if (UPLOAD_CACHE.size <= 1) break;
    if (UPLOAD_CACHE.size > MAX_UPLOAD_CACHE_ENTRIES || totalBytes > MAX_UPLOAD_CACHE_BYTES) {
      totalBytes -= oldVal.bytes.length;
      UPLOAD_CACHE.delete(oldKey);
    } else {
      break;
    }
  }
  return id;
}

function getCachedUploadedSource(uploadId: unknown): CachedUploadSession | null {
  if (typeof uploadId !== 'string' || !uploadId.startsWith('upl_')) return null;
  const hit = UPLOAD_CACHE.get(uploadId);
  if (!hit) return null;
  // Touch LRU position
  UPLOAD_CACHE.delete(uploadId);
  UPLOAD_CACHE.set(uploadId, hit);
  return hit;
}

interface CachedBuiltApk {
  token: string;
  filename: string;
  bytes: Buffer;
  packageName: string;
  otaAppId?: string;
  createdAt: number;
}

const BUILT_APK_CACHE = new Map<string, CachedBuiltApk>();
const BUILD_ID_TO_TOKEN = new Map<string, string>();
const MAX_APK_CACHE_ENTRIES = 20;
const MAX_APK_CACHE_BYTES = 260 * 1024 * 1024;

function cacheBuiltApk(
  filename: string,
  bytes: Buffer,
  packageName: string,
  otaAppId?: string
): string {
  const token = `apk_${Date.now().toString(36)}_${crypto.randomBytes(8).toString('hex')}`;
  BUILT_APK_CACHE.set(token, {
    token,
    filename,
    bytes,
    packageName,
    otaAppId,
    createdAt: Date.now(),
  });

  let totalBytes = 0;
  for (const item of BUILT_APK_CACHE.values()) {
    totalBytes += item.bytes.length;
  }
  for (const [oldKey, oldVal] of BUILT_APK_CACHE.entries()) {
    if (BUILT_APK_CACHE.size <= 1) break;
    if (BUILT_APK_CACHE.size > MAX_APK_CACHE_ENTRIES || totalBytes > MAX_APK_CACHE_BYTES) {
      totalBytes -= oldVal.bytes.length;
      BUILT_APK_CACHE.delete(oldKey);
    } else {
      break;
    }
  }
  return token;
}

const binaryUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 512 * 1024 * 1024,
    files: 120,
  },
});

function decodeBase64Strict(raw: unknown): Buffer {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error('Missing file content.');
  }
  const clean = raw.includes(',') ? raw.split(',')[1] || '' : raw;
  const buf = Buffer.from(clean.trim(), 'base64');
  if (buf.length === 0) {
    throw new Error('Uploaded file is empty.');
  }
  return buf;
}

function resolveZipRelativePath(baseEntry: string, refPath: string): string {
  const clean = refPath.split('?')[0].split('#')[0].replace(/^\.\//, '');
  if (clean.startsWith('/')) return clean.slice(1);
  const dir = path.posix.dirname(baseEntry);
  if (!dir || dir === '.') return path.posix.normalize(clean);
  return path.posix.normalize(path.posix.join(dir, clean));
}

function findZipEntryAccurate(
  baseEntry: string,
  refPath: string,
  byLower: Map<string, AdmZip.IZipEntry>,
  rootPrefix: string
): AdmZip.IZipEntry | undefined {
  const cleanNoQuery = refPath.split('?')[0].split('#')[0].trim();
  if (!cleanNoQuery) return undefined;

  const directResolved = resolveZipRelativePath(baseEntry, cleanNoQuery).toLowerCase();
  const hit1 = byLower.get(directResolved);
  if (hit1) return hit1;

  // Handle wrapped ZIP root folders (e.g., dist/index.html referencing /assets/app.js)
  if (rootPrefix && cleanNoQuery.startsWith('/')) {
    const withPrefix = `${rootPrefix}${cleanNoQuery.slice(1)}`.toLowerCase();
    const hit2 = byLower.get(withPrefix);
    if (hit2) return hit2;
  }

  // Handle HTML inside subfolder referencing root asset without leading slash
  if (rootPrefix && !cleanNoQuery.startsWith('.')) {
    const withPrefix = `${rootPrefix}${cleanNoQuery.replace(/^\.\//, '')}`.toLowerCase();
    const hit3 = byLower.get(withPrefix);
    if (hit3) return hit3;
  }

  return undefined;
}

function guessAssetMime(filePath: string): string {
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

export interface PreviewAppEntry {
  id: string;
  label: string;
  filename: string;
  previewHtml: string;
}

function extractEntryTitleLabel(html: string, entryName: string): string {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const titleText = m?.[1]?.replace(/\s+/g, ' ').trim();
  if (titleText && titleText.length <= 36) return titleText;
  const cleaned = entryName
    .replace(/\/index\.html?$/i, '')
    .replace(/\.html?$/i, '')
    .split('/')
    .pop();
  return cleaned || entryName;
}

interface ZipPreviewContext {
  byLower: Map<string, AdmZip.IZipEntry>;
  rootPrefix: string;
  dataUriCache: Map<string, string>;
  textCache: Map<string, string>;
  cssRenderedCache: Map<string, string>;
}

function getEntryTextCached(ctx: ZipPreviewContext, entry: AdmZip.IZipEntry): string {
  const key = entry.entryName.toLowerCase();
  let txt = ctx.textCache.get(key);
  if (txt === undefined) {
    txt = entry.getData().toString('utf8');
    ctx.textCache.set(key, txt);
  }
  return txt;
}

function getEntryDataUriCached(ctx: ZipPreviewContext, entry: AdmZip.IZipEntry): string {
  const key = entry.entryName.toLowerCase();
  let uri = ctx.dataUriCache.get(key);
  if (uri === undefined) {
    const mime = guessAssetMime(entry.entryName);
    uri = `data:${mime};base64,${entry.getData().toString('base64')}`;
    ctx.dataUriCache.set(key, uri);
  }
  return uri;
}

function renderZipEntryPreviewHtml(
  targetEntry: AdmZip.IZipEntry,
  ctx: ZipPreviewContext,
  jsonShimScript: string
): string {
  let html = getEntryTextCached(ctx, targetEntry);

  // Inline local stylesheets + icons
  html = html.replace(
    /<link\b([^>]*?)\bhref=["']([^"']+)["']([^>]*)>/gi,
    (full, before: string, href: string, after: string) => {
      if (/^(https?:)?\/\//i.test(href) || /^data:/i.test(href)) return full;
      const attrs = `${before} ${after}`;
      const isStylesheet = /rel=["'][^"']*stylesheet/i.test(attrs);
      const isIcon = /rel=["'][^"']*(?:icon|apple-touch-icon)/i.test(attrs);
      if (!isStylesheet && !isIcon) return full;

      const entry = findZipEntryAccurate(targetEntry.entryName, href, ctx.byLower, ctx.rootPrefix);
      if (!entry) return full;

      if (isIcon) {
        if (entry.header.size > 5 * 1024 * 1024) return full;
        const uri = getEntryDataUriCached(ctx, entry);
        return `<link${before}href="${uri}"${after}>`;
      }

      const cssKey = entry.entryName.toLowerCase();
      let renderedCss = ctx.cssRenderedCache.get(cssKey);
      if (renderedCss === undefined) {
        let css = getEntryTextCached(ctx, entry);
        css = css.replace(/url\(\s*['"]?([^'")]+)['"]?\s*\)/gi, (uFull, assetRef: string) => {
          if (/^(https?:)?\/\//i.test(assetRef) || /^data:/i.test(assetRef)) return uFull;
          const assetEntry = findZipEntryAccurate(entry.entryName, assetRef, ctx.byLower, ctx.rootPrefix);
          if (!assetEntry || assetEntry.header.size > 20 * 1024 * 1024) return uFull;
          return `url("${getEntryDataUriCached(ctx, assetEntry)}")`;
        });
        renderedCss = css;
        ctx.cssRenderedCache.set(cssKey, renderedCss);
      }
      return `<style>${renderedCss}</style>`;
    }
  );

  // Inline local image/media tags as cached data URIs
  html = html.replace(
    /(<(?:img|source|audio|video)\b[^>]*?\bsrc=["'])([^"']+)(["'][^>]*>)/gi,
    (full, prefix: string, src: string, suffix: string) => {
      if (/^(https?:)?\/\//i.test(src) || /^data:/i.test(src) || /^blob:/i.test(src)) return full;
      const entry = findZipEntryAccurate(targetEntry.entryName, src, ctx.byLower, ctx.rootPrefix);
      if (!entry || entry.header.size > 25 * 1024 * 1024) return full;
      return `${prefix}${getEntryDataUriCached(ctx, entry)}${suffix}`;
    }
  );

  // Inline local scripts cleanly
  html = html.replace(
    /<script\b([^>]*?)\bsrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
    (full, before: string, src: string, after: string) => {
      if (/^(https?:)?\/\//i.test(src) || /^data:/i.test(src)) return full;
      const entry = findZipEntryAccurate(targetEntry.entryName, src, ctx.byLower, ctx.rootPrefix);
      if (!entry || entry.header.size > 25 * 1024 * 1024) return full;
      const js = getEntryTextCached(ctx, entry).replace(/<\/script>/gi, '<\\/script>');
      const attrs = `${before} ${after}`.replace(/\bsrc=["'][^"']+["']/i, '');
      return `<script${attrs}>${js}</script>`;
    }
  );

  if (jsonShimScript) {
    if (/<head[^>]*>/i.test(html)) {
      html = html.replace(/<head([^>]*)>/i, `<head$1>${jsonShimScript}`);
    } else {
      html = jsonShimScript + html;
    }
  }

  return html;
}

/**
 * Unpacks an uploaded HTML or multi-file ZIP bundle into self-contained
 * interactive HTML preview(s) with cached asset deduplication & accurate path matching.
 */
export function buildInteractivePreviewHtml(filename: string, bytes: Buffer): {
  previewHtml: string;
  previewEntries: PreviewAppEntry[];
  fileCount: number;
  entryFiles: string[];
} {
  const lower = filename.toLowerCase();
  if (!lower.endsWith('.zip')) {
    const rawHtml = bytes.toString('utf8');
    return {
      previewHtml: rawHtml,
      previewEntries: [
        {
          id: filename,
          label: extractEntryTitleLabel(rawHtml, filename),
          filename,
          previewHtml: rawHtml,
        },
      ],
      fileCount: 1,
      entryFiles: [filename],
    };
  }

  const zip = new AdmZip(bytes);
  const allEntries = zip
    .getEntries()
    .filter(
      (e) =>
        !e.isDirectory &&
        !e.entryName.includes('..') &&
        !e.entryName.startsWith('__MACOSX/') &&
        !path.posix.basename(e.entryName).startsWith('._')
    );
  const entryFiles = allEntries.map((e) => e.entryName);
  const byLower = new Map<string, AdmZip.IZipEntry>();
  const topFolders = new Set<string>();
  for (const e of allEntries) {
    byLower.set(e.entryName.toLowerCase(), e);
    const firstSlash = e.entryName.indexOf('/');
    topFolders.add(firstSlash > 0 ? e.entryName.slice(0, firstSlash + 1) : '');
  }
  const rootPrefix =
    topFolders.size === 1 ? Array.from(topFolders)[0] : '';

  const htmlEntries = allEntries.filter((e) => /\.html?$/i.test(e.entryName));
  if (htmlEntries.length === 0) {
    throw new Error('No index.html or .html entry file found inside the uploaded ZIP archive.');
  }

  // Prefer root index.html first, then shallowest paths
  htmlEntries.sort((a, b) => {
    const aRootIdx = /^index\.html?$/i.test(a.entryName) ? 0 : /(^|\/)index\.html?$/i.test(a.entryName) ? 1 : 2;
    const bRootIdx = /^index\.html?$/i.test(b.entryName) ? 0 : /(^|\/)index\.html?$/i.test(b.entryName) ? 1 : 2;
    if (aRootIdx !== bRootIdx) return aRootIdx - bRootIdx;
    return a.entryName.split('/').length - b.entryName.split('/').length;
  });

  const jsonMap: Record<string, string> = {};
  let jsonTotal = 0;

  for (const e of allEntries) {
    if (/\.json$/i.test(e.entryName) && e.header.size <= 5_000_000 && jsonTotal < 15_000_000) {
      try {
        const key = e.entryName.replace(/^\.\//, '').replace(/^\/+/, '');
        jsonMap[key] = e.getData().toString('utf8');
        if (rootPrefix && key.startsWith(rootPrefix)) {
          jsonMap[key.slice(rootPrefix.length)] = jsonMap[key];
        }
        jsonTotal += e.header.size;
      } catch {
        // ignore invalid json
      }
    }
  }

  let jsonShim = '';
  if (Object.keys(jsonMap).length > 0) {
    const serialized = JSON.stringify(jsonMap).replace(/</g, '\\u003c');
    jsonShim = `<script>(function(){var V=${serialized};var oF=window.fetch;function lookup(r){if(!r||typeof r!=='string')return null;var k=r.split('?')[0].split('#')[0].replace(/^\\.\\//,'').replace(/^\\/+/, '');return Object.prototype.hasOwnProperty.call(V,k)?V[k]:null;}if(typeof oF==='function'){window.fetch=function(i){var u=typeof i==='string'?i:(i&&i.url||'');var h=lookup(u);if(h!==null)return Promise.resolve(new Response(h,{status:200,headers:{'Content-Type':'application/json'}}));return oF.apply(this,arguments);};}})();</script>`;
  }

  const ctx: ZipPreviewContext = {
    byLower,
    rootPrefix,
    dataUriCache: new Map(),
    textCache: new Map(),
    cssRenderedCache: new Map(),
  };

  const previewEntries: PreviewAppEntry[] = htmlEntries.slice(0, 12).map((entry) => {
    const rendered = renderZipEntryPreviewHtml(entry, ctx, jsonShim);
    return {
      id: entry.entryName,
      label: extractEntryTitleLabel(rendered, entry.entryName),
      filename: entry.entryName,
      previewHtml: rendered,
    };
  });

  return {
    previewHtml: previewEntries[0].previewHtml,
    previewEntries,
    fileCount: allEntries.length,
    entryFiles: entryFiles.slice(0, 80),
  };
}

function buildFallbackAppIconPng(appName: string): Buffer {
  const clean = (appName || 'App').trim();
  const initials =
    clean
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => Array.from(w)[0])
      .join('')
      .toUpperCase() || 'AP';

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
    <defs>
      <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#0F172A"/>
        <stop offset="100%" stop-color="#0284C7"/>
      </linearGradient>
    </defs>
    <rect width="512" height="512" rx="112" fill="url(#bg)"/>
    <rect x="24" y="24" width="464" height="464" rx="96" fill="none" stroke="#38BDF8" stroke-opacity="0.35" stroke-width="6"/>
    <text x="256" y="294" text-anchor="middle" font-family="Noto Sans, Noto Sans Bengali, DejaVu Sans, sans-serif" font-size="168" font-weight="800" fill="#F8FAFC">${initials.replace(/[<>&"']/g, '')}</text>
  </svg>`;
  const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: 512 } });
  return Buffer.from(resvg.render().asPng());
}

function buildSelfStudioIconPng(): Buffer {
  try {
    const logoPath = path.join(process.cwd(), 'public', 'brand', 'vexo-logo.jpg');
    if (fs.existsSync(logoPath)) {
      const b64 = fs.readFileSync(logoPath).toString('base64');
      const imgSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
        <defs><clipPath id="r"><rect width="512" height="512" rx="116"/></clipPath></defs>
        <image href="data:image/jpeg;base64,${b64}" width="512" height="512" clip-path="url(#r)" preserveAspectRatio="xMidYMid slice"/>
      </svg>`;
      const resvg = new Resvg(imgSvg, { fitTo: { mode: 'width', value: 512 } });
      return Buffer.from(resvg.render().asPng());
    }
  } catch (err) {
    console.warn('[WebStudio] Falling back to geometric Vexo icon:', err);
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
    <defs>
      <linearGradient id="vxbg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#0F172A"/>
        <stop offset="100%" stop-color="#0284C7"/>
      </linearGradient>
    </defs>
    <rect width="512" height="512" rx="116" fill="#0B111E"/>
    <rect x="36" y="36" width="440" height="440" rx="96" fill="url(#vxbg)"/>
    <path d="M132 138L256 378L380 138H320L256 268L192 138Z" fill="#E0F2FE"/>
  </svg>`;
  const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: 512 } });
  return Buffer.from(resvg.render().asPng());
}

export function createWebStudioRouter(): express.Router {
  const router = express.Router();
  router.use(trustedStudioCorsMiddleware);
  router.use(express.json({ limit: '512mb' }));

  const pairingLimiter = createRateLimitMiddleware({
    name: 'pairing_exchange',
    windowMs: 60_000,
    maxRequests: 10,
  });

  router.get('/host-auth/status', async (req, res) => {
    const verified = await verifyHostBearerToken(req.header('authorization'));
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      authenticated: Boolean(verified),
      email: verified ? verified.email : null,
      lockEnforced: true,
      activePrivateMobileSessions: verified ? getActiveHostSessionCount() : 0,
    });
  });

  router.post('/host-auth/pairing-code', async (req, res) => {
    const verified = await verifyHostBearerToken(req.header('authorization'));
    if (!verified) {
      recordUnauthorizedBlocked();
      res.status(401).json({
        error: `Sign in with your Host Google account (${HOST_EMAIL}) to link the mobile app.`,
      });
      return;
    }
    const body = (req.body || {}) as { label?: string };
    const created = createHostPairingCode(body.label || 'Vexo Mobile App');
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      code: created.code,
      expiresInSeconds: created.expiresInSeconds,
      email: created.email,
    });
  });

  router.post('/host-auth/exchange-code', pairingLimiter, (req, res) => {
    const body = (req.body || {}) as { code?: string };
    const exchanged = redeemHostPairingCode(typeof body.code === 'string' ? body.code : '');
    if (!exchanged) {
      recordUnauthorizedBlocked();
      res.status(400).json({ error: 'Invalid or expired 6-digit pairing code.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      email: exchanged.email,
      token: exchanged.token,
      expiresAt: exchanged.expiresAt,
    });
  });

  router.post('/host-auth/revoke-all', async (req, res) => {
    const verified = await verifyHostBearerToken(req.header('authorization'));
    if (!verified) {
      recordUnauthorizedBlocked();
      res.status(401).json({ error: 'Unauthorized host token.' });
      return;
    }
    const revokedCount = revokeAllHostSessions();
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, revokedCount });
  });

  // Strict Single-Gmail Exclusive Gate: every Studio build, config, inspect, and publish endpoint
  // requires verified Host credentials (ikramxtm@gmail.com).
  router.use(async (req, res, next) => {
    const verified = await verifyHostBearerToken(req.header('authorization'));
    if (!verified) {
      recordUnauthorizedBlocked();
      res.status(401).json({
        error: `Exclusive Host access required (${HOST_EMAIL}). Sign in with your verified Google account.`,
        code: 'HOST_AUTH_REQUIRED',
      });
      return;
    }
    next();
  });

  router.get('/config', (_req, res) => {
    const policy = getStudioPolicyConfig();
    res.json({
      adPresets: AD_BANNER_PRESETS,
      capabilityItems: CAPABILITY_ITEMS,
      defaultBrandAd: {
        enabled: true,
        url: policy.brandBadgeUrl,
        label: policy.brandBadgeLabel,
        style: policy.brandBadgeStyle,
        preset: policy.brandAdPreset,
        position: policy.brandAdPosition,
        corner: policy.brandAdCorner,
        logoText: policy.brandBadgeLogoText,
        logoDataUrl: policy.brandBadgeLogoDataUrl,
      },
      telegramBotUsername: 'apk_creator20_bot',
    });
  });

  router.get('/builds', (_req, res) => {
    const builds = getRecentBuilds(40).map((b) => ({
      buildId: b.buildId,
      appName: b.appName,
      sourceFilename: b.sourceFilename,
      sourceSize: b.sourceSize,
      apkSize: b.apkSize,
      logoSource: b.logoSource,
      origin:
        b.username === 'web_studio'
          ? 'Web Studio'
          : b.username
            ? `@${b.username}`
            : 'Telegram Bot',
      createdAt: b.createdAt,
    }));
    res.json({ builds });
  });

  router.get('/download-apk/:token', (req, res) => {
    const token = String(req.params.token || '').trim();
    if (!/^apk_[a-z0-9_]{8,64}$/i.test(token)) {
      res.status(400).json({ error: 'Invalid APK download link.' });
      return;
    }
    const item = BUILT_APK_CACHE.get(token);
    if (!item) {
      res.status(404).json({ error: 'APK download link expired. Click Build APK to compile again.' });
      return;
    }
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="${item.filename}"`);
    res.setHeader('Content-Length', String(item.bytes.length));
    res.setHeader('Cache-Control', 'no-store');
    res.send(item.bytes);
  });

  router.post('/builds/:buildId/download-apk', async (req, res) => {
    try {
      const decoded = await verifyHostBearerToken(req.header('authorization'));
      if (!decoded) {
        res.status(401).json({ error: 'Sign in with your Host Google account to download saved builds.' });
        return;
      }
      const buildId = String(req.params.buildId || '').trim().toUpperCase();
      if (!buildId) {
        res.status(400).json({ error: 'Missing build ID.' });
        return;
      }

      const existingToken = BUILD_ID_TO_TOKEN.get(buildId);
      if (existingToken) {
        const cached = BUILT_APK_CACHE.get(existingToken);
        if (cached) {
          res.json({
            ok: true,
            downloadUrl: `/api/studio/download-apk/${cached.token}`,
            filename: cached.filename,
            sizeBytes: cached.bytes.length,
            packageName: cached.packageName,
          });
          return;
        }
      }

      const archive = getBuildFullArchive(buildId);
      if (!archive) {
        res.status(404).json({ error: 'Saved build archive not found.' });
        return;
      }

      const policy = getStudioPolicyConfig();
      const brandAd: BrandAdConfig = {
        enabled: true,
        url: policy.brandBadgeUrl,
        label: policy.brandBadgeLabel,
        style: policy.brandBadgeStyle,
        preset: policy.brandAdPreset,
        position: policy.brandAdPosition,
        corner: policy.brandAdCorner,
        logoText: policy.brandBadgeLogoText,
        logoDataUrl: policy.brandBadgeLogoDataUrl,
      };
      const caps = analyzeProjectCapabilities(
        archive.record.sourceFilename,
        archive.sourceBytes
      ).capabilities;
      const shielded = applySecurityShield(
        archive.record.sourceFilename,
        archive.sourceBytes,
        archive.record.appName,
        brandAd,
        true,
        caps
      );
      const stealthPackage = buildStealthPackageName(archive.record.appName);
      const iconBytes = archive.iconBytes || buildFallbackAppIconPng(archive.record.appName);
      const iconFilename = archive.record.iconFilename || 'icon.png';

      const form = new FormData();
      form.append('app_name', archive.record.appName);
      form.append('package_name', stealthPackage);
      form.append(
        'html',
        new Blob([new Uint8Array(shielded.bytes)], {
          type: shielded.filename.toLowerCase().endsWith('.zip') ? 'application/zip' : 'text/html',
        }),
        shielded.filename
      );
      form.append(
        'icon',
        new Blob([new Uint8Array(iconBytes)], {
          type: iconFilename.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg',
        }),
        iconFilename
      );

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 120_000);
      const buildResp = await fetch(CREATOR_BUILD_API_URL, {
        method: 'POST',
        body: form,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      const ct = buildResp.headers.get('content-type') || '';
      if (buildResp.status === 200 && ct.includes('application/vnd.android.package-archive')) {
        const apkBytes = Buffer.from(await buildResp.arrayBuffer());
        const safeApkName =
          `${archive.record.appName.replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'app'}.apk`;
        const token = cacheBuiltApk(safeApkName, apkBytes, stealthPackage);
        BUILD_ID_TO_TOKEN.set(buildId, token);
        res.json({
          ok: true,
          downloadUrl: `/api/studio/download-apk/${token}`,
          filename: safeApkName,
          sizeBytes: apkBytes.length,
          packageName: stealthPackage,
        });
        return;
      }

      res.status(buildResp.status || 502).json({
        error: `APK compiler returned status ${buildResp.status}.`,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to prepare build APK.',
      });
    }
  });

  function bundleUploadedItems(
    items: Array<{ filename: string; bytes: Buffer }>
  ): { filename: string; bytes: Buffer } {
    if (items.length === 1) {
      return {
        filename: (items[0].filename || 'index.html').trim().slice(0, 120),
        bytes: items[0].bytes,
      };
    }

    const bundleZip = new AdmZip();
    const usedNames = new Set<string>();
    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      const rawName = path.posix
        .basename((item.filename || `file-${idx + 1}.html`).trim())
        .slice(0, 100);

      if (rawName.toLowerCase().endsWith('.zip')) {
        const innerZip = new AdmZip(item.bytes);
        const folderPrefix = rawName.replace(/\.zip$/i, '') || `app_${idx + 1}`;
        for (const inner of innerZip.getEntries()) {
          if (inner.isDirectory || inner.entryName.includes('..')) continue;
          const cleanPath = `${folderPrefix}/${inner.entryName.replace(/^\/+/, '')}`;
          if (!usedNames.has(cleanPath.toLowerCase())) {
            usedNames.add(cleanPath.toLowerCase());
            bundleZip.addFile(cleanPath, inner.getData());
          }
        }
      } else {
        let targetName = rawName;
        if (usedNames.has(targetName.toLowerCase())) {
          targetName = `${idx + 1}_${rawName}`;
        }
        usedNames.add(targetName.toLowerCase());
        bundleZip.addFile(targetName, item.bytes);
      }
    }
    return {
      filename: 'multi-app-bundle.zip',
      bytes: bundleZip.toBuffer(),
    };
  }

  router.post('/analyze', binaryUpload.array('files', 120), (req, res) => {
    try {
      let filename = 'index.html';
      let bytes: Buffer;
      const uploadedFiles = Array.isArray(req.files)
        ? (req.files as Express.Multer.File[])
        : [];

      if (uploadedFiles.length > 0) {
        const bundled = bundleUploadedItems(
          uploadedFiles.map((f) => ({
            filename: f.originalname || 'index.html',
            bytes: f.buffer,
          }))
        );
        filename = bundled.filename;
        bytes = bundled.bytes;
      } else {
        const body = req.body as {
          filename?: string;
          contentBase64?: string;
          files?: Array<{ filename?: string; contentBase64?: string }>;
        };

        if (Array.isArray(body?.files) && body.files.length > 0) {
          const bundled = bundleUploadedItems(
            body.files.map((item, idx) => ({
              filename: (item?.filename || `file-${idx + 1}.html`).trim(),
              bytes: decodeBase64Strict(item?.contentBase64),
            }))
          );
          filename = bundled.filename;
          bytes = bundled.bytes;
        } else {
          filename = (body?.filename || 'index.html').trim().slice(0, 120);
          bytes = decodeBase64Strict(body?.contentBase64);
        }
      }

      const summary = extractHtmlSummary(filename, bytes);
      const capRes = analyzeProjectCapabilities(filename, bytes);
      const preview = buildInteractivePreviewHtml(filename, bytes);
      const uploadId = cacheUploadedSource(filename, bytes, preview.previewHtml);
      const combinedBase64 =
        bytes.length <= INLINE_BASE64_THRESHOLD_BYTES ? bytes.toString('base64') : undefined;

      const baseAppName =
        (summary.title || filename.replace(/\.(?:zip|html?)$/i, '').replace(/[_-]+/g, ' '))
          .trim()
          .slice(0, 36) || 'My Android App';

      res.json({
        uploadId,
        sourceSizeBytes: bytes.length,
        filename,
        combinedBase64,
        suggestedAppName: baseAppName,
        summary,
        capabilities: capRes.capabilities,
        capabilityLabels: capRes.labels,
        previewHtml: preview.previewHtml,
        previewEntries: preview.previewEntries,
        fileCount: preview.fileCount,
        entryFiles: preview.entryFiles,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to analyze uploaded project.',
      });
    }
  });

  router.post('/probe-website', async (req, res) => {
    try {
      const body = req.body as { url?: string; appName?: string };
      const rawUrl = (body?.url || '').trim();
      const appName = (body?.appName || 'Web App').trim().slice(0, 40) || 'Web App';
      const bundled = await buildWebsiteApkBundle(rawUrl, appName);
      const summary = extractHtmlSummary(bundled.filename, bundled.bytes);

      res.json({
        url: bundled.finalUrl,
        hostname: bundled.hostname,
        siteTitle: bundled.siteTitle,
        siteDescription: bundled.siteDescription,
        themeColor: bundled.themeColor,
        mode: bundled.mode,
        renderInlineHtml: Boolean(bundled.renderInlineHtml),
        githubWarning: bundled.githubWarning,
        probeSucceeded: bundled.probeSucceeded,
        capabilities: bundled.capabilities,
        bundleFilename: bundled.filename,
        bundleBase64: bundled.bytes.toString('base64'),
        previewHtml: bundled.bytes.toString('utf8'),
        summary,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Could not fetch or package website URL.',
      });
    }
  });

  router.get('/github-status', (_req, res) => {
    res.json({
      serverTokenConfigured: Boolean((process.env.GITHUB_TOKEN || '').trim()),
    });
  });

  router.get('/previews', (_req, res) => {
    res.json({
      previews: listPublishedPreviews(30),
    });
  });

  router.post('/publish-preview', (req, res) => {
    try {
      const body = (req.body || {}) as {
        appName?: string;
        title?: string;
        html?: string;
        sourceFilename?: string;
        previewId?: string;
      };
      const html = typeof body.html === 'string' ? body.html : '';
      if (!html.trim()) {
        res.status(400).json({ error: 'Provide project HTML or code before publishing a live preview.' });
        return;
      }
      const meta = publishLivePreview({
        appName: body.appName || 'Vexo Preview',
        title: body.title,
        html,
        sourceFilename: body.sourceFilename,
        previewId: body.previewId,
      });
      res.json({
        ok: true,
        preview: meta,
        previewPath: `/p/${meta.previewId}`,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to publish live web preview.',
      });
    }
  });

  router.delete('/previews/:id', (req, res) => {
    const ok = deletePublishedPreview(String(req.params.id || ''));
    if (!ok) {
      res.status(404).json({ error: 'Published preview not found.' });
      return;
    }
    res.json({ ok: true });
  });

  router.post('/github-pages-zip', (req, res) => {
    try {
      const body = (req.body || {}) as {
        appName?: string;
        html?: string;
        iconBase64?: string;
      };
      const iconBytes =
        typeof body.iconBase64 === 'string' && body.iconBase64.trim()
          ? decodeBase64Strict(body.iconBase64)
          : undefined;
      const pkg = buildGitHubPagesZip({
        appName: body.appName || 'Vexo App',
        html: typeof body.html === 'string' ? body.html : '',
        iconBytes,
      });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${pkg.filename}"`);
      res.setHeader('Content-Length', String(pkg.bytes.length));
      res.setHeader('X-Filename', pkg.filename);
      res.send(pkg.bytes);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to build GitHub Pages bundle.',
      });
    }
  });

  router.post('/publish-github', async (req, res) => {
    try {
      const body = (req.body || {}) as {
        ownerRepo?: string;
        branch?: string;
        appName?: string;
        html?: string;
        iconBase64?: string;
      };
      const iconBytes =
        typeof body.iconBase64 === 'string' && body.iconBase64.trim()
          ? decodeBase64Strict(body.iconBase64)
          : undefined;
      const published = await publishBundleToGitHubRepo({
        ownerRepo: body.ownerRepo || '',
        branch: body.branch || 'gh-pages',
        appName: body.appName || 'Vexo App',
        html: typeof body.html === 'string' ? body.html : '',
        iconBytes,
      });
      res.json({
        ok: true,
        ...published,
      });
    } catch (err) {
      const code = (err as Error & { code?: string })?.code;
      res.status(code === 'GITHUB_TOKEN_MISSING' ? 412 : 400).json({
        error: err instanceof Error ? err.message : 'Unable to publish to GitHub.',
        code: code || 'GITHUB_PUBLISH_FAILED',
      });
    }
  });

  router.post('/generate-logo', async (req, res) => {
    try {
      const body = req.body as {
        appName?: string;
        filename?: string;
        uploadId?: string;
        sourceBase64?: string;
        websiteUrl?: string;
        logoText?: string;
      };
      const appName = (body?.appName || 'Mobile App').trim().slice(0, 48) || 'Mobile App';
      const filename = (body?.filename || 'index.html').trim().slice(0, 120);
      const logoText = (body?.logoText || '').trim().slice(0, 22);

      let summary = {
        title: appName,
        description: `Android application ${appName}`,
        headings: [appName],
        themeColor: '#0EA5E9',
        textExcerpt: appName,
        fileCount: 1,
        detectedFeatures: ['Mobile Web App'],
        detectedPalette: ['#0EA5E9', '#1E293B'],
      };

      const cachedForLogo = getCachedUploadedSource(body?.uploadId);
      if (cachedForLogo) {
        try {
          summary = extractHtmlSummary(cachedForLogo.filename, cachedForLogo.bytes) as typeof summary;
        } catch {
          // fallback to basic summary
        }
      } else if (body?.sourceBase64) {
        try {
          const bytes = decodeBase64Strict(body.sourceBase64);
          summary = extractHtmlSummary(filename, bytes) as typeof summary;
        } catch {
          // fallback to basic summary
        }
      }

      const generated = await generateAiLogoFromSite({
        appName,
        filename,
        summary,
        logoText: logoText || undefined,
        websiteUrl: body?.websiteUrl || undefined,
      });

      res.json({
        iconBase64: generated.pngBytes.toString('base64'),
        mimeType: 'image/png',
        category: generated.category,
        concept: generated.concept,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'AI logo generation failed. Upload a PNG/JPEG icon instead.',
      });
    }
  });

  router.post('/compress-ad-logo', (req, res) => {
    try {
      const body = req.body as { imageBase64?: string };
      const bytes = decodeBase64Strict(body?.imageBase64);
      const logoDataUrl = compressAdLogoPngDataUrl(bytes);
      res.json({ logoDataUrl });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid PNG/JPEG ad logo image.',
      });
    }
  });

  router.post('/render-previews', (req, res) => {
    try {
      const body = req.body as {
        appName?: string;
        iconBase64?: string;
        filename?: string;
        sourceBase64?: string;
        websiteUrl?: string;
        websiteMode?: 'embed' | 'redirect';
        adBanner?: {
          enabled?: boolean;
          label?: string;
          url?: string;
          style?: BrandAdStyle;
          preset?: BrandAdPreset;
          position?: BrandAdPosition;
          corner?: BrandAdCorner;
          logoText?: string;
          logoDataUrl?: string;
        };
      };

      const appName = (body?.appName || 'Mobile App').trim().slice(0, 48) || 'Mobile App';
      const filename = (body?.filename || 'index.html').trim().slice(0, 120);
      const iconBytes = body?.iconBase64
        ? decodeBase64Strict(body.iconBase64)
        : buildFallbackAppIconPng(appName);

      const sourceBytes = body?.sourceBase64
        ? decodeBase64Strict(body.sourceBase64)
        : Buffer.from(`<!doctype html><html><head><title>${appName}</title></head><body></body></html>`, 'utf8');

      const summary = extractHtmlSummary(filename, sourceBytes);
      const adBannerCfg = body?.adBanner?.enabled
        ? {
            enabled: true,
            label: body.adBanner.label || 'Vexo',
            url: body.adBanner.url || 'https://vexo-hab.lovable.app/',
            style: body.adBanner.style || 'mini_logo',
            preset: body.adBanner.preset || 'obsidian_pill',
            position: body.adBanner.position || 'bottom-right',
            corner: body.adBanner.corner || 'pill',
            logoText: body.adBanner.logoText,
            logoDataUrl: body.adBanner.logoDataUrl,
          }
        : undefined;

      const homePng = renderLaunchPreviewPng({
        appName,
        filename,
        iconBytes,
        summary,
        websiteUrl: body?.websiteUrl,
        websiteMode: body?.websiteMode,
        adBanner: adBannerCfg,
      });

      const insidePng = renderInsideAppPreviewPng({
        appName,
        filename,
        summary,
        websiteUrl: body?.websiteUrl,
        websiteMode: body?.websiteMode,
      });

      res.json({
        homePreviewBase64: homePng.toString('base64'),
        insidePreviewBase64: insidePng.toString('base64'),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to render preview cards.',
      });
    }
  });

  router.post(
    '/build-apk',
    binaryUpload.fields([
      { name: 'sourceFile', maxCount: 1 },
      { name: 'iconFile', maxCount: 1 },
    ]),
    async (req, res) => {
      try {
        const rawBody = req.body as Record<string, unknown> | undefined;
        const parseJsonField = <T>(val: unknown): T | undefined => {
          if (!val) return undefined;
          if (typeof val === 'string') {
            try {
              return JSON.parse(val) as T;
            } catch {
              return undefined;
            }
          }
          return val as T;
        };

        const body = {
          appName: typeof rawBody?.appName === 'string' ? rawBody.appName : undefined,
          filename: typeof rawBody?.filename === 'string' ? rawBody.filename : undefined,
          uploadId: typeof rawBody?.uploadId === 'string' ? rawBody.uploadId : undefined,
          sourceBase64:
            typeof rawBody?.sourceBase64 === 'string' ? rawBody.sourceBase64 : undefined,
          websiteUrl: typeof rawBody?.websiteUrl === 'string' ? rawBody.websiteUrl : undefined,
          iconBase64: typeof rawBody?.iconBase64 === 'string' ? rawBody.iconBase64 : undefined,
          iconFilename:
            typeof rawBody?.iconFilename === 'string' ? rawBody.iconFilename : undefined,
          capabilities: parseJsonField<AppCapabilitiesConfig>(rawBody?.capabilities),
          brandAd: parseJsonField<BrandAdConfig>(rawBody?.brandAd),
          otaEnabled:
            rawBody?.otaEnabled === undefined
              ? undefined
              : rawBody.otaEnabled === true || rawBody.otaEnabled === 'true',
          otaAppId: typeof rawBody?.otaAppId === 'string' ? rawBody.otaAppId : undefined,
          otaUpdateMode:
            typeof rawBody?.otaUpdateMode === 'string'
              ? (rawBody.otaUpdateMode as OtaUpdateMode)
              : undefined,
          otaReleaseNotes:
            typeof rawBody?.otaReleaseNotes === 'string' ? rawBody.otaReleaseNotes : undefined,
          otaOrigin: typeof rawBody?.otaOrigin === 'string' ? rawBody.otaOrigin : undefined,
          responseMode:
            rawBody?.responseMode === 'json' || req.query.responseMode === 'json'
              ? ('json' as const)
              : ('binary' as const),
        };

        const filesMap = (req.files || {}) as Record<string, Express.Multer.File[]>;
        const uploadedSource = filesMap.sourceFile?.[0];
        const uploadedIcon = filesMap.iconFile?.[0];

        const appName = (body?.appName || '').trim().slice(0, 48);
        if (!appName) {
          res.status(400).json({ error: 'App name is required before building an APK.' });
          return;
        }

        let sourceFilename = (body?.filename || uploadedSource?.originalname || 'index.html')
          .trim()
          .slice(0, 120);
        let sourceBytes: Buffer;
        let cachedPreviewHtml: string | undefined;
        let resolvedCaps = body?.capabilities;

        if (uploadedSource?.buffer?.length) {
          sourceBytes = uploadedSource.buffer;
        } else if (body.uploadId) {
          const cached = getCachedUploadedSource(body.uploadId);
          if (cached) {
            sourceFilename = cached.filename;
            sourceBytes = cached.bytes;
            cachedPreviewHtml = cached.previewHtml;
          } else if (body.sourceBase64) {
            sourceBytes = decodeBase64Strict(body.sourceBase64);
          } else {
            res.status(410).json({
              error: 'Upload session expired. Please re-select your file to compile.',
              code: 'UPLOAD_EXPIRED',
            });
            return;
          }
        } else if (body?.sourceBase64) {
          sourceBytes = decodeBase64Strict(body.sourceBase64);
        } else if (body?.websiteUrl) {
          const bundled = await buildWebsiteApkBundle(body.websiteUrl, appName);
          sourceFilename = bundled.filename;
          sourceBytes = bundled.bytes;
          if (!resolvedCaps) resolvedCaps = bundled.capabilities;
        } else {
          res
            .status(400)
            .json({ error: 'Upload an .html/.zip file or provide a website URL first.' });
          return;
        }

        const iconBytes = uploadedIcon?.buffer?.length
          ? uploadedIcon.buffer
          : body?.iconBase64
            ? decodeBase64Strict(body.iconBase64)
            : buildFallbackAppIconPng(appName);
        const iconFilename = (
          body?.iconFilename ||
          uploadedIcon?.originalname ||
          'icon.png'
        )
          .trim()
          .slice(0, 80);

        const policy = getStudioPolicyConfig();
        const adEnabled = body?.brandAd ? Boolean(body.brandAd.enabled) : true;
        const brandAd: BrandAdConfig | undefined = adEnabled
          ? {
              enabled: true,
              url: body?.brandAd?.url || policy.brandBadgeUrl,
              label: body?.brandAd?.label || policy.brandBadgeLabel,
              style: body?.brandAd?.style || policy.brandBadgeStyle,
              preset: body?.brandAd?.preset || policy.brandAdPreset,
              position: body?.brandAd?.position || policy.brandAdPosition,
              corner: body?.brandAd?.corner || policy.brandAdCorner,
              logoText: body?.brandAd?.logoText ?? policy.brandBadgeLogoText,
              logoDataUrl: body?.brandAd?.logoDataUrl ?? policy.brandBadgeLogoDataUrl,
            }
          : undefined;

        const finalCaps =
          resolvedCaps || analyzeProjectCapabilities(sourceFilename, sourceBytes).capabilities;

        const otaEnabled = body?.otaEnabled !== false;
        const requestedOtaId = isValidOtaId(body?.otaAppId) ? body.otaAppId : undefined;
        const existingOta = requestedOtaId ? getOtaApp(requestedOtaId) : null;
        const otaAppId = otaEnabled
          ? existingOta?.appId || requestedOtaId || generateAppId(appName)
          : '';
        const otaVersionCode = existingOta ? existingOta.currentVersionCode + 1 : 1;
        const otaVersionName = existingOta
          ? bumpSemver(existingOta.currentVersionName, 'patch')
          : '1.0.0';

        const xfHost = String(req.header('x-forwarded-host') || req.get('host') || '')
          .split(',')[0]
          .trim();
        const xfProto = String(req.header('x-forwarded-proto') || req.protocol || 'https')
          .split(',')[0]
          .trim();
        const fallbackOrigin = xfHost
          ? `${xfHost.includes('.run.app') ? 'https' : xfProto}://${xfHost}`
          : 'http://127.0.0.1:3000';
        const otaBaseUrl =
          body?.otaOrigin && /^https?:\/\/[a-zA-Z0-9.-]+(?::\d+)?$/i.test(body.otaOrigin.trim())
            ? body.otaOrigin.trim().replace(/\/+$/, '')
            : fallbackOrigin;

        const defaultTech = getDefaultEnabledTechModuleIds();
        const requestedTech = parseJsonField<string[]>(rawBody?.techModules);
        const activeTechModules =
          Array.isArray(requestedTech) && requestedTech.length > 0 ? requestedTech : defaultTech;

        const otaConfig = otaEnabled
          ? {
              appId: otaAppId,
              appToken: deriveAppClientToken(otaAppId),
              otaBaseUrl,
              versionCode: otaVersionCode,
              versionName: otaVersionName,
              techModules: activeTechModules,
            }
          : {
              appId: 'static_app',
              otaBaseUrl: '',
              versionCode: 1,
              versionName: '1.0.0',
              techModules: activeTechModules,
            };

        const shielded = applySecurityShield(
          sourceFilename,
          sourceBytes,
          appName,
          brandAd,
          true,
          finalCaps,
          otaConfig
        );

        const stealthPackage = existingOta?.packageName || buildStealthPackageName(appName);
        const form = new FormData();
        form.append('app_name', appName);
        form.append('package_name', stealthPackage);
        const htmlMime = shielded.filename.toLowerCase().endsWith('.zip')
          ? 'application/zip'
          : 'text/html';
        const iconMime = iconFilename.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';

        form.append(
          'html',
          new Blob([new Uint8Array(shielded.bytes)], { type: htmlMime }),
          shielded.filename
        );
        form.append(
          'icon',
          new Blob([new Uint8Array(iconBytes)], { type: iconMime }),
          iconFilename
        );

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 120_000);
        const buildResp = await fetch(CREATOR_BUILD_API_URL, {
          method: 'POST',
          body: form,
          signal: controller.signal,
        });
        clearTimeout(timeoutId);

        const contentType = buildResp.headers.get('content-type') || '';
        if (
          buildResp.status === 200 &&
          contentType.includes('application/vnd.android.package-archive')
        ) {
          const apkBytes = Buffer.from(await buildResp.arrayBuffer());
          const safeApkName =
            `${appName.replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'app'}.apk`;

          recordCompletedBuild({
            userId: 0,
            username: 'web_studio',
            firstName: 'Web Studio',
            appName,
            sourceFilename,
            sourceBytes,
            iconFilename,
            iconBytes,
            apkSize: apkBytes.length,
            logoSource: uploadedIcon || body?.iconBase64 ? 'Uploaded' : 'AI Generated',
          });

          if (otaEnabled) {
            try {
              const previewHtmlForOta =
                cachedPreviewHtml ||
                buildInteractivePreviewHtml(sourceFilename, sourceBytes).previewHtml;
              const otaShieldedHtml = applySecurityShield(
                'index.html',
                Buffer.from(previewHtmlForOta, 'utf8'),
                appName,
                brandAd,
                true,
                finalCaps,
                otaConfig
              ).bytes;

              createOrRegisterOtaApp({
                appId: otaAppId,
                appName,
                packageName: stealthPackage,
                otaBaseUrl,
                sourceFilename,
                rawSourceBytes: sourceBytes,
                shieldedBundleHtml: otaShieldedHtml,
                apkBytes,
                releaseNotes: body?.otaReleaseNotes || 'Initial Android release',
                updateMode: body?.otaUpdateMode || 'prompt',
                capabilities: finalCaps,
                brandAd,
                incrementDownloads: true,
              });
            } catch (otaErr) {
              console.warn('[WebStudio] Non-fatal OTA registration error:', otaErr);
            }
          }

          const token = cacheBuiltApk(
            safeApkName,
            apkBytes,
            stealthPackage,
            otaEnabled ? otaAppId : undefined
          );
          const downloadUrl = `/api/studio/download-apk/${token}`;

          if (body.responseMode === 'json') {
            res.json({
              ok: true,
              downloadUrl,
              filename: safeApkName,
              sizeBytes: apkBytes.length,
              packageName: stealthPackage,
              otaAppId: otaEnabled ? otaAppId : null,
              versionName: otaEnabled ? otaVersionName : null,
            });
            return;
          }

          res.setHeader('Content-Type', 'application/vnd.android.package-archive');
          res.setHeader('Content-Disposition', `attachment; filename="${safeApkName}"`);
          res.setHeader('X-Package-Name', stealthPackage);
          res.setHeader('X-Download-Url', downloadUrl);
          res.setHeader('X-Shielded-Assets', String(shielded.shieldedCount));
          if (otaEnabled) {
            res.setHeader('X-Ota-App-Id', otaAppId);
            res.setHeader('X-Ota-Version', otaVersionName);
          }
          res.send(apkBytes);
          return;
        }

        res.status(buildResp.status || 502).json({
          error: `APK compiler returned status ${buildResp.status}. Please check your files and retry.`,
        });
      } catch (err) {
        console.error('[WebStudio] APK build error:', err);
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to build Android APK right now.',
        });
      }
    }
  );

  router.post('/build-self-apk', async (req, res) => {
    try {
      const [botStatus, verifiedHost] = await Promise.all([
        ensureTelegramBotActive(),
        verifyHostBearerToken(req.header('authorization')),
      ]);
      const body = (req.body || {}) as {
        appName?: string;
        studioUrl?: string;
        responseMode?: string;
        includeAdminSession?: boolean;
      };
      const appName = (body.appName || 'Vexo').trim().slice(0, 48) || 'Vexo';

      const xfHost = String(req.header('x-forwarded-host') || req.get('host') || '')
        .split(',')[0]
        .trim();
      const xfProto = String(req.header('x-forwarded-proto') || req.protocol || 'https')
        .split(',')[0]
        .trim();
      const reqOrigin = xfHost
        ? `${xfHost.includes('.run.app') ? 'https' : xfProto}://${xfHost}`
        : '';
      const envPublicUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
      const candidateRaw = (body.studioUrl || envPublicUrl || reqOrigin).trim();
      const mappedPublicUrl = candidateRaw.replace('://ais-dev-', '://ais-pre-');
      const normalized = normalizeWebsiteInputUrl(mappedPublicUrl);
      const studioOrigin = normalized ? new URL(normalized).origin : '';

      const studioCaps: AppCapabilitiesConfig = {
        mic: true,
        camera: true,
        files: true,
        screen: true,
        floating: false,
        background: true,
        location: true,
        notifications: true,
      };
      const botUsername = botStatus.botUsername || 'apk_creator20_bot';

      let privateHostSession: { email: string; token: string } | undefined;
      if (verifiedHost && body.includeAdminSession !== false) {
        const issued = issueHostSessionToken(`${appName} Personal APK`);
        privateHostSession = { email: issued.email, token: issued.token };
      }
      const hostPresigned = Boolean(privateHostSession);

      const studioReleaseCfg = getStudioSelfReleaseConfig();
      const mobilePkg = await buildMobileStudioZipPackage({
        appName,
        studioOrigin,
        botUsername,
        capabilities: studioCaps,
        fixSeq: studioReleaseCfg.fixSeq,
        techModules: studioReleaseCfg.enabledTechModules,
        privateHostSession,
      });

      const stealthPackage = buildStealthPackageName(appName);
      const iconBytes = buildSelfStudioIconPng();

      const form = new FormData();
      form.append('app_name', appName);
      form.append('package_name', stealthPackage);
      form.append(
        'html',
        new Blob([new Uint8Array(mobilePkg.bytes)], { type: 'application/zip' }),
        mobilePkg.filename
      );
      form.append('icon', new Blob([new Uint8Array(iconBytes)], { type: 'image/png' }), 'icon.png');

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 120_000);
      const buildResp = await fetch(CREATOR_BUILD_API_URL, {
        method: 'POST',
        body: form,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      const ct = buildResp.headers.get('content-type') || '';
      if (buildResp.status === 200 && ct.includes('application/vnd.android.package-archive')) {
        const apkBytes = Buffer.from(await buildResp.arrayBuffer());
        const safeApkName =
          `${appName.replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'Vexo'}.apk`;
        saveStudioSelfApkBinary(apkBytes, safeApkName);
        const token = cacheBuiltApk(safeApkName, apkBytes, stealthPackage);
        const downloadUrl = `/api/studio/download-apk/${token}`;

        if (body.responseMode === 'json') {
          res.json({
            ok: true,
            downloadUrl,
            filename: safeApkName,
            sizeBytes: apkBytes.length,
            packageName: stealthPackage,
            studioUrl: studioOrigin,
            studioVersion: mobilePkg.version,
            botUsername,
            botActive: botStatus.active,
            hostPresigned,
          });
          return;
        }

        res.setHeader('Content-Type', 'application/vnd.android.package-archive');
        res.setHeader('Content-Disposition', `attachment; filename="${safeApkName}"`);
        res.setHeader('Content-Length', String(apkBytes.length));
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Download-Url', downloadUrl);
        res.setHeader('X-Filename', safeApkName);
        res.setHeader('X-Package-Name', stealthPackage);
        res.setHeader('X-Studio-Url', studioOrigin);
        res.setHeader('X-Studio-Version', mobilePkg.version);
        res.setHeader('X-Bot-Username', botUsername);
        res.setHeader('X-Bot-Active', String(Boolean(botStatus.active)));
        res.setHeader('X-Host-Presigned', String(hostPresigned));
        res.send(apkBytes);
        return;
      }

      res.status(buildResp.status || 502).json({
        error: `APK compiler returned status ${buildResp.status}.`,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to build VEXO Studio APK.',
      });
    }
  });

  router.post('/inspect-apk', binaryUpload.single('file'), (req, res) => {
    try {
      const uploadedFile = req.file;
      const body = req.body as { filename?: string; apkBase64?: string };
      const filename = (uploadedFile?.originalname || body?.filename || 'package.apk')
        .trim()
        .slice(0, 120);
      if (!/\.(?:apk|xapk|apks|apkm|aab|zip)$/i.test(filename)) {
        res.status(400).json({ error: 'Please upload an .apk, .xapk, .apks, or .aab file.' });
        return;
      }
      const bytes = uploadedFile?.buffer?.length
        ? uploadedFile.buffer
        : decodeBase64Strict(body?.apkBase64);
      const extracted = extractAndAnalyzePackage(filename, bytes);
      res.json({
        archiveFormat: extracted.archiveFormat,
        outputMode: extracted.outputMode,
        decisionReason: extracted.decisionReason,
        manifest: {
          packageName: extracted.manifest.packageName,
          appLabel: extracted.manifest.appLabel,
          versionName: extracted.manifest.versionName,
          versionCode: extracted.manifest.versionCode,
          minSdk: extracted.manifest.minSdk,
          targetSdk: extracted.manifest.targetSdk,
          launcherActivity: extracted.manifest.launcherActivity,
          debuggable: extracted.manifest.debuggable,
          usesCleartextTraffic: extracted.manifest.usesCleartextTraffic,
          permissions: extracted.manifest.permissions,
        },
        frameworkStack: extracted.frameworkStack,
        signingInfo: extracted.signingInfo,
        assetStats: extracted.assetStats,
        endpoints: extracted.endpoints,
        reportText: extracted.reportText.slice(0, 40_000),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to inspect APK package.',
      });
    }
  });

  return router;
}
