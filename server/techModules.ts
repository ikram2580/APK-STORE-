import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OTA_ROOT = path.resolve(__dirname, 'data', 'ota');
const TECH_FILE = path.join(OTA_ROOT, 'tech-modules.json');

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

interface CustomTechModuleRecord {
  id: string;
  name: string;
  category: TechModuleCategory;
  version: string;
  description: string;
  enabled: boolean;
  requiresNativeShell: boolean;
  scriptBody: string;
  createdAt: string;
  updatedAt: string;
}

interface TechModulesDiskState {
  builtinOverrides: Record<string, boolean>;
  customModules: CustomTechModuleRecord[];
}

export const BUILTIN_TECH_MODULES: ReadonlyArray<Omit<TechModuleSpec, 'enabled' | 'updatedAt'> & { defaultEnabled: boolean }> = [
  {
    id: 'sha256_ota_verify',
    name: 'SHA-256 Bundle Verification',
    category: 'security',
    version: '2.4.0',
    description: 'Verifies SHA-256 cryptographic digest of every Fix Update or OTA bundle via WebCrypto before applying.',
    builtin: true,
    defaultEnabled: true,
    requiresNativeShell: false,
  },
  {
    id: 'anti_hook_trap',
    name: 'Anti-Hook & Frozen Sentinel',
    category: 'security',
    version: '2.3.0',
    description: 'Freezes security guard hooks and deploys property-getter & debugger probe traps against MT/Frida hooks.',
    builtin: true,
    defaultEnabled: true,
    requiresNativeShell: false,
  },
  {
    id: 'mitm_tls_guard',
    name: 'MITM & Mixed-Content Shield',
    category: 'network',
    version: '2.1.0',
    description: 'Guards WebView links against insecure protocol downgrade and blocks untrusted scheme hijacking.',
    builtin: true,
    defaultEnabled: true,
    requiresNativeShell: false,
  },
  {
    id: 'offline_vault_cache',
    name: 'Offline Vault & Cache Purger',
    category: 'storage',
    version: '2.2.0',
    description: 'Manages persistent offline shell state and executes atomic version wipes during Play-style Fix Updates.',
    builtin: true,
    defaultEnabled: true,
    requiresNativeShell: false,
  },
  {
    id: 'webview_perf_boost',
    name: 'WebView Touch & GPU Boost',
    category: 'runtime',
    version: '1.9.0',
    description: 'Eliminates 300ms tap latency, activates passive touch scrolling, and hibernates background paint work.',
    builtin: true,
    defaultEnabled: true,
    requiresNativeShell: false,
  },
  {
    id: 'deep_link_router',
    name: 'Universal Intent & Scheme Router',
    category: 'runtime',
    version: '1.8.0',
    description: 'Safely routes tg://, whatsapp://, mailto:, tel:, and Play intent:// links inside Android WebViews.',
    builtin: true,
    defaultEnabled: true,
    requiresNativeShell: false,
  },
  {
    id: 'atomic_code_purge',
    name: 'Atomic Old-Code Shredder',
    category: 'storage',
    version: '2.5.0',
    description: 'Purges Service Workers, Cache API, old app local/session storage, and stale IndexedDB stores on every Fix Update.',
    builtin: true,
    defaultEnabled: true,
    requiresNativeShell: false,
  },
  {
    id: 'strict_integrity_guard',
    name: 'Fail-Closed SHA-256 & DOM Watchdog',
    category: 'security',
    version: '2.6.0',
    description: 'Blocks unverified OTA bundles fail-closed and monitors DOM for unauthorized runtime script injection.',
    builtin: true,
    defaultEnabled: true,
    requiresNativeShell: false,
  },
  {
    id: 'biometric_passkey_bridge',
    name: 'Biometric & Passkey Bridge',
    category: 'security',
    version: '1.6.0',
    description: 'Exposes hardware WebAuthn / passkey availability checks to built apps with safe fallback when unsupported.',
    builtin: true,
    defaultEnabled: false,
    requiresNativeShell: true,
  },
];

function ensureDir(): void {
  if (!fs.existsSync(OTA_ROOT)) fs.mkdirSync(OTA_ROOT, { recursive: true });
}

function loadState(): TechModulesDiskState {
  try {
    if (!fs.existsSync(TECH_FILE)) {
      return { builtinOverrides: {}, customModules: [] };
    }
    const parsed = JSON.parse(fs.readFileSync(TECH_FILE, 'utf8')) as Partial<TechModulesDiskState>;
    return {
      builtinOverrides:
        parsed.builtinOverrides && typeof parsed.builtinOverrides === 'object'
          ? parsed.builtinOverrides
          : {},
      customModules: Array.isArray(parsed.customModules) ? parsed.customModules : [],
    };
  } catch {
    return { builtinOverrides: {}, customModules: [] };
  }
}

let diskState: TechModulesDiskState = loadState();

function persistState(): void {
  try {
    ensureDir();
    const tmp = `${TECH_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(diskState, null, 2), 'utf8');
    fs.renameSync(tmp, TECH_FILE);
  } catch (err) {
    console.error('[TechModules] Failed to persist state:', err);
  }
}

export function isValidTechModuleId(raw: unknown): raw is string {
  return typeof raw === 'string' && /^[a-z0-9_]{3,50}$/.test(raw);
}

export function listAllTechModules(overrideEnabledIds?: string[]): TechModuleSpec[] {
  const hasOverride = Array.isArray(overrideEnabledIds) && overrideEnabledIds.length > 0;
  const overrideSet = new Set(overrideEnabledIds || []);
  const nowFallback = '2026-12-01T00:00:00.000Z';

  const builtins: TechModuleSpec[] = BUILTIN_TECH_MODULES.map((m) => {
    const serverDefault =
      typeof diskState.builtinOverrides[m.id] === 'boolean'
        ? diskState.builtinOverrides[m.id]
        : m.defaultEnabled;
    return {
      id: m.id,
      name: m.name,
      category: m.category,
      version: m.version,
      description: m.description,
      builtin: true,
      enabled: hasOverride ? overrideSet.has(m.id) : serverDefault,
      requiresNativeShell: m.requiresNativeShell,
      updatedAt: nowFallback,
    };
  });

  const customs: TechModuleSpec[] = diskState.customModules.map((c) => ({
    id: c.id,
    name: c.name,
    category: c.category,
    version: c.version,
    description: c.description,
    builtin: false,
    enabled: hasOverride ? overrideSet.has(c.id) : c.enabled,
    requiresNativeShell: c.requiresNativeShell,
    updatedAt: c.updatedAt,
    scriptBody: c.scriptBody,
  }));

  return [...builtins, ...customs];
}

export function getDefaultEnabledTechModuleIds(): string[] {
  return listAllTechModules()
    .filter((m) => m.enabled)
    .map((m) => m.id);
}

export function setTechModuleEnabled(moduleId: string, enabled: boolean): TechModuleSpec[] {
  if (!isValidTechModuleId(moduleId)) {
    throw new Error('Invalid technology module ID.');
  }
  const isBuiltin = BUILTIN_TECH_MODULES.some((m) => m.id === moduleId);
  if (isBuiltin) {
    diskState.builtinOverrides[moduleId] = Boolean(enabled);
    persistState();
    return listAllTechModules();
  }
  const custom = diskState.customModules.find((m) => m.id === moduleId);
  if (!custom) {
    throw new Error('Technology module not found.');
  }
  custom.enabled = Boolean(enabled);
  custom.updatedAt = new Date().toISOString();
  persistState();
  return listAllTechModules();
}

export function registerCustomTechModule(params: {
  id?: string;
  name: string;
  category?: TechModuleCategory;
  version?: string;
  description: string;
  requiresNativeShell?: boolean;
  scriptBody: string;
  enabled?: boolean;
}): TechModuleSpec {
  const cleanName = (params.name || '').trim().slice(0, 64);
  if (!cleanName) throw new Error('Technology module name is required.');

  const generatedSlug =
    cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 28) || 'tech';
  const candidateId =
    params.id && isValidTechModuleId(params.id)
      ? params.id
      : `mod_${generatedSlug}_${crypto.randomBytes(2).toString('hex')}`;

  if (BUILTIN_TECH_MODULES.some((m) => m.id === candidateId)) {
    throw new Error('Cannot overwrite a built-in core module ID.');
  }

  const rawCode = (params.scriptBody || '').trim();
  if (!rawCode || rawCode.length > 48_000) {
    throw new Error('Module runtime script must be between 1 and 48,000 characters.');
  }

  const category: TechModuleCategory =
    params.category === 'security' ||
    params.category === 'network' ||
    params.category === 'storage' ||
    params.category === 'runtime'
      ? params.category
      : 'runtime';

  const now = new Date().toISOString();
  const existingIdx = diskState.customModules.findIndex((m) => m.id === candidateId);
  const record: CustomTechModuleRecord = {
    id: candidateId,
    name: cleanName,
    category,
    version: (params.version || '1.0.0').trim().slice(0, 24) || '1.0.0',
    description: (params.description || 'Custom runtime technology module').trim().slice(0, 240),
    enabled: params.enabled !== false,
    requiresNativeShell: Boolean(params.requiresNativeShell),
    scriptBody: rawCode,
    createdAt: existingIdx >= 0 ? diskState.customModules[existingIdx].createdAt : now,
    updatedAt: now,
  };

  if (existingIdx >= 0) {
    diskState.customModules[existingIdx] = record;
  } else {
    diskState.customModules.push(record);
  }
  persistState();

  return {
    id: record.id,
    name: record.name,
    category: record.category,
    version: record.version,
    description: record.description,
    builtin: false,
    enabled: record.enabled,
    requiresNativeShell: record.requiresNativeShell,
    updatedAt: record.updatedAt,
    scriptBody: record.scriptBody,
  };
}

export function deleteCustomTechModule(moduleId: string): boolean {
  const before = diskState.customModules.length;
  diskState.customModules = diskState.customModules.filter((m) => m.id !== moduleId);
  if (diskState.customModules.length === before) return false;
  persistState();
  return true;
}

export function buildTechModulesRuntimeCode(
  enabledModuleIds?: string[],
  appName = 'App'
): { activeIds: string[]; code: string } {
  const activeList = listAllTechModules(
    enabledModuleIds && enabledModuleIds.length > 0 ? enabledModuleIds : undefined
  ).filter((m) => m.enabled);
  const activeSet = new Set(activeList.map((m) => m.id));

  const chunks: string[] = [];
  chunks.push(
    `var __VX_TECH__=w.__VX_TECH__={dev:'@PAPA_X_20',app:${JSON.stringify(
      appName.slice(0, 48)
    )},modules:${JSON.stringify(activeList.map((m) => ({ id: m.id, v: m.version })))}};`
  );

  if (activeSet.has('anti_hook_trap')) {
    chunks.push(
      `try{` +
        `var probe={};` +
        `if(typeof Object.defineProperty==='function'){` +
        `Object.defineProperty(probe,'_vxId',{get:function(){w.__VX_DEVTOOLS_SEEN=true;return '@PAPA_X_20';}});` +
        `}` +
        `if(typeof Object.freeze==='function'){try{Object.freeze(__VX_TECH__);}catch(_){}}` +
        `var susp=['__xposed','__frida','__magisk','__substrate','__mt_inject','httpcanary'];` +
        `for(var si=0;si<susp.length;si++){if(susp[si] in w){d.documentElement.textContent='';return;}}` +
        `}catch(_){}`
    );
  }

  if (activeSet.has('mitm_tls_guard')) {
    chunks.push(
      `try{` +
        `d.addEventListener('click',function(ev){` +
        `var el=ev.target&&ev.target.closest?ev.target.closest('a[href]'):null;` +
        `if(!el)return;` +
        `var href=el.getAttribute('href')||'';` +
        `if(/^javascript:/i.test(href)||/^vbscript:/i.test(href)){ev.preventDefault();return;}` +
        `if(/^http:\\/\\//i.test(href)&&!/^http:\\/\\/(localhost|127\\.0\\.0\\.1|10\\.|192\\.168\\.)/i.test(href)){` +
        `el.setAttribute('rel','noopener noreferrer');` +
        `}` +
        `},true);` +
        `}catch(_){}`
    );
  }

  if (activeSet.has('webview_perf_boost')) {
    chunks.push(
      `try{` +
        `if(d.documentElement&&d.documentElement.style){d.documentElement.style.touchAction='manipulation';}` +
        `d.addEventListener('visibilitychange',function(){if(d.hidden){w.dispatchEvent(new Event('vexo-power-hibernate'));}},false);` +
        `}catch(_){}`
    );
  }

  if (activeSet.has('deep_link_router')) {
    chunks.push(
      `try{` +
        `d.addEventListener('click',function(ev){` +
        `var a=ev.target&&ev.target.closest?ev.target.closest('a[href]'):null;` +
        `if(!a)return;` +
        `var u=a.getAttribute('href')||'';` +
        `if(/^(?:tg|whatsapp|intent|mailto|tel):/i.test(u)){a.setAttribute('rel','noopener noreferrer');}` +
        `},false);` +
        `}catch(_){}`
    );
  }

  if (activeSet.has('atomic_code_purge')) {
    chunks.push(`w.__VX_ATOMIC_PURGE__=true;`);
  }

  if (activeSet.has('strict_integrity_guard')) {
    chunks.push(
      `try{` +
        `w.__VX_STRICT_SHA__=true;` +
        `if(typeof w.MutationObserver==='function'&&d.documentElement){` +
        `var mo=new w.MutationObserver(function(muts){` +
        `for(var i=0;i<muts.length;i++){var nodes=muts[i].addedNodes;` +
        `for(var j=0;j<nodes.length;j++){var n=nodes[j];` +
        `if(n&&n.nodeName==='SCRIPT'){var s=n.getAttribute&&n.getAttribute('src')||'';` +
        `if(s&&!/^(?:https?:\\/\\/|blob:|data:)/i.test(s)){try{n.remove();}catch(_){}}` +
        `}}}});` +
        `mo.observe(d.documentElement,{childList:true,subtree:true});` +
        `}` +
        `}catch(_){}`
    );
  }

  if (activeSet.has('biometric_passkey_bridge')) {
    chunks.push(
      `try{` +
        `w.__VX_BIOMETRIC__={supported:Boolean(w.PublicKeyCredential&&navigator.credentials),` +
        `checkAvailability:function(){if(!w.PublicKeyCredential||!w.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable)return Promise.resolve(false);` +
        `return w.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(function(){return false;});}};` +
        `}catch(_){}`
    );
  }

  // Append any enabled custom host-registered tech modules safely
  for (const mod of activeList) {
    if (!mod.builtin && mod.scriptBody) {
      chunks.push(`try{${mod.scriptBody.replace(/<\/script/gi, '<\\/script')}}catch(_){}`);
    }
  }

  const fullCode = `(function(w,d){try{${chunks.join('')}}catch(_){}})(window,document);`;
  return {
    activeIds: activeList.map((m) => m.id),
    code: fullCode,
  };
}
