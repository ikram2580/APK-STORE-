import express from 'express';
import { Resvg } from '@resvg/resvg-js';
import { verifyHostBearerToken } from './googleAuthSync.ts';
import { getAdminStats, getBuildFullArchive } from './botStore.ts';
import { trustedStudioCorsMiddleware } from './trustedCors.ts';
import {
  attachRebuiltApk,
  broadcastPushNotificationToApps,
  buildAppAnalyticsSummary,
  bumpSemver,
  createOrRegisterOtaApp,
  deleteOtaApp,
  enqueueAppPushNotification,
  generateAppId,
  getAppPendingNotifications,
  getGlobalOtaOverview,
  getOtaApp,
  getStudioSelfReleaseConfig,
  isValidOtaId,
  listOtaApps,
  markPushNotificationDelivered,
  OtaUpdateKind,
  OtaUpdateMode,
  publishOtaCodeUpdate,
  purgeLegacyReleasesNow,
  pushStudioSelfFixUpdate,
  readLatestApkFile,
  readLatestSourceText,
  readReleaseShieldedHtml,
  readReleaseSourceBytes,
  readStudioSelfApkBinary,
  recordDeviceCheckin,
  recordOtaDeviceEvent,
  rollbackOtaRelease,
  saveStudioSelfApkBinary,
  updateOtaAppSettings,
} from './otaStore.ts';
import {
  analyzeProjectCapabilities,
  AppCapabilitiesConfig,
  applySecurityShield,
  BrandAdConfig,
  extractHtmlSummary,
} from './securityShield.ts';
import {
  buildStealthPackageName,
  CREATOR_BUILD_API_URL,
  ensureTelegramBotActive,
  getBotStatus,
} from './telegramBot.ts';
import {
  buildMobileStudioHtmlDocument,
  buildMobileStudioZipPackage,
  invalidateMobileStudioBundleCache,
} from './mobileStudioBundle.ts';
import { buildInteractivePreviewHtml } from './webStudioRoutes.ts';
import {
  deriveAppClientToken,
  getServerHardeningMetrics,
  recordAppTokenVerified,
  recordUnauthorizedBlocked,
  sha256Hex,
  signReleaseManifest,
  verifyAppClientToken,
} from './serverHardening.ts';
import {
  deleteCustomTechModule,
  listAllTechModules,
  registerCustomTechModule,
  setTechModuleEnabled,
  TechModuleCategory,
} from './techModules.ts';

function resolvePublicOrigin(req: express.Request, overrideOrigin?: string): string {
  if (overrideOrigin && /^https?:\/\/[a-zA-Z0-9.-]+(?::\d+)?$/i.test(overrideOrigin.trim())) {
    const clean = overrideOrigin.trim().replace(/\/+$/, '');
    if (!/localhost|127\.0\.0\.1|0\.0\.0\.0/i.test(clean)) return clean;
  }
  const xfHost = String(req.header('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  const xfProto = String(req.header('x-forwarded-proto') || req.protocol || 'https')
    .split(',')[0]
    .trim();
  const proto = xfHost.includes('.run.app') ? 'https' : xfProto === 'http' ? 'http' : 'https';
  if (xfHost) return `${proto}://${xfHost}`;
  return 'http://127.0.0.1:3000';
}

function buildFallbackApkIconPng(appName: string): Buffer {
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
    <text x="256" y="294" text-anchor="middle" font-family="Noto Sans, Noto Sans Bengali, DejaVu Sans, sans-serif" font-size="168" font-weight="800" fill="#F8FAFC">${initials.replace(/[<>&"']/g, '')}</text>
  </svg>`;
  const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: 512 } });
  return Buffer.from(resvg.render().asPng());
}

function extractExpectedFeatureIds(html: string): string[] {
  const sample = (html || '').slice(0, 180_000);
  const ids: string[] = [];
  const rx = /\bid=["']([a-zA-Z][a-zA-Z0-9_-]{1,40})["']/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(sample)) !== null && ids.length < 8) {
    const val = m[1];
    if (/^_vx/i.test(val)) continue;
    if (!ids.includes(val)) ids.push(val);
  }
  return ids;
}

function extractAppTokenFromRequest(
  req: express.Request,
  bodyToken?: unknown
): string {
  const hdr = req.header('x-app-token');
  if (hdr && hdr.trim()) return hdr.trim();
  if (typeof bodyToken === 'string' && bodyToken.trim()) return bodyToken.trim();
  if (typeof req.query.t === 'string' && req.query.t.trim()) return req.query.t.trim();
  return '';
}

/**
 * Isolated OTA delivery & passive telemetry endpoints called by installed Android APKs.
 * Zero-Trust: each client APK holds only an HMAC-SHA256 channel token locked to its own appId.
 */
export function createPublicOtaRouter(): express.Router {
  const router = express.Router();
  router.use(express.json({ limit: '64kb' }));

  router.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-App-Token');
    res.setHeader(
      'Access-Control-Expose-Headers',
      'X-Bundle-Sha256, X-Release-Sig, X-Studio-Version, X-Fix-Seq, X-Min-Version-Code, X-Purge-Old-Code, Content-Disposition'
    );
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  router.post('/checkin', async (req, res) => {
    try {
      const body = (req.body || {}) as {
        appId?: string;
        appToken?: string;
        deviceId?: string;
        versionCode?: number;
        versionName?: string;
        userAgent?: string;
        platform?: string;
        screen?: string;
        language?: string;
        timezone?: string;
        latitude?: number;
        longitude?: number;
        accuracyM?: number;
        ramGb?: number;
        cpuCores?: number;
        networkType?: string;
        installedAt?: string;
        lastUpdatedAt?: string;
      };

      if (!isValidOtaId(body.appId) || !isValidOtaId(body.deviceId)) {
        res.status(400).json({ error: 'Valid appId and deviceId are required.' });
        return;
      }

      const appToken = extractAppTokenFromRequest(req, body.appToken);
      if (!verifyAppClientToken(body.appId, appToken)) {
        recordUnauthorizedBlocked();
        res.status(403).json({
          error: 'Isolated app-channel signature verification failed.',
          code: 'APP_CHANNEL_FORBIDDEN',
        });
        return;
      }
      recordAppTokenVerified();

      const vCode =
        typeof body.versionCode === 'number' && Number.isFinite(body.versionCode)
          ? Math.max(1, Math.min(100_000, Math.floor(body.versionCode)))
          : 1;

      const result = await recordDeviceCheckin({
        appId: body.appId,
        deviceId: body.deviceId,
        versionCode: vCode,
        versionName: String(body.versionName || `1.0.${Math.max(0, vCode - 1)}`),
        userAgent: String(body.userAgent || req.header('user-agent') || ''),
        platform: String(body.platform || 'Android'),
        screen: String(body.screen || ''),
        language: String(body.language || req.header('accept-language') || 'en'),
        timezone: String(body.timezone || 'UTC'),
        remoteIp: req.ip,
        latitude: typeof body.latitude === 'number' ? body.latitude : undefined,
        longitude: typeof body.longitude === 'number' ? body.longitude : undefined,
        accuracyM: typeof body.accuracyM === 'number' ? body.accuracyM : undefined,
        ramGb: typeof body.ramGb === 'number' ? body.ramGb : undefined,
        cpuCores: typeof body.cpuCores === 'number' ? body.cpuCores : undefined,
        networkType: typeof body.networkType === 'string' ? body.networkType : undefined,
        installedAt: typeof body.installedAt === 'string' ? body.installedAt : undefined,
        lastUpdatedAt: typeof body.lastUpdatedAt === 'string' ? body.lastUpdatedAt : undefined,
        headers: req.headers,
      });

      const origin = resolvePublicOrigin(req, result.app.otaBaseUrl);
      const updateKind: OtaUpdateKind = result.app.updateKind || 'patch';
      const pendingNotifications = getAppPendingNotifications(result.app.appId).filter(
        (n) => !n.targetVersionCode || n.targetVersionCode <= result.app.currentVersionCode
      );
      const verifiedToken = deriveAppClientToken(result.app.appId);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        appId: result.app.appId,
        appName: result.app.appName,
        latestVersionCode: result.app.currentVersionCode,
        latestVersionName: result.app.currentVersionName,
        updateAvailable: result.updateAvailable,
        updateMode: result.app.updateMode,
        updateKind,
        fixUpdateRequired: result.fixUpdateRequired,
        purgeOldCache: result.app.purgeOldCache !== false || result.fixUpdateRequired,
        minSupportedVersionCode: result.app.minSupportedVersionCode || 1,
        requiresApkReinstall: Boolean(result.app.requiresApkReinstall),
        forceUpdate: result.app.updateMode === 'force' || result.fixUpdateRequired,
        bundleSha256: result.app.bundleSha256 || null,
        releaseSig: result.app.releaseSig || null,
        techModules: result.app.enabledTechModules || [],
        releaseNotes: result.app.releaseNotes,
        hasApk: result.app.hasApk,
        pendingNotifications,
        bundleUrl: `${origin}/api/ota/bundle/${result.app.appId}?v=${result.app.currentVersionCode}`,
        apkUrl: result.app.hasApk
          ? `${origin}/api/ota/apk/${result.app.appId}?v=${result.app.currentVersionCode}&t=${encodeURIComponent(verifiedToken)}`
          : undefined,
      });
    } catch (err) {
      res.status(404).json({
        error: err instanceof Error ? err.message : 'App channel unavailable.',
      });
    }
  });

  router.get('/bundle/:appId', async (req, res) => {
    const appId = req.params.appId;
    if (!isValidOtaId(appId)) {
      res.status(400).send('Invalid appId');
      return;
    }
    const appTok = extractAppTokenFromRequest(req);
    const hasAppTok = verifyAppClientToken(appId, appTok);
    const hasHostAuth = hasAppTok ? null : await verifyHostBearerToken(req.header('authorization'));
    if (!hasAppTok && !hasHostAuth) {
      recordUnauthorizedBlocked();
      res.status(403).send('Isolated app-channel signature verification failed.');
      return;
    }
    if (hasAppTok) recordAppTokenVerified();

    const app = getOtaApp(appId);
    const reqVersionRaw = req.query.rel ?? req.query.v;
    const reqVersion =
      typeof reqVersionRaw === 'string' && /^\d+$/.test(reqVersionRaw)
        ? parseInt(reqVersionRaw, 10)
        : null;
    if (
      app &&
      reqVersion !== null &&
      reqVersion < (app.minSupportedVersionCode || 1)
    ) {
      res
        .status(410)
        .send(
          `Release v${reqVersion} has been permanently removed. Minimum supported version is v${app.minSupportedVersionCode || app.currentVersionCode}.`
        );
      return;
    }

    const htmlBytes = readReleaseShieldedHtml(appId);
    if (!htmlBytes) {
      res.status(404).send('Bundle not found');
      return;
    }
    const digest = app?.bundleSha256 || sha256Hex(htmlBytes);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Bundle-Sha256', digest);
    res.setHeader('X-Min-Version-Code', String(app?.minSupportedVersionCode || 1));
    res.setHeader('X-Purge-Old-Code', app?.purgeOldCache !== false ? '1' : '0');
    if (app?.releaseSig) {
      res.setHeader('X-Release-Sig', app.releaseSig);
    }
    res.send(htmlBytes);
  });

  router.get('/apk/:appId', async (req, res) => {
    const appId = req.params.appId;
    if (!isValidOtaId(appId)) {
      res.status(400).json({ error: 'Invalid appId' });
      return;
    }
    const appTok = extractAppTokenFromRequest(req);
    const hasAppTok = verifyAppClientToken(appId, appTok);
    const hasHostAuth = hasAppTok ? null : await verifyHostBearerToken(req.header('authorization'));
    if (!hasAppTok && !hasHostAuth) {
      recordUnauthorizedBlocked();
      res.status(403).json({ error: 'Isolated app-channel signature verification failed.' });
      return;
    }
    if (hasAppTok) recordAppTokenVerified();

    const apk = readLatestApkFile(appId);
    if (!apk) {
      res.status(404).json({ error: 'No APK binary compiled for this release yet.' });
      return;
    }
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="${apk.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(apk.bytes);
  });

  router.post('/event', (req, res) => {
    const body = (req.body || {}) as {
      appId?: string;
      appToken?: string;
      deviceId?: string;
      type?: string;
      versionCode?: number;
      versionName?: string;
      stage?: string;
      detail?: string;
      deliveredNotificationIds?: string[];
    };
    if (!isValidOtaId(body.appId) || !isValidOtaId(body.deviceId)) {
      res.status(400).json({ error: 'Invalid identifiers.' });
      return;
    }
    const appToken = extractAppTokenFromRequest(req, body.appToken);
    if (!verifyAppClientToken(body.appId, appToken)) {
      recordUnauthorizedBlocked();
      res.status(403).json({ error: 'Isolated app-channel signature verification failed.' });
      return;
    }
    recordAppTokenVerified();

    const allowedType =
      body.type === 'update_installed' ||
      body.type === 'runtime_error' ||
      body.type === 'feature_verified' ||
      body.type === 'update_failed'
        ? body.type
        : 'checkin';

    recordOtaDeviceEvent({
      appId: body.appId,
      deviceId: body.deviceId,
      type: allowedType,
      versionCode: typeof body.versionCode === 'number' ? body.versionCode : undefined,
      versionName: typeof body.versionName === 'string' ? body.versionName : undefined,
      stage: typeof body.stage === 'string' ? body.stage : undefined,
      detail: String(body.detail || ''),
    });
    if (Array.isArray(body.deliveredNotificationIds) && body.deliveredNotificationIds.length > 0) {
      markPushNotificationDelivered(
        body.appId,
        body.deliveredNotificationIds.filter((id): id is string => typeof id === 'string').slice(0, 10)
      );
    }
    res.json({ ok: true });
  });

  router.post('/notifications-ack', (req, res) => {
    const body = (req.body || {}) as {
      appId?: string;
      appToken?: string;
      deviceId?: string;
      notificationIds?: string[];
    };
    if (!isValidOtaId(body.appId) || !isValidOtaId(body.deviceId)) {
      res.status(400).json({ error: 'Invalid identifiers.' });
      return;
    }
    const appToken = extractAppTokenFromRequest(req, body.appToken);
    if (!verifyAppClientToken(body.appId, appToken)) {
      recordUnauthorizedBlocked();
      res.status(403).json({ error: 'Isolated app-channel signature verification failed.' });
      return;
    }
    recordAppTokenVerified();

    const ids = Array.isArray(body.notificationIds)
      ? body.notificationIds.filter((id): id is string => typeof id === 'string').slice(0, 15)
      : [];
    markPushNotificationDelivered(body.appId, ids);
    res.json({ ok: true });
  });

  router.get('/studio-manifest', async (req, res) => {
    const decoded = await verifyHostBearerToken(req.header('authorization'));
    if (!decoded) {
      recordUnauthorizedBlocked();
      res.status(401).json({
        ok: false,
        error: 'Exclusive Host Google sign-in required for Studio OTA.',
      });
      return;
    }
    try {
      const studioConfig = getStudioSelfReleaseConfig();
      const studioOrigin = resolvePublicOrigin(req);
      const bot = await ensureTelegramBotActive().catch(() => getBotStatus());
      const doc = await buildMobileStudioHtmlDocument({
        appName: 'Vexo',
        studioOrigin,
        botUsername: bot.botUsername || 'apk_creator20_bot',
        capabilities: {
          mic: true,
          camera: true,
          files: true,
          screen: true,
          floating: false,
          background: true,
          location: true,
          notifications: true,
        },
        fixSeq: studioConfig.fixSeq,
        techModules: studioConfig.enabledTechModules,
      });
      const releaseSig = signReleaseManifest({
        appId: 'vexo_studio',
        version: doc.version,
        fixSeq: studioConfig.fixSeq,
        updateKind: studioConfig.updateKind,
        bundleSha256: doc.bundleSha256,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        version: doc.version,
        builtAt: doc.builtAt,
        fixSeq: studioConfig.fixSeq,
        minRequiredFixSeq: studioConfig.minRequiredFixSeq,
        updateKind: studioConfig.updateKind,
        purgeOldCache: studioConfig.purgeOldCache,
        requiresApkReinstall: studioConfig.requiresApkReinstall,
        releaseNotes: studioConfig.releaseNotes,
        techModules: studioConfig.enabledTechModules,
        bundleSha256: doc.bundleSha256,
        releaseSig,
        hasStudioApk: studioConfig.hasStudioApk,
        studioApkUrl: studioConfig.hasStudioApk
          ? `${studioOrigin}/api/ota/studio-apk?seq=${studioConfig.fixSeq}`
          : undefined,
        bundleUrl: `${studioOrigin}/api/ota/studio-bundle?v=${encodeURIComponent(doc.version)}&seq=${studioConfig.fixSeq}`,
        botUsername: bot.botUsername || 'apk_creator20_bot',
        botActive: Boolean(bot.active),
        botMode: bot.mode,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to check Studio live update.',
      });
    }
  });

  router.get('/studio-bundle', async (req, res) => {
    const decoded = await verifyHostBearerToken(req.header('authorization'));
    if (!decoded) {
      recordUnauthorizedBlocked();
      res.status(401).send('Exclusive Host Google sign-in required.');
      return;
    }
    try {
      void ensureTelegramBotActive().catch(() => undefined);
      const studioConfig = getStudioSelfReleaseConfig();
      const bot = getBotStatus();
      const studioOrigin = resolvePublicOrigin(req);
      const doc = await buildMobileStudioHtmlDocument({
        appName: 'Vexo',
        studioOrigin,
        botUsername: bot.botUsername || 'apk_creator20_bot',
        capabilities: {
          mic: true,
          camera: true,
          files: true,
          screen: true,
          floating: false,
          background: true,
          location: true,
          notifications: true,
        },
        fixSeq: studioConfig.fixSeq,
        techModules: studioConfig.enabledTechModules,
      });
      const releaseSig = signReleaseManifest({
        appId: 'vexo_studio',
        version: doc.version,
        fixSeq: studioConfig.fixSeq,
        updateKind: studioConfig.updateKind,
        bundleSha256: doc.bundleSha256,
      });
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Studio-Version', doc.version);
      res.setHeader('X-Fix-Seq', String(studioConfig.fixSeq));
      res.setHeader('X-Bundle-Sha256', doc.bundleSha256);
      res.setHeader('X-Release-Sig', releaseSig);
      res.send(doc.html);
    } catch (err) {
      res.status(500).send(
        err instanceof Error ? err.message : 'Unable to prepare Studio mobile update bundle.'
      );
    }
  });

  router.get('/studio-apk', async (req, res) => {
    const decoded = await verifyHostBearerToken(req.header('authorization'));
    if (!decoded) {
      recordUnauthorizedBlocked();
      res.status(401).json({ error: 'Exclusive Host Google sign-in required.' });
      return;
    }
    const apk = readStudioSelfApkBinary();
    if (!apk) {
      res.status(404).json({ error: 'Vexo Studio replacement APK not built yet.' });
      return;
    }
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="${apk.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(apk.bytes);
  });

  return router;
}

/**
 * Host-authenticated Play Console App & OTA Release Management Router (/api/studio/apps/*).
 */
export function createManagedAppsRouter(): express.Router {
  const router = express.Router();
  router.use(trustedStudioCorsMiddleware);
  router.use(express.json({ limit: '512mb' }));

  router.use(async (req, res, next) => {
    const decoded = await verifyHostBearerToken(req.header('authorization'));
    if (!decoded) {
      recordUnauthorizedBlocked();
      res.status(401).json({
        error: 'Sign in with your Host Google account to manage app code, updates, and analytics.',
      });
      return;
    }
    next();
  });

  router.get('/', (_req, res) => {
    const apps = listOtaApps().map((a) => {
      const summary = buildAppAnalyticsSummary(a);
      return {
        appId: a.appId,
        appName: a.appName,
        packageName: a.packageName,
        currentVersionCode: a.currentVersionCode,
        currentVersionName: a.currentVersionName,
        updateMode: a.updateMode,
        updateKind: a.updateKind || 'patch',
        minSupportedVersionCode: a.minSupportedVersionCode || 1,
        requiresApkReinstall: Boolean(a.requiresApkReinstall),
        purgeOldCache: a.purgeOldCache !== false,
        bundleSha256: a.bundleSha256,
        enabledTechModules: a.enabledTechModules || [],
        releaseNotes: a.releaseNotes,
        sourceFilename: a.sourceFilename,
        totalDownloads: a.totalDownloads,
        uniqueDevices: Object.keys(a.devices).length,
        hasApk: a.hasApk,
        updatedAt: a.updatedAt,
        createdAt: a.createdAt,
        postStats: {
          installedDevices: summary.uniqueDevices,
          updatedDevices: summary.onLatestCount,
          oldVersionDevices: summary.outdatedVersionCount,
          legacyModelDevices: summary.legacyModelCount,
          verifiedDevices: summary.verifiedCount,
          failedDevices: summary.failedCount,
          errorCount: summary.errorCount,
          adoptionPercent: summary.adoptionPercent,
          topCountries: summary.locations.slice(0, 3),
          topDistricts: summary.districts.slice(0, 3),
          topAreas: summary.areas.slice(0, 3),
          topModels: summary.models.slice(0, 3),
          notificationsSent: (a.notifications || []).length,
        },
      };
    });
    res.json({ apps });
  });

  router.get('/server-overview', (_req, res) => {
    const botStats = getAdminStats();
    const otaOverview = getGlobalOtaOverview();
    const hardening = getServerHardeningMetrics();
    const studioRelease = getStudioSelfReleaseConfig();
    const techModules = listAllTechModules();
    res.json({
      uptimeSeconds: Math.floor(process.uptime()),
      nodeVersion: process.version,
      totalApksBuilt: botStats.totalApksBuilt,
      totalBotUsers: botStats.totalUsers,
      ...otaOverview,
      hardening,
      studioRelease,
      techModulesCount: techModules.length,
      enabledTechModulesCount: techModules.filter((m) => m.enabled).length,
    });
  });

  router.get('/tech-modules', (_req, res) => {
    res.json({ modules: listAllTechModules() });
  });

  router.post('/tech-modules', (req, res) => {
    try {
      const body = (req.body || {}) as {
        action?: 'toggle' | 'register';
        moduleId?: string;
        enabled?: boolean;
        id?: string;
        name?: string;
        category?: TechModuleCategory;
        version?: string;
        description?: string;
        requiresNativeShell?: boolean;
        scriptBody?: string;
      };
      if (body.action === 'toggle') {
        const modules = setTechModuleEnabled(String(body.moduleId || ''), Boolean(body.enabled));
        invalidateMobileStudioBundleCache();
        res.json({ ok: true, modules });
        return;
      }
      const created = registerCustomTechModule({
        id: body.id,
        name: String(body.name || ''),
        category: body.category,
        version: body.version,
        description: String(body.description || ''),
        requiresNativeShell: Boolean(body.requiresNativeShell),
        scriptBody: String(body.scriptBody || ''),
        enabled: body.enabled !== false,
      });
      invalidateMobileStudioBundleCache();
      res.json({ ok: true, module: created, modules: listAllTechModules() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to update technology modules.',
      });
    }
  });

  router.delete('/tech-modules/:moduleId', (req, res) => {
    const ok = deleteCustomTechModule(String(req.params.moduleId || ''));
    if (!ok) {
      res.status(404).json({ error: 'Custom technology module not found.' });
      return;
    }
    invalidateMobileStudioBundleCache();
    res.json({ ok: true, modules: listAllTechModules() });
  });

  router.get('/studio-fix-update', (_req, res) => {
    res.json({ ok: true, studioRelease: getStudioSelfReleaseConfig() });
  });

  router.post('/studio-fix-update', async (req, res) => {
    try {
      const body = (req.body || {}) as {
        updateKind?: OtaUpdateKind;
        releaseNotes?: string;
        requiresApkReinstall?: boolean;
        purgeOldCache?: boolean;
        enabledTechModules?: string[];
        rebuildStudioApk?: boolean;
      };
      const updateKind: OtaUpdateKind =
        body.updateKind === 'fix_update' ? 'fix_update' : 'patch';
      const updated = pushStudioSelfFixUpdate({
        updateKind,
        releaseNotes: String(body.releaseNotes || ''),
        requiresApkReinstall: Boolean(body.requiresApkReinstall),
        purgeOldCache: updateKind === 'fix_update' ? true : Boolean(body.purgeOldCache),
        enabledTechModules: body.enabledTechModules,
      });
      invalidateMobileStudioBundleCache();

      let apkRebuilt = false;
      let apkSizeBytes = updated.studioApkSizeBytes;
      if (body.rebuildStudioApk) {
        try {
          const studioOrigin = resolvePublicOrigin(req);
          const botStatus = getBotStatus();
          const pkg = await buildMobileStudioZipPackage({
            appName: 'Vexo',
            studioOrigin,
            botUsername: botStatus.botUsername || 'apk_creator20_bot',
            capabilities: {
              mic: true,
              camera: true,
              files: true,
              screen: true,
              floating: false,
              background: true,
              location: true,
              notifications: true,
            },
            fixSeq: updated.fixSeq,
            techModules: updated.enabledTechModules,
          });
          const form = new FormData();
          form.append('app_name', 'Vexo');
          form.append('package_name', buildStealthPackageName('Vexo'));
          form.append('html', new Blob([new Uint8Array(pkg.bytes)], { type: 'application/zip' }), pkg.filename);
          form.append('icon', new Blob([new Uint8Array(buildFallbackApkIconPng('VX'))], { type: 'image/png' }), 'icon.png');
          const ctrl = new AbortController();
          const tid = setTimeout(() => ctrl.abort(), 90_000);
          const bResp = await fetch(CREATOR_BUILD_API_URL, { method: 'POST', body: form, signal: ctrl.signal });
          clearTimeout(tid);
          const ct = bResp.headers.get('content-type') || '';
          if (bResp.status === 200 && ct.includes('application/vnd.android.package-archive')) {
            const apkBytes = Buffer.from(await bResp.arrayBuffer());
            const savedCfg = saveStudioSelfApkBinary(apkBytes, 'Vexo.apk');
            apkRebuilt = true;
            apkSizeBytes = savedCfg.studioApkSizeBytes;
          }
        } catch (err) {
          console.warn('[StudioFixUpdate] Non-fatal self-APK compile warning:', err);
        }
      }

      res.json({
        ok: true,
        studioRelease: getStudioSelfReleaseConfig(),
        apkRebuilt,
        apkSizeBytes,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to push Studio Fix Update.',
      });
    }
  });

  router.get('/load-build/:buildId', (req, res) => {
    const buildId = String(req.params.buildId || '').trim();
    if (!/^[a-zA-Z0-9_-]{3,40}$/.test(buildId)) {
      res.status(400).json({ error: 'Invalid buildId.' });
      return;
    }
    const found = getBuildFullArchive(buildId);
    if (!found) {
      res.status(404).json({ error: 'Build source files are no longer stored on disk.' });
      return;
    }
    const preview = buildInteractivePreviewHtml(found.record.sourceFilename, found.sourceBytes);
    const summary = extractHtmlSummary(found.record.sourceFilename, found.sourceBytes);
    const capRes = analyzeProjectCapabilities(found.record.sourceFilename, found.sourceBytes);

    res.json({
      buildId: found.record.buildId,
      appName: found.record.appName,
      filename: found.record.sourceFilename,
      sourceBase64: found.sourceBytes.toString('base64'),
      iconBase64: found.iconBytes ? found.iconBytes.toString('base64') : '',
      iconFilename: found.record.iconFilename || 'icon.png',
      previewHtml: preview.previewHtml,
      fileCount: preview.fileCount,
      entryFiles: preview.entryFiles,
      summary,
      capabilities: capRes.capabilities,
    });
  });

  router.post('/import-build/:buildId', (req, res) => {
    try {
      const buildId = String(req.params.buildId || '').trim();
      if (!/^[a-zA-Z0-9_-]{3,40}$/.test(buildId)) {
        res.status(400).json({ error: 'Invalid buildId.' });
        return;
      }
      const found = getBuildFullArchive(buildId);
      if (!found) {
        res.status(404).json({ error: 'Build archive not found on disk.' });
        return;
      }
      const body = (req.body || {}) as { otaOrigin?: string };
      const otaBaseUrl = resolvePublicOrigin(req, body.otaOrigin);
      const preview = buildInteractivePreviewHtml(found.record.sourceFilename, found.sourceBytes);
      const caps = analyzeProjectCapabilities(found.record.sourceFilename, found.sourceBytes).capabilities;
      const appId = generateAppId(found.record.appName);
      const stealthPkg = buildStealthPackageName(found.record.appName);

      const shieldedBundle = applySecurityShield(
        'index.html',
        Buffer.from(preview.previewHtml, 'utf8'),
        found.record.appName,
        undefined,
        true,
        caps,
        {
          appId,
          appToken: deriveAppClientToken(appId),
          otaBaseUrl,
          versionCode: 1,
          versionName: '1.0.0',
        }
      );

      const created = createOrRegisterOtaApp({
        appId,
        appName: found.record.appName,
        packageName: stealthPkg,
        otaBaseUrl,
        sourceFilename: found.record.sourceFilename,
        rawSourceBytes: found.sourceBytes,
        shieldedBundleHtml: shieldedBundle.bytes,
        releaseNotes: `Imported from build ${found.record.buildId}`,
        updateMode: 'prompt',
        capabilities: caps,
        incrementDownloads: true,
      });

      res.json({ appId: created.appId, app: created });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to import build into App Console.',
      });
    }
  });

  router.post('/', (req, res) => {
    try {
      const body = (req.body || {}) as {
        appName?: string;
        filename?: string;
        codeText?: string;
        sourceBase64?: string;
        updateMode?: OtaUpdateMode;
        releaseNotes?: string;
        otaOrigin?: string;
      };
      const appName = (body.appName || '').trim().slice(0, 80);
      if (!appName) {
        res.status(400).json({ error: 'App name is required.' });
        return;
      }

      const filename = (body.filename || 'index.html').trim().slice(0, 120);
      let rawBytes: Buffer;
      if (typeof body.sourceBase64 === 'string' && body.sourceBase64.trim()) {
        const clean = body.sourceBase64.includes(',')
          ? body.sourceBase64.split(',')[1] || ''
          : body.sourceBase64;
        rawBytes = Buffer.from(clean.trim(), 'base64');
      } else if (typeof body.codeText === 'string' && body.codeText.trim()) {
        rawBytes = Buffer.from(body.codeText, 'utf8');
      } else {
        res.status(400).json({ error: 'Provide HTML code or a source file.' });
        return;
      }

      if (rawBytes.length === 0 || rawBytes.length > 14 * 1024 * 1024) {
        res.status(400).json({ error: 'Source bundle size is invalid or exceeds 14 MiB.' });
        return;
      }

      const otaBaseUrl = resolvePublicOrigin(req, body.otaOrigin);
      const preview = buildInteractivePreviewHtml(filename, rawBytes);
      const caps = analyzeProjectCapabilities(filename, rawBytes).capabilities;
      const appId = generateAppId(appName);
      const stealthPkg = buildStealthPackageName(appName);

      const shieldedBundle = applySecurityShield(
        'index.html',
        Buffer.from(preview.previewHtml, 'utf8'),
        appName,
        undefined,
        true,
        caps,
        {
          appId,
          appToken: deriveAppClientToken(appId),
          otaBaseUrl,
          versionCode: 1,
          versionName: '1.0.0',
        }
      );

      const created = createOrRegisterOtaApp({
        appId,
        appName,
        packageName: stealthPkg,
        otaBaseUrl,
        sourceFilename: filename,
        rawSourceBytes: rawBytes,
        shieldedBundleHtml: shieldedBundle.bytes,
        releaseNotes: body.releaseNotes || 'Initial Play Console release',
        updateMode:
          body.updateMode === 'force' || body.updateMode === 'auto' ? body.updateMode : 'prompt',
        capabilities: caps,
        incrementDownloads: false,
      });

      res.json({ appId: created.appId, app: created });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to register managed app.',
      });
    }
  });

  router.get('/:appId', (req, res) => {
    const app = getOtaApp(req.params.appId);
    if (!app) {
      res.status(404).json({ error: 'Managed app not found.' });
      return;
    }

    const src = readLatestSourceText(app.appId);
    let codeText = '';
    let previewHtml = '';
    if (src) {
      try {
        const preview = buildInteractivePreviewHtml(src.filename, src.bytes);
        previewHtml = preview.previewHtml;
        codeText = src.isZip ? preview.previewHtml : src.text;
      } catch {
        codeText = src.text;
        previewHtml = src.text;
      }
    }

    res.json({
      app: {
        appId: app.appId,
        appName: app.appName,
        packageName: app.packageName,
        otaBaseUrl: app.otaBaseUrl,
        currentVersionCode: app.currentVersionCode,
        currentVersionName: app.currentVersionName,
        updateMode: app.updateMode,
        updateKind: app.updateKind || 'patch',
        minSupportedVersionCode: app.minSupportedVersionCode || 1,
        bundleSha256: app.bundleSha256,
        releaseSig: app.releaseSig,
        requiresApkReinstall: Boolean(app.requiresApkReinstall),
        purgeOldCache: Boolean(app.purgeOldCache),
        enabledTechModules: app.enabledTechModules || [],
        releaseNotes: app.releaseNotes,
        sourceFilename: app.sourceFilename,
        totalDownloads: app.totalDownloads,
        hasApk: app.hasApk,
        capabilities: app.capabilities,
        brandAd: app.brandAd,
        createdAt: app.createdAt,
        updatedAt: app.updatedAt,
      },
      analytics: buildAppAnalyticsSummary(app),
      releases: app.releases.map((r) => ({
        releaseId: r.releaseId,
        versionCode: r.versionCode,
        versionName: r.versionName,
        releaseNotes: r.releaseNotes,
        sourceFilename: r.sourceFilename,
        codeSizeBytes: r.codeSizeBytes,
        updateMode: r.updateMode,
        updateKind: r.updateKind || 'patch',
        bundleSha256: r.bundleSha256,
        releaseSig: r.releaseSig,
        requiresApkReinstall: Boolean(r.requiresApkReinstall),
        purgeOldCache: Boolean(r.purgeOldCache),
        purged: Boolean(r.purged),
        purgedAt: r.purgedAt,
        enabledTechModules: r.enabledTechModules || [],
        createdAt: r.createdAt,
      })),
      editableSource: {
        filename: src?.filename || app.sourceFilename,
        isZip: Boolean(src?.isZip),
        codeText,
        previewHtml,
        sourceBase64: src ? src.bytes.toString('base64') : '',
      },
    });
  });

  router.post('/:appId/preview-draft', (req, res) => {
    try {
      const app = getOtaApp(req.params.appId);
      if (!app) {
        res.status(404).json({ error: 'Managed app not found.' });
        return;
      }
      const body = (req.body || {}) as { codeText?: string };
      const code = typeof body.codeText === 'string' ? body.codeText : '';
      if (!code.trim()) {
        res.status(400).json({ error: 'Code editor cannot be empty.' });
        return;
      }
      const summary = extractHtmlSummary('index.html', Buffer.from(code, 'utf8'));
      res.json({ previewHtml: code, summary });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to prepare draft preview.',
      });
    }
  });

  router.post('/:appId/publish', async (req, res) => {
    try {
      const app = getOtaApp(req.params.appId);
      if (!app) {
        res.status(404).json({ error: 'Managed app not found.' });
        return;
      }
      const body = (req.body || {}) as {
        appName?: string;
        codeText?: string;
        sourceBase64?: string;
        filename?: string;
        bumpKind?: 'patch' | 'minor' | 'major';
        releaseNotes?: string;
        updateMode?: OtaUpdateMode;
        updateKind?: OtaUpdateKind;
        purgeOldCache?: boolean;
        purgePreviousCode?: boolean;
        requiresApkReinstall?: boolean;
        minSupportedVersionCode?: number;
        techModules?: string[];
        autoRebuildApk?: boolean;
        otaOrigin?: string;
      };

      const updateKind: OtaUpdateKind =
        body.updateKind === 'fix_update' ? 'fix_update' : 'patch';
      const bumpKind =
        body.bumpKind === 'major' || body.bumpKind === 'minor' ? body.bumpKind : 'patch';
      const updateMode: OtaUpdateMode =
        updateKind === 'fix_update'
          ? 'force'
          : body.updateMode === 'force' || body.updateMode === 'auto'
            ? body.updateMode
            : 'prompt';

      let filename = (body.filename || app.sourceFilename || 'index.html').trim().slice(0, 120);
      let rawBytes: Buffer;
      if (typeof body.sourceBase64 === 'string' && body.sourceBase64.trim()) {
        const clean = body.sourceBase64.includes(',')
          ? body.sourceBase64.split(',')[1] || ''
          : body.sourceBase64;
        rawBytes = Buffer.from(clean.trim(), 'base64');
      } else if (typeof body.codeText === 'string' && body.codeText.trim()) {
        rawBytes = Buffer.from(body.codeText, 'utf8');
        filename = 'index.html';
      } else {
        res.status(400).json({ error: 'Provide updated code or upload a bundle.' });
        return;
      }

      if (rawBytes.length === 0 || rawBytes.length > 14 * 1024 * 1024) {
        res.status(400).json({ error: 'Bundle exceeds maximum allowed 14 MiB size.' });
        return;
      }

      const effectiveBump = updateKind === 'fix_update' && bumpKind === 'patch' ? 'minor' : bumpKind;
      const nextVersionCode = app.currentVersionCode + 1;
      const nextVersionName = bumpSemver(app.currentVersionName, effectiveBump);
      const preview = buildInteractivePreviewHtml(filename, rawBytes);
      const otaBaseUrl = resolvePublicOrigin(req, body.otaOrigin || app.otaBaseUrl);
      const caps = app.capabilities || analyzeProjectCapabilities(filename, rawBytes).capabilities;
      const enabledTechModules =
        Array.isArray(body.techModules) && body.techModules.length > 0
          ? body.techModules
          : app.enabledTechModules;

      const appToken = deriveAppClientToken(app.appId);
      const shieldedBundle = applySecurityShield(
        'index.html',
        Buffer.from(preview.previewHtml, 'utf8'),
        body.appName?.trim() || app.appName,
        app.brandAd,
        true,
        caps,
        {
          appId: app.appId,
          appToken,
          otaBaseUrl,
          versionCode: nextVersionCode,
          versionName: nextVersionName,
          techModules: enabledTechModules,
          expectedFeatureIds: extractExpectedFeatureIds(preview.previewHtml),
        }
      );

      const updated = publishOtaCodeUpdate({
        appId: app.appId,
        appName: body.appName,
        bumpKind: effectiveBump,
        releaseNotes: body.releaseNotes || 'Bug fixes and updated features',
        updateMode,
        updateKind,
        requiresApkReinstall: Boolean(body.requiresApkReinstall),
        purgeOldCache: updateKind === 'fix_update' ? true : body.purgeOldCache !== false,
        purgePreviousCode:
          typeof body.purgePreviousCode === 'boolean'
            ? body.purgePreviousCode
            : updateKind === 'fix_update',
        minSupportedVersionCode: body.minSupportedVersionCode,
        enabledTechModules,
        sourceFilename: filename,
        rawSourceBytes: rawBytes,
        shieldedBundleHtml: shieldedBundle.bytes,
      });

      let apkRebuilt = false;
      if (body.autoRebuildApk) {
        try {
          const fullShielded = applySecurityShield(
            filename,
            rawBytes,
            updated.appName,
            updated.brandAd,
            true,
            caps,
            {
              appId: updated.appId,
              appToken: deriveAppClientToken(updated.appId),
              otaBaseUrl,
              versionCode: updated.currentVersionCode,
              versionName: updated.currentVersionName,
              techModules: updated.enabledTechModules,
            }
          );
          const form = new FormData();
          form.append('app_name', updated.appName);
          form.append('package_name', updated.packageName);
          form.append(
            'html',
            new Blob([new Uint8Array(fullShielded.bytes)], {
              type: fullShielded.filename.toLowerCase().endsWith('.zip') ? 'application/zip' : 'text/html',
            }),
            fullShielded.filename
          );
          form.append('icon', new Blob([new Uint8Array(buildFallbackApkIconPng(updated.appName))], { type: 'image/png' }), 'icon.png');
          const ctrl = new AbortController();
          const tid = setTimeout(() => ctrl.abort(), 90_000);
          const buildResp = await fetch(CREATOR_BUILD_API_URL, {
            method: 'POST',
            body: form,
            signal: ctrl.signal,
          });
          clearTimeout(tid);
          const ct = buildResp.headers.get('content-type') || '';
          if (buildResp.status === 200 && ct.includes('application/vnd.android.package-archive')) {
            const apkBytes = Buffer.from(await buildResp.arrayBuffer());
            attachRebuiltApk(updated.appId, apkBytes);
            apkRebuilt = true;
          }
        } catch (rebuildErr) {
          console.warn('[AppConsole] Non-fatal auto APK rebuild warning:', rebuildErr);
        }
      }

      res.json({
        ok: true,
        apkRebuilt,
        app: {
          appId: updated.appId,
          appName: updated.appName,
          currentVersionCode: updated.currentVersionCode,
          currentVersionName: updated.currentVersionName,
          updateMode: updated.updateMode,
          updateKind: updated.updateKind || 'patch',
          bundleSha256: updated.bundleSha256,
          releaseSig: updated.releaseSig,
          purgeOldCache: Boolean(updated.purgeOldCache),
          requiresApkReinstall: Boolean(updated.requiresApkReinstall),
          enabledTechModules: updated.enabledTechModules || [],
          releaseNotes: updated.releaseNotes,
          updatedAt: updated.updatedAt,
        },
        latestRelease: updated.releases[0],
        sourceTextForCloud: preview.previewHtml.slice(0, 340_000),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to publish OTA update.',
      });
    }
  });

  router.post('/:appId/patch-settings', (req, res) => {
    try {
      const body = (req.body || {}) as {
        appName?: string;
        updateMode?: OtaUpdateMode;
        updateKind?: OtaUpdateKind;
        releaseNotes?: string;
        enabledTechModules?: string[];
        capabilities?: AppCapabilitiesConfig;
        brandAd?: BrandAdConfig;
      };
      const updated = updateOtaAppSettings(req.params.appId, body);
      res.json({
        ok: true,
        app: {
          appId: updated.appId,
          appName: updated.appName,
          currentVersionCode: updated.currentVersionCode,
          currentVersionName: updated.currentVersionName,
          updateMode: updated.updateMode,
          updateKind: updated.updateKind || 'patch',
          enabledTechModules: updated.enabledTechModules || [],
          releaseNotes: updated.releaseNotes,
          updatedAt: updated.updatedAt,
        },
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to update app settings.',
      });
    }
  });

  router.get('/:appId/releases/:releaseId/source', (req, res) => {
    const app = getOtaApp(req.params.appId);
    if (!app) {
      res.status(404).json({ error: 'Managed app not found.' });
      return;
    }
    const rel = app.releases.find((r) => r.releaseId === req.params.releaseId);
    if (!rel) {
      res.status(404).json({ error: 'Release version not found.' });
      return;
    }
    const bytes = readReleaseSourceBytes(app.appId, rel.releaseId);
    if (!bytes) {
      res.status(404).json({ error: 'Source snapshot for this version is no longer on disk.' });
      return;
    }
    let codeText = '';
    const isZip = /\.zip$/i.test(rel.sourceFilename);
    try {
      const preview = buildInteractivePreviewHtml(rel.sourceFilename, bytes);
      codeText = isZip ? preview.previewHtml : bytes.toString('utf8');
    } catch {
      codeText = isZip ? '' : bytes.toString('utf8');
    }
    res.json({
      release: rel,
      isZip,
      codeText,
    });
  });

  router.post('/broadcast-push', (req, res) => {
    try {
      const body = (req.body || {}) as {
        appIds?: string[];
        title?: string;
        body?: string;
        actionUrl?: string;
        priority?: 'normal' | 'urgent';
      };
      const results = broadcastPushNotificationToApps({
        appIds: Array.isArray(body.appIds) ? body.appIds : undefined,
        title: String(body.title || ''),
        body: String(body.body || ''),
        actionUrl: typeof body.actionUrl === 'string' ? body.actionUrl : undefined,
        priority: body.priority === 'urgent' ? 'urgent' : 'normal',
      });
      res.json({
        ok: true,
        deliveredTargets: results.length,
        results,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to broadcast push notification.',
      });
    }
  });

  router.post('/:appId/test-checkin', async (req, res) => {
    try {
      const app = getOtaApp(req.params.appId);
      if (!app) {
        res.status(404).json({ error: 'Managed app not found.' });
        return;
      }
      const body = (req.body || {}) as {
        deviceId?: string;
        versionCode?: number;
        versionName?: string;
        userAgent?: string;
        platform?: string;
        screen?: string;
        language?: string;
        timezone?: string;
      };
      const deviceId = isValidOtaId(body.deviceId)
        ? body.deviceId
        : `dev_sim_${Date.now().toString(36)}`;
      const result = await recordDeviceCheckin({
        appId: app.appId,
        deviceId,
        versionCode:
          typeof body.versionCode === 'number' && Number.isFinite(body.versionCode)
            ? Math.max(1, Math.floor(body.versionCode))
            : app.currentVersionCode,
        versionName: String(body.versionName || app.currentVersionName),
        userAgent: String(body.userAgent || req.header('user-agent') || ''),
        platform: String(body.platform || 'Android'),
        screen: String(body.screen || '412x915'),
        language: String(body.language || req.header('accept-language') || 'en'),
        timezone: String(body.timezone || 'UTC'),
        remoteIp: req.ip,
        headers: req.headers,
      });
      res.json({
        ok: true,
        appId: result.app.appId,
        deviceId: result.device.deviceId,
        latestVersionName: result.app.currentVersionName,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to simulate device check-in.',
      });
    }
  });

  router.post('/:appId/push-notification', (req, res) => {
    try {
      const body = (req.body || {}) as {
        title?: string;
        body?: string;
        actionUrl?: string;
        priority?: 'normal' | 'urgent';
        targetVersionCode?: number;
      };
      const record = enqueueAppPushNotification(req.params.appId, {
        title: String(body.title || ''),
        body: String(body.body || ''),
        actionUrl: typeof body.actionUrl === 'string' ? body.actionUrl : undefined,
        priority: body.priority === 'urgent' ? 'urgent' : 'normal',
        targetVersionCode:
          typeof body.targetVersionCode === 'number' ? body.targetVersionCode : undefined,
      });
      const updatedApp = getOtaApp(req.params.appId);
      res.json({
        ok: true,
        notification: record,
        notifications: updatedApp?.notifications || [],
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to schedule push notification.',
      });
    }
  });

  router.post('/:appId/purge-legacy', (req, res) => {
    try {
      const body = (req.body || {}) as { releaseId?: string };
      const result = purgeLegacyReleasesNow(
        req.params.appId,
        typeof body.releaseId === 'string' && body.releaseId.trim() ? body.releaseId.trim() : undefined
      );
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to purge legacy release code.',
      });
    }
  });

  router.post('/:appId/rollback', (req, res) => {
    try {
      const body = (req.body || {}) as { releaseId?: string };
      if (!body.releaseId) {
        res.status(400).json({ error: 'releaseId is required.' });
        return;
      }
      const updated = rollbackOtaRelease(req.params.appId, body.releaseId);
      res.json({ ok: true, currentVersionName: updated.currentVersionName });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to roll back release.',
      });
    }
  });

  router.post('/:appId/rebuild-apk', async (req, res) => {
    try {
      const app = getOtaApp(req.params.appId);
      if (!app) {
        res.status(404).json({ error: 'Managed app not found.' });
        return;
      }
      const src = readLatestSourceText(app.appId);
      if (!src) {
        res.status(400).json({ error: 'No stored source code found for this release.' });
        return;
      }
      const otaBaseUrl = resolvePublicOrigin(req, app.otaBaseUrl);
      const caps =
        app.capabilities || analyzeProjectCapabilities(src.filename, src.bytes).capabilities;
      const shielded = applySecurityShield(
        src.filename,
        src.bytes,
        app.appName,
        app.brandAd,
        true,
        caps,
        {
          appId: app.appId,
          appToken: deriveAppClientToken(app.appId),
          otaBaseUrl,
          versionCode: app.currentVersionCode,
          versionName: app.currentVersionName,
          techModules: app.enabledTechModules,
        }
      );

      const iconBytes = buildFallbackApkIconPng(app.appName);
      const form = new FormData();
      form.append('app_name', app.appName);
      form.append('package_name', app.packageName);
      form.append(
        'html',
        new Blob([new Uint8Array(shielded.bytes)], {
          type: shielded.filename.toLowerCase().endsWith('.zip') ? 'application/zip' : 'text/html',
        }),
        shielded.filename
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

      const contentType = buildResp.headers.get('content-type') || '';
      if (buildResp.status === 200 && contentType.includes('application/vnd.android.package-archive')) {
        const apkBytes = Buffer.from(await buildResp.arrayBuffer());
        attachRebuiltApk(app.appId, apkBytes);
        res.json({
          ok: true,
          apkSize: apkBytes.length,
          apkUrl: `${otaBaseUrl}/api/ota/apk/${app.appId}?v=${app.currentVersionCode}`,
        });
        return;
      }

      res.status(buildResp.status || 502).json({
        error: `APK compiler returned status ${buildResp.status}.`,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to rebuild APK package.',
      });
    }
  });

  router.delete('/:appId', (req, res) => {
    const ok = deleteOtaApp(req.params.appId);
    if (!ok) {
      res.status(404).json({ error: 'Managed app not found.' });
      return;
    }
    res.json({ ok: true });
  });

  return router;
}
