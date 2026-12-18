export type BrandAdStyle = 'corner' | 'wide' | 'banner' | 'mini_logo';
export type BrandAdPreset =
  | 'obsidian_pill'
  | 'neon_cyan'
  | 'gold_ribbon'
  | 'emerald_mint'
  | 'violet_chip'
  | 'frosted_light';
export type BrandAdPosition = 'bottom-right' | 'bottom-left';
export type BrandAdCorner = 'pill' | 'rounded' | 'soft';

export interface AdPresetSpec {
  id: BrandAdPreset;
  num: number;
  name: string;
  shortTag: string;
  bgCss: string;
  bgSvg: string;
  borderCss: string;
  borderSvg: string;
  textColor: string;
  accent1: string;
  accent2: string;
  closeBgCss: string;
  closeColor: string;
}

export interface AppCapabilitiesConfig {
  mic: boolean;
  camera: boolean;
  files: boolean;
  screen: boolean;
  floating: boolean;
  background: boolean;
  location: boolean;
  notifications: boolean;
}

export type CapabilityKey = keyof AppCapabilitiesConfig;

export interface CapabilityItem {
  key: CapabilityKey;
  icon: string;
  label: string;
  shortLabel: string;
}

export interface BrandAdSettings {
  enabled: boolean;
  url: string;
  label: string;
  style: BrandAdStyle;
  preset: BrandAdPreset;
  position: BrandAdPosition;
  corner: BrandAdCorner;
  logoText: string;
  logoDataUrl: string;
}

export interface SiteAnalysisSummary {
  title: string;
  description: string;
  headings: string[];
  themeColor: string;
  textExcerpt: string;
  fileCount: number;
  detectedFeatures: string[];
  detectedPalette: string[];
}

export interface PreviewAppEntry {
  id: string;
  label: string;
  filename: string;
  previewHtml: string;
}

export interface LoadedProjectSource {
  kind: 'file' | 'website';
  filename: string;
  base64: string;
  uploadId?: string;
  sourceSizeBytes?: number;
  websiteUrl?: string;
  websiteMode?: 'embed' | 'redirect';
  renderInlineHtml?: boolean;
  githubWarning?: string;
  previewHtml: string;
  previewEntries?: PreviewAppEntry[];
  activeEntryIndex?: number;
  fileCount: number;
  entryFiles: string[];
  summary: SiteAnalysisSummary;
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

export interface BuildHistoryRow {
  buildId: string;
  appName: string;
  sourceFilename: string;
  apkSize: number;
  sourceSize?: number;
  logoSource: string;
  origin?: string;
  createdAt: string;
}

export interface ServerHardeningMetrics {
  startedAt: string;
  uptimeSeconds: number;
  rssMb: number;
  heapUsedMb: number;
  heapTotalMb: number;
  totalRequests: number;
  rateLimitBlocked: number;
  verifiedReleasesSigned: number;
  fixUpdatesPublished: number;
  studioFixUpdatesPushed: number;
  releasesPurged?: number;
  unauthorizedBlocked?: number;
  appTokensVerified?: number;
  lastBlockedAt: string | null;
  shieldGrade: string;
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

export type TechModuleCategory = 'security' | 'runtime' | 'network' | 'storage';

export interface TechModuleSpec {
  id: string;
  name: string;
  category: TechModuleCategory;
  version: string;
  description: string;
  builtin: boolean;
  enabled: boolean;
  requiresNativeShell: boolean;
  updatedAt: string;
  scriptBody?: string;
}

export interface ServerOverviewMetrics {
  uptimeSeconds: number;
  nodeVersion: string;
  totalApksBuilt: number;
  totalBotUsers: number;
  managedAppCount: number;
  totalDownloads: number;
  totalDevices: number;
  active24h: number;
  totalErrors: number;
  topCountries: AnalyticsBreakdownRow[];
  topBrands: AnalyticsBreakdownRow[];
  hardening?: ServerHardeningMetrics;
  studioRelease?: StudioSelfReleaseConfig;
  techModulesCount?: number;
  enabledTechModulesCount?: number;
}

export interface LoadBuildResponse {
  buildId: string;
  appName: string;
  filename: string;
  sourceBase64: string;
  iconBase64: string;
  iconFilename: string;
  previewHtml: string;
  fileCount: number;
  entryFiles: string[];
  summary: SiteAnalysisSummary;
  capabilities: AppCapabilitiesConfig;
}

export interface ApkInspectionResult {
  archiveFormat: string;
  outputMode: string;
  decisionReason: string;
  manifest: {
    packageName: string;
    appLabel: string;
    versionName: string;
    versionCode: string;
    minSdk: string;
    targetSdk: string;
    launcherActivity: string;
    debuggable: boolean;
    usesCleartextTraffic: boolean | null;
    permissions: Array<{ name: string; shortName: string; risk: string }>;
  };
  frameworkStack: string[];
  signingInfo: {
    hasV1Signature: boolean;
    hasV2OrV3Block: boolean;
    certSha256?: string;
  };
  assetStats: {
    totalFiles: number;
    htmlFiles: string[];
    jsFiles: string[];
    cssFiles: string[];
    imageFiles: string[];
  };
  endpoints: {
    urls: string[];
    domains: string[];
  };
  reportText: string;
}

export type OtaUpdateMode = 'prompt' | 'force' | 'auto';
export type OtaUpdateKind = 'patch' | 'fix_update';

export interface ManagedAppPostStats {
  installedDevices: number;
  updatedDevices: number;
  oldVersionDevices: number;
  legacyModelDevices: number;
  verifiedDevices: number;
  failedDevices: number;
  errorCount: number;
  adoptionPercent: number;
  topCountries: AnalyticsBreakdownRow[];
  topDistricts: AnalyticsBreakdownRow[];
  topAreas: AnalyticsBreakdownRow[];
  topModels: AnalyticsBreakdownRow[];
  notificationsSent: number;
}

export interface ManagedAppSummary {
  appId: string;
  appName: string;
  packageName: string;
  currentVersionCode: number;
  currentVersionName: string;
  updateMode: OtaUpdateMode;
  updateKind?: OtaUpdateKind;
  minSupportedVersionCode?: number;
  requiresApkReinstall?: boolean;
  purgeOldCache?: boolean;
  bundleSha256?: string;
  enabledTechModules?: string[];
  releaseNotes: string;
  sourceFilename: string;
  totalDownloads: number;
  uniqueDevices: number;
  hasApk: boolean;
  updatedAt: string;
  createdAt: string;
  postStats?: ManagedAppPostStats;
}

export interface AnalyticsBreakdownRow {
  name: string;
  count: number;
  percent: number;
}

export interface OtaDeviceRow {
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
  daysActive: number;
  isOnLatest: boolean;
  isLegacyModel: boolean;
  checkinsCount: number;
  verificationStatus?: 'verified' | 'failed' | 'pending';
  failedStage?: string;
  failedDetail?: string;
  lastVerifiedAt?: string;
}

export interface OtaEventRow {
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

export interface OtaPushNotificationRow {
  id: string;
  title: string;
  body: string;
  actionUrl?: string;
  priority?: 'normal' | 'urgent';
  targetVersionCode?: number;
  createdAt: string;
  deliveredCount: number;
}

export interface OtaReleaseRow {
  releaseId: string;
  versionCode: number;
  versionName: string;
  releaseNotes: string;
  sourceFilename: string;
  codeSizeBytes: number;
  updateMode: OtaUpdateMode;
  updateKind?: OtaUpdateKind;
  bundleSha256?: string;
  releaseSig?: string;
  requiresApkReinstall?: boolean;
  purgeOldCache?: boolean;
  purged?: boolean;
  purgedAt?: string;
  enabledTechModules?: string[];
  createdAt: string;
}

export interface OtaAnalyticsSummary {
  totalDownloads: number;
  uniqueDevices: number;
  active24h: number;
  onLatestCount: number;
  outdatedVersionCount: number;
  legacyModelCount: number;
  verifiedCount: number;
  failedCount: number;
  adoptionPercent: number;
  errorCount: number;
  locations: AnalyticsBreakdownRow[];
  districts: AnalyticsBreakdownRow[];
  areas: AnalyticsBreakdownRow[];
  brands: AnalyticsBreakdownRow[];
  models: AnalyticsBreakdownRow[];
  osVersions: AnalyticsBreakdownRow[];
  appVersions: AnalyticsBreakdownRow[];
  devices: OtaDeviceRow[];
  events: OtaEventRow[];
  failureReports: OtaEventRow[];
  notifications: OtaPushNotificationRow[];
}

export interface ManagedAppDetail {
  app: {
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
    totalDownloads: number;
    hasApk: boolean;
    capabilities?: AppCapabilitiesConfig;
    brandAd?: Partial<BrandAdSettings>;
    createdAt: string;
    updatedAt: string;
  };
  analytics: OtaAnalyticsSummary;
  releases: OtaReleaseRow[];
  editableSource: {
    filename: string;
    isZip: boolean;
    codeText: string;
    previewHtml: string;
    sourceBase64?: string;
  };
}


