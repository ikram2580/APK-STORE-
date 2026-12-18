import { getHostAuthHeaders } from './hostAuth';

export interface VerifiedApkDownloadResult {
  blobUrl: string;
  sizeBytes: number;
  filename: string;
}

const APK_BLOB_CACHE = new Map<string, Blob>();

export function sanitizeApkFilename(rawName: string, fallback = 'app.apk'): string {
  const base = (rawName || '')
    .trim()
    .replace(/\.apk$/i, '')
    .replace(/[^\w.-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 42);
  return `${base || fallback.replace(/\.apk$/i, '') || 'app'}.apk`;
}

export function looksLikeHtmlOrCookieGate(text: string): boolean {
  const s = (text || '').trim().slice(0, 2000).toLowerCase();
  if (!s) return false;
  return (
    s.startsWith('<!doctype html') ||
    s.startsWith('<html') ||
    s.includes('cookie check') ||
    s.includes('action required to load your app') ||
    s.includes('authenticate in new window')
  );
}

export function verifyApkBinaryBytes(bytes: Uint8Array, contentType = ''): void {
  const ct = (contentType || '').toLowerCase();
  if (ct.includes('text/html')) {
    throw new Error(
      'Browser returned an authentication/Cookie Check HTML page instead of the APK binary. Please retry the download inside the Studio window.'
    );
  }
  if (bytes.byteLength < 128) {
    throw new Error('Downloaded APK payload is empty or incomplete.');
  }
  // Every valid APK is a ZIP archive starting with 'PK' (0x50, 0x4B)
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    let preview = '';
    try {
      preview = new TextDecoder('utf-8', { fatal: false }).decode(bytes.slice(0, 600));
    } catch {
      preview = '';
    }
    if (looksLikeHtmlOrCookieGate(preview)) {
      throw new Error(
        'Authentication Cookie Check intercepted the file transfer. Reload Studio and click Download again.'
      );
    }
    try {
      const parsed = JSON.parse(preview) as { error?: string };
      if (parsed?.error) {
        throw new Error(parsed.error);
      }
    } catch {
      // not JSON
    }
    throw new Error('Server did not return a valid signed .apk binary package.');
  }
}

export function triggerBlobDownload(blobUrl: string, filename: string): void {
  const safeName = sanitizeApkFilename(filename);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = safeName;
  link.rel = 'noopener noreferrer';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  // Wait generously so Android WebView CreatorXBlob async FileReader finishes cleanly
  window.setTimeout(() => {
    try {
      link.remove();
    } catch {
      // ignore
    }
  }, 60_000);
}

export async function saveVerifiedApkBuffer(
  buffer: ArrayBuffer | Uint8Array,
  filename: string,
  contentType = 'application/vnd.android.package-archive'
): Promise<VerifiedApkDownloadResult> {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  verifyApkBinaryBytes(bytes, contentType);
  const safeName = sanitizeApkFilename(filename);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: 'application/vnd.android.package-archive' });
  const blobUrl = URL.createObjectURL(blob);
  APK_BLOB_CACHE.set(blobUrl, blob);
  triggerBlobDownload(blobUrl, safeName);
  return {
    blobUrl,
    sizeBytes: blob.size,
    filename: safeName,
  };
}

export async function shareApkViaNativeSheet(
  blobUrl: string,
  filename: string
): Promise<boolean> {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return false;
  }
  try {
    let blob = APK_BLOB_CACHE.get(blobUrl);
    if (!blob && blobUrl.startsWith('blob:')) {
      const r = await fetch(blobUrl);
      if (r.ok) blob = await r.blob();
    }
    if (!blob) return false;
    const safeName = sanitizeApkFilename(filename);
    const file = new File([blob], safeName, {
      type: 'application/vnd.android.package-archive',
    });
    if (typeof navigator.canShare === 'function' && !navigator.canShare({ files: [file] })) {
      return false;
    }
    await navigator.share({
      title: safeName,
      files: [file],
    });
    return true;
  } catch {
    return false;
  }
}

export async function downloadVerifiedApk(
  url: string,
  filename: string,
  existingBlobUrl?: string | null
): Promise<VerifiedApkDownloadResult> {
  const safeName = sanitizeApkFilename(filename);
  if (existingBlobUrl && existingBlobUrl.startsWith('blob:')) {
    triggerBlobDownload(existingBlobUrl, safeName);
    return {
      blobUrl: existingBlobUrl,
      sizeBytes: APK_BLOB_CACHE.get(existingBlobUrl)?.size || 0,
      filename: safeName,
    };
  }
  if (url.startsWith('blob:')) {
    triggerBlobDownload(url, safeName);
    return {
      blobUrl: url,
      sizeBytes: APK_BLOB_CACHE.get(url)?.size || 0,
      filename: safeName,
    };
  }

  let authHeaders: Record<string, string> = {};
  try {
    const resolved = new URL(url, typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1');
    const isSameOriginApi =
      typeof window !== 'undefined' &&
      resolved.origin === window.location.origin &&
      resolved.pathname.startsWith('/api/');
    const isStudioRoute =
      resolved.pathname.startsWith('/api/studio/') ||
      resolved.pathname.startsWith('/api/ota/studio-');
    if (isSameOriginApi || isStudioRoute) {
      authHeaders = await getHostAuthHeaders();
    }
  } catch {
    // ignore URL parse error
  }

  const resp = await fetch(url, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders,
    cache: 'no-store',
  });
  const ct = resp.headers.get('content-type') || '';
  if (!resp.ok) {
    if (ct.includes('application/json')) {
      const errJson = (await resp.json().catch(() => ({}))) as { error?: string };
      throw new Error(errJson.error || `APK download failed (${resp.status}).`);
    }
    const errText = await resp.text().catch(() => '');
    if (looksLikeHtmlOrCookieGate(errText)) {
      throw new Error(
        'Session cookie check prevented download. Please keep the Studio open and try again.'
      );
    }
    throw new Error(`APK download failed (${resp.status}).`);
  }

  const ab = await resp.arrayBuffer();
  return saveVerifiedApkBuffer(ab, safeName, ct);
}
