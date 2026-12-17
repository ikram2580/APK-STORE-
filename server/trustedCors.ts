import express from 'express';

const EXPOSED_STUDIO_HEADERS = [
  'Content-Disposition',
  'X-Download-Url',
  'X-Filename',
  'X-Package-Name',
  'X-Shielded-Assets',
  'X-Ota-App-Id',
  'X-Ota-Version',
  'X-Studio-Url',
  'X-Studio-Version',
  'X-Bot-Username',
  'X-Bot-Active',
  'X-Host-Presigned',
].join(', ');

function normalizeAiStudioHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/^ais-(?:dev|pre)-/, 'ais-');
}

export function isTrustedStudioOrigin(
  rawOrigin: string | undefined,
  req: express.Request
): boolean {
  if (!rawOrigin) return false;
  let parsed: URL;
  try {
    parsed = new URL(rawOrigin);
  } catch {
    return false;
  }

  if (parsed.origin === 'https://appassets.androidplatform.net') {
    return true;
  }

  const host = parsed.hostname.toLowerCase();
  if (
    (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
    (host === 'localhost' || host === '127.0.0.1')
  ) {
    return true;
  }

  if (parsed.protocol === 'https:' && host.endsWith('.run.app')) {
    return true;
  }

  const envAppUrl = (process.env.APP_URL || '').trim();
  if (envAppUrl) {
    try {
      const envOrigin = new URL(envAppUrl);
      if (parsed.origin === envOrigin.origin) {
        return true;
      }
    } catch {
      // ignore invalid APP_URL
    }
  }

  const reqHostHeader = String(req.header('x-forwarded-host') || req.get('host') || '')
    .split(',')[0]
    .trim()
    .split(':')[0]
    .toLowerCase();

  if (
    reqHostHeader &&
    (host === reqHostHeader ||
      normalizeAiStudioHostname(host) === normalizeAiStudioHostname(reqHostHeader))
  ) {
    return true;
  }

  return false;
}

export function trustedStudioCorsMiddleware(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  const origin = req.header('origin');
  if (origin && isTrustedStudioOrigin(origin, req)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Expose-Headers', EXPOSED_STUDIO_HEADERS);
  }

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  next();
}
