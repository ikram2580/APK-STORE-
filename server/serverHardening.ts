import crypto from 'crypto';
import type express from 'express';

const EPHEMERAL_SIGNING_KEY = crypto.randomBytes(32);

function getReleaseSigningKey(): Buffer {
  const envKey = (process.env.VEXO_RELEASE_SIGNING_KEY || '').trim();
  if (envKey.length >= 16) {
    return crypto.createHash('sha256').update(envKey, 'utf8').digest();
  }
  return EPHEMERAL_SIGNING_KEY;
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
  verifiedReleasesSigned: number;
  fixUpdatesPublished: number;
  studioFixUpdatesPushed: number;
  lastBlockedAt: string | null;
}

const metrics: HardeningMetricsState = {
  startedAt: new Date().toISOString(),
  totalRequests: 0,
  rateLimitBlocked: 0,
  verifiedReleasesSigned: 0,
  fixUpdatesPublished: 0,
  studioFixUpdatesPushed: 0,
  lastBlockedAt: null,
};

export function recordRequestMetric(): void {
  metrics.totalRequests += 1;
}

export function recordRateLimitBlocked(): void {
  metrics.rateLimitBlocked += 1;
  metrics.lastBlockedAt = new Date().toISOString();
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
    verifiedReleasesSigned: metrics.verifiedReleasesSigned,
    fixUpdatesPublished: metrics.fixUpdatesPublished,
    studioFixUpdatesPushed: metrics.studioFixUpdatesPushed,
    lastBlockedAt: metrics.lastBlockedAt,
    shieldGrade: 'A+ Triple-Cascade · HMAC-SHA256',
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
