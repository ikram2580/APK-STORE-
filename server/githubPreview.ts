import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import AdmZip from 'adm-zip';

export interface GitHubPreviewResolved {
  matched: boolean;
  owner: string;
  repo: string;
  branch: string;
  entryPath: string;
  rawBaseUrl: string;
  html: string;
  title: string;
  description: string;
  themeColor: string;
  inlinedAssetsCount: number;
  unbuiltSpaWarning?: string;
}

export interface PublishedPreviewMeta {
  previewId: string;
  slug: string;
  appName: string;
  title: string;
  sourceFilename: string;
  sizeBytes: number;
  createdAt: string;
  updatedAt: string;
}

const DATA_DIR = path.join(process.cwd(), 'server', 'data', 'published-previews');
const INDEX_FILE = path.join(DATA_DIR, 'previews-index.json');
const MAX_PUBLISHED_PREVIEWS = 80;

function ensurePreviewDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readPreviewIndex(): PublishedPreviewMeta[] {
  ensurePreviewDir();
  try {
    if (!fs.existsSync(INDEX_FILE)) return [];
    const raw = fs.readFileSync(INDEX_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PublishedPreviewMeta[]) : [];
  } catch {
    return [];
  }
}

function writePreviewIndex(items: PublishedPreviewMeta[]): void {
  ensurePreviewDir();
  const trimmed = items.slice(0, MAX_PUBLISHED_PREVIEWS);
  const keepIds = new Set(trimmed.map((i) => i.previewId));
  for (const entry of fs.readdirSync(DATA_DIR)) {
    if (entry.endsWith('.html')) {
      const id = entry.replace(/\.html$/i, '');
      if (!keepIds.has(id)) {
        try {
          fs.unlinkSync(path.join(DATA_DIR, entry));
        } catch {
          // ignore cleanup errors
        }
      }
    }
  }
  fs.writeFileSync(INDEX_FILE, JSON.stringify(trimmed, null, 2), 'utf8');
}

function sanitizeSlug(input: string): string {
  const base = (input || 'preview')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return base || 'app-preview';
}

export function publishLivePreview(params: {
  appName: string;
  title?: string;
  html: string;
  sourceFilename?: string;
  previewId?: string;
}): PublishedPreviewMeta {
  ensurePreviewDir();
  const htmlStr = (params.html || '').trim();
  if (!htmlStr) {
    throw new Error('Preview HTML cannot be empty.');
  }

  const now = new Date().toISOString();
  const list = readPreviewIndex();
  const requestedId =
    params.previewId && /^[a-z0-9_-]{4,64}$/i.test(params.previewId.trim())
      ? params.previewId.trim()
      : '';
  const existingIdx = requestedId
    ? list.findIndex((x) => x.previewId === requestedId || x.slug === requestedId)
    : -1;

  const previewId =
    existingIdx >= 0
      ? list[existingIdx].previewId
      : `${sanitizeSlug(params.appName)}-${crypto.randomBytes(3).toString('hex')}`;

  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(htmlStr);
  const resolvedTitle =
    (params.title || titleMatch?.[1]?.replace(/\s+/g, ' ').trim() || params.appName || 'Web Preview').slice(
      0,
      90
    );

  const meta: PublishedPreviewMeta = {
    previewId,
    slug: previewId,
    appName: (params.appName || 'Vexo Preview').trim().slice(0, 60) || 'Vexo Preview',
    title: resolvedTitle,
    sourceFilename: (params.sourceFilename || 'index.html').trim().slice(0, 100),
    sizeBytes: Buffer.byteLength(htmlStr, 'utf8'),
    createdAt: existingIdx >= 0 ? list[existingIdx].createdAt : now,
    updatedAt: now,
  };

  fs.writeFileSync(path.join(DATA_DIR, `${previewId}.html`), htmlStr, 'utf8');
  const nextList = [meta, ...list.filter((x) => x.previewId !== previewId)];
  writePreviewIndex(nextList);
  return meta;
}

export function listPublishedPreviews(limit = 30): PublishedPreviewMeta[] {
  return readPreviewIndex().slice(0, Math.max(1, limit));
}

export function getPublishedPreviewById(
  previewIdOrSlug: string
): { meta: PublishedPreviewMeta; html: string } | null {
  const clean = (previewIdOrSlug || '').trim();
  if (!/^[a-z0-9_-]{3,80}$/i.test(clean)) return null;
  const list = readPreviewIndex();
  const meta = list.find((x) => x.previewId === clean || x.slug === clean);
  if (!meta) return null;
  const htmlPath = path.join(DATA_DIR, `${meta.previewId}.html`);
  if (!fs.existsSync(htmlPath)) return null;
  return {
    meta,
    html: fs.readFileSync(htmlPath, 'utf8'),
  };
}

export function deletePublishedPreview(previewIdOrSlug: string): boolean {
  const clean = (previewIdOrSlug || '').trim();
  if (!clean) return false;
  const list = readPreviewIndex();
  const hit = list.find((x) => x.previewId === clean || x.slug === clean);
  if (!hit) return false;
  const htmlPath = path.join(DATA_DIR, `${hit.previewId}.html`);
  try {
    if (fs.existsSync(htmlPath)) fs.unlinkSync(htmlPath);
  } catch {
    // ignore unlink errors
  }
  writePreviewIndex(list.filter((x) => x.previewId !== hit.previewId));
  return true;
}

async function fetchTextSafe(url: string, timeoutMs = 4500): Promise<string | null> {
  const ctrl = new AbortController();
  const tm = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      method: 'GET',
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'VexoStudioPreviewResolver/2.0',
        Accept: 'text/html,text/css,application/javascript,application/json,text/plain,*/*',
      },
    });
    if (!resp.ok) {
      await resp.body?.cancel().catch(() => undefined);
      return null;
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length > 2_500_000) return null;
    return buf.toString('utf8');
  } catch {
    return null;
  } finally {
    clearTimeout(tm);
  }
}

export function parseGitHubUrl(rawUrl: string): {
  owner: string;
  repo: string;
  branch?: string;
  subPath?: string;
  isRaw: boolean;
} | null {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    const parts = u.pathname.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);

    if (host === 'raw.githubusercontent.com' && parts.length >= 4) {
      const [owner, repo, branch, ...rest] = parts;
      return { owner, repo, branch, subPath: rest.join('/'), isRaw: true };
    }

    if ((host === 'github.com' || host === 'www.github.com') && parts.length >= 2) {
      const owner = parts[0];
      const repo = parts[1].replace(/\.git$/i, '');
      if (
        !owner ||
        !repo ||
        ['settings', 'marketplace', 'explore', 'topics', 'features', 'login', 'signup'].includes(
          owner.toLowerCase()
        )
      ) {
        return null;
      }
      if ((parts[2] === 'blob' || parts[2] === 'tree') && parts.length >= 4) {
        return {
          owner,
          repo,
          branch: parts[3],
          subPath: parts.slice(4).join('/'),
          isRaw: false,
        };
      }
      return { owner, repo, isRaw: false };
    }

    return null;
  } catch {
    return null;
  }
}

export async function resolveGitHubRepoPreview(rawUrl: string): Promise<GitHubPreviewResolved | null> {
  const parsed = parseGitHubUrl(rawUrl);
  if (!parsed) return null;

  const { owner, repo } = parsed;
  let branch = parsed.branch || '';
  if (!branch) {
    try {
      const metaText = await fetchTextSafe(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
        3200
      );
      if (metaText) {
        const metaJson = JSON.parse(metaText) as { default_branch?: string };
        if (metaJson.default_branch) branch = metaJson.default_branch;
      }
    } catch {
      // fall back to main/master
    }
  }

  const candidateBranches = Array.from(
    new Set([branch, 'gh-pages', 'main', 'master'].filter(Boolean))
  );
  const candidatePaths: string[] = [];
  if (parsed.subPath) {
    if (/\.html?$/i.test(parsed.subPath)) {
      candidatePaths.push(parsed.subPath);
    } else {
      candidatePaths.push(`${parsed.subPath.replace(/\/+$/, '')}/index.html`);
    }
  } else {
    candidatePaths.push('index.html', 'dist/index.html', 'docs/index.html', 'public/index.html');
  }

  let foundHtml = '';
  let foundBranch = candidateBranches[0] || 'main';
  let foundEntryPath = candidatePaths[0] || 'index.html';

  outer: for (const br of candidateBranches) {
    for (const entryPath of candidatePaths) {
      const rawUrlCandidate = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(br)}/${entryPath}`;
      const txt = await fetchTextSafe(rawUrlCandidate, 4000);
      if (txt && /<(?:!doctype|html|head|body|div|script|h1)\b/i.test(txt)) {
        foundHtml = txt;
        foundBranch = br;
        foundEntryPath = entryPath;
        break outer;
      }
    }
  }

  if (!foundHtml) {
    return null;
  }

  const entryDir = path.posix.dirname(foundEntryPath);
  const dirSegment = entryDir && entryDir !== '.' ? `${entryDir}/` : '';
  const rawBaseUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(foundBranch)}/${dirSegment}`;

  let unbuiltSpaWarning: string | undefined;
  if (/src=["']\/?src\/main\.(?:tsx?|jsx?)["']/i.test(foundHtml)) {
    unbuiltSpaWarning =
      'This GitHub repository contains unbuilt Vite/TypeScript source (/src/main.tsx). Build dist/index.html or export a GitHub Pages ZIP so browsers can render it directly.';
  }

  let html = foundHtml;
  let inlinedAssetsCount = 0;

  const resolveRawAssetUrl = (ref: string): string | null => {
    const clean = ref.split('?')[0].split('#')[0].trim();
    if (!clean || /^(https?:|data:|blob:|mailto:|tel:|\/\/)/i.test(clean)) return null;
    const normalized = clean.startsWith('/') ? clean.slice(1) : `${dirSegment}${clean.replace(/^\.\//, '')}`;
    return `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(foundBranch)}/${path.posix.normalize(normalized)}`;
  };

  // Inline local stylesheets cleanly (capped at 6 stylesheets so preview resolves fast)
  const cssMatches = Array.from(
    html.matchAll(/<link\b([^>]*?)\bhref=["']([^"']+)["']([^>]*)>/gi)
  ).slice(0, 6);
  for (const m of cssMatches) {
    const full = m[0];
    const attrs = `${m[1]} ${m[3]}`;
    if (!/rel=["'][^"']*stylesheet/i.test(attrs)) continue;
    const rawCssUrl = resolveRawAssetUrl(m[2]);
    if (!rawCssUrl) continue;
    const cssText = await fetchTextSafe(rawCssUrl, 2500);
    if (cssText) {
      html = html.replace(full, `<style>${cssText}</style>`);
      inlinedAssetsCount += 1;
    }
  }

  // Inline local classic/module JS scripts (excluding unbuilt .tsx/.ts)
  const jsMatches = Array.from(
    html.matchAll(/<script\b([^>]*?)\bsrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi)
  ).slice(0, 6);
  for (const m of jsMatches) {
    const full = m[0];
    const src = m[2];
    if (/\.(?:tsx?|jsx?)(?:\?|$)/i.test(src) && !/\.m?js(?:\?|$)/i.test(src)) continue;
    const rawJsUrl = resolveRawAssetUrl(src);
    if (!rawJsUrl) continue;
    const jsText = await fetchTextSafe(rawJsUrl, 2500);
    if (jsText) {
      const attrs = `${m[1]} ${m[3]}`.replace(/\bsrc=["'][^"']+["']/i, '');
      html = html.replace(full, `<script${attrs}>${jsText.replace(/<\/script>/gi, '<\\/script>')}</script>`);
      inlinedAssetsCount += 1;
    }
  }

  if (!/<base\b/i.test(html)) {
    const baseTag = `<base href="${rawBaseUrl}">`;
    if (/<head[^>]*>/i.test(html)) {
      html = html.replace(/<head([^>]*)>/i, `<head$1>\n${baseTag}`);
    } else {
      html = `${baseTag}\n${html}`;
    }
  }

  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const descMatch =
    /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i.exec(html);
  const themeMatch =
    /<meta[^>]+name=["']theme-color["'][^>]+content=["'](#[0-9a-f]{3,8})["']/i.exec(html);

  return {
    matched: true,
    owner,
    repo,
    branch: foundBranch,
    entryPath: foundEntryPath,
    rawBaseUrl,
    html,
    title: (titleMatch?.[1]?.replace(/\s+/g, ' ').trim() || repo).slice(0, 90),
    description: (descMatch?.[1]?.trim() || `GitHub Preview: ${owner}/${repo}`).slice(0, 200),
    themeColor: themeMatch?.[1] || '#0EA5E9',
    inlinedAssetsCount,
    unbuiltSpaWarning,
  };
}

/**
 * Packages standalone HTML into a clean GitHub Pages ready ZIP:
 * - Rewrites leading /assets/ paths to relative ./assets/ so subfolder Pages (username.github.io/repo/) work
 * - Includes .nojekyll + 404.html SPA fallback + manifest.webmanifest + README.md
 */
export function buildGitHubPagesZip(params: {
  appName: string;
  html: string;
  iconBytes?: Buffer;
}): { filename: string; bytes: Buffer } {
  const safeSlug = sanitizeSlug(params.appName || 'vexo-app');
  let html = (params.html || '').trim();
  if (!html) {
    throw new Error('Project HTML is empty.');
  }

  // Rewrite root-absolute asset paths carefully for username.github.io/<repo>/ compatibility
  html = html.replace(/\b(href|src)=["']\/(?!\/)([^"']+)["']/gi, '$1="./$2"');

  if (!/manifest\.webmanifest/i.test(html) && /<\/head>/i.test(html)) {
    html = html.replace(
      /<\/head>/i,
      `  <link rel="manifest" href="./manifest.webmanifest" />\n</head>`
    );
  }

  const manifest = {
    name: params.appName || 'Vexo Web App',
    short_name: (params.appName || 'VexoApp').slice(0, 16),
    start_url: './index.html',
    display: 'standalone',
    background_color: '#0B111E',
    theme_color: '#0EA5E9',
    icons: params.iconBytes
      ? [{ src: './icon.png', sizes: '512x512', type: 'image/png' }]
      : [],
  };

  const readme = [
    `# ${params.appName || 'Vexo Web App'} — GitHub Pages Preview Bundle`,
    '',
    'Generated by Vexo Studio (@PAPA_X_20).',
    '',
    '## Publish Preview on GitHub Pages in 30 Seconds',
    '1. Extract this ZIP archive.',
    '2. Upload all files (`index.html`, `.nojekyll`, `404.html`, `manifest.webmanifest`) to your GitHub repository root (or `gh-pages` branch).',
    '3. Open **Repository Settings -> Pages** -> select your branch -> **Save**.',
    '4. Your preview will go live cleanly at `https://<your-username>.github.io/<your-repo>/`.',
    '',
    '`.nojekyll` and relative `./` paths are already included so assets and underscore files never 404.',
  ].join('\n');

  const zip = new AdmZip();
  zip.addFile('index.html', Buffer.from(html, 'utf8'));
  zip.addFile('404.html', Buffer.from(html, 'utf8'));
  zip.addFile('.nojekyll', Buffer.alloc(0));
  zip.addFile('manifest.webmanifest', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));
  if (params.iconBytes) {
    zip.addFile('icon.png', params.iconBytes);
  }
  zip.addFile('README.md', Buffer.from(readme, 'utf8'));

  return {
    filename: `${safeSlug}-github-pages.zip`,
    bytes: zip.toBuffer(),
  };
}

export async function publishBundleToGitHubRepo(params: {
  ownerRepo: string;
  branch?: string;
  appName: string;
  html: string;
  iconBytes?: Buffer;
}): Promise<{
  repoUrl: string;
  branchUrl: string;
  pagesUrl: string;
  committedFiles: string[];
}> {
  const token = (process.env.GITHUB_TOKEN || '').trim();
  if (!token) {
    const err = new Error(
      'Server GITHUB_TOKEN secret is not configured. Use Instant Live Preview or Download GitHub Pages ZIP below.'
    ) as Error & { code?: string };
    err.code = 'GITHUB_TOKEN_MISSING';
    throw err;
  }

  const cleaned = (params.ownerRepo || '')
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length < 2) {
    throw new Error('Enter a valid GitHub repository in owner/repo format (e.g. username/my-preview).');
  }
  const owner = parts[0];
  const repo = parts[1];
  const branch = (params.branch || 'gh-pages').trim() || 'gh-pages';

  let cleanHtml = (params.html || '').trim();
  cleanHtml = cleanHtml.replace(/\b(href|src)=["']\/(?!\/)([^"']+)["']/gi, '$1="./$2"');

  const filesToCommit: Array<{ path: string; contentBase64: string }> = [
    { path: 'index.html', contentBase64: Buffer.from(cleanHtml, 'utf8').toString('base64') },
    { path: '404.html', contentBase64: Buffer.from(cleanHtml, 'utf8').toString('base64') },
    { path: '.nojekyll', contentBase64: '' },
  ];
  if (params.iconBytes) {
    filesToCommit.push({ path: 'icon.png', contentBase64: params.iconBytes.toString('base64') });
  }

  const ghHeaders = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'VexoStudioPublisher/2.0',
    'Content-Type': 'application/json',
  };

  for (const file of filesToCommit) {
    const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${file.path}`;
    let existingSha: string | undefined;
    const getResp = await fetch(`${apiUrl}?ref=${encodeURIComponent(branch)}`, { headers: ghHeaders });
    if (getResp.ok) {
      const existing = (await getResp.json()) as { sha?: string };
      existingSha = existing.sha;
    }

    const putResp = await fetch(apiUrl, {
      method: 'PUT',
      headers: ghHeaders,
      body: JSON.stringify({
        message: `Publish ${params.appName || 'Web Preview'} via Vexo Studio`,
        content: file.contentBase64,
        branch,
        ...(existingSha ? { sha: existingSha } : {}),
      }),
    });

    if (!putResp.ok) {
      const errJson = (await putResp.json().catch(() => ({}))) as { message?: string };
      throw new Error(errJson.message || `GitHub API returned status ${putResp.status} for ${file.path}.`);
    }
  }

  // Try enabling GitHub Pages quietly if not yet active
  try {
    await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pages`,
      {
        method: 'POST',
        headers: ghHeaders,
        body: JSON.stringify({ source: { branch, path: '/' } }),
      }
    );
  } catch {
    // Non-fatal if Pages is already enabled or controlled by org policy
  }

  return {
    repoUrl: `https://github.com/${owner}/${repo}`,
    branchUrl: `https://github.com/${owner}/${repo}/tree/${encodeURIComponent(branch)}`,
    pagesUrl: `https://${owner}.github.io/${repo}/`,
    committedFiles: filesToCommit.map((f) => f.path),
  };
}
