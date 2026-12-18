import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type express from 'express';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_KEYS_FILE = path.resolve(__dirname, 'data', 'ota', '.server-keys.json');

interface PersistedServerKeys {
  releaseSecretHex: string;
  appChannelSecretHex: string;
}

let cachedKeys: { releaseKey: Buffer; appChannelKey: Buffer } | null = null;

function loadOrCreateServerKeys(): { releaseKey: Buffer; appChannelKey: Buffer } {
  if (cachedKeys) return cachedKeys;

  const envKey = (process.env.VEXO_RELEASE_SIGNING_KEY || '').trim();
  if (envKey.length >= 16) {
    cachedKeys = {
      releaseKey: crypto.createHash('sha256').update(`rel:${envKey}`, 'utf8').digest(),
      appChannelKey: crypto.createHash('sha256').update(`app:${envKey}`, 'utf8').digest(),
    };
    return cachedKeys;
  }

  try {
    if (fs.existsSync(SERVER_KEYS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SERVER_KEYS_FILE, 'utf8')) as Partial<PersistedServerKeys>;
      if (
        parsed.releaseSecretHex &&
        /^[a-f0-9]{64}$/i.test(parsed.releaseSecretHex) &&
        parsed.appChannelSecretHex &&
        /^[a-f0-9]{64}$/i.test(parsed.appChannelSecretHex)
      ) {
        cachedKeys = {
          releaseKey: Buffer.from(parsed.releaseSecretHex, 'hex'),
          appChannelKey: Buffer.from(parsed.appChannelSecretHex, 'hex'),
        };
        return cachedKeys;
      }
    }
  } catch {
    // regenerate if unreadable
  }

  const generated: PersistedServerKeys = {
    releaseSecretHex: crypto.randomBytes(32).toString('hex'),
    appChannelSecretHex: crypto.randomBytes(32).toString('hex'),
  };
  try {
    const dir = path.dirname(SERVER_KEYS_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    const tmp = `${SERVER_KEYS_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(generated, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, SERVER_KEYS_FILE);
    try {
      fs.chmodSync(SERVER_KEYS_FILE, 0o600);
    } catch {
      // non-fatal
    }
  } catch {
    // keep in memory if read-only fs
  }

  cachedKeys = {
    releaseKey: Buffer.from(generated.releaseSecretHex, 'hex'),
    appChannelKey: Buffer.from(generated.appChannelSecretHex, 'hex'),
  };
  return cachedKeys;
}

function getReleaseSigningKey(): Buffer {
  return loadOrCreateServerKeys().releaseKey;
}

function getClientChannelSigningKey(): Buffer {
  return loadOrCreateServerKeys().appChannelKey;
}

/**
 * Generates an app-scoped HMAC token locked strictly to a single appId.
 * A compromised client APK holding this token can ONLY fetch updates and post
 * passive device telemetry for its own appId — zero access to Host routes or other apps.
 */
export function deriveAppClientToken(appId: string): string {
  const cleanId = (appId || '').trim();
  const digest = crypto
    .createHmac('sha256', getClientChannelSigningKey())
    .update(`vexo:app-channel:v1:${cleanId}`, 'utf8')
    .digest('hex');
  return `vxapp_${digest.slice(0, 48)}`;
}

export function verifyAppClientToken(appId: string, candidateToken?: string | null): boolean {
  const cleanId = (appId || '').trim();
  const cleanCandidate = (candidateToken || '').trim();
  if (!cleanId || !/^vxapp_[a-f0-9]{48}$/i.test(cleanCandidate)) {
    return false;
  }
  const expected = deriveAppClientToken(cleanId);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(cleanCandidate.toLowerCase(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function canonicalizePayload(payload: Record<string, unknown>): string {
  const sortedKeys = Object.keys(payload).sort();
  const normalized: Record<string, unknown> = {};
  for (const k of sortedKeys) {
    const val = payload[k];
    if (val !== undefined) normalized[k] = val;
  }
  return JSON.stringify(normalized);
}

export function signReleaseManifest(payload: Record<string, unknown>): string {
  const canonical = canonicalizePayload(payload);
  return crypto.createHmac('sha256', getReleaseSigningKey()).update(canonical, 'utf8').digest('hex');
}

export function verifyReleaseManifest(payload: Record<string, unknown>, signature: string): boolean {
  if (!signature || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = signReleaseManifest(payload);
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(signature, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

interface HardeningMetricsState {
  startedAt: string;
  totalRequests: number;
  rateLimitBlocked: number;
  unauthorizedBlocked: number;
  appTokensVerified: number;
  verifiedReleasesSigned: number;
  fixUpdatesPublished: number;
  studioFixUpdatesPushed: number;
  releasesPurged: number;
  lastBlockedAt: string | null;
}

const metrics: HardeningMetricsState = {
  startedAt: new Date().toISOString(),
  totalRequests: 0,
  rateLimitBlocked: 0,
  unauthorizedBlocked: 0,
  appTokensVerified: 0,
  verifiedReleasesSigned: 0,
  fixUpdatesPublished: 0,
  studioFixUpdatesPushed: 0,
  releasesPurged: 0,
  lastBlockedAt: null,
};

export function recordRequestMetric(): void {
  metrics.totalRequests += 1;
}

export function recordRateLimitBlocked(): void {
  metrics.rateLimitBlocked += 1;
  metrics.lastBlockedAt = new Date().toISOString();
}

export function recordUnauthorizedBlocked(): void {
  metrics.unauthorizedBlocked += 1;
  metrics.lastBlockedAt = new Date().toISOString();
}

export function recordAppTokenVerified(): void {
  metrics.appTokensVerified += 1;
}

export function recordReleaseSigned(isFixUpdate: boolean): void {
  metrics.verifiedReleasesSigned += 1;
  if (isFixUpdate) {
    metrics.fixUpdatesPublished += 1;
  }
}

export function recordStudioFixUpdatePushed(): void {
  metrics.studioFixUpdatesPushed += 1;
}

export function recordReleasesPurged(count = 1): void {
  metrics.releasesPurged += Math.max(0, Math.trunc(count));
}

export function getServerHardeningMetrics() {
  const mem = process.memoryUsage();
  return {
    startedAt: metrics.startedAt,
    uptimeSeconds: Math.floor(process.uptime()),
    rssMb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
    heapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
    heapTotalMb: Math.round((mem.heapTotal / (1024 * 1024)) * 10) / 10,
    totalRequests: metrics.totalRequests,
    rateLimitBlocked: metrics.rateLimitBlocked,
    unauthorizedBlocked: metrics.unauthorizedBlocked,
    appTokensVerified: metrics.appTokensVerified,
    verifiedReleasesSigned: metrics.verifiedReleasesSigned,
    fixUpdatesPublished: metrics.fixUpdatesPublished,
    studioFixUpdatesPushed: metrics.studioFixUpdatesPushed,
    releasesPurged: metrics.releasesPurged,
    lastBlockedAt: metrics.lastBlockedAt,
    shieldGrade: 'Zero-Trust Isolated · Triple-Cascade · HMAC-SHA256',
  };
}

export function securityHeadersMiddleware(
  _req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  recordRequestMetric();
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-XSS-Protection', '0');
  res.setHeader('Permissions-Policy', 'interest-cohort=()');
  res.setHeader('X-Vexo-Shield', 'hardened-v2');
  res.setHeader('X-Developer-Id', '@PAPA_X_20');
  next();
}

interface BucketEntry {
  count: number;
  resetAt: number;
}

const limitersRegistry = new Map<string, Map<string, BucketEntry>>();

function extractClientIp(req: express.Request): string {
  const xff = String(req.header('x-forwarded-for') || '')
    .split(',')[0]
    .trim();
  if (xff) return xff.slice(0, 64);
  return String(req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
}

export function createRateLimitMiddleware(opts: {
  name: string;
  windowMs: number;
  maxRequests: number;
}): express.RequestHandler {
  const buckets = new Map<string, BucketEntry>();
  limitersRegistry.set(opts.name, buckets);

  const sweepInterval = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of buckets.entries()) {
      if (v.resetAt <= now) buckets.delete(k);
    }
  }, Math.max(30_000, opts.windowMs));
  sweepInterval.unref();

  return (req, res, next) => {
    if (req.method === 'OPTIONS') {
      next();
      return;
    }
    const now = Date.now();
    const ip = extractClientIp(req);
    const key = `${opts.name}:${ip}`;
    let entry = buckets.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + opts.windowMs };
      buckets.set(key, entry);
    }
    entry.count += 1;

    const remaining = Math.max(0, opts.maxRequests - entry.count);
    res.setHeader('X-RateLimit-Limit', String(opts.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));

    if (entry.count > opts.maxRequests) {
      const retrySec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      recordRateLimitBlocked();
      res.setHeader('Retry-After', String(retrySec));
      res.status(429).json({
        error: 'Too many requests. Please wait a moment and retry.',
        code: 'RATE_LIMITED',
        retryAfterSeconds: retrySec,
      });
      return;
    }

    next();
  };
}
