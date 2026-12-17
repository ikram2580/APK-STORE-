import crypto from 'crypto';
import { App, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CONFIG_PATH = path.resolve(__dirname, '..', 'firebase-applet-config.json');
const DATA_DIR = path.resolve(__dirname, 'data');
const HOST_SESSIONS_FILE = path.join(DATA_DIR, 'host-sessions.json');
const VERIFIER_APP_NAME = 'id-token-verifier';

export const HOST_EMAIL = 'ikramxtm@gmail.com';
const HOST_SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 180; // 180 days
const PAIRING_CODE_TTL_MS = 1000 * 60 * 5; // 5 minutes
const MAX_HOST_SESSIONS = 25;
const MAX_PAIRING_ATTEMPTS = 8;

export interface HostVerifiedPrincipal {
  email: string;
  uid: string;
  method: 'firebase_id_token' | 'host_session_token';
}

interface StoredHostSessionRecord {
  id: string;
  tokenHash: string;
  email: string;
  label: string;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string;
}

interface StoredHostSessionFile {
  sessions: StoredHostSessionRecord[];
}

interface PendingPairingCodeEntry {
  id: string;
  codeHash: Buffer;
  email: string;
  label: string;
  createdAt: number;
  expiresAt: number;
}

let verifierApp: App | null = null;
const pendingPairingCodes = new Map<string, PendingPairingCodeEntry>();
let consecutivePairingFailures = 0;

function readAppletProjectId(): string | null {
  try {
    if (!fs.existsSync(CONFIG_PATH)) return null;
    const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) as { projectId?: string };
    const projectId = (raw.projectId || '').trim();
    if (!projectId || projectId === 'remixed-project-id') return null;
    return projectId;
  } catch {
    return null;
  }
}

function getVerifierApp(): App {
  if (verifierApp) return verifierApp;
  const projectId = readAppletProjectId();
  if (!projectId) {
    throw new Error('Firebase project is not configured');
  }
  const existing = getApps().find((a) => a.name === VERIFIER_APP_NAME);
  verifierApp = existing ?? initializeApp({ projectId }, VERIFIER_APP_NAME);
  return verifierApp;
}

function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

function sha256Hex(value: string): string {
  return sha256Buffer(value).toString('hex');
}

function ensurePrivateDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

function loadSessionRecords(): StoredHostSessionRecord[] {
  try {
    if (!fs.existsSync(HOST_SESSIONS_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(HOST_SESSIONS_FILE, 'utf8')) as Partial<StoredHostSessionFile>;
    if (!Array.isArray(parsed.sessions)) return [];
    const now = Date.now();
    return parsed.sessions.filter(
      (s) =>
        s &&
        typeof s.tokenHash === 'string' &&
        /^[a-f0-9]{64}$/i.test(s.tokenHash) &&
        typeof s.email === 'string' &&
        s.email.toLowerCase() === HOST_EMAIL.toLowerCase() &&
        new Date(s.expiresAt).getTime() > now
    );
  } catch {
    return [];
  }
}

function saveSessionRecords(records: StoredHostSessionRecord[]): void {
  ensurePrivateDataDir();
  const payload = JSON.stringify({ sessions: records.slice(0, MAX_HOST_SESSIONS) }, null, 2);
  const tmpFile = `${HOST_SESSIONS_FILE}.tmp`;
  fs.writeFileSync(tmpFile, payload, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpFile, HOST_SESSIONS_FILE);
  try {
    fs.chmodSync(HOST_SESSIONS_FILE, 0o600);
  } catch {
    // ignore chmod failures on restricted filesystems
  }
}

export function issueHostSessionToken(label = 'Vexo Mobile App'): {
  token: string;
  email: string;
  expiresAt: string;
} {
  const token = `vxs_${crypto.randomBytes(32).toString('hex')}`;
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + HOST_SESSION_TTL_MS).toISOString();
  const cleanLabel = (label || 'Vexo Mobile App').trim().slice(0, 80) || 'Vexo Mobile App';

  const existing = loadSessionRecords();
  existing.unshift({
    id: `hs_${crypto.randomBytes(4).toString('hex')}`,
    tokenHash: sha256Hex(token),
    email: HOST_EMAIL,
    label: cleanLabel,
    createdAt: nowIso,
    expiresAt,
    lastUsedAt: nowIso,
  });

  saveSessionRecords(existing);
  return {
    token,
    email: HOST_EMAIL,
    expiresAt,
  };
}

export function verifyHostSessionToken(token: string): HostVerifiedPrincipal | null {
  const clean = (token || '').trim();
  if (!/^vxs_[a-f0-9]{64}$/i.test(clean)) return null;

  const candidateBuf = sha256Buffer(clean);
  const records = loadSessionRecords();
  let matched: StoredHostSessionRecord | null = null;

  for (const rec of records) {
    const storedBuf = Buffer.from(rec.tokenHash, 'hex');
    if (
      storedBuf.length === candidateBuf.length &&
      crypto.timingSafeEqual(storedBuf, candidateBuf)
    ) {
      matched = rec;
    }
  }

  if (!matched) return null;

  // Throttle disk writes for lastUsedAt updates (at most once per 10 minutes)
  const lastUsedMs = new Date(matched.lastUsedAt).getTime();
  if (!Number.isFinite(lastUsedMs) || Date.now() - lastUsedMs > 10 * 60 * 1000) {
    matched.lastUsedAt = new Date().toISOString();
    try {
      saveSessionRecords(records);
    } catch {
      // non-fatal
    }
  }

  return {
    email: matched.email,
    uid: `host:${matched.id}`,
    method: 'host_session_token',
  };
}

export function getActiveHostSessionCount(): number {
  return loadSessionRecords().length;
}

export function revokeAllHostSessions(): number {
  const existing = loadSessionRecords();
  const count = existing.length;
  pendingPairingCodes.clear();
  consecutivePairingFailures = 0;
  try {
    if (fs.existsSync(HOST_SESSIONS_FILE)) {
      saveSessionRecords([]);
    }
  } catch {
    // ignore write failures
  }
  return count;
}

function pruneExpiredPairingCodes(): void {
  const now = Date.now();
  for (const [id, entry] of pendingPairingCodes.entries()) {
    if (entry.expiresAt <= now) {
      pendingPairingCodes.delete(id);
    }
  }
}

export function createHostPairingCode(label = 'Vexo Mobile App'): {
  code: string;
  expiresInSeconds: number;
  email: string;
} {
  pruneExpiredPairingCodes();
  consecutivePairingFailures = 0;

  // Keep at most 5 active pending pairing codes
  while (pendingPairingCodes.size >= 5) {
    const oldestKey = pendingPairingCodes.keys().next().value;
    if (!oldestKey) break;
    pendingPairingCodes.delete(oldestKey);
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const id = `pc_${crypto.randomBytes(6).toString('hex')}`;
  pendingPairingCodes.set(id, {
    id,
    codeHash: sha256Buffer(code),
    email: HOST_EMAIL,
    label: (label || 'Vexo Mobile App').trim().slice(0, 80) || 'Vexo Mobile App',
    createdAt: Date.now(),
    expiresAt: Date.now() + PAIRING_CODE_TTL_MS,
  });

  return {
    code,
    expiresInSeconds: Math.floor(PAIRING_CODE_TTL_MS / 1000),
    email: HOST_EMAIL,
  };
}

export function redeemHostPairingCode(rawCode: string): {
  email: string;
  token: string;
  expiresAt: string;
} | null {
  pruneExpiredPairingCodes();
  const cleaned = (rawCode || '').replace(/\D+/g, '').trim();
  if (!/^\d{6}$/.test(cleaned) || pendingPairingCodes.size === 0) {
    consecutivePairingFailures += 1;
    if (consecutivePairingFailures >= MAX_PAIRING_ATTEMPTS) {
      pendingPairingCodes.clear();
      consecutivePairingFailures = 0;
    }
    return null;
  }

  const candidateBuf = sha256Buffer(cleaned);
  let matchedId: string | null = null;
  let matchedLabel = 'Vexo Mobile App';

  for (const [id, entry] of pendingPairingCodes.entries()) {
    if (
      entry.codeHash.length === candidateBuf.length &&
      crypto.timingSafeEqual(entry.codeHash, candidateBuf)
    ) {
      matchedId = id;
      matchedLabel = entry.label;
    }
  }

  if (!matchedId) {
    consecutivePairingFailures += 1;
    if (consecutivePairingFailures >= MAX_PAIRING_ATTEMPTS) {
      pendingPairingCodes.clear();
      consecutivePairingFailures = 0;
    }
    return null;
  }

  // Single-use: invalidate immediately on match
  pendingPairingCodes.delete(matchedId);
  consecutivePairingFailures = 0;
  return issueHostSessionToken(matchedLabel);
}

export async function verifyHostBearerToken(
  authHeader?: string
): Promise<HostVerifiedPrincipal | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) return null;

  if (token.startsWith('vxs_')) {
    return verifyHostSessionToken(token);
  }

  try {
    const app = getVerifierApp();
    // verifyIdToken(token) works without IAM permissions on Google-hosted projects
    const decoded = await getAuth(app).verifyIdToken(token);
    if (!decoded.email_verified) return null;
    if ((decoded.email || '').toLowerCase() !== HOST_EMAIL.toLowerCase()) return null;
    return {
      email: decoded.email || HOST_EMAIL,
      uid: decoded.uid,
      method: 'firebase_id_token',
    };
  } catch {
    return null;
  }
}
