import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import type {
  BrandAdCorner,
  BrandAdPosition,
  BrandAdPreset,
  BrandAdStyle,
} from './securityShield.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, 'data');
const BUILDS_DIR = path.join(DATA_DIR, 'builds');
const STATE_FILE = path.join(DATA_DIR, 'bot-admin-state.json');

export const OWNER_USER_ID = 7906599931;
export const OWNER_USERNAME = 'PAPA_X_20';
export const PRIMARY_ADMIN_USERNAMES = ['papa_x_20', 'ikram357328'] as const;
export const OFFICIAL_DEVELOPER_HANDLE = '@PAPA_X_20';
export const OFFICIAL_DEVELOPER_URL = 'https://t.me/PAPA_X_20';
export const FREE_DAILY_BUILD_LIMIT = 0;

const DEFAULT_ADMIN_PASS_SHA256 =
  '355c81f3ab8a9d4f401fa7189e82d65a691a773b38f3a7c61aa59be76441e4f8';
const MAX_STORED_BUILDS = 120;

export interface TrackedBotUser {
  userId: number;
  username?: string;
  firstName?: string;
  joinedAt: string;
  lastActiveAt: string;
  totalBuilds: number;
  buildsByYear: Record<string, number>;
  dailyDate: string;
  dailyCount: number;
  banned: boolean;
  banReason?: string;
}

export interface BuildRecord {
  buildId: string;
  userId: number;
  username?: string;
  firstName?: string;
  appName: string;
  sourceFilename: string;
  storedFileRelPath: string;
  iconFilename?: string;
  storedIconRelPath?: string;
  sourceSize: number;
  apkSize: number;
  logoSource: 'Uploaded' | 'AI Generated';
  createdAt: string;
  updatedAt?: string;
  year: string;
}

export interface ExtraAdminEntry {
  userId?: number;
  username?: string;
  addedBy?: string;
  addedAt: string;
}

export type SecurityEventType =
  | 'ADMIN_LOGIN'
  | 'WRONG_PASSWORD'
  | 'UNAUTHORIZED_ACCESS'
  | 'SUSPICIOUS_INPUT';

export interface SecurityAuditEvent {
  id: string;
  type: SecurityEventType;
  userId: number;
  username?: string;
  firstName?: string;
  detail: string;
  createdAt: string;
}

export interface BotAdminState {
  maintenanceMode: boolean;
  dailyLimitPerUser: number;
  aiLogoEnabledForUsers: boolean;
  brandBadgeEnabled: true;
  brandBadgeUrl: string;
  brandBadgeLabel: string;
  brandBadgeStyle: BrandAdStyle;
  brandBadgeLogoText?: string;
  brandBadgeLogoDataUrl?: string;
  brandAdPreset: BrandAdPreset;
  brandAdPosition: BrandAdPosition;
  brandAdCorner: BrandAdCorner;
  totalApksBuilt: number;
  boundAdminIds: Record<string, number>;
  extraAdmins: ExtraAdminEntry[];
  users: Record<string, TrackedBotUser>;
  builds: BuildRecord[];
  securityLogs: SecurityAuditEvent[];
}

const DEFAULT_STATE: BotAdminState = {
  maintenanceMode: false,
  dailyLimitPerUser: FREE_DAILY_BUILD_LIMIT,
  aiLogoEnabledForUsers: true,
  brandBadgeEnabled: true,
  brandBadgeUrl: 'https://vexo-hab.lovable.app/',
  brandBadgeLabel: 'Vexo',
  brandBadgeStyle: 'corner',
  brandBadgeLogoText: '',
  brandBadgeLogoDataUrl: '',
  brandAdPreset: 'obsidian_pill',
  brandAdPosition: 'bottom-right',
  brandAdCorner: 'pill',
  totalApksBuilt: 0,
  boundAdminIds: {},
  extraAdmins: [],
  users: {},
  builds: [],
  securityLogs: [],
};

let state: BotAdminState = loadState();
let persistTimer: NodeJS.Timeout | null = null;

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function yearKey(): string {
  return new Date().toISOString().slice(0, 4);
}

function ensureDirs(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(BUILDS_DIR)) {
    fs.mkdirSync(BUILDS_DIR, { recursive: true });
  }
}

function sanitizeTrackedUser(raw: Partial<TrackedBotUser> & { userId: number }): TrackedBotUser {
  return {
    userId: raw.userId,
    username: raw.username,
    firstName: raw.firstName,
    joinedAt: raw.joinedAt || new Date().toISOString(),
    lastActiveAt: raw.lastActiveAt || new Date().toISOString(),
    totalBuilds: typeof raw.totalBuilds === 'number' ? raw.totalBuilds : 0,
    buildsByYear:
      raw.buildsByYear && typeof raw.buildsByYear === 'object' ? raw.buildsByYear : {},
    dailyDate: raw.dailyDate || todayKey(),
    dailyCount: typeof raw.dailyCount === 'number' ? raw.dailyCount : 0,
    banned: Boolean(raw.banned),
    ...(raw.banReason ? { banReason: raw.banReason } : {}),
  };
}

function loadState(): BotAdminState {
  try {
    if (!fs.existsSync(STATE_FILE)) {
      return structuredClone(DEFAULT_STATE);
    }
    const raw = fs.readFileSync(STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<BotAdminState>;
    const users: Record<string, TrackedBotUser> = {};
    if (parsed.users && typeof parsed.users === 'object') {
      for (const [k, u] of Object.entries(parsed.users)) {
        if (!u || typeof u.userId !== 'number') continue;
        users[k] = sanitizeTrackedUser(u);
      }
    }
    const hasExplicitPreset = typeof parsed.brandAdPreset === 'string';
    const adStyle: BrandAdStyle =
      parsed.brandBadgeStyle === 'mini_logo' ||
      (hasExplicitPreset &&
        (parsed.brandBadgeStyle === 'corner' ||
          parsed.brandBadgeStyle === 'wide' ||
          parsed.brandBadgeStyle === 'banner'))
        ? parsed.brandBadgeStyle
        : 'corner';
    const validPresets: BrandAdPreset[] = [
      'obsidian_pill',
      'neon_cyan',
      'gold_ribbon',
      'emerald_mint',
      'violet_chip',
      'frosted_light',
    ];
    const adPreset: BrandAdPreset = validPresets.includes(parsed.brandAdPreset as BrandAdPreset)
      ? (parsed.brandAdPreset as BrandAdPreset)
      : 'obsidian_pill';
    const adPosition: BrandAdPosition =
      parsed.brandAdPosition === 'bottom-left' ? 'bottom-left' : 'bottom-right';
    const adCorner: BrandAdCorner =
      parsed.brandAdCorner === 'rounded' || parsed.brandAdCorner === 'soft'
        ? parsed.brandAdCorner
        : 'pill';

    return {
      maintenanceMode: Boolean(parsed.maintenanceMode),
      dailyLimitPerUser: FREE_DAILY_BUILD_LIMIT,
      aiLogoEnabledForUsers: parsed.aiLogoEnabledForUsers ?? true,
      brandBadgeEnabled: true,
      brandBadgeUrl:
        typeof parsed.brandBadgeUrl === 'string' && /^https?:\/\//i.test(parsed.brandBadgeUrl)
          ? parsed.brandBadgeUrl
          : DEFAULT_STATE.brandBadgeUrl,
      brandBadgeLabel:
        typeof parsed.brandBadgeLabel === 'string' && parsed.brandBadgeLabel.trim()
          ? parsed.brandBadgeLabel.trim().slice(0, 60)
          : DEFAULT_STATE.brandBadgeLabel,
      brandBadgeStyle: adStyle,
      brandBadgeLogoText:
        typeof parsed.brandBadgeLogoText === 'string'
          ? parsed.brandBadgeLogoText.trim().slice(0, 4)
          : '',
      brandBadgeLogoDataUrl:
        typeof parsed.brandBadgeLogoDataUrl === 'string' &&
        parsed.brandBadgeLogoDataUrl.startsWith('data:image/')
          ? parsed.brandBadgeLogoDataUrl.slice(0, 80_000)
          : '',
      brandAdPreset: adPreset,
      brandAdPosition: adPosition,
      brandAdCorner: adCorner,
      totalApksBuilt: typeof parsed.totalApksBuilt === 'number' ? parsed.totalApksBuilt : 0,
      boundAdminIds:
        parsed.boundAdminIds && typeof parsed.boundAdminIds === 'object'
          ? parsed.boundAdminIds
          : {},
      extraAdmins: Array.isArray(parsed.extraAdmins) ? parsed.extraAdmins : [],
      users,
      builds: Array.isArray(parsed.builds) ? parsed.builds : [],
      securityLogs: Array.isArray(parsed.securityLogs) ? parsed.securityLogs : [],
    };
  } catch (err) {
    console.warn('[BotStore] Starting with fresh state:', err);
    return structuredClone(DEFAULT_STATE);
  }
}

function writeStateNow(): void {
  try {
    ensureDirs();
    const tmpFile = `${STATE_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmpFile, STATE_FILE);
  } catch (err) {
    console.error('[BotStore] Failed to persist state:', err);
  }
}

function schedulePersist(): void {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    writeStateNow();
  }, 250);
}

export function verifyAdminPassword(candidate: string): boolean {
  const input = (candidate || '').trim().replace(/\s+/g, '').toUpperCase();
  if (!input) return false;
  const actualBuf = crypto.createHash('sha256').update(input, 'utf8').digest();
  const defaultBuf = Buffer.from(DEFAULT_ADMIN_PASS_SHA256, 'hex');
  if (actualBuf.length === defaultBuf.length && crypto.timingSafeEqual(actualBuf, defaultBuf)) {
    return true;
  }
  const envPass = (process.env.ADMIN_PANEL_PASSWORD || '').trim().replace(/\s+/g, '').toUpperCase();
  if (envPass) {
    const envBuf = crypto.createHash('sha256').update(envPass, 'utf8').digest();
    if (actualBuf.length === envBuf.length && crypto.timingSafeEqual(actualBuf, envBuf)) {
      return true;
    }
  }
  return false;
}

export function recordSecurityEvent(params: {
  type: SecurityEventType;
  userId: number;
  username?: string;
  firstName?: string;
  detail: string;
}): SecurityAuditEvent {
  const evt: SecurityAuditEvent = {
    id: `S${Date.now().toString(36).toUpperCase()}${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    type: params.type,
    userId: params.userId,
    username: params.username?.replace(/^@/, ''),
    firstName: params.firstName,
    detail: params.detail.slice(0, 180),
    createdAt: new Date().toISOString(),
  };
  state.securityLogs.unshift(evt);
  if (state.securityLogs.length > 150) {
    state.securityLogs.length = 150;
  }
  writeStateNow();
  return evt;
}

export function getSecurityLogs(limit = 20): SecurityAuditEvent[] {
  return state.securityLogs.slice(0, limit);
}

export function clearSecurityLogs(): void {
  state.securityLogs = [];
  writeStateNow();
}

export function getBoundPrimaryAdminIds(): number[] {
  return [
    ...new Set([
      OWNER_USER_ID,
      ...Object.values(state.boundAdminIds).filter((id) => typeof id === 'number'),
    ]),
  ];
}

export function isBotOwner(user?: { id?: number; username?: string }): boolean {
  if (!user) return false;
  if (typeof user.id === 'number' && user.id === OWNER_USER_ID) {
    if (state.boundAdminIds[OWNER_USERNAME] !== OWNER_USER_ID) {
      state.boundAdminIds[OWNER_USERNAME] = OWNER_USER_ID;
      schedulePersist();
    }
    return true;
  }
  const uname = (user.username || '').replace(/^@/, '').toLowerCase();
  if (uname === OWNER_USERNAME) {
    if (typeof user.id === 'number' && state.boundAdminIds[OWNER_USERNAME] === user.id) {
      return true;
    }
  }
  return false;
}

export function isPrimaryAdmin(user?: { id?: number; username?: string }): boolean {
  if (!user) return false;
  if (typeof user.id === 'number' && user.id === OWNER_USER_ID) {
    return true;
  }
  const uname = (user.username || '').replace(/^@/, '').toLowerCase();
  if (uname && (PRIMARY_ADMIN_USERNAMES as readonly string[]).includes(uname)) {
    if (typeof user.id === 'number' && state.boundAdminIds[uname] !== user.id) {
      state.boundAdminIds[uname] = user.id;
      schedulePersist();
    }
    return true;
  }
  if (typeof user.id === 'number') {
    return Object.values(state.boundAdminIds).includes(user.id);
  }
  return false;
}

export function isBotAdmin(user?: { id?: number; username?: string }): boolean {
  if (!user) return false;
  if (isPrimaryAdmin(user)) return true;

  const uname = (user.username || '').replace(/^@/, '').toLowerCase();
  for (const entry of state.extraAdmins) {
    if (typeof user.id === 'number' && entry.userId === user.id) {
      if (uname && entry.username !== uname) {
        entry.username = uname;
        schedulePersist();
      }
      return true;
    }
    if (uname && entry.username && entry.username.toLowerCase() === uname) {
      if (typeof user.id === 'number' && entry.userId !== user.id) {
        entry.userId = user.id;
        schedulePersist();
      }
      return true;
    }
  }
  return false;
}

export function recordUserActivity(user?: {
  id?: number;
  username?: string;
  first_name?: string;
}): TrackedBotUser | null {
  if (!user || typeof user.id !== 'number') return null;
  const key = String(user.id);
  const now = new Date().toISOString();
  const today = todayKey();
  const existing = state.users[key];
  const cleanUsername = user.username ? user.username.replace(/^@/, '') : existing?.username;
  const cleanFirstName = user.first_name || existing?.firstName;

  if (isPrimaryAdmin(user) && cleanUsername) {
    const lower = cleanUsername.toLowerCase();
    if ((PRIMARY_ADMIN_USERNAMES as readonly string[]).includes(lower)) {
      state.boundAdminIds[lower] = user.id;
    }
  }

  if (existing) {
    existing.username = cleanUsername;
    existing.firstName = cleanFirstName;
    existing.lastActiveAt = now;
    if (existing.dailyDate !== today) {
      existing.dailyDate = today;
      existing.dailyCount = 0;
    }
    schedulePersist();
    return existing;
  }

  const created: TrackedBotUser = {
    userId: user.id,
    username: cleanUsername,
    firstName: cleanFirstName,
    joinedAt: now,
    lastActiveAt: now,
    totalBuilds: 0,
    buildsByYear: {},
    dailyDate: today,
    dailyCount: 0,
    banned: false,
  };
  state.users[key] = created;
  schedulePersist();
  return created;
}

export function isUserBanned(userId: number, username?: string): boolean {
  if (isBotAdmin({ id: userId, username })) return false;
  return Boolean(state.users[String(userId)]?.banned);
}

export function getUserQuotaStatus(user?: { id?: number; username?: string }) {
  const u = user?.id !== undefined ? state.users[String(user.id)] : undefined;
  const today = todayKey();
  const usedToday = u && u.dailyDate === today ? u.dailyCount : 0;
  return {
    admin: true,
    limit: 0,
    used: usedToday,
    remaining: Number.POSITIVE_INFINITY,
  };
}

export function checkUserBuildAllowed(_user?: { id?: number; username?: string }): {
  allowed: boolean;
  reason?: string;
} {
  return { allowed: true };
}

export function recordCompletedBuild(params: {
  userId: number;
  username?: string;
  firstName?: string;
  appName: string;
  sourceFilename: string;
  sourceBytes: Buffer;
  iconFilename?: string;
  iconBytes?: Buffer;
  apkSize: number;
  logoSource: 'Uploaded' | 'AI Generated';
}): BuildRecord {
  ensureDirs();
  const yr = yearKey();
  const today = todayKey();
  const now = new Date().toISOString();

  state.totalApksBuilt += 1;
  const u = state.users[String(params.userId)];
  if (u) {
    if (u.dailyDate !== today) {
      u.dailyDate = today;
      u.dailyCount = 0;
    }
    u.dailyCount += 1;
    u.totalBuilds += 1;
    u.buildsByYear[yr] = (u.buildsByYear[yr] || 0) + 1;
    u.lastActiveAt = now;
  }

  const buildId = `B${Date.now().toString(36).toUpperCase()}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const safeBase = params.sourceFilename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 60) || 'source.html';
  const relFile = `${buildId}_${safeBase}`;
  fs.writeFileSync(path.join(BUILDS_DIR, relFile), params.sourceBytes);

  let relIcon: string | undefined;
  let safeIconName: string | undefined;
  if (params.iconBytes && params.iconBytes.length > 0) {
    safeIconName =
      (params.iconFilename || 'icon.png').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 50) ||
      'icon.png';
    relIcon = `${buildId}_icon_${safeIconName}`;
    fs.writeFileSync(path.join(BUILDS_DIR, relIcon), params.iconBytes);
  }

  const rec: BuildRecord = {
    buildId,
    userId: params.userId,
    username: params.username?.replace(/^@/, '') || u?.username,
    firstName: params.firstName || u?.firstName,
    appName: params.appName,
    sourceFilename: params.sourceFilename,
    storedFileRelPath: relFile,
    iconFilename: safeIconName,
    storedIconRelPath: relIcon,
    sourceSize: params.sourceBytes.length,
    apkSize: params.apkSize,
    logoSource: params.logoSource,
    createdAt: now,
    year: yr,
  };

  state.builds.unshift(rec);
  while (state.builds.length > MAX_STORED_BUILDS) {
    const removed = state.builds.pop();
    if (removed) {
      for (const rel of [removed.storedFileRelPath, removed.storedIconRelPath]) {
        if (!rel) continue;
        const oldPath = path.join(BUILDS_DIR, path.basename(rel));
        if (fs.existsSync(oldPath)) {
          try {
            fs.unlinkSync(oldPath);
          } catch {
            // Ignore cleanup errors
          }
        }
      }
    }
  }

  writeStateNow();
  return rec;
}

export function getBuildSourceFile(buildId: string): {
  record: BuildRecord;
  bytes: Buffer;
} | null {
  const cleanId = buildId.trim().toUpperCase();
  const record = state.builds.find((b) => b.buildId.toUpperCase() === cleanId);
  if (!record) return null;
  const safeName = path.basename(record.storedFileRelPath);
  const fullPath = path.join(BUILDS_DIR, safeName);
  if (!fs.existsSync(fullPath)) return null;
  return { record, bytes: fs.readFileSync(fullPath) };
}

export function getBuildFullArchive(buildId: string): {
  record: BuildRecord;
  sourceBytes: Buffer;
  iconBytes: Buffer | null;
} | null {
  const cleanId = buildId.trim().toUpperCase();
  const record = state.builds.find((b) => b.buildId.toUpperCase() === cleanId);
  if (!record) return null;
  const srcPath = path.join(BUILDS_DIR, path.basename(record.storedFileRelPath));
  if (!fs.existsSync(srcPath)) return null;
  const sourceBytes = fs.readFileSync(srcPath);
  let iconBytes: Buffer | null = null;
  if (record.storedIconRelPath) {
    const icPath = path.join(BUILDS_DIR, path.basename(record.storedIconRelPath));
    if (fs.existsSync(icPath)) {
      iconBytes = fs.readFileSync(icPath);
    }
  }
  return { record, sourceBytes, iconBytes };
}

export function updateBuildRecord(
  buildId: string,
  updates: {
    appName?: string;
    sourceFilename?: string;
    sourceBytes?: Buffer;
    iconFilename?: string;
    iconBytes?: Buffer;
    apkSize?: number;
  }
): BuildRecord | null {
  ensureDirs();
  const cleanId = buildId.trim().toUpperCase();
  const record = state.builds.find((b) => b.buildId.toUpperCase() === cleanId);
  if (!record) return null;

  if (updates.appName) {
    record.appName = updates.appName;
  }
  if (updates.sourceBytes && updates.sourceFilename) {
    const safeBase =
      updates.sourceFilename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 60) || 'source.html';
    const relFile = `${record.buildId}_${Date.now().toString(36)}_${safeBase}`;
    fs.writeFileSync(path.join(BUILDS_DIR, relFile), updates.sourceBytes);
    const oldSrc = path.join(BUILDS_DIR, path.basename(record.storedFileRelPath));
    if (fs.existsSync(oldSrc)) {
      try {
        fs.unlinkSync(oldSrc);
      } catch {
        // Ignore cleanup errors
      }
    }
    record.sourceFilename = updates.sourceFilename;
    record.storedFileRelPath = relFile;
    record.sourceSize = updates.sourceBytes.length;
  }
  if (updates.iconBytes && updates.iconFilename) {
    const safeIcon =
      updates.iconFilename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 50) || 'icon.png';
    const relIcon = `${record.buildId}_icon_${Date.now().toString(36)}_${safeIcon}`;
    fs.writeFileSync(path.join(BUILDS_DIR, relIcon), updates.iconBytes);
    if (record.storedIconRelPath) {
      const oldIcon = path.join(BUILDS_DIR, path.basename(record.storedIconRelPath));
      if (fs.existsSync(oldIcon)) {
        try {
          fs.unlinkSync(oldIcon);
        } catch {
          // Ignore cleanup errors
        }
      }
    }
    record.iconFilename = safeIcon;
    record.storedIconRelPath = relIcon;
  }
  if (typeof updates.apkSize === 'number') {
    record.apkSize = updates.apkSize;
  }
  record.updatedAt = new Date().toISOString();
  writeStateNow();
  return record;
}

export function getRecentBuilds(limit = 12, filterUserId?: number): BuildRecord[] {
  const list = filterUserId
    ? state.builds.filter((b) => b.userId === filterUserId)
    : state.builds;
  return list.slice(0, limit);
}

export function getAllBuildsPaginated(
  offset = 0,
  limit = 8
): { total: number; items: BuildRecord[] } {
  return {
    total: state.builds.length,
    items: state.builds.slice(offset, offset + limit),
  };
}

export function findUserByQuery(query: string): TrackedBotUser | null {
  const clean = query.trim().replace(/^@/, '');
  if (!clean) return null;

  if (/^\d+$/.test(clean) && state.users[clean]) {
    return state.users[clean];
  }

  const lower = clean.toLowerCase();
  for (const user of Object.values(state.users)) {
    if (user.username && user.username.toLowerCase() === lower) {
      return user;
    }
  }
  return null;
}

export function setUserBanned(
  targetQuery: string,
  banned: boolean,
  banReason?: string
): { ok: boolean; user?: TrackedBotUser; message: string } {
  const clean = targetQuery.trim().replace(/^@/, '');
  if (!clean) {
    return { ok: false, message: 'Please provide a valid User ID or @username.' };
  }

  if ((PRIMARY_ADMIN_USERNAMES as readonly string[]).includes(clean.toLowerCase())) {
    return { ok: false, message: 'Protected Primary Admins cannot be banned.' };
  }

  let user = findUserByQuery(clean);
  if (!user && /^\d+$/.test(clean)) {
    const numId = Number(clean);
    if (isBotAdmin({ id: numId })) {
      return { ok: false, message: 'Admins cannot be banned. Remove admin role first.' };
    }
    const now = new Date().toISOString();
    user = {
      userId: numId,
      joinedAt: now,
      lastActiveAt: now,
      totalBuilds: 0,
      buildsByYear: {},
      dailyDate: todayKey(),
      dailyCount: 0,
      banned,
      banReason,
    };
    state.users[clean] = user;
    writeStateNow();
    return {
      ok: true,
      user,
      message: banned ? `User ${clean} has been banned.` : `User ${clean} has been unbanned.`,
    };
  }

  if (!user) {
    return { ok: false, message: `User "${targetQuery}" not found in user history.` };
  }

  if (isBotAdmin({ id: user.userId, username: user.username })) {
    return { ok: false, message: 'Admins cannot be banned. Remove admin role first.' };
  }

  user.banned = banned;
  user.banReason = banned ? banReason : undefined;
  writeStateNow();
  return {
    ok: true,
    user,
    message: banned
      ? `Banned ${user.username ? '@' + user.username : user.userId}.`
      : `Unbanned ${user.username ? '@' + user.username : user.userId}.`,
  };
}

export function addExtraAdmin(
  targetQuery: string,
  addedBy?: string
): { ok: boolean; message: string } {
  const clean = targetQuery.trim().replace(/^@/, '');
  if (!clean) {
    return { ok: false, message: 'Send a valid numeric User ID or @username.' };
  }
  const lower = clean.toLowerCase();
  if ((PRIMARY_ADMIN_USERNAMES as readonly string[]).includes(lower)) {
    return { ok: false, message: `@${clean} is already a Primary Super Admin.` };
  }

  const matchedUser = findUserByQuery(clean);
  const numericId = /^\d+$/.test(clean) ? Number(clean) : matchedUser?.userId;
  const uname = !/^\d+$/.test(clean) ? lower : matchedUser?.username?.toLowerCase();

  const exists = state.extraAdmins.some(
    (e) =>
      (numericId !== undefined && e.userId === numericId) ||
      (uname !== undefined && e.username?.toLowerCase() === uname)
  );
  if (exists) {
    return { ok: false, message: `${uname ? '@' + uname : clean} is already an Admin.` };
  }

  state.extraAdmins.push({
    userId: numericId,
    username: uname,
    addedBy,
    addedAt: new Date().toISOString(),
  });
  writeStateNow();
  return {
    ok: true,
    message: `Added Admin: ${uname ? '@' + uname : numericId}`,
  };
}

export function removeExtraAdmin(targetQuery: string): { ok: boolean; message: string } {
  const clean = targetQuery.trim().replace(/^@/, '');
  const lower = clean.toLowerCase();
  if ((PRIMARY_ADMIN_USERNAMES as readonly string[]).includes(lower)) {
    return { ok: false, message: 'Primary Super Admins cannot be removed.' };
  }
  const numericId = /^\d+$/.test(clean) ? Number(clean) : undefined;
  if (numericId !== undefined && Object.values(state.boundAdminIds).includes(numericId)) {
    return { ok: false, message: 'Primary Super Admins cannot be removed.' };
  }

  const before = state.extraAdmins.length;
  state.extraAdmins = state.extraAdmins.filter(
    (e) =>
      !(
        (numericId !== undefined && e.userId === numericId) ||
        (e.username && e.username.toLowerCase() === lower)
      )
  );
  if (state.extraAdmins.length === before) {
    return { ok: false, message: `No extra admin matched "${targetQuery}".` };
  }
  writeStateNow();
  return { ok: true, message: `Removed admin privileges for ${clean}.` };
}

export function toggleMaintenanceMode(): boolean {
  state.maintenanceMode = !state.maintenanceMode;
  writeStateNow();
  return state.maintenanceMode;
}

export function toggleUserAiLogo(): boolean {
  state.aiLogoEnabledForUsers = !state.aiLogoEnabledForUsers;
  writeStateNow();
  return state.aiLogoEnabledForUsers;
}

export function setBrandBadgeStyle(style: BrandAdStyle): BrandAdStyle {
  state.brandBadgeStyle = style;
  writeStateNow();
  return state.brandBadgeStyle;
}

export function setBrandAdPreset(preset: BrandAdPreset): BrandAdPreset {
  state.brandAdPreset = preset;
  writeStateNow();
  return state.brandAdPreset;
}

export function setBrandAdPosition(pos: BrandAdPosition): BrandAdPosition {
  state.brandAdPosition = pos;
  writeStateNow();
  return state.brandAdPosition;
}

export function setBrandAdCorner(corner: BrandAdCorner): BrandAdCorner {
  state.brandAdCorner = corner;
  writeStateNow();
  return state.brandAdCorner;
}

export function setBrandBadgeUrl(url: string): { ok: boolean; message: string } {
  const trimmed = (url || '').trim();
  if (!/^https?:\/\/[^\s]{4,}$/i.test(trimmed)) {
    return {
      ok: false,
      message: 'Please send a valid link starting with https:// or http://',
    };
  }
  state.brandBadgeUrl = trimmed.slice(0, 300);
  writeStateNow();
  return { ok: true, message: `Updated Ad Link to:\n${state.brandBadgeUrl}` };
}

export function setBrandBadgeLabel(label: string): { ok: boolean; message: string } {
  const trimmed = (label || '').trim();
  if (!trimmed || trimmed.length > 60) {
    return { ok: false, message: 'Label must be 1–60 characters.' };
  }
  state.brandBadgeLabel = trimmed;
  writeStateNow();
  return { ok: true, message: `Updated Ad Badge Label to: ${state.brandBadgeLabel}` };
}

export function setBrandBadgeLogoText(logoText: string): string {
  state.brandBadgeLogoText = (logoText || '').trim().slice(0, 4);
  if (state.brandBadgeLogoText) {
    state.brandBadgeLogoDataUrl = '';
  }
  writeStateNow();
  return state.brandBadgeLogoText;
}

export function setBrandBadgeLogoDataUrl(dataUrl: string): string {
  state.brandBadgeLogoDataUrl =
    typeof dataUrl === 'string' && dataUrl.startsWith('data:image/')
      ? dataUrl.slice(0, 80_000)
      : '';
  writeStateNow();
  return state.brandBadgeLogoDataUrl;
}

export function getStudioPolicyConfig() {
  return {
    aiLogoEnabledForUsers: state.aiLogoEnabledForUsers,
    brandBadgeEnabled: true as const,
    brandBadgeUrl: state.brandBadgeUrl,
    brandBadgeLabel: state.brandBadgeLabel,
    brandBadgeStyle: state.brandBadgeStyle,
    brandBadgeLogoText: state.brandBadgeLogoText || '',
    brandBadgeLogoDataUrl: state.brandBadgeLogoDataUrl || '',
    brandAdPreset: state.brandAdPreset,
    brandAdPosition: state.brandAdPosition,
    brandAdCorner: state.brandAdCorner,
    dailyLimitPerUser: FREE_DAILY_BUILD_LIMIT,
  };
}

export function exportFullStateBackup(): Buffer {
  const payload = {
    exportedAt: new Date().toISOString(),
    studioPolicy: getStudioPolicyConfig(),
    totalApksBuilt: state.totalApksBuilt,
    extraAdmins: state.extraAdmins,
    users: Object.values(state.users),
    builds: state.builds,
    securityLogs: state.securityLogs,
  };
  return Buffer.from(JSON.stringify(payload, null, 2), 'utf8');
}

export function restoreFullStateBackup(rawJson: string): { ok: boolean; message: string } {
  try {
    const parsed = JSON.parse(rawJson) as {
      studioPolicy?: Partial<BotAdminState>;
      totalApksBuilt?: number;
      extraAdmins?: ExtraAdminEntry[];
      users?: TrackedBotUser[];
      builds?: BuildRecord[];
      securityLogs?: SecurityAuditEvent[];
    };
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, message: 'Invalid backup file structure.' };
    }

    let restoredUsers = 0;
    if (Array.isArray(parsed.users)) {
      for (const u of parsed.users) {
        if (!u || typeof u.userId !== 'number') continue;
        state.users[String(u.userId)] = sanitizeTrackedUser({
          ...state.users[String(u.userId)],
          ...u,
          buildsByYear: u.buildsByYear || state.users[String(u.userId)]?.buildsByYear || {},
        });
        restoredUsers += 1;
      }
    }

    if (parsed.studioPolicy && typeof parsed.studioPolicy === 'object') {
      const p = parsed.studioPolicy;
      if (typeof p.aiLogoEnabledForUsers === 'boolean') {
        state.aiLogoEnabledForUsers = p.aiLogoEnabledForUsers;
      }
      if (typeof p.brandBadgeUrl === 'string' && /^https?:\/\//i.test(p.brandBadgeUrl)) {
        state.brandBadgeUrl = p.brandBadgeUrl;
      }
      if (typeof p.brandBadgeLabel === 'string' && p.brandBadgeLabel.trim()) {
        state.brandBadgeLabel = p.brandBadgeLabel.trim().slice(0, 60);
      }
      if (
        p.brandBadgeStyle === 'corner' ||
        p.brandBadgeStyle === 'wide' ||
        p.brandBadgeStyle === 'banner' ||
        p.brandBadgeStyle === 'mini_logo'
      ) {
        state.brandBadgeStyle = p.brandBadgeStyle;
      }
      if (typeof p.brandBadgeLogoText === 'string') {
        state.brandBadgeLogoText = p.brandBadgeLogoText.trim().slice(0, 4);
      }
      if (typeof p.brandBadgeLogoDataUrl === 'string' && p.brandBadgeLogoDataUrl.startsWith('data:image/')) {
        state.brandBadgeLogoDataUrl = p.brandBadgeLogoDataUrl.slice(0, 80_000);
      }
    }

    state.brandBadgeEnabled = true;
    state.dailyLimitPerUser = FREE_DAILY_BUILD_LIMIT;

    if (typeof parsed.totalApksBuilt === 'number') {
      state.totalApksBuilt = Math.max(state.totalApksBuilt, parsed.totalApksBuilt);
    }
    if (Array.isArray(parsed.extraAdmins)) {
      for (const ea of parsed.extraAdmins) {
        if (
          !state.extraAdmins.some(
            (x) =>
              (ea.userId && x.userId === ea.userId) ||
              (ea.username && x.username === ea.username)
          )
        ) {
          state.extraAdmins.push(ea);
        }
      }
    }
    if (Array.isArray(parsed.builds)) {
      for (const b of parsed.builds) {
        if (b?.buildId && !state.builds.some((x) => x.buildId === b.buildId)) {
          state.builds.push(b);
        }
      }
      state.builds.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }
    if (Array.isArray(parsed.securityLogs)) {
      for (const s of parsed.securityLogs) {
        if (s?.id && !state.securityLogs.some((x) => x.id === s.id)) {
          state.securityLogs.push(s);
        }
      }
      state.securityLogs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }

    writeStateNow();
    return {
      ok: true,
      message: `Restored backup cleanly (${restoredUsers} user(s), ${state.builds.length} build record(s)).`,
    };
  } catch {
    return { ok: false, message: 'Could not parse JSON backup file.' };
  }
}

export interface StructuredCloudSnapshot {
  totalApksBuilt: number;
  studioPolicy: ReturnType<typeof getStudioPolicyConfig>;
  extraAdmins: ExtraAdminEntry[];
  users: TrackedBotUser[];
  builds: BuildRecord[];
}

export function exportStructuredCloudSnapshot(): StructuredCloudSnapshot {
  return structuredClone({
    totalApksBuilt: state.totalApksBuilt,
    studioPolicy: getStudioPolicyConfig(),
    extraAdmins: state.extraAdmins.slice(0, 50),
    users: Object.values(state.users).slice(0, 500),
    builds: state.builds.slice(0, 120),
  });
}

export function restoreFromStructuredSnapshot(
  snap: Partial<StructuredCloudSnapshot>
): { ok: boolean; message: string } {
  if (!snap || typeof snap !== 'object') {
    return { ok: false, message: 'Invalid cloud backup snapshot.' };
  }
  return restoreFullStateBackup(JSON.stringify(snap));
}

export function getAdminStats() {
  const allUsers = Object.values(state.users);
  const today = todayKey();
  const yr = yearKey();
  const activeToday = allUsers.filter((u) => u.lastActiveAt.startsWith(today)).length;
  const bannedCount = allUsers.filter((u) => u.banned).length;
  const buildsThisYear = allUsers.reduce((acc, u) => acc + (u.buildsByYear?.[yr] || 0), 0);
  const recentUsers = [...allUsers]
    .sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))
    .slice(0, 15);

  return {
    currentYear: yr,
    totalUsers: allUsers.length,
    activeToday,
    bannedCount,
    totalApksBuilt: state.totalApksBuilt,
    buildsThisYear,
    maintenanceMode: state.maintenanceMode,
    dailyLimitPerUser: FREE_DAILY_BUILD_LIMIT,
    aiLogoEnabledForUsers: state.aiLogoEnabledForUsers,
    brandBadgeEnabled: true as const,
    brandBadgeUrl: state.brandBadgeUrl,
    brandBadgeLabel: state.brandBadgeLabel,
    brandBadgeStyle: state.brandBadgeStyle,
    brandBadgeLogoText: state.brandBadgeLogoText || '',
    brandBadgeLogoDataUrl: state.brandBadgeLogoDataUrl || '',
    brandAdPreset: state.brandAdPreset,
    brandAdPosition: state.brandAdPosition,
    brandAdCorner: state.brandAdCorner,
    extraAdmins: state.extraAdmins,
    recentUsers,
  };
}
