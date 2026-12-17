import crypto from 'crypto';
import path from 'path';
import zlib from 'zlib';
import AdmZip from 'adm-zip';

export interface ManifestPermissionInfo {
  name: string;
  shortName: string;
  risk: 'HIGH' | 'MEDIUM' | 'NORMAL';
}

export interface ManifestAnalysis {
  packageName: string;
  versionName: string;
  versionCode: string;
  minSdk: string;
  targetSdk: string;
  compileSdk: string;
  appLabel: string;
  debuggable: boolean;
  allowBackup: boolean | null;
  usesCleartextTraffic: boolean | null;
  launcherActivity: string;
  permissions: ManifestPermissionInfo[];
  activities: string[];
  services: string[];
  receivers: string[];
  providers: string[];
  deepLinks: string[];
  rawXml: string;
}

export interface DexAnalysis {
  dexFiles: string[];
  dexVersions: string[];
  totalClasses: number;
  customAppClassCount: number;
  totalMethods: number;
  totalStrings: number;
  detectedSdks: string[];
  customClassesPreview: string[];
  decompiledFiles: Array<{ relPath: string; content: string }>;
  webviewUrls: string[];
  securityIndicators: string[];
}

export interface ExtractedEndpoints {
  urls: string[];
  websockets: string[];
  firebaseProjects: string[];
  googleApiKeys: string[];
  admobIds: string[];
  telegramEndpoints: string[];
  domains: string[];
}

export interface ExtractionOutput {
  outputMode: 'html' | 'zip';
  decisionReason: string;
  archiveFormat: 'APK' | 'XAPK' | 'APKS' | 'AAB' | 'ZIP';
  originalFilename: string;
  inputSizeBytes: number;
  inputSha256: string;
  signingInfo: {
    hasV1Signature: boolean;
    hasV2OrV3Block: boolean;
    certFiles: string[];
    certSha256?: string;
  };
  frameworkStack: string[];
  nativeArchitectures: string[];
  nativeLibraries: string[];
  manifest: ManifestAnalysis;
  dex: DexAnalysis;
  endpoints: ExtractedEndpoints;
  assetStats: {
    totalFiles: number;
    htmlFiles: string[];
    jsFiles: string[];
    cssFiles: string[];
    imageFiles: string[];
    bundleFiles: string[];
    otherAssetsCount: number;
  };
  reportText: string;
  reportHtml: string;
  outputFilename: string;
  outputBytes: Buffer;
  outputMime: string;
  unifiedHtmlOutput?: {
    filename: string;
    bytes: Buffer;
  };
  zipOutput: {
    filename: string;
    bytes: Buffer;
  };
  companionReport?: {
    filename: string;
    bytes: Buffer;
  };
  telegramSummaryHtml: string;
}

const MAX_ARCHIVE_INSPECT_BYTES = 90 * 1024 * 1024;
const MAX_TEXT_FILE_BYTES = 6 * 1024 * 1024;
const MAX_DEX_BYTES = 35 * 1024 * 1024;
const MAX_SINGLE_HTML_BYTES = 8 * 1024 * 1024;
const MAX_INLINE_ASSET_BYTES = 2 * 1024 * 1024;
const MAX_DECOMPILED_CLASSES = 320;
const MAX_DEX_STRINGS_SCAN = 200_000;

const ANDROID_SDK_NAMES: Record<number, string> = {
  21: 'Android 5.0 (Lollipop)',
  22: 'Android 5.1',
  23: 'Android 6.0 (Marshmallow)',
  24: 'Android 7.0 (Nougat)',
  25: 'Android 7.1',
  26: 'Android 8.0 (Oreo)',
  27: 'Android 8.1',
  28: 'Android 9 (Pie)',
  29: 'Android 10',
  30: 'Android 11',
  31: 'Android 12',
  32: 'Android 12L',
  33: 'Android 13',
  34: 'Android 14',
  35: 'Android 15',
  36: 'Android 16',
};

const HIGH_RISK_PERMS = new Set([
  'READ_SMS',
  'SEND_SMS',
  'RECEIVE_SMS',
  'READ_CONTACTS',
  'WRITE_CONTACTS',
  'ACCESS_FINE_LOCATION',
  'ACCESS_BACKGROUND_LOCATION',
  'RECORD_AUDIO',
  'CAMERA',
  'READ_CALL_LOG',
  'SYSTEM_ALERT_WINDOW',
  'REQUEST_INSTALL_PACKAGES',
  'BIND_ACCESSIBILITY_SERVICE',
  'PACKAGE_USAGE_STATS',
  'MANAGE_EXTERNAL_STORAGE',
  'QUERY_ALL_PACKAGES',
]);

const MEDIUM_RISK_PERMS = new Set([
  'ACCESS_COARSE_LOCATION',
  'READ_EXTERNAL_STORAGE',
  'WRITE_EXTERNAL_STORAGE',
  'READ_MEDIA_IMAGES',
  'READ_MEDIA_VIDEO',
  'READ_PHONE_STATE',
  'RECEIVE_BOOT_COMPLETED',
  'POST_NOTIFICATIONS',
  'BLUETOOTH_CONNECT',
  'BLUETOOTH_SCAN',
  'USE_BIOMETRIC',
]);

const NOISY_URL_PREFIXES = [
  'http://schemas.android.com/',
  'https://schemas.android.com/',
  'http://www.w3.org/',
  'https://www.w3.org/',
  'http://ns.adobe.com/',
  'https://ns.adobe.com/',
  'http://xmlpull.org/',
  'https://xmlpull.org/',
  'http://java.sun.com/',
  'https://developer.android.com/',
  'https://goo.gl/',
  'https://play.google.com/store/apps/details',
  'https://pagead2.googlesyndication.com',
  'https://googleads.g.doubleclick.net',
  'https://app-measurement.com',
  'https://www.googletagmanager.com',
  'https://ssl.gstatic.com',
  'http://localhost',
  'https://localhost',
  'http://127.0.0.1',
];

const NOISY_CLASS_PREFIXES = [
  'android.',
  'androidx.',
  'com.google.android.',
  'com.google.firebase.',
  'com.google.gson.',
  'com.google.protobuf.',
  'com.google.common.',
  'kotlin.',
  'kotlinx.',
  'dalvik.',
  'java.',
  'javax.',
  'sun.',
  'org.apache.',
  'org.json.',
  'org.xml',
  'org.w3c.',
  'org.chromium.',
  'okhttp3.',
  'okio.',
  'retrofit2.',
  'com.bumptech.glide.',
  'com.squareup.',
  'io.reactivex.',
  'io.flutter.',
  'com.facebook.react.',
  'com.facebook.soloader.',
  'com.facebook.jni.',
  'com.facebook.hermes.',
  'com.unity3d.',
  'org.jetbrains.',
  'com.airbnb.lottie.',
  'com.getcapacitor.',
  'org.apache.cordova.',
];

function escHtml(s: string): string {
  return (s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escXmlAttr(s: string): string {
  return escHtml(s).replace(/\r?\n/g, ' ');
}

function safeHref(url: string): string | null {
  try {
    const u = new URL(url.trim());
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      return u.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function sanitizeArchivePath(raw: string): string | null {
  const parts = raw
    .replace(/\\/g, '/')
    .split('/')
    .map((p) => p.trim())
    .filter((p) => p && p !== '.' && p !== '..');
  if (parts.length === 0) return null;
  return parts.join('/');
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function sdkDisplay(sdkStr: string): string {
  const n = parseInt(sdkStr, 10);
  if (!Number.isFinite(n) || n <= 0) return sdkStr || 'Unknown';
  const label = ANDROID_SDK_NAMES[n];
  return label ? `API ${n} (${label})` : `API ${n}`;
}

function decodeStringPoolChunk(buf: Buffer, chunkOffset: number): string[] {
  const strings: string[] = [];
  if (chunkOffset + 28 > buf.length) return strings;

  const chunkType = buf.readUInt16LE(chunkOffset);
  if (chunkType !== 0x0001) return strings;
  const chunkSize = buf.readUInt32LE(chunkOffset + 4);
  const chunkEnd = Math.min(buf.length, chunkOffset + chunkSize);

  const stringCount = Math.min(buf.readUInt32LE(chunkOffset + 8), 150_000);
  const flags = buf.readUInt32LE(chunkOffset + 16);
  const stringsStart = buf.readUInt32LE(chunkOffset + 20);
  const isUtf8 = (flags & 0x100) !== 0;

  const offsetsBase = chunkOffset + 28;
  const dataBase = chunkOffset + stringsStart;
  if (dataBase >= chunkEnd) return strings;

  for (let i = 0; i < stringCount; i++) {
    const offPos = offsetsBase + i * 4;
    if (offPos + 4 > chunkEnd) break;
    const relOff = buf.readUInt32LE(offPos);
    let pos = dataBase + relOff;
    if (pos >= chunkEnd) {
      strings.push('');
      continue;
    }

    if (isUtf8) {
      // UTF-16 length (1 or 2 bytes)
      if (pos >= chunkEnd) {
        strings.push('');
        continue;
      }
      const u16First = buf[pos++];
      if ((u16First & 0x80) !== 0 && pos < chunkEnd) pos++;
      // UTF-8 byte length (1 or 2 bytes)
      if (pos >= chunkEnd) {
        strings.push('');
        continue;
      }
      let byteLen = buf[pos++];
      if ((byteLen & 0x80) !== 0) {
        if (pos >= chunkEnd) {
          strings.push('');
          continue;
        }
        byteLen = ((byteLen & 0x7f) << 8) | buf[pos++];
      }
      const endPos = Math.min(chunkEnd, pos + byteLen);
      strings.push(buf.subarray(pos, endPos).toString('utf8'));
    } else {
      // UTF-16LE length (2 or 4 bytes)
      if (pos + 2 > chunkEnd) {
        strings.push('');
        continue;
      }
      let charLen = buf.readUInt16LE(pos);
      pos += 2;
      if ((charLen & 0x8000) !== 0) {
        if (pos + 2 > chunkEnd) {
          strings.push('');
          continue;
        }
        charLen = ((charLen & 0x7fff) << 16) | buf.readUInt16LE(pos);
        pos += 2;
      }
      const endPos = Math.min(chunkEnd, pos + charLen * 2);
      strings.push(buf.subarray(pos, endPos).toString('utf16le'));
    }
  }

  return strings;
}

function decodeAxml(buf: Buffer): {
  xml: string;
  strings: string[];
  isAxml: boolean;
} {
  if (buf.length < 8) {
    return { xml: '', strings: [], isAxml: false };
  }
  const magicType = buf.readUInt16LE(0);
  if (magicType !== 0x0003) {
    // Maybe plaintext XML or protobuf AAB manifest
    const head = buf.subarray(0, 128).toString('utf8').trimStart();
    if (head.startsWith('<?xml') || head.startsWith('<manifest')) {
      return { xml: buf.toString('utf8'), strings: [], isAxml: false };
    }
    return { xml: '', strings: [], isAxml: false };
  }

  const totalSize = Math.min(buf.length, buf.readUInt32LE(4));
  const headerSize = buf.readUInt16LE(2);
  let pos = Math.max(8, headerSize);

  let strings: string[] = [];
  const nsPrefixByUri = new Map<string, string>();
  const lines: string[] = ['<?xml version="1.0" encoding="utf-8"?>'];
  let indent = 0;

  const getStr = (idx: number): string => {
    if (idx < 0 || idx >= strings.length) return '';
    return strings[idx] ?? '';
  };

  while (pos + 8 <= totalSize) {
    const chunkType = buf.readUInt16LE(pos);
    const chunkHdrSize = buf.readUInt16LE(pos + 2);
    const chunkSize = buf.readUInt32LE(pos + 4);
    if (chunkSize < 8 || pos + chunkSize > totalSize) break;

    if (chunkType === 0x0001) {
      strings = decodeStringPoolChunk(buf, pos);
    } else if (chunkType === 0x0100) {
      // START_NAMESPACE
      if (pos + 24 <= totalSize) {
        const prefixIdx = buf.readInt32LE(pos + 16);
        const uriIdx = buf.readInt32LE(pos + 20);
        const prefix = getStr(prefixIdx);
        const uri = getStr(uriIdx);
        if (prefix && uri) {
          nsPrefixByUri.set(uri, prefix);
        }
      }
    } else if (chunkType === 0x0102) {
      // START_TAG
      if (pos + 36 <= totalSize) {
        const nsIdx = buf.readInt32LE(pos + 16);
        const nameIdx = buf.readInt32LE(pos + 20);
        const attrStart = buf.readUInt16LE(pos + 24);
        const attrSize = Math.max(20, buf.readUInt16LE(pos + 26));
        const attrCount = Math.min(buf.readUInt16LE(pos + 28), 200);

        const tagNs = getStr(nsIdx);
        const tagPrefix = tagNs ? nsPrefixByUri.get(tagNs) : '';
        const tagName = (tagPrefix ? `${tagPrefix}:` : '') + (getStr(nameIdx) || 'tag');

        const attrs: string[] = [];
        if (indent === 0 && tagName === 'manifest') {
          for (const [uri, pfx] of nsPrefixByUri.entries()) {
            attrs.push(`xmlns:${pfx}="${escXmlAttr(uri)}"`);
          }
          if (!nsPrefixByUri.size) {
            attrs.push('xmlns:android="http://schemas.android.com/apk/res/android"');
          }
        }

        const attrBase = pos + Math.max(16 + attrStart, 36);
        for (let a = 0; a < attrCount; a++) {
          const ap = attrBase + a * attrSize;
          if (ap + 20 > pos + chunkSize) break;
          const aNsIdx = buf.readInt32LE(ap);
          const aNameIdx = buf.readInt32LE(ap + 4);
          const aRawIdx = buf.readInt32LE(ap + 8);
          const valueType = buf[ap + 15];
          const valueData = buf.readInt32LE(ap + 16);

          const aNs = getStr(aNsIdx);
          const aPfx = aNs ? nsPrefixByUri.get(aNs) || 'android' : '';
          const aName = getStr(aNameIdx) || `attr_${a}`;
          const fullName = aPfx ? `${aPfx}:${aName}` : aName;

          let renderedVal = '';
          if (aRawIdx >= 0 && aRawIdx < strings.length) {
            renderedVal = getStr(aRawIdx);
          } else if (valueType === 0x03) {
            renderedVal = getStr(valueData);
          } else if (valueType === 0x01) {
            renderedVal = `@0x${(valueData >>> 0).toString(16).padStart(8, '0')}`;
          } else if (valueType === 0x02) {
            renderedVal = `?0x${(valueData >>> 0).toString(16).padStart(8, '0')}`;
          } else if (valueType === 0x12) {
            renderedVal = valueData !== 0 ? 'true' : 'false';
          } else if (valueType === 0x10) {
            renderedVal = String(valueData);
          } else if (valueType === 0x11) {
            renderedVal = `0x${(valueData >>> 0).toString(16)}`;
          } else if (valueType >= 0x1c && valueType <= 0x1f) {
            renderedVal = `#${(valueData >>> 0).toString(16).padStart(8, '0')}`;
          } else if (valueType === 0x04) {
            const fb = Buffer.allocUnsafe(4);
            fb.writeInt32LE(valueData, 0);
            renderedVal = String(fb.readFloatBE(0));
          } else {
            renderedVal = String(valueData);
          }

          attrs.push(`${fullName}="${escXmlAttr(renderedVal)}"`);
        }

        const pad = '  '.repeat(indent);
        const attrJoined =
          attrs.length <= 2
            ? attrs.length
              ? ' ' + attrs.join(' ')
              : ''
            : '\n' + attrs.map((a) => `${pad}  ${a}`).join('\n');
        lines.push(`${pad}<${tagName}${attrJoined}>`);
        indent = Math.min(indent + 1, 24);
      }
    } else if (chunkType === 0x0103) {
      // END_TAG
      if (pos + 24 <= totalSize) {
        indent = Math.max(0, indent - 1);
        const nsIdx = buf.readInt32LE(pos + 16);
        const nameIdx = buf.readInt32LE(pos + 20);
        const tagNs = getStr(nsIdx);
        const tagPrefix = tagNs ? nsPrefixByUri.get(tagNs) : '';
        const tagName = (tagPrefix ? `${tagPrefix}:` : '') + (getStr(nameIdx) || 'tag');
        lines.push(`${'  '.repeat(indent)}</${tagName}>`);
      }
    }

    const advance = chunkSize > 0 ? chunkSize : Math.max(8, chunkHdrSize);
    pos += advance;
  }

  return { xml: lines.join('\n'), strings, isAxml: true };
}

function extractReadableStringsFromBinary(buf: Buffer): string[] {
  const found: string[] = [];
  const text = buf.toString('latin1');
  const re = /[ -~]{5,400}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null && found.length < 40_000) {
    found.push(m[0]);
  }
  return found;
}

function parseArscStringPool(buf: Buffer): string[] {
  if (buf.length < 16) return [];
  const type = buf.readUInt16LE(0);
  if (type !== 0x0002) return [];
  const headerSize = buf.readUInt16LE(2);
  let pos = Math.max(12, headerSize);
  while (pos + 8 <= buf.length) {
    const cType = buf.readUInt16LE(pos);
    const cSize = buf.readUInt32LE(pos + 4);
    if (cSize < 8 || pos + cSize > buf.length) break;
    if (cType === 0x0001) {
      return decodeStringPoolChunk(buf, pos);
    }
    pos += cSize;
  }
  return [];
}

function parseManifestFromXmlText(xml: string, fallbackStrings: string[]): ManifestAnalysis {
  const attr = (tagBlock: string, attrName: string): string => {
    const escaped = attrName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?:android:|\\b)${escaped}="([^"]*)"`, 'i');
    const m = re.exec(tagBlock);
    return m ? m[1] : '';
  };

  const manifestOpen = /<manifest\b[\s\S]*?>/i.exec(xml)?.[0] || '';
  const usesSdkTag = /<uses-sdk\b[\s\S]*?>/i.exec(xml)?.[0] || '';
  const appTag = /<application\b[\s\S]*?>/i.exec(xml)?.[0] || '';

  let packageName = attr(manifestOpen, 'package');
  if (!packageName && fallbackStrings.length > 0) {
    const pkgGuess = fallbackStrings.find((s) =>
      /^[a-z][a-z0-9_]*(\.[a-z0-9_]+){1,6}$/i.test(s) && !s.startsWith('android.')
    );
    if (pkgGuess) packageName = pkgGuess;
  }

  const versionName = attr(manifestOpen, 'versionName') || 'Unknown';
  const versionCode = attr(manifestOpen, 'versionCode') || 'Unknown';
  const compileSdk = attr(manifestOpen, 'compileSdkVersion') || '';
  const minSdk = attr(usesSdkTag, 'minSdkVersion') || 'Unknown';
  const targetSdk = attr(usesSdkTag, 'targetSdkVersion') || 'Unknown';

  let appLabel = attr(appTag, 'label');
  if (appLabel.startsWith('@0x')) appLabel = '';

  const dbgRaw = attr(appTag, 'debuggable').toLowerCase();
  const backupRaw = attr(appTag, 'allowBackup').toLowerCase();
  const clearRaw = attr(appTag, 'usesCleartextTraffic').toLowerCase();

  const permsSet = new Set<string>();
  const permRe = /<uses-permission(?:-[a-z0-9]+)?\b[^>]*name="([^"]+)"/gi;
  let pm: RegExpExecArray | null;
  while ((pm = permRe.exec(xml)) !== null) {
    permsSet.add(pm[1]);
  }
  if (permsSet.size === 0 && fallbackStrings.length > 0) {
    for (const s of fallbackStrings) {
      if (/^android\.permission\.[A-Z0-9_]+$/.test(s)) permsSet.add(s);
    }
  }

  const permissions: ManifestPermissionInfo[] = [...permsSet]
    .sort()
    .map((name) => {
      const shortName = name.includes('.') ? name.split('.').pop()! : name;
      const risk: ManifestPermissionInfo['risk'] = HIGH_RISK_PERMS.has(shortName)
        ? 'HIGH'
        : MEDIUM_RISK_PERMS.has(shortName)
          ? 'MEDIUM'
          : 'NORMAL';
      return { name, shortName, risk };
    });

  const collectTagNames = (tag: string): string[] => {
    const out: string[] = [];
    const re = new RegExp(`<${tag}\\b[\\s\\S]*?>`, 'gi');
    let match: RegExpExecArray | null;
    while ((match = re.exec(xml)) !== null) {
      const n = attr(match[0], 'name');
      if (n && !out.includes(n)) out.push(n);
    }
    return out;
  };

  const activities = collectTagNames('activity');
  const activityAliases = collectTagNames('activity-alias');
  for (const al of activityAliases) {
    if (!activities.includes(al)) activities.push(al);
  }
  const services = collectTagNames('service');
  const receivers = collectTagNames('receiver');
  const providers = collectTagNames('provider');

  let launcherActivity = '';
  const actBlockRe = /<activity(?:-alias)?\b([\s\S]*?)<\/activity(?:-alias)?>/gi;
  let ab: RegExpExecArray | null;
  while ((ab = actBlockRe.exec(xml)) !== null) {
    if (
      ab[1].includes('android.intent.action.MAIN') &&
      ab[1].includes('android.intent.category.LAUNCHER')
    ) {
      launcherActivity = attr(`<activity ${ab[1]}>`, 'name');
      break;
    }
  }

  const deepLinks: string[] = [];
  const dataRe = /<data\b([^>]+)>/gi;
  let dm: RegExpExecArray | null;
  while ((dm = dataRe.exec(xml)) !== null) {
    const scheme = attr(dm[0], 'scheme');
    const host = attr(dm[0], 'host');
    const pth = attr(dm[0], 'pathPrefix') || attr(dm[0], 'path');
    if (scheme) {
      const link = `${scheme}://${host || '*'}${pth || ''}`;
      if (!deepLinks.includes(link)) deepLinks.push(link);
    }
  }

  return {
    packageName: packageName || 'Unknown',
    versionName,
    versionCode,
    minSdk,
    targetSdk,
    compileSdk,
    appLabel,
    debuggable: dbgRaw === 'true',
    allowBackup: backupRaw === 'true' ? true : backupRaw === 'false' ? false : null,
    usesCleartextTraffic: clearRaw === 'true' ? true : clearRaw === 'false' ? false : null,
    launcherActivity,
    permissions,
    activities,
    services,
    receivers,
    providers,
    deepLinks,
    rawXml: xml,
  };
}

function readUleb128(buf: Buffer, start: number): { value: number; next: number } {
  let result = 0;
  let shift = 0;
  let pos = start;
  for (let i = 0; i < 5 && pos < buf.length; i++) {
    const b = buf[pos++];
    result |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) break;
    shift += 7;
  }
  return { value: result >>> 0, next: pos };
}

function dexTypeToJava(desc: string): string {
  if (!desc) return 'Object';
  let arrays = 0;
  let i = 0;
  while (i < desc.length && desc[i] === '[') {
    arrays++;
    i++;
  }
  const core = desc.slice(i);
  const prim: Record<string, string> = {
    V: 'void',
    Z: 'boolean',
    B: 'byte',
    S: 'short',
    C: 'char',
    I: 'int',
    J: 'long',
    F: 'float',
    D: 'double',
  };
  let base = prim[core] || '';
  if (!base) {
    if (core.startsWith('L') && core.endsWith(';')) {
      base = core.slice(1, -1).replace(/\//g, '.');
    } else {
      base = core;
    }
  }
  return base + '[]'.repeat(arrays);
}

function getAccessFlagModifiers(flags: number): string {
  const parts: string[] = [];
  if (flags & 0x0001) parts.push('public');
  if (flags & 0x0002) parts.push('private');
  if (flags & 0x0004) parts.push('protected');
  if (flags & 0x0008) parts.push('static');
  if (flags & 0x0010) parts.push('final');
  if (flags & 0x0400) parts.push('abstract');
  return parts.join(' ');
}

function escapeJavaStringLiteral(s: string): string {
  return (
    '"' +
    s
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/\n/g, '\\n')
      .replace(/\r/g, '\\r')
      .replace(/\t/g, '\\t')
      .slice(0, 220) +
    (s.length > 220 ? '…"' : '"')
  );
}

const DALVIK_UNIT_WIDTHS = new Uint8Array([
  1, 1, 2, 3, 1, 2, 3, 1, 2, 3, 1, 1, 1, 1, 1, 1,
  1, 1, 1, 2, 3, 2, 2, 3, 5, 2, 2, 3, 2, 1, 1, 2,
  2, 1, 2, 2, 3, 3, 3, 1, 1, 2, 3, 3, 3, 2, 2, 2,
  2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1,
  1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2,
  2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2,
  2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 3,
  3, 3, 3, 1, 3, 3, 3, 3, 3, 1, 1, 1, 1, 1, 1, 1,
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
  2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2,
  2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2,
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
  2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2,
  2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 4, 4, 3, 3, 2, 2,
]);

function decodeMethodCodeItem(
  buf: Buffer,
  codeOff: number,
  strings: string[],
  getTypeName: (typeIdx: number) => string,
  getFieldDisplay: (fieldIdx: number) => string,
  getMethodDisplay: (methodIdx: number) => string
): { lines: string[]; regs: number; ins: number } {
  if (codeOff <= 0 || codeOff + 16 > buf.length) {
    return { lines: [], regs: 0, ins: 0 };
  }
  const regs = buf.readUInt16LE(codeOff);
  const ins = buf.readUInt16LE(codeOff + 2);
  const insnsSize = buf.readUInt32LE(codeOff + 12);
  const insnsStart = codeOff + 16;
  const maxUnits = Math.min(insnsSize, Math.floor((buf.length - insnsStart) / 2), 8000);
  if (maxUnits <= 0) {
    return { lines: [], regs, ins };
  }

  const lines: string[] = [];
  let pc = 0;
  while (pc < maxUnits && lines.length < 180) {
    const byteOff = insnsStart + pc * 2;
    const unit0 = buf.readUInt16LE(byteOff);
    const op = unit0 & 0xff;

    if (op === 0x00) {
      if (unit0 === 0x0100 && pc + 3 < maxUnits) {
        const count = buf.readUInt16LE(byteOff + 2);
        pc += Math.max(1, 4 + count * 2);
        continue;
      }
      if (unit0 === 0x0200 && pc + 1 < maxUnits) {
        const count = buf.readUInt16LE(byteOff + 2);
        pc += Math.max(1, 2 + count * 4);
        continue;
      }
      if (unit0 === 0x0300 && pc + 3 < maxUnits) {
        const elemWidth = buf.readUInt16LE(byteOff + 2);
        const elemCount = buf.readUInt32LE(byteOff + 4);
        pc += Math.max(1, 4 + Math.floor((elemCount * elemWidth + 1) / 2));
        continue;
      }
      pc += 1;
      continue;
    }

    const width = DALVIK_UNIT_WIDTHS[op] || 1;
    if (pc + width > maxUnits) break;

    const addr = pc.toString(16).padStart(4, '0');
    const vA = (unit0 >>> 8) & 0xff;

    if (op === 0x1a) {
      const strIdx = buf.readUInt16LE(byteOff + 2);
      const val = strings[strIdx] ?? '';
      lines.push(`[${addr}] const-string v${vA & 0xff} = ${escapeJavaStringLiteral(val)}`);
    } else if (op === 0x1b) {
      const strIdx = buf.readUInt32LE(byteOff + 2);
      const val = strings[strIdx] ?? '';
      lines.push(`[${addr}] const-string/jumbo v${vA & 0xff} = ${escapeJavaStringLiteral(val)}`);
    } else if (op === 0x1c) {
      const typeIdx = buf.readUInt16LE(byteOff + 2);
      lines.push(`[${addr}] const-class v${vA & 0xff} = ${getTypeName(typeIdx)}.class`);
    } else if (op === 0x22) {
      const typeIdx = buf.readUInt16LE(byteOff + 2);
      lines.push(`[${addr}] v${vA & 0xff} = new ${getTypeName(typeIdx)}()`);
    } else if (op === 0x1f) {
      const typeIdx = buf.readUInt16LE(byteOff + 2);
      lines.push(`[${addr}] check-cast v${vA & 0xff} as ${getTypeName(typeIdx)}`);
    } else if (op >= 0x52 && op <= 0x6d) {
      const fieldIdx = buf.readUInt16LE(byteOff + 2);
      const isPut = (op >= 0x59 && op <= 0x5f) || (op >= 0x67 && op <= 0x6d);
      const isStatic = op >= 0x60;
      const opKind = `${isStatic ? 's' : 'i'}${isPut ? 'put' : 'get'}`;
      lines.push(`[${addr}] ${opKind} ${getFieldDisplay(fieldIdx)}`);
    } else if ((op >= 0x6e && op <= 0x72) || (op >= 0x74 && op <= 0x78)) {
      const methodIdx = buf.readUInt16LE(byteOff + 2);
      const kind =
        op === 0x6e || op === 0x74
          ? 'invoke-virtual'
          : op === 0x6f || op === 0x75
            ? 'invoke-super'
            : op === 0x70 || op === 0x76
              ? 'invoke-direct'
              : op === 0x71 || op === 0x77
                ? 'invoke-static'
                : 'invoke-interface';
      lines.push(`[${addr}] ${kind} ${getMethodDisplay(methodIdx)}`);
    } else if (op === 0x12) {
      const imm = (vA >>> 4) >= 8 ? (vA >>> 4) - 16 : vA >>> 4;
      lines.push(`[${addr}] const/4 v${vA & 0x0f} = ${imm}`);
    } else if (op === 0x13) {
      const imm = buf.readInt16LE(byteOff + 2);
      lines.push(`[${addr}] const/16 v${vA} = ${imm}`);
    } else if (op === 0x14) {
      const imm = buf.readInt32LE(byteOff + 2);
      lines.push(`[${addr}] const v${vA} = ${imm}`);
    } else if (op >= 0x0e && op <= 0x11) {
      lines.push(op === 0x0e ? `[${addr}] return;` : `[${addr}] return v${vA};`);
    } else if (op === 0x27) {
      lines.push(`[${addr}] throw v${vA};`);
    }

    pc += width;
  }

  return { lines, regs, ins };
}

function parseSingleDex(
  buf: Buffer,
  dexName: string,
  allStringOut: string[]
): {
  version: string;
  totalClasses: number;
  totalMethods: number;
  stringsCount: number;
  customClasses: string[];
  detectedSdks: Set<string>;
  decompiledFiles: Array<{ relPath: string; content: string }>;
} {
  const empty = {
    version: 'unknown',
    totalClasses: 0,
    totalMethods: 0,
    stringsCount: 0,
    customClasses: [] as string[],
    detectedSdks: new Set<string>(),
    decompiledFiles: [] as Array<{ relPath: string; content: string }>,
  };

  if (buf.length < 112 || buf.subarray(0, 4).toString('ascii') !== 'dex\n') {
    return empty;
  }
  const version = buf.subarray(4, 7).toString('ascii');
  const stringIdsSize = Math.min(buf.readUInt32LE(56), MAX_DEX_STRINGS_SCAN);
  const stringIdsOff = buf.readUInt32LE(60);
  const typeIdsSize = Math.min(buf.readUInt32LE(64), 120_000);
  const typeIdsOff = buf.readUInt32LE(68);
  const protoIdsSize = Math.min(buf.readUInt32LE(72), 120_000);
  const protoIdsOff = buf.readUInt32LE(76);
  const fieldIdsSize = Math.min(buf.readUInt32LE(80), 200_000);
  const fieldIdsOff = buf.readUInt32LE(84);
  const methodIdsSize = Math.min(buf.readUInt32LE(88), 250_000);
  const methodIdsOff = buf.readUInt32LE(92);
  const classDefsSize = Math.min(buf.readUInt32LE(96), 80_000);
  const classDefsOff = buf.readUInt32LE(100);

  const strings: string[] = new Array(stringIdsSize);
  for (let i = 0; i < stringIdsSize; i++) {
    const offPos = stringIdsOff + i * 4;
    if (offPos + 4 > buf.length) break;
    const strDataOff = buf.readUInt32LE(offPos);
    if (strDataOff >= buf.length) {
      strings[i] = '';
      continue;
    }
    const { next } = readUleb128(buf, strDataOff);
    let end = next;
    const maxScan = Math.min(buf.length, next + 32_768);
    while (end < maxScan && buf[end] !== 0) end++;
    const s = buf.subarray(next, end).toString('utf8');
    strings[i] = s;
    if (s.length >= 4 && s.length <= 16_000) {
      allStringOut.push(s);
    }
  }

  const getTypeName = (typeIdx: number): string => {
    if (typeIdx < 0 || typeIdx >= typeIdsSize) return 'Object';
    const off = typeIdsOff + typeIdx * 4;
    if (off + 4 > buf.length) return 'Object';
    const strIdx = buf.readUInt32LE(off);
    return dexTypeToJava(strings[strIdx] || 'Ljava/lang/Object;');
  };

  const getFieldDisplay = (fieldIdx: number): string => {
    if (fieldIdx < 0 || fieldIdx >= fieldIdsSize) return `field_${fieldIdx}`;
    const off = fieldIdsOff + fieldIdx * 8;
    if (off + 8 > buf.length) return `field_${fieldIdx}`;
    const cls = getTypeName(buf.readUInt16LE(off));
    const typ = getTypeName(buf.readUInt16LE(off + 2));
    const name = strings[buf.readUInt32LE(off + 4)] || 'field';
    return `${cls}.${name}:${typ}`;
  };

  const getMethodParts = (
    methodIdx: number
  ): { cls: string; retType: string; name: string; params: string[] } => {
    if (methodIdx < 0 || methodIdx >= methodIdsSize) {
      return { cls: 'Object', retType: 'void', name: `m_${methodIdx}`, params: [] };
    }
    const off = methodIdsOff + methodIdx * 8;
    if (off + 8 > buf.length) {
      return { cls: 'Object', retType: 'void', name: `m_${methodIdx}`, params: [] };
    }
    const cls = getTypeName(buf.readUInt16LE(off));
    const protoIdx = buf.readUInt16LE(off + 2);
    const name = strings[buf.readUInt32LE(off + 4)] || 'method';
    let retType = 'void';
    const params: string[] = [];
    if (protoIdx < protoIdsSize) {
      const pOff = protoIdsOff + protoIdx * 12;
      if (pOff + 12 <= buf.length) {
        retType = getTypeName(buf.readUInt32LE(pOff + 4));
        const paramListOff = buf.readUInt32LE(pOff + 8);
        if (paramListOff > 0 && paramListOff + 4 <= buf.length) {
          const pCount = Math.min(buf.readUInt32LE(paramListOff), 24);
          for (let pi = 0; pi < pCount; pi++) {
            const pItemOff = paramListOff + 4 + pi * 2;
            if (pItemOff + 2 > buf.length) break;
            params.push(getTypeName(buf.readUInt16LE(pItemOff)));
          }
        }
      }
    }
    return { cls, retType, name, params };
  };

  const getMethodDisplay = (methodIdx: number): string => {
    const p = getMethodParts(methodIdx);
    return `${p.cls}.${p.name}(${p.params.join(', ')}):${p.retType}`;
  };

  const detectedSdks = new Set<string>();
  const sdkChecks: Array<[RegExp, string]> = [
    [/^com\.google\.firebase\./, 'Firebase SDK'],
    [/^com\.google\.android\.gms\.ads\./, 'Google AdMob'],
    [/^okhttp3\./, 'OkHttp3'],
    [/^retrofit2\./, 'Retrofit'],
    [/^io\.flutter\./, 'Flutter Engine'],
    [/^com\.facebook\.react\./, 'React Native'],
    [/^com\.unity3d\./, 'Unity 3D'],
    [/^com\.getcapacitor\./, 'Capacitor'],
    [/^org\.apache\.cordova\./, 'Apache Cordova'],
    [/^com\.bumptech\.glide\./, 'Glide Image Loader'],
    [/^com\.onesignal\./, 'OneSignal Push'],
    [/^com\.razorpay\./, 'Razorpay Payments'],
    [/^com\.stripe\./, 'Stripe SDK'],
    [/^com\.airbnb\.lottie\./, 'Lottie Animations'],
    [/^androidx\.webkit\./, 'AndroidX WebKit'],
  ];

  const customClasses: string[] = [];
  const decompiledFiles: Array<{ relPath: string; content: string }> = [];

  for (let c = 0; c < classDefsSize; c++) {
    const defOff = classDefsOff + c * 32;
    if (defOff + 32 > buf.length) break;
    const classIdx = buf.readUInt32LE(defOff);
    const fullName = getTypeName(classIdx);

    for (const [re, sdkLabel] of sdkChecks) {
      if (re.test(fullName)) {
        detectedSdks.add(sdkLabel);
        break;
      }
    }

    const isNoisy = NOISY_CLASS_PREFIXES.some((pfx) => fullName.startsWith(pfx));
    if (isNoisy || fullName.includes('$R$') || fullName.endsWith('.R')) continue;

    customClasses.push(fullName);
    if (decompiledFiles.length >= MAX_DECOMPILED_CLASSES) continue;

    const accessFlags = buf.readUInt32LE(defOff + 4);
    const superIdx = buf.readInt32LE(defOff + 8);
    const sourceFileIdx = buf.readInt32LE(defOff + 16);
    const classDataOff = buf.readUInt32LE(defOff + 24);

    const dot = fullName.lastIndexOf('.');
    const pkg = dot > 0 ? fullName.slice(0, dot) : '';
    const simpleName = dot > 0 ? fullName.slice(dot + 1) : fullName;
    const superName = superIdx >= 0 ? getTypeName(superIdx) : 'java.lang.Object';
    const sourceFile =
      sourceFileIdx >= 0 && sourceFileIdx < strings.length ? strings[sourceFileIdx] : '';

    const kind = (accessFlags & 0x0200) !== 0 ? 'interface' : 'class';
    const mod = getAccessFlagModifiers(accessFlags);
    const fieldLines: string[] = [];
    const methodBlocks: string[] = [];

    if (classDataOff > 0 && classDataOff < buf.length) {
      let cur = classDataOff;
      const sf = readUleb128(buf, cur);
      cur = sf.next;
      const inf = readUleb128(buf, cur);
      cur = inf.next;
      const dm = readUleb128(buf, cur);
      cur = dm.next;
      const vm = readUleb128(buf, cur);
      cur = vm.next;

      let fIdx = 0;
      const totalFields = Math.min(sf.value + inf.value, 400);
      for (let fi = 0; fi < totalFields && cur < buf.length; fi++) {
        if (fi === sf.value) fIdx = 0;
        const diff = readUleb128(buf, cur);
        cur = diff.next;
        const fFlags = readUleb128(buf, cur);
        cur = fFlags.next;
        fIdx += diff.value;
        if (fIdx < fieldIdsSize) {
          const fOff = fieldIdsOff + fIdx * 8;
          if (fOff + 8 <= buf.length) {
            const typ = getTypeName(buf.readUInt16LE(fOff + 2));
            const fnm = strings[buf.readUInt32LE(fOff + 4)] || 'field';
            const fMod = getAccessFlagModifiers(fFlags.value);
            fieldLines.push(`    ${fMod ? fMod + ' ' : ''}${typ} ${fnm};`);
          }
        }
      }

      let mIdx = 0;
      const totalMethods = Math.min(dm.value + vm.value, 250);
      for (let mi = 0; mi < totalMethods && cur < buf.length; mi++) {
        if (mi === dm.value) mIdx = 0;
        const diff = readUleb128(buf, cur);
        cur = diff.next;
        const mFlags = readUleb128(buf, cur);
        cur = mFlags.next;
        const codeOff = readUleb128(buf, cur);
        cur = codeOff.next;
        mIdx += diff.value;

        const mp = getMethodParts(mIdx);
        const mMod = getAccessFlagModifiers(mFlags.value);
        const sigParams = mp.params.map((t, pi) => `${t} p${pi}`).join(', ');
        const header =
          mp.name === '<init>'
            ? `    ${mMod ? mMod + ' ' : ''}${simpleName}(${sigParams})`
            : mp.name === '<clinit>'
              ? `    static`
              : `    ${mMod ? mMod + ' ' : ''}${mp.retType} ${mp.name}(${sigParams})`;

        if (codeOff.value > 0) {
          const decoded = decodeMethodCodeItem(
            buf,
            codeOff.value,
            strings,
            getTypeName,
            getFieldDisplay,
            getMethodDisplay
          );
          const body = decoded.lines.length
            ? decoded.lines.map((l) => `        ${l}`).join('\n')
            : `        // ${decoded.regs} registers, ${decoded.ins} input regs`;
          methodBlocks.push(`${header} {\n${body}\n    }`);
        } else {
          methodBlocks.push(`${header};`);
        }
      }
    }

    const bodyLines: string[] = [
      `// Decoded from ${dexName}${sourceFile ? ` (SourceFile: ${sourceFile})` : ''}`,
      ...(pkg ? [`package ${pkg};`, ''] : []),
      `${mod ? mod + ' ' : ''}${kind} ${simpleName} extends ${superName} {`,
      ...fieldLines,
      ...(fieldLines.length && methodBlocks.length ? [''] : []),
      ...methodBlocks,
      '}',
      '',
    ];

    const relJavaPath = `${fullName.replace(/\./g, '/').replace(/[^a-zA-Z0-9_/$]/g, '_')}.java`;
    decompiledFiles.push({
      relPath: relJavaPath,
      content: bodyLines.join('\n'),
    });
  }

  return {
    version,
    totalClasses: classDefsSize,
    totalMethods: methodIdsSize,
    stringsCount: stringIdsSize,
    customClasses,
    detectedSdks,
    decompiledFiles,
  };
}

function scanEndpointsAndSecurity(
  strings: string[],
  manifestRaw: string
): {
  endpoints: ExtractedEndpoints;
  webviewUrls: string[];
  securityIndicators: string[];
} {
  const urlSet = new Set<string>();
  const wsSet = new Set<string>();
  const fbSet = new Set<string>();
  const apiKeySet = new Set<string>();
  const admobSet = new Set<string>();
  const tgSet = new Set<string>();
  const domainSet = new Set<string>();
  const webviewSet = new Set<string>();
  const securitySet = new Set<string>();

  const urlRe = /https?:\/\/[^\s"'<>\\`)\]]{4,240}/gi;
  const wsRe = /wss?:\/\/[^\s"'<>\\`)\]]{4,200}/gi;
  const keyRe = /AIzaSy[0-9A-Za-z_-]{30,40}/g;
  const admobRe = /ca-app-pub-[0-9]{10,20}(?:\/[0-9]{6,15}|~[0-9]{6,15})?/g;
  const fbRe = /([a-z0-9-]+\.(?:firebaseio\.com|firebaseapp\.com|firebasestorage\.app))/gi;

  const inspectChunk = (s: string) => {
    if (!s || s.length > 5000) return;

    let m: RegExpExecArray | null;
    urlRe.lastIndex = 0;
    while ((m = urlRe.exec(s)) !== null) {
      const cleaned = m[0].replace(/[.,;:!?]+$/, '');
      if (NOISY_URL_PREFIXES.some((p) => cleaned.toLowerCase().startsWith(p))) continue;
      if (urlSet.size < 250) urlSet.add(cleaned);
      try {
        const u = new URL(cleaned);
        if (u.hostname && !u.hostname.includes('schemas.android.com')) {
          domainSet.add(u.hostname.toLowerCase());
        }
        if (u.hostname.toLowerCase().includes('api.telegram.org')) {
          tgSet.add(cleaned);
        }
        if (
          !cleaned.endsWith('.dtd') &&
          !cleaned.endsWith('.xsd') &&
          !u.hostname.endsWith('google.com') &&
          !u.hostname.endsWith('googleapis.com') &&
          !u.hostname.endsWith('gstatic.com') &&
          !u.hostname.endsWith('github.com') &&
          !u.hostname.endsWith('apache.org')
        ) {
          if (webviewSet.size < 40) webviewSet.add(cleaned);
        }
      } catch {
        // Ignore malformed URL match
      }
    }

    wsRe.lastIndex = 0;
    while ((m = wsRe.exec(s)) !== null && wsSet.size < 40) {
      wsSet.add(m[0].replace(/[.,;:]+$/, ''));
    }

    keyRe.lastIndex = 0;
    while ((m = keyRe.exec(s)) !== null && apiKeySet.size < 20) {
      apiKeySet.add(m[0]);
    }

    admobRe.lastIndex = 0;
    while ((m = admobRe.exec(s)) !== null && admobSet.size < 30) {
      admobSet.add(m[0]);
    }

    fbRe.lastIndex = 0;
    while ((m = fbRe.exec(s)) !== null && fbSet.size < 30) {
      fbSet.add(m[1].toLowerCase());
    }

    if (s.includes('addJavascriptInterface')) securitySet.add('WebView JS Bridge (addJavascriptInterface)');
    if (s.includes('setJavaScriptEnabled')) securitySet.add('WebView JavaScript Enabled');
    if (s.includes('file:///android_asset/')) securitySet.add('Local Asset WebView Loader (file:///android_asset/)');
    if (s.includes('TrustManager') || s.includes('X509TrustManager')) securitySet.add('Custom TLS/SSL TrustManager');
    if (s.includes('AES/GCM') || s.includes('AES/CBC') || s.includes('SecretKeySpec')) securitySet.add('AES Symmetric Encryption');
    if (/frida|xposed|RootBeer|su\s*-c|\/system\/bin\/su/i.test(s)) securitySet.add('Anti-Root / Anti-Hook Checks');
  };

  for (const s of strings) inspectChunk(s);
  inspectChunk(manifestRaw);

  return {
    endpoints: {
      urls: [...urlSet].sort(),
      websockets: [...wsSet].sort(),
      firebaseProjects: [...fbSet].sort(),
      googleApiKeys: [...apiKeySet].sort(),
      admobIds: [...admobSet].sort(),
      telegramEndpoints: [...tgSet].sort(),
      domains: [...domainSet].sort(),
    },
    webviewUrls: [...webviewSet],
    securityIndicators: [...securitySet].sort(),
  };
}

function getMimeForExt(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.otf': 'font/otf',
    '.eot': 'application/vnd.ms-fontobject',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.json': 'application/json',
    '.txt': 'text/plain',
    '.css': 'text/css',
    '.js': 'application/javascript',
  };
  return map[ext] || 'application/octet-stream';
}

function resolveZipRelative(baseEntryDir: string, ref: string): string | null {
  const cleanRef = ref.split('#')[0].split('?')[0].trim();
  if (!cleanRef || /^(https?:|data:|blob:|javascript:|mailto:|tel:|\/\/)/i.test(cleanRef)) {
    return null;
  }
  const stripped = cleanRef.replace(/^\/+/, '');
  const joined = cleanRef.startsWith('/')
    ? stripped
    : path.posix.normalize(baseEntryDir ? `${baseEntryDir}/${stripped}` : stripped);
  return sanitizeArchivePath(joined);
}

function consolidateHtmlBundle(
  entryPath: string,
  entryHtml: string,
  fileMap: Map<string, Buffer>
): {
  html: string;
  inlinedCount: number;
  hasEsmRelativeImports: boolean;
  referencedOtherHtmls: string[];
} {
  const baseDir = path.posix.dirname(entryPath) === '.' ? '' : path.posix.dirname(entryPath);
  const fileMapLower = new Map<string, { key: string; bytes: Buffer }>();
  for (const [k, v] of fileMap.entries()) {
    fileMapLower.set(k.toLowerCase(), { key: k, bytes: v });
  }

  let out = entryHtml;
  let inlinedCount = 0;
  let hasEsmRelativeImports = false;
  const referencedOtherHtmls: string[] = [];

  const lookupFile = (ref: string, currentDir = baseDir): { key: string; bytes: Buffer } | null => {
    const candidates: string[] = [];
    const cleanRef = ref.split('#')[0].split('?')[0].trim();
    if (!cleanRef || /^(https?:|data:|blob:|javascript:|mailto:|tel:|\/\/)/i.test(cleanRef)) {
      return null;
    }
    const stripped = cleanRef.replace(/^\/+/, '');
    if (cleanRef.startsWith('/')) {
      if (baseDir) {
        const baseScoped = sanitizeArchivePath(`${baseDir}/${stripped}`);
        if (baseScoped) candidates.push(baseScoped);
      }
      const rootDirect = sanitizeArchivePath(stripped);
      if (rootDirect && !candidates.includes(rootDirect)) candidates.push(rootDirect);
    } else {
      const rel = resolveZipRelative(currentDir, cleanRef);
      if (rel) candidates.push(rel);
      const rootRel = resolveZipRelative(baseDir, cleanRef);
      if (rootRel && !candidates.includes(rootRel)) candidates.push(rootRel);
    }

    const clean = stripped.replace(/^\.?\/+/, '');
    if (clean) {
      for (const pfx of [
        '',
        'assets/',
        'base/assets/',
        'assets/www/',
        'assets/public/',
        'assets/dist/',
        'assets/web/',
        'assets/app/',
        'res/raw/',
      ]) {
        const cand = sanitizeArchivePath(`${pfx}${clean}`);
        if (cand && !candidates.includes(cand)) candidates.push(cand);
      }
    }

    for (const cand of candidates) {
      const hit = fileMap.get(cand) || fileMapLower.get(cand.toLowerCase())?.bytes;
      if (hit) {
        const realKey = fileMap.has(cand) ? cand : fileMapLower.get(cand.toLowerCase())!.key;
        return { key: realKey, bytes: hit };
      }
    }
    return null;
  };

  const inlineCssUrls = (cssText: string, cssPath: string, depth = 0): string => {
    const cssDir = path.posix.dirname(cssPath) === '.' ? '' : path.posix.dirname(cssPath);
    let processed = cssText;
    if (depth < 4) {
      processed = processed.replace(
        /@import\s+(?:url\(\s*)?['"]([^'"]+)['"]\s*\)?\s*;/gi,
        (full, ref) => {
          const hit = lookupFile(ref, cssDir);
          if (!hit || hit.bytes.length > MAX_TEXT_FILE_BYTES) return full;
          inlinedCount++;
          return inlineCssUrls(hit.bytes.toString('utf8'), hit.key, depth + 1);
        }
      );
    }
    return processed.replace(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi, (full, _q, ref) => {
      const hit = lookupFile(ref, cssDir);
      if (!hit || hit.bytes.length > MAX_INLINE_ASSET_BYTES) return full;
      inlinedCount++;
      const mime = getMimeForExt(hit.key);
      return `url("data:${mime};base64,${hit.bytes.toString('base64')}")`;
    });
  };

  const hrefRe = /href\s*=\s*["']([^"']+\.html?(?:\?[^"']*)?)["']/gi;
  let hm: RegExpExecArray | null;
  while ((hm = hrefRe.exec(out)) !== null) {
    const hit = lookupFile(hm[1]);
    if (hit && hit.key !== entryPath && !referencedOtherHtmls.includes(hit.key)) {
      referencedOtherHtmls.push(hit.key);
    }
  }

  out = out.replace(
    /<link\b([^>]*rel\s*=\s*["'][^"']*stylesheet[^"']*["'][^>]*)>/gi,
    (full, attrs: string) => {
      const hrefMatch = /\bhref\s*=\s*["']([^"']+)["']/i.exec(attrs);
      if (!hrefMatch) return full;
      const hit = lookupFile(hrefMatch[1]);
      if (!hit || hit.bytes.length > MAX_TEXT_FILE_BYTES) return full;
      inlinedCount++;
      const css = inlineCssUrls(hit.bytes.toString('utf8'), hit.key);
      return `<style data-source="${escHtml(hit.key)}">\n${css}\n</style>`;
    }
  );

  out = out.replace(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi, (_full, attrs, body) => {
    return `<style${attrs}>${inlineCssUrls(body, entryPath)}</style>`;
  });

  out = out.replace(
    /<script\b([^>]*\ssrc\s*=\s*["']([^"']+)["'][^>]*)>[\s\S]*?<\/script>/gi,
    (full, attrs: string, src: string) => {
      const hit = lookupFile(src);
      if (!hit || hit.bytes.length > MAX_TEXT_FILE_BYTES) return full;
      const jsText = hit.bytes.toString('utf8').replace(/<\/script>/gi, '<\\/script>');
      const isDefer = /\bdefer\b/i.test(attrs);
      const isModule = /\btype\s*=\s*["']module["']/i.test(attrs);
      if (isModule && /\bimport\s+[\s\S]*?from\s+["']\.{1,2}\//.test(jsText)) {
        hasEsmRelativeImports = true;
      }
      inlinedCount++;
      const cleanAttrs = attrs
        .replace(/\ssrc\s*=\s*["'][^"']+["']/i, '')
        .replace(/\scrossorigin(?:=["'][^"']*["'])?/gi, '')
        .replace(/\b(?:defer|async)\b/gi, '')
        .trim();
      const wrappedBody =
        isDefer && !isModule
          ? `document.readyState==='loading'?document.addEventListener('DOMContentLoaded',function(){\n${jsText}\n}):(function(){\n${jsText}\n})();`
          : jsText;
      return `<script${cleanAttrs ? ' ' + cleanAttrs : ''} data-source="${escHtml(hit.key)}">\n${wrappedBody}\n</script>`;
    }
  );

  out = out.replace(
    /\b(src|poster|href)\s*=\s*["']([^"']+\.(?:png|jpe?g|webp|gif|svg|ico|mp3|wav|ogg|mp4))(?:\?[^"']*)?["']/gi,
    (full, attrName: string, ref: string) => {
      const hit = lookupFile(ref);
      if (!hit || hit.bytes.length > MAX_INLINE_ASSET_BYTES) return full;
      inlinedCount++;
      const mime = getMimeForExt(hit.key);
      return `${attrName}="data:${mime};base64,${hit.bytes.toString('base64')}"`;
    }
  );

  const localDataAssets: Record<string, string> = {};
  for (const [k, v] of fileMap.entries()) {
    if (!/\.(json|txt|csv)$/i.test(k) || v.length > 512 * 1024) continue;
    const relFromBase =
      baseDir && k.startsWith(baseDir + '/') ? k.slice(baseDir.length + 1) : k;
    if (out.includes(relFromBase) || out.includes(path.posix.basename(k))) {
      localDataAssets[relFromBase] = v.toString('utf8');
      localDataAssets['/' + relFromBase] = v.toString('utf8');
      localDataAssets['./' + relFromBase] = v.toString('utf8');
    }
  }

  if (Object.keys(localDataAssets).length > 0) {
    const safeJson = JSON.stringify(localDataAssets).replace(/</g, '\\u003c');
    const shim =
      `<script>(function(){var m=${safeJson};var f=window.fetch;` +
      `if(!f)return;window.fetch=function(u,o){var s=typeof u==='string'?u:(u&&u.url)||'';` +
      `var c=s.split('?')[0].split('#')[0];if(Object.prototype.hasOwnProperty.call(m,c)){` +
      `return Promise.resolve(new Response(m[c],{status:200,headers:{'Content-Type':'application/json'}}));}` +
      `return f.apply(this,arguments);};})();</script>`;
    if (/<head[^>]*>/i.test(out)) {
      out = out.replace(/<head[^>]*>/i, (m) => `${m}\n${shim}`);
    } else {
      out = `${shim}\n${out}`;
    }
  }

  return { html: out, inlinedCount, hasEsmRelativeImports, referencedOtherHtmls };
}

type ReportBaseInfo = Omit<
  ExtractionOutput,
  | 'reportText'
  | 'reportHtml'
  | 'outputBytes'
  | 'outputFilename'
  | 'outputMime'
  | 'unifiedHtmlOutput'
  | 'zipOutput'
  | 'companionReport'
  | 'telegramSummaryHtml'
>;

function buildPlainTextReport(info: ReportBaseInfo): string {
  const lines: string[] = [
    '============================================================',
    'APK CONVERTER STUDIO — DEEP SOURCE & INTELLIGENCE REPORT',
    '============================================================',
    `File: ${info.originalFilename} (${info.archiveFormat}, ${formatBytes(info.inputSizeBytes)})`,
    `SHA-256: ${info.inputSha256}`,
    `Package ID: ${info.manifest.packageName}`,
    `App Name: ${info.manifest.appLabel || 'N/A'}`,
    `Version: ${info.manifest.versionName} (Code: ${info.manifest.versionCode})`,
    `Min SDK: ${sdkDisplay(info.manifest.minSdk)}`,
    `Target SDK: ${sdkDisplay(info.manifest.targetSdk)}`,
    `Launcher Activity: ${info.manifest.launcherActivity || 'N/A'}`,
    `Tech Stack: ${info.frameworkStack.join(', ') || 'Standard Android'}`,
    `Detected SDKs: ${info.dex.detectedSdks.join(', ') || 'None'}`,
    `Signing: v1=${info.signingInfo.hasV1Signature ? 'Yes' : 'No'}, v2/v3=${info.signingInfo.hasV2OrV3Block ? 'Yes' : 'No'}${info.signingInfo.certSha256 ? `, Cert SHA-256=${info.signingInfo.certSha256}` : ''}`,
    `Security Flags: debuggable=${info.manifest.debuggable}, cleartext=${String(info.manifest.usesCleartextTraffic)}, allowBackup=${String(info.manifest.allowBackup)}`,
    `Output Mode: ${info.outputMode.toUpperCase()} (${info.decisionReason})`,
    '',
    '--- CODE & ASSET METRICS ---',
    `DEX Files: ${info.dex.dexFiles.join(', ') || 'None'}`,
    `Total DEX Classes: ${info.dex.totalClasses} (App/Custom Classes: ${info.dex.customAppClassCount})`,
    `Total DEX Methods: ${info.dex.totalMethods} | Total DEX Strings: ${info.dex.totalStrings}`,
    `Total Archive Files: ${info.assetStats.totalFiles} (HTML=${info.assetStats.htmlFiles.length}, JS=${info.assetStats.jsFiles.length}, CSS=${info.assetStats.cssFiles.length}, Images=${info.assetStats.imageFiles.length})`,
    `Native Archs: ${info.nativeArchitectures.join(', ') || 'Pure Java/Web (No .so)'}`,
    ...(info.nativeLibraries.length ? [`Native Libs: ${info.nativeLibraries.slice(0, 30).join(', ')}`] : []),
    '',
    `--- PERMISSIONS (${info.manifest.permissions.length}) ---`,
    ...(info.manifest.permissions.length
      ? info.manifest.permissions.map((p) => `[${p.risk}] ${p.name}`)
      : ['None declared']),
    '',
    `--- EXTRACTED URLS (${info.endpoints.urls.length}) ---`,
    ...(info.endpoints.urls.length ? info.endpoints.urls : ['None found']),
    '',
    ...(info.endpoints.websockets.length
      ? [`--- WEBSOCKETS ---`, ...info.endpoints.websockets, '']
      : []),
    ...(info.endpoints.firebaseProjects.length
      ? [`--- FIREBASE ENDPOINTS ---`, ...info.endpoints.firebaseProjects, '']
      : []),
    ...(info.endpoints.googleApiKeys.length
      ? [`--- EMBEDDED API KEYS ---`, ...info.endpoints.googleApiKeys, '']
      : []),
    ...(info.endpoints.admobIds.length
      ? [`--- ADMOB IDS ---`, ...info.endpoints.admobIds, '']
      : []),
    ...(info.manifest.deepLinks.length
      ? [`--- DEEP LINKS ---`, ...info.manifest.deepLinks, '']
      : []),
    ...(info.dex.securityIndicators.length
      ? [`--- SECURITY & RUNTIME INDICATORS ---`, ...info.dex.securityIndicators, '']
      : []),
    ...(info.manifest.activities.length
      ? [`--- ACTIVITIES (${info.manifest.activities.length}) ---`, ...info.manifest.activities.slice(0, 40), '']
      : []),
    ...(info.manifest.services.length
      ? [`--- SERVICES (${info.manifest.services.length}) ---`, ...info.manifest.services.slice(0, 30), '']
      : []),
    ...(info.manifest.receivers.length
      ? [`--- RECEIVERS (${info.manifest.receivers.length}) ---`, ...info.manifest.receivers.slice(0, 30), '']
      : []),
    ...(info.dex.customClassesPreview.length
      ? [`--- CUSTOM APP CLASSES (SAMPLE) ---`, ...info.dex.customClassesPreview.slice(0, 80), '']
      : []),
  ];
  return lines.join('\n');
}

function buildInteractiveHtmlReport(info: ReportBaseInfo): string {
  const permRows = info.manifest.permissions
    .map(
      (p) =>
        `<tr><td><span class="tag tag-${p.risk.toLowerCase()}">${escHtml(p.risk)}</span></td><td><code>${escHtml(p.name)}</code></td></tr>`
    )
    .join('');

  const urlItems = info.endpoints.urls
    .map((u) => {
      const safe = safeHref(u);
      return safe
        ? `<li><a href="${escHtml(safe)}" target="_blank" rel="noopener noreferrer">${escHtml(u)}</a></li>`
        : `<li><code>${escHtml(u)}</code></li>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Deep Analysis — ${escHtml(info.manifest.appLabel || info.manifest.packageName || info.originalFilename)}</title>
<style>
  :root{--bg:#090d16;--card:#111827;--border:#1f2937;--text:#e5e7eb;--muted:#9ca3af;--accent:#38bdf8;--good:#10b981;--warn:#f59e0b;--bad:#ef4444;}
  *{box-sizing:border-box} body{margin:0;padding:24px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--text);line-height:1.5}
  .wrap{max-width:1080px;margin:0 auto;display:grid;gap:16px}
  .card{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:18px 20px}
  h1,h2{margin:0 0 12px;font-weight:700} h1{font-size:22px;color:#fff} h2{font-size:16px;color:var(--accent);border-bottom:1px solid var(--border);padding-bottom:8px}
  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px}
  .kv{background:#0b1220;border:1px solid var(--border);border-radius:10px;padding:10px 12px}
  .k{font-size:11px;text-transform:uppercase;color:var(--muted);letter-spacing:.05em} .v{font-size:14px;font-weight:600;word-break:break-word;margin-top:2px}
  code,pre{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px}
  pre{background:#060910;border:1px solid var(--border);border-radius:10px;padding:14px;overflow:auto;max-height:420px;color:#cbd5e1}
  table{width:100%;border-collapse:collapse;font-size:13px} td,th{padding:7px 8px;border-bottom:1px solid var(--border);text-align:left}
  .tag{display:inline-block;padding:2px 7px;border-radius:99px;font-size:11px;font-weight:700}
  .tag-high{background:#450a0a;color:#fca5a5} .tag-medium{background:#451a03;color:#fcd34d} .tag-normal{background:#064e3b;color:#6ee7b7}
  ul{margin:0;padding-left:18px;max-height:260px;overflow:auto} li{margin:4px 0;word-break:break-all} a{color:var(--accent)}
</style>
</head>
<body>
<div class="wrap">
  <div class="card">
    <h1>🔬 ${escHtml(info.manifest.appLabel || info.originalFilename)} — Deep Application Report</h1>
    <div class="grid">
      <div class="kv"><div class="k">Package ID</div><div class="v"><code>${escHtml(info.manifest.packageName)}</code></div></div>
      <div class="kv"><div class="k">Version</div><div class="v">${escHtml(info.manifest.versionName)} (${escHtml(info.manifest.versionCode)})</div></div>
      <div class="kv"><div class="k">Format &amp; Size</div><div class="v">${escHtml(info.archiveFormat)} · ${escHtml(formatBytes(info.inputSizeBytes))}</div></div>
      <div class="kv"><div class="k">Tech Stack</div><div class="v">${escHtml(info.frameworkStack.join(', '))}</div></div>
      <div class="kv"><div class="k">Min / Target SDK</div><div class="v">${escHtml(sdkDisplay(info.manifest.minSdk))} → ${escHtml(sdkDisplay(info.manifest.targetSdk))}</div></div>
      <div class="kv"><div class="k">Signing</div><div class="v">v1: ${info.signingInfo.hasV1Signature ? 'Yes' : 'No'} | v2/v3: ${info.signingInfo.hasV2OrV3Block ? 'Yes' : 'No'}</div></div>
      <div class="kv"><div class="k">DEX Classes / Methods</div><div class="v">${info.dex.totalClasses} classes (${info.dex.customAppClassCount} app) · ${info.dex.totalMethods} methods</div></div>
      <div class="kv"><div class="k">Web Assets</div><div class="v">${info.assetStats.htmlFiles.length} HTML · ${info.assetStats.jsFiles.length} JS · ${info.assetStats.cssFiles.length} CSS</div></div>
    </div>
  </div>
  <div class="card">
    <h2>🔗 Extracted URLs &amp; Endpoints (${info.endpoints.urls.length})</h2>
    ${urlItems ? `<ul>${urlItems}</ul>` : '<p>No external URLs detected.</p>'}
    ${info.endpoints.firebaseProjects.length ? `<p><b>Firebase:</b> <code>${escHtml(info.endpoints.firebaseProjects.join(', '))}</code></p>` : ''}
    ${info.endpoints.googleApiKeys.length ? `<p><b>Google API Keys:</b> <code>${escHtml(info.endpoints.googleApiKeys.join(', '))}</code></p>` : ''}
    ${info.endpoints.admobIds.length ? `<p><b>AdMob IDs:</b> <code>${escHtml(info.endpoints.admobIds.join(', '))}</code></p>` : ''}
  </div>
  <div class="card">
    <h2>🛡️ Permissions &amp; Risk Breakdown (${info.manifest.permissions.length})</h2>
    ${permRows ? `<table><thead><tr><th>Risk</th><th>Permission</th></tr></thead><tbody>${permRows}</tbody></table>` : '<p>No permissions declared.</p>'}
  </div>
  <div class="card">
    <h2>📄 Decoded AndroidManifest.xml</h2>
    <pre>${escHtml(info.manifest.rawXml || 'Manifest XML unavailable')}</pre>
  </div>
</div>
</body>
</html>`;
}

function buildTelegramSummary(
  info: ReportBaseInfo,
  deliverables: {
    htmlName?: string;
    htmlSize?: number;
    zipName: string;
    zipSize: number;
  }
): string {
  const highPerms = info.manifest.permissions.filter((p) => p.risk === 'HIGH').map((p) => p.shortName);
  const topUrls = info.endpoints.urls.slice(0, 8);
  const modeLabel = deliverables.htmlName
    ? '🌐 + 📦 <b>DUAL OUTPUT (Unified HTML + Full Source ZIP)</b>'
    : '📦 <b>COMPLETE SOURCE ZIP ARCHIVE</b> (Native / Multi-Layer App)';

  const deliverableLine = deliverables.htmlName
    ? `📄 <b>HTML:</b> <code>${escHtml(deliverables.htmlName)}</code> (${formatBytes(deliverables.htmlSize || 0)})\n` +
      `📦 <b>ZIP:</b> <code>${escHtml(deliverables.zipName)}</code> (${formatBytes(deliverables.zipSize)})`
    : `📦 <b>ZIP:</b> <code>${escHtml(deliverables.zipName)}</code> (${formatBytes(deliverables.zipSize)})`;

  const lines: string[] = [
    '<b>🔬 DEEP APP SOURCE EXTRACTION COMPLETE</b>',
    '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
    `📦 <b>Output:</b> ${modeLabel}`,
    deliverableLine,
    `💡 <b>Analysis:</b> <i>${escHtml(info.decisionReason)}</i>`,
    '',
    '<b>📋 IMPORTANT APPLICATION INFO</b>',
    `• <b>App Name:</b> ${escHtml(info.manifest.appLabel || 'N/A')}`,
    `• <b>Package ID:</b> <code>${escHtml(info.manifest.packageName)}</code>`,
    `• <b>Version:</b> <code>${escHtml(info.manifest.versionName)}</code> (Code: <code>${escHtml(info.manifest.versionCode)}</code>)`,
    `• <b>SDKs:</b> Min <code>${escHtml(sdkDisplay(info.manifest.minSdk))}</code> → Target <code>${escHtml(sdkDisplay(info.manifest.targetSdk))}</code>`,
    `• <b>Tech Stack:</b> ${escHtml(info.frameworkStack.join(' + '))}`,
    `• <b>Launcher:</b> <code>${escHtml(info.manifest.launcherActivity || 'N/A')}</code>`,
    `• <b>Native Arch:</b> ${escHtml(info.nativeArchitectures.join(', ') || 'None (Java/WebView)')}`,
    `• <b>Signing:</b> v1 ${info.signingInfo.hasV1Signature ? '✅' : '❌'} · v2/v3 ${info.signingInfo.hasV2OrV3Block ? '✅' : '❌'} · SHA256: <code>${info.inputSha256.slice(0, 16)}…</code>`,
    `• <b>Security Flags:</b> Debuggable=${info.manifest.debuggable ? '⚠️ YES' : '✅ NO'} · CleartextHTTP=${info.manifest.usesCleartextTraffic === true ? '⚠️ YES' : info.manifest.usesCleartextTraffic === false ? '✅ NO' : 'Default'}`,
    '',
    '<b>📊 SOURCE &amp; CODE STATS</b>',
    `• <b>DEX Classes:</b> ${info.dex.totalClasses} total (<b>${info.dex.customAppClassCount}</b> app classes) · <b>${info.dex.totalMethods}</b> methods`,
    `• <b>Web Assets:</b> ${info.assetStats.htmlFiles.length} HTML · ${info.assetStats.jsFiles.length} JS · ${info.assetStats.cssFiles.length} CSS · ${info.assetStats.imageFiles.length} Images`,
    `• <b>SDKs Found:</b> ${escHtml(info.dex.detectedSdks.slice(0, 6).join(', ') || 'Standard Android')}`,
    `• <b>Permissions (${info.manifest.permissions.length}):</b> ${highPerms.length > 0 ? `⚠️ ${highPerms.length} High-Risk (<code>${escHtml(highPerms.slice(0, 6).join(', '))}</code>)` : '✅ No High-Risk Permissions'}`,
  ];

  if (topUrls.length > 0) {
    lines.push('', `<b>🔗 EXTRACTED URLS &amp; APIS (${info.endpoints.urls.length} total):</b>`);
    for (const u of topUrls) {
      lines.push(`• <code>${escHtml(u.slice(0, 110))}</code>`);
    }
  }
  if (info.endpoints.firebaseProjects.length > 0) {
    lines.push(`<b>🔥 Firebase:</b> <code>${escHtml(info.endpoints.firebaseProjects.slice(0, 4).join(', '))}</code>`);
  }
  if (info.endpoints.googleApiKeys.length > 0) {
    lines.push(`<b>🔑 API Keys:</b> <code>${escHtml(info.endpoints.googleApiKeys.slice(0, 3).join(', '))}</code>`);
  }
  if (info.endpoints.admobIds.length > 0) {
    lines.push(`<b>💰 AdMob IDs:</b> <code>${escHtml(info.endpoints.admobIds.slice(0, 3).join(', '))}</code>`);
  }
  if (info.dex.securityIndicators.length > 0) {
    lines.push(`<b>🛡️ Runtime Clues:</b> ${escHtml(info.dex.securityIndicators.slice(0, 5).join(' · '))}`);
  }

  let joined = lines.join('\n');
  if (joined.length > 3850) {
    joined = joined.slice(0, 3820) + '\n<i>…(see attached full report for complete lists)</i>';
  }
  return joined;
}

export function extractAndAnalyzePackage(
  filename: string,
  inputBytes: Buffer
): ExtractionOutput {
  const inputSha256 = crypto.createHash('sha256').update(inputBytes).digest('hex');
  const ext = path.extname(filename).toLowerCase();
  const baseTitle =
    filename.replace(/\.(apk|xapk|apks|apkm|aab|zip)$/i, '').replace(/[^a-zA-Z0-9._-]+/g, '_') ||
    'app';

  let archiveFormat: ExtractionOutput['archiveFormat'] =
    ext === '.aab'
      ? 'AAB'
      : ext === '.xapk'
        ? 'XAPK'
        : ext === '.apks' || ext === '.apkm'
          ? 'APKS'
          : ext === '.zip'
            ? 'ZIP'
            : 'APK';

  let targetBytes = inputBytes;
  let splitApkNames: string[] = [];

  const rootZip = new AdmZip(inputBytes);
  const rootEntries = rootZip.getEntries();

  // Handle XAPK / APKS / APKM bundles containing nested base.apk
  if (
    !rootEntries.some((e) => e.entryName === 'AndroidManifest.xml') &&
    !rootEntries.some((e) => e.entryName === 'base/manifest/AndroidManifest.xml')
  ) {
    const nestedApks = rootEntries
      .filter((e) => !e.isDirectory && e.entryName.toLowerCase().endsWith('.apk'))
      .sort((a, b) => b.header.size - a.header.size);
    if (nestedApks.length > 0) {
      if (archiveFormat === 'ZIP') archiveFormat = 'XAPK';
      splitApkNames = nestedApks.map((e) => e.entryName);
      const baseEntry =
        nestedApks.find((e) => /(^|\/)base\.apk$/i.test(e.entryName)) || nestedApks[0];
      if (baseEntry.header.size <= MAX_ARCHIVE_INSPECT_BYTES) {
        targetBytes = baseEntry.getData();
      }
    }
  }

  const zip = targetBytes === inputBytes ? rootZip : new AdmZip(targetBytes);
  const entries = zip.getEntries();

  // Detect APK Signature Scheme v2/v3 magic "APK Sig Block 42"
  const hasV2OrV3Block = targetBytes.includes(Buffer.from('APK Sig Block 42', 'ascii'));

  const fileMap = new Map<string, Buffer>();
  const certFiles: string[] = [];
  let certSha256: string | undefined;
  const nativeArchSet = new Set<string>();
  const nativeLibs: string[] = [];
  const htmlFiles: string[] = [];
  const jsFiles: string[] = [];
  const cssFiles: string[] = [];
  const imageFiles: string[] = [];
  const bundleFiles: string[] = [];
  let totalReadBytes = 0;

  let manifestBuf: Buffer | null = null;
  let arscBuf: Buffer | null = null;
  const dexEntries: Array<{ name: string; bytes: Buffer }> = [];
  const extraXmlRes: Array<{ name: string; xml: string }> = [];
  let bestIcon: { name: string; bytes: Buffer } | null = null;

  for (const entry of entries) {
    if (entry.isDirectory) continue;
    const cleanName = sanitizeArchivePath(entry.entryName);
    if (!cleanName) continue;
    const lower = cleanName.toLowerCase();

    if (lower === 'androidmanifest.xml' || lower === 'base/manifest/androidmanifest.xml') {
      if (entry.header.size <= MAX_TEXT_FILE_BYTES) {
        manifestBuf = entry.getData();
      }
      continue;
    }

    if (lower === 'resources.arsc' || lower === 'base/resources.arsc') {
      if (entry.header.size <= 25 * 1024 * 1024) {
        arscBuf = entry.getData();
      }
      continue;
    }

    if (/^(?:base\/dex\/)?classes\d*\.dex$/i.test(lower)) {
      if (entry.header.size <= MAX_DEX_BYTES && totalReadBytes + entry.header.size <= MAX_ARCHIVE_INSPECT_BYTES) {
        totalReadBytes += entry.header.size;
        dexEntries.push({ name: path.posix.basename(cleanName), bytes: entry.getData() });
      }
      continue;
    }

    if (lower.startsWith('meta-inf/') && /\.(rsa|dsa|ec)$/i.test(lower)) {
      certFiles.push(cleanName);
      if (!certSha256 && entry.header.size <= 1024 * 1024) {
        certSha256 = crypto.createHash('sha256').update(entry.getData()).digest('hex');
      }
      continue;
    }

    const libMatch = /^(?:base\/)?lib\/([^/]+)\/([^/]+\.so)$/i.exec(cleanName);
    if (libMatch) {
      nativeArchSet.add(libMatch[1]);
      if (!nativeLibs.includes(libMatch[2])) nativeLibs.push(libMatch[2]);
      continue;
    }

    // Track launcher icon candidate
    if (
      /\.(png|webp|jpg|jpeg)$/i.test(lower) &&
      /ic_launcher/i.test(lower) &&
      !lower.includes('round') &&
      entry.header.size <= 2 * 1024 * 1024
    ) {
      if (!bestIcon || entry.header.size > bestIcon.bytes.length) {
        bestIcon = { name: cleanName, bytes: entry.getData() };
      }
    }

    if (/^(?:base\/)?res\/(?:xml|layout|menu|navigation|anim|drawable)\/[^/]+\.xml$/i.test(lower) && entry.header.size <= 512 * 1024) {
      const dec = decodeAxml(entry.getData());
      const subRel = cleanName.replace(/^(?:base\/)?res\//i, '');
      if (dec.xml) extraXmlRes.push({ name: subRel, xml: dec.xml });
    }

    const isBinaryFrameworkEntry =
      lower.startsWith('meta-inf/') ||
      lower.startsWith('lib/') ||
      lower.startsWith('base/lib/') ||
      /^(?:base\/)?classes\d*\.dex$/i.test(lower) ||
      lower === 'androidmanifest.xml' ||
      lower === 'base/manifest/androidmanifest.xml' ||
      lower === 'resources.arsc' ||
      lower === 'base/resources.arsc';

    const isWebOrAsset =
      lower.startsWith('assets/') ||
      lower.startsWith('base/assets/') ||
      lower.startsWith('res/raw/') ||
      lower.startsWith('www/') ||
      lower.startsWith('public/') ||
      lower.startsWith('dist/') ||
      lower.startsWith('web/') ||
      lower.startsWith('html/') ||
      (!isBinaryFrameworkEntry &&
        /\.(html?|js|mjs|cjs|css|json|svg|png|jpe?g|webp|gif|ico|woff2?|ttf|gz|bundle)$/i.test(lower)) ||
      archiveFormat === 'ZIP';

    if (isWebOrAsset && totalReadBytes + entry.header.size <= MAX_ARCHIVE_INSPECT_BYTES) {
      if (entry.header.size <= MAX_TEXT_FILE_BYTES) {
        let data = entry.getData();
        let storedPath = cleanName;
        if (lower.endsWith('.gz') && /\.(html?|js|css|json)\.gz$/i.test(lower)) {
          try {
            const ungz = zlib.gunzipSync(data);
            if (ungz.length <= MAX_TEXT_FILE_BYTES) {
              data = ungz;
              storedPath = cleanName.slice(0, -3);
            }
          } catch {
            // Keep compressed bytes as-is if not valid gzip
          }
        }
        const storedLower = storedPath.toLowerCase();
        totalReadBytes += data.length;
        fileMap.set(storedPath, data);

        if (/\.html?$/i.test(storedLower)) htmlFiles.push(storedPath);
        else if (/\.(js|mjs|cjs)$/i.test(storedLower) || storedLower.endsWith('.bundle')) {
          jsFiles.push(storedPath);
          if (storedLower.includes('index.android.bundle')) bundleFiles.push(storedPath);
        } else if (/\.css$/i.test(storedLower)) cssFiles.push(storedPath);
        else if (/\.(png|jpe?g|webp|gif|svg|ico)$/i.test(storedLower)) imageFiles.push(storedPath);
      }
    }
  }

  // Decode AndroidManifest & resources.arsc
  const decodedAxml = manifestBuf ? decodeAxml(manifestBuf) : { xml: '', strings: [], isAxml: false };
  const manifestFallbackStrings =
    manifestBuf && !decodedAxml.isAxml && !decodedAxml.xml
      ? extractReadableStringsFromBinary(manifestBuf)
      : decodedAxml.strings;

  const arscStrings = arscBuf ? parseArscStringPool(arscBuf) : [];
  const manifest = parseManifestFromXmlText(decodedAxml.xml, manifestFallbackStrings);

  if (!manifest.appLabel && arscStrings.length > 0 && manifest.packageName !== 'Unknown') {
    const titleGuess = arscStrings.find(
      (s) =>
        s.length >= 2 &&
        s.length <= 40 &&
        !/[/{}()=;<>]/.test(s) &&
        !s.startsWith('res/') &&
        !s.startsWith('http') &&
        !s.includes('.png') &&
        !s.includes('.xml')
    );
    if (titleGuess && decodedAxml.xml.includes('android:label="@0x')) {
      manifest.appLabel = titleGuess;
    }
  }

  // Parse all DEX files
  const allDexStrings: string[] = [...arscStrings, ...decodedAxml.strings];
  const dexVersions: string[] = [];
  let totalClasses = 0;
  let totalMethods = 0;
  let totalStrings = 0;
  const customClassesAll: string[] = [];
  const detectedSdks = new Set<string>();
  const decompiledFiles: Array<{ relPath: string; content: string }> = [];

  for (const dx of dexEntries) {
    const res = parseSingleDex(dx.bytes, dx.name, allDexStrings);
    dexVersions.push(`${dx.name}(v${res.version})`);
    totalClasses += res.totalClasses;
    totalMethods += res.totalMethods;
    totalStrings += res.stringsCount;
    for (const cls of res.customClasses) {
      if (!customClassesAll.includes(cls)) customClassesAll.push(cls);
    }
    for (const sdk of res.detectedSdks) detectedSdks.add(sdk);
    for (const df of res.decompiledFiles) {
      if (decompiledFiles.length < MAX_DECOMPILED_CLASSES) decompiledFiles.push(df);
    }
  }

  // Also scan asset text files (HTML/JS/JSON) for endpoints
  for (const [k, v] of fileMap.entries()) {
    if (/\.(html?|js|json|xml|txt|bundle)$/i.test(k) && v.length <= 3 * 1024 * 1024) {
      const sample = v.toString('utf8', 0, Math.min(v.length, 600_000));
      allDexStrings.push(sample);
    }
  }

  const { endpoints, webviewUrls, securityIndicators } = scanEndpointsAndSecurity(
    allDexStrings,
    manifest.rawXml
  );

  // Detect Framework Stack
  const frameworkStack: string[] = [];
  const hasFlutter = nativeLibs.includes('libflutter.so') || nativeLibs.includes('libapp.so');
  const hasUnity = nativeLibs.includes('libunity.so') || nativeLibs.includes('libil2cpp.so');
  const hasRn =
    bundleFiles.length > 0 ||
    nativeLibs.includes('libreactnativejni.so') ||
    nativeLibs.includes('libhermes.so') ||
    detectedSdks.has('React Native');
  const hasCordova = detectedSdks.has('Apache Cordova') || fileMap.has('assets/www/cordova.js');
  const hasCapacitor = detectedSdks.has('Capacitor') || fileMap.has('assets/capacitor.config.json');

  if (hasFlutter) frameworkStack.push('Flutter (Dart AOT)');
  if (hasUnity) frameworkStack.push('Unity 3D (IL2CPP)');
  if (hasRn) frameworkStack.push('React Native');
  if (hasCordova) frameworkStack.push('Apache Cordova / Ionic');
  if (hasCapacitor) frameworkStack.push('Capacitor Hybrid');
  if (htmlFiles.length > 0) frameworkStack.push('HTML5 / WebView Local Bundle');
  if (frameworkStack.length === 0 && dexEntries.length > 0) {
    frameworkStack.push(
      webviewUrls.length > 0 || securityIndicators.some((s) => s.includes('WebView'))
        ? 'Native Android WebView Wrapper (Kotlin/Java)'
        : 'Native Android (Kotlin / Java)'
    );
  }
  if (frameworkStack.length === 0) frameworkStack.push('Web / Static Archive');

  const dexAnalysis: DexAnalysis = {
    dexFiles: dexEntries.map((d) => d.name),
    dexVersions,
    totalClasses,
    customAppClassCount: customClassesAll.length,
    totalMethods,
    totalStrings,
    detectedSdks: [...detectedSdks].sort(),
    customClassesPreview: customClassesAll.slice(0, 100),
    decompiledFiles,
    webviewUrls,
    securityIndicators,
  };

  const assetStats = {
    totalFiles: entries.filter((e) => !e.isDirectory).length,
    htmlFiles,
    jsFiles,
    cssFiles,
    imageFiles,
    bundleFiles,
    otherAssetsCount: Math.max(
      0,
      fileMap.size - htmlFiles.length - jsFiles.length - cssFiles.length - imageFiles.length
    ),
  };

  // Extract embedded data:text/html;base64,... or raw HTML documents found in DEX/ARSC strings when no .html file exists
  let embeddedHtmlDiscovered = 0;
  if (htmlFiles.length === 0) {
    for (const rawStr of allDexStrings) {
      if (embeddedHtmlDiscovered >= 2) break;
      const dataUriMatch = /data:text\/html(?:;charset=[^;,]+)?;base64,([A-Za-z0-9+/=]{60,})/i.exec(rawStr);
      if (dataUriMatch) {
        try {
          const decoded = Buffer.from(dataUriMatch[1], 'base64');
          const txt = decoded.toString('utf8');
          if (/<html|<body|<!doctype/i.test(txt)) {
            const synthPath = `embedded_source/data_uri_${embeddedHtmlDiscovered + 1}.html`;
            fileMap.set(synthPath, decoded);
            htmlFiles.push(synthPath);
            embeddedHtmlDiscovered++;
            continue;
          }
        } catch {
          // Ignore invalid base64 payload
        }
      }
      if (rawStr.length >= 120 && /(?:<!doctype\s+html|<html\b)/i.test(rawStr) && /<\/(?:html|body)>/i.test(rawStr)) {
        const synthPath = `embedded_source/inline_webview_${embeddedHtmlDiscovered + 1}.html`;
        fileMap.set(synthPath, Buffer.from(rawStr, 'utf8'));
        htmlFiles.push(synthPath);
        embeddedHtmlDiscovered++;
      }
    }
  }

  const hasEncryptedAssetVault =
    (fileMap.has('assets/p/k') && fileMap.has('assets/p/i')) ||
    [...fileMap.keys()].some((k) => /^assets\/p\/f\/[a-f0-9]{16,}$/i.test(k));
  if (hasEncryptedAssetVault && !securityIndicators.includes('Encrypted Asset Container (assets/p/)')) {
    securityIndicators.push('Encrypted Asset Container (assets/p/)');
  }

  // Locate primary runnable HTML entry point by relevance & substance
  const scoreHtmlPath = (p: string): number => {
    const low = p.toLowerCase();
    const size = fileMap.get(p)?.length || 0;
    let score = Math.min(400, Math.round(size / 250));
    if (/(^|\/)index\.html?$/i.test(low)) score += 500;
    if (/^(?:assets\/)?(?:www|public|dist|web|app|html)\//i.test(low)) score += 250;
    if (/(404|error|offline|splash|loading|empty)/i.test(low)) score -= 450;
    return score;
  };
  const entryHtmlPath = [...htmlFiles].sort((a, b) => scoreHtmlPath(b) - scoreHtmlPath(a))[0];

  let consolidatedResult: ReturnType<typeof consolidateHtmlBundle> | null = null;
  if (entryHtmlPath) {
    const rawHtmlBuf = fileMap.get(entryHtmlPath);
    if (rawHtmlBuf) {
      consolidatedResult = consolidateHtmlBundle(
        entryHtmlPath,
        rawHtmlBuf.toString('utf8'),
        fileMap
      );
      if (!manifest.appLabel) {
        const tm = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(consolidatedResult.html);
        if (tm && tm[1].trim()) manifest.appLabel = tm[1].trim().slice(0, 60);
      }
    }
  }

  let outputMode: 'html' | 'zip' = 'zip';
  let decisionReason = 'Complex or native Android architecture — packaged into organized source ZIP.';

  const isHeavyNativeEngine = hasFlutter || hasUnity || hasRn || archiveFormat === 'AAB';
  const tooManyNativeAppClasses = customClassesAll.length > 45;

  if (hasEncryptedAssetVault && !consolidatedResult) {
    decisionReason =
      'This APK stores its web code inside an encrypted asset container (no plain HTML inside). Decoded Manifest, DEX bytecode, layouts & metadata into ZIP. For studio-built apps, use CODE BACKUPS for the original HTML/ZIP.';
  } else if (!consolidatedResult || !entryHtmlPath) {
    decisionReason =
      'No embedded HTML file exists inside this native APK — extracted Manifest, decoded Dalvik Java classes, res layouts & endpoints into ZIP.';
  } else if (isHeavyNativeEngine) {
    decisionReason = `Detected ${frameworkStack[0]} runtime — exported complete structured source ZIP + runnable HTML preview.`;
  } else if (tooManyNativeAppClasses) {
    decisionReason = `Native Java/Kotlin app (${customClassesAll.length} classes) with local web assets — exported full source ZIP + consolidated HTML.`;
  } else if (consolidatedResult.hasEsmRelativeImports) {
    decisionReason = 'Multi-chunk ES module JS imports detected — exported structured ZIP to preserve module imports.';
  } else if (htmlFiles.length > 3 && consolidatedResult.referencedOtherHtmls.length >= 2) {
    decisionReason = `Multi-page HTML app (${htmlFiles.length} pages) — exported full structured ZIP + standalone HTML entry.`;
  } else if (Buffer.byteLength(consolidatedResult.html, 'utf8') > MAX_SINGLE_HTML_BYTES) {
    decisionReason = 'Bundled HTML exceeds 8 MB single-file threshold — exported compressed source ZIP.';
  } else {
    outputMode = 'html';
    decisionReason = `Web-driven app extracted & consolidated cleanly (${consolidatedResult.inlinedCount} asset(s) merged into 1 runnable HTML).`;
  }

  const baseInfo = {
    outputMode,
    decisionReason,
    archiveFormat,
    originalFilename: filename,
    inputSizeBytes: inputBytes.length,
    inputSha256,
    signingInfo: {
      hasV1Signature: certFiles.length > 0,
      hasV2OrV3Block,
      certFiles,
      certSha256,
    },
    frameworkStack,
    nativeArchitectures: [...nativeArchSet].sort(),
    nativeLibraries: nativeLibs.slice(0, 60),
    manifest,
    dex: dexAnalysis,
    endpoints,
    assetStats,
  };

  const reportText = buildPlainTextReport(baseInfo);
  const reportHtml = buildInteractiveHtmlReport(baseInfo);

  // Always build complete structured ZIP archive
  const outZip = new AdmZip();
  outZip.addFile('00_IMPORTANT_REPORT.html', Buffer.from(reportHtml, 'utf8'));
  outZip.addFile('00_IMPORTANT_REPORT.txt', Buffer.from(reportText, 'utf8'));
  if (manifest.rawXml) {
    outZip.addFile('AndroidManifest.xml', Buffer.from(manifest.rawXml, 'utf8'));
  }
  if (arscStrings.length > 0) {
    outZip.addFile(
      'resources_strings.txt',
      Buffer.from(arscStrings.slice(0, 25_000).join('\n'), 'utf8')
    );
  }
  outZip.addFile(
    'endpoints_and_secrets.json',
    Buffer.from(
      JSON.stringify(
        {
          packageName: manifest.packageName,
          versionName: manifest.versionName,
          versionCode: manifest.versionCode,
          minSdk: manifest.minSdk,
          targetSdk: manifest.targetSdk,
          frameworkStack,
          splitApkNames,
          signingInfo: baseInfo.signingInfo,
          permissions: manifest.permissions,
          endpoints,
          securityIndicators,
        },
        null,
        2
      ),
      'utf8'
    )
  );

  if (bestIcon) {
    const iconExt = path.extname(bestIcon.name) || '.png';
    outZip.addFile(`app_icon${iconExt}`, bestIcon.bytes);
  }

  for (const xr of extraXmlRes) {
    const safeXmlPath = sanitizeArchivePath(xr.name);
    if (safeXmlPath) {
      outZip.addFile(`res_decoded/${safeXmlPath}`, Buffer.from(xr.xml, 'utf8'));
    }
  }

  for (const [rel, data] of fileMap.entries()) {
    const safeRel = sanitizeArchivePath(rel);
    if (safeRel) {
      outZip.addFile(`assets_source/${safeRel}`, data);
    }
  }

  let unifiedHtmlOutput: ExtractionOutput['unifiedHtmlOutput'];
  if (consolidatedResult && Buffer.byteLength(consolidatedResult.html, 'utf8') <= MAX_SINGLE_HTML_BYTES) {
    const bannerComment =
      `<!--\n` +
      `  EXTRACTED BY APK CONVERTER STUDIO | Entry: ${entryHtmlPath.replace(/-->/g, '-- >')}\n` +
      `  Package: ${manifest.packageName} | Version: ${manifest.versionName}\n` +
      `-->\n`;
    const unifiedBytes = Buffer.from(bannerComment + consolidatedResult.html, 'utf8');
    unifiedHtmlOutput = {
      filename: `${baseTitle}_app_source.html`,
      bytes: unifiedBytes,
    };
    outZip.addFile('01_EXTRACTED_APP_SOURCE.html', unifiedBytes);
  }

  for (const df of decompiledFiles) {
    const safeRel = sanitizeArchivePath(df.relPath);
    if (safeRel) {
      outZip.addFile(`decompiled_java/${safeRel}`, Buffer.from(df.content, 'utf8'));
    }
  }

  const zipOutput = {
    filename: `${baseTitle}_full_source.zip`,
    bytes: outZip.toBuffer(),
  };

  const outputFilename = unifiedHtmlOutput ? unifiedHtmlOutput.filename : zipOutput.filename;
  const outputBytes = unifiedHtmlOutput ? unifiedHtmlOutput.bytes : zipOutput.bytes;
  const outputMime = unifiedHtmlOutput ? 'text/html' : 'application/zip';

  const telegramSummaryHtml = buildTelegramSummary(baseInfo, {
    htmlName: unifiedHtmlOutput?.filename,
    htmlSize: unifiedHtmlOutput?.bytes.length,
    zipName: zipOutput.filename,
    zipSize: zipOutput.bytes.length,
  });

  return {
    ...baseInfo,
    reportText,
    reportHtml,
    outputFilename,
    outputBytes,
    outputMime,
    unifiedHtmlOutput,
    zipOutput,
    telegramSummaryHtml,
  };
}

export interface WebLinkItem {
  url: string;
  kind: 'Telegram' | 'API / Endpoint' | 'Website';
  occurrences: number;
}

const EDITABLE_WEB_TEXT_EXT_RE = /\.(html?|js|mjs|cjs|css|json|txt|xml|svg)$/i;

export function inspectWebProjectLinks(filename: string, bytes: Buffer): WebLinkItem[] {
  const counts = new Map<string, number>();
  const urlRe = /https?:\/\/[^\s"'<>\\`)\]]{4,240}/gi;

  const scanText = (text: string) => {
    urlRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = urlRe.exec(text)) !== null) {
      const cleaned = m[0].replace(/[.,;:!?]+$/, '');
      if (NOISY_URL_PREFIXES.some((p) => cleaned.toLowerCase().startsWith(p))) continue;
      counts.set(cleaned, (counts.get(cleaned) || 0) + 1);
    }
  };

  if (filename.toLowerCase().endsWith('.zip')) {
    const zip = new AdmZip(bytes);
    let inspectedBytes = 0;
    for (const entry of zip.getEntries()) {
      if (entry.isDirectory) continue;
      const safeRel = sanitizeArchivePath(entry.entryName);
      if (!safeRel || !EDITABLE_WEB_TEXT_EXT_RE.test(safeRel)) continue;
      if (entry.header.size > MAX_TEXT_FILE_BYTES || inspectedBytes + entry.header.size > MAX_ARCHIVE_INSPECT_BYTES) {
        continue;
      }
      inspectedBytes += entry.header.size;
      scanText(entry.getData().toString('utf8'));
    }
  } else {
    scanText(bytes.toString('utf8'));
  }

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 30)
    .map(([url, occurrences]) => {
      const lower = url.toLowerCase();
      const kind: WebLinkItem['kind'] =
        lower.includes('t.me/') || lower.includes('telegram.me/') || lower.includes('api.telegram.org')
          ? 'Telegram'
          : lower.includes('/api') ||
              lower.includes('firebase') ||
              lower.includes('supabase') ||
              lower.includes('workers.dev')
            ? 'API / Endpoint'
            : 'Website';
      return { url, kind, occurrences };
    });
}

export function replaceWebProjectLink(
  filename: string,
  bytes: Buffer,
  targetUrl: string,
  replacementUrl: string
): { filename: string; bytes: Buffer; replacedCount: number; mime: string } {
  const validTarget = targetUrl.trim();
  const parsedReplacement = safeHref(replacementUrl);
  if (!validTarget || !parsedReplacement) {
    throw new Error('Replacement URL must be a valid http:// or https:// web address.');
  }

  if (filename.toLowerCase().endsWith('.zip')) {
    const srcZip = new AdmZip(bytes);
    const outZip = new AdmZip();
    let replacedCount = 0;
    let inspectedBytes = 0;

    for (const entry of srcZip.getEntries()) {
      if (entry.isDirectory) continue;
      const safeRel = sanitizeArchivePath(entry.entryName);
      if (!safeRel) continue;
      if (entry.header.size > MAX_TEXT_FILE_BYTES || inspectedBytes + entry.header.size > MAX_ARCHIVE_INSPECT_BYTES) {
        outZip.addFile(safeRel, entry.getData());
        continue;
      }
      const raw = entry.getData();
      inspectedBytes += raw.length;
      if (EDITABLE_WEB_TEXT_EXT_RE.test(safeRel)) {
        const text = raw.toString('utf8');
        if (text.includes(validTarget)) {
          const parts = text.split(validTarget);
          replacedCount += parts.length - 1;
          outZip.addFile(safeRel, Buffer.from(parts.join(parsedReplacement), 'utf8'));
          continue;
        }
      }
      outZip.addFile(safeRel, raw);
    }

    return {
      filename: filename.replace(/\.zip$/i, '_updated.zip'),
      bytes: outZip.toBuffer(),
      replacedCount,
      mime: 'application/zip',
    };
  }

  const text = bytes.toString('utf8');
  const parts = text.split(validTarget);
  const replacedCount = Math.max(0, parts.length - 1);
  return {
    filename: filename.replace(/\.(html?)$/i, '_updated.$1'),
    bytes: Buffer.from(parts.join(parsedReplacement), 'utf8'),
    replacedCount,
    mime: 'text/html',
  };
}
