import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { AppCapabilitiesConfig, BrandAdConfig } from './securityShield.ts';
import {
  recordReleaseSigned,
  recordReleasesPurged,
  recordStudioFixUpdatePushed,
  sha256Hex,
  signReleaseManifest,
} from './serverHardening.ts';
import { getDefaultEnabledTechModuleIds } from './techModules.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OTA_ROOT = path.resolve(__dirname, 'data', 'ota');
const BUNDLES_DIR = path.join(OTA_ROOT, 'bundles');
const APKS_DIR = path.join(OTA_ROOT, 'apks');
const INDEX_FILE = path.join(OTA_ROOT, 'ota-index.json');
const STUDIO_RELEASE_FILE = path.join(OTA_ROOT, 'studio-release.json');
const STUDIO_APK_FILENAME = 'studio_vexo_latest.apk';

const MAX_DEVICES_PER_APP = 2000;
const MAX_RELEASES_PER_APP = 40;
const MAX_EVENTS_PER_APP = 200;

export type OtaUpdateMode = 'prompt' | 'force' | 'auto';
export type OtaUpdateKind = 'patch' | 'fix_update';

export interface OtaReleaseRecord {
  releaseId: string;
  versionCode: number;
  versionName: string;
  releaseNotes: string;
  sourceFilename: string;
  codeSizeBytes: number;
  updateMode: OtaUpdateMode;
  updateKind?: OtaUpdateKind;
  minSupportedVersionCode?: number;
  bundleSha256?: string;
  releaseSig?: string;
  requiresApkReinstall?: boolean;
  purgeOldCache?: boolean;
  purged?: boolean;
  purgedAt?: string;
  enabledTechModules?: string[];
  relSourceFile: string;
  relShieldedHtmlFile: string;
  createdAt: string;
}

export interface OtaDeviceRecord {
  deviceId: string;
  deviceModel: string;
  deviceBrand: string;
  osVersion: string;
  platform: string;
  screen: string;
  language: string;
  timezone: string;
  country: string;
  district: string;
  area: string;
  regionLabel: string;
  latitude?: number;
  longitude?: number;
  locationAccuracyM?: number;
  locationSource?: 'gps' | 'ip' | 'header' | 'timezone';
  ramGb?: number;
  cpuCores?: number;
  networkType?: string;
  versionCode: number;
  versionName: string;
  firstSeenAt: string;
  downloadedAt: string;
  lastUpdatedAt: string | null;
  lastSeenAt: string;
  checkinsCount: number;
  verificationStatus?: 'verified' | 'failed' | 'pending';
  failedStage?: string;
  failedDetail?: string;
  lastVerifiedAt?: string;
}

export interface OtaEventRecord {
  id: string;
  type:
    | 'checkin'
    | 'update_installed'
    | 'apk_download'
    | 'runtime_error'
    | 'release_published'
    | 'feature_verified'
    | 'update_failed'
    | 'push_sent';
  deviceId?: string;
  versionName?: string;
  country?: string;
  district?: string;
  area?: string;
  deviceModel?: string;
  stage?: string;
  detail: string;
  createdAt: string;
}

export interface OtaPushNotificationRecord {
  id: string;
  title: string;
  body: string;
  actionUrl?: string;
  priority?: 'normal' | 'urgent';
  targetVersionCode?: number;
  createdAt: string;
  deliveredCount: number;
}

export interface OtaManagedApp {
  appId: string;
  appName: string;
  packageName: string;
  otaBaseUrl: string;
  currentVersionCode: number;
  currentVersionName: string;
  updateMode: OtaUpdateMode;
  updateKind?: OtaUpdateKind;
  minSupportedVersionCode?: number;
  bundleSha256?: string;
  releaseSig?: string;
  requiresApkReinstall?: boolean;
  purgeOldCache?: boolean;
  enabledTechModules?: string[];
  releaseNotes: string;
  sourceFilename: string;
  capabilities?: AppCapabilitiesConfig;
  brandAd?: BrandAdConfig;
  totalDownloads: number;
  hasApk: boolean;
  relApkFile?: string;
  releases: OtaReleaseRecord[];
  devices: Record<string, OtaDeviceRecord>;
  events: OtaEventRecord[];
  notifications?: OtaPushNotificationRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface StudioSelfReleaseConfig {
  fixSeq: number;
  updateKind: OtaUpdateKind;
  minRequiredFixSeq: number;
  releaseNotes: string;
  requiresApkReinstall: boolean;
  purgeOldCache: boolean;
  enabledTechModules: string[];
  hasStudioApk: boolean;
  studioApkSizeBytes: number;
  studioApkFilename: string;
  updatedAt: string;
}

interface OtaDiskIndex {
  apps: Record<string, OtaManagedApp>;
}

function ensureDirs(): void {
  if (!fs.existsSync(OTA_ROOT)) fs.mkdirSync(OTA_ROOT, { recursive: true });
  if (!fs.existsSync(BUNDLES_DIR)) fs.mkdirSync(BUNDLES_DIR, { recursive: true });
  if (!fs.existsSync(APKS_DIR)) fs.mkdirSync(APKS_DIR, { recursive: true });
}

function safeResolveUnder(baseDir: string, relFile: string): string {
  const cleanRel = relFile.replace(/^\/+/, '');
  const resolved = path.resolve(baseDir, cleanRel);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Unsafe storage path rejected.');
  }
  return resolved;
}

function loadIndex(): OtaDiskIndex {
  try {
    if (!fs.existsSync(INDEX_FILE)) return { apps: {} };
    const parsed = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8')) as Partial<OtaDiskIndex>;
    if (parsed && parsed.apps && typeof parsed.apps === 'object') {
      return { apps: parsed.apps };
    }
    return { apps: {} };
  } catch {
    return { apps: {} };
  }
}

let diskIndex: OtaDiskIndex = loadIndex();
let persistTimer: NodeJS.Timeout | null = null;

function defaultStudioReleaseConfig(): StudioSelfReleaseConfig {
  return {
    fixSeq: 1,
    updateKind: 'patch',
    minRequiredFixSeq: 1,
    releaseNotes: 'Initial Vexo Mobile Studio release with hardware bridge & live sync',
    requiresApkReinstall: false,
    purgeOldCache: false,
    enabledTechModules: getDefaultEnabledTechModuleIds(),
    hasStudioApk: fs.existsSync(path.join(APKS_DIR, STUDIO_APK_FILENAME)),
    studioApkSizeBytes: fs.existsSync(path.join(APKS_DIR, STUDIO_APK_FILENAME))
      ? fs.statSync(path.join(APKS_DIR, STUDIO_APK_FILENAME)).size
      : 0,
    studioApkFilename: 'Vexo.apk',
    updatedAt: new Date().toISOString(),
  };
}

function loadStudioReleaseConfig(): StudioSelfReleaseConfig {
  try {
    if (!fs.existsSync(STUDIO_RELEASE_FILE)) return defaultStudioReleaseConfig();
    const parsed = JSON.parse(
      fs.readFileSync(STUDIO_RELEASE_FILE, 'utf8')
    ) as Partial<StudioSelfReleaseConfig>;
    const apkExists = fs.existsSync(path.join(APKS_DIR, STUDIO_APK_FILENAME));
    return {
      ...defaultStudioReleaseConfig(),
      ...parsed,
      hasStudioApk: apkExists || Boolean(parsed.hasStudioApk),
      studioApkSizeBytes: apkExists
        ? fs.statSync(path.join(APKS_DIR, STUDIO_APK_FILENAME)).size
        : parsed.studioApkSizeBytes || 0,
      enabledTechModules: Array.isArray(parsed.enabledTechModules)
        ? parsed.enabledTechModules
        : getDefaultEnabledTechModuleIds(),
    };
  } catch {
    return defaultStudioReleaseConfig();
  }
}

let studioReleaseConfig: StudioSelfReleaseConfig = loadStudioReleaseConfig();

function writeStudioReleaseNow(): void {
  try {
    ensureDirs();
    const tmp = `${STUDIO_RELEASE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(studioReleaseConfig, null, 2), 'utf8');
    fs.renameSync(tmp, STUDIO_RELEASE_FILE);
  } catch (err) {
    console.error('[OtaStore] Failed to write studio release config:', err);
  }
}

export function getStudioSelfReleaseConfig(): StudioSelfReleaseConfig {
  const apkExists = fs.existsSync(path.join(APKS_DIR, STUDIO_APK_FILENAME));
  return {
    ...studioReleaseConfig,
    hasStudioApk: apkExists,
    studioApkSizeBytes: apkExists
      ? fs.statSync(path.join(APKS_DIR, STUDIO_APK_FILENAME)).size
      : 0,
  };
}

export function pushStudioSelfFixUpdate(params: {
  updateKind: OtaUpdateKind;
  releaseNotes: string;
  requiresApkReinstall?: boolean;
  purgeOldCache?: boolean;
  enabledTechModules?: string[];
}): StudioSelfReleaseConfig {
  const isFix = params.updateKind === 'fix_update';
  const nextSeq = (studioReleaseConfig.fixSeq || 1) + 1;
  studioReleaseConfig = {
    ...getStudioSelfReleaseConfig(),
    fixSeq: nextSeq,
    updateKind: isFix ? 'fix_update' : 'patch',
    minRequiredFixSeq: isFix ? nextSeq : studioReleaseConfig.minRequiredFixSeq || 1,
    releaseNotes:
      (params.releaseNotes || (isFix ? 'Play Store Fix Update — Full Replacement' : 'Live feature update'))
        .trim()
        .slice(0, 600),
    requiresApkReinstall: Boolean(params.requiresApkReinstall),
    purgeOldCache: isFix ? true : Boolean(params.purgeOldCache),
    enabledTechModules:
      Array.isArray(params.enabledTechModules) && params.enabledTechModules.length > 0
        ? params.enabledTechModules
        : getDefaultEnabledTechModuleIds(),
    updatedAt: new Date().toISOString(),
  };
  writeStudioReleaseNow();
  if (isFix) {
    recordStudioFixUpdatePushed();
  }
  return getStudioSelfReleaseConfig();
}

export function saveStudioSelfApkBinary(apkBytes: Buffer, filename = 'Vexo.apk'): StudioSelfReleaseConfig {
  ensureDirs();
  const safePath = safeResolveUnder(APKS_DIR, STUDIO_APK_FILENAME);
  fs.writeFileSync(safePath, apkBytes);
  studioReleaseConfig = {
    ...studioReleaseConfig,
    hasStudioApk: true,
    studioApkSizeBytes: apkBytes.length,
    studioApkFilename: filename.slice(0, 60) || 'Vexo.apk',
    updatedAt: new Date().toISOString(),
  };
  writeStudioReleaseNow();
  return getStudioSelfReleaseConfig();
}

export function readStudioSelfApkBinary(): { filename: string; bytes: Buffer } | null {
  try {
    const safePath = safeResolveUnder(APKS_DIR, STUDIO_APK_FILENAME);
    if (!fs.existsSync(safePath)) return null;
    return {
      filename: studioReleaseConfig.studioApkFilename || 'Vexo.apk',
      bytes: fs.readFileSync(safePath),
    };
  } catch {
    return null;
  }
}

function writeIndexNow(): void {
  try {
    ensureDirs();
    const tmp = `${INDEX_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(diskIndex, null, 2), 'utf8');
    fs.renameSync(tmp, INDEX_FILE);
  } catch (err) {
    console.error('[OtaStore] Failed to write index:', err);
  }
}

function schedulePersist(): void {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    writeIndexNow();
  }, 150);
}

export function isValidOtaId(raw: unknown): raw is string {
  return typeof raw === 'string' && /^[a-zA-Z0-9_-]{3,80}$/.test(raw);
}

export function generateAppId(appName: string): string {
  const slug =
    appName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 20) || 'app';
  const suffix = crypto.randomBytes(3).toString('hex');
  return `app_${slug}_${suffix}`;
}

export function bumpSemver(current: string, kind: 'patch' | 'minor' | 'major'): string {
  const parts = (current || '1.0.0')
    .split('.')
    .map((n) => parseInt(n, 10))
    .map((n) => (Number.isFinite(n) && n >= 0 ? n : 0));
  const major = parts[0] ?? 1;
  const minor = parts[1] ?? 0;
  const patch = parts[2] ?? 0;
  if (kind === 'major') return `${major + 1}.0.0`;
  if (kind === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

const COUNTRY_NAMES: Record<string, string> = {
  BD: 'Bangladesh',
  IN: 'India',
  PK: 'Pakistan',
  US: 'United States',
  GB: 'United Kingdom',
  SA: 'Saudi Arabia',
  AE: 'United Arab Emirates',
  MY: 'Malaysia',
  SG: 'Singapore',
  ID: 'Indonesia',
  CA: 'Canada',
  AU: 'Australia',
  DE: 'Germany',
  FR: 'France',
  JP: 'Japan',
  KR: 'South Korea',
  BR: 'Brazil',
  NG: 'Nigeria',
  EG: 'Egypt',
  TR: 'Turkey',
};

const TZ_COUNTRY_FALLBACK: Array<[RegExp, string]> = [
  [/^Asia\/Dhaka/i, 'Bangladesh'],
  [/^Asia\/Kolkata|^Asia\/Calcutta/i, 'India'],
  [/^Asia\/Karachi/i, 'Pakistan'],
  [/^Asia\/Riyadh/i, 'Saudi Arabia'],
  [/^Asia\/Dubai/i, 'United Arab Emirates'],
  [/^Asia\/Kuala_Lumpur/i, 'Malaysia'],
  [/^Asia\/Singapore/i, 'Singapore'],
  [/^Asia\/Jakarta/i, 'Indonesia'],
  [/^Europe\/London/i, 'United Kingdom'],
  [/^America\/(New_York|Chicago|Denver|Los_Angeles|Phoenix|Detroit)/i, 'United States'],
  [/^America\/Toronto/i, 'Canada'],
  [/^Australia\//i, 'Australia'],
  [/^Europe\/Berlin/i, 'Germany'],
  [/^Europe\/Paris/i, 'France'],
  [/^Asia\/Tokyo/i, 'Japan'],
];

interface CachedGeoEntry {
  country: string;
  district: string;
  area: string;
  latitude?: number;
  longitude?: number;
  expiresAt: number;
}

const geoLookupCache = new Map<string, CachedGeoEntry>();

function isPublicIpAddress(rawIp: string): boolean {
  const ip = (rawIp || '').trim().replace(/^::ffff:/i, '');
  if (!ip) return false;
  if (
    ip === '::1' ||
    ip === '127.0.0.1' ||
    ip === '0.0.0.0' ||
    ip.startsWith('10.') ||
    ip.startsWith('192.168.') ||
    ip.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip) ||
    /^f[cd][0-9a-f]{2}:/i.test(ip) ||
    /^fe80:/i.test(ip)
  ) {
    return false;
  }
  return /^[0-9a-f:.]{3,45}$/i.test(ip);
}

function extractClientPublicIp(headers: Record<string, string | string[] | undefined>, fallbackIp?: string): string {
  const rawFwd = String(headers['x-forwarded-for'] || headers['cf-connecting-ip'] || headers['x-real-ip'] || fallbackIp || '');
  const parts = rawFwd.split(',').map((s) => s.trim()).filter(Boolean);
  for (const candidate of parts) {
    const clean = candidate.replace(/^::ffff:/i, '');
    if (isPublicIpAddress(clean)) return clean;
  }
  return '';
}

function buildRegionLabel(area: string, district: string, country: string): string {
  const parts: string[] = [];
  for (const p of [area, district, country]) {
    const clean = (p || '').trim();
    if (!clean) continue;
    if (!parts.some((existing) => existing.toLowerCase() === clean.toLowerCase())) {
      parts.push(clean);
    }
  }
  return parts.join(', ') || 'Unspecified';
}

export function resolveDeviceLocation(
  headers: Record<string, string | string[] | undefined>,
  timezone: string,
  language: string
): { country: string; district: string; area: string; regionLabel: string; locationSource: 'header' | 'timezone' } {
  const headerCode = String(
    headers['x-appengine-country'] ||
      headers['cf-ipcountry'] ||
      headers['x-vercel-ip-country'] ||
      headers['x-country-code'] ||
      ''
  )
    .trim()
    .toUpperCase();

  const headerDistrict = String(
    headers['x-appengine-region'] ||
      headers['cf-region'] ||
      headers['x-vercel-ip-country-region'] ||
      ''
  ).trim();

  const headerArea = String(
    headers['x-appengine-city'] ||
      headers['cf-ipcity'] ||
      headers['x-vercel-ip-city'] ||
      ''
  ).trim();

  if (headerCode && headerCode !== 'ZZ' && headerCode !== 'XX') {
    const country = COUNTRY_NAMES[headerCode] || headerCode;
    const district = headerDistrict || headerArea || country;
    const area = headerArea || district || country;
    return {
      country,
      district,
      area,
      regionLabel: buildRegionLabel(area, district, country),
      locationSource: 'header',
    };
  }

  const tz = (timezone || '').trim();
  for (const [rx, countryName] of TZ_COUNTRY_FALLBACK) {
    if (rx.test(tz)) {
      const city = tz.split('/').pop()?.replace(/_/g, ' ') || countryName;
      return {
        country: countryName,
        district: city,
        area: city,
        regionLabel: buildRegionLabel(city, '', countryName),
        locationSource: 'timezone',
      };
    }
  }

  if (tz.includes('/')) {
    const [continent, city] = tz.split('/');
    const cleanCity = (city || '').replace(/_/g, ' ');
    const country = continent || 'Global';
    const district = cleanCity || country;
    return {
      country,
      district,
      area: cleanCity || district,
      regionLabel: buildRegionLabel(cleanCity, '', country),
      locationSource: 'timezone',
    };
  }

  if (language.includes('-')) {
    const region = language.split('-')[1]?.toUpperCase() || '';
    if (region && COUNTRY_NAMES[region]) {
      const country = COUNTRY_NAMES[region];
      return {
        country,
        district: country,
        area: country,
        regionLabel: country,
        locationSource: 'timezone',
      };
    }
  }

  return {
    country: 'Unknown Region',
    district: 'Unknown District',
    area: 'Unknown Area',
    regionLabel: tz || 'Unspecified',
    locationSource: 'timezone',
  };
}

export async function resolvePreciseDeviceLocation(params: {
  headers: Record<string, string | string[] | undefined>;
  remoteIp?: string;
  timezone: string;
  language: string;
  latitude?: number;
  longitude?: number;
  accuracyM?: number;
}): Promise<{
  country: string;
  district: string;
  area: string;
  regionLabel: string;
  latitude?: number;
  longitude?: number;
  locationAccuracyM?: number;
  locationSource: 'gps' | 'ip' | 'header' | 'timezone';
}> {
  const base = resolveDeviceLocation(params.headers, params.timezone, params.language);

  const hasValidGps =
    typeof params.latitude === 'number' &&
    typeof params.longitude === 'number' &&
    Number.isFinite(params.latitude) &&
    Number.isFinite(params.longitude) &&
    params.latitude >= -90 &&
    params.latitude <= 90 &&
    params.longitude >= -180 &&
    params.longitude <= 180;

  if (hasValidGps) {
    const lat = Number(params.latitude!.toFixed(5));
    const lng = Number(params.longitude!.toFixed(5));
    const cacheKey = `gps:${lat.toFixed(2)},${lng.toFixed(2)}`;
    const cached = geoLookupCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return {
        country: cached.country || base.country,
        district: cached.district || base.district,
        area: cached.area || base.area,
        regionLabel: buildRegionLabel(cached.area || base.area, cached.district || base.district, cached.country || base.country),
        latitude: lat,
        longitude: lng,
        locationAccuracyM: typeof params.accuracyM === 'number' && Number.isFinite(params.accuracyM) ? Math.round(params.accuracyM) : undefined,
        locationSource: 'gps',
      };
    }

    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1800);
      const url = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=en`;
      const resp = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (resp.ok) {
        const geo = (await resp.json()) as {
          countryName?: string;
          principalSubdivision?: string;
          city?: string;
          locality?: string;
        };
        const country = (geo.countryName || base.country).trim().slice(0, 80);
        const district = (geo.city || geo.principalSubdivision || base.district).trim().slice(0, 80);
        const area = (geo.locality || geo.city || base.area).trim().slice(0, 80);
        if (geoLookupCache.size > 400) geoLookupCache.clear();
        geoLookupCache.set(cacheKey, {
          country,
          district,
          area,
          latitude: lat,
          longitude: lng,
          expiresAt: Date.now() + 1000 * 60 * 60 * 6,
        });
        return {
          country,
          district,
          area,
          regionLabel: buildRegionLabel(area, district, country),
          latitude: lat,
          longitude: lng,
          locationAccuracyM: typeof params.accuracyM === 'number' && Number.isFinite(params.accuracyM) ? Math.round(params.accuracyM) : undefined,
          locationSource: 'gps',
        };
      }
    } catch {
      // fallback cleanly with GPS coordinates preserved
    }

    return {
      ...base,
      latitude: lat,
      longitude: lng,
      locationAccuracyM: typeof params.accuracyM === 'number' && Number.isFinite(params.accuracyM) ? Math.round(params.accuracyM) : undefined,
      locationSource: 'gps',
    };
  }

  const publicIp = extractClientPublicIp(params.headers, params.remoteIp);
  if (publicIp) {
    const ipKey = `ip:${publicIp}`;
    const cachedIp = geoLookupCache.get(ipKey);
    if (cachedIp && cachedIp.expiresAt > Date.now()) {
      return {
        country: cachedIp.country || base.country,
        district: cachedIp.district || base.district,
        area: cachedIp.area || base.area,
        regionLabel: buildRegionLabel(cachedIp.area || base.area, cachedIp.district || base.district, cachedIp.country || base.country),
        latitude: cachedIp.latitude,
        longitude: cachedIp.longitude,
        locationSource: 'ip',
      };
    }

    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1600);
      const resp = await fetch(`https://ipwho.is/${encodeURIComponent(publicIp)}`, {
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (resp.ok) {
        const ipData = (await resp.json()) as {
          success?: boolean;
          country?: string;
          region?: string;
          city?: string;
          latitude?: number;
          longitude?: number;
        };
        if (ipData.success !== false && (ipData.country || ipData.city)) {
          const country = (ipData.country || base.country).trim().slice(0, 80);
          const district = (ipData.region || ipData.city || base.district).trim().slice(0, 80);
          const area = (ipData.city || ipData.region || base.area).trim().slice(0, 80);
          const lat = typeof ipData.latitude === 'number' ? Number(ipData.latitude.toFixed(4)) : undefined;
          const lng = typeof ipData.longitude === 'number' ? Number(ipData.longitude.toFixed(4)) : undefined;
          if (geoLookupCache.size > 400) geoLookupCache.clear();
          geoLookupCache.set(ipKey, {
            country,
            district,
            area,
            latitude: lat,
            longitude: lng,
            expiresAt: Date.now() + 1000 * 60 * 60 * 12,
          });
          return {
            country,
            district,
            area,
            regionLabel: buildRegionLabel(area, district, country),
            latitude: lat,
            longitude: lng,
            locationSource: 'ip',
          };
        }
      }
    } catch {
      // fall through cleanly to header/timezone
    }
  }

  return base;
}

export function parseDeviceTelemetry(userAgent: string, platform: string): {
  deviceBrand: string;
  deviceModel: string;
  osVersion: string;
} {
  const ua = (userAgent || '').slice(0, 400);
  const androidMatch = ua.match(/Android\s+([0-9]+(?:\.[0-9]+)?)/i);
  const iosMatch = ua.match(/OS\s+([0-9_]+)\s+like Mac OS X/i);
  let osVersion = 'Web / Desktop';
  if (androidMatch) osVersion = `Android ${androidMatch[1]}`;
  else if (iosMatch) osVersion = `iOS ${iosMatch[1].replace(/_/g, '.')}`;
  else if (/Windows/i.test(ua)) osVersion = 'Windows';
  else if (/Mac OS X/i.test(ua)) osVersion = 'macOS';
  else if (/Linux/i.test(ua)) osVersion = 'Linux';

  // Extract Android model inside "; <Model> Build/" or "; <Model>)"
  let rawModel = '';
  const buildModel = ua.match(/Android[^;)]*;\s*([^;)]+?)\s+Build\//i);
  const wvModel = ua.match(/Android[^;)]*;\s*([^;)]+?)(?:; wv|\))/i);
  if (buildModel?.[1]) rawModel = buildModel[1].trim();
  else if (wvModel?.[1] && !/^wv$/i.test(wvModel[1].trim())) rawModel = wvModel[1].trim();

  let deviceBrand = 'Android';
  if (/SM-|Samsung|Galaxy/i.test(rawModel) || /SamsungBrowser/i.test(ua)) {
    deviceBrand = 'Samsung';
  } else if (/Redmi|POCO|Mi\s|Xiaomi|^M\d{4}|^2[234]\d{2}/i.test(rawModel)) {
    deviceBrand = 'Xiaomi / Redmi';
  } else if (/RMX|Realme/i.test(rawModel)) {
    deviceBrand = 'Realme';
  } else if (/CPH|OPPO/i.test(rawModel)) {
    deviceBrand = 'OPPO';
  } else if (/V\d{4}|vivo/i.test(rawModel)) {
    deviceBrand = 'vivo';
  } else if (/Pixel/i.test(rawModel)) {
    deviceBrand = 'Google Pixel';
  } else if (/Infinix/i.test(rawModel)) {
    deviceBrand = 'Infinix';
  } else if (/TECNO/i.test(rawModel)) {
    deviceBrand = 'TECNO';
  } else if (/iPhone|iPad/i.test(ua)) {
    deviceBrand = 'Apple';
    rawModel = /iPad/i.test(ua) ? 'iPad' : 'iPhone';
  } else if (!androidMatch) {
    deviceBrand = platform ? platform.slice(0, 24) : 'Desktop';
  }

  const deviceModel =
    rawModel && rawModel !== 'K'
      ? `${deviceBrand !== 'Android' && !rawModel.toLowerCase().includes(deviceBrand.toLowerCase()) ? `${deviceBrand} ` : ''}${rawModel}`.slice(
          0,
          90
        )
      : androidMatch
        ? `${deviceBrand} Device`
        : `${deviceBrand} Preview`;

  return { deviceBrand, deviceModel, osVersion };
}

function appendEvent(app: OtaManagedApp, event: Omit<OtaEventRecord, 'id' | 'createdAt'>): void {
  app.events.unshift({
    id: `evt_${crypto.randomBytes(4).toString('hex')}`,
    createdAt: new Date().toISOString(),
    ...event,
  });
  if (app.events.length > MAX_EVENTS_PER_APP) {
    app.events.length = MAX_EVENTS_PER_APP;
  }
}

export function listOtaApps(): OtaManagedApp[] {
  return Object.values(diskIndex.apps).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function getOtaApp(appId: string): OtaManagedApp | null {
  if (!isValidOtaId(appId)) return null;
  return diskIndex.apps[appId] || null;
}

export function createOrRegisterOtaApp(params: {
  appId?: string;
  appName: string;
  packageName: string;
  otaBaseUrl: string;
  sourceFilename: string;
  rawSourceBytes: Buffer;
  shieldedBundleHtml: Buffer;
  apkBytes?: Buffer;
  releaseNotes?: string;
  updateMode?: OtaUpdateMode;
  updateKind?: OtaUpdateKind;
  requiresApkReinstall?: boolean;
  purgeOldCache?: boolean;
  enabledTechModules?: string[];
  capabilities?: AppCapabilitiesConfig;
  brandAd?: BrandAdConfig;
  incrementDownloads?: boolean;
}): OtaManagedApp {
  ensureDirs();
  const appId =
    params.appId && isValidOtaId(params.appId) ? params.appId : generateAppId(params.appName);
  const existing = diskIndex.apps[appId];
  const now = new Date().toISOString();

  const nextVersionCode = existing ? existing.currentVersionCode + 1 : 1;
  const nextVersionName = existing ? bumpSemver(existing.currentVersionName, 'patch') : '1.0.0';
  const updateKind: OtaUpdateKind =
    params.updateKind === 'fix_update' ? 'fix_update' : existing?.updateKind || 'patch';
  const isFix = updateKind === 'fix_update';
  const mode: OtaUpdateMode = isFix ? 'force' : params.updateMode || existing?.updateMode || 'prompt';
  const notes =
    (params.releaseNotes || (existing ? 'Updated APK build' : 'Initial Play Console release'))
      .trim()
      .slice(0, 600);
  const techModules =
    Array.isArray(params.enabledTechModules) && params.enabledTechModules.length > 0
      ? params.enabledTechModules
      : existing?.enabledTechModules || getDefaultEnabledTechModuleIds();
  const minSupportedVersionCode = isFix
    ? nextVersionCode
    : existing?.minSupportedVersionCode || 1;
  const purgeOldCache = isFix ? true : Boolean(params.purgeOldCache);
  const requiresApkReinstall = Boolean(params.requiresApkReinstall);

  const bundleSha256 = sha256Hex(params.shieldedBundleHtml);
  const releaseSig = signReleaseManifest({
    appId,
    versionCode: nextVersionCode,
    versionName: nextVersionName,
    updateKind,
    bundleSha256,
    minSupportedVersionCode,
  });
  recordReleaseSigned(isFix);

  const relSourceFile = `${appId}_v${nextVersionCode}_${path.basename(params.sourceFilename).replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  const relShieldedHtmlFile = `${appId}_v${nextVersionCode}_shielded.html`;
  fs.writeFileSync(safeResolveUnder(BUNDLES_DIR, relSourceFile), params.rawSourceBytes);
  fs.writeFileSync(safeResolveUnder(BUNDLES_DIR, relShieldedHtmlFile), params.shieldedBundleHtml);

  let relApkFile = existing?.relApkFile;
  let hasApk = existing?.hasApk || false;
  if (params.apkBytes && params.apkBytes.length > 0) {
    relApkFile = `${appId}_latest.apk`;
    fs.writeFileSync(safeResolveUnder(APKS_DIR, relApkFile), params.apkBytes);
    hasApk = true;
  }

  const releaseRecord: OtaReleaseRecord = {
    releaseId: `rel_${nextVersionCode}_${crypto.randomBytes(2).toString('hex')}`,
    versionCode: nextVersionCode,
    versionName: nextVersionName,
    releaseNotes: notes,
    sourceFilename: params.sourceFilename.slice(0, 120),
    codeSizeBytes: params.rawSourceBytes.length,
    updateMode: mode,
    updateKind,
    minSupportedVersionCode,
    bundleSha256,
    releaseSig,
    requiresApkReinstall,
    purgeOldCache,
    enabledTechModules: techModules,
    relSourceFile,
    relShieldedHtmlFile,
    createdAt: now,
  };

  if (existing) {
    existing.appName = params.appName.trim().slice(0, 80);
    existing.packageName = params.packageName.trim().slice(0, 140);
    if (params.otaBaseUrl) existing.otaBaseUrl = params.otaBaseUrl;
    existing.currentVersionCode = nextVersionCode;
    existing.currentVersionName = nextVersionName;
    existing.updateMode = mode;
    existing.updateKind = updateKind;
    existing.minSupportedVersionCode = minSupportedVersionCode;
    existing.bundleSha256 = bundleSha256;
    existing.releaseSig = releaseSig;
    existing.requiresApkReinstall = requiresApkReinstall;
    existing.purgeOldCache = purgeOldCache;
    existing.enabledTechModules = techModules;
    existing.releaseNotes = notes;
    existing.sourceFilename = params.sourceFilename.slice(0, 120);
    if (params.capabilities) existing.capabilities = params.capabilities;
    if (params.brandAd) existing.brandAd = params.brandAd;
    if (params.incrementDownloads) existing.totalDownloads += 1;
    existing.hasApk = hasApk;
    existing.relApkFile = relApkFile;
    existing.releases.unshift(releaseRecord);
    if (existing.releases.length > MAX_RELEASES_PER_APP) {
      existing.releases.length = MAX_RELEASES_PER_APP;
    }
    existing.updatedAt = now;
    appendEvent(existing, {
      type: 'release_published',
      versionName: nextVersionName,
      detail: `${isFix ? 'Fix Update' : 'Published'} v${nextVersionName} (${notes})`,
    });
    writeIndexNow();
    return existing;
  }

  const created: OtaManagedApp = {
    appId,
    appName: params.appName.trim().slice(0, 80),
    packageName: params.packageName.trim().slice(0, 140),
    otaBaseUrl: params.otaBaseUrl,
    currentVersionCode: nextVersionCode,
    currentVersionName: nextVersionName,
    updateMode: mode,
    updateKind,
    minSupportedVersionCode,
    bundleSha256,
    releaseSig,
    requiresApkReinstall,
    purgeOldCache,
    enabledTechModules: techModules,
    releaseNotes: notes,
    sourceFilename: params.sourceFilename.slice(0, 120),
    capabilities: params.capabilities,
    brandAd: params.brandAd,
    totalDownloads: params.incrementDownloads ? 1 : 0,
    hasApk,
    relApkFile,
    releases: [releaseRecord],
    devices: {},
    events: [
      {
        id: `evt_${crypto.randomBytes(4).toString('hex')}`,
        type: 'release_published',
        versionName: nextVersionName,
        detail: `Registered ${params.appName} v${nextVersionName}`,
        createdAt: now,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };

  diskIndex.apps[appId] = created;
  writeIndexNow();
  return created;
}

export function publishOtaCodeUpdate(params: {
  appId: string;
  appName?: string;
  bumpKind: 'patch' | 'minor' | 'major';
  releaseNotes: string;
  updateMode: OtaUpdateMode;
  updateKind?: OtaUpdateKind;
  requiresApkReinstall?: boolean;
  purgeOldCache?: boolean;
  purgePreviousCode?: boolean;
  minSupportedVersionCode?: number;
  enabledTechModules?: string[];
  sourceFilename?: string;
  rawSourceBytes: Buffer;
  shieldedBundleHtml: Buffer;
}): OtaManagedApp {
  ensureDirs();
  const app = getOtaApp(params.appId);
  if (!app) {
    throw new Error('Managed app not found.');
  }

  const now = new Date().toISOString();
  const nextVersionCode = app.currentVersionCode + 1;
  const effectiveBump = params.updateKind === 'fix_update' && params.bumpKind === 'patch' ? 'minor' : params.bumpKind;
  const nextVersionName = bumpSemver(app.currentVersionName, effectiveBump);
  const srcName = (params.sourceFilename || app.sourceFilename || 'index.html').slice(0, 120);
  const notes = (params.releaseNotes || 'Bug fixes and feature improvements').trim().slice(0, 600);
  const updateKind: OtaUpdateKind = params.updateKind === 'fix_update' ? 'fix_update' : 'patch';
  const isFix = updateKind === 'fix_update';
  const effectiveMode: OtaUpdateMode = isFix ? 'force' : params.updateMode;
  const minSupportedVersionCode = isFix
    ? nextVersionCode
    : Math.max(app.minSupportedVersionCode || 1, params.minSupportedVersionCode || 1);
  // Always wipe stale cached bundles when code changes so old files never linger on device
  const purgeOldCache = params.purgeOldCache !== false;
  const shouldShredServerHistory = isFix
    ? params.purgePreviousCode !== false
    : Boolean(params.purgePreviousCode);
  const requiresApkReinstall = Boolean(params.requiresApkReinstall);
  const techModules =
    Array.isArray(params.enabledTechModules) && params.enabledTechModules.length > 0
      ? params.enabledTechModules
      : app.enabledTechModules || getDefaultEnabledTechModuleIds();

  const bundleSha256 = sha256Hex(params.shieldedBundleHtml);
  const releaseSig = signReleaseManifest({
    appId: app.appId,
    versionCode: nextVersionCode,
    versionName: nextVersionName,
    updateKind,
    bundleSha256,
    minSupportedVersionCode,
  });
  recordReleaseSigned(isFix);

  const relSourceFile = `${app.appId}_v${nextVersionCode}_${path.basename(srcName).replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  const relShieldedHtmlFile = `${app.appId}_v${nextVersionCode}_shielded.html`;
  fs.writeFileSync(safeResolveUnder(BUNDLES_DIR, relSourceFile), params.rawSourceBytes);
  fs.writeFileSync(safeResolveUnder(BUNDLES_DIR, relShieldedHtmlFile), params.shieldedBundleHtml);

  let shreddedCount = 0;
  if (shouldShredServerHistory) {
    for (const prev of app.releases) {
      if (prev.versionCode < nextVersionCode && !prev.purged) {
        try {
          const p1 = safeResolveUnder(BUNDLES_DIR, prev.relSourceFile);
          if (fs.existsSync(p1)) fs.unlinkSync(p1);
        } catch {
          // ignore cleanup miss
        }
        try {
          const p2 = safeResolveUnder(BUNDLES_DIR, prev.relShieldedHtmlFile);
          if (fs.existsSync(p2)) fs.unlinkSync(p2);
        } catch {
          // ignore cleanup miss
        }
        prev.purged = true;
        prev.purgedAt = now;
        shreddedCount += 1;
      }
    }
    if (shreddedCount > 0) recordReleasesPurged(shreddedCount);
  }

  const rel: OtaReleaseRecord = {
    releaseId: `rel_${nextVersionCode}_${crypto.randomBytes(2).toString('hex')}`,
    versionCode: nextVersionCode,
    versionName: nextVersionName,
    releaseNotes: notes,
    sourceFilename: srcName,
    codeSizeBytes: params.rawSourceBytes.length,
    updateMode: effectiveMode,
    updateKind,
    minSupportedVersionCode,
    bundleSha256,
    releaseSig,
    requiresApkReinstall,
    purgeOldCache,
    enabledTechModules: techModules,
    relSourceFile,
    relShieldedHtmlFile,
    createdAt: now,
  };

  if (params.appName?.trim()) app.appName = params.appName.trim().slice(0, 80);
  app.currentVersionCode = nextVersionCode;
  app.currentVersionName = nextVersionName;
  app.updateMode = effectiveMode;
  app.updateKind = updateKind;
  app.minSupportedVersionCode = minSupportedVersionCode;
  app.bundleSha256 = bundleSha256;
  app.releaseSig = releaseSig;
  app.requiresApkReinstall = requiresApkReinstall;
  app.purgeOldCache = purgeOldCache;
  app.enabledTechModules = techModules;
  app.releaseNotes = notes;
  app.sourceFilename = srcName;
  app.updatedAt = now;
  app.releases.unshift(rel);
  if (app.releases.length > MAX_RELEASES_PER_APP) {
    app.releases.length = MAX_RELEASES_PER_APP;
  }

  appendEvent(app, {
    type: 'release_published',
    versionName: nextVersionName,
    detail: isFix
      ? `Play-Store Fix Update v${nextVersionName} (device cache + ${shreddedCount} old release(s) purged): ${notes}`
      : shreddedCount > 0
        ? `Published OTA update v${nextVersionName} (${shreddedCount} legacy release(s) purged): ${notes}`
        : `Published OTA update v${nextVersionName}: ${notes}`,
  });

  writeIndexNow();
  return app;
}

export function purgeLegacyReleasesNow(
  appId: string,
  targetReleaseId?: string
): { purgedCount: number; currentVersionCode: number } {
  ensureDirs();
  const app = getOtaApp(appId);
  if (!app) throw new Error('Managed app not found.');
  const now = new Date().toISOString();
  let purgedCount = 0;

  for (const rel of app.releases) {
    if (rel.versionCode >= app.currentVersionCode) continue;
    if (targetReleaseId && rel.releaseId !== targetReleaseId) continue;
    if (!rel.purged) {
      try {
        const p1 = safeResolveUnder(BUNDLES_DIR, rel.relSourceFile);
        if (fs.existsSync(p1)) fs.unlinkSync(p1);
      } catch {
        // ignore cleanup miss
      }
      try {
        const p2 = safeResolveUnder(BUNDLES_DIR, rel.relShieldedHtmlFile);
        if (fs.existsSync(p2)) fs.unlinkSync(p2);
      } catch {
        // ignore cleanup miss
      }
      rel.purged = true;
      rel.purgedAt = now;
      purgedCount += 1;
    }
  }

  if (!targetReleaseId) {
    app.minSupportedVersionCode = Math.max(app.minSupportedVersionCode || 1, app.currentVersionCode);
    app.purgeOldCache = true;
  }
  app.updatedAt = now;
  if (purgedCount > 0) {
    recordReleasesPurged(purgedCount);
    appendEvent(app, {
      type: 'release_published',
      versionName: app.currentVersionName,
      detail: `Permanently shredded ${purgedCount} old release snapshot(s) below v${app.currentVersionName}`,
    });
  }
  writeIndexNow();
  return { purgedCount, currentVersionCode: app.currentVersionCode };
}

export function rollbackOtaRelease(appId: string, releaseId: string): OtaManagedApp {
  const app = getOtaApp(appId);
  if (!app) throw new Error('Managed app not found.');
  const target = app.releases.find((r) => r.releaseId === releaseId);
  if (!target) throw new Error('Target release version not found.');
  if (target.purged) {
    throw new Error('This release was permanently purged by a Fix Update and cannot be restored.');
  }

  const srcBytes = readReleaseSourceBytes(appId, target.releaseId);
  const shieldedBytes = readReleaseShieldedHtml(appId, target.releaseId);
  if (!srcBytes || !shieldedBytes) {
    throw new Error('Stored release files for that version are no longer available.');
  }

  return publishOtaCodeUpdate({
    appId,
    bumpKind: 'patch',
    releaseNotes: `Rolled back to v${target.versionName} (${target.releaseNotes})`.slice(0, 600),
    updateMode: target.updateMode,
    updateKind: target.updateKind || 'patch',
    enabledTechModules: target.enabledTechModules || app.enabledTechModules,
    sourceFilename: target.sourceFilename,
    rawSourceBytes: srcBytes,
    shieldedBundleHtml: shieldedBytes,
  });
}

export function readLatestSourceText(appId: string): {
  filename: string;
  isZip: boolean;
  text: string;
  bytes: Buffer;
} | null {
  const app = getOtaApp(appId);
  const latest = app?.releases[0];
  if (!app || !latest) return null;
  try {
    const filePath = safeResolveUnder(BUNDLES_DIR, latest.relSourceFile);
    if (!fs.existsSync(filePath)) return null;
    const bytes = fs.readFileSync(filePath);
    const isZip = /\.zip$/i.test(latest.sourceFilename);
    const text = isZip ? '' : bytes.toString('utf8');
    return { filename: latest.sourceFilename, isZip, text, bytes };
  } catch {
    return null;
  }
}

export function readReleaseSourceBytes(appId: string, releaseId?: string): Buffer | null {
  const app = getOtaApp(appId);
  if (!app) return null;
  const rel = releaseId
    ? app.releases.find((r) => r.releaseId === releaseId)
    : app.releases[0];
  if (!rel || rel.purged) return null;
  try {
    const filePath = safeResolveUnder(BUNDLES_DIR, rel.relSourceFile);
    return fs.existsSync(filePath) ? fs.readFileSync(filePath) : null;
  } catch {
    return null;
  }
}

export function readReleaseShieldedHtml(appId: string, releaseId?: string): Buffer | null {
  const app = getOtaApp(appId);
  if (!app) return null;
  const rel = releaseId
    ? app.releases.find((r) => r.releaseId === releaseId)
    : app.releases[0];
  if (!rel || rel.purged) return null;
  try {
    const filePath = safeResolveUnder(BUNDLES_DIR, rel.relShieldedHtmlFile);
    return fs.existsSync(filePath) ? fs.readFileSync(filePath) : null;
  } catch {
    return null;
  }
}

export function attachRebuiltApk(appId: string, apkBytes: Buffer): OtaManagedApp {
  ensureDirs();
  const app = getOtaApp(appId);
  if (!app) throw new Error('Managed app not found.');
  const relApkFile = `${app.appId}_latest.apk`;
  fs.writeFileSync(safeResolveUnder(APKS_DIR, relApkFile), apkBytes);
  app.relApkFile = relApkFile;
  app.hasApk = true;
  app.updatedAt = new Date().toISOString();
  writeIndexNow();
  return app;
}

export function readLatestApkFile(appId: string): { filename: string; bytes: Buffer } | null {
  const app = getOtaApp(appId);
  if (!app || !app.hasApk || !app.relApkFile) return null;
  try {
    const filePath = safeResolveUnder(APKS_DIR, app.relApkFile);
    if (!fs.existsSync(filePath)) return null;
    app.totalDownloads += 1;
    appendEvent(app, {
      type: 'apk_download',
      versionName: app.currentVersionName,
      detail: `Downloaded APK v${app.currentVersionName}`,
    });
    schedulePersist();
    const safeName =
      `${app.appName.replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'app'}_v${app.currentVersionName}.apk`;
    return { filename: safeName, bytes: fs.readFileSync(filePath) };
  } catch {
    return null;
  }
}

export function deleteOtaApp(appId: string): boolean {
  const app = getOtaApp(appId);
  if (!app) return false;
  for (const rel of app.releases) {
    try {
      const p1 = safeResolveUnder(BUNDLES_DIR, rel.relSourceFile);
      if (fs.existsSync(p1)) fs.unlinkSync(p1);
    } catch {
      // ignore cleanup miss
    }
    try {
      const p2 = safeResolveUnder(BUNDLES_DIR, rel.relShieldedHtmlFile);
      if (fs.existsSync(p2)) fs.unlinkSync(p2);
    } catch {
      // ignore cleanup miss
    }
  }
  if (app.relApkFile) {
    try {
      const apkPath = safeResolveUnder(APKS_DIR, app.relApkFile);
      if (fs.existsSync(apkPath)) fs.unlinkSync(apkPath);
    } catch {
      // ignore cleanup miss
    }
  }
  delete diskIndex.apps[appId];
  writeIndexNow();
  return true;
}

export async function recordDeviceCheckin(params: {
  appId: string;
  deviceId: string;
  versionCode: number;
  versionName: string;
  userAgent: string;
  platform: string;
  screen: string;
  language: string;
  timezone: string;
  remoteIp?: string;
  latitude?: number;
  longitude?: number;
  accuracyM?: number;
  ramGb?: number;
  cpuCores?: number;
  networkType?: string;
  installedAt?: string;
  lastUpdatedAt?: string;
  headers: Record<string, string | string[] | undefined>;
}): Promise<{
  app: OtaManagedApp;
  device: OtaDeviceRecord;
  updateAvailable: boolean;
  fixUpdateRequired: boolean;
}> {
  const app = getOtaApp(params.appId);
  if (!app) {
    throw new Error('App channel not registered.');
  }
  if (!isValidOtaId(params.deviceId)) {
    throw new Error('Invalid device identifier.');
  }

  const now = new Date().toISOString();
  const parsed = parseDeviceTelemetry(params.userAgent, params.platform);
  const loc = await resolvePreciseDeviceLocation({
    headers: params.headers,
    remoteIp: params.remoteIp,
    timezone: params.timezone,
    language: params.language,
    latitude: params.latitude,
    longitude: params.longitude,
    accuracyM: params.accuracyM,
  });
  const existing = app.devices[params.deviceId];
  const validInstalledAt =
    params.installedAt && !Number.isNaN(Date.parse(params.installedAt))
      ? new Date(params.installedAt).toISOString()
      : existing?.downloadedAt || existing?.firstSeenAt || now;
  const validLastUpdatedAt =
    params.lastUpdatedAt && !Number.isNaN(Date.parse(params.lastUpdatedAt))
      ? new Date(params.lastUpdatedAt).toISOString()
      : existing && params.versionCode > existing.versionCode
        ? now
        : existing?.lastUpdatedAt || null;

  const record: OtaDeviceRecord = {
    deviceId: params.deviceId,
    deviceModel: parsed.deviceModel,
    deviceBrand: parsed.deviceBrand,
    osVersion: parsed.osVersion,
    platform: (params.platform || '').slice(0, 40) || 'Android',
    screen: (params.screen || '').slice(0, 32) || 'Unknown',
    language: (params.language || '').slice(0, 24) || 'en',
    timezone: (params.timezone || '').slice(0, 80) || 'UTC',
    country: loc.country,
    district: loc.district,
    area: loc.area,
    regionLabel: loc.regionLabel,
    latitude: loc.latitude ?? existing?.latitude,
    longitude: loc.longitude ?? existing?.longitude,
    locationAccuracyM: loc.locationAccuracyM ?? existing?.locationAccuracyM,
    locationSource: loc.latitude !== undefined ? loc.locationSource : existing?.locationSource || loc.locationSource,
    ramGb: typeof params.ramGb === 'number' && Number.isFinite(params.ramGb) ? params.ramGb : existing?.ramGb,
    cpuCores: typeof params.cpuCores === 'number' && Number.isFinite(params.cpuCores) ? params.cpuCores : existing?.cpuCores,
    networkType: (params.networkType || existing?.networkType || '').slice(0, 24) || undefined,
    versionCode: params.versionCode,
    versionName: (params.versionName || `1.0.${params.versionCode}`).slice(0, 32),
    firstSeenAt: existing?.firstSeenAt || validInstalledAt,
    downloadedAt: existing?.downloadedAt || validInstalledAt,
    lastUpdatedAt: validLastUpdatedAt,
    lastSeenAt: now,
    checkinsCount: (existing?.checkinsCount || 0) + 1,
    verificationStatus: existing?.verificationStatus || 'pending',
    failedStage: existing?.failedStage,
    failedDetail: existing?.failedDetail,
    lastVerifiedAt: existing?.lastVerifiedAt,
  };

  const keys = Object.keys(app.devices);
  if (!existing && keys.length >= MAX_DEVICES_PER_APP) {
    const oldestKey = keys.sort(
      (a, b) => app.devices[a].lastSeenAt.localeCompare(app.devices[b].lastSeenAt)
    )[0];
    if (oldestKey) delete app.devices[oldestKey];
  }

  app.devices[params.deviceId] = record;

  if (!existing) {
    appendEvent(app, {
      type: 'checkin',
      deviceId: params.deviceId,
      versionName: record.versionName,
      country: loc.country,
      district: loc.district,
      area: loc.area,
      deviceModel: parsed.deviceModel,
      detail: `New device ${parsed.deviceModel} (${loc.regionLabel}) joined on v${record.versionName}`,
    });
  }

  schedulePersist();
  const updateAvailable = app.currentVersionCode > params.versionCode;
  const minSupported = app.minSupportedVersionCode || 1;
  const fixUpdateRequired =
    updateAvailable &&
    (app.updateKind === 'fix_update' || params.versionCode < minSupported);
  return {
    app,
    device: record,
    updateAvailable,
    fixUpdateRequired,
  };
}

export function recordOtaDeviceEvent(params: {
  appId: string;
  deviceId: string;
  type: 'update_installed' | 'runtime_error' | 'checkin' | 'feature_verified' | 'update_failed';
  versionCode?: number;
  versionName?: string;
  stage?: string;
  detail: string;
}): void {
  const app = getOtaApp(params.appId);
  if (!app || !isValidOtaId(params.deviceId)) return;

  const now = new Date().toISOString();
  const dev = app.devices[params.deviceId];
  const cleanDetail = (params.detail || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 240);
  const cleanStage = (params.stage || '').replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 40) || undefined;

  if (dev) {
    dev.lastSeenAt = now;
    if (params.type === 'update_installed' && typeof params.versionCode === 'number') {
      dev.versionCode = params.versionCode;
      if (params.versionName) dev.versionName = params.versionName.slice(0, 32);
      dev.lastUpdatedAt = now;
      dev.verificationStatus = 'pending';
      dev.failedStage = undefined;
      dev.failedDetail = undefined;
    } else if (params.type === 'feature_verified') {
      if (typeof params.versionCode === 'number') dev.versionCode = params.versionCode;
      if (params.versionName) dev.versionName = params.versionName.slice(0, 32);
      dev.verificationStatus = 'verified';
      dev.failedStage = undefined;
      dev.failedDetail = undefined;
      dev.lastVerifiedAt = now;
    } else if (params.type === 'update_failed' || params.type === 'runtime_error') {
      dev.verificationStatus = 'failed';
      dev.failedStage = cleanStage || (params.type === 'runtime_error' ? 'js_runtime' : 'update_apply');
      dev.failedDetail = cleanDetail;
    }
  }

  appendEvent(app, {
    type: params.type,
    deviceId: params.deviceId,
    versionName: params.versionName?.slice(0, 32),
    country: dev?.country,
    district: dev?.district,
    area: dev?.area,
    deviceModel: dev?.deviceModel,
    stage: cleanStage,
    detail: cleanDetail,
  });

  schedulePersist();
}

export function enqueueAppPushNotification(
  appId: string,
  params: {
    title: string;
    body: string;
    actionUrl?: string;
    priority?: 'normal' | 'urgent';
    targetVersionCode?: number;
  }
): OtaPushNotificationRecord {
  const app = getOtaApp(appId);
  if (!app) {
    throw new Error('Managed app not found.');
  }
  const title = (params.title || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 100);
  const body = (params.body || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 320);
  if (!title || !body) {
    throw new Error('Notification title and message body are required.');
  }
  const actionUrl =
    params.actionUrl && /^https?:\/\//i.test(params.actionUrl.trim())
      ? params.actionUrl.trim().slice(0, 300)
      : undefined;
  const priority: 'normal' | 'urgent' = params.priority === 'urgent' ? 'urgent' : 'normal';

  const record: OtaPushNotificationRecord = {
    id: `ntf_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
    title,
    body,
    actionUrl,
    priority,
    targetVersionCode: params.targetVersionCode,
    createdAt: new Date().toISOString(),
    deliveredCount: 0,
  };
  if (!Array.isArray(app.notifications)) app.notifications = [];
  app.notifications.unshift(record);
  if (app.notifications.length > 25) {
    app.notifications.length = 25;
  }
  appendEvent(app, {
    type: 'push_sent',
    versionName: app.currentVersionName,
    detail: `${priority === 'urgent' ? '[URGENT] ' : ''}Push Notification broadcast: "${title}"`,
  });
  writeIndexNow();
  return record;
}

export function broadcastPushNotificationToApps(params: {
  appIds?: string[];
  title: string;
  body: string;
  actionUrl?: string;
  priority?: 'normal' | 'urgent';
}): Array<{ appId: string; appName: string; notification: OtaPushNotificationRecord }> {
  const allApps = listOtaApps();
  const filterSet =
    Array.isArray(params.appIds) && params.appIds.length > 0 ? new Set(params.appIds) : null;
  const targets = filterSet ? allApps.filter((a) => filterSet.has(a.appId)) : allApps;
  if (targets.length === 0) {
    throw new Error('No managed apps matched for Push Notification broadcast.');
  }

  const results: Array<{ appId: string; appName: string; notification: OtaPushNotificationRecord }> =
    [];
  for (const app of targets) {
    const notification = enqueueAppPushNotification(app.appId, {
      title: params.title,
      body: params.body,
      actionUrl: params.actionUrl,
      priority: params.priority,
    });
    results.push({ appId: app.appId, appName: app.appName, notification });
  }
  return results;
}

export function getAppPendingNotifications(appId: string): OtaPushNotificationRecord[] {
  const app = getOtaApp(appId);
  if (!app || !Array.isArray(app.notifications)) return [];
  return app.notifications.slice(0, 5);
}

export function markPushNotificationDelivered(appId: string, notificationIds: string[]): void {
  const app = getOtaApp(appId);
  if (!app || !Array.isArray(app.notifications) || notificationIds.length === 0) return;
  const set = new Set(notificationIds);
  let changed = false;
  for (const n of app.notifications) {
    if (set.has(n.id)) {
      n.deliveredCount = (n.deliveredCount || 0) + 1;
      changed = true;
    }
  }
  if (changed) schedulePersist();
}

function isLegacyAndroidHardware(osVersion: string, ramGb?: number): boolean {
  const m = (osVersion || '').match(/Android\s+([0-9]+(?:\.[0-9]+)?)/i);
  if (m) {
    const major = parseFloat(m[1]);
    if (Number.isFinite(major) && major < 10) return true;
  }
  if (typeof ramGb === 'number' && ramGb > 0 && ramGb <= 2) return true;
  return false;
}

export function buildAppAnalyticsSummary(app: OtaManagedApp) {
  const devicesList = Object.values(app.devices).sort((a, b) =>
    b.lastSeenAt.localeCompare(a.lastSeenAt)
  );
  const nowMs = Date.now();
  const active24h = devicesList.filter(
    (d) => nowMs - new Date(d.lastSeenAt).getTime() <= 24 * 60 * 60 * 1000
  ).length;
  const onLatestCount = devicesList.filter(
    (d) => d.versionCode >= app.currentVersionCode
  ).length;
  const outdatedVersionCount = Math.max(0, devicesList.length - onLatestCount);
  const legacyModelCount = devicesList.filter(
    (d) => isLegacyAndroidHardware(d.osVersion, d.ramGb) || d.versionCode < app.currentVersionCode
  ).length;
  const verifiedCount = devicesList.filter((d) => d.verificationStatus === 'verified').length;
  const failedCount = devicesList.filter((d) => d.verificationStatus === 'failed').length;
  const errorCount = app.events.filter(
    (e) => e.type === 'runtime_error' || e.type === 'update_failed'
  ).length;

  const countryMap = new Map<string, number>();
  const districtMap = new Map<string, number>();
  const areaMap = new Map<string, number>();
  const deviceBrandMap = new Map<string, number>();
  const modelMap = new Map<string, number>();
  const osMap = new Map<string, number>();
  const versionMap = new Map<string, number>();

  for (const d of devicesList) {
    const cName = d.country || 'Unknown';
    const dName = d.district || cName;
    const aName = d.area || dName;
    countryMap.set(cName, (countryMap.get(cName) || 0) + 1);
    districtMap.set(dName, (districtMap.get(dName) || 0) + 1);
    areaMap.set(aName, (areaMap.get(aName) || 0) + 1);
    deviceBrandMap.set(d.deviceBrand, (deviceBrandMap.get(d.deviceBrand) || 0) + 1);
    modelMap.set(d.deviceModel, (modelMap.get(d.deviceModel) || 0) + 1);
    osMap.set(d.osVersion, (osMap.get(d.osVersion) || 0) + 1);
    const vLbl = `v${d.versionName}`;
    versionMap.set(vLbl, (versionMap.get(vLbl) || 0) + 1);
  }

  const toRows = (m: Map<string, number>) =>
    [...m.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({
        name,
        count,
        percent: devicesList.length > 0 ? Math.round((count / devicesList.length) * 100) : 0,
      }));

  const enrichedDevices = devicesList.slice(0, 120).map((d) => {
    const startMs = new Date(d.downloadedAt || d.firstSeenAt).getTime();
    const daysActive = Number.isFinite(startMs)
      ? Math.max(0, Math.floor((nowMs - startMs) / (24 * 60 * 60 * 1000)))
      : 0;
    return {
      ...d,
      district: d.district || d.country || 'Unknown',
      area: d.area || d.district || d.country || 'Unknown',
      downloadedAt: d.downloadedAt || d.firstSeenAt,
      lastUpdatedAt: d.lastUpdatedAt ?? null,
      daysActive,
      isOnLatest: d.versionCode >= app.currentVersionCode,
      isLegacyModel: isLegacyAndroidHardware(d.osVersion, d.ramGb),
    };
  });

  const failureReports = app.events
    .filter((e) => e.type === 'update_failed' || e.type === 'runtime_error')
    .slice(0, 40);

  return {
    totalDownloads: app.totalDownloads,
    uniqueDevices: devicesList.length,
    active24h,
    onLatestCount,
    outdatedVersionCount,
    legacyModelCount,
    verifiedCount,
    failedCount,
    adoptionPercent:
      devicesList.length > 0 ? Math.round((onLatestCount / devicesList.length) * 100) : 100,
    errorCount,
    locations: toRows(countryMap),
    districts: toRows(districtMap),
    areas: toRows(areaMap),
    brands: toRows(deviceBrandMap),
    models: toRows(modelMap),
    osVersions: toRows(osMap),
    appVersions: toRows(versionMap),
    devices: enrichedDevices,
    events: app.events.slice(0, 80),
    failureReports,
    notifications: (app.notifications || []).slice(0, 20),
  };
}

export function updateOtaAppSettings(
  appId: string,
  updates: {
    appName?: string;
    updateMode?: OtaUpdateMode;
    updateKind?: OtaUpdateKind;
    releaseNotes?: string;
    enabledTechModules?: string[];
    capabilities?: AppCapabilitiesConfig;
    brandAd?: BrandAdConfig;
  }
): OtaManagedApp {
  const app = getOtaApp(appId);
  if (!app) {
    throw new Error('Managed app not found.');
  }
  if (updates.appName?.trim()) {
    app.appName = updates.appName.trim().slice(0, 80);
  }
  if (
    updates.updateMode === 'prompt' ||
    updates.updateMode === 'force' ||
    updates.updateMode === 'auto'
  ) {
    app.updateMode = updates.updateMode;
  }
  if (updates.updateKind === 'patch' || updates.updateKind === 'fix_update') {
    app.updateKind = updates.updateKind;
  }
  if (typeof updates.releaseNotes === 'string') {
    app.releaseNotes = updates.releaseNotes.trim().slice(0, 600);
  }
  if (Array.isArray(updates.enabledTechModules)) {
    app.enabledTechModules = updates.enabledTechModules;
  }
  if (updates.capabilities) {
    app.capabilities = updates.capabilities;
  }
  if (updates.brandAd) {
    app.brandAd = updates.brandAd;
  }
  app.updatedAt = new Date().toISOString();
  writeIndexNow();
  return app;
}

export function getGlobalOtaOverview() {
  const allApps = listOtaApps();
  let totalDownloads = 0;
  let totalDevices = 0;
  let active24h = 0;
  let totalErrors = 0;
  const countryTotals = new Map<string, number>();
  const brandTotals = new Map<string, number>();
  const nowMs = Date.now();

  for (const app of allApps) {
    totalDownloads += app.totalDownloads;
    const devs = Object.values(app.devices);
    totalDevices += devs.length;
    totalErrors += app.events.filter(
      (e) => e.type === 'runtime_error' || e.type === 'update_failed'
    ).length;
    for (const d of devs) {
      if (nowMs - new Date(d.lastSeenAt).getTime() <= 24 * 60 * 60 * 1000) {
        active24h += 1;
      }
      countryTotals.set(d.country, (countryTotals.get(d.country) || 0) + 1);
      brandTotals.set(d.deviceBrand, (brandTotals.get(d.deviceBrand) || 0) + 1);
    }
  }

  return {
    managedAppCount: allApps.length,
    totalDownloads,
    totalDevices,
    active24h,
    totalErrors,
    topCountries: [...countryTotals.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name, count]) => ({
        name,
        count,
        percent: totalDevices > 0 ? Math.round((count / totalDevices) * 100) : 0,
      })),
    topBrands: [...brandTotals.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name, count]) => ({
        name,
        count,
        percent: totalDevices > 0 ? Math.round((count / totalDevices) * 100) : 0,
      })),
  };
}

