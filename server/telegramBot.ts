import { generateAiLogoFromSite } from './aiLogoGenerator.ts';
import {
  checkUserBuildAllowed,
  exportFullStateBackup,
  getAdminStats,
  getAllBuildsPaginated,
  getBuildFullArchive,
  getBuildSourceFile,
  getStudioPolicyConfig,
  isBotAdmin,
  isUserBanned,
  recordCompletedBuild,
  recordUserActivity,
  restoreFullStateBackup,
  setBrandAdCorner,
  setBrandAdPosition,
  setBrandAdPreset,
  setBrandBadgeLabel,
  setBrandBadgeLogoDataUrl,
  setBrandBadgeLogoText,
  setBrandBadgeStyle,
  setBrandBadgeUrl,
  updateBuildRecord,
} from './botStore.ts';
import {
  extractAndAnalyzePackage,
  inspectWebProjectLinks,
  replaceWebProjectLink,
  WebLinkItem,
} from './apkExtractor.ts';
import {
  analyzeProjectCapabilities,
  AppCapabilitiesConfig,
  applySecurityShield,
  BrandAdConfig,
  BrandAdCorner,
  BrandAdPosition,
  BrandAdPreset,
  BrandAdStyle,
  CAPABILITY_ITEMS,
  CapabilityKey,
  extractHtmlSummary,
  formatCapabilitiesSummary,
  getAllEnabledCapabilities,
  getDefaultCapabilities,
} from './securityShield.ts';
import {
  AD_BANNER_PRESETS,
  compressAdLogoPngDataUrl,
  describeAdStyleLabel,
  describeCornerLabel,
  describePositionLabel,
  getDesignerGalleryPngBuffer,
  resolveAdMonogram,
  resolveAdPreset,
} from './adPresetStyles.ts';
import {
  buildWebsiteApkBundle,
  normalizeWebsiteInputUrl,
} from './websiteToApp.ts';
import {
  renderInsideAppPreviewPng,
  renderLaunchPreviewPng,
} from './appPreviewRenderer.ts';

const TELEGRAM_API_BASE = 'https://api.telegram.org';
export const CREATOR_BUILD_API_URL = 'https://app-creator-x.ueu.workers.dev/api/v1/build';

const LINKS = {
  officialWebsite: 'https://vexo-hab.lovable.app/',
  developerUrl: 'https://t.me/PAPA_X_20',
  developerHandle: '@PAPA_X_20',
};

const MAX_HTML_SIZE = 10 * 1024 * 1024;
const MAX_ZIP_SIZE = 10 * 1024 * 1024;
const MAX_ICON_SIZE = 6 * 1024 * 1024;
const MAX_ICON_PIXELS = 4_000_000;
const MAX_TOTAL_BODY = 16_842_752;
const MAX_TOTAL_FILES = MAX_TOTAL_BODY - 64 * 1024;
const MAX_APP_NAME_UTF16 = 80;
const MAX_APP_NAME_UTF8 = 120;

export interface TelegramUser {
  id: number;
  first_name?: string;
  username?: string;
}

export interface TelegramChat {
  id: number;
  type: string;
}

export interface TelegramDocument {
  file_id: string;
  file_name?: string;
  file_size?: number;
  mime_type?: string;
}

export interface TelegramPhotoSize {
  file_id: string;
  width: number;
  height: number;
  file_size?: number;
}

export interface TelegramMessage {
  message_id: number;
  chat: TelegramChat;
  from?: TelegramUser;
  text?: string;
  document?: TelegramDocument;
  photo?: TelegramPhotoSize[];
  caption?: string;
}

export interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  data?: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

type StepState =
  | 'awaiting_app_name'
  | 'awaiting_rename'
  | 'awaiting_website'
  | 'awaiting_icon'
  | 'awaiting_logo_text'
  | 'awaiting_build_ad_url'
  | 'awaiting_build_ad_label'
  | 'awaiting_build_ad_logo'
  | 'ready'
  | 'building'
  | 'awaiting_extract_apk'
  | 'awaiting_webedit_file'
  | 'awaiting_webedit_pick'
  | 'awaiting_webedit_new_url'
  | 'admin_awaiting_app_rename'
  | 'admin_awaiting_app_recode'
  | 'admin_awaiting_app_reicon'
  | 'admin_awaiting_restore';

interface BotSession {
  step: StepState;
  appName?: string;
  html?: { filename: string; bytes: Buffer };
  websiteSource?: { url: string; mode: 'embed' | 'redirect'; siteTitle: string };
  logoText?: string;
  includeAdBanner?: boolean;
  adUrl?: string;
  adLabel?: string;
  adLogoText?: string;
  adLogoDataUrl?: string;
  adStyle?: BrandAdStyle;
  adPreset?: BrandAdPreset;
  adPosition?: BrandAdPosition;
  adCorner?: BrandAdCorner;
  capabilities?: AppCapabilitiesConfig;
  icon?: { filename: string; bytes: Buffer; source: 'Uploaded' | 'AI Generated' };
  pendingAiIcon?: {
    filename: string;
    bytes: Buffer;
    category: string;
    concept: string;
    detectedFeatures: string[];
    logoText?: string;
  };
  webEditFile?: {
    filename: string;
    bytes: Buffer;
    links: WebLinkItem[];
  };
  webEditTargetUrl?: string;
  targetBuildId?: string;
  uiMessageId?: number;
  uiIsPhoto?: boolean;
}

interface ResumableDraft {
  step: StepState;
  appName?: string;
  html?: { filename: string; bytes: Buffer };
  websiteSource?: { url: string; mode: 'embed' | 'redirect'; siteTitle: string };
  logoText?: string;
  includeAdBanner?: boolean;
  adUrl?: string;
  adLabel?: string;
  adLogoText?: string;
  adLogoDataUrl?: string;
  adStyle?: BrandAdStyle;
  adPreset?: BrandAdPreset;
  adPosition?: BrandAdPosition;
  adCorner?: BrandAdCorner;
  capabilities?: AppCapabilitiesConfig;
  icon?: { filename: string; bytes: Buffer; source: 'Uploaded' | 'AI Generated' };
  pendingAiIcon?: {
    filename: string;
    bytes: Buffer;
    category: string;
    concept: string;
    detectedFeatures: string[];
    logoText?: string;
  };
  savedAt: string;
}

const sessions = new Map<number, BotSession>();
const savedDrafts = new Map<number, ResumableDraft>();
const syncedCommandChats = new Set<number>();
const chatUiMessages = new Map<number, number[]>();
const chatDockMessages = new Map<number, number>();

const PUBLIC_BOT_COMMANDS = [
  { command: 'start', description: 'Open Private Studio' },
  { command: 'newapk', description: 'Create APK (Unlimited)' },
  { command: 'resume', description: 'Resume Last Unfinished APK' },
  { command: 'extract', description: 'Extract App Code (HTML + ZIP)' },
  { command: 'editlinks', description: 'Edit Web Links (HTML/ZIP)' },
  { command: 'apps', description: 'Apps & Rebuild Manager' },
  { command: 'backups', description: 'Saved App Code Backups' },
  { command: 'users', description: 'Users & Stats' },
  { command: 'cancel', description: 'Cancel Active Step' },
];

export interface BotRuntimeStatus {
  configured: boolean;
  active: boolean;
  mode: 'polling' | 'webhook' | 'unconfigured';
  botUsername: string | null;
  lastError: string | null;
  lastActivatedAt?: string | null;
}

const runtimeStatus: BotRuntimeStatus = {
  configured: false,
  active: false,
  mode: 'unconfigured',
  botUsername: null,
  lastError: null,
  lastActivatedAt: null,
};

let pollingAbort: AbortController | null = null;
let botStartPromise: Promise<BotRuntimeStatus> | null = null;
const activeAiLogoChats = new Set<number>();
const chatUpdateQueues = new Map<number, Promise<void>>();

function getToken(): string {
  return (process.env.BOT_TOKEN || '').trim();
}

export function getBotStatus(): BotRuntimeStatus {
  const token = getToken();
  return {
    configured: token.includes(':'),
    active: runtimeStatus.active,
    mode: runtimeStatus.mode,
    botUsername: runtimeStatus.botUsername,
    lastError: runtimeStatus.lastError ? 'Bot service check required' : null,
    lastActivatedAt: runtimeStatus.lastActivatedAt || null,
  };
}

function validateHttpUrl(raw: string): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed || trimmed.length > 300 || /\s/.test(trimmed)) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function escapeHtml(value: string): string {
  return (value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function validateAppName(value: string): string | null {
  const trimmed = (value || '').trim();
  if (!trimmed) {
    return 'Please send a non-empty app name.';
  }
  const utf16Units = Buffer.from(trimmed, 'utf16le').length / 2;
  const utf8Bytes = Buffer.byteLength(trimmed, 'utf8');
  if (utf16Units > MAX_APP_NAME_UTF16) {
    return `Name is too long (${utf16Units}/80 UTF-16 units).`;
  }
  if (utf8Bytes > MAX_APP_NAME_UTF8) {
    return `Name is too large (${utf8Bytes}/120 UTF-8 bytes).`;
  }
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code < 32 || (code >= 127 && code <= 159)) {
      return 'The app name cannot contain control characters.';
    }
  }
  return null;
}

function validateIconBuffer(buf: Buffer): { error?: string; mime?: string } {
  if (!buf || buf.length === 0) {
    return { error: 'The icon file is empty.' };
  }

  const isPng =
    buf.length >= 29 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a;

  if (isPng) {
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    const interlace = buf[28];
    if (width === 0 || height === 0 || width * height > MAX_ICON_PIXELS) {
      return { error: 'The icon is too large: maximum is 4 megapixels.' };
    }
    if (interlace !== 0) {
      return { error: 'Interlaced PNG icons are not supported. Please export a regular PNG.' };
    }
    return { mime: 'image/png' };
  }

  const isJpeg = buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8;
  if (isJpeg) {
    let offset = 2;
    while (offset + 8 < buf.length) {
      if (buf[offset] !== 0xff) break;
      const marker = buf[offset + 1];
      if (marker === 0xd9 || marker === 0xda) break;
      if (offset + 3 >= buf.length) break;
      const segLen = buf.readUInt16BE(offset + 2);
      if (segLen < 2) break;
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        if (offset + 8 < buf.length) {
          const height = buf.readUInt16BE(offset + 5);
          const width = buf.readUInt16BE(offset + 7);
          if (width === 0 || height === 0 || width * height > MAX_ICON_PIXELS) {
            return { error: 'The icon is too large: maximum is 4 megapixels.' };
          }
          return { mime: 'image/jpeg' };
        }
      }
      offset += 2 + segLen;
    }
    return { mime: 'image/jpeg' };
  }

  return { error: 'Only PNG and JPEG icons are supported.' };
}

async function tgApi<T = unknown>(method: string, payload?: Record<string, unknown>): Promise<T> {
  const token = getToken();
  if (!token) {
    throw new Error('BOT_TOKEN is not configured');
  }
  const resp = await fetch(`${TELEGRAM_API_BASE}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload ?? {}),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await resp.json()) as { ok: boolean; result?: T; description?: string };
  if (!data.ok) {
    throw new Error(data.description || `Telegram API error (${resp.status})`);
  }
  return data.result as T;
}

async function downloadTelegramFile(fileId: string): Promise<Buffer> {
  const token = getToken();
  const fileInfo = await tgApi<{ file_path?: string }>('getFile', { file_id: fileId });
  if (!fileInfo?.file_path || fileInfo.file_path.includes('..')) {
    throw new Error('Invalid Telegram file path');
  }
  const resp = await fetch(`${TELEGRAM_API_BASE}/file/bot${token}/${fileInfo.file_path}`, {
    signal: AbortSignal.timeout(30_000),
  });
  if (!resp.ok) {
    throw new Error(`Failed to download file (${resp.status})`);
  }
  const arrBuf = await resp.arrayBuffer();
  return Buffer.from(arrBuf);
}

async function sendDocumentBuffer(
  chatId: number,
  filename: string,
  bytes: Buffer,
  caption: string,
  replyMarkup?: unknown,
  mimeType = 'application/vnd.android.package-archive'
): Promise<void> {
  const token = getToken();
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('caption', caption);
  form.append('parse_mode', 'HTML');
  if (replyMarkup) {
    form.append('reply_markup', JSON.stringify(replyMarkup));
  }
  form.append('document', new Blob([new Uint8Array(bytes)], { type: mimeType }), filename);

  const resp = await fetch(`${TELEGRAM_API_BASE}/bot${token}/sendDocument`, {
    method: 'POST',
    body: form,
  });
  const data = (await resp.json()) as { ok: boolean; description?: string };
  if (!data.ok) {
    throw new Error(data.description || 'Failed to send document');
  }
}

async function sendPhotoBuffer(
  chatId: number,
  filename: string,
  bytes: Buffer,
  caption: string,
  replyMarkup?: unknown
): Promise<TelegramMessage> {
  const token = getToken();
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('caption', caption);
  form.append('parse_mode', 'HTML');
  if (replyMarkup) {
    form.append('reply_markup', JSON.stringify(replyMarkup));
  }
  form.append('photo', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), filename);

  const resp = await fetch(`${TELEGRAM_API_BASE}/bot${token}/sendPhoto`, {
    method: 'POST',
    body: form,
  });
  const data = (await resp.json()) as {
    ok: boolean;
    result?: TelegramMessage;
    description?: string;
  };
  if (!data.ok || !data.result) {
    throw new Error(data.description || 'Failed to send AI logo preview');
  }
  return data.result;
}

function saveSessionDraft(chatId: number, session?: BotSession): boolean {
  if (!session) return false;
  const resumableSteps = new Set<StepState>([
    'awaiting_website',
    'awaiting_icon',
    'awaiting_logo_text',
    'awaiting_build_ad_url',
    'awaiting_build_ad_label',
    'awaiting_build_ad_logo',
    'awaiting_rename',
    'ready',
  ]);
  if (!resumableSteps.has(session.step)) return false;
  if (!session.appName && !session.html && !session.icon && !session.pendingAiIcon) {
    return false;
  }

  let resumeStep: StepState = session.step;
  if (session.html && session.icon && session.appName) {
    resumeStep = 'ready';
  } else if (session.html && session.appName) {
    resumeStep = 'awaiting_icon';
  } else if (session.appName) {
    resumeStep = 'awaiting_website';
  }

  savedDrafts.set(chatId, {
    step: resumeStep,
    appName: session.appName,
    html: session.html
      ? { filename: session.html.filename, bytes: Buffer.from(session.html.bytes) }
      : undefined,
    websiteSource: session.websiteSource ? { ...session.websiteSource } : undefined,
    logoText: session.logoText,
    includeAdBanner: session.includeAdBanner,
    adUrl: session.adUrl,
    adLabel: session.adLabel,
    adLogoText: session.adLogoText,
    adLogoDataUrl: session.adLogoDataUrl,
    adStyle: session.adStyle,
    adPreset: session.adPreset,
    adPosition: session.adPosition,
    adCorner: session.adCorner,
    capabilities: session.capabilities ? { ...session.capabilities } : undefined,
    icon: session.icon
      ? {
          filename: session.icon.filename,
          bytes: Buffer.from(session.icon.bytes),
          source: session.icon.source,
        }
      : undefined,
    pendingAiIcon: session.pendingAiIcon
      ? {
          ...session.pendingAiIcon,
          bytes: Buffer.from(session.pendingAiIcon.bytes),
          detectedFeatures: [...session.pendingAiIcon.detectedFeatures],
        }
      : undefined,
    savedAt: new Date().toISOString(),
  });
  return true;
}

function preserveActiveDraft(chatId: number): boolean {
  return saveSessionDraft(chatId, sessions.get(chatId));
}

function getDraftSummaryLabel(chatId: number): string | null {
  const d = savedDrafts.get(chatId);
  if (!d) return null;
  const stage =
    d.html && d.icon && d.appName
      ? 'Ready to Build'
      : d.html && d.appName
        ? 'Logo Step'
        : 'Source Step';
  const name = (d.appName || 'Draft').slice(0, 18);
  return `♻️ RESUME: ${name} (${stage})`;
}

function kbReplyDock() {
  return {
    keyboard: [
      [{ text: '🚀 CREATE NEW APK' }, { text: '♻️ RESUME LAST DRAFT' }],
      [{ text: '🔬 EXTRACT APP CODE' }, { text: '✏️ EDIT WEB LINKS' }],
      [{ text: '📦 APPS & REBUILD' }, { text: '💾 CODE BACKUPS' }],
      [{ text: '👥 USERS & STATS' }, { text: '🌐 WEBSITE' }, { text: '👨‍💻 DEVELOPER' }],
    ],
    resize_keyboard: true,
    one_time_keyboard: true,
    is_persistent: false,
    input_field_placeholder: 'Choose a studio tool below…',
  };
}

function kbMainMenu(chatId?: number) {
  const resumeLabel = typeof chatId === 'number' ? getDraftSummaryLabel(chatId) : null;
  return {
    inline_keyboard: [
      ...(resumeLabel ? [[{ text: resumeLabel, callback_data: 'flow:resume' }]] : []),
      [{ text: '🚀 CREATE NEW APK', callback_data: 'menu:new' }],
      [
        { text: '🔬 EXTRACT APP CODE', callback_data: 'menu:extract' },
        { text: '✏️ EDIT WEB LINKS', callback_data: 'menu:edit_links' },
      ],
      [
        { text: '📦 APPS & REBUILD', callback_data: 'menu:all_apps' },
        { text: '💾 CODE BACKUPS', callback_data: 'menu:code_backups' },
      ],
      [{ text: '👥 USERS & STATS', callback_data: 'menu:users_stats' }],
      [
        { text: '🌐 WEBSITE', url: LINKS.officialWebsite },
        { text: '👨‍💻 DEVELOPER', url: LINKS.developerUrl },
      ],
    ],
  };
}

function kbAfterCancel(chatId: number) {
  const resumeLabel = getDraftSummaryLabel(chatId);
  if (!resumeLabel) {
    return kbMainMenu(chatId);
  }
  return {
    inline_keyboard: [
      [{ text: resumeLabel, callback_data: 'flow:resume' }],
      [{ text: '🚀 CREATE NEW APK', callback_data: 'menu:new' }],
      [{ text: '⬅️ BACK TO MENU', callback_data: 'menu:home' }],
    ],
  };
}

const kbOpenBack = {
  inline_keyboard: [[{ text: '⬅️ BACK TO MENU', callback_data: 'menu:home' }]],
};

const kbBackToReview = {
  inline_keyboard: [
    [{ text: '⬅️ BACK TO REVIEW', callback_data: 'flow:back_review' }],
    [{ text: '✖️ CANCEL', callback_data: 'flow:cancel' }],
  ],
};

const kbCancel = {
  inline_keyboard: [[{ text: '✖️ CANCEL', callback_data: 'flow:cancel' }]],
};

function kbIconFallback(allowAi: boolean) {
  const rows: Array<Array<{ text: string; callback_data: string }>> = [];
  if (allowAi) {
    rows.push([{ text: '🤖 GENERATE WITH AI', callback_data: 'flow:choose_ai_logo' }]);
  }
  rows.push([{ text: '🖼️ UPLOAD FROM GALLERY', callback_data: 'flow:upload_icon_hint' }]);
  rows.push([{ text: '✖️ CANCEL', callback_data: 'flow:cancel' }]);
  return { inline_keyboard: rows };
}

function kbIconSourceChoice(allowAi: boolean) {
  const rows: Array<Array<{ text: string; callback_data: string }>> = [];
  if (allowAi) {
    rows.push([{ text: '🤖 GENERATE WITH AI (PRO STUDIO)', callback_data: 'flow:choose_ai_logo' }]);
  }
  rows.push([{ text: '🖼️ UPLOAD FROM GALLERY', callback_data: 'flow:upload_icon_hint' }]);
  rows.push([{ text: '✖️ CANCEL', callback_data: 'flow:cancel' }]);
  return { inline_keyboard: rows };
}

function kbAiTextChoice(appName: string) {
  const shortName = appName.trim().slice(0, 18) || 'App';
  return {
    inline_keyboard: [
      [{ text: `🏷️ WRITE APP NAME: ${shortName}`, callback_data: 'flow:ai_with_app_name' }],
      [{ text: '🚫 NO TEXT (CLEAN ICON ONLY)', callback_data: 'flow:ai_no_text' }],
      [{ text: '✍️ WRITE CUSTOM NAME / TEXT', callback_data: 'flow:logo_custom_text' }],
      [
        { text: '🖼️ UPLOAD FROM GALLERY', callback_data: 'flow:upload_icon_hint' },
        { text: '✖️ CANCEL', callback_data: 'flow:cancel' },
      ],
    ],
  };
}

const kbAiLogoConfirm = {
  inline_keyboard: [
    [{ text: '✅ USE THIS LOGO & CONTINUE', callback_data: 'flow:use_ai_icon' }],
    [
      { text: '🏷️ USE APP NAME', callback_data: 'flow:logo_app_name' },
      { text: '✍️ CUSTOM TEXT', callback_data: 'flow:logo_custom_text' },
      { text: '🚫 NO TEXT', callback_data: 'flow:ai_no_text' },
    ],
    [
      { text: '🔄 REGENERATE', callback_data: 'flow:ai_icon' },
      { text: '🖼️ GALLERY UPLOAD', callback_data: 'flow:upload_icon_hint' },
    ],
    [{ text: '✖️ CANCEL', callback_data: 'flow:cancel' }],
  ],
};

function kbAdGallery(
  currentPreset: BrandAdPreset,
  currentPos: BrandAdPosition,
  currentCorner: BrandAdCorner,
  currentStyle: BrandAdStyle
) {
  const rows: Array<Array<{ text: string; callback_data: string }>> = [];
  for (let i = 0; i < AD_BANNER_PRESETS.length; i += 2) {
    const pair = AD_BANNER_PRESETS.slice(i, i + 2).map((p) => {
      const check = p.id === currentPreset ? '✅ ' : '';
      return {
        text: `${check}#${p.num} ${p.name}`,
        callback_data: `flow:ad_preset:${p.id}`,
      };
    });
    rows.push(pair);
  }
  rows.push([
    { text: `🪄 ${describeAdStyleLabel(currentStyle)}`, callback_data: 'flow:ad_style' },
    { text: '🖼️ AD LOGO / DV', callback_data: 'flow:ad_logo' },
  ]);
  rows.push([
    { text: `📍 ${describePositionLabel(currentPos)}`, callback_data: 'flow:ad_pos' },
    { text: `⚪ ${describeCornerLabel(currentCorner)}`, callback_data: 'flow:ad_corner' },
  ]);
  rows.push([{ text: '⬅️ BACK TO LIVE APP PREVIEW', callback_data: 'flow:back_review' }]);
  return { inline_keyboard: rows };
}

function kbConfirm(
  allowAi: boolean,
  includeAdBanner: boolean,
  adPreset: BrandAdPreset,
  adPosition: BrandAdPosition,
  adCorner: BrandAdCorner,
  adStyle: BrandAdStyle
) {
  const adBtnText = includeAdBanner
    ? '📣 AD BANNER: ON (TAP TO REMOVE)'
    : '🚫 AD BANNER: OFF (TAP TO ADD AD)';
  const presetSpec = resolveAdPreset(adPreset);

  const rows: Array<Array<{ text: string; callback_data: string }>> = [
    [{ text: '🚀 BUILD PROTECTED APK NOW', callback_data: 'flow:build' }],
    [{ text: '🔐 PERMISSIONS & OVERLAY MODES', callback_data: 'flow:perms' }],
    [{ text: adBtnText, callback_data: 'flow:toggle_ad' }],
  ];

  if (includeAdBanner) {
    rows.push([
      { text: '🔗 AD WEBSITE', callback_data: 'flow:ad_url' },
      { text: '🏷️ AD NAME / TEXT', callback_data: 'flow:ad_label' },
    ]);
    rows.push([
      { text: `🪄 MODE: ${describeAdStyleLabel(adStyle)}`, callback_data: 'flow:ad_style' },
      { text: '🖼️ AD LOGO / DV', callback_data: 'flow:ad_logo' },
    ]);
    rows.push([
      { text: `🎨 AD DESIGNS (#${presetSpec.num} ${presetSpec.name})`, callback_data: 'flow:ad_gallery' },
    ]);
    rows.push([
      { text: `📍 ${describePositionLabel(adPosition)}`, callback_data: 'flow:ad_pos' },
      { text: `⚪ ${describeCornerLabel(adCorner)}`, callback_data: 'flow:ad_corner' },
    ]);
  }

  rows.push(
    allowAi
      ? [
          { text: '✏️ RENAME APP', callback_data: 'flow:rename' },
          { text: '🎨 CHANGE LOGO', callback_data: 'flow:change_logo' },
        ]
      : [
          { text: '✏️ RENAME APP', callback_data: 'flow:rename' },
          { text: '🖼️ CHANGE ICON', callback_data: 'flow:upload_icon_hint' },
        ]
  );
  rows.push([{ text: '✖️ CANCEL', callback_data: 'flow:cancel' }]);

  return { inline_keyboard: rows };
}

function progress(step: number, label: string): string {
  const cells = Array.from({ length: 5 }, (_, i) =>
    i < step ? '✅' : i === step ? '🔵' : '⚪'
  );
  return `<b>Step ${step + 1}/5 — ${label}</b>\n${cells.join('  ')}\n`;
}

async function sendMessage(
  chatId: number,
  text: string,
  replyMarkup?: unknown
): Promise<TelegramMessage> {
  return tgApi<TelegramMessage>('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    reply_markup: replyMarkup,
  });
}

function trackUiMessage(chatId: number, messageId: number): void {
  const existing = chatUiMessages.get(chatId) || [];
  if (!existing.includes(messageId)) {
    existing.push(messageId);
  }
  chatUiMessages.set(chatId, existing);
}

async function deleteBotMessageSafe(chatId: number, messageId: number): Promise<void> {
  await tgApi('deleteMessage', {
    chat_id: chatId,
    message_id: messageId,
  }).catch(() => undefined);
}

async function clearPreviousBotOptions(chatId: number, keepMessageId?: number): Promise<void> {
  const ids = chatUiMessages.get(chatId) || [];
  const toDelete = ids.filter((id) => id !== keepMessageId);
  if (keepMessageId !== undefined) {
    chatUiMessages.set(chatId, [keepMessageId]);
  } else {
    chatUiMessages.delete(chatId);
  }
  if (toDelete.length > 0) {
    await Promise.allSettled(toDelete.map((id) => deleteBotMessageSafe(chatId, id)));
  }
}

async function sendOptionMessage(
  chatId: number,
  text: string,
  replyMarkup?: unknown,
  clearOld = true
): Promise<TelegramMessage> {
  if (clearOld) {
    await clearPreviousBotOptions(chatId);
  }
  const sent = await sendMessage(chatId, text, replyMarkup);
  trackUiMessage(chatId, sent.message_id);
  return sent;
}

async function presentOptionView(
  chatId: number,
  text: string,
  replyMarkup: unknown,
  editMsg?: TelegramMessage
): Promise<TelegramMessage | undefined> {
  if (editMsg && !editMsg.document && !editMsg.photo) {
    await clearPreviousBotOptions(chatId, editMsg.message_id);
    await editUiMessage(chatId, editMsg.message_id, false, text, replyMarkup);
    return editMsg;
  }
  if (editMsg && !editMsg.document && editMsg.photo) {
    trackUiMessage(chatId, editMsg.message_id);
  }
  return sendOptionMessage(chatId, text, replyMarkup, true);
}

async function editUiMessage(
  chatId: number,
  messageId: number,
  isPhoto: boolean,
  text: string,
  replyMarkup?: unknown
): Promise<void> {
  try {
    if (isPhoto) {
      await tgApi('editMessageCaption', {
        chat_id: chatId,
        message_id: messageId,
        caption: text,
        parse_mode: 'HTML',
        reply_markup: replyMarkup,
      });
    } else {
      await tgApi('editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: replyMarkup,
      });
    }
  } catch {
    return;
  }
}

async function syncScopedCommands(chatId: number): Promise<void> {
  if (syncedCommandChats.has(chatId)) return;
  syncedCommandChats.add(chatId);
  await tgApi('setMyCommands', {
    commands: PUBLIC_BOT_COMMANDS,
    scope: { type: 'chat', chat_id: chatId },
  }).catch(() => undefined);
}

async function sendUsersAndStats(chatId: number, editMsg?: TelegramMessage): Promise<void> {
  const stats = getAdminStats();
  const yr = stats.currentYear;
  const lines = stats.recentUsers.slice(0, 15).map((u, idx) => {
    const handle = u.username ? `@${escapeHtml(u.username)}` : escapeHtml(u.firstName || 'User');
    const yrCount = u.buildsByYear?.[yr] || 0;
    return `${idx + 1}. 👤 ${handle} (<code>${u.userId}</code>) — ${yr}: <b>${yrCount}</b> | Total: <b>${u.totalBuilds}</b> APKs`;
  });

  const text =
    '<b>👥 TOTAL USERS &amp; STUDIO STATS</b>\n' +
    '━━━━━━━━━━━━━━━━━━━━━━━━\n' +
    `👥 <b>Total Users:</b> <b>${stats.totalUsers}</b>  |  ⚡ <b>Active Today:</b> <b>${stats.activeToday}</b>\n` +
    `📅 <b>Builds (${yr}):</b> <b>${stats.buildsThisYear}</b>  |  📦 <b>Total APKs Built:</b> <b>${stats.totalApksBuilt}</b>\n` +
    '♾️ <b>Build Limit:</b> Unlimited\n\n' +
    '<b>RECENT USERS</b>\n' +
    (lines.length > 0 ? lines.join('\n') : 'No users recorded yet.');

  const markup = {
    inline_keyboard: [
      [
        { text: '📥 BACKUP JSON', callback_data: 'open:backup' },
        { text: '📤 RESTORE JSON', callback_data: 'open:ask_restore' },
      ],
      [{ text: '⬅️ BACK TO MENU', callback_data: 'menu:home' }],
    ],
  };

  await presentOptionView(chatId, text, markup, editMsg);
}

async function sendHome(chatId: number, intro = true, editMsg?: TelegramMessage): Promise<void> {
  void syncScopedCommands(chatId);
  const stats = getAdminStats();
  const text = intro
    ? '<b>⚡ APK CONVERTER STUDIO — PRIVATE UNLIMITED EDITION</b>\n' +
      '━━━━━━━━━━━━━━━━━━━━━━━━\n' +
      '🌐 Website Link / HTML / ZIP  →  📱 Protected Android APK\n' +
      `♾️ <b>Unlimited Builds</b>  |  👥 <b>Users:</b> ${stats.totalUsers}  |  📦 <b>APKs:</b> ${stats.totalApksBuilt}\n` +
      `👨‍💻 <b>Developer:</b> ${LINKS.developerHandle}\n\n` +
      '• <b>CREATE NEW APK:</b> Convert any HTML/ZIP file or Website URL into a cascade-protected APK with AI logo &amp; optional Ad Banner\n' +
      '• <b>EXTRACT APP CODE:</b> Unpack APK/XAPK/ZIP into Unified HTML + Full Source ZIP\n' +
      '• <b>EDIT WEB LINKS:</b> Update URLs/APIs inside open HTML/ZIP files\n' +
      '• <b>APPS &amp; REBUILD / CODE BACKUPS:</b> View, download &amp; rebuild created app source anytime'
    : '<b>⚡ APK CONVERTER STUDIO — PRIVATE UNLIMITED EDITION</b>\n' +
      '━━━━━━━━━━━━━━━━━━━━━━━━\n' +
      `♾️ <b>Unlimited Builds</b>  |  👥 <b>Users:</b> ${stats.totalUsers}  |  📦 <b>APKs:</b> ${stats.totalApksBuilt}  |  👨‍💻 <b>Dev:</b> ${LINKS.developerHandle}\n\nTap an option below:`;

  if (intro) {
    await clearPreviousBotOptions(chatId);
    const oldDock = chatDockMessages.get(chatId);
    if (oldDock) {
      await deleteBotMessageSafe(chatId, oldDock);
    }
    const dockMsg = await sendMessage(
      chatId,
      '✦ <b>PRIVATE STUDIO READY</b> — Unlimited access unlocked.',
      kbReplyDock()
    );
    chatDockMessages.set(chatId, dockMsg.message_id);
  }
  await presentOptionView(chatId, text, kbMainMenu(chatId), editMsg);
}

async function startFlow(
  chatId: number,
  user?: TelegramUser,
  editMsg?: TelegramMessage
): Promise<void> {
  preserveActiveDraft(chatId);
  const gate = checkUserBuildAllowed(user);
  if (!gate.allowed && gate.reason) {
    await presentOptionView(chatId, gate.reason, kbMainMenu(chatId), editMsg);
    return;
  }

  const text =
    progress(0, 'App Name') +
    '📛 <b>What should your application be called?</b>\n\nSend a name from 1–80 characters.';
  const shown = await presentOptionView(chatId, text, kbCancel, editMsg);
  sessions.set(chatId, {
    step: 'awaiting_app_name',
    uiMessageId: shown?.message_id,
    uiIsPhoto: false,
  });
}

async function resumeBuildDraft(
  chatId: number,
  user?: TelegramUser,
  editMsg?: TelegramMessage
): Promise<void> {
  const draft = savedDrafts.get(chatId);
  if (!draft) {
    await presentOptionView(
      chatId,
      'ℹ️ <b>No unfinished APK draft found</b>\n\nTap <b>🚀 CREATE NEW APK</b> to start a new build.',
      kbMainMenu(chatId),
      editMsg
    );
    return;
  }

  const restored: BotSession = {
    step: draft.step,
    appName: draft.appName,
    html: draft.html
      ? { filename: draft.html.filename, bytes: Buffer.from(draft.html.bytes) }
      : undefined,
    websiteSource: draft.websiteSource ? { ...draft.websiteSource } : undefined,
    logoText: draft.logoText,
    includeAdBanner: draft.includeAdBanner,
    adUrl: draft.adUrl,
    adLabel: draft.adLabel,
    adLogoText: draft.adLogoText,
    adLogoDataUrl: draft.adLogoDataUrl,
    adStyle: draft.adStyle,
    adPreset: draft.adPreset,
    adPosition: draft.adPosition,
    adCorner: draft.adCorner,
    capabilities: draft.capabilities ? { ...draft.capabilities } : undefined,
    icon: draft.icon
      ? {
          filename: draft.icon.filename,
          bytes: Buffer.from(draft.icon.bytes),
          source: draft.icon.source,
        }
      : undefined,
    pendingAiIcon: draft.pendingAiIcon
      ? {
          ...draft.pendingAiIcon,
          bytes: Buffer.from(draft.pendingAiIcon.bytes),
          detectedFeatures: [...draft.pendingAiIcon.detectedFeatures],
        }
      : undefined,
  };
  sessions.set(chatId, restored);

  if (restored.html && restored.icon && restored.appName) {
    await showConfirmation(chatId, user, editMsg);
    return;
  }

  if (restored.pendingAiIcon && restored.html && restored.appName) {
    restored.step = 'awaiting_icon';
    const featuresLine =
      restored.pendingAiIcon.detectedFeatures.length > 0
        ? `\n<b>Detected Code:</b> ${escapeHtml(restored.pendingAiIcon.detectedFeatures.join(' · '))}`
        : '';
    await clearPreviousBotOptions(chatId);
    const previewMsg = await sendPhotoBuffer(
      chatId,
      restored.pendingAiIcon.filename,
      restored.pendingAiIcon.bytes,
      `♻️ <b>DRAFT RESTORED — AI LOGO READY</b>\n\n` +
        `<b>App Name:</b> ${escapeHtml(restored.appName)}\n` +
        `<b>Category:</b> ${escapeHtml(restored.pendingAiIcon.category)}` +
        featuresLine +
        `\n<b>Design:</b> ${escapeHtml(restored.pendingAiIcon.concept)}\n\n` +
        'Use this logo now, customize text, or upload your own icon:',
      kbAiLogoConfirm
    );
    trackUiMessage(chatId, previewMsg.message_id);
    restored.uiMessageId = previewMsg.message_id;
    restored.uiIsPhoto = true;
    return;
  }

  if (restored.html && restored.appName) {
    if (restored.step === 'awaiting_logo_text') {
      await promptAiLogoTextChoice(chatId, restored, user, editMsg);
      return;
    }
    await promptIconSourceChoice(
      chatId,
      restored,
      user,
      `♻️ Restored <b>${escapeHtml(restored.appName)}</b> (<code>${escapeHtml(restored.html.filename)}</code>)`,
      editMsg
    );
    return;
  }

  restored.step = 'awaiting_website';
  const shown = await presentOptionView(
    chatId,
    progress(1, 'Draft Restored · Website / Bundle') +
      `♻️ Restored App Name: <b>${escapeHtml(restored.appName || 'App')}</b>\n\n🌐 <b>Send a Website Link OR Project File</b>\n` +
      '• Paste any Website URL (e.g. <code>https://example.com</code>)\n' +
      '• OR upload an <code>.html</code>, <code>.htm</code>, or <code>.zip</code> file',
    kbCancel,
    editMsg
  );
  restored.uiMessageId = shown?.message_id;
  restored.uiIsPhoto = false;
}

function buildReviewPayload(session: BotSession, user?: TelegramUser) {
  const admin = isBotAdmin(user);
  const policy = getStudioPolicyConfig();
  const allowAi = admin || policy.aiLogoEnabledForUsers;
  const includeAdBanner = session.includeAdBanner !== false;
  const effectiveAdUrl = (session.adUrl || policy.brandBadgeUrl).slice(0, 80);
  const effectiveAdLabel = (session.adLabel || policy.brandBadgeLabel).slice(0, 40);
  const effectiveAdStyle: BrandAdStyle = session.adStyle || policy.brandBadgeStyle;
  const effectiveLogoText = session.adLogoText ?? policy.brandBadgeLogoText;
  const effectiveLogoData = session.adLogoDataUrl ?? policy.brandBadgeLogoDataUrl;
  const effectiveAdPreset: BrandAdPreset = session.adPreset || policy.brandAdPreset;
  const effectiveAdPos: BrandAdPosition = session.adPosition || policy.brandAdPosition;
  const effectiveAdCorner: BrandAdCorner = session.adCorner || policy.brandAdCorner;
  const presetSpec = resolveAdPreset(effectiveAdPreset);
  const monogram = resolveAdMonogram(effectiveLogoText, effectiveAdLabel);
  const logoInfo = effectiveLogoData
    ? '📷 Custom Logo Image'
    : `🔤 Monogram (${escapeHtml(monogram)})`;

  const adSummary = includeAdBanner
    ? `✅ <b>ON (${escapeHtml(describeAdStyleLabel(effectiveAdStyle))} · Draggable + Dismissible)</b>\n` +
      `   ├ <b>Ad Name / Logo:</b> ${escapeHtml(effectiveAdLabel)} · ${logoInfo}\n` +
      `   ├ <b>Ad Website:</b> <code>${escapeHtml(effectiveAdUrl)}</code>\n` +
      `   └ <b>Design:</b> #${presetSpec.num} ${escapeHtml(presetSpec.name)} · ${describePositionLabel(effectiveAdPos)} · ${describeCornerLabel(effectiveAdCorner)}`
    : '🚫 <b>OFF (Clean Ad-Free Build)</b>';

  const projectLine = session.websiteSource
    ? `🌐 <b>Website:</b> <code>${escapeHtml(session.websiteSource.url.slice(0, 110))}</code> (${session.websiteSource.mode === 'redirect' ? 'Direct Launch' : 'Embedded Shell'})`
    : `📄 <b>Project:</b> <code>${escapeHtml(session.html?.filename.slice(0, 60) || '')}</code> (${(session.html?.bytes.length || 0).toLocaleString()} bytes)`;

  const effectiveCaps =
    session.capabilities ||
    (session.html
      ? analyzeProjectCapabilities(session.html.filename, session.html.bytes).capabilities
      : getDefaultCapabilities());
  session.capabilities = effectiveCaps;
  const activePermSummary = formatCapabilitiesSummary(effectiveCaps);

  const rawText =
    progress(3, 'Review & Build') +
    '<b>📋 READY TO COMPILE</b>\n\n' +
    `📛 <b>App Name:</b> ${escapeHtml((session.appName || '').slice(0, 50))}\n` +
    `${projectLine}\n` +
    `🖼️ <b>Icon (${session.icon?.source || 'Uploaded'}):</b> <code>${escapeHtml((session.icon?.filename || '').slice(0, 40))}</code>\n` +
    `🔐 <b>Active Modes:</b> ${escapeHtml(activePermSummary)}\n` +
    `📣 <b>Ad Widget:</b> ${adSummary}\n` +
    '🛡️ <b>Protection:</b> Polymorphic Variant Shield (Non-Searchable URLs &amp; Tamper Lock)\n\n' +
    '👆 <i>Preview above shows Home Icon + Real In-App UI + Draggable Ad.</i> Tap <b>🪄 MODE</b> or <b>🖼️ AD LOGO / DV</b> to customize.';

  return {
    text: rawText,
    markup: kbConfirm(
      allowAi,
      includeAdBanner,
      effectiveAdPreset,
      effectiveAdPos,
      effectiveAdCorner,
      effectiveAdStyle
    ),
  };
}

function kbPermissionsMenu(caps: AppCapabilitiesConfig) {
  const rows: Array<Array<{ text: string; callback_data: string }>> = [];
  for (let i = 0; i < CAPABILITY_ITEMS.length; i += 2) {
    const pair = CAPABILITY_ITEMS.slice(i, i + 2).map((item) => {
      const active = caps[item.key];
      return {
        text: `${active ? '✅' : '⚪'} ${item.icon} ${item.shortLabel}`,
        callback_data: `perm:toggle:${item.key}`,
      };
    });
    rows.push(pair);
  }
  rows.push([
    { text: '⚡ ENABLE ALL MODES', callback_data: 'perm:all' },
    { text: '🤖 AUTO-DETECT CODE', callback_data: 'perm:auto' },
  ]);
  rows.push([{ text: '⬅️ BACK TO LIVE APP PREVIEW', callback_data: 'flow:back_review' }]);
  return { inline_keyboard: rows };
}

async function sendPermissionsMenu(
  chatId: number,
  session: BotSession,
  editMsg?: TelegramMessage
): Promise<void> {
  if (!session.capabilities && session.html) {
    session.capabilities = analyzeProjectCapabilities(
      session.html.filename,
      session.html.bytes
    ).capabilities;
  }
  const caps = session.capabilities || getDefaultCapabilities();
  session.capabilities = caps;
  saveSessionDraft(chatId, session);

  const lines = CAPABILITY_ITEMS.map(
    (item) =>
      `${caps[item.key] ? '✅' : '⚪'} ${item.icon} <b>${item.label}</b> — ${caps[item.key] ? 'ACTIVE' : 'OFF'}`
  ).join('\n');

  const text =
    '<b>🔐 SMART PERMISSIONS &amp; RUNTIME MODES</b>\n' +
    '━━━━━━━━━━━━━━━━━━━━━━━━\n' +
    'Auto-analyzed from your Website/Code &amp; encrypted inside the app shell:\n\n' +
    lines +
    '\n\n<i>Tap any item to toggle it ON/OFF, or tap <b>⚡ ENABLE ALL MODES</b>. Permissions trigger natively on-demand only when used (and remember once granted, with zero floating permission bars):</i>';

  const shown = await presentOptionView(chatId, text, kbPermissionsMenu(caps), editMsg);
  session.uiMessageId = shown?.message_id;
  session.uiIsPhoto = false;
}

async function sendInsideAppPreviewCard(chatId: number, session: BotSession): Promise<void> {
  if (!session.html || !session.appName) return;
  try {
    const summary = extractHtmlSummary(session.html.filename, session.html.bytes);
    const detectedCaps =
      session.capabilities ||
      analyzeProjectCapabilities(session.html.filename, session.html.bytes).capabilities;
    session.capabilities = detectedCaps;
    const pngBytes = renderInsideAppPreviewPng({
      appName: session.appName,
      filename: session.html.filename,
      summary,
      websiteUrl: session.websiteSource?.url,
      websiteMode: session.websiteSource?.mode,
    });
    const sourceBadge = session.websiteSource
      ? `🌐 <code>${escapeHtml(session.websiteSource.url.slice(0, 90))}</code>`
      : `📄 <code>${escapeHtml(session.html.filename.slice(0, 70))}</code>`;
    const featLine =
      summary.detectedFeatures.length > 0
        ? `\n🧩 <b>Detected:</b> ${escapeHtml(summary.detectedFeatures.slice(0, 3).join(' · ').slice(0, 120))}`
        : '';
    const permLine = `\n🔐 <b>Auto-Activated:</b> ${escapeHtml(formatCapabilitiesSummary(detectedCaps))}`;
    await sendPhotoBuffer(
      chatId,
      'inside_app_preview.png',
      pngBytes,
      `📱 <b>INSIDE-APP UI PREVIEW (FROM YOUR CODE)</b>\n\n` +
        `📛 <b>App:</b> ${escapeHtml(session.appName.slice(0, 50))}\n` +
        `${sourceBadge}` +
        featLine +
        permLine +
        `\n\n<i>Live preview reflecting your project's actual theme, layout &amp; auto-activated permissions.</i>`
    );
  } catch (err) {
    console.warn('[TelegramBot] Inside-app preview render skipped:', err);
  }
}

async function showConfirmation(
  chatId: number,
  user?: TelegramUser,
  editMsg?: TelegramMessage
): Promise<void> {
  const session = sessions.get(chatId);
  if (!session || !session.html || !session.icon || !session.appName) return;
  session.step = 'ready';
  saveSessionDraft(chatId, session);
  const payload = buildReviewPayload(session, user);

  try {
    const policy = getStudioPolicyConfig();
    const summary = extractHtmlSummary(session.html.filename, session.html.bytes);
    const includeAdBanner = session.includeAdBanner !== false;
    const mockupPng = renderLaunchPreviewPng({
      appName: session.appName,
      filename: session.html.filename,
      iconBytes: session.icon.bytes,
      summary,
      websiteUrl: session.websiteSource?.url,
      websiteMode: session.websiteSource?.mode,
      adBanner: {
        enabled: includeAdBanner,
        label: session.adLabel || policy.brandBadgeLabel,
        url: session.adUrl || policy.brandBadgeUrl,
        style: session.adStyle || policy.brandBadgeStyle,
        preset: session.adPreset || policy.brandAdPreset,
        position: session.adPosition || policy.brandAdPosition,
        corner: session.adCorner || policy.brandAdCorner,
        logoText: session.adLogoText ?? policy.brandBadgeLogoText,
        logoDataUrl: session.adLogoDataUrl ?? policy.brandBadgeLogoDataUrl,
      },
    });
    await clearPreviousBotOptions(chatId);
    const previewMsg = await sendPhotoBuffer(
      chatId,
      'home_and_app_preview.png',
      mockupPng,
      payload.text,
      payload.markup
    );
    trackUiMessage(chatId, previewMsg.message_id);
    session.uiMessageId = previewMsg.message_id;
    session.uiIsPhoto = true;
    return;
  } catch (err) {
    console.warn('[TelegramBot] Launch showcase fallback to text view:', err);
  }

  const shown = await presentOptionView(chatId, payload.text, payload.markup, editMsg);
  session.uiMessageId = shown?.message_id;
  session.uiIsPhoto = false;
}

async function promptIconSourceChoice(
  chatId: number,
  session: BotSession,
  user?: TelegramUser,
  headerNote?: string,
  editMsg?: TelegramMessage
): Promise<void> {
  const admin = isBotAdmin(user);
  const policy = getStudioPolicyConfig();
  const allowAi = admin || policy.aiLogoEnabledForUsers;
  session.step = 'awaiting_icon';
  saveSessionDraft(chatId, session);

  const noteBlock = headerNote ? `${headerNote}\n\n` : '';
  const body = allowAi
    ? progress(2, 'Choose App Icon') +
      noteBlock +
      '🖼️ <b>How would you like to set your App Logo?</b>\n\n' +
      '• <b>🤖 Generate With AI</b> — Analyze your app/site and craft a flagship 1024×1024 logo\n' +
      '• <b>🖼️ Upload From Gallery</b> — Send your own PNG/JPEG icon directly\n\n' +
      '<i>Choose an option below, or send a photo from your Gallery right now:</i>'
    : progress(2, 'App Icon') +
      noteBlock +
      '🖼️ <b>Upload your app icon from Gallery</b> (PNG or JPEG image/file, max 6 MiB):';

  const shown = editMsg
    ? await presentOptionView(chatId, body, kbIconSourceChoice(allowAi), editMsg)
    : await sendOptionMessage(chatId, body, kbIconSourceChoice(allowAi));
  session.uiMessageId = shown?.message_id;
  session.uiIsPhoto = false;
}

async function promptAiLogoTextChoice(
  chatId: number,
  session: BotSession,
  user?: TelegramUser,
  editMsg?: TelegramMessage
): Promise<void> {
  const admin = isBotAdmin(user);
  const policy = getStudioPolicyConfig();
  if (!admin && !policy.aiLogoEnabledForUsers) {
    await promptIconSourceChoice(chatId, session, user, undefined, editMsg);
    return;
  }
  session.step = 'awaiting_logo_text';
  saveSessionDraft(chatId, session);

  const appNameSafe = escapeHtml((session.appName || 'App').slice(0, 40));
  const body =
    progress(2, 'AI Logo Name / Text') +
    '✍️ <b>Should AI write any name or text inside the logo?</b>\n\n' +
    `• Tap <b>🏷️ WRITE APP NAME</b> to feature <code>${appNameSafe}</code>\n` +
    '• Tap <b>🚫 NO TEXT</b> for a clean icon emblem without text\n' +
    '• Or <b>type any custom name/text now</b> (1–22 chars, Bangla/English) to generate immediately!';

  const shown = editMsg
    ? await presentOptionView(chatId, body, kbAiTextChoice(session.appName || 'App'), editMsg)
    : await sendOptionMessage(chatId, body, kbAiTextChoice(session.appName || 'App'));
  session.uiMessageId = shown?.message_id;
  session.uiIsPhoto = false;
}

async function handleGenerateAiLogo(
  chatId: number,
  sourceMsg?: TelegramMessage,
  overrideLogoText?: string,
  user?: TelegramUser
): Promise<void> {
  const session = sessions.get(chatId);
  const admin = isBotAdmin(user);
  if (!session || !session.html || !session.appName) {
    await sendOptionMessage(
      chatId,
      '⚠️ Session expired. Tap <b>🚀 CREATE NEW APK</b> to begin.',
      kbMainMenu()
    );
    return;
  }

  const policy = getStudioPolicyConfig();
  if (!admin && !policy.aiLogoEnabledForUsers) {
    session.step = 'awaiting_icon';
    await sendOptionMessage(
      chatId,
      progress(2, 'Icon Upload') +
        '🖼️ <b>Upload your app icon</b> (PNG or JPEG image, max 6 MiB) to continue building:',
      kbIconFallback(false)
    );
    return;
  }

  if (activeAiLogoChats.has(chatId)) {
    await sendOptionMessage(
      chatId,
      '⏳ <b>AI Logo is already generating…</b>\n\nPlease wait a few seconds for your logo preview, or upload an image directly.',
      kbCancel
    ).catch(() => undefined);
    return;
  }

  activeAiLogoChats.add(chatId);
  try {
    const effectiveLogoText = (
      overrideLogoText !== undefined ? overrideLogoText : session.logoText || ''
    ).trim();

    const statusText =
      progress(2, 'AI Logo Studio') +
      (effectiveLogoText
        ? `✨ <b>Analyzing your project &amp; crafting flagship logo with “${escapeHtml(effectiveLogoText)}”…</b>\n\nDesigning layered emblem, studio lighting &amp; luxury nameplate.`
        : '✨ <b>Analyzing your project &amp; crafting a clean flagship logo…</b>\n\nDesigning layered 1024×1024 studio icon (no text).');

    if (sourceMsg && !sourceMsg.photo && !sourceMsg.document) {
      trackUiMessage(chatId, sourceMsg.message_id);
      await clearPreviousBotOptions(chatId, sourceMsg.message_id).catch(() => undefined);
      await editUiMessage(chatId, sourceMsg.message_id, false, statusText).catch(() => undefined);
    } else {
      if (sourceMsg && !sourceMsg.document) {
        trackUiMessage(chatId, sourceMsg.message_id);
      }
      await sendOptionMessage(chatId, statusText).catch(() => undefined);
    }

    const summary = extractHtmlSummary(session.html.filename, session.html.bytes);
    const result = await generateAiLogoFromSite({
      appName: session.appName,
      filename: session.html.filename,
      summary,
      logoText: effectiveLogoText || undefined,
      websiteUrl: session.websiteSource?.url,
    });

    const iconCheck = validateIconBuffer(result.pngBytes);
    if (iconCheck.error) {
      throw new Error(iconCheck.error);
    }

    const htmlSize = session.html.bytes.length;
    if (htmlSize + result.pngBytes.length > MAX_TOTAL_FILES) {
      throw new Error('Website + generated icon exceed the 16 MiB limit.');
    }

    session.pendingAiIcon = {
      filename: 'ai_logo.png',
      bytes: result.pngBytes,
      category: result.category,
      concept: result.concept,
      detectedFeatures: result.detectedFeatures,
      logoText: effectiveLogoText,
    };
    session.step = 'awaiting_icon';
    saveSessionDraft(chatId, session);

    const featuresLine =
      result.detectedFeatures.length > 0
        ? `\n<b>Detected Code:</b> ${escapeHtml(result.detectedFeatures.join(' · '))}`
        : '';
    const textBadgeLine = effectiveLogoText
      ? `\n<b>Logo Nameplate:</b> <code>${escapeHtml(effectiveLogoText.toUpperCase())}</code>`
      : '';

    await clearPreviousBotOptions(chatId).catch(() => undefined);
    const previewMsg = await sendPhotoBuffer(
      chatId,
      'ai_logo.png',
      result.pngBytes,
      `✨ <b>FLAGSHIP AI LOGO READY</b>\n\n` +
        `<b>Category:</b> ${escapeHtml(result.category)}` +
        featuresLine +
        textBadgeLine +
        `\n<b>Design:</b> ${escapeHtml(result.concept)}\n\n` +
        `Use this logo now, style your App Name or Custom Text inside it, or send your own PNG/JPEG image directly:`,
      kbAiLogoConfirm
    );
    trackUiMessage(chatId, previewMsg.message_id);
    session.uiMessageId = previewMsg.message_id;
    session.uiIsPhoto = true;
    saveSessionDraft(chatId, session);
  } catch (err) {
    console.error('[TelegramBot] AI Logo fallback triggered:', err);
    session.step = 'awaiting_icon';
    saveSessionDraft(chatId, session);
    await sendOptionMessage(
      chatId,
      progress(2, 'Manual Icon Upload') +
        '⚠️ <b>AI Logo limit reached or timed out</b>\n\n' +
        '🖼️ <b>Upload your app icon directly</b> (send a PNG or JPEG file/photo, max 6 MiB) to continue building immediately—or tap <b>RETRY AUTO AI LOGO</b> below.',
      kbIconFallback(true)
    ).catch(() => undefined);
  } finally {
    activeAiLogoChats.delete(chatId);
  }
}

export function buildStealthPackageName(appName: string): string {
  const roots = ['io', 'app', 'dev', 'net', 'tech', 'hub'];
  const root = roots[Math.floor(Math.random() * roots.length)];
  const rawSlug = (appName || 'app')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 8);
  const safeBase = /^[a-z]/.test(rawSlug) ? rawSlug : `x${rawSlug || 'core'}`;
  const rnd = (len: number) => {
    const letters = 'abcdefghijklmnopqrstuvwxyz';
    const alnum = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let out = letters[Math.floor(Math.random() * letters.length)];
    for (let i = 1; i < len; i++) {
      out += alnum[Math.floor(Math.random() * alnum.length)];
    }
    return out;
  };
  return `${root}.${safeBase}${rnd(3)}.${rnd(6)}`;
}

async function runBuildApk(chatId: number, user?: TelegramUser): Promise<void> {
  const session = sessions.get(chatId);
  if (!session || !session.appName || !session.html || !session.icon) return;

  const gate = checkUserBuildAllowed(user);
  if (!gate.allowed && gate.reason) {
    sessions.delete(chatId);
    await sendOptionMessage(chatId, gate.reason, kbMainMenu());
    return;
  }

  session.step = 'building';
  const uiMessageId = session.uiMessageId;
  const uiIsPhoto = Boolean(session.uiIsPhoto);

  const stages: Array<[string, string, number]> = [
    ['Consolidating assets & hiding links', '🛡️', 25],
    ['Applying 3-layer cascade encryption', '🔐', 48],
    ['Binding code-hash integrity & guards', '🧩', 68],
    ['Compiling hardened Android APK', '⚡', 85],
    ['Finalizing verified package', '📦', 95],
  ];
  const frames = ['◐', '◓', '◑', '◒'];
  let stageIdx = 0;
  let stopped = false;

  const animInterval = uiMessageId
    ? setInterval(() => {
        if (stopped) return;
        const [label, icon, percent] = stages[stageIdx % stages.length];
        const filled = Math.max(1, Math.floor(percent / 10));
        const bar = '🟦'.repeat(filled) + '▫️'.repeat(10 - filled);
        const text =
          `<b>${frames[stageIdx % frames.length]} APK CONVERTER STUDIO</b>\n` +
          '━━━━━━━━━━━━━━━━━━\n' +
          '<b>FAST HARDENED BUILD</b>\n\n' +
          `${icon} <b>${label}</b>\n` +
          `${bar} <b>${percent}%</b>\n\n` +
          '⚡ Compiling with 3-layer anti-reverse protection…';
        void editUiMessage(chatId, uiMessageId, uiIsPhoto, text);
        stageIdx += 1;
      }, 900)
    : null;

  try {
    const policy = getStudioPolicyConfig();
    const withAd = session.includeAdBanner !== false;
    const brandAd: BrandAdConfig | undefined = withAd
      ? {
          enabled: true,
          url: session.adUrl || policy.brandBadgeUrl,
          label: session.adLabel || policy.brandBadgeLabel,
          style: session.adStyle || policy.brandBadgeStyle,
          preset: session.adPreset || policy.brandAdPreset,
          position: session.adPosition || policy.brandAdPosition,
          corner: session.adCorner || policy.brandAdCorner,
          logoText: session.adLogoText ?? policy.brandBadgeLogoText,
          logoDataUrl: session.adLogoDataUrl ?? policy.brandBadgeLogoDataUrl,
        }
      : undefined;

    const resolvedCaps =
      session.capabilities ||
      analyzeProjectCapabilities(session.html.filename, session.html.bytes).capabilities;
    const shielded = applySecurityShield(
      session.html.filename,
      session.html.bytes,
      session.appName,
      brandAd,
      true,
      resolvedCaps
    );
    const buildHtmlName = shielded.filename;
    const buildHtmlBytes = shielded.bytes;
    const shieldedCount = shielded.shieldedCount;

    if (buildHtmlBytes.length + session.icon.bytes.length > MAX_TOTAL_FILES) {
      throw new Error(
        'Protected bundle + icon exceed the 16 MiB limit. Please try smaller media files.'
      );
    }

    const stealthPackage = buildStealthPackageName(session.appName);
    const form = new FormData();
    form.append('app_name', session.appName);
    form.append('package_name', stealthPackage);
    const htmlMime = buildHtmlName.toLowerCase().endsWith('.zip')
      ? 'application/zip'
      : 'text/html';
    const iconMime = session.icon.filename.toLowerCase().endsWith('.png')
      ? 'image/png'
      : 'image/jpeg';

    form.append(
      'html',
      new Blob([new Uint8Array(buildHtmlBytes)], { type: htmlMime }),
      buildHtmlName
    );
    form.append(
      'icon',
      new Blob([new Uint8Array(session.icon.bytes)], { type: iconMime }),
      session.icon.filename
    );

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 120_000);
    const resp = await fetch(CREATOR_BUILD_API_URL, {
      method: 'POST',
      body: form,
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    stopped = true;
    if (animInterval) clearInterval(animInterval);

    const contentType = resp.headers.get('content-type') || '';
    if (resp.status === 200 && contentType.includes('application/vnd.android.package-archive')) {
      if (uiMessageId) {
        await editUiMessage(
          chatId,
          uiMessageId,
          uiIsPhoto,
          '<b>✅ BUILD COMPLETE</b>\n\n📦 Delivering your protected APK now…'
        );
      }
      const disp = resp.headers.get('content-disposition') || '';
      const match = /filename=(?:"([^"]+)"|([^;]+))/i.exec(disp);
      let apkName = (match?.[1] || match?.[2] || `${session.appName}.apk`).trim();
      if (!apkName.toLowerCase().endsWith('.apk')) apkName += '.apk';

      const apkBytes = Buffer.from(await resp.arrayBuffer());

      recordCompletedBuild({
        userId: user?.id ?? chatId,
        username: user?.username,
        firstName: user?.first_name,
        appName: session.appName,
        sourceFilename: session.html.filename,
        sourceBytes: session.html.bytes,
        iconFilename: session.icon.filename,
        iconBytes: session.icon.bytes,
        apkSize: apkBytes.length,
        logoSource: session.icon.source,
      });
      savedDrafts.delete(chatId);

      const shieldSummary = `3-Layer Polymorphic Cascade Shield (${shieldedCount} asset(s) scrambled, stealth package ID, anti-hook &amp; tamper lock)`;
      const activePermsSummary = formatCapabilitiesSummary(resolvedCaps);

      await clearPreviousBotOptions(chatId);
      await sendDocumentBuffer(
        chatId,
        apkName,
        apkBytes,
        `🎉 <b>PROTECTED APK READY</b>\n\n` +
          `✅ <code>${escapeHtml(apkName)}</code>\n` +
          `🔐 <b>Active Modes:</b> ${escapeHtml(activePermsSummary)}\n` +
          `📣 <b>Ad Banner:</b> ${withAd ? `✅ ${escapeHtml(brandAd!.label)}` : '🚫 OFF (Clean Ad-Free)'}\n` +
          `🛡️ <b>Security:</b> ${shieldSummary}\n` +
          `👨‍💻 <b>Developer:</b> ${LINKS.developerHandle}`,
        kbMainMenu(chatId)
      );
    } else {
      const statusHelp: Record<number, string> = {
        400: 'Please verify your app name and uploaded files.',
        413: 'The combined files are too large. Please try smaller assets.',
        415: 'Unsupported file format. Send .html, .htm, or .zip with a PNG/JPEG icon.',
        429: 'Build queue is busy. Please wait a minute and retry.',
        500: 'Build could not be completed. Please retry with clean project files.',
      };
      const help = statusHelp[resp.status] || 'Please try again shortly.';
      const errText = `❌ <b>BUILD FAILED</b>\n\n<i>${help}</i>`;
      if (uiMessageId) {
        await editUiMessage(chatId, uiMessageId, uiIsPhoto, errText, kbMainMenu());
      } else {
        await sendOptionMessage(chatId, errText, kbMainMenu());
      }
    }
  } catch (err) {
    stopped = true;
    if (animInterval) clearInterval(animInterval);
    console.error('[TelegramBot] Build error:', err);
    const errText =
      '❌ <b>BUILD SERVICE BUSY</b>\n\nUnable to complete your build right now. Please try again shortly.';
    if (uiMessageId) {
      await editUiMessage(chatId, uiMessageId, uiIsPhoto, errText, kbMainMenu());
    } else {
      await sendOptionMessage(chatId, errText, kbMainMenu());
    }
  } finally {
    stopped = true;
    if (animInterval) clearInterval(animInterval);
    sessions.delete(chatId);
  }
}

async function rebuildExistingApp(
  chatId: number,
  buildId: string,
  edits: {
    newAppName?: string;
    newSource?: { filename: string; bytes: Buffer };
    newIcon?: { filename: string; bytes: Buffer };
  }
): Promise<void> {
  const archive = getBuildFullArchive(buildId);
  if (!archive) {
    await sendOptionMessage(
      chatId,
      `⚠️ Build <code>${escapeHtml(buildId)}</code> archive is unavailable.`,
      kbOpenBack
    );
    return;
  }

  const iconBytes = edits.newIcon?.bytes || archive.iconBytes;
  const iconFilename = edits.newIcon?.filename || archive.record.iconFilename || 'icon.png';
  if (!iconBytes) {
    await sendOptionMessage(
      chatId,
      `⚠️ No saved icon found for legacy build <code>${escapeHtml(archive.record.buildId)}</code>.\nUse <b>🎨 CHANGE ICON &amp; REBUILD</b> first to attach an icon.`,
      kbOpenBack
    );
    return;
  }

  const nextName = edits.newAppName || archive.record.appName;
  const nextSourceName = edits.newSource?.filename || archive.record.sourceFilename;
  const nextSourceBytes = edits.newSource?.bytes || archive.sourceBytes;

  await sendOptionMessage(
    chatId,
    `⚡ Rebuilding <b>${escapeHtml(nextName)}</b> (<code>${escapeHtml(archive.record.buildId)}</code>) with maximum security…`
  );

  try {
    const shielded = applySecurityShield(
      nextSourceName,
      nextSourceBytes,
      nextName,
      undefined,
      true
    );

    const stealthPackage = buildStealthPackageName(nextName);
    const form = new FormData();
    form.append('app_name', nextName);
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
    form.append('icon', new Blob([new Uint8Array(iconBytes)], { type: iconMime }), iconFilename);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 120_000);
    const resp = await fetch(CREATOR_BUILD_API_URL, {
      method: 'POST',
      body: form,
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    const contentType = resp.headers.get('content-type') || '';
    if (resp.status === 200 && contentType.includes('application/vnd.android.package-archive')) {
      const apkBytes = Buffer.from(await resp.arrayBuffer());
      const updated = updateBuildRecord(archive.record.buildId, {
        appName: nextName,
        sourceFilename: nextSourceName,
        sourceBytes: edits.newSource?.bytes,
        iconFilename: edits.newIcon?.filename,
        iconBytes: edits.newIcon?.bytes,
        apkSize: apkBytes.length,
      });

      await clearPreviousBotOptions(chatId);
      const apkName = `${nextName.replace(/[^\w.-]+/g, '_').slice(0, 40) || 'app'}_updated.apk`;
      await sendDocumentBuffer(
        chatId,
        apkName,
        apkBytes,
        `✅ <b>UPDATED APK READY</b>\n\n` +
          `<b>Build ID:</b> <code>${escapeHtml(archive.record.buildId)}</code>\n` +
          `<b>App Name:</b> ${escapeHtml(updated?.appName || nextName)}\n` +
          `<b>Source:</b> <code>${escapeHtml(updated?.sourceFilename || nextSourceName)}</code>`,
        {
          inline_keyboard: [
            [{ text: '📦 MANAGE THIS APP', callback_data: `open:app:${archive.record.buildId}` }],
            [{ text: '💾 CODE BACKUPS', callback_data: 'open:backups:0' }],
            [{ text: '⬅️ BACK TO MENU', callback_data: 'menu:home' }],
          ],
        }
      );
    } else {
      await sendOptionMessage(
        chatId,
        `❌ Rebuild failed (HTTP ${resp.status}). Please verify the source file & icon.`,
        kbOpenBack
      );
    }
  } catch (err) {
    console.error('[TelegramBot] App rebuild failed:', err);
    await sendOptionMessage(
      chatId,
      '❌ Build service unavailable right now. Please try again shortly.',
      kbOpenBack
    );
  }
}

async function sendBuildSourceFile(chatId: number, buildId: string): Promise<void> {
  const found = getBuildSourceFile(buildId);
  if (!found) {
    await sendOptionMessage(
      chatId,
      `⚠️ Source backup for build <code>${escapeHtml(buildId)}</code> is no longer available.`,
      kbOpenBack
    );
    return;
  }
  const { record, bytes } = found;
  const ownerTag = record.username
    ? `@${escapeHtml(record.username)}`
    : escapeHtml(record.firstName || String(record.userId));
  const mime = record.sourceFilename.toLowerCase().endsWith('.zip')
    ? 'application/zip'
    : 'text/html';

  await clearPreviousBotOptions(chatId);
  await sendDocumentBuffer(
    chatId,
    record.sourceFilename,
    bytes,
    `💾 <b>ORIGINAL SOURCE CODE BACKUP</b>\n` +
      `<b>App Name:</b> ${escapeHtml(record.appName)}\n` +
      `<b>Build ID:</b> <code>${escapeHtml(record.buildId)}</code>\n` +
      `<b>Size:</b> ${bytes.length.toLocaleString()} bytes\n` +
      `<b>Built By:</b> ${ownerTag} (<code>${record.userId}</code>)\n` +
      `<b>Date:</b> ${escapeHtml(record.createdAt.slice(0, 16).replace('T', ' '))} UTC`,
    {
      inline_keyboard: [
        [
          { text: '💾 CODE BACKUPS', callback_data: 'open:backups:0' },
          { text: '📦 ALL APPS', callback_data: 'open:builds:0' },
        ],
        [{ text: '⬅️ BACK TO MENU', callback_data: 'menu:home' }],
      ],
    },
    mime
  );
}

async function promptAppExtractor(chatId: number, editMsg?: TelegramMessage): Promise<void> {
  sessions.set(chatId, { step: 'awaiting_extract_apk' });
  await presentOptionView(
    chatId,
    '<b>🔬 EXTRACT APP SOURCE CODE (HTML + ZIP)</b>\n' +
      '━━━━━━━━━━━━━━━━━━━━━━━━\n' +
      'Upload any <code>.apk</code>, <code>.xapk</code>, <code>.apks</code>, <code>.aab</code>, or <code>.zip</code> file (up to <b>20 MB</b>).\n\n' +
      '• <b>Unified HTML:</b> Extracts &amp; merges WebView HTML, CSS, JS, images &amp; JSON into <b>1 standalone HTML</b> (when web assets exist).\n' +
      '• <b>Full Source ZIP:</b> Also delivers a complete <b>.zip</b> with decoded <code>AndroidManifest.xml</code>, DEX classes, resources &amp; assets.',
    kbCancel,
    editMsg
  );
}

async function promptWebLinkEditor(chatId: number, editMsg?: TelegramMessage): Promise<void> {
  sessions.set(chatId, { step: 'awaiting_webedit_file' });
  await presentOptionView(
    chatId,
    '<b>✏️ WEB SOURCE LINK &amp; API EDITOR</b>\n' +
      '━━━━━━━━━━━━━━━━━━━━━━━━\n' +
      'Upload an open <code>.html</code>, <code>.htm</code>, or <code>.zip</code> web project file.\n\n' +
      '• Lists website URLs, Telegram links &amp; API endpoints inside your web code.\n' +
      '• Swap any link with your own URL and download the updated file or build an APK.',
    kbCancel,
    editMsg
  );
}

async function runPackageExtraction(
  chatId: number,
  filename: string,
  bytes: Buffer
): Promise<void> {
  const statusMsg = await sendOptionMessage(
    chatId,
    `🔬 <b>ANALYZING <code>${escapeHtml(filename)}</code>…</b>\n\n⏳ Decoding Manifest, scanning DEX classes, unifying HTML &amp; building full ZIP…`
  );

  try {
    const result = extractAndAnalyzePackage(filename, bytes);
    sessions.delete(chatId);
    chatUiMessages.delete(chatId);

    const navMarkup = {
      inline_keyboard: [
        ...(result.unifiedHtmlOutput
          ? []
          : [[{ text: '💾 OPEN STUDIO CODE BACKUPS', callback_data: 'open:backups:0' }]]),
        [{ text: '🔬 EXTRACT ANOTHER APP', callback_data: 'menu:extract' }],
        [{ text: '⬅️ BACK TO MENU', callback_data: 'menu:home' }],
      ],
    };

    await editUiMessage(chatId, statusMsg.message_id, false, result.telegramSummaryHtml);

    if (result.unifiedHtmlOutput) {
      await sendDocumentBuffer(
        chatId,
        result.unifiedHtmlOutput.filename,
        result.unifiedHtmlOutput.bytes,
        `🌐 <b>1/2 · Runnable App HTML Source Ready</b>\n<code>${escapeHtml(result.unifiedHtmlOutput.filename)}</code>`,
        undefined,
        'text/html'
      );
    }

    await sendDocumentBuffer(
      chatId,
      result.zipOutput.filename,
      result.zipOutput.bytes,
      result.unifiedHtmlOutput
        ? `📦 <b>2/2 · Complete Decoded Source &amp; Info Archive</b>\n<code>${escapeHtml(result.zipOutput.filename)}</code>`
        : `📦 <b>Complete Decoded Source (Dalvik, Layouts &amp; Info) Archive</b>\n<code>${escapeHtml(result.zipOutput.filename)}</code>`,
      navMarkup,
      'application/zip'
    );
  } catch (err) {
    console.error('[TelegramBot] Package extraction failed:', err);
    sessions.delete(chatId);
    await editUiMessage(
      chatId,
      statusMsg.message_id,
      false,
      '❌ <b>EXTRACTION FAILED</b>\n\nUnable to unpack this file. Make sure it is a valid APK, XAPK, AAB, or ZIP archive under 20 MB.',
      kbMainMenu()
    );
  }
}

async function sendAllBuildsPage(
  chatId: number,
  page: number,
  editMsg?: TelegramMessage
): Promise<void> {
  const pageSize = 7;
  const safePage = Math.max(0, page);
  const { total, items } = getAllBuildsPaginated(safePage * pageSize, pageSize);

  if (total === 0) {
    const emptyText =
      '<b>📦 APPS &amp; REBUILD MANAGER</b>\n\nNo completed APK builds recorded yet. Tap <b>🚀 CREATE NEW APK</b> to build one!';
    const emptyMarkup = {
      inline_keyboard: [
        [{ text: '🚀 CREATE NEW APK', callback_data: 'menu:new' }],
        [{ text: '⬅️ BACK TO MENU', callback_data: 'menu:home' }],
      ],
    };
    await presentOptionView(chatId, emptyText, emptyMarkup, editMsg);
    return;
  }

  const lines = items.map((b, idx) => {
    const owner = b.username ? `@${escapeHtml(b.username)}` : `<code>${b.userId}</code>`;
    return `${safePage * pageSize + idx + 1}. 📱 <b>${escapeHtml(b.appName)}</b> (${b.year}) — ${owner} — <code>${escapeHtml(b.sourceFilename)}</code>`;
  });

  const buttons: Array<Array<{ text: string; callback_data: string }>> = items.map((b) => [
    {
      text: `📱 ${b.appName.slice(0, 22)} · EDIT / CODE (${b.buildId})`,
      callback_data: `open:app:${b.buildId}`,
    },
  ]);

  const navRow: Array<{ text: string; callback_data: string }> = [];
  if (safePage > 0) {
    navRow.push({ text: '⬅️ PREV', callback_data: `open:builds:${safePage - 1}` });
  }
  if ((safePage + 1) * pageSize < total) {
    navRow.push({ text: 'NEXT ➡️', callback_data: `open:builds:${safePage + 1}` });
  }
  if (navRow.length > 0) buttons.push(navRow);
  buttons.push([
    { text: '💾 CODE BACKUPS', callback_data: 'open:backups:0' },
    { text: '⬅️ BACK TO MENU', callback_data: 'menu:home' },
  ]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const text =
    `<b>📦 APPS &amp; REBUILD MANAGER (Page ${safePage + 1}/${totalPages} · ${total} Apps)</b>\n` +
    '━━━━━━━━━━━━━━━━━━━━━━━━\n' +
    lines.join('\n') +
    '\n\n<i>Tap any app below to download source, rename, update code/icon, or rebuild APK:</i>';

  await presentOptionView(chatId, text, { inline_keyboard: buttons }, editMsg);
}

async function sendCodeBackupsPage(
  chatId: number,
  page: number,
  editMsg?: TelegramMessage
): Promise<void> {
  const pageSize = 7;
  const safePage = Math.max(0, page);
  const { total, items } = getAllBuildsPaginated(safePage * pageSize, pageSize);

  if (total === 0) {
    const emptyText =
      '<b>💾 STUDIO APP CODE BACKUPS</b>\n' +
      '━━━━━━━━━━━━━━━━━━━━━━━━\n' +
      'No app source backups saved yet.\nEvery app created in this studio automatically backs up its original <code>.html</code> / <code>.zip</code> code here.';
    const emptyMarkup = {
      inline_keyboard: [
        [{ text: '🚀 CREATE NEW APK', callback_data: 'menu:new' }],
        [{ text: '⬅️ BACK TO MENU', callback_data: 'menu:home' }],
      ],
    };
    await presentOptionView(chatId, emptyText, emptyMarkup, editMsg);
    return;
  }

  const lines = items.map((b, idx) => {
    const dateStr = escapeHtml(b.createdAt.slice(0, 10));
    const sizeKb = Math.max(1, Math.round(b.sourceSize / 1024));
    return `${safePage * pageSize + idx + 1}. 💾 <b>${escapeHtml(b.appName)}</b> — <code>${escapeHtml(b.sourceFilename)}</code> (${sizeKb} KB · ${dateStr})`;
  });

  const buttons: Array<Array<{ text: string; callback_data: string }>> = items.map((b) => [
    {
      text: `📥 ${b.appName.slice(0, 18)} (${b.sourceFilename.slice(0, 16)})`,
      callback_data: `open:getcode:${b.buildId}`,
    },
  ]);

  const navRow: Array<{ text: string; callback_data: string }> = [];
  if (safePage > 0) {
    navRow.push({ text: '⬅️ PREV', callback_data: `open:backups:${safePage - 1}` });
  }
  if ((safePage + 1) * pageSize < total) {
    navRow.push({ text: 'NEXT ➡️', callback_data: `open:backups:${safePage + 1}` });
  }
  if (navRow.length > 0) buttons.push(navRow);
  buttons.push([
    { text: '📥 BACKUP ALL JSON', callback_data: 'open:backup' },
    { text: '⬅️ BACK TO MENU', callback_data: 'menu:home' },
  ]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const text =
    `<b>💾 STUDIO APP CODE BACKUPS (Page ${safePage + 1}/${totalPages} · ${total} Apps)</b>\n` +
    '━━━━━━━━━━━━━━━━━━━━━━━━\n' +
    lines.join('\n') +
    '\n\n<i>Tap any app below to view &amp; download its backed-up original source code:</i>';

  await presentOptionView(chatId, text, { inline_keyboard: buttons }, editMsg);
}

async function sendAppManager(
  chatId: number,
  buildId: string,
  editMsg?: TelegramMessage
): Promise<void> {
  const archive = getBuildFullArchive(buildId);
  if (!archive) {
    const errText = `⚠️ Build <code>${escapeHtml(buildId)}</code> is no longer in the archive.`;
    await presentOptionView(chatId, errText, kbOpenBack, editMsg);
    return;
  }

  const r = archive.record;
  const ownerTag = r.username
    ? `@${escapeHtml(r.username)}`
    : escapeHtml(r.firstName || String(r.userId));
  const updatedLine = r.updatedAt
    ? `\n<b>Updated:</b> ${escapeHtml(r.updatedAt.slice(0, 16).replace('T', ' '))} UTC`
    : '';

  const text =
    '<b>📦 APP INSPECTOR &amp; REBUILDER</b>\n' +
    '━━━━━━━━━━━━━━━━━━━━━━━━\n' +
    `<b>App Name:</b> ${escapeHtml(r.appName)}\n` +
    `<b>Build ID:</b> <code>${escapeHtml(r.buildId)}</code>\n` +
    `<b>Built By:</b> ${ownerTag} (<code>${r.userId}</code>)\n` +
    `<b>Source File:</b> <code>${escapeHtml(r.sourceFilename)}</code> (${r.sourceSize.toLocaleString()} bytes)\n` +
    `<b>Icon Saved:</b> ${archive.iconBytes ? `✅ ${escapeHtml(r.iconFilename || 'icon.png')} (${r.logoSource})` : '⚠️ Legacy build (upload icon to rebuild)'}\n` +
    `<b>APK Size:</b> ${r.apkSize.toLocaleString()} bytes\n` +
    `<b>Created:</b> ${escapeHtml(r.createdAt.slice(0, 16).replace('T', ' '))} UTC` +
    updatedLine;

  const markup = {
    inline_keyboard: [
      [{ text: '📥 DOWNLOAD SOURCE CODE', callback_data: `open:getcode:${r.buildId}` }],
      [
        { text: '✏️ RENAME & REBUILD APK', callback_data: `open:app_rename:${r.buildId}` },
        { text: '🧬 UPDATE CODE & REBUILD', callback_data: `open:app_recode:${r.buildId}` },
      ],
      [{ text: '🎨 CHANGE ICON & REBUILD', callback_data: `open:app_reicon:${r.buildId}` }],
      [
        { text: '⬅️ ALL APPS', callback_data: 'open:builds:0' },
        { text: '⬅️ MAIN MENU', callback_data: 'menu:home' },
      ],
    ],
  };

  await presentOptionView(chatId, text, markup, editMsg);
}

async function handleReplyKeyboardCommand(
  chatId: number,
  text: string,
  user?: TelegramUser
): Promise<boolean> {
  if (
    text === '🚀 CREATE NEW APK' ||
    text === '🚀 ━━━ CREATE NEW APPLICATION ━━━ 🚀' ||
    text === '🚀 CREATE APK' ||
    text === '🚀 Create APK'
  ) {
    await startFlow(chatId, user);
    return true;
  }
  if (text === '♻️ RESUME LAST DRAFT' || text === '♻️ RESUME DRAFT') {
    await resumeBuildDraft(chatId, user);
    return true;
  }
  if (text === '🔬 EXTRACT APP CODE' || text === '🔬 APP INSPECTOR') {
    preserveActiveDraft(chatId);
    await promptAppExtractor(chatId);
    return true;
  }
  if (text === '✏️ EDIT WEB LINKS') {
    preserveActiveDraft(chatId);
    await promptWebLinkEditor(chatId);
    return true;
  }
  if (text === '📦 APPS & REBUILD' || text === '📦 MY APPS') {
    preserveActiveDraft(chatId);
    await sendAllBuildsPage(chatId, 0);
    return true;
  }
  if (text === '💾 CODE BACKUPS' || text === '💾 BACKUPS') {
    preserveActiveDraft(chatId);
    await sendCodeBackupsPage(chatId, 0);
    return true;
  }
  if (text === '👥 USERS & STATS') {
    preserveActiveDraft(chatId);
    await sendUsersAndStats(chatId);
    return true;
  }
  if (text === '🌐 WEBSITE' || text === '🌐 Official Website' || text === '🌐 Website') {
    await sendOptionMessage(
      chatId,
      `🌐 <b>OFFICIAL WEBSITE</b>\n\nVisit our portal:\n${LINKS.officialWebsite}`,
      {
        inline_keyboard: [
          [{ text: '🌐 OPEN WEBSITE', url: LINKS.officialWebsite }],
          [{ text: '⬅️ BACK TO MENU', callback_data: 'menu:home' }],
        ],
      }
    );
    return true;
  }
  if (text === '👨‍💻 DEVELOPER' || text === '👨‍💻 Developer') {
    await sendOptionMessage(
      chatId,
      `👨‍💻 <b>DEVELOPER ID</b>\n\nDirect Telegram: ${LINKS.developerHandle}`,
      {
        inline_keyboard: [
          [{ text: `👨‍💻 MESSAGE ${LINKS.developerHandle}`, url: LINKS.developerUrl }],
          [{ text: '⬅️ BACK TO MENU', callback_data: 'menu:home' }],
        ],
      }
    );
    return true;
  }
  return false;
}

async function processUploadedIconMessage(
  chatId: number,
  message: TelegramMessage,
  session: BotSession,
  user?: TelegramUser
): Promise<void> {
  const admin = isBotAdmin(user);
  const policy = getStudioPolicyConfig();
  const allowAi = admin || policy.aiLogoEnabledForUsers;

  let filename = 'icon.jpg';
  let fileId: string | undefined;

  if (message.document) {
    const doc = message.document;
    filename = doc.file_name || 'icon.png';
    const ext = filename.includes('.') ? filename.split('.').pop()!.toLowerCase() : '';
    if (!['png', 'jpg', 'jpeg'].includes(ext)) {
      await sendOptionMessage(
        chatId,
        progress(2, 'Icon') + '⚠️ <b>Unsupported icon</b>\n\nSend a PNG or JPEG image:',
        kbIconFallback(allowAi)
      );
      return;
    }
    if (doc.file_size && doc.file_size > MAX_ICON_SIZE) {
      await sendOptionMessage(
        chatId,
        progress(2, 'Icon') + '⚠️ <b>Icon is too large</b>\n\nMaximum size is 6 MiB:',
        kbIconFallback(allowAi)
      );
      return;
    }
    fileId = doc.file_id;
  } else if (message.photo && message.photo.length > 0) {
    fileId = message.photo[message.photo.length - 1].file_id;
  }

  if (!fileId) return;

  try {
    const content = await downloadTelegramFile(fileId);
    if (content.length > MAX_ICON_SIZE) {
      await sendOptionMessage(
        chatId,
        progress(2, 'Icon') + '⚠️ <b>Icon is too large</b>\n\nMaximum size is 6 MiB:',
        kbIconFallback(allowAi)
      );
      return;
    }
    const iconCheck = validateIconBuffer(content);
    if (iconCheck.error) {
      await sendOptionMessage(
        chatId,
        progress(2, 'Icon') + `⚠️ <b>Invalid icon</b>\n\n${escapeHtml(iconCheck.error)}`,
        kbIconFallback(allowAi)
      );
      return;
    }
    const htmlSize = session.html?.bytes.length ?? 0;
    if (htmlSize + content.length > MAX_TOTAL_FILES) {
      sessions.delete(chatId);
      await sendOptionMessage(
        chatId,
        '⚠️ <b>Files are too large together</b>\n\nWebsite + icon exceed the limit. Start again with smaller files.',
        kbMainMenu()
      );
      return;
    }
    session.icon = { filename, bytes: content, source: 'Uploaded' };
    session.pendingAiIcon = undefined;
    await showConfirmation(chatId, user);
  } catch {
    await sendOptionMessage(
      chatId,
      progress(2, 'Icon') + '⚠️ <b>Icon download failed</b>\n\nPlease upload the icon again:',
      kbIconFallback(allowAi)
    );
  }
}

async function handleMessage(message: TelegramMessage): Promise<void> {
  const chatId = message.chat.id;
  const user = message.from;
  const admin = isBotAdmin(user);
  recordUserActivity(user);

  if (user && isUserBanned(user.id, user.username)) {
    await sendOptionMessage(
      chatId,
      '🚫 <b>ACCESS RESTRICTED</b>\n\nYour access has been suspended.'
    );
    return;
  }

  const text = (message.text || '').trim();

  if (text.startsWith('/start') || text.startsWith('/menu')) {
    preserveActiveDraft(chatId);
    sessions.delete(chatId);
    await sendHome(chatId, true);
    return;
  }
  if (text.startsWith('/cancel')) {
    const saved = preserveActiveDraft(chatId);
    sessions.delete(chatId);
    await sendOptionMessage(
      chatId,
      saved
        ? '✖️ <b>CANCELLED</b>\n\n💾 Your progress is safely saved. Tap <b>♻️ RESUME</b> anytime to continue from where you left off:'
        : '✖️ <b>CANCELLED</b>\n\nNothing was changed.',
      kbAfterCancel(chatId)
    );
    return;
  }
  if (text.startsWith('/resume')) {
    await resumeBuildDraft(chatId, user);
    return;
  }
  if (text.startsWith('/newapk')) {
    await startFlow(chatId, user);
    return;
  }
  if (text === '/extract' || text.startsWith('/extract ')) {
    await promptAppExtractor(chatId);
    return;
  }
  if (text === '/editlinks' || text.startsWith('/editlinks ')) {
    await promptWebLinkEditor(chatId);
    return;
  }
  if (
    text === '/apps' ||
    text.startsWith('/apps ') ||
    text === '/myapps' ||
    text.startsWith('/myapps ')
  ) {
    await sendAllBuildsPage(chatId, 0);
    return;
  }
  if (text === '/backups' || text.startsWith('/backups ')) {
    await sendCodeBackupsPage(chatId, 0);
    return;
  }
  if (
    text === '/users' ||
    text.startsWith('/users ') ||
    text === '/stats' ||
    text.startsWith('/stats ')
  ) {
    await sendUsersAndStats(chatId);
    return;
  }
  if (text === '/getcode' || text.startsWith('/getcode ')) {
    const buildId = text.slice(8).trim();
    await sendBuildSourceFile(chatId, buildId);
    return;
  }
  if (text.startsWith('/limit') || text.startsWith('/quota')) {
    await sendOptionMessage(
      chatId,
      '♾️ <b>UNLIMITED MODE ACTIVE</b>\n\nThere is no daily build limit in this private studio.',
      kbMainMenu()
    );
    return;
  }

  if (text && (await handleReplyKeyboardCommand(chatId, text, user))) {
    return;
  }

  const session = sessions.get(chatId);
  if (!session) {
    await sendOptionMessage(chatId, 'Choose an option below to get started:', kbMainMenu());
    return;
  }

  if (session.step === 'awaiting_build_ad_url') {
    const validUrl = validateHttpUrl(text);
    if (!validUrl) {
      await sendOptionMessage(
        chatId,
        '⚠️ <b>Invalid URL</b>\n\nSend a valid link starting with <code>https://</code> or <code>http://</code> (no spaces):',
        kbBackToReview
      );
      return;
    }
    session.adUrl = validUrl;
    session.includeAdBanner = true;
    setBrandBadgeUrl(validUrl);
    await showConfirmation(chatId, user);
    return;
  }

  if (session.step === 'awaiting_build_ad_label') {
    const clean = text.replace(/[\x00-\x1f\x7f]/g, '').trim();
    if (!clean || clean.length > 60) {
      await sendOptionMessage(
        chatId,
        '⚠️ <b>Ad Name / Text must be 1–60 characters</b>\n\nSend the Ad Banner text you want to display:',
        kbBackToReview
      );
      return;
    }
    session.adLabel = clean;
    session.includeAdBanner = true;
    setBrandBadgeLabel(clean);
    await showConfirmation(chatId, user);
    return;
  }

  if (session.step === 'awaiting_build_ad_logo') {
    let imgFileId: string | null = null;
    if (message.photo && message.photo.length > 0) {
      imgFileId = message.photo[message.photo.length - 1].file_id;
    } else if (message.document && /^image\//i.test(message.document.mime_type || '')) {
      imgFileId = message.document.file_id;
    }
    if (imgFileId) {
      try {
        const rawImg = await downloadTelegramFile(imgFileId);
        const compressedDataUrl = compressAdLogoPngDataUrl(rawImg);
        session.adLogoDataUrl = compressedDataUrl;
        session.adLogoText = '';
        session.adStyle = 'mini_logo';
        session.includeAdBanner = true;
        setBrandBadgeLogoDataUrl(compressedDataUrl);
        setBrandBadgeLogoText('');
        setBrandBadgeStyle('mini_logo');
        await showConfirmation(chatId, user);
      } catch {
        await sendOptionMessage(
          chatId,
          '⚠️ Please upload a clean <b>PNG or JPEG</b> image for the Ad Logo (or type 1–3 letters like <code>DV</code>):',
          kbBackToReview
        );
      }
      return;
    }
    const cleanMono = text.replace(/[<>&"'\\\s]+/g, '').trim();
    if (!cleanMono || cleanMono.length > 4) {
      await sendOptionMessage(
        chatId,
        '⚠️ Send either:\n• A <b>small Logo Photo</b> (PNG/JPEG), OR\n• <b>1–3 letters</b> like <code>DV</code>, <code>VIP</code>, <code>PRO</code>:',
        kbBackToReview
      );
      return;
    }
    session.adLogoText = Array.from(cleanMono).slice(0, 3).join('').toUpperCase();
    session.adLogoDataUrl = '';
    session.adStyle = 'mini_logo';
    session.includeAdBanner = true;
    setBrandBadgeLogoText(session.adLogoText);
    setBrandBadgeStyle('mini_logo');
    await showConfirmation(chatId, user);
    return;
  }

  if (session.step === 'admin_awaiting_app_rename') {
    const buildId = session.targetBuildId || '';
    const err = validateAppName(text);
    if (err) {
      await sendOptionMessage(
        chatId,
        `⚠️ ${escapeHtml(err)}\n\nSend a valid new App Name:`,
        kbCancel
      );
      return;
    }
    sessions.delete(chatId);
    await rebuildExistingApp(chatId, buildId, { newAppName: text.trim() });
    return;
  }

  if (session.step === 'admin_awaiting_app_recode') {
    const buildId = session.targetBuildId || '';
    let nextFile: { filename: string; bytes: Buffer } | undefined;
    if (message.document) {
      const doc = message.document;
      const filename = doc.file_name || 'index.html';
      const ext = filename.includes('.') ? filename.split('.').pop()!.toLowerCase() : '';
      if (!['html', 'htm', 'zip'].includes(ext)) {
        await sendOptionMessage(
          chatId,
          '⚠️ Send an <code>.html</code>, <code>.htm</code>, or <code>.zip</code> file, raw HTML, or a <b>Website URL</b> (e.g. <code>https://example.com</code>):',
          kbCancel
        );
        return;
      }
      const limit = ext === 'zip' ? MAX_ZIP_SIZE : MAX_HTML_SIZE;
      if (doc.file_size && doc.file_size > limit) {
        await sendOptionMessage(chatId, '⚠️ File exceeds maximum allowed size.', kbCancel);
        return;
      }
      try {
        const bytes = await downloadTelegramFile(doc.file_id);
        nextFile = { filename, bytes };
      } catch {
        await sendOptionMessage(chatId, '⚠️ File download failed. Try uploading again:', kbCancel);
        return;
      }
    } else if (text.trim().startsWith('<')) {
      nextFile = {
        filename: 'index.html',
        bytes: Buffer.from(text, 'utf8'),
      };
    } else if (normalizeWebsiteInputUrl(text)) {
      const existing = getBuildFullArchive(buildId);
      try {
        const bundled = await buildWebsiteApkBundle(text, existing?.record.appName || 'Web App');
        nextFile = { filename: bundled.filename, bytes: bundled.bytes };
      } catch (err) {
        const msgText = err instanceof Error ? err.message : 'Invalid website link.';
        await sendOptionMessage(chatId, `⚠️ ${escapeHtml(msgText)}`, kbCancel);
        return;
      }
    }
    if (!nextFile) {
      await sendOptionMessage(
        chatId,
        '⚠️ Upload an updated <code>.html</code> / <code>.zip</code> file, send a <b>Website URL</b> (<code>https://example.com</code>), or paste HTML starting with <code>&lt;</code>:',
        kbCancel
      );
      return;
    }
    sessions.delete(chatId);
    await rebuildExistingApp(chatId, buildId, { newSource: nextFile });
    return;
  }

  if (session.step === 'admin_awaiting_app_reicon') {
    const buildId = session.targetBuildId || '';
    let fileId: string | undefined;
    let filename = 'icon.png';
    if (message.document) {
      const doc = message.document;
      filename = doc.file_name || 'icon.png';
      const ext = filename.includes('.') ? filename.split('.').pop()!.toLowerCase() : '';
      if (!['png', 'jpg', 'jpeg'].includes(ext)) {
        await sendOptionMessage(chatId, '⚠️ Send a PNG or JPEG icon image:', kbCancel);
        return;
      }
      if (doc.file_size && doc.file_size > MAX_ICON_SIZE) {
        await sendOptionMessage(chatId, '⚠️ Icon exceeds 6 MiB limit.', kbCancel);
        return;
      }
      fileId = doc.file_id;
    } else if (message.photo && message.photo.length > 0) {
      fileId = message.photo[message.photo.length - 1].file_id;
      filename = 'icon.jpg';
    }
    if (!fileId) {
      await sendOptionMessage(chatId, '⚠️ Send a PNG or JPEG icon image:', kbCancel);
      return;
    }
    try {
      const bytes = await downloadTelegramFile(fileId);
      const check = validateIconBuffer(bytes);
      if (check.error) {
        await sendOptionMessage(chatId, `⚠️ ${escapeHtml(check.error)}`, kbCancel);
        return;
      }
      sessions.delete(chatId);
      await rebuildExistingApp(chatId, buildId, { newIcon: { filename, bytes } });
    } catch {
      await sendOptionMessage(chatId, '⚠️ Icon download failed. Please retry:', kbCancel);
    }
    return;
  }

  if (session.step === 'admin_awaiting_restore') {
    let rawJson = text.trim();
    if (message.document) {
      try {
        const buf = await downloadTelegramFile(message.document.file_id);
        rawJson = buf.toString('utf8');
      } catch {
        await sendOptionMessage(chatId, '⚠️ Failed to download JSON backup file. Try again:', kbCancel);
        return;
      }
    }
    if (!rawJson.startsWith('{')) {
      await sendOptionMessage(
        chatId,
        '⚠️ Please upload the <code>.json</code> backup document (or paste valid JSON backup content):',
        kbCancel
      );
      return;
    }
    const res = restoreFullStateBackup(rawJson);
    sessions.delete(chatId);
    await sendOptionMessage(chatId, `${res.ok ? '✅' : '⚠️'} ${escapeHtml(res.message)}`, kbOpenBack);
    return;
  }

  if (session.step === 'awaiting_extract_apk') {
    const doc = message.document;
    if (!doc) {
      await sendOptionMessage(
        chatId,
        '⚠️ Please upload an <code>.apk</code>, <code>.xapk</code>, <code>.apks</code>, <code>.aab</code>, or <code>.zip</code> file as a Document:',
        kbCancel
      );
      return;
    }
    const filename = doc.file_name || 'app.apk';
    const ext = filename.includes('.') ? filename.split('.').pop()!.toLowerCase() : '';
    if (!['apk', 'xapk', 'apks', 'apkm', 'aab', 'zip'].includes(ext)) {
      await sendOptionMessage(
        chatId,
        '⚠️ Unsupported format. Send <code>.apk</code>, <code>.xapk</code>, <code>.apks</code>, <code>.aab</code>, or <code>.zip</code>:',
        kbCancel
      );
      return;
    }
    const MAX_TG_DOWNLOAD = 20 * 1024 * 1024;
    if (doc.file_size && doc.file_size > MAX_TG_DOWNLOAD) {
      await sendOptionMessage(
        chatId,
        '⚠️ <b>File exceeds Telegram Bot 20 MB download limit.</b>\n\nPlease upload a file under 20 MB.',
        kbCancel
      );
      return;
    }
    try {
      const bytes = await downloadTelegramFile(doc.file_id);
      await runPackageExtraction(chatId, filename, bytes);
    } catch {
      await sendOptionMessage(chatId, '⚠️ File download failed. Please upload again:', kbCancel);
    }
    return;
  }

  if (session.step === 'awaiting_webedit_file') {
    const doc = message.document;
    if (!doc) {
      await sendOptionMessage(
        chatId,
        '⚠️ Upload an <code>.html</code>, <code>.htm</code>, or <code>.zip</code> web source file:',
        kbCancel
      );
      return;
    }
    const filename = doc.file_name || 'index.html';
    const ext = filename.includes('.') ? filename.split('.').pop()!.toLowerCase() : '';
    if (!['html', 'htm', 'zip'].includes(ext)) {
      await sendOptionMessage(
        chatId,
        '⚠️ Only open web source files (<code>.html</code>, <code>.htm</code>, <code>.zip</code>) can be edited here. Compiled <code>.apk</code> binaries cannot be patched.',
        kbCancel
      );
      return;
    }
    const limit = ext === 'zip' ? MAX_ZIP_SIZE : MAX_HTML_SIZE;
    if (doc.file_size && doc.file_size > limit) {
      await sendOptionMessage(chatId, '⚠️ File is too large (max 10 MB).', kbCancel);
      return;
    }
    try {
      const bytes = await downloadTelegramFile(doc.file_id);
      const links = inspectWebProjectLinks(filename, bytes);
      if (links.length === 0) {
        sessions.delete(chatId);
        await sendOptionMessage(
          chatId,
          'ℹ️ No external <code>http://</code> or <code>https://</code> links were found inside this web project.',
          kbMainMenu()
        );
        return;
      }
      session.webEditFile = { filename, bytes, links };
      session.step = 'awaiting_webedit_pick';

      const shown = links.slice(0, 12);
      const linkLines = shown.map(
        (l, idx) =>
          `${idx + 1}. <b>[${escapeHtml(l.kind)}]</b> (×${l.occurrences})\n   <code>${escapeHtml(l.url.slice(0, 95))}</code>`
      );
      const pickRows: Array<Array<{ text: string; callback_data: string }>> = [];
      for (let i = 0; i < Math.min(shown.length, 8); i += 2) {
        const row = [{ text: `✏️ Edit #${i + 1}`, callback_data: `webedit:pick:${i}` }];
        if (i + 1 < Math.min(shown.length, 8)) {
          row.push({ text: `✏️ Edit #${i + 2}`, callback_data: `webedit:pick:${i + 1}` });
        }
        pickRows.push(row);
      }
      pickRows.push([{ text: '✖️ CANCEL', callback_data: 'flow:cancel' }]);

      await sendOptionMessage(
        chatId,
        `<b>🔗 FOUND ${links.length} LINK(S) IN <code>${escapeHtml(filename)}</code></b>\n` +
          '━━━━━━━━━━━━━━━━━━━━━━━━\n' +
          linkLines.join('\n') +
          '\n\nTap a button below (or reply with the number <code>1–' +
          shown.length +
          '</code>) to replace that link:',
        { inline_keyboard: pickRows }
      );
    } catch {
      await sendOptionMessage(chatId, '⚠️ Failed to read web file. Please try again:', kbCancel);
    }
    return;
  }

  if (session.step === 'awaiting_webedit_pick' && session.webEditFile) {
    const num = parseInt(text.trim(), 10);
    let chosen: string | undefined;
    if (Number.isFinite(num) && num >= 1 && num <= session.webEditFile.links.length) {
      chosen = session.webEditFile.links[num - 1].url;
    } else if (/^https?:\/\//i.test(text.trim())) {
      chosen = text.trim();
    }
    if (!chosen) {
      await sendOptionMessage(
        chatId,
        `⚠️ Reply with a valid link number (1–${session.webEditFile.links.length}) or tap a button:`,
        kbCancel
      );
      return;
    }
    session.webEditTargetUrl = chosen;
    session.step = 'awaiting_webedit_new_url';
    await sendOptionMessage(
      chatId,
      `✏️ <b>REPLACE LINK</b>\n\n<b>Old:</b> <code>${escapeHtml(chosen)}</code>\n\nSend the new <code>https://</code> link, website, or API URL:`,
      kbCancel
    );
    return;
  }

  if (session.step === 'awaiting_webedit_new_url' && session.webEditFile && session.webEditTargetUrl) {
    try {
      const updated = replaceWebProjectLink(
        session.webEditFile.filename,
        session.webEditFile.bytes,
        session.webEditTargetUrl,
        text.trim()
      );
      session.webEditFile = {
        filename: updated.filename,
        bytes: updated.bytes,
        links: inspectWebProjectLinks(updated.filename, updated.bytes),
      };
      session.html = { filename: updated.filename, bytes: updated.bytes };
      session.step = 'ready';

      await clearPreviousBotOptions(chatId);
      await sendDocumentBuffer(
        chatId,
        updated.filename,
        updated.bytes,
        `✅ <b>WEB CODE UPDATED</b>\n\nReplaced <b>${updated.replacedCount}</b> occurrence(s).\nYou can download the updated file above or build an APK from it directly:`,
        {
          inline_keyboard: [
            [{ text: '🚀 BUILD APK FROM THIS CODE', callback_data: 'webedit:build_now' }],
            [{ text: '✏️ EDIT ANOTHER LINK', callback_data: 'menu:edit_links' }],
            [{ text: '⬅️ BACK TO MENU', callback_data: 'menu:home' }],
          ],
        },
        updated.mime
      );
    } catch (err) {
      const msgText = err instanceof Error ? err.message : 'Invalid URL.';
      await sendOptionMessage(
        chatId,
        `⚠️ ${escapeHtml(msgText)}\n\nSend a valid <code>https://</code> or <code>http://</code> URL:`,
        kbCancel
      );
    }
    return;
  }

  if (session.step === 'awaiting_app_name' || session.step === 'awaiting_rename') {
    const err = validateAppName(text);
    if (err) {
      await sendOptionMessage(
        chatId,
        progress(0, 'App Name') +
          `⚠️ <b>Invalid app name</b>\n\n${escapeHtml(err)}\n\nPlease try again:`,
        kbCancel
      );
      return;
    }
    session.appName = text;
    if (session.step === 'awaiting_rename') {
      await showConfirmation(chatId, user);
      return;
    }
    session.step = 'awaiting_website';
    saveSessionDraft(chatId, session);
    await sendOptionMessage(
      chatId,
      progress(1, 'Website / Bundle') +
        `✅ App Name: <b>${escapeHtml(text)}</b>\n\n🌐 <b>Send a Website Link OR Project File</b>\n` +
        `• Paste any Website URL (e.g. <code>https://example.com</code> or <code>example.com</code>)\n` +
        `• OR upload an <code>.html</code>, <code>.htm</code>, or <code>.zip</code> file`,
      kbCancel
    );
    return;
  }

  if (session.step === 'awaiting_website') {
    const doc = message.document;
    const policy = getStudioPolicyConfig();

    if (!doc) {
      const normalizedUrl = normalizeWebsiteInputUrl(text);
      if (!normalizedUrl) {
        await sendOptionMessage(
          chatId,
          progress(1, 'Website / Bundle') +
            '⚠️ <b>File or Website URL required</b>\n\nSend an <code>.html</code>, <code>.htm</code>, or <code>.zip</code> document, OR paste a valid Website URL (e.g. <code>https://example.com</code>):',
          kbCancel
        );
        return;
      }

      const probeMsg = await sendOptionMessage(
        chatId,
        progress(1, 'Connecting Website') +
          `🌐 <b>Inspecting Website:</b> <code>${escapeHtml(normalizedUrl)}</code>\n\n⏳ Fetching page details &amp; preparing Android APK shell…`
      );

      try {
        const bundled = await buildWebsiteApkBundle(
          normalizedUrl,
          session.appName || 'Web App'
        );
        session.html = { filename: bundled.filename, bytes: bundled.bytes };
        session.websiteSource = {
          url: bundled.finalUrl,
          mode: bundled.mode,
          siteTitle: bundled.siteTitle,
        };
        session.capabilities = bundled.capabilities;
        session.step = 'awaiting_icon';
        saveSessionDraft(chatId, session);

        const modeNote =
          bundled.mode === 'redirect'
            ? '\n⚡ <i>Site forbids framing — configured Direct WebView Launch mode automatically.</i>'
            : '';

        await clearPreviousBotOptions(chatId);
        await sendInsideAppPreviewCard(chatId, session);

        const headerNote =
          `✅ Website linked: <code>${escapeHtml(bundled.finalUrl)}</code>\n` +
          `🏷️ <b>Detected Title:</b> ${escapeHtml(bundled.siteTitle)}\n` +
          `🔐 <b>Auto-Activated:</b> ${escapeHtml(formatCapabilitiesSummary(bundled.capabilities))}` +
          modeNote;
        await promptIconSourceChoice(chatId, session, user, headerNote);
      } catch (err) {
        const msgText = err instanceof Error ? err.message : 'Unable to process this website link.';
        await presentOptionView(
          chatId,
          progress(1, 'Website / Bundle') +
            `⚠️ <b>Website link rejected</b>\n\n${escapeHtml(msgText)}\n\nSend another Website URL or upload an <code>.html</code> / <code>.zip</code> file:`,
          kbCancel,
          probeMsg
        );
      }
      return;
    }

    const filename = doc.file_name || 'index.html';
    const ext = filename.includes('.') ? filename.split('.').pop()!.toLowerCase() : '';
    if (!['html', 'htm', 'zip'].includes(ext)) {
      await sendOptionMessage(
        chatId,
        progress(1, 'Website / Bundle') +
          '⚠️ <b>Unsupported file</b>\n\nSend an <code>.html</code>, <code>.htm</code>, or <code>.zip</code> file, OR paste a Website URL:',
        kbCancel
      );
      return;
    }
    const limit = ext === 'zip' ? MAX_ZIP_SIZE : MAX_HTML_SIZE;
    if (doc.file_size && doc.file_size > limit) {
      await sendOptionMessage(
        chatId,
        progress(1, 'Website / Bundle') +
          `⚠️ <b>File is too large</b>\n\nMaximum for .${ext} is ${limit.toLocaleString()} bytes. Send a smaller file:`,
        kbCancel
      );
      return;
    }
    try {
      const content = await downloadTelegramFile(doc.file_id);
      if (content.length > limit) {
        await sendOptionMessage(
          chatId,
          progress(1, 'Website / Bundle') +
            `⚠️ <b>File is too large</b>\n\nMaximum for .${ext} is ${limit.toLocaleString()} bytes. Send a smaller file:`,
          kbCancel
        );
        return;
      }
      session.websiteSource = undefined;
      session.html = { filename, bytes: content };
      session.capabilities = analyzeProjectCapabilities(filename, content).capabilities;
      session.step = 'awaiting_icon';
      saveSessionDraft(chatId, session);

      await clearPreviousBotOptions(chatId);
      await sendInsideAppPreviewCard(chatId, session);

      await promptIconSourceChoice(
        chatId,
        session,
        user,
        `✅ File received: <code>${escapeHtml(filename)}</code>\n` +
          `🔐 <b>Auto-Activated:</b> ${escapeHtml(formatCapabilitiesSummary(session.capabilities))}`
      );
    } catch {
      await sendOptionMessage(
        chatId,
        progress(1, 'Website / Bundle') +
          '⚠️ <b>File download failed</b>\n\nPlease upload the file again:',
        kbCancel
      );
    }
    return;
  }

  if (session.step === 'awaiting_logo_text') {
    if (message.document || (message.photo && message.photo.length > 0)) {
      await processUploadedIconMessage(chatId, message, session, user);
      return;
    }
    const cleanText = text.trim();
    if (!cleanText || cleanText.length > 22) {
      await sendOptionMessage(
        chatId,
        progress(2, 'AI Logo Name / Text') +
          '⚠️ <b>Send 1–22 characters</b> for the stylish metallic nameplate inside your logo — or tap <b>🚫 NO TEXT</b> below:',
        kbAiTextChoice(session.appName || 'App')
      );
      return;
    }
    session.logoText = cleanText;
    session.step = 'awaiting_icon';
    saveSessionDraft(chatId, session);
    void handleGenerateAiLogo(chatId, undefined, cleanText, user);
    return;
  }

  if (session.step === 'awaiting_icon') {
    if (message.document || (message.photo && message.photo.length > 0)) {
      await processUploadedIconMessage(chatId, message, session, user);
      return;
    }
    const policy = getStudioPolicyConfig();
    await sendOptionMessage(
      chatId,
      progress(2, 'Choose App Icon') +
        '🖼️ Send a PNG or JPEG icon directly from your Gallery, or tap <b>🤖 GENERATE WITH AI</b> below:',
      kbIconSourceChoice(admin || policy.aiLogoEnabledForUsers)
    );
    return;
  }

  await sendOptionMessage(chatId, 'Choose an option below, or use /cancel to reset:', kbMainMenu());
}

async function handleCallbackQuery(call: TelegramCallbackQuery): Promise<void> {
  const data = call.data || '';
  const msg = call.message;
  const user = call.from;
  recordUserActivity(user);

  if (isUserBanned(user.id, user.username)) {
    await tgApi('answerCallbackQuery', {
      callback_query_id: call.id,
      text: 'ACCESS RESTRICTED',
      show_alert: true,
    });
    return;
  }

  if (!msg) {
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    return;
  }
  const chatId = msg.chat.id;
  const isPhoto = Boolean(msg.photo);

  if (data === 'open:builds' || data === 'admin:builds') {
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    await sendAllBuildsPage(chatId, 0, msg);
    return;
  }
  if (data.startsWith('open:builds:') || data.startsWith('admin:builds:')) {
    const prefix = data.startsWith('open:builds:') ? 'open:builds:' : 'admin:builds:';
    const pageNum = Math.max(0, parseInt(data.slice(prefix.length), 10) || 0);
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    await sendAllBuildsPage(chatId, pageNum, msg);
    return;
  }
  if (data === 'menu:code_backups') {
    preserveActiveDraft(chatId);
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    await sendCodeBackupsPage(chatId, 0, msg);
    return;
  }
  if (data.startsWith('open:backups:')) {
    const pageNum = Math.max(0, parseInt(data.slice('open:backups:'.length), 10) || 0);
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    await sendCodeBackupsPage(chatId, pageNum, msg);
    return;
  }
  if (data.startsWith('open:app:') || data.startsWith('admin:app:')) {
    const prefix = data.startsWith('open:app:') ? 'open:app:' : 'admin:app:';
    const buildId = data.slice(prefix.length);
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    await sendAppManager(chatId, buildId, msg);
    return;
  }
  if (data.startsWith('open:app_rename:') || data.startsWith('admin:app_rename:')) {
    const prefix = data.startsWith('open:app_rename:') ? 'open:app_rename:' : 'admin:app_rename:';
    const buildId = data.slice(prefix.length);
    sessions.set(chatId, { step: 'admin_awaiting_app_rename', targetBuildId: buildId });
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    await presentOptionView(
      chatId,
      `✏️ <b>RENAME &amp; REBUILD APP</b> (<code>${escapeHtml(buildId)}</code>)\n\nSend the new App Name (1–80 characters):`,
      kbCancel,
      msg
    );
    return;
  }
  if (data.startsWith('open:app_recode:') || data.startsWith('admin:app_recode:')) {
    const prefix = data.startsWith('open:app_recode:') ? 'open:app_recode:' : 'admin:app_recode:';
    const buildId = data.slice(prefix.length);
    sessions.set(chatId, { step: 'admin_awaiting_app_recode', targetBuildId: buildId });
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    await presentOptionView(
      chatId,
      `🧬 <b>UPDATE CODE &amp; REBUILD APP</b> (<code>${escapeHtml(buildId)}</code>)\n\nSend an updated <code>.html</code>, <code>.htm</code>, or <code>.zip</code> file, paste a <b>Website URL</b> (<code>https://example.com</code>), or paste HTML code directly:`,
      kbCancel,
      msg
    );
    return;
  }
  if (data.startsWith('open:app_reicon:') || data.startsWith('admin:app_reicon:')) {
    const prefix = data.startsWith('open:app_reicon:') ? 'open:app_reicon:' : 'admin:app_reicon:';
    const buildId = data.slice(prefix.length);
    sessions.set(chatId, { step: 'admin_awaiting_app_reicon', targetBuildId: buildId });
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    await presentOptionView(
      chatId,
      `🎨 <b>CHANGE ICON &amp; REBUILD APP</b> (<code>${escapeHtml(buildId)}</code>)\n\nSend a new PNG or JPEG image:`,
      kbCancel,
      msg
    );
    return;
  }
  if (
    data.startsWith('open:getcode:') ||
    data.startsWith('admin:getcode:') ||
    data.startsWith('user:getcode:')
  ) {
    const buildId = data.split(':').slice(2).join(':');
    await tgApi('answerCallbackQuery', {
      callback_query_id: call.id,
      text: 'Sending source file…',
    });
    await sendBuildSourceFile(chatId, buildId);
    return;
  }
  if (data === 'open:ask_restore') {
    sessions.set(chatId, { step: 'admin_awaiting_restore' });
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    await presentOptionView(
      chatId,
      '📤 <b>RESTORE STUDIO FROM JSON BACKUP</b>\n\nUpload your saved <code>apk-studio-backup-*.json</code> file here (or paste the JSON) to restore users, builds &amp; settings:',
      kbCancel,
      msg
    );
    return;
  }
  if (data === 'open:backup') {
    await tgApi('answerCallbackQuery', {
      callback_query_id: call.id,
      text: 'Generating full backup JSON…',
    });
    const buf = exportFullStateBackup();
    const dateStr = new Date().toISOString().slice(0, 10);
    await clearPreviousBotOptions(chatId);
    await sendDocumentBuffer(
      chatId,
      `apk-studio-backup-${dateStr}.json`,
      buf,
      `📥 <b>PORTABLE STUDIO BACKUP</b>\n\nUsers, builds metadata &amp; settings (${dateStr}).`,
      kbOpenBack,
      'application/json'
    );
    return;
  }

  if (data === 'menu:extract') {
    preserveActiveDraft(chatId);
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    await promptAppExtractor(chatId, msg);
    return;
  }
  if (data === 'menu:edit_links') {
    preserveActiveDraft(chatId);
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    await promptWebLinkEditor(chatId, msg);
    return;
  }
  if (data === 'menu:all_apps' || data === 'menu:my_apps') {
    preserveActiveDraft(chatId);
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    await sendAllBuildsPage(chatId, 0, msg);
    return;
  }
  if (data === 'menu:users_stats') {
    preserveActiveDraft(chatId);
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    await sendUsersAndStats(chatId, msg);
    return;
  }
  if (data.startsWith('webedit:pick:')) {
    const idx = parseInt(data.slice('webedit:pick:'.length), 10);
    const session = sessions.get(chatId);
    if (!session?.webEditFile || Number.isNaN(idx) || !session.webEditFile.links[idx]) {
      await tgApi('answerCallbackQuery', { callback_query_id: call.id, text: 'Session expired.' });
      return;
    }
    const targetUrl = session.webEditFile.links[idx].url;
    session.webEditTargetUrl = targetUrl;
    session.step = 'awaiting_webedit_new_url';
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    await presentOptionView(
      chatId,
      `✏️ <b>REPLACE LINK</b>\n\n<b>Old:</b> <code>${escapeHtml(targetUrl)}</code>\n\nSend the new <code>https://</code> link, website, or API URL:`,
      kbCancel,
      msg
    );
    return;
  }
  if (data === 'webedit:build_now') {
    const session = sessions.get(chatId);
    if (!session?.html) {
      await tgApi('answerCallbackQuery', { callback_query_id: call.id, text: 'Session expired.' });
      return;
    }
    const baseAppName =
      session.html.filename.replace(/\.(html?|zip)$/i, '').replace(/[_-]+/g, ' ').slice(0, 40) ||
      'Updated Web App';
    session.appName = baseAppName;
    session.capabilities = analyzeProjectCapabilities(
      session.html.filename,
      session.html.bytes
    ).capabilities;
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    await promptIconSourceChoice(
      chatId,
      session,
      user,
      `✅ Using updated source: <code>${escapeHtml(session.html.filename)}</code>\n` +
        `🔐 <b>Auto-Activated:</b> ${escapeHtml(formatCapabilitiesSummary(session.capabilities))}`,
      msg
    );
    return;
  }

  if (data === 'menu:home') {
    preserveActiveDraft(chatId);
    sessions.delete(chatId);
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    await sendHome(chatId, false, msg);
    return;
  }
  if (data === 'menu:new') {
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    await startFlow(chatId, user, msg);
    return;
  }
  if (data === 'flow:resume') {
    await tgApi('answerCallbackQuery', { callback_query_id: call.id, text: 'Restoring draft…' });
    await resumeBuildDraft(chatId, user, msg);
    return;
  }
  if (data === 'flow:cancel') {
    const saved = preserveActiveDraft(chatId);
    sessions.delete(chatId);
    await tgApi('answerCallbackQuery', { callback_query_id: call.id, text: 'CANCELLED' });
    await presentOptionView(
      chatId,
      saved
        ? '✖️ <b>CANCELLED</b>\n\n💾 Your progress was saved. Tap <b>♻️ RESUME</b> below to jump right back to your last step:'
        : '✖️ <b>CANCELLED</b>\n\nSelect an option below:',
      kbAfterCancel(chatId),
      msg
    );
    return;
  }
  if (data === 'flow:change_logo') {
    const session = sessions.get(chatId);
    if (!session || !session.html || !session.appName) {
      await tgApi('answerCallbackQuery', { callback_query_id: call.id, text: 'Session expired. Start again.' });
      return;
    }
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    await promptIconSourceChoice(chatId, session, user, undefined, msg);
    return;
  }
  if (data === 'flow:choose_ai_logo') {
    const session = sessions.get(chatId);
    if (!session || !session.html || !session.appName) {
      await tgApi('answerCallbackQuery', { callback_query_id: call.id, text: 'Session expired. Start again.' });
      return;
    }
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    await promptAiLogoTextChoice(chatId, session, user, msg);
    return;
  }
  if (data === 'flow:ai_with_app_name') {
    const session = sessions.get(chatId);
    if (!session || !session.html || !session.appName) {
      await tgApi('answerCallbackQuery', { callback_query_id: call.id, text: 'Session expired. Start again.' });
      return;
    }
    const label = session.appName.slice(0, 22);
    session.logoText = label;
    session.step = 'awaiting_icon';
    saveSessionDraft(chatId, session);
    await tgApi('answerCallbackQuery', { callback_query_id: call.id, text: `Generating logo with "${label}"…` });
    void handleGenerateAiLogo(chatId, msg, label, user);
    return;
  }
  if (data === 'flow:ai_no_text') {
    const session = sessions.get(chatId);
    if (!session || !session.html || !session.appName) {
      await tgApi('answerCallbackQuery', { callback_query_id: call.id, text: 'Session expired. Start again.' });
      return;
    }
    session.logoText = undefined;
    session.step = 'awaiting_icon';
    saveSessionDraft(chatId, session);
    await tgApi('answerCallbackQuery', { callback_query_id: call.id, text: 'Generating clean icon (no text)…' });
    void handleGenerateAiLogo(chatId, msg, '', user);
    return;
  }
  if (data === 'flow:ai_icon') {
    await tgApi('answerCallbackQuery', {
      callback_query_id: call.id,
      text: 'Generating fresh AI logo…',
    });
    void handleGenerateAiLogo(chatId, msg, undefined, user);
    return;
  }
  if (data === 'flow:logo_app_name') {
    const session = sessions.get(chatId);
    if (!session || !session.html || !session.appName) {
      await tgApi('answerCallbackQuery', {
        callback_query_id: call.id,
        text: 'Session expired. Start again.',
      });
      return;
    }
    const label = session.appName.slice(0, 22);
    session.logoText = label;
    session.step = 'awaiting_icon';
    saveSessionDraft(chatId, session);
    await tgApi('answerCallbackQuery', {
      callback_query_id: call.id,
      text: `Styling "${label}" on logo…`,
    });
    void handleGenerateAiLogo(chatId, msg, label, user);
    return;
  }
  if (data === 'flow:logo_custom_text') {
    const session = sessions.get(chatId);
    if (!session || !session.html) {
      await tgApi('answerCallbackQuery', {
        callback_query_id: call.id,
        text: 'Session expired. Start again.',
      });
      return;
    }
    session.step = 'awaiting_logo_text';
    saveSessionDraft(chatId, session);
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    await presentOptionView(
      chatId,
      progress(2, 'Custom Logo Name') +
        '✍️ <b>Send the name or text to write inside your logo</b>\n\nType 1–22 characters (English or Bangla supported), and AI will craft a custom logo with your text inside a metallic glass badge.',
      kbAiTextChoice(session.appName || 'App'),
      msg
    );
    return;
  }
  if (data === 'flow:upload_icon_hint') {
    const session = sessions.get(chatId);
    if (session) {
      session.step = 'awaiting_icon';
      saveSessionDraft(chatId, session);
    }
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    await presentOptionView(
      chatId,
      progress(2, 'Upload From Gallery') +
        '🖼️ <b>Send your PNG or JPEG icon photo/file from Gallery now</b> (max 6 MiB).\n\n<i>Your icon will be applied directly without generating AI artwork.</i>',
      kbCancel,
      msg
    );
    return;
  }
  if (data === 'flow:use_ai_icon') {
    const session = sessions.get(chatId);
    if (!session || !session.pendingAiIcon) {
      await tgApi('answerCallbackQuery', {
        callback_query_id: call.id,
        text: 'Logo expired. Generate again.',
      });
      return;
    }
    await tgApi('answerCallbackQuery', { callback_query_id: call.id, text: 'AI Logo selected' });
    session.icon = {
      filename: session.pendingAiIcon.filename,
      bytes: session.pendingAiIcon.bytes,
      source: 'AI Generated',
    };
    session.pendingAiIcon = undefined;
    await showConfirmation(chatId, user, msg);
    return;
  }
  if (data === 'flow:perms') {
    const session = sessions.get(chatId);
    if (!session || !session.html || !session.icon || !session.appName) {
      await tgApi('answerCallbackQuery', {
        callback_query_id: call.id,
        text: 'Session expired. Start again.',
      });
      return;
    }
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    await sendPermissionsMenu(chatId, session, msg);
    return;
  }
  if (data.startsWith('perm:toggle:')) {
    const session = sessions.get(chatId);
    if (!session || !session.html || !session.appName) {
      await tgApi('answerCallbackQuery', {
        callback_query_id: call.id,
        text: 'Session expired. Start again.',
      });
      return;
    }
    const key = data.slice('perm:toggle:'.length) as CapabilityKey;
    const validItem = CAPABILITY_ITEMS.find((it) => it.key === key);
    if (!validItem) {
      await tgApi('answerCallbackQuery', { callback_query_id: call.id });
      return;
    }
    const current =
      session.capabilities ||
      analyzeProjectCapabilities(session.html.filename, session.html.bytes).capabilities;
    const nextVal = !current[key];
    session.capabilities = { ...current, [key]: nextVal };
    await tgApi('answerCallbackQuery', {
      callback_query_id: call.id,
      text: `${validItem.shortLabel}: ${nextVal ? 'ON' : 'OFF'}`,
    });
    await sendPermissionsMenu(chatId, session, msg);
    return;
  }
  if (data === 'perm:all') {
    const session = sessions.get(chatId);
    if (!session || !session.html || !session.appName) {
      await tgApi('answerCallbackQuery', {
        callback_query_id: call.id,
        text: 'Session expired. Start again.',
      });
      return;
    }
    session.capabilities = getAllEnabledCapabilities();
    await tgApi('answerCallbackQuery', {
      callback_query_id: call.id,
      text: 'All Permissions & Overlay Modes Enabled',
    });
    await sendPermissionsMenu(chatId, session, msg);
    return;
  }
  if (data === 'perm:auto') {
    const session = sessions.get(chatId);
    if (!session || !session.html || !session.appName) {
      await tgApi('answerCallbackQuery', {
        callback_query_id: call.id,
        text: 'Session expired. Start again.',
      });
      return;
    }
    session.capabilities = analyzeProjectCapabilities(
      session.html.filename,
      session.html.bytes
    ).capabilities;
    await tgApi('answerCallbackQuery', {
      callback_query_id: call.id,
      text: 'Re-analyzed from source code',
    });
    await sendPermissionsMenu(chatId, session, msg);
    return;
  }
  if (data === 'flow:toggle_ad') {
    const session = sessions.get(chatId);
    if (!session || !session.html || !session.icon || !session.appName) {
      await tgApi('answerCallbackQuery', {
        callback_query_id: call.id,
        text: 'Session expired. Start again.',
      });
      return;
    }
    const nextVal = session.includeAdBanner === false;
    session.includeAdBanner = nextVal;
    await tgApi('answerCallbackQuery', {
      callback_query_id: call.id,
      text: nextVal ? 'Ad Banner: ON' : 'Ad Banner: OFF (Clean APK)',
    });
    await showConfirmation(chatId, user, msg);
    return;
  }
  if (data === 'flow:ad_gallery') {
    const session = sessions.get(chatId);
    if (!session || !session.html || !session.icon || !session.appName) {
      await tgApi('answerCallbackQuery', {
        callback_query_id: call.id,
        text: 'Session expired. Start again.',
      });
      return;
    }
    const policy = getStudioPolicyConfig();
    const curPreset = session.adPreset || policy.brandAdPreset;
    const curPos = session.adPosition || policy.brandAdPosition;
    const curCorner = session.adCorner || policy.brandAdCorner;
    const curStyle = session.adStyle || policy.brandBadgeStyle;
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    try {
      const galleryPng = getDesignerGalleryPngBuffer();
      await clearPreviousBotOptions(chatId);
      const sent = await sendPhotoBuffer(
        chatId,
        'ad_banner_designer_gallery.png',
        galleryPng,
        '🎨 <b>DESIGNER AD BANNER GALLERY</b>\n\n' +
          'Pick a Design (#1 – #6), switch between <b>Mini Logo (DV / Photo)</b> or <b>Corner Pill</b>, set side &amp; roundness — every ad is finger-draggable &amp; dismissible!',
        kbAdGallery(curPreset, curPos, curCorner, curStyle)
      );
      trackUiMessage(chatId, sent.message_id);
      session.uiMessageId = sent.message_id;
      session.uiIsPhoto = true;
    } catch (err) {
      console.warn('[TelegramBot] Ad gallery fallback:', err);
      await presentOptionView(
        chatId,
        '🎨 <b>SELECT COMPACT AD DESIGN (#1 – #6)</b>',
        kbAdGallery(curPreset, curPos, curCorner, curStyle),
        msg
      );
    }
    return;
  }
  if (data.startsWith('flow:ad_preset:')) {
    const session = sessions.get(chatId);
    if (!session || !session.html || !session.icon || !session.appName) {
      await tgApi('answerCallbackQuery', {
        callback_query_id: call.id,
        text: 'Session expired. Start again.',
      });
      return;
    }
    const policy = getStudioPolicyConfig();
    const presetId = data.slice('flow:ad_preset:'.length) as BrandAdPreset;
    const presetSpec = resolveAdPreset(presetId);
    const keepStyle = session.adStyle || policy.brandBadgeStyle;
    session.adPreset = presetSpec.id;
    session.adStyle = keepStyle;
    session.includeAdBanner = true;
    setBrandAdPreset(presetSpec.id);
    setBrandBadgeStyle(keepStyle);
    await tgApi('answerCallbackQuery', {
      callback_query_id: call.id,
      text: `Selected #${presetSpec.num} ${presetSpec.name}`,
    });
    await showConfirmation(chatId, user, msg);
    return;
  }
  if (data === 'flow:ad_pos') {
    const session = sessions.get(chatId);
    if (!session || !session.html || !session.icon || !session.appName) {
      await tgApi('answerCallbackQuery', {
        callback_query_id: call.id,
        text: 'Session expired. Start again.',
      });
      return;
    }
    const policy = getStudioPolicyConfig();
    const curPos = session.adPosition || policy.brandAdPosition;
    const nextPos: BrandAdPosition = curPos === 'bottom-right' ? 'bottom-left' : 'bottom-right';
    const keepStyle = session.adStyle || policy.brandBadgeStyle;
    session.adPosition = nextPos;
    session.adStyle = keepStyle;
    session.includeAdBanner = true;
    setBrandAdPosition(nextPos);
    await tgApi('answerCallbackQuery', {
      callback_query_id: call.id,
      text: `Corner Side: ${describePositionLabel(nextPos)}`,
    });
    await showConfirmation(chatId, user, msg);
    return;
  }
  if (data === 'flow:ad_corner') {
    const session = sessions.get(chatId);
    if (!session || !session.html || !session.icon || !session.appName) {
      await tgApi('answerCallbackQuery', {
        callback_query_id: call.id,
        text: 'Session expired. Start again.',
      });
      return;
    }
    const policy = getStudioPolicyConfig();
    const order: BrandAdCorner[] = ['pill', 'rounded', 'soft'];
    const curCorner = session.adCorner || policy.brandAdCorner;
    const nextCorner = order[(order.indexOf(curCorner) + 1) % order.length];
    const keepStyle = session.adStyle || policy.brandBadgeStyle;
    session.adCorner = nextCorner;
    session.adStyle = keepStyle;
    session.includeAdBanner = true;
    setBrandAdCorner(nextCorner);
    await tgApi('answerCallbackQuery', {
      callback_query_id: call.id,
      text: `Corners: ${describeCornerLabel(nextCorner)}`,
    });
    await showConfirmation(chatId, user, msg);
    return;
  }
  if (data === 'flow:ad_style') {
    const session = sessions.get(chatId);
    if (!session || !session.html || !session.icon || !session.appName) {
      await tgApi('answerCallbackQuery', {
        callback_query_id: call.id,
        text: 'Session expired. Start again.',
      });
      return;
    }
    const policy = getStudioPolicyConfig();
    const order: BrandAdStyle[] = ['mini_logo', 'corner', 'wide', 'banner'];
    const currentStyle: BrandAdStyle = session.adStyle || policy.brandBadgeStyle;
    const nextStyle = order[(order.indexOf(currentStyle) + 1) % order.length];
    session.adStyle = nextStyle;
    session.includeAdBanner = true;
    setBrandBadgeStyle(nextStyle);
    await tgApi('answerCallbackQuery', {
      callback_query_id: call.id,
      text: `Ad Mode: ${describeAdStyleLabel(nextStyle)}`,
    });
    await showConfirmation(chatId, user, msg);
    return;
  }
  if (data === 'flow:ad_logo') {
    const session = sessions.get(chatId);
    if (!session || !session.html || !session.icon || !session.appName) {
      await tgApi('answerCallbackQuery', {
        callback_query_id: call.id,
        text: 'Session expired. Start again.',
      });
      return;
    }
    const policy = getStudioPolicyConfig();
    const curMono = resolveAdMonogram(
      session.adLogoText ?? policy.brandBadgeLogoText,
      session.adLabel || policy.brandBadgeLabel
    );
    const hasImg = Boolean(session.adLogoDataUrl ?? policy.brandBadgeLogoDataUrl);
    session.step = 'awaiting_build_ad_logo';
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    const shown = await presentOptionView(
      chatId,
      `🖼️ <b>SET MINI AD LOGO OR MONOGRAM</b>\n\n` +
        `<b>Current:</b> ${hasImg ? '📷 Custom Logo Photo' : `<code>${escapeHtml(curMono)}</code> Monogram`}\n\n` +
        'Send <b>EITHER</b>:\n' +
        '• A small <b>Photo / PNG / JPEG</b> logo — displays like a crisp miniature app icon\n' +
        '• OR <b>1–3 letters</b> like <code>DV</code>, <code>VIP</code>, <code>BD</code> — renders huge &amp; bold inside the icon with zero extra text!\n\n' +
        '✋ <i>Users can drag the icon anywhere on screen &amp; tap ✕ to close it.</i>',
      {
        inline_keyboard: [
          [{ text: '🧹 RESET AD LOGO TO DEFAULT', callback_data: 'flow:ad_logo_clear' }],
          [{ text: '⬅️ BACK TO REVIEW', callback_data: 'flow:back_review' }],
          [{ text: '✖️ CANCEL', callback_data: 'flow:cancel' }],
        ],
      },
      msg
    );
    session.uiMessageId = shown?.message_id;
    session.uiIsPhoto = false;
    return;
  }
  if (data === 'flow:ad_logo_clear') {
    const session = sessions.get(chatId);
    if (!session || !session.html || !session.icon || !session.appName) {
      await tgApi('answerCallbackQuery', {
        callback_query_id: call.id,
        text: 'Session expired. Start again.',
      });
      return;
    }
    session.adLogoText = '';
    session.adLogoDataUrl = '';
    setBrandBadgeLogoText('');
    setBrandBadgeLogoDataUrl('');
    await tgApi('answerCallbackQuery', {
      callback_query_id: call.id,
      text: 'Ad Logo reset to default',
    });
    await showConfirmation(chatId, user, msg);
    return;
  }
  if (data === 'flow:ad_url') {
    const session = sessions.get(chatId);
    if (!session || !session.html || !session.icon || !session.appName) {
      await tgApi('answerCallbackQuery', {
        callback_query_id: call.id,
        text: 'Session expired. Start again.',
      });
      return;
    }
    const policy = getStudioPolicyConfig();
    const currentUrl = session.adUrl || policy.brandBadgeUrl;
    session.step = 'awaiting_build_ad_url';
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    const shown = await presentOptionView(
      chatId,
      `🔗 <b>SET AD WEBSITE URL</b>\n\n<b>Current:</b> <code>${escapeHtml(currentUrl)}</code>\n\nSend the website or Telegram link where the Ad Banner should open (must start with <code>https://</code> or <code>http://</code>):`,
      kbBackToReview,
      msg
    );
    session.uiMessageId = shown?.message_id;
    session.uiIsPhoto = false;
    return;
  }
  if (data === 'flow:ad_label') {
    const session = sessions.get(chatId);
    if (!session || !session.html || !session.icon || !session.appName) {
      await tgApi('answerCallbackQuery', {
        callback_query_id: call.id,
        text: 'Session expired. Start again.',
      });
      return;
    }
    const policy = getStudioPolicyConfig();
    const currentLabel = session.adLabel || policy.brandBadgeLabel;
    session.step = 'awaiting_build_ad_label';
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    const shown = await presentOptionView(
      chatId,
      `🏷️ <b>SET AD NAME / BANNER TEXT</b>\n\n<b>Current:</b> ${escapeHtml(currentLabel)}\n\nSend the name or promotional text to show inside the Ad Banner (1–60 characters, Bangla or English supported):`,
      kbBackToReview,
      msg
    );
    session.uiMessageId = shown?.message_id;
    session.uiIsPhoto = false;
    return;
  }
  if (data === 'flow:back_review') {
    const session = sessions.get(chatId);
    if (!session || !session.html || !session.icon || !session.appName) {
      await tgApi('answerCallbackQuery', {
        callback_query_id: call.id,
        text: 'Session expired. Start again.',
      });
      return;
    }
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    await showConfirmation(chatId, user, msg);
    return;
  }
  if (data === 'flow:rename') {
    const session = sessions.get(chatId);
    if (!session) {
      await tgApi('answerCallbackQuery', {
        callback_query_id: call.id,
        text: 'Session expired. Start again.',
      });
      return;
    }
    await tgApi('answerCallbackQuery', { callback_query_id: call.id });
    session.step = 'awaiting_rename';
    const shown = await presentOptionView(
      chatId,
      progress(0, 'Rename App') + '📛 <b>Send the new app name</b>\n\nUp to 80 characters.',
      kbCancel,
      msg
    );
    session.uiMessageId = shown?.message_id;
    session.uiIsPhoto = false;
    return;
  }
  if (data === 'flow:build') {
    const session = sessions.get(chatId);
    if (!session || !session.icon) {
      await tgApi('answerCallbackQuery', {
        callback_query_id: call.id,
        text: 'Session expired. Start again.',
      });
      return;
    }
    const gate = checkUserBuildAllowed(user);
    if (!gate.allowed && gate.reason) {
      await tgApi('answerCallbackQuery', {
        callback_query_id: call.id,
        text: 'Build restricted.',
        show_alert: true,
      });
      await sendOptionMessage(chatId, gate.reason, kbMainMenu());
      return;
    }
    await tgApi('answerCallbackQuery', { callback_query_id: call.id, text: 'Fast build started!' });
    session.uiMessageId = msg.message_id;
    session.uiIsPhoto = isPhoto;
    trackUiMessage(chatId, msg.message_id);
    await editUiMessage(
      chatId,
      msg.message_id,
      isPhoto,
      progress(4, 'Fast Protected Build') +
        '⚡ <b>Consolidating assets, cascade-encrypting code &amp; compiling your APK…</b>'
    );
    void runBuildApk(chatId, user);
    return;
  }

  await tgApi('answerCallbackQuery', { callback_query_id: call.id });
}

function isPriorityControlUpdate(upd: TelegramUpdate): boolean {
  const txt = (upd.message?.text || '').trim().toLowerCase();
  if (txt.startsWith('/start') || txt.startsWith('/menu') || txt.startsWith('/cancel')) {
    return true;
  }
  const cb = upd.callback_query?.data || '';
  return cb === 'flow:cancel' || cb.startsWith('menu:');
}

function dispatchTelegramUpdateAsync(upd: TelegramUpdate): void {
  const cid =
    upd.message?.chat?.id ??
    upd.callback_query?.message?.chat?.id ??
    upd.callback_query?.from?.id ??
    null;

  if (cid === null || isPriorityControlUpdate(upd)) {
    void handleTelegramUpdate(upd).catch((err) => {
      console.error('[TelegramBot] Update handler error:', err);
    });
    return;
  }

  const prev = chatUpdateQueues.get(cid) || Promise.resolve();
  const next = prev
    .catch(() => undefined)
    .then(() => handleTelegramUpdate(upd))
    .catch((err) => {
      console.error('[TelegramBot] Update handler error:', err);
    })
    .finally(() => {
      if (chatUpdateQueues.get(cid) === next) {
        chatUpdateQueues.delete(cid);
      }
    });
  chatUpdateQueues.set(cid, next);
}

export async function handleTelegramUpdate(update: TelegramUpdate): Promise<void> {
  if (update.callback_query) {
    await handleCallbackQuery(update.callback_query);
  } else if (update.message) {
    await handleMessage(update.message);
  }
}

export async function startTelegramBot(): Promise<void> {
  const token = getToken();
  if (!token || !token.includes(':')) {
    runtimeStatus.configured = false;
    runtimeStatus.active = false;
    runtimeStatus.mode = 'unconfigured';
    runtimeStatus.botUsername = null;
    runtimeStatus.lastError = 'BOT_TOKEN environment variable is not set.';
    console.warn('[TelegramBot] BOT_TOKEN not set; skipping bot polling.');
    return;
  }

  runtimeStatus.configured = true;
  runtimeStatus.lastError = null;

  try {
    const me = await tgApi<{ username?: string }>('getMe');
    runtimeStatus.botUsername = me?.username ?? null;

    await Promise.all([
      tgApi('setMyCommands', {
        commands: PUBLIC_BOT_COMMANDS,
      }),
      tgApi('setChatMenuButton', {
        menu_button: { type: 'commands' },
      }),
    ]);

    if (process.env.TELEGRAM_WEBHOOK_MODE === 'true' && process.env.APP_URL) {
      const webhookUrl = `${process.env.APP_URL.replace(/\/$/, '')}/api/telegram/webhook`;
      const secret = process.env.TELEGRAM_WEBHOOK_SECRET || undefined;
      await tgApi('setWebhook', {
        url: webhookUrl,
        ...(secret ? { secret_token: secret } : {}),
      });
      runtimeStatus.mode = 'webhook';
      runtimeStatus.active = true;
      runtimeStatus.lastActivatedAt = new Date().toISOString();
      console.log(`[TelegramBot] Webhook active for @${runtimeStatus.botUsername}`);
      return;
    }

    await tgApi('deleteWebhook', { drop_pending_updates: true });
    runtimeStatus.mode = 'polling';
    runtimeStatus.active = true;
    runtimeStatus.lastActivatedAt = new Date().toISOString();
    console.log(`[TelegramBot] Polling active for @${runtimeStatus.botUsername}`);

    pollingAbort = new AbortController();
    let offset = 0;

    void (async () => {
      while (pollingAbort && !pollingAbort.signal.aborted) {
        try {
          const resp = await fetch(`${TELEGRAM_API_BASE}/bot${token}/getUpdates`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ offset, timeout: 25 }),
            signal: pollingAbort.signal,
          });
          const data = (await resp.json()) as {
            ok: boolean;
            result?: TelegramUpdate[];
            description?: string;
          };
          if (!data.ok) {
            throw new Error(data.description || 'getUpdates failed');
          }
          for (const upd of data.result || []) {
            offset = Math.max(offset, upd.update_id + 1);
            dispatchTelegramUpdateAsync(upd);
          }
        } catch (err) {
          if (pollingAbort?.signal.aborted) break;
          const msg = err instanceof Error ? err.message : String(err);
          runtimeStatus.lastError = msg;
          console.error('[TelegramBot] Polling error:', msg);
          await new Promise((r) => setTimeout(r, 2500));
        }
      }
    })();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    runtimeStatus.active = false;
    runtimeStatus.lastError = msg;
    console.error('[TelegramBot] Startup failed:', msg);
  }
}

export async function ensureTelegramBotActive(): Promise<BotRuntimeStatus> {
  const token = getToken();
  if (!token || !token.includes(':')) {
    return getBotStatus();
  }
  if (runtimeStatus.active && (runtimeStatus.mode === 'webhook' || pollingAbort !== null)) {
    runtimeStatus.lastActivatedAt = new Date().toISOString();
    return getBotStatus();
  }
  if (!botStartPromise) {
    botStartPromise = startTelegramBot()
      .catch(() => undefined)
      .finally(() => {
        botStartPromise = null;
      })
      .then(() => getBotStatus());
  }
  return botStartPromise;
}

export function stopTelegramBot(): void {
  if (pollingAbort) {
    pollingAbort.abort();
    pollingAbort = null;
  }
  runtimeStatus.active = false;
}
