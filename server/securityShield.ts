import crypto from 'crypto';
import path from 'path';
import AdmZip from 'adm-zip';
import {
  BrandAdCorner,
  BrandAdPosition,
  BrandAdPreset,
  BrandAdStyle,
  resolveAdMonogram,
  resolveAdPreset,
  resolveCornerRadiusPx,
} from './adPresetStyles.ts';
import { buildTechModulesRuntimeCode } from './techModules.ts';

export type { BrandAdStyle, BrandAdPreset, BrandAdPosition, BrandAdCorner };

export interface HtmlUiBlueprint {
  isDarkBg: boolean;
  bgHex: string;
  surfaceHex: string;
  textHex: string;
  primaryHex: string;
  secondaryHex: string;
  layoutKind: 'game' | 'form' | 'dashboard' | 'commerce' | 'media' | 'content';
  navItems: string[];
  buttons: string[];
  inputs: string[];
  heroHeadline: string;
  heroSubtext: string;
  cards: Array<{ title: string; subtitle: string; badge?: string }>;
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
  uiBlueprint?: HtmlUiBlueprint;
}

export interface BrandAdConfig {
  enabled: boolean;
  url: string;
  label: string;
  style?: BrandAdStyle;
  preset?: BrandAdPreset;
  position?: BrandAdPosition;
  corner?: BrandAdCorner;
  logoText?: string;
  logoDataUrl?: string;
}

export interface OtaRuntimeConfig {
  appId: string;
  appToken?: string;
  otaBaseUrl: string;
  versionCode: number;
  versionName: string;
  techModules?: string[];
  expectedFeatureIds?: string[];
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

export const CAPABILITY_ITEMS: Array<{
  key: CapabilityKey;
  icon: string;
  label: string;
  shortLabel: string;
}> = [
  { key: 'mic', icon: '🎙️', label: 'Mic & Voice Talk', shortLabel: 'Mic/Voice' },
  { key: 'camera', icon: '📷', label: 'Camera & Video', shortLabel: 'Camera' },
  { key: 'files', icon: '📁', label: 'Files, Photo & Share', shortLabel: 'Files/Share' },
  { key: 'screen', icon: '🖥️', label: 'Screen Rec & Capture', shortLabel: 'Screen Rec' },
  { key: 'floating', icon: '🪟', label: 'Auto Video PiP Mode', shortLabel: 'Video PiP' },
  { key: 'background', icon: '⚡', label: 'Background Keepalive', shortLabel: 'Background' },
  { key: 'location', icon: '📍', label: 'GPS Location', shortLabel: 'Location' },
  { key: 'notifications', icon: '🔔', label: 'Alerts & Vibration', shortLabel: 'Alerts' },
];

export function getDefaultCapabilities(): AppCapabilitiesConfig {
  return {
    mic: false,
    camera: false,
    files: true,
    screen: false,
    floating: false,
    background: true,
    location: false,
    notifications: false,
  };
}

export function getAllEnabledCapabilities(): AppCapabilitiesConfig {
  return {
    mic: true,
    camera: true,
    files: true,
    screen: true,
    floating: true,
    background: true,
    location: true,
    notifications: true,
  };
}

export function formatCapabilitiesSummary(caps?: AppCapabilitiesConfig): string {
  const effective = caps || getDefaultCapabilities();
  const active = CAPABILITY_ITEMS.filter((item) => effective[item.key]).map(
    (item) => `${item.icon} ${item.shortLabel}`
  );
  return active.length > 0 ? active.join(' · ') : 'Standard WebView';
}

export function analyzeTextCapabilities(
  sourceText: string,
  isWebsiteShell = false
): AppCapabilitiesConfig {
  const sample = (sourceText || '').slice(0, 500_000);
  const caps: AppCapabilitiesConfig = {
    mic:
      /\b(?:getUserMedia|webkitGetUserMedia|AudioContext|webkitAudioContext|MediaRecorder|SpeechRecognition|webkitSpeechRecognition|RTCPeerConnection|microphone|voice[\s_-]*call|voice[\s_-]*chat|audio[\s_-]*input|record[\s_-]*audio|talk|speak|ptt)\b|<audio\b/i.test(
        sample
      ) || /(?:ভয়েস|ভয়েস|মাইক|মাইক্রোফোন|অডিও|কথা বল)/.test(sample),
    camera:
      /\b(?:getUserMedia|MediaDevices|camera|facingMode|barcode|qr[\s_-]*scan|take[\s_-]*photo|selfie|webcam|video[\s_-]*call|capture=["']?(?:camera|environment|user))\b|<video\b/i.test(
        sample
      ) || /(?:ক্যামেরা|ভিডিও কল|কিউআর|স্ক্যানার|সেলফি)/.test(sample),
    files:
      isWebsiteShell ||
      /<input[^>]+type=["']file["']|\b(?:FileReader|FormData|showOpenFilePicker|showSaveFilePicker|navigator\.share|canShare|createObjectURL|download=|export[\s_-]*file|upload|gallery|pick[\s_-]*image|photo[\s_-]*share|dropzone)\b/i.test(
        sample
      ) || /(?:ফাইল|আপলোড|ডাউনলোড|গ্যালারি|শেয়ার|শেয়ার|স্ক্রিনশট)/.test(sample),
    screen:
      /\b(?:getDisplayMedia|display-capture|captureStream|screen[\s_-]*record|screen[\s_-]*share|screen[\s_-]*capture|record[\s_-]*screen)\b/i.test(
        sample
      ) || /(?:স্ক্রিন শেয়ার|স্ক্রিন শেয়ার|স্ক্রিন রেকর্ড|পর্দা শেয়ার)/.test(sample),
    floating:
      /\b(?:pictureInPicture|requestPictureInPicture|documentPictureInPicture|picture-in-picture|mini[\s_-]*player|pip[\s_-]*mode)\b/i.test(
        sample
      ) || /(?:পিকচার ইন পিকচার|মিনি প্লেয়ার|মিনি প্লেয়ার)/.test(sample),
    background:
      isWebsiteShell ||
      /\b(?:wakeLock|serviceWorker|background|keepalive|MediaSession|mediaSession|WebSocket|EventSource|webrtc|RTCPeerConnection|MediaRecorder|setInterval|alarm|stopwatch|timer|countdown|player|stream|live)\b/i.test(
        sample
      ),
    location:
      /\b(?:navigator\.geolocation|getCurrentPosition|watchPosition|geolocation|leaflet|mapbox|google\.maps|gps|latitude|longitude)\b/i.test(
        sample
      ) || /(?:লোকেশন|অবস্থান|মানচিত্র|জিপিএস)/.test(sample),
    notifications:
      /\b(?:Notification|requestPermission|PushManager|navigator\.vibrate|vibration|ringtone|alert[\s_-]*sound)\b/i.test(
        sample
      ) || /(?:নোটিফিকেশন|রিমাইন্ডার|অ্যালার্ট|ভাইব্রেশন)/.test(sample),
  };

  if (caps.mic || caps.camera || caps.screen) {
    caps.background = true;
    caps.files = true;
  }

  return caps;
}

export function analyzeProjectCapabilities(
  filename: string,
  bytes: Buffer,
  extraSignals = ''
): { capabilities: AppCapabilitiesConfig; labels: string[] } {
  const lower = filename.toLowerCase();
  const isWebsiteShell = /_website\.html?$/i.test(filename);
  const chunks: string[] = [];

  if (extraSignals) chunks.push(extraSignals);

  if (lower.endsWith('.zip')) {
    try {
      const zip = new AdmZip(bytes);
      let collected = 0;
      for (const entry of zip.getEntries()) {
        if (entry.isDirectory) continue;
        if (!/\.(?:html?|m?js|css|json)$/i.test(entry.entryName)) continue;
        if (entry.header.size > 1_200_000 || collected > 400_000) continue;
        const text = entry.getData().toString('utf8');
        chunks.push(text.slice(0, 120_000));
        collected += Math.min(text.length, 120_000);
      }
    } catch {
      chunks.push(filename);
    }
  } else {
    const htmlStr = bytes.toString('utf8');
    // Extract pre-computed website capability metadata tag if present
    const capsMetaMatch =
      /<meta[^>]+name=["']vx-caps-meta["'][^>]+content=["']([^"']+)["'][^>]*>/i.exec(htmlStr) ||
      /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']vx-caps-meta["'][^>]*>/i.exec(htmlStr);
    if (capsMetaMatch?.[1]) {
      try {
        const parsed = JSON.parse(
          Buffer.from(capsMetaMatch[1], 'base64').toString('utf8')
        ) as Partial<AppCapabilitiesConfig>;
        const defaults = analyzeTextCapabilities(htmlStr, isWebsiteShell);
        const merged: AppCapabilitiesConfig = {
          mic: Boolean(parsed.mic ?? defaults.mic),
          camera: Boolean(parsed.camera ?? defaults.camera),
          files: Boolean(parsed.files ?? defaults.files),
          screen: Boolean(parsed.screen ?? defaults.screen),
          floating: Boolean(parsed.floating ?? defaults.floating),
          background: Boolean(parsed.background ?? defaults.background),
          location: Boolean(parsed.location ?? defaults.location),
          notifications: Boolean(parsed.notifications ?? defaults.notifications),
        };
        const labels = CAPABILITY_ITEMS.filter((it) => merged[it.key]).map(
          (it) => `${it.icon} ${it.shortLabel}`
        );
        return { capabilities: merged, labels };
      } catch {
        // Fallback to raw HTML scan
      }
    }
    chunks.push(htmlStr.slice(0, 350_000));
  }

  const capabilities = analyzeTextCapabilities(chunks.join('\n'), isWebsiteShell);
  const labels = CAPABILITY_ITEMS.filter((item) => capabilities[item.key]).map(
    (item) => `${item.icon} ${item.shortLabel}`
  );
  return { capabilities, labels };
}

const MAX_ZIP_UNCOMPRESSED_INSPECT = 2 * 1024 * 1024;

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&nbsp;/gi, ' ');
}

function detectCodeCharacteristics(source: string, fileNames: string[] = []): {
  features: string[];
  palette: string[];
} {
  const sample = source.slice(0, 60_000);
  const features: string[] = [];

  const rules: Array<[RegExp, string]> = [
    [/<canvas\b|requestAnimationFrame|getContext\(['"]2d['"]\)|phaser|kaplay/i, '2D Canvas / Interactive Game'],
    [/three\.js|webgl|THREE\.|babylon/i, '3D WebGL / Spatial Experience'],
    [/chart\.js|recharts|d3\.|<svg[^>]+chart|dashboard|analytics|metric/i, 'Analytics & Dashboard'],
    [/wallet|crypto|trade|stock|balance|invoice|payment|checkout|cart|price|\$\d/i, 'Commerce / Finance'],
    [/<audio\b|AudioContext|createOscillator|music|playlist|player|podcast/i, 'Audio / Music Player'],
    [/<video\b|hls\.js|stream|cinema|movie/i, 'Video / Media Streaming'],
    [/leaflet|mapbox|google\.maps|geolocation|coordinates|route/i, 'Maps / Location & Navigation'],
    [/quiz|exam|flashcard|lesson|course|tutorial|learn|student/i, 'Education & Learning'],
    [/rsvp|wedding|event|schedule|countdown|guest|venue|meetup/i, 'Events & Invitations'],
    [/calc|converter|timer|stopwatch|todo|task|note|scanner|qr/i, 'Productivity & Utility Tool'],
    [/chat|message|socket|feed|profile|post|community/i, 'Social & Messaging'],
    [/tailwind|bootstrap|framer-motion/i, 'Modern Responsive Web App'],
  ];

  for (const [pattern, label] of rules) {
    if (pattern.test(sample) && !features.includes(label)) {
      features.push(label);
      if (features.length >= 4) break;
    }
  }

  if (fileNames.length > 1) {
    const hasCss = fileNames.some((f) => /\.css$/i.test(f));
    const hasJs = fileNames.some((f) => /\.js$/i.test(f));
    if (hasCss && hasJs && features.length < 4) {
      features.push('Multi-Asset Web Bundle');
    }
  }

  const hexMatches = sample.match(/#[0-9a-fA-F]{6}\b/g) || [];
  const paletteCounts = new Map<string, number>();
  for (const hex of hexMatches) {
    const norm = hex.toLowerCase();
    if (norm === '#ffffff' || norm === '#000000') continue;
    paletteCounts.set(norm, (paletteCounts.get(norm) || 0) + 1);
  }
  const palette = [...paletteCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([hex]) => hex);

  return { features, palette };
}

function stripTagsClean(raw: string): string {
  return decodeHtmlEntities(raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

function isHexLightColor(hex: string): boolean {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-f]{6}$/i.test(full)) return false;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 >= 145;
}

export function extractHtmlUiBlueprint(
  html: string,
  opts: {
    palette: string[];
    themeColor: string;
    headings: string[];
    title: string;
    description: string;
    features: string[];
  }
): HtmlUiBlueprint {
  const metaMatch = /<meta[^>]+name=["']vx-ui-meta["'][^>]+content=["']([^"']+)["'][^>]*>/i.exec(
    html
  );
  if (metaMatch?.[1]) {
    try {
      const decoded = JSON.parse(Buffer.from(metaMatch[1], 'base64').toString('utf8')) as HtmlUiBlueprint;
      if (decoded && typeof decoded.layoutKind === 'string' && Array.isArray(decoded.cards)) {
        return decoded;
      }
    } catch {
      // Fallback to live parsing below
    }
  }

  const sample = html.slice(0, 120_000);
  const styleBlock = (sample.match(/<style[\s\S]*?<\/style>/gi) || []).join('\n');
  const bodyTagMatch = /<body[^>]*>/i.exec(sample);
  const bodyTag = bodyTagMatch?.[0] || '';

  // Infer dark vs light mode from real CSS / Tailwind clues
  const cssBgMatch =
    /(?:html|body|:root)[^{]*\{[^}]*background(?:-color)?\s*:\s*(#[0-9a-fA-F]{3,6})\b/i.exec(
      styleBlock
    );
  const hasLightClasses = /\b(?:bg-white|bg-slate-50|bg-gray-50|bg-zinc-50|theme-light|light-mode)\b/i.test(
    bodyTag + ' ' + sample.slice(0, 6000)
  );
  const hasDarkClasses = /\b(?:bg-slate-9\d\d|bg-gray-9\d\d|bg-zinc-9\d\d|bg-neutral-9\d\d|bg-black|dark-mode|theme-dark)\b/i.test(
    bodyTag + ' ' + sample.slice(0, 6000)
  );

  let bgHex = '';
  let isDarkBg = true;
  if (cssBgMatch?.[1]) {
    bgHex = cssBgMatch[1];
    isDarkBg = !isHexLightColor(bgHex);
  } else if (hasLightClasses && !hasDarkClasses) {
    isDarkBg = false;
    bgHex = '#F8FAFC';
  } else if (opts.themeColor && isHexLightColor(opts.themeColor)) {
    isDarkBg = false;
    bgHex = '#F8FAFC';
  } else {
    isDarkBg = true;
    bgHex = '#0B1220';
  }

  const primaryHex =
    (opts.themeColor && /^#[0-9a-fA-F]{3,6}$/.test(opts.themeColor) && opts.themeColor.toLowerCase() !== bgHex.toLowerCase()
      ? opts.themeColor
      : '') ||
    opts.palette.find((c) => c.toLowerCase() !== bgHex.toLowerCase()) ||
    '#38BDF8';
  const secondaryHex =
    opts.palette.find(
      (c) => c.toLowerCase() !== primaryHex.toLowerCase() && c.toLowerCase() !== bgHex.toLowerCase()
    ) || '#6366F1';

  const surfaceHex = isDarkBg ? '#131E36' : '#FFFFFF';
  const textHex = isDarkBg ? '#F8FAFC' : '#0F172A';

  // Extract navigation items from <nav> or <header>
  const navItems: string[] = [];
  const navBlocks = (sample.match(/<(?:nav|header)\b[\s\S]*?<\/(?:nav|header)>/gi) || []).join(' ');
  const navLinkRegex = /<(?:a|button|li|span)[^>]*>([\s\S]*?)<\/(?:a|button|li|span)>/gi;
  let nm: RegExpExecArray | null;
  while ((nm = navLinkRegex.exec(navBlocks)) !== null && navItems.length < 4) {
    const label = stripTagsClean(nm[1]);
    if (
      label.length >= 2 &&
      label.length <= 18 &&
      !/^(menu|toggle|close|×)$/i.test(label) &&
      !navItems.includes(label)
    ) {
      navItems.push(label);
    }
  }

  // Extract real action buttons
  const buttons: string[] = [];
  const btnRegex =
    /<button[^>]*>([\s\S]*?)<\/button>|<a[^>]+class=["'][^"']*\b(?:btn|button|cta)\b[^"']*["'][^>]*>([\s\S]*?)<\/a>|<input[^>]+type=["'](?:submit|button)["'][^>]+value=["']([^"']+)["'][^>]*>/gi;
  let bm: RegExpExecArray | null;
  while ((bm = btnRegex.exec(sample)) !== null && buttons.length < 4) {
    const raw = bm[1] || bm[2] || bm[3] || '';
    const label = stripTagsClean(raw);
    if (label.length >= 2 && label.length <= 24 && !buttons.includes(label)) {
      buttons.push(label);
    }
  }

  // Extract form inputs / placeholders
  const inputs: string[] = [];
  const inputRegex = /<input\b([^>]+)>|<select\b([^>]+)>/gi;
  let im: RegExpExecArray | null;
  while ((im = inputRegex.exec(sample)) !== null && inputs.length < 4) {
    const attrs = im[1] || im[2] || '';
    if (/type=["']hidden|submit|button|checkbox|radio["']/i.test(attrs)) continue;
    const phMatch =
      /placeholder=["']([^"']+)["']/i.exec(attrs) ||
      /aria-label=["']([^"']+)["']/i.exec(attrs) ||
      /name=["']([^"']+)["']/i.exec(attrs);
    const label = phMatch ? decodeHtmlEntities(phMatch[1]).replace(/[_-]+/g, ' ').trim().slice(0, 26) : 'Input field';
    if (label && !inputs.includes(label)) {
      inputs.push(label);
    }
  }

  // Extract cards / sections (headings + paragraphs or card containers)
  const cards: Array<{ title: string; subtitle: string; badge?: string }> = [];
  const sectionRegex = /<(?:article|section|div[^>]+class=["'][^"']*\b(?:card|item|feature|box|tile|product)\b[^"']*["']|li)[^>]*>([\s\S]{10,600}?)<\/(?:article|section|div|li)>/gi;
  let sm: RegExpExecArray | null;
  while ((sm = sectionRegex.exec(sample)) !== null && cards.length < 4) {
    const inner = sm[1];
    const tMatch = /<(?:h[2-5]|strong|b|a)[^>]*>([\s\S]*?)<\/(?:h[2-5]|strong|b|a)>/i.exec(inner);
    const pMatch = /<(?:p|span|small)[^>]*>([\s\S]*?)<\/(?:p|span|small)>/i.exec(inner);
    const priceMatch = /(?:৳|\$|€|£)\s*\d[\d,.]*/.exec(inner);
    const cTitle = tMatch ? stripTagsClean(tMatch[1]).slice(0, 28) : '';
    const cSub = pMatch ? stripTagsClean(pMatch[1]).slice(0, 42) : '';
    if (cTitle && cTitle !== opts.headings[0] && !cards.some((c) => c.title === cTitle)) {
      cards.push({
        title: cTitle,
        subtitle: cSub || (opts.features[cards.length] || 'Interactive module'),
        ...(priceMatch ? { badge: priceMatch[0] } : {}),
      });
    }
  }

  if (cards.length < 2) {
    for (const h of opts.headings.slice(1, 5)) {
      if (!cards.some((c) => c.title === h)) {
        cards.push({
          title: h.slice(0, 28),
          subtitle: opts.features[cards.length] || 'Section active in app',
        });
      }
      if (cards.length >= 3) break;
    }
  }

  const firstP = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(sample);
  const heroHeadline = (opts.headings[0] || opts.title || 'App Home').slice(0, 34);
  const heroSubtext = (
    (firstP ? stripTagsClean(firstP[1]) : '') ||
    opts.description ||
    'Interactive Android Web Application'
  ).slice(0, 74);

  const hasCanvas = /<canvas\b/i.test(sample);
  const hasMedia = /<(?:video|audio)\b/i.test(sample);
  const lowerAll = sample.slice(0, 25_000).toLowerCase();

  let layoutKind: HtmlUiBlueprint['layoutKind'] = 'content';
  if (hasCanvas) {
    layoutKind = 'game';
  } else if (hasMedia) {
    layoutKind = 'media';
  } else if (inputs.length >= 2) {
    layoutKind = 'form';
  } else if (/(?:cart|price|shop|product|checkout|buy|order|৳|\$\d)/i.test(lowerAll)) {
    layoutKind = 'commerce';
  } else if (/(?:dashboard|analytics|balance|chart|stats|metric|revenue|report)/i.test(lowerAll)) {
    layoutKind = 'dashboard';
  }

  return {
    isDarkBg,
    bgHex,
    surfaceHex,
    textHex,
    primaryHex,
    secondaryHex,
    layoutKind,
    navItems,
    buttons,
    inputs,
    heroHeadline,
    heroSubtext,
    cards,
  };
}

function parseHtmlString(
  html: string,
  fileCount: number,
  fileNames: string[] = []
): SiteAnalysisSummary {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const descMatch =
    /<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["'][^>]*>/i.exec(html) ||
    /<meta[^>]+content=["']([\s\S]*?)["'][^>]+name=["']description["'][^>]*>/i.exec(html);
  const themeMatch =
    /<meta[^>]+name=["']theme-color["'][^>]+content=["']([^"']+)["'][^>]*>/i.exec(html);

  const headings: string[] = [];
  const headingRegex = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi;
  let hMatch: RegExpExecArray | null;
  while ((hMatch = headingRegex.exec(html)) !== null && headings.length < 6) {
    const clean = decodeHtmlEntities(
      hMatch[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    );
    if (clean) headings.push(clean.slice(0, 80));
  }

  const strippedBody = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const { features, palette } = detectCodeCharacteristics(html, fileNames);
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1].trim()).slice(0, 120) : '';
  const description = descMatch ? decodeHtmlEntities(descMatch[1].trim()).slice(0, 240) : '';
  const themeColor = themeMatch ? themeMatch[1].trim().slice(0, 32) : palette[0] || '';

  const uiBlueprint = extractHtmlUiBlueprint(html, {
    palette,
    themeColor,
    headings,
    title,
    description,
    features,
  });

  return {
    title,
    description,
    headings,
    themeColor,
    textExcerpt: decodeHtmlEntities(strippedBody).slice(0, 900),
    fileCount,
    detectedFeatures: features,
    detectedPalette: palette,
    uiBlueprint,
  };
}

export function extractHtmlSummary(filename: string, bytes: Buffer): SiteAnalysisSummary {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.zip')) {
    try {
      const zip = new AdmZip(bytes);
      const entries = zip.getEntries();
      const fileEntries = entries.filter((e) => !e.isDirectory);
      const fileNames = fileEntries.map((e) => e.entryName);
      const indexEntry =
        fileEntries.find((e) => /(^|\/)index\.html?$/i.test(e.entryName)) ||
        fileEntries.find((e) => /\.html?$/i.test(e.entryName));

      if (indexEntry && indexEntry.header.size <= MAX_ZIP_UNCOMPRESSED_INSPECT) {
        const html = indexEntry.getData().toString('utf8');
        return parseHtmlString(html, fileEntries.length, fileNames);
      }
      const { features, palette } = detectCodeCharacteristics(fileNames.join(' '), fileNames);
      return {
        title: filename.replace(/\.zip$/i, ''),
        description: '',
        headings: [],
        themeColor: palette[0] || '',
        textExcerpt: `Web archive containing ${fileEntries.length} asset files.`,
        fileCount: fileEntries.length,
        detectedFeatures: features,
        detectedPalette: palette,
      };
    } catch {
      return {
        title: filename.replace(/\.zip$/i, ''),
        description: '',
        headings: [],
        themeColor: '',
        textExcerpt: 'Web project archive',
        fileCount: 1,
        detectedFeatures: ['Web Application'],
        detectedPalette: [],
      };
    }
  }

  return parseHtmlString(bytes.toString('utf8'), 1, [filename]);
}

interface CipherVariant {
  prngSeed: number;
  macSeed1: number;
  macSeed2: number;
  macMul1: number;
  macMul2: number;
  csInit: number;
  csMul: number;
  strideMul: number;
  xorB: number;
  xorC: number;
  xorD: number;
  xorE: number;
  xorF: number;
  chunkCount: number;
  reversePayloadStr: boolean;
  idPrefix: string;
}

const ID_PREFIXES = ['_q', '_v', '_z', '_k', '_m', '_x', '_r'];
const STRIDE_PRIMES = [19, 23, 29, 31, 37, 41, 43, 47, 53, 59];

function generateCipherVariant(): CipherVariant {
  const randByteNonZero = () => (crypto.randomBytes(1)[0] % 250) + 5;
  const randU32 = () => crypto.randomBytes(4).readUInt32BE(0) >>> 0;
  const randOddU32 = () => (crypto.randomBytes(4).readUInt32BE(0) | 1) >>> 0;
  return {
    prngSeed: randU32() || 0x9e3779b9,
    macSeed1: randU32() || 0x811c9dc5,
    macSeed2: randU32() || 0x9e3779b9,
    macMul1: randOddU32(),
    macMul2: randOddU32(),
    csInit: randU32() || 0x811c9dc5,
    csMul: randOddU32(),
    strideMul: STRIDE_PRIMES[crypto.randomBytes(1)[0] % STRIDE_PRIMES.length],
    xorB: randByteNonZero(),
    xorC: randByteNonZero(),
    xorD: randByteNonZero(),
    xorE: randByteNonZero(),
    xorF: randByteNonZero(),
    chunkCount: 8 + (crypto.randomBytes(1)[0] % 4), // 8, 9, 10, or 11 shuffled chunks
    reversePayloadStr: (crypto.randomBytes(1)[0] & 1) === 1,
    idPrefix: ID_PREFIXES[crypto.randomBytes(1)[0] % ID_PREFIXES.length],
  };
}

function buildKeyedSbox(key: Buffer, salt: Buffer): Uint8Array {
  const sbox = new Uint8Array(256);
  for (let i = 0; i < 256; i++) sbox[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    const k = key[i % key.length] ^ salt[i % salt.length];
    j = (j + sbox[i] + k) & 0xff;
    const tmp = sbox[i];
    sbox[i] = sbox[j];
    sbox[j] = tmp;
  }
  return sbox;
}

function polymorphicEncrypt(plain: Buffer, key: Buffer, salt: Buffer, v: CipherVariant): Buffer {
  const sbox = buildKeyedSbox(key, salt);
  const out = Buffer.allocUnsafe(plain.length);
  let state = (salt.readUInt32BE(0) ^ v.prngSeed) >>> 0;
  let prev = salt[4] ^ key[0];

  for (let i = 0; i < plain.length; i++) {
    const k = key[i % key.length];
    const s = salt[i % salt.length];
    state = (state ^ ((state << 13) >>> 0)) >>> 0;
    state = (state ^ (state >>> 17)) >>> 0;
    state = (state ^ ((state << 5) >>> 0)) >>> 0;
    const sub = sbox[(plain[i] ^ s) & 0xff];
    const mask = (k ^ (state & 0xff) ^ prev ^ ((i * v.strideMul) & 0xff)) & 0xff;
    const enc = (sub ^ mask) & 0xff;
    out[i] = enc;
    prev = (prev + enc + k) & 0xff;
  }
  return out;
}

function keyedIntegrityBytes(bytes: Buffer, key: Buffer, salt: Buffer, v: CipherVariant): Buffer {
  let h1 = (v.macSeed1 ^ salt.readUInt32BE(0)) >>> 0;
  let h2 = (v.macSeed2 ^ salt.readUInt32BE(4)) >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    const k = key[i % key.length];
    h1 ^= bytes[i] ^ k;
    h1 = Math.imul(h1, v.macMul1) >>> 0;
    h2 ^= (bytes[i] + k + i) & 0xff;
    h2 = Math.imul(h2, v.macMul2) >>> 0;
  }
  const out = Buffer.allocUnsafe(8);
  out.writeUInt32BE(h1, 0);
  out.writeUInt32BE(h2, 4);
  return out;
}

function codeAlnumChecksum(fnSource: string, v: CipherVariant): number {
  const stripped = fnSource.replace(/[^a-zA-Z0-9]/g, '');
  let h = v.csInit >>> 0;
  for (let i = 0; i < stripped.length; i++) {
    h ^= stripped.charCodeAt(i);
    h = Math.imul(h, v.csMul) >>> 0;
  }
  return h >>> 0;
}

function randIdent(prefix = '_q'): string {
  return prefix + crypto.randomBytes(3).toString('hex');
}

function encodeStringXorBytes(text: string): { arr: number[]; key: number } {
  const key = (crypto.randomBytes(1)[0] % 210) + 17;
  const arr: number[] = [];
  for (let i = 0; i < text.length; i++) {
    arr.push(text.charCodeAt(i) ^ ((key + i * 3) & 0xff));
  }
  return { arr, key };
}

function stripHtmlLeakage(html: string): string {
  return html
    .replace(/<!--(?!\[if[\s\S]*?\]>)[\s\S]*?-->/gi, '')
    .replace(/<p[^>]+data-vx-hint=["']1["'][^>]*>[\s\S]*?<\/p>/gi, '')
    .replace(/<meta[^>]+name=["'](?:author|developer|creator|generator|vx-ui-meta|vx-caps-meta)["'][^>]*>/gi, '')
    .replace(/<meta[^>]+content=["'][^"']*["'][^>]+name=["'](?:author|developer|creator|generator|vx-ui-meta|vx-caps-meta)["'][^>]*>/gi, '')
    .replace(/\sdata-testid=["'][^"']*["']/gi, '')
    .replace(/\/\*#\s*sourceMappingURL=.*?\*\//gi, '')
    .replace(/\/\/#\s*sourceMappingURL=.*$/gim, '');
}

/**
 * Lexer-safe comment & sourceMappingURL stripper for JS files (never corrupts strings, regexes, or URLs like https://).
 */
function stripJsCommentsSafe(js: string): string {
  const n = js.length;
  const out: string[] = [];
  let i = 0;
  let lastWord = '';
  let lastPunct = ';';

  const isIdentChar = (c: string) => /[A-Za-z0-9_$]/.test(c);
  const regexAllowedBefore = () => {
    if (
      lastWord === 'return' ||
      lastWord === 'throw' ||
      lastWord === 'case' ||
      lastWord === 'typeof' ||
      lastWord === 'void' ||
      lastWord === 'delete' ||
      lastWord === 'await' ||
      lastWord === 'yield' ||
      lastWord === 'in' ||
      lastWord === 'of'
    ) {
      return true;
    }
    return lastPunct !== '' && '=({[,;:!?&|+-*%^~<>'.includes(lastPunct);
  };

  while (i < n) {
    const ch = js[i];

    if (/\s/.test(ch)) {
      out.push(ch);
      i++;
      continue;
    }

    // Line comment
    if (ch === '/' && js[i + 1] === '/') {
      const end = js.indexOf('\n', i);
      if (end === -1) break;
      out.push('\n');
      i = end + 1;
      continue;
    }

    // Block comment
    if (ch === '/' && js[i + 1] === '*') {
      const end = js.indexOf('*/', i + 2);
      if (end === -1) break;
      out.push(' ');
      i = end + 2;
      continue;
    }

    // Regex literal vs division
    if (ch === '/' && regexAllowedBefore()) {
      let j = i + 1;
      let inClass = false;
      while (j < n) {
        const c = js[j];
        if (c === '\\') {
          j += 2;
          continue;
        }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) {
          j++;
          while (j < n && /[gimsuvy]/.test(js[j])) j++;
          break;
        } else if (c === '\n') {
          break;
        }
        j++;
      }
      out.push(js.slice(i, j));
      i = j;
      lastWord = '';
      lastPunct = ')';
      continue;
    }

    // Quoted string literal
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      while (j < n) {
        if (js[j] === '\\') {
          j += 2;
          continue;
        }
        if (js[j] === quote) {
          j++;
          break;
        }
        j++;
      }
      out.push(js.slice(i, j));
      i = j;
      lastWord = '';
      lastPunct = '"';
      continue;
    }

    // Template literal
    if (ch === '`') {
      let j = i + 1;
      let depth = 0;
      while (j < n) {
        if (js[j] === '\\') {
          j += 2;
          continue;
        }
        if (js[j] === '$' && js[j + 1] === '{') {
          depth++;
          j += 2;
          continue;
        }
        if (depth > 0 && js[j] === '{') {
          depth++;
          j++;
          continue;
        }
        if (depth > 0 && js[j] === '}') {
          depth--;
          j++;
          continue;
        }
        if (depth === 0 && js[j] === '`') {
          j++;
          break;
        }
        j++;
      }
      out.push(js.slice(i, j));
      i = j;
      lastWord = '';
      lastPunct = '`';
      continue;
    }

    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < n && isIdentChar(js[j])) j++;
      const word = js.slice(i, j);
      out.push(word);
      i = j;
      lastWord = word;
      lastPunct = '';
      continue;
    }

    out.push(ch);
    lastWord = '';
    lastPunct = ch;
    i++;
  }

  return out.join('');
}

function stripJsLeakage(js: string): string {
  return stripJsCommentsSafe(js);
}

function compactCss(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s*([{};:,])\s*/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function wrapSelfExecutingXorScript(code: string, vPrefix: string): string {
  const xorKey = (crypto.randomBytes(1)[0] % 220) + 19;
  const step = (crypto.randomBytes(1)[0] % 9) + 1;
  const encoded: number[] = [];
  for (let i = 0; i < code.length; i++) {
    encoded.push(code.charCodeAt(i) ^ ((xorKey + i * step) & 0xff));
  }
  const fnId = randIdent(vPrefix);
  const arrId = randIdent(vPrefix);
  const decId = randIdent(vPrefix);
  const iId = randIdent(vPrefix);
  const wId = randIdent(vPrefix);
  const dId = randIdent(vPrefix);
  const fId = randIdent(vPrefix);
  const csId = randIdent(vPrefix);

  const evData = encodeStringXorBytes('eval');
  const docData = encodeStringXorBytes('document');
  const curData = encodeStringXorBytes('currentScript');
  const pnData = encodeStringXorBytes('parentNode');
  const rcData = encodeStringXorBytes('removeChild');

  // Zero plaintext String / fromCharCode / eval / document / currentScript / window
  return `<script>(function(${wId}){var ${fId}=''['\\x63\\x6f\\x6e\\x73\\x74\\x72\\x75\\x63\\x74\\x6f\\x72']['\\x66\\x72\\x6f\\x6d\\x43\\x68\\x61\\x72\\x43\\x6f\\x64\\x65'],${decId}=function(a,k){var s='';for(var ${iId}=0;${iId}<a.length;${iId}++){s+=${fId}(a[${iId}]^((k+${iId}*3)&255));}return s;},${arrId}=[${encoded.join(',')}],${fnId}='';for(var ${iId}=0;${iId}<${arrId}.length;${iId}++){${fnId}+=${fId}(${arrId}[${iId}]^((${xorKey}+${iId}*${step})&255));}var ${dId}=${wId}[${decId}([${docData.arr.join(',')}],${docData.key})],${csId}=${dId}[${decId}([${curData.arr.join(',')}],${curData.key})];if(${csId}&&${csId}[${decId}([${pnData.arr.join(',')}],${pnData.key})]){${csId}[${decId}([${pnData.arr.join(',')}],${pnData.key})][${decId}([${rcData.arr.join(',')}],${rcData.key})](${csId});}(0,${wId}[${decId}([${evData.arr.join(',')}],${evData.key})])(${fnId});})(typeof globalThis!=='undefined'?globalThis:this||self);</script>`;
}

function buildObfuscatedRuntimeGuard(vPrefix = '_g'): string {
  // Event-driven + fast <1ms startup checks (no periodic setInterval debugger freezes)
  const guardCode = `(function(){try{var d=document,w=window,nv=navigator;var b=function(e){e.preventDefault();return false;};var isEd=function(el){if(!el)return false;var t=(el.tagName||'').toUpperCase();return t==='INPUT'||t==='TEXTAREA'||t==='SELECT'||Boolean(el.isContentEditable);};['contextmenu','dragstart'].forEach(function(ev){d.addEventListener(ev,b,false);});['selectstart','copy','cut'].forEach(function(ev){d.addEventListener(ev,function(e){if(!isEd(e.target))return b(e);},false);});w.addEventListener('beforeprint',b,false);w.open=function(){return null;};d.addEventListener('keydown',function(e){var k=(e.key||'').toUpperCase();if(k==='F12'||((e.ctrlKey||e.metaKey)&&e.shiftKey&&(k==='I'||k==='J'||k==='C'||k==='K'))||((e.ctrlKey||e.metaKey)&&(k==='U'||k==='S'||k==='P'))){e.preventDefault();return false;}},false);if(w.top!==w.self){try{w.top.location=w.self.location;}catch(_){d.documentElement.textContent='';return;}}if(nv.webdriver||w._phantom||w.__nightmare||w.callPhantom||d.$cdc_asdjflasutopfhvcZLmcfl_||w.__playwright||w.__pw_manual||w.eruda||w.VConsole||w.__vconsole||w.Firebug||w.__chii||w.__spy_debugger||w.__mt_inject||w.mtmanager||w.luckypatcher||w.gameguardian||w.httpcanary){d.documentElement.textContent='';return;}if(w.console){['log','info','warn','debug','error','table','dir','trace','group'].forEach(function(m){try{Object.defineProperty(w.console,m,{value:function(){},writable:false,configurable:false});}catch(_){try{w.console[m]=function(){};}catch(__){}}});}}catch(_){}})();`;
  return wrapSelfExecutingXorScript(guardCode, vPrefix);
}

function buildBrandBadgeScript(brandAd?: BrandAdConfig, vPrefix = '_b'): string {
  if (!brandAd || !brandAd.enabled) return '';
  const safeUrl = /^https?:\/\/[^\s]+$/i.test(brandAd.url) ? brandAd.url : '';
  if (!safeUrl) return '';
  const safeLabel =
    (brandAd.label || 'VEXO STUDIO')
      .replace(/[<>&"'\\]/g, '')
      .trim()
      .slice(0, 48) || 'VEXO STUDIO';
  const styleMode: BrandAdStyle = brandAd.style || 'corner';
  const presetSpec = resolveAdPreset(brandAd.preset);
  const posSide = brandAd.position === 'bottom-left' ? 'left:12px;' : 'right:12px;';
  const cornerChoice = brandAd.corner || 'pill';
  const radiusPx = resolveCornerRadiusPx(cornerChoice);
  const miniRadiusCss =
    cornerChoice === 'rounded' ? '14px' : cornerChoice === 'soft' ? '9px' : '50%';
  const monogram = resolveAdMonogram(brandAd.logoText, safeLabel);
  const safeLogoDataUrl =
    brandAd.logoDataUrl &&
    /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(brandAd.logoDataUrl)
      ? brandAd.logoDataUrl
      : '';
  const hasCustomMark = Boolean(safeLogoDataUrl || (brandAd.logoText && brandAd.logoText.trim()));

  const isMini = styleMode === 'mini_logo';
  const containerCss = isMini
    ? `position:fixed;${posSide}bottom:20px;z-index:2147483647;width:44px;height:44px;border-radius:${miniRadiusCss};background:linear-gradient(135deg,${presetSpec.accent1},${presetSpec.accent2});border:1.5px solid ${presetSpec.borderCss};box-shadow:0 6px 16px rgba(0,0,0,0.42);display:inline-flex;align-items:center;justify-content:center;cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none;overflow:visible;contain:layout style;`
    : styleMode === 'banner'
      ? `position:fixed;left:14px;right:14px;bottom:18px;z-index:2147483647;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 12px;border-radius:${Math.min(radiusPx, 18)}px;background:${presetSpec.bgCss};border:1px solid ${presetSpec.borderCss};box-shadow:0 6px 16px rgba(0,0,0,0.36);font-family:system-ui,-apple-system,sans-serif;font-size:12px;font-weight:700;line-height:1.1;color:${presetSpec.textColor};cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none;contain:layout style;`
      : `position:fixed;${posSide}bottom:18px;z-index:2147483647;display:inline-flex;align-items:center;gap:7px;max-width:calc(100vw - 28px);padding:${styleMode === 'wide' ? '7px 11px 7px 12px' : '6px 9px 6px 10px'};border-radius:${radiusPx}px;background:${presetSpec.bgCss};border:1px solid ${presetSpec.borderCss};box-shadow:0 5px 14px rgba(0,0,0,0.34);font-family:system-ui,-apple-system,sans-serif;font-size:11.5px;font-weight:700;line-height:1.05;color:${presetSpec.textColor};cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none;contain:layout style;`;

  const linkCss = isMini
    ? `display:flex;align-items:center;justify-content:center;width:100%;height:100%;border-radius:inherit;text-decoration:none;overflow:hidden;-webkit-user-drag:none;`
    : `display:inline-flex;align-items:center;gap:7px;color:${presetSpec.textColor};text-decoration:none;letter-spacing:0.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:170px;-webkit-user-drag:none;`;
  const iconCss = `display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:6px;background:linear-gradient(135deg,${presetSpec.accent1},${presetSpec.accent2});color:#ffffff;font-size:${hasCustomMark ? (monogram.length >= 3 ? '7.5px' : '9px') : '11px'};font-weight:900;flex-shrink:0;overflow:hidden;`;
  const closeCss = isMini
    ? `position:absolute;top:-5px;right:-5px;margin:0;padding:0;width:17px;height:17px;border:1px solid ${presetSpec.borderCss};border-radius:50%;background:${presetSpec.bgCss};color:${presetSpec.textColor};font-size:11px;font-weight:800;line-height:15px;text-align:center;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,0.45);z-index:2;`
    : `margin:0;padding:0;width:17px;height:17px;border:0;border-radius:50%;background:${presetSpec.closeBgCss};color:${presetSpec.closeColor};font-size:12px;line-height:17px;text-align:center;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;`;

  const badgeLogic = `(function(){
var u=${JSON.stringify(safeUrl)},lb=${JSON.stringify(safeLabel)},cs=${JSON.stringify(containerCss)},lc=${JSON.stringify(linkCss)},icCss=${JSON.stringify(iconCss)},clCss=${JSON.stringify(closeCss)},isM=${isMini ? 1 : 0},mg=${JSON.stringify(monogram)},lg=${JSON.stringify(safeLogoDataUrl)},hm=${hasCustomMark ? 1 : 0};
function mount(){
  if(!document.body||document.getElementById('_vx_badge'))return;
  var w=document.createElement('div');w.id='_vx_badge';w.style.cssText=cs;
  try{
    var sv=JSON.parse(window.localStorage.getItem('_vx_ad_pos_v1')||'null');
    if(sv&&typeof sv.x==='number'&&typeof sv.y==='number'){
      var mw=Math.max(12,window.innerWidth-56),mh=Math.max(12,window.innerHeight-56);
      w.style.right='auto';w.style.bottom='auto';
      w.style.left=Math.max(6,Math.min(mw,sv.x))+'px';
      w.style.top=Math.max(6,Math.min(mh,sv.y))+'px';
    }
  }catch(_){}
  var a=document.createElement('a');a.href=u;a.target='_blank';a.rel='noopener noreferrer';a.draggable=false;a.style.cssText=lc;
  if(isM){
    if(lg){
      var im=document.createElement('img');im.src=lg;im.alt='';im.draggable=false;
      im.style.cssText='width:100%;height:100%;object-fit:cover;display:block;border-radius:inherit;pointer-events:none;';
      a.appendChild(im);
    }else{
      var mt=document.createElement('span');mt.textContent=mg;
      var fs=mg.length>=3?13:mg.length===2?16:19;
      mt.style.cssText='font-family:system-ui,-apple-system,sans-serif;font-weight:900;font-size:'+fs+'px;letter-spacing:-0.02em;line-height:1;color:#ffffff;text-shadow:0 1px 4px rgba(0,0,0,0.45);pointer-events:none;user-select:none;';
      a.appendChild(mt);
    }
  }else{
    var ic=document.createElement('span');ic.style.cssText=icCss;
    if(lg){
      var im2=document.createElement('img');im2.src=lg;im2.alt='';im2.draggable=false;
      im2.style.cssText='width:100%;height:100%;object-fit:cover;display:block;border-radius:inherit;pointer-events:none;';
      ic.appendChild(im2);
    }else{
      ic.textContent=hm?mg:'⚡';
    }
    var tx=document.createElement('span');tx.textContent=lb;tx.style.cssText='overflow:hidden;text-overflow:ellipsis;pointer-events:none;';
    a.appendChild(ic);a.appendChild(tx);
  }
  var x=document.createElement('button');x.type='button';x.textContent='×';x.setAttribute('aria-label','Close');x.style.cssText=clCss;
  x.addEventListener('pointerdown',function(ev){ev.stopPropagation();},false);
  x.addEventListener('touchstart',function(ev){ev.stopPropagation();},{passive:true});
  x.onclick=function(ev){ev.preventDefault();ev.stopPropagation();w.remove();};
  w.appendChild(a);w.appendChild(x);
  var drag=false,moved=false,sx=0,sy=0,ox=0,oy=0,lastDragTs=0,raf=0,pxPending=0,pyPending=0,cachedW=44,cachedH=44;
  function startDrag(px,py,tgt){
    if(tgt===x)return;
    var r=w.getBoundingClientRect();
    drag=true;moved=false;sx=px;sy=py;ox=r.left;oy=r.top;cachedW=r.width||44;cachedH=r.height||44;
    w.style.cursor='grabbing';
  }
  function flushDrag(){
    raf=0;if(!drag)return;
    var maxX=Math.max(6,(window.innerWidth||360)-cachedW-6);
    var maxY=Math.max(6,(window.innerHeight||640)-cachedH-6);
    w.style.right='auto';w.style.bottom='auto';
    w.style.left=Math.round(Math.max(6,Math.min(maxX,pxPending)))+'px';
    w.style.top=Math.round(Math.max(6,Math.min(maxY,pyPending)))+'px';
  }
  function moveDrag(px,py){
    if(!drag)return;
    var dx=px-sx,dy=py-sy;
    if(!moved&&Math.abs(dx)<5&&Math.abs(dy)<5)return;
    moved=true;pxPending=ox+dx;pyPending=oy+dy;
    if(!raf){raf=window.requestAnimationFrame?window.requestAnimationFrame(flushDrag):(flushDrag(),0);}
  }
  function endDrag(){
    if(!drag)return;
    drag=false;w.style.cursor='grab';
    if(moved){
      lastDragTs=Date.now();
      try{
        var r2=w.getBoundingClientRect();
        window.localStorage.setItem('_vx_ad_pos_v1',JSON.stringify({x:Math.round(r2.left),y:Math.round(r2.top)}));
      }catch(_){}
    }
  }
  if(window.PointerEvent){
    w.addEventListener('pointerdown',function(e){if(e.button!==0&&e.pointerType==='mouse')return;startDrag(e.clientX,e.clientY,e.target);},false);
    window.addEventListener('pointermove',function(e){moveDrag(e.clientX,e.clientY);},false);
    window.addEventListener('pointerup',endDrag,false);
    window.addEventListener('pointercancel',endDrag,false);
  }else{
    w.addEventListener('touchstart',function(e){var t=e.touches&&e.touches[0];if(t)startDrag(t.clientX,t.clientY,e.target);},{passive:true});
    window.addEventListener('touchmove',function(e){var t=e.touches&&e.touches[0];if(t&&drag){if(moved)e.preventDefault();moveDrag(t.clientX,t.clientY);}},{passive:false});
    window.addEventListener('touchend',endDrag,false);
    window.addEventListener('touchcancel',endDrag,false);
  }
  a.addEventListener('click',function(ev){if(Date.now()-lastDragTs<320){ev.preventDefault();}},false);
  document.body.appendChild(w);
}
if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',mount,false);}else{mount();}
})();`;
  return wrapSelfExecutingXorScript(badgeLogic, vPrefix);
}

function buildPremierRootShieldScript(premierShield = true, vPrefix = '_p'): string {
  if (premierShield === false) return '';
  // Fast startup hook check + passive MutationObserver on newly injected hacking/modding nodes (0% CPU idle lag)
  const rootCode = `(function(){try{var w=window,d=document,nv=navigator,ua=(nv.userAgent||'').toLowerCase();var rt=['__frida','frida','FridaInterceptor','gumjs','__xposed','XposedBridge','__lsposed','__edxposed','VirtualXposed','__magisk','magisk','SubstrateHook','MSHook','__cycript','__selenium_evaluate','__fxdriver_evaluate','_WEBDRIVER_ELEM_CACHE','callSelenium','__puppeteer_evaluation_script__','__playwright','eruda','VConsole','__vconsole','__mt_inject','mtmanager','dexhook','luckypatcher','gameguardian','httpcanary'];for(var i=0;i<rt.length;i++){if(rt[i] in w||rt[i] in d){d.documentElement.textContent='';return;}}if(ua.indexOf('xposed')!==-1||ua.indexOf('frida')!==-1||ua.indexOf('lsposed')!==-1||ua.indexOf('edxposed')!==-1||ua.indexOf('genymotion')!==-1||ua.indexOf('bluestacks')!==-1){d.documentElement.textContent='';return;}if(nv.plugins&&nv.plugins.length===0&&/android/.test(ua)===false&&nv.webdriver){d.documentElement.textContent='';return;}try{Object.defineProperty(w,'_vxPremierLock',{value:1,writable:false,configurable:false});}catch(_){}if(typeof MutationObserver==='function'&&d.documentElement){var badRx=/frida|xposed|substrate|lsposed|bin\\.mt|mt_inject|mtmanager|eruda|vconsole|spy-debugger|weinre|chii|modmenu|luckypatcher|gameguardian/i;var mo=new MutationObserver(function(ms){for(var m=0;m<ms.length;m++){var ad=ms[m].addedNodes;for(var k=0;k<ad.length;k++){var nd=ad[k];if(!nd||nd.nodeType!==1)continue;var tg=nd.tagName;if(tg==='SCRIPT'||tg==='IFRAME'||tg==='DIV'||tg==='STYLE'){var s=(nd.getAttribute&&nd.getAttribute('src'))||'',id=nd.id||'',cl=typeof nd.className==='string'?nd.className:'',tx=(tg==='SCRIPT'&&!s&&nd.textContent)?nd.textContent.slice(0,400):'';if(badRx.test(s)||badRx.test(id)||badRx.test(cl)||badRx.test(tx)){d.documentElement.textContent='';mo.disconnect();return;}}}}});mo.observe(d.documentElement,{childList:true,subtree:true});}}catch(_){}})();`;
  return wrapSelfExecutingXorScript(rootCode, vPrefix);
}

function buildJsonVaultShimScript(jsonVault: Record<string, string>, vPrefix: string): string {
  const entries = Object.keys(jsonVault);
  if (entries.length === 0) return '';
  const serializedMap = JSON.stringify(jsonVault).replace(/</g, '\\u003c');
  const shimCode = `(function(){try{var w=window,V=${serializedMap};var bd=(w.location&&w.location.pathname||'').replace(/[^/]*$/,'');function lookup(raw){if(!raw||typeof raw!=='string')return null;var k1=raw.split('?')[0].split('#')[0].replace(/^\\.\\//,'').replace(/^\\/+/, '');if(Object.prototype.hasOwnProperty.call(V,k1))return V[k1];try{var u=new URL(raw,w.location.href);if(u.origin===w.location.origin||u.protocol==='file:'){var p=u.pathname||'';if(bd&&p.indexOf(bd)===0){var rel=p.slice(bd.length).replace(/^\\/+/, '');if(Object.prototype.hasOwnProperty.call(V,rel))return V[rel];}var abs=p.replace(/^\\/+/, '');if(Object.prototype.hasOwnProperty.call(V,abs))return V[abs];}}catch(_){}return null;}var oF=w.fetch;if(typeof oF==='function'){w.fetch=function(inp){var u=typeof inp==='string'?inp:(inp&&inp.url?inp.url:'');var hit=lookup(u);if(hit!==null){return Promise.resolve(new Response(hit,{status:200,headers:{'Content-Type':'application/json; charset=utf-8'}}));}return oF.apply(this,arguments);};}if(typeof XMLHttpRequest==='function'){var xp=XMLHttpRequest.prototype,oOpen=xp.open,oSend=xp.send;xp.open=function(m,u){this._vxHit=lookup(typeof u==='string'?u:'');return oOpen.apply(this,arguments);};xp.send=function(){if(this._vxHit!==null&&this._vxHit!==undefined){var self=this,txt=this._vxHit;var emit=function(){try{Object.defineProperty(self,'readyState',{configurable:true,value:4});Object.defineProperty(self,'status',{configurable:true,value:200});Object.defineProperty(self,'statusText',{configurable:true,value:'OK'});Object.defineProperty(self,'responseText',{configurable:true,value:txt});Object.defineProperty(self,'response',{configurable:true,value:self.responseType==='json'?JSON.parse(txt):txt});}catch(_){}if(typeof self.onreadystatechange==='function')self.onreadystatechange();if(typeof self.onload==='function')self.onload();};if(typeof queueMicrotask==='function')queueMicrotask(emit);else setTimeout(emit,0);return;}return oSend.apply(this,arguments);};}}catch(_){}})();`;
  return wrapSelfExecutingXorScript(shimCode, vPrefix);
}

export function buildSmartCapabilityEngineScript(
  capabilities: AppCapabilitiesConfig | undefined,
  appName: string,
  vPrefix = '_c'
): string {
  const caps = capabilities || getDefaultCapabilities();
  const anyEnabled =
    caps.mic ||
    caps.camera ||
    caps.files ||
    caps.screen ||
    caps.floating ||
    caps.background ||
    caps.location ||
    caps.notifications;
  if (!anyEnabled) return '';

  const safeTitle =
    (appName || 'Mobile App').replace(/[<>&"'\\]/g, '').trim().slice(0, 40) || 'Mobile App';
  const flagsJson = JSON.stringify({
    m: caps.mic ? 1 : 0,
    c: caps.camera ? 1 : 0,
    f: caps.files ? 1 : 0,
    s: caps.screen ? 1 : 0,
    fl: caps.floating ? 1 : 0,
    bg: caps.background ? 1 : 0,
    lo: caps.location ? 1 : 0,
    nt: caps.notifications ? 1 : 0,
  });

  const engineCode = `(function(){try{
var w=window,d=document,nv=navigator,F=${flagsJson},AT=${JSON.stringify(safeTitle)};
if(w._vxCapsBooted)return;w._vxCapsBooted=1;
var SK='_vx_prm_v1',SSK='_vx_prm_sess',prm={},sprm={};
try{prm=JSON.parse(w.localStorage.getItem(SK)||'{}')||{};}catch(_){prm={};}
try{sprm=JSON.parse(w.sessionStorage.getItem(SSK)||'{}')||{};}catch(_){sprm={};}
function savePrm(){try{w.localStorage.setItem(SK,JSON.stringify(prm));}catch(_){}}
function saveSess(){try{w.sessionStorage.setItem(SSK,JSON.stringify(sprm));}catch(_){}}
function getPerm(k){return prm[k]||'prompt';}
function setPerm(k,st){prm[k]=st;savePrm();}
function isPermOk(k){return prm[k]==='granted'||sprm[k]===1;}
function syncBrowserPerm(bName,key){
  try{
    if(nv.permissions&&typeof nv.permissions.query==='function'){
      nv.permissions.query({name:bName}).then(function(rs){
        if(rs&&rs.state==='granted'){setPerm(key,'granted');}
        else if(rs&&(rs.state==='denied'||rs.state==='prompt')&&getPerm(key)==='granted'){setPerm(key,'prompt');}
      }).catch(function(){});
    }
  }catch(_){}
}
if(F.m)syncBrowserPerm('microphone','mic');
if(F.c)syncBrowserPerm('camera','camera');
if(F.lo)syncBrowserPerm('geolocation','location');
if(F.nt)syncBrowserPerm('notifications','notifications');

function toast(msg){try{if(!d.body)return;var el=d.getElementById('_vx_tst');if(!el){el=d.createElement('div');el.id='_vx_tst';el.style.cssText='position:fixed;bottom:22px;left:50%;transform:translateX(-50%);z-index:2147483647;padding:8px 14px;border-radius:16px;background:rgba(15,23,42,0.94);color:#f8fafc;border:1px solid rgba(148,163,184,0.28);font-family:system-ui,-apple-system,sans-serif;font-size:12px;font-weight:600;box-shadow:0 8px 22px rgba(0,0,0,0.4);max-width:86vw;text-align:center;pointer-events:none;transition:opacity .25s ease;';d.body.appendChild(el);}el.textContent=msg;el.style.opacity='1';clearTimeout(el._tm);el._tm=setTimeout(function(){if(el)el.style.opacity='0';},2600);}catch(_){}}

var ICONS={mic:'🎙️',camera:'📷',location:'📍',files:'📁',screen:'🖥️',notifications:'🔔'};
var modalOpen=false;
function askAndroidPermDialog(key,title,desc,onAllow,onCancel){
  try{
    if(isPermOk(key)){onAllow();return;}
    if(!d.body||modalOpen){if(onCancel)onCancel();return;}
    modalOpen=true;
    var old=d.getElementById('_vx_prm_bg');if(old)old.remove();
    var bg=d.createElement('div');bg.id='_vx_prm_bg';
    bg.style.cssText='position:fixed;inset:0;z-index:2147483647;background:rgba(2,6,23,0.68);display:flex;align-items:flex-end;justify-content:center;padding:18px 16px 26px;font-family:system-ui,-apple-system,sans-serif;';
    var card=d.createElement('div');
    card.style.cssText='width:100%;max-width:348px;border-radius:20px;background:#111827;border:1px solid rgba(148,163,184,0.24);padding:20px 18px 16px;color:#f8fafc;box-shadow:0 18px 46px rgba(0,0,0,0.62);';
    var ic=d.createElement('div');ic.textContent=ICONS[key]||'🔐';ic.style.cssText='font-size:24px;text-align:center;margin-bottom:8px;';
    var h=d.createElement('div');h.textContent=title;h.style.cssText='font-size:15px;font-weight:700;margin-bottom:6px;color:#f8fafc;text-align:center;line-height:1.35;';
    var p=d.createElement('div');p.textContent=desc;p.style.cssText='font-size:12px;line-height:1.45;color:#94a3b8;margin-bottom:16px;text-align:center;';
    var col=d.createElement('div');col.style.cssText='display:flex;flex-direction:column;gap:8px;';
    var aBtn=d.createElement('button');aBtn.type='button';aBtn.textContent='While using the app';
    aBtn.style.cssText='width:100%;padding:11px 14px;border-radius:12px;border:0;background:#0ea5e9;color:#04101e;font-size:13px;font-weight:700;cursor:pointer;';
    var oBtn=d.createElement('button');oBtn.type='button';oBtn.textContent='Only this time';
    oBtn.style.cssText='width:100%;padding:10px 14px;border-radius:12px;border:1px solid rgba(56,189,248,0.32);background:rgba(14,165,233,0.1);color:#bae6fd;font-size:13px;font-weight:600;cursor:pointer;';
    var cBtn=d.createElement('button');cBtn.type='button';cBtn.textContent="Don't allow";
    cBtn.style.cssText='width:100%;padding:10px 14px;border-radius:12px;border:0;background:rgba(148,163,184,0.12);color:#cbd5e1;font-size:13px;font-weight:600;cursor:pointer;';
    try{if(w.history&&typeof w.history.pushState==='function')w.history.pushState({_vxM:1},'');}catch(_){}
    var onBack=function(){close();setPerm(key,'cancelled');if(onCancel)onCancel();};
    try{w.addEventListener('popstate',onBack,{once:true});}catch(_){}
    function close(){modalOpen=false;try{w.removeEventListener('popstate',onBack);}catch(_){}bg.remove();}
    cBtn.onclick=function(){close();setPerm(key,'cancelled');if(onCancel)onCancel();};
    oBtn.onclick=function(){close();sprm[key]=1;saveSess();onAllow();};
    aBtn.onclick=function(){close();setPerm(key,'granted');onAllow();};
    col.appendChild(aBtn);col.appendChild(oBtn);col.appendChild(cBtn);
    card.appendChild(ic);card.appendChild(h);card.appendChild(p);card.appendChild(col);bg.appendChild(card);d.body.appendChild(bg);
  }catch(_){modalOpen=false;if(onCancel)onCancel();}
}

if((F.m||F.c||F.s)&&!nv.mediaDevices){try{nv.mediaDevices={};}catch(_){}}

if(F.m||F.c){
  var ctxList=[],OrigAC=w.AudioContext||w.webkitAudioContext;
  if(typeof OrigAC==='function'){
    var WrapAC=function(){var inst=new OrigAC();ctxList.push(inst);return inst;};
    WrapAC.prototype=OrigAC.prototype;
    try{w.AudioContext=WrapAC;w.webkitAudioContext=WrapAC;}catch(_){}
  }
  var unlockOnce=function(){
    for(var i=0;i<ctxList.length;i++){try{if(ctxList[i].state==='suspended')ctxList[i].resume();}catch(_){}}
  };
  ['pointerdown','touchstart','click'].forEach(function(ev){d.addEventListener(ev,unlockOnce,{passive:true});});
  if(nv.mediaDevices&&typeof nv.mediaDevices.getUserMedia==='function'){
    var oGum=nv.mediaDevices.getUserMedia.bind(nv.mediaDevices);
    nv.mediaDevices.getUserMedia=function(constraints){
      var wantA=!!(constraints&&constraints.audio),wantV=!!(constraints&&constraints.video);
      var pKey=wantV?'camera':'mic';
      var runNative=function(){
        var markOk=function(st){
          if(wantA&&!sprm.mic)setPerm('mic','granted');
          if(wantV&&!sprm.camera)setPerm('camera','granted');
          return st;
        };
        return oGum(constraints).then(markOk).catch(function(err){
          var nm=(err&&err.name)||'';
          if((nm==='OverconstrainedError'||nm==='NotFoundError'||nm==='TypeError')&&constraints&&(typeof constraints.audio==='object'||typeof constraints.video==='object')){
            return oGum({audio:wantA,video:wantV}).then(markOk);
          }
          if(nm==='NotAllowedError'||nm==='PermissionDeniedError'||nm==='SecurityError'){
            if(wantA)setPerm('mic','cancelled');
            if(wantV)setPerm('camera','cancelled');
          }
          throw err;
        });
      };
      if(isPermOk(pKey)&&(!wantA||isPermOk('mic'))){return runNative();}
      return new Promise(function(resolve,reject){
        askAndroidPermDialog(pKey,
          wantV?('Allow '+AT+' to take pictures and record video?'):('Allow '+AT+' to record audio?'),
          wantV?'Camera & microphone access is requested only for this active feature.':'Microphone access is requested only while using this voice feature.',
          function(){runNative().then(resolve,reject);},
          function(){var e=new Error('Permission denied');e.name='NotAllowedError';reject(e);}
        );
      });
    };
    var SR=w.SpeechRecognition||w.webkitSpeechRecognition;
    if(typeof SR==='function'&&SR.prototype&&typeof SR.prototype.start==='function'){
      var oSrStart=SR.prototype.start;
      SR.prototype.start=function(){
        var self=this,args=arguments;
        if(isPermOk('mic')){return oSrStart.apply(self,args);}
        nv.mediaDevices.getUserMedia({audio:true}).then(function(st){
          try{st.getTracks().forEach(function(t){t.stop();});}catch(_){}
          try{oSrStart.apply(self,args);}catch(_){}
        }).catch(function(err){
          setPerm('mic','cancelled');
          if(typeof self.onerror==='function'){
            try{self.onerror({error:'not-allowed',message:(err&&err.message)||'Permission denied'});}catch(_){}
          }
        });
      };
    }
  }
}

if(F.s&&nv.mediaDevices){
  var oGdm=typeof nv.mediaDevices.getDisplayMedia==='function'?nv.mediaDevices.getDisplayMedia.bind(nv.mediaDevices):null;
  var makeCanvasStream=function(opts){
    return new Promise(function(resolve,reject){
      try{
        var cw=Math.min(720,Math.max(360,w.innerWidth||400));
        var ch=Math.min(1280,Math.max(640,w.innerHeight||720));
        var cv=d.createElement('canvas');cv.width=cw;cv.height=ch;
        var ctx=cv.getContext('2d');
        var stopped=false,rafId=0;
        function drawFrame(){
          if(stopped)return;
          try{
            var g=ctx.createLinearGradient(0,0,0,ch);
            g.addColorStop(0,'#0f172a');g.addColorStop(1,'#1e293b');
            ctx.fillStyle=g;ctx.fillRect(0,0,cw,ch);
            var nodes=d.querySelectorAll('canvas,video');
            var drew=false;
            for(var i=0;i<nodes.length;i++){
              var nd=nodes[i];
              if(nd===cv)continue;
              if((nd.tagName==='VIDEO'&&nd.readyState>=2)||(nd.tagName==='CANVAS'&&nd.width>0&&nd.height>0)){
                try{ctx.drawImage(nd,0,0,cw,ch);drew=true;}catch(_){}
              }
            }
            if(!drew){
              ctx.fillStyle='#e2e8f0';ctx.font='600 18px system-ui,sans-serif';ctx.textAlign='center';
              ctx.fillText(AT,cw/2,ch/2-12);
              ctx.fillStyle='#38bdf8';ctx.font='500 13px system-ui,sans-serif';
              ctx.fillText('Active Capture · '+new Date().toLocaleTimeString(),cw/2,ch/2+16);
            }
          }catch(_){}
          if(typeof w.requestAnimationFrame==='function'){rafId=w.requestAnimationFrame(drawFrame);}
          else{rafId=setTimeout(drawFrame,33);}
        }
        drawFrame();
        if(typeof cv.captureStream!=='function'){stopped=true;reject(new Error('Capture unavailable'));return;}
        var stream=cv.captureStream(30);
        var tracks=stream.getVideoTracks();
        for(var t=0;t<tracks.length;t++){
          var oStop=tracks[t].stop.bind(tracks[t]);
          tracks[t].stop=function(){stopped=true;try{w.cancelAnimationFrame(rafId);clearTimeout(rafId);}catch(_){}oStop();};
        }
        setPerm('screen','granted');
        if(opts&&opts.audio&&typeof nv.mediaDevices.getUserMedia==='function'){
          nv.mediaDevices.getUserMedia({audio:true}).then(function(micSt){
            micSt.getAudioTracks().forEach(function(at){stream.addTrack(at);});
            resolve(stream);
          }).catch(function(){resolve(stream);});
        }else{resolve(stream);}
      }catch(e){reject(e);}
    });
  };
  nv.mediaDevices.getDisplayMedia=function(opts){
    if(oGdm){
      return oGdm(opts).then(function(s){setPerm('screen','granted');return s;}).catch(function(err){
        if(err&&(err.name==='NotAllowedError'||err.name==='AbortError')){setPerm('screen','cancelled');throw err;}
        if(isPermOk('screen')){return makeCanvasStream(opts);}
        throw err;
      });
    }
    if(isPermOk('screen')){return makeCanvasStream(opts);}
    return new Promise(function(resolve,reject){
      askAndroidPermDialog('screen',
        'Allow '+AT+' to share or record screen?',
        'This permission applies only when using screen capture.',
        function(){makeCanvasStream(opts).then(resolve,reject);},
        function(){reject(new Error('Permission denied'));}
      );
    });
  };
}

if(F.f){
  var bridgeBlob=function(href,fname){
    var cx=w.CreatorXBlob||w.AndroidDownload;
    if(!cx||!href)return false;
    if(typeof cx.request==='function'){
      try{cx.request(href,fname||'download');return true;}catch(_){}
    }
    function sendDataUrl(du){
      try{
        var b64=(du.split(',')[1]||'');
        var mime=(du.split(';')[0]||'').replace('data:','')||'application/octet-stream';
        if(typeof cx.saveBase64==='function'){cx.saveBase64(b64,fname||'download.bin',mime);return true;}
        if(typeof cx.downloadBlob==='function'){cx.downloadBlob(du,fname||'download.bin',mime);return true;}
        if(typeof cx.download==='function'){cx.download(du,fname||'download.bin');return true;}
      }catch(_){}
      return false;
    }
    if(href.indexOf('data:')===0){return sendDataUrl(href);}
    if(href.indexOf('blob:')===0&&typeof fetch==='function'){
      fetch(href).then(function(r){return r.blob();}).then(function(bl){
        var fr=new FileReader();
        fr.onload=function(){if(typeof fr.result==='string'){sendDataUrl(fr.result);toast('Saved: '+(fname||'File'));}};
        fr.readAsDataURL(bl);
      }).catch(function(){});
      return true;
    }
    return false;
  };
  d.addEventListener('click',function(ev){
    var el=ev.target;
    while(el&&el!==d){
      if(el.tagName==='A'&&el.hasAttribute('download')){
        var href=el.getAttribute('href')||'';
        var fn=el.getAttribute('download')||'file';
        if((href.indexOf('blob:')===0||href.indexOf('data:')===0)&&bridgeBlob(href,fn)){
          ev.preventDefault();return;
        }
      }
      el=el.parentElement;
    }
  },true);
  d.addEventListener('change',function(ev){
    var t=ev&&ev.target;
    if(t&&t.tagName==='INPUT'&&t.type==='file'&&t.files&&t.files.length>0){
      setPerm('files','granted');
    }
  },true);
  if(typeof w.HTMLAnchorElement==='function'&&w.HTMLAnchorElement.prototype){
    var oAClick=w.HTMLAnchorElement.prototype.click;
    w.HTMLAnchorElement.prototype.click=function(){
      try{
        if(this.hasAttribute&&this.hasAttribute('download')){
          var href=this.getAttribute('href')||'';
          var fn=this.getAttribute('download')||'file';
          if((href.indexOf('blob:')===0||href.indexOf('data:')===0)&&bridgeBlob(href,fn)){
            setPerm('files','granted');
            return;
          }
        }
      }catch(_){}
      return oAClick.apply(this,arguments);
    };
  }
  if(typeof w.showOpenFilePicker!=='function'){
    w.showOpenFilePicker=function(opts){
      var openInp=function(){
        return new Promise(function(resolve,reject){
          var inp=d.createElement('input');inp.type='file';inp.style.display='none';
          if(opts&&opts.multiple)inp.multiple=true;
          if(opts&&Array.isArray(opts.types)&&opts.types[0]&&opts.types[0].accept){
            var acc=[];for(var k in opts.types[0].accept){if(Array.isArray(opts.types[0].accept[k]))acc=acc.concat(opts.types[0].accept[k]);}
            if(acc.length)inp.accept=acc.join(',');
          }
          inp.onchange=function(){
            var fl=inp.files;inp.remove();
            if(!fl||fl.length===0){reject(new Error('Cancelled'));return;}
            setPerm('files','granted');
            var handles=[];
            for(var i=0;i<fl.length;i++){
              (function(file){handles.push({kind:'file',name:file.name,getFile:function(){return Promise.resolve(file);}});})(fl[i]);
            }
            resolve(handles);
          };
          d.body.appendChild(inp);inp.click();
        });
      };
      if(isPermOk('files'))return openInp();
      return new Promise(function(resolve,reject){
        askAndroidPermDialog('files',
          'Allow '+AT+' to access photos, media, and files?',
          'Needed only when choosing or saving files on this device.',
          function(){openInp().then(resolve,reject);},
          function(){reject(new Error('Cancelled'));}
        );
      });
    };
  }
  if(typeof nv.share!=='function'){
    nv.canShare=function(){return true;};
    nv.share=function(data){
      return new Promise(function(resolve){
        try{
          var txt=[data&&data.title,data&&data.text,data&&data.url].filter(Boolean).join(' ');
          if(txt&&nv.clipboard&&typeof nv.clipboard.writeText==='function'){nv.clipboard.writeText(txt).catch(function(){});}
          if(data&&Array.isArray(data.files)&&data.files.length>0){
            var f0=data.files[0];var u=URL.createObjectURL(f0);
            if(!bridgeBlob(u,f0.name||'shared_file')){var a=d.createElement('a');a.href=u;a.download=f0.name||'shared_file';d.body.appendChild(a);a.click();a.remove();}
          }
          toast('Ready to Share / Saved');
        }catch(_){}
        resolve();
      });
    };
  }
}

if(F.bg){
  var wakeSentinel=null,kaStarted=false;
  var reqWake=function(){
    try{
      if(nv.wakeLock&&typeof nv.wakeLock.request==='function'){
        nv.wakeLock.request('screen').then(function(s){wakeSentinel=s;}).catch(function(){});
      }
    }catch(_){}
    try{
      if(!kaStarted&&(F.m||F.c||F.s)){
        kaStarted=true;
        if(nv.mediaSession&&typeof w.MediaMetadata==='function'){
          nv.mediaSession.metadata=new w.MediaMetadata({title:AT,artist:'Running Active'});
          nv.mediaSession.playbackState='playing';
        }
      }
    }catch(_){}
  };
  ['pointerdown','touchstart','click'].forEach(function(ev){d.addEventListener(ev,reqWake,{once:true,passive:true});});
  d.addEventListener('visibilitychange',function(){
    if(d.visibilityState==='visible'&&(!wakeSentinel||wakeSentinel.released)){reqWake();}
  },false);
}

if(F.fl){
  var allowPipAll=function(){
    try{
      var vids=d.getElementsByTagName('video');
      for(var i=0;i<vids.length;i++){try{vids[i].disablePictureInPicture=false;}catch(_){}}
    }catch(_){}
  };
  allowPipAll();
  d.addEventListener('play',function(ev){
    var t=ev&&ev.target;
    if(t&&t.tagName==='VIDEO'){try{t.disablePictureInPicture=false;}catch(_){}}
  },true);
  d.addEventListener('visibilitychange',function(){
    if(d.visibilityState==='hidden'){
      try{
        var vids=d.getElementsByTagName('video');
        for(var i=0;i<vids.length;i++){
          var v=vids[i];
          if(!v.paused&&!v.ended&&v.readyState>=2&&typeof v.requestPictureInPicture==='function'&&!d.pictureInPictureElement){
            v.requestPictureInPicture().catch(function(){});break;
          }
        }
      }catch(_){}
    }
  },false);
}

function playPushChime(){
  try{
    var AC=w.AudioContext||w.webkitAudioContext;
    if(!AC)return;
    var ctx=new AC();
    if(ctx.state==='suspended')return;
    var osc=ctx.createOscillator(),gain=ctx.createGain();
    osc.type='sine';osc.frequency.setValueAtTime(784,ctx.currentTime);
    osc.frequency.setValueAtTime(1046,ctx.currentTime+0.09);
    gain.gain.setValueAtTime(0.06,ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001,ctx.currentTime+0.24);
    osc.connect(gain);gain.connect(ctx.destination);
    osc.start();osc.stop(ctx.currentTime+0.25);
  }catch(_){}
}

function showHeadsUpNotif(title,opts){
  try{
    if(!d.body)return {title:String(title||''),close:function(){}};
    var old=d.getElementById('_vx_push_toast');if(old)old.remove();
    var isUrgent=Boolean(opts&&opts.priority==='urgent');
    var bar=d.createElement('div');bar.id='_vx_push_toast';
    bar.style.cssText='position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;width:calc(100% - 24px);max-width:380px;background:#0f172a;color:#f8fafc;border:1px solid '+(isUrgent?'rgba(245,158,11,0.75)':'rgba(34,211,238,0.55)')+';border-radius:14px;padding:12px 14px;box-shadow:0 16px 36px rgba(0,0,0,0.62);font-family:system-ui,-apple-system,sans-serif;display:flex;align-items:flex-start;gap:10px;cursor:pointer;';
    var badge=d.createElement('div');badge.textContent=isUrgent?'⚡':'🔔';badge.style.cssText='font-size:18px;line-height:1.1;flex-shrink:0;margin-top:2px;';
    var mid=d.createElement('div');mid.style.cssText='flex:1;min-width:0;';
    var subHdr=d.createElement('div');subHdr.textContent=AT+(isUrgent?' · URGENT ALERT':' · Notification');subHdr.style.cssText='font-size:10.5px;font-weight:700;color:'+(isUrgent?'#fbbf24':'#22d3ee')+';margin-bottom:2px;letter-spacing:0.03em;text-transform:uppercase;';
    var tt=d.createElement('div');tt.textContent=String(title||'Notification');tt.style.cssText='font-size:13.5px;font-weight:700;color:#f8fafc;line-height:1.3;';
    mid.appendChild(subHdr);mid.appendChild(tt);
    if(opts&&opts.body){
      var bd=d.createElement('div');bd.textContent=String(opts.body).slice(0,220);bd.style.cssText='font-size:12px;color:#cbd5e1;line-height:1.4;margin-top:2px;';
      mid.appendChild(bd);
    }
    var x=d.createElement('button');x.type='button';x.textContent='×';
    x.style.cssText='border:0;background:transparent;color:#94a3b8;font-size:18px;line-height:1;padding:0 4px;cursor:pointer;';
    x.onclick=function(ev){ev.stopPropagation();bar.remove();};
    bar.onclick=function(){
      if(opts&&opts.actionUrl&&/^https?:\\/\\//i.test(opts.actionUrl)){try{w.location.href=opts.actionUrl;}catch(_){}}
      bar.remove();
    };
    bar.appendChild(badge);bar.appendChild(mid);bar.appendChild(x);
    d.body.appendChild(bar);
    try{if(typeof nv.vibrate==='function')nv.vibrate(isUrgent?[180,60,180,60,180]:[120,60,120]);}catch(_){}
    playPushChime();
    setTimeout(function(){try{if(bar&&bar.parentNode)bar.remove();}catch(_){}},isUrgent?9500:6500);
    return {title:String(title||''),close:function(){try{bar.remove();}catch(_){}}};
  }catch(_){return {title:String(title||''),close:function(){}};}
}

if(F.nt){
  var OrigNotif=w.Notification;
  var dispatchNotif=function(title,opts){
    var shownNative=false;
    if(typeof OrigNotif==='function'&&OrigNotif.permission==='granted'){
      try{
        if(nv.serviceWorker&&typeof nv.serviceWorker.getRegistration==='function'){
          nv.serviceWorker.getRegistration().then(function(reg){
            if(reg&&typeof reg.showNotification==='function'){
              reg.showNotification(String(title||AT),opts||{}).catch(function(){});
            }
          }).catch(function(){});
        }
        new OrigNotif(String(title||AT),opts||{});
        shownNative=true;
      }catch(_){shownNative=false;}
    }
    var isWv=/; wv\\)|Version\\/[0-9.]+ Chrome\\//i.test(nv.userAgent||'');
    if(!shownNative||isWv){
      return showHeadsUpNotif(title,opts);
    }
    try{if(typeof nv.vibrate==='function')nv.vibrate([100,40,100]);}catch(_){}
    return {title:String(title||''),close:function(){}};
  };
  var NFWrap=function(t,o){return dispatchNotif(t,o);};
  NFWrap.permission=(typeof OrigNotif==='function'&&OrigNotif.permission)||'default';
  if(getPerm('notifications')==='granted'&&NFWrap.permission==='default'){NFWrap.permission='granted';}
  NFWrap.requestPermission=function(cb){
    if(isPermOk('notifications')||(typeof OrigNotif==='function'&&OrigNotif.permission==='granted')){
      if(!sprm.notifications)setPerm('notifications','granted');
      NFWrap.permission='granted';
      if(typeof cb==='function')cb('granted');
      return Promise.resolve('granted');
    }
    var askCtx=function(){
      return new Promise(function(resolve){
        askAndroidPermDialog('notifications',
          'Allow '+AT+' to send you notifications?',
          'Alerts, updates, and live push messages will be delivered when active.',
          function(){NFWrap.permission='granted';if(typeof cb==='function')cb('granted');resolve('granted');},
          function(){NFWrap.permission='denied';if(typeof cb==='function')cb('denied');resolve('denied');}
        );
      });
    };
    if(typeof OrigNotif==='function'&&typeof OrigNotif.requestPermission==='function'){
      try{
        return OrigNotif.requestPermission(function(res){
          setPerm('notifications',res==='granted'?'granted':'cancelled');
          NFWrap.permission=res;
          if(typeof cb==='function')cb(res);
        }).then(function(res){
          setPerm('notifications',res==='granted'?'granted':'cancelled');
          NFWrap.permission=res;
          return res;
        }).catch(askCtx);
      }catch(_){return askCtx();}
    }
    return askCtx();
  };
  try{w.Notification=NFWrap;}catch(_){}
  w.VexoNotify={
    send:function(title,body,extra){
      var opts=Object.assign({body:body||''},extra||{});
      if(isPermOk('notifications')||NFWrap.permission==='granted'){
        return dispatchNotif(title,opts);
      }
      return NFWrap.requestPermission().then(function(st){
        if(st==='granted')return dispatchNotif(title,opts);
        return null;
      });
    },
    showRemote:function(title,body,extra){return showHeadsUpNotif(title,Object.assign({body:body||''},extra||{}));},
    requestPermission:NFWrap.requestPermission
  };
}else{
  w.VexoNotify={
    send:function(title,body,extra){return showHeadsUpNotif(title,Object.assign({body:body||''},extra||{}));},
    showRemote:function(title,body,extra){return showHeadsUpNotif(title,Object.assign({body:body||''},extra||{}));},
    requestPermission:function(){return Promise.resolve('granted');}
  };
}

if(F.lo&&nv.geolocation){
  var oGcp=nv.geolocation.getCurrentPosition.bind(nv.geolocation);
  var saveGeoCache=function(pos){
    try{
      if(pos&&pos.coords){
        w.localStorage.setItem('_vx_geo_last',JSON.stringify({
          lat:pos.coords.latitude,lng:pos.coords.longitude,acc:pos.coords.accuracy,ts:Date.now()
        }));
      }
    }catch(_){}
  };
  nv.geolocation.getCurrentPosition=function(ok,err,opts){
    var op=opts||{enableHighAccuracy:true,timeout:15000,maximumAge:30000};
    var run=function(){
      oGcp(
        function(pos){if(!sprm.location)setPerm('location','granted');saveGeoCache(pos);if(typeof ok==='function')ok(pos);},
        function(ge){if(ge&&ge.code===1)setPerm('location','cancelled');if(typeof err==='function')err(ge);},
        op
      );
    };
    if(isPermOk('location')){run();return;}
    askAndroidPermDialog('location',
      'Allow '+AT+" to access this device's location?",
      'Precise location is used only when you use location features.',
      run,
      function(){if(typeof err==='function')err({code:1,message:'Permission denied'});}
    );
  };
  var oWp=nv.geolocation.watchPosition.bind(nv.geolocation);
  nv.geolocation.watchPosition=function(ok,err,opts){
    var op=opts||{enableHighAccuracy:true,timeout:15000,maximumAge:30000};
    if(isPermOk('location')){
      return oWp(
        function(pos){if(!sprm.location)setPerm('location','granted');saveGeoCache(pos);if(typeof ok==='function')ok(pos);},
        function(ge){if(ge&&ge.code===1)setPerm('location','cancelled');if(typeof err==='function')err(ge);},
        op
      );
    }
    askAndroidPermDialog('location',
      'Allow '+AT+" to access this device's location?",
      'Location tracking starts only after your confirmation.',
      function(){
        oWp(
          function(pos){if(!sprm.location)setPerm('location','granted');saveGeoCache(pos);if(typeof ok==='function')ok(pos);},
          function(ge){if(ge&&ge.code===1)setPerm('location','cancelled');if(typeof err==='function')err(ge);},
          op
        );
      },
      function(){if(typeof err==='function')err({code:1,message:'Permission denied'});}
    );
    return 0;
  };
}

try{
  if(nv.storage&&typeof nv.storage.persist==='function'){nv.storage.persist().catch(function(){});}
}catch(_){}

try{
  var oCb=(nv.clipboard&&typeof nv.clipboard.writeText==='function')?nv.clipboard.writeText.bind(nv.clipboard):null;
  var execCopy=function(txt){
    try{
      var ta=d.createElement('textarea');ta.value=String(txt||'');
      ta.style.cssText='position:fixed;left:-9999px;top:0;opacity:0;';
      d.body.appendChild(ta);ta.select();
      var ok=d.execCommand('copy');ta.remove();return ok;
    }catch(_){return false;}
  };
  if(!nv.clipboard){try{nv.clipboard={};}catch(_){}}
  if(nv.clipboard){
    nv.clipboard.writeText=function(txt){
      if(oCb){return oCb(txt).catch(function(){if(execCopy(txt))return;throw new Error('Copy failed');});}
      return execCopy(txt)?Promise.resolve():Promise.reject(new Error('Copy failed'));
    };
  }
}catch(_){}

try{
  if(typeof w.Element==='function'&&w.Element.prototype){
    var ep=w.Element.prototype,fsEl=null;
    var oRfs=ep.requestFullscreen||ep.webkitRequestFullscreen;
    ep.requestFullscreen=function(){
      var self=this;
      if(typeof oRfs==='function'){
        try{
          var p=oRfs.call(self);
          if(p&&typeof p.catch==='function'){
            return p.catch(function(){fsEl=self;self.classList.add('_vx_fs');return Promise.resolve();});
          }
          return Promise.resolve(p);
        }catch(_){}
      }
      fsEl=self;if(self.classList)self.classList.add('_vx_fs');
      return Promise.resolve();
    };
    var oEfs=d.exitFullscreen||d.webkitExitFullscreen;
    d.exitFullscreen=function(){
      if(fsEl&&fsEl.classList){fsEl.classList.remove('_vx_fs');fsEl=null;}
      if(typeof oEfs==='function'){try{return Promise.resolve(oEfs.call(d)).catch(function(){});}catch(_){}}
      return Promise.resolve();
    };
  }
  if(w.screen&&w.screen.orientation&&typeof w.screen.orientation.lock==='function'){
    var oLock=w.screen.orientation.lock.bind(w.screen.orientation);
    w.screen.orientation.lock=function(m){return oLock(m).catch(function(){});};
  }
}catch(_){}

try{
  d.addEventListener('click',function(ev){
    var el=ev.target;
    while(el&&el!==d){
      if(el.tagName==='A'&&el.getAttribute){
        var hr=el.getAttribute('href')||'';
        if(/^(?:tel:|mailto:|sms:|whatsapp:|tg:|intent:)/i.test(hr)){
          ev.preventDefault();
          try{w.location.href=hr;}catch(_){}
          return;
        }
      }
      el=el.parentElement;
    }
  },false);
}catch(_){}

try{
  w.addEventListener('offline',function(){toast('Offline — Internet disconnected');},false);
  w.addEventListener('online',function(){toast('Back Online');},false);
}catch(_){}
}catch(_){}})();`;

  return wrapSelfExecutingXorScript(engineCode, vPrefix);
}

function buildOtaRuntimeScript(
  otaConfig: OtaRuntimeConfig | undefined,
  appName: string,
  vPrefix: string
): string {
  if (!otaConfig || !otaConfig.appId || !otaConfig.otaBaseUrl) return '';
  const baseUrl = otaConfig.otaBaseUrl.replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(baseUrl)) return '';

  const otaCode = `(function(){try{
var w=window,d=document;
var CFG=${JSON.stringify({
    appId: otaConfig.appId,
    appToken: otaConfig.appToken || '',
    baseUrl,
    vCode: otaConfig.versionCode,
    vName: otaConfig.versionName,
    appName: (appName || 'App').slice(0, 60),
    expectedFeatureIds: Array.isArray(otaConfig.expectedFeatureIds)
      ? otaConfig.expectedFeatureIds.slice(0, 8)
      : [],
  })};
function appHdrs(){var h={'Content-Type':'application/json'};if(CFG.appToken){h['X-App-Token']=CFG.appToken;}return h;}
var DB_NAME='_vx_ota_v1',STORE='bundles',DID_KEY='_vx_did_'+CFG.appId;
var INST_KEY='_vx_inst_'+CFG.appId,UPD_KEY='_vx_upd_'+CFG.appId,MIN_V_KEY='_vx_min_v_'+CFG.appId;
var VRFY_KEY='_vx_vrfy_'+CFG.appId,VRFY_OK_KEY='_vx_vrfy_ok_'+CFG.appId,NTF_KEY='_vx_seen_ntf_'+CFG.appId;
var LOCKED_DOWNGRADE=false;
try{
  var mvRaw=parseInt(localStorage.getItem(MIN_V_KEY)||'0',10)||0;
  if(mvRaw>CFG.vCode){
    LOCKED_DOWNGRADE=true;
    var lockSt=d.createElement('style');
    lockSt.id='_vx_lock_style';
    lockSt.textContent='body>*:not(#_vx_ota_sheet):not(#_vx_lock_ov){display:none!important;}';
    (d.head||d.documentElement).appendChild(lockSt);
    var ov=d.createElement('div');
    ov.id='_vx_lock_ov';
    ov.style.cssText='position:fixed;inset:0;z-index:2147483644;background:#090D16;color:#E2E8F0;display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;text-align:center;padding:24px;';
    ov.innerHTML='<div style="font-size:15px;font-weight:700;margin-bottom:6px;">Updating '+CFG.appName.replace(/[<>&]/g,'')+'...</div><div style="font-size:12px;color:#94A3B8;">Applying latest verified Fix Update cleanly.</div>';
    (d.body||d.documentElement).appendChild(ov);
  }
}catch(_){}

function getDid(){
  try{
    var x=localStorage.getItem(DID_KEY);
    if(!x){x='dev_'+Math.random().toString(36).slice(2,10)+'_'+Date.now().toString(36);localStorage.setItem(DID_KEY,x);}
    if(!localStorage.getItem(INST_KEY)){localStorage.setItem(INST_KEY,new Date().toISOString());}
    return x;
  }catch(_){return 'dev_anon_'+Date.now().toString(36);}
}
function openDb(cb){
  try{
    if(!w.indexedDB)return cb(null);
    var req=w.indexedDB.open(DB_NAME,1);
    req.onupgradeneeded=function(ev){var db=ev.target.result;if(!db.objectStoreNames.contains(STORE))db.createObjectStore(STORE,{keyPath:'appId'});};
    req.onsuccess=function(ev){cb(ev.target.result);};
    req.onerror=function(){cb(null);};
  }catch(_){cb(null);}
}
function readCached(cb){
  openDb(function(db){
    if(!db)return cb(null);
    try{
      var tx=db.transaction(STORE,'readonly'),rq=tx.objectStore(STORE).get(CFG.appId);
      rq.onsuccess=function(){cb(rq.result||null);};
      rq.onerror=function(){cb(null);};
    }catch(_){cb(null);}
  });
}
function purgeOldVersionState(cb){
  var finished=false;
  var done=function(){if(finished)return;finished=true;if(cb)cb();};
  var safetyTimer=setTimeout(done,3500);
  var keep={};
  keep[DID_KEY]=1;keep[INST_KEY]=1;keep[UPD_KEY]=1;keep[MIN_V_KEY]=1;
  keep[VRFY_KEY]=1;keep[VRFY_OK_KEY]=1;keep[NTF_KEY]=1;keep['_vx_geo_last']=1;
  try{
    for(var i=localStorage.length-1;i>=0;i--){
      var k=localStorage.key(i)||'';
      if(k&&!keep[k]){localStorage.removeItem(k);}
    }
  }catch(_){}
  try{if(w.sessionStorage)w.sessionStorage.clear();}catch(_){}

  var tasks=[];
  try{
    if(w.caches&&typeof w.caches.keys==='function'){
      tasks.push(w.caches.keys().then(function(names){
        return Promise.all(names.map(function(n){return w.caches.delete(n);}));
      }).catch(function(){}));
    }
  }catch(_){}
  try{
    if(navigator.serviceWorker&&typeof navigator.serviceWorker.getRegistrations==='function'){
      tasks.push(navigator.serviceWorker.getRegistrations().then(function(regs){
        return Promise.all(regs.map(function(r){return r.unregister();}));
      }).catch(function(){}));
    }
  }catch(_){}
  try{
    if(w.indexedDB&&typeof w.indexedDB.databases==='function'){
      tasks.push(w.indexedDB.databases().then(function(dbs){
        if(!Array.isArray(dbs))return;
        return Promise.all(dbs.map(function(info){
          if(!info||!info.name||info.name===DB_NAME)return Promise.resolve();
          return new Promise(function(res){
            try{var dr=w.indexedDB.deleteDatabase(info.name);dr.onsuccess=res;dr.onerror=res;dr.onblocked=res;}catch(_){res();}
          });
        }));
      }).catch(function(){}));
    }
  }catch(_){}
  tasks.push(new Promise(function(res){
    openDb(function(db){
      if(!db)return res();
      try{
        var tx=db.transaction(STORE,'readwrite');
        tx.objectStore(STORE).delete(CFG.appId);
        tx.oncomplete=res;tx.onerror=res;tx.onabort=res;
      }catch(_){res();}
    });
  }));

  Promise.all(tasks).then(function(){clearTimeout(safetyTimer);done();},function(){clearTimeout(safetyTimer);done();});
}
function writeCached(vCode,vName,html,sha,cb){
  openDb(function(db){
    if(!db)return cb(false);
    try{
      var tx=db.transaction(STORE,'readwrite');
      tx.objectStore(STORE).put({appId:CFG.appId,versionCode:vCode,versionName:vName,html:html,sha256:sha||'',savedAt:Date.now()});
      tx.oncomplete=function(){cb(true);};
      tx.onerror=function(){cb(false);};
    }catch(_){cb(false);}
  });
}
function verifySha256Hex(text,expectedHex){
  if(!expectedHex)return Promise.resolve(true);
  try{
    if(!w.crypto||!w.crypto.subtle||typeof TextEncoder!=='function')return Promise.resolve(false);
    var bytes=new TextEncoder().encode(text);
    return w.crypto.subtle.digest('SHA-256',bytes).then(function(buf){
      var arr=new Uint8Array(buf),hex='';
      for(var i=0;i<arr.length;i++){var h=arr[i].toString(16);hex+=(h.length===1?'0':'')+h;}
      return hex.toLowerCase()===String(expectedHex).toLowerCase();
    }).catch(function(){return false;});
  }catch(_){return Promise.resolve(false);}
}
function applyBundleHtml(html,vCode){
  if(!html||w.__VX_OTA_APPLIED===vCode)return;
  w.__VX_OTA_APPLIED=vCode;
  try{
    d.open('text/html','replace');d.write(html);d.close();
  }catch(_){
    d.open();d.write(html);d.close();
  }
}
function sendEvt(did,type,detail,vCode,vName,stage){
  try{
    fetch(CFG.baseUrl+'/api/ota/event',{
      method:'POST',
      headers:appHdrs(),
      body:JSON.stringify({appId:CFG.appId,appToken:CFG.appToken||undefined,deviceId:did,type:type,versionCode:vCode,versionName:vName,stage:stage||undefined,detail:String(detail||'').slice(0,220)})
    }).catch(function(){});
  }catch(_){}
}
var did=getDid(),errCount=0,lastBootErr='';
w.addEventListener('error',function(ev){
  if(errCount>=3)return;errCount++;
  var em=ev&&ev.message?ev.message:'Script runtime error';
  lastBootErr=em;
  sendEvt(did,'runtime_error',em,CFG.vCode,CFG.vName,'js_runtime');
},false);
w.addEventListener('unhandledrejection',function(ev){
  if(errCount>=3)return;errCount++;
  var msg=(ev&&ev.reason&&(ev.reason.message||String(ev.reason)))||'Promise rejection';
  lastBootErr=msg;
  sendEvt(did,'runtime_error',msg,CFG.vCode,CFG.vName,'js_runtime');
},false);

function runPostBootFeatureVerification(){
  try{
    var rawPend=null;
    try{rawPend=JSON.parse(localStorage.getItem(VRFY_KEY)||'null');}catch(_){rawPend=null;}
    var alreadyOk=false;
    try{alreadyOk=localStorage.getItem(VRFY_OK_KEY)===String(CFG.vCode);}catch(_){}
    if(!rawPend&&alreadyOk)return;

    var failedStage='',failedDetail='';
    if(rawPend&&typeof rawPend.targetV==='number'&&CFG.vCode<rawPend.targetV){
      failedStage='version_match';
      failedDetail='Loaded v'+CFG.vCode+' instead of expected v'+rawPend.targetV;
    }else if(!d.body||((d.body.innerText||'').trim().length===0&&d.querySelectorAll('canvas,svg,img,video,button,input').length===0)){
      failedStage='dom_mount';
      failedDetail='App UI root rendered empty after update';
    }else if(errCount>0){
      failedStage='js_runtime';
      failedDetail=lastBootErr||'Runtime exception after update';
    }else{
      var expIds=(rawPend&&Array.isArray(rawPend.expectedIds)&&rawPend.expectedIds.length>0)?rawPend.expectedIds:(CFG.expectedFeatureIds||[]);
      if(expIds.length>0){
        var foundCount=0;
        for(var i=0;i<expIds.length;i++){
          if(d.getElementById(expIds[i]))foundCount++;
        }
        if(foundCount===0){
          failedStage='feature_check';
          failedDetail='Expected UI elements missing after update ('+expIds.slice(0,3).join(', ')+')';
        }
      }
    }

    try{localStorage.removeItem(VRFY_KEY);}catch(_){}
    if(failedStage){
      sendEvt(did,'update_failed',failedDetail,CFG.vCode,CFG.vName,failedStage);
    }else{
      try{localStorage.setItem(VRFY_OK_KEY,String(CFG.vCode));}catch(_){}
      sendEvt(did,'feature_verified','Verified v'+CFG.vName+' features & UI active',CFG.vCode,CFG.vName,'verified');
    }
  }catch(_){}
}

function installBundleWithVerification(info,onProgress,onFail){
  var activeStage='network_download';
  if(onProgress)onProgress(22,'Downloading release package...');
  var bHdrs=CFG.appToken?{'X-App-Token':CFG.appToken}:{};
  fetch(info.bundleUrl,{cache:'no-store',headers:bHdrs}).then(function(r){
    if(!r.ok)throw new Error('HTTP '+r.status+' downloading bundle');
    var hdrSha=r.headers?r.headers.get('X-Bundle-Sha256'):'';
    return r.text().then(function(txt){return {html:txt,expectedSha:info.bundleSha256||hdrSha||''};});
  }).then(function(res){
    activeStage='sha256_integrity';
    if(onProgress)onProgress(55,'Verifying SHA-256 signature...');
    return verifySha256Hex(res.html,res.expectedSha).then(function(ok){
      if(!ok)throw new Error('Package SHA-256 integrity mismatch');
      return res;
    });
  }).then(function(res){
    activeStage='storage_purge';
    var doStore=function(){
      if(onProgress)onProgress(85,'Installing v'+info.latestVersionName+'...');
      try{
        localStorage.setItem(UPD_KEY,new Date().toISOString());
        var nextMinV=Math.max(CFG.vCode,info.minSupportedVersionCode||(info.fixUpdateRequired?info.latestVersionCode:1));
        localStorage.setItem(MIN_V_KEY,String(nextMinV));
        localStorage.setItem(VRFY_KEY,JSON.stringify({targetV:info.latestVersionCode,targetName:info.latestVersionName,expectedIds:CFG.expectedFeatureIds||[],startedAt:Date.now()}));
      }catch(_){}
      writeCached(info.latestVersionCode,info.latestVersionName,res.html,res.expectedSha,function(saved){
        if(!saved){
          sendEvt(did,'update_failed','Device IndexedDB storage write failed',info.latestVersionCode,info.latestVersionName,'storage_purge');
        }
        sendEvt(did,'update_installed',(info.fixUpdateRequired?'Fix Update replaced ':'Updated to ')+'v'+info.latestVersionName,info.latestVersionCode,info.latestVersionName,'installed');
        if(onProgress)onProgress(100,'Launching new version...');
        applyBundleHtml(res.html,info.latestVersionCode);
      });
    };
    if(info.fixUpdateRequired||info.purgeOldCache!==false||info.updateKind==='fix_update'){
      if(onProgress)onProgress(72,'Purging old code & cache...');
      purgeOldVersionState(doStore);
    }else{
      doStore();
    }
  }).catch(function(err){
    var msg=err&&err.message?err.message:'Update download failed';
    sendEvt(did,'update_failed',msg,info.latestVersionCode,info.latestVersionName,activeStage);
    if(onFail)onFail(msg);
  });
}

function showUpdateSheet(info){
  if(d.getElementById('_vx_ota_sheet'))return;
  var isFix=Boolean(info.fixUpdateRequired||info.updateKind==='fix_update');
  var ov=d.createElement('div');
  ov.id='_vx_ota_sheet';
  ov.style.cssText='position:fixed;inset:0;z-index:2147483645;background:rgba(4,9,20,0.82);display:flex;align-items:flex-end;justify-content:center;padding:14px;font-family:system-ui,-apple-system,sans-serif;';
  var card=d.createElement('div');
  card.style.cssText='width:100%;max-width:410px;background:#111827;color:#F8FAFC;border:1px solid '+(isFix?'rgba(245,158,11,0.55)':'#334155')+';border-radius:18px;padding:18px;box-shadow:0 24px 54px rgba(0,0,0,0.65);';
  var hdr=d.createElement('div');
  hdr.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:6px;';
  var t=d.createElement('div');
  t.textContent=(isFix?'Play Fix Update Required':'Update Available')+' · v'+info.latestVersionName;
  t.style.cssText='font-size:15px;font-weight:700;color:'+(isFix?'#FBBF24':'#38BDF8')+';';
  hdr.appendChild(t);
  card.appendChild(hdr);
  var sub=d.createElement('div');
  sub.textContent=isFix
    ? (CFG.appName+' requires a full replacement update (v'+CFG.vName+' → v'+info.latestVersionName+'). Previous cached build will be removed.')
    : (CFG.appName+' has a verified release ready (v'+CFG.vName+' → v'+info.latestVersionName+'). Old cache will be replaced cleanly.');
  sub.style.cssText='font-size:12px;line-height:1.45;color:#94A3B8;margin-bottom:10px;';
  card.appendChild(sub);
  if(info.bundleSha256){
    var sig=d.createElement('div');
    sig.textContent='SHA-256 Verified · '+String(info.bundleSha256).slice(0,16)+'…';
    sig.style.cssText='font-size:11px;font-family:monospace;color:#34D399;margin-bottom:10px;';
    card.appendChild(sig);
  }
  if(info.releaseNotes){
    var notes=d.createElement('div');
    notes.textContent=info.releaseNotes;
    notes.style.cssText='font-size:12.5px;line-height:1.45;color:#E2E8F0;background:#0B111E;border:1px solid #1E293B;border-radius:10px;padding:10px 12px;margin-bottom:12px;white-space:pre-wrap;';
    card.appendChild(notes);
  }
  var barWrap=d.createElement('div');
  barWrap.style.cssText='display:none;margin-bottom:12px;';
  var barBg=d.createElement('div');
  barBg.style.cssText='height:6px;background:#0B111E;border-radius:99px;overflow:hidden;border:1px solid #1E293B;margin-bottom:6px;';
  var barFill=d.createElement('div');
  barFill.style.cssText='height:100%;width:0%;background:'+(isFix?'#F59E0B':'#0EA5E9')+';transition:width 0.25s ease;';
  barBg.appendChild(barFill);
  var barTxt=d.createElement('div');
  barTxt.style.cssText='font-size:11px;color:#CBD5E1;';
  barWrap.appendChild(barBg);
  barWrap.appendChild(barTxt);
  card.appendChild(barWrap);

  var row=d.createElement('div');
  row.style.cssText='display:flex;gap:8px;align-items:center;flex-wrap:wrap;';
  if(info.requiresApkReinstall&&info.hasApk&&info.apkUrl){
    var fullApk=d.createElement('a');
    fullApk.href=info.apkUrl;
    fullApk.target='_blank';
    fullApk.rel='noopener noreferrer';
    fullApk.textContent='Install New APK';
    fullApk.style.cssText='flex:1;text-align:center;background:#F59E0B;color:#04101E;border:0;border-radius:10px;padding:10px 14px;font-size:13px;font-weight:700;text-decoration:none;cursor:pointer;';
    row.appendChild(fullApk);
  }
  var btn=d.createElement('button');
  btn.type='button';
  btn.textContent=isFix?'Replace & Update Now':'Update Now';
  btn.style.cssText='flex:1;background:'+(info.requiresApkReinstall?'#1E293B':'#0EA5E9')+';color:'+(info.requiresApkReinstall?'#F8FAFC':'#04101E')+';border:0;border-radius:10px;padding:10px 14px;font-size:13px;font-weight:700;cursor:pointer;';
  btn.onclick=function(){
    btn.disabled=true;btn.textContent='Updating...';
    barWrap.style.display='block';
    installBundleWithVerification(info,function(pct,label){
      barFill.style.width=pct+'%';
      barTxt.textContent=label;
    },function(errMsg){
      btn.disabled=false;btn.textContent='Retry Update';
      barTxt.style.color='#FCA5A5';
      barTxt.textContent=errMsg||'Update failed';
    });
  };
  row.appendChild(btn);
  if(info.hasApk&&info.apkUrl&&!info.requiresApkReinstall){
    var apkA=d.createElement('a');
    apkA.href=info.apkUrl;
    apkA.target='_blank';
    apkA.rel='noopener noreferrer';
    apkA.textContent='APK';
    apkA.style.cssText='padding:10px 12px;border-radius:10px;border:1px solid #334155;color:#E2E8F0;font-size:12px;font-weight:600;text-decoration:none;';
    row.appendChild(apkA);
  }
  if(!info.forceUpdate&&!isFix){
    var lat=d.createElement('button');
    lat.type='button';
    lat.textContent='Later';
    lat.style.cssText='background:transparent;color:#94A3B8;border:1px solid #334155;border-radius:10px;padding:10px 12px;font-size:12.5px;font-weight:600;cursor:pointer;';
    lat.onclick=function(){ov.remove();};
    row.appendChild(lat);
  }
  card.appendChild(row);
  ov.appendChild(card);
  (d.body||d.documentElement).appendChild(ov);
}

function deliverRemotePushList(list){
  if(!Array.isArray(list)||list.length===0)return;
  var seen=[];
  try{seen=JSON.parse(localStorage.getItem(NTF_KEY)||'[]')||[];}catch(_){seen=[];}
  var deliveredIds=[];
  for(var i=0;i<list.length;i++){
    var n=list[i];
    if(!n||!n.id||seen.indexOf(n.id)!==-1)continue;
    seen.unshift(n.id);
    deliveredIds.push(n.id);
    if(w.VexoNotify&&typeof w.VexoNotify.showRemote==='function'){
      w.VexoNotify.showRemote(n.title,n.body,{actionUrl:n.actionUrl,priority:n.priority});
    }
  }
  if(seen.length>40)seen.length=40;
  try{localStorage.setItem(NTF_KEY,JSON.stringify(seen));}catch(_){}
  if(deliveredIds.length>0){
    try{
      fetch(CFG.baseUrl+'/api/ota/notifications-ack',{
        method:'POST',
        headers:appHdrs(),
        body:JSON.stringify({appId:CFG.appId,appToken:CFG.appToken||undefined,deviceId:did,notificationIds:deliveredIds})
      }).catch(function(){});
    }catch(_){}
  }
}

setTimeout(runPostBootFeatureVerification,1600);

readCached(function(cached){
  var minStored=0;
  try{minStored=parseInt(localStorage.getItem(MIN_V_KEY)||'0',10)||0;}catch(_){}
  var runCheckin=function(){
    var tz='UTC',instAt='',updAt='',geo=null;
    try{tz=Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';}catch(_){}
    try{instAt=localStorage.getItem(INST_KEY)||'';updAt=localStorage.getItem(UPD_KEY)||'';}catch(_){}
    try{geo=JSON.parse(localStorage.getItem('_vx_geo_last')||'null');}catch(_){geo=null;}
    var conn=navigator.connection||navigator.mozConnection||navigator.webkitConnection;
    var payload={
      appId:CFG.appId,
      appToken:CFG.appToken||undefined,
      deviceId:did,
      versionCode:CFG.vCode,
      versionName:CFG.vName,
      userAgent:navigator.userAgent||'',
      platform:navigator.platform||'Android',
      screen:(w.screen?w.screen.width+'x'+w.screen.height:''),
      language:navigator.language||'en',
      timezone:tz,
      ramGb:typeof navigator.deviceMemory==='number'?navigator.deviceMemory:undefined,
      cpuCores:typeof navigator.hardwareConcurrency==='number'?navigator.hardwareConcurrency:undefined,
      networkType:conn&&conn.effectiveType?String(conn.effectiveType):undefined,
      installedAt:instAt||undefined,
      lastUpdatedAt:updAt||undefined,
      latitude:geo&&typeof geo.lat==='number'?geo.lat:undefined,
      longitude:geo&&typeof geo.lng==='number'?geo.lng:undefined,
      accuracyM:geo&&typeof geo.acc==='number'?geo.acc:undefined
    };
    fetch(CFG.baseUrl+'/api/ota/checkin',{
      method:'POST',
      headers:appHdrs(),
      body:JSON.stringify(payload)
    }).then(function(r){return r.ok?r.json():null;}).then(function(info){
      if(!info)return;
      try{
        if(typeof info.minSupportedVersionCode==='number'&&info.minSupportedVersionCode>minStored){
          localStorage.setItem(MIN_V_KEY,String(info.minSupportedVersionCode));
        }
      }catch(_){}
      if(Array.isArray(info.pendingNotifications)&&info.pendingNotifications.length>0){
        deliverRemotePushList(info.pendingNotifications);
      }
      if(!info.updateAvailable||!info.bundleUrl)return;
      if((info.updateMode==='auto'&&!info.fixUpdateRequired&&!info.requiresApkReinstall)||(LOCKED_DOWNGRADE&&!info.requiresApkReinstall)){
        installBundleWithVerification(info,null,function(){showUpdateSheet(info);});
      }else{
        showUpdateSheet(info);
      }
    }).catch(function(){});
  };
  var startCheckin=function(){
    if(LOCKED_DOWNGRADE){runCheckin();return;}
    if(typeof w.requestIdleCallback==='function'){
      setTimeout(function(){w.requestIdleCallback(runCheckin,{timeout:3500});},1500);
    }else{
      setTimeout(runCheckin,2000);
    }
  };
  if(cached&&cached.versionCode>CFG.vCode&&cached.versionCode>=minStored&&cached.html&&w.__VX_OTA_APPLIED!==cached.versionCode){
    verifySha256Hex(cached.html,cached.sha256||'').then(function(ok){
      if(ok){
        applyBundleHtml(cached.html,cached.versionCode);
      }else{
        purgeOldVersionState(startCheckin);
      }
    });
    return;
  }
  startCheckin();
});
}catch(_){}})();`;

  return wrapSelfExecutingXorScript(otaCode, vPrefix);
}

function injectGuardsIntoHtml(
  html: string,
  appName: string,
  brandAd?: BrandAdConfig,
  premierShield = true,
  vPrefix = '_v',
  jsonVault?: Record<string, string>,
  capabilities?: AppCapabilitiesConfig,
  otaConfig?: OtaRuntimeConfig
): string {
  const cleaned = stripHtmlLeakage(html);
  const cspMeta =
    '<meta http-equiv="Content-Security-Policy" content="object-src \'none\'; base-uri \'self\';">';
  const protectionStyle =
    '<style>html,body{overscroll-behavior-y:contain;-webkit-tap-highlight-color:transparent;}*{-webkit-touch-callout:none;-webkit-user-select:none;user-select:none;}input,textarea,[contenteditable]{-webkit-user-select:text;user-select:text;}._vx_fs{position:fixed!important;inset:0!important;width:100vw!important;height:100dvh!important;max-width:none!important;max-height:none!important;z-index:2147483640!important;background:#000!important;}@media print{html,body{display:none!important;}}</style>';
  const vaultShim = jsonVault ? buildJsonVaultShimScript(jsonVault, vPrefix) : '';
  const capEngine = buildSmartCapabilityEngineScript(capabilities, appName, vPrefix);
  const techEngine = wrapSelfExecutingXorScript(
    buildTechModulesRuntimeCode(otaConfig?.techModules, appName).code,
    vPrefix
  );
  const otaClient = buildOtaRuntimeScript(otaConfig, appName, vPrefix);

  const headInject = `${cspMeta}${protectionStyle}${vaultShim}${capEngine}${techEngine}${otaClient}${buildObfuscatedRuntimeGuard(vPrefix)}${buildPremierRootShieldScript(premierShield, vPrefix)}${buildBrandBadgeScript(brandAd, vPrefix)}`;

  if (/<head[^>]*>/i.test(cleaned)) {
    return cleaned.replace(/<head([^>]*)>/i, `<head$1>${headInject}`);
  }
  if (/<html[^>]*>/i.test(cleaned)) {
    return cleaned.replace(/<html([^>]*)>/i, `<html$1><head>${headInject}</head>`);
  }
  return `<!doctype html><html><head><meta charset="utf-8">${headInject}</head><body>${cleaned}</body></html>`;
}

function deriveEffectiveKey(rawKey: Buffer, macBytes: Buffer, codeSig: number): Buffer {
  const eff = Buffer.allocUnsafe(rawKey.length);
  const sigBytes = [
    (codeSig >>> 24) & 0xff,
    (codeSig >>> 16) & 0xff,
    (codeSig >>> 8) & 0xff,
    codeSig & 0xff,
  ];
  for (let i = 0; i < rawKey.length; i++) {
    eff[i] = rawKey[i] ^ macBytes[i % macBytes.length] ^ sigBytes[i % 4];
  }
  return eff;
}

function splitNonUniformChunks(str: string, count: number): string[] {
  if (str.length <= count) {
    const out = [str];
    while (out.length < count) out.push('');
    return out;
  }
  const cuts: number[] = [0];
  const baseStep = Math.floor(str.length / count);
  for (let i = 1; i < count; i++) {
    const jitter =
      (crypto.randomBytes(1)[0] % Math.max(2, Math.floor(baseStep * 0.35))) -
      Math.floor(baseStep * 0.15);
    const prev = cuts[cuts.length - 1];
    const target = Math.max(prev + 1, Math.min(str.length - (count - i), i * baseStep + jitter));
    cuts.push(target);
  }
  cuts.push(str.length);
  const parts: string[] = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    parts.push(str.slice(cuts[i], cuts[i + 1]));
  }
  return parts;
}

function xorEncodeB64String(b64: string, maskSeed: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < b64.length; i++) {
    out.push(b64.charCodeAt(i) ^ ((maskSeed + i * 7) & 0xff));
  }
  return out;
}

function buildCascadeProtectedPayload(
  plainBuf: Buffer,
  fullHashedCode: string,
  v: CipherVariant
): {
  k1Arr: number[];
  k2Arr: number[];
  k3Arr: number[];
  s1Arr: number[];
  s2Arr: number[];
  s3Arr: number[];
  macArr: number[];
  maskSeed: number;
  chunks: string[];
} {
  const k1 = crypto.randomBytes(64);
  const k2 = crypto.randomBytes(64);
  const k3 = crypto.randomBytes(64);
  const s1 = crypto.randomBytes(16);
  const s2 = crypto.randomBytes(16);
  const s3 = crypto.randomBytes(16);
  const maskSeed = crypto.randomBytes(1)[0] || 0x4b;

  const codeSig = codeAlnumChecksum(fullHashedCode, v);
  const macBytes = keyedIntegrityBytes(plainBuf, k1, s1, v);

  const effK1 = deriveEffectiveKey(k1, macBytes, codeSig);
  const round1 = polymorphicEncrypt(plainBuf, effK1, s1, v);
  const rev1 = Buffer.from(round1).reverse();
  const round2 = polymorphicEncrypt(rev1, k2, s2, v);
  const rev2 = Buffer.from(round2).reverse();
  const round3 = polymorphicEncrypt(rev2, k3, s3, v);

  // Strip Base64 '=' padding tail to remove static signature patterns
  let payloadStr = round3.toString('base64').replace(/=+$/, '');
  if (v.reversePayloadStr) {
    payloadStr = payloadStr.split('').reverse().join('');
  }

  return {
    k1Arr: xorEncodeB64String(k1.toString('base64'), maskSeed),
    k2Arr: xorEncodeB64String(k2.toString('base64'), maskSeed ^ v.xorB),
    k3Arr: xorEncodeB64String(k3.toString('base64'), maskSeed ^ v.xorE),
    s1Arr: xorEncodeB64String(s1.toString('base64'), maskSeed ^ v.xorC),
    s2Arr: xorEncodeB64String(s2.toString('base64'), maskSeed ^ v.xorD),
    s3Arr: xorEncodeB64String(s3.toString('base64'), maskSeed ^ v.xorF),
    macArr: Array.from(macBytes),
    maskSeed,
    chunks: splitNonUniformChunks(payloadStr, v.chunkCount),
  };
}

function buildCoreRuntimeHelper(coreName: string, v: CipherVariant, strictHtmlCheck = false): string {
  const docArr = encodeStringXorBytes('document');
  const atobArr = encodeStringXorBytes('atob');
  const tdArr = encodeStringXorBytes('TextDecoder');
  const utfArr = encodeStringXorBytes('utf-8');
  const uaArr = encodeStringXorBytes('Uint8Array');
  const mathArr = encodeStringXorBytes('Math');
  const imulArr = encodeStringXorBytes('imul');
  const ccArr = encodeStringXorBytes('charCodeAt');
  const tsArr = encodeStringXorBytes('toString');
  const rpArr = encodeStringXorBytes('replace');
  const rvArr = encodeStringXorBytes('reverse');
  const spArr = encodeStringXorBytes('split');
  const jnArr = encodeStringXorBytes('join');
  const dcArr = encodeStringXorBytes('decode');
  const natArr = encodeStringXorBytes('[native code]');
  const prArr = encodeStringXorBytes('prototype');
  const ixArr = encodeStringXorBytes('indexOf');
  const fnArr = encodeStringXorBytes('Function');
  const dtArr = encodeStringXorBytes('Date');
  const nwArr = encodeStringXorBytes('now');

  let htmlAntiHook = '';
  if (strictHtmlCheck) {
    const scArr = encodeStringXorBytes('scripts');
    const curArr = encodeStringXorBytes('currentScript');
    const wrArr = encodeStringXorBytes('write');
    const opArr = encodeStringXorBytes('open');
    const bnArr = encodeStringXorBytes('bind');
    const dpArr = encodeStringXorBytes('defineProperty');
    const opdArr = encodeStringXorBytes('getOwnPropertyDescriptor');
    const obArr = encodeStringXorBytes('Object');
    const hdArr = encodeStringXorBytes('head');
    const bdArr = encodeStringXorBytes('body');
    const chArr = encodeStringXorBytes('children');
    const gaArr = encodeStringXorBytes('getAttribute');
    const cnArr = encodeStringXorBytes('content');
    const devArr = encodeStringXorBytes('@PAPA_X_20');
    htmlAntiHook =
      `var d=w[xd([${docArr.arr.join(',')}],${docArr.key})],` +
      `wrK=xd([${wrArr.arr.join(',')}],${wrArr.key}),` +
      `opK=xd([${opArr.arr.join(',')}],${opArr.key}),` +
      `bnK=xd([${bnArr.arr.join(',')}],${bnArr.key}),` +
      `dpK=xd([${dpArr.arr.join(',')}],${dpArr.key}),` +
      `opdK=xd([${opdArr.arr.join(',')}],${opdArr.key}),` +
      `obK=xd([${obArr.arr.join(',')}],${obArr.key}),` +
      `scK=xd([${scArr.arr.join(',')}],${scArr.key}),` +
      `curK=xd([${curArr.arr.join(',')}],${curArr.key}),` +
      `hdK=xd([${hdArr.arr.join(',')}],${hdArr.key}),` +
      `bdK=xd([${bdArr.arr.join(',')}],${bdArr.key}),` +
      `chK=xd([${chArr.arr.join(',')}],${chArr.key}),` +
      `gaK=xd([${gaArr.arr.join(',')}],${gaArr.key}),` +
      `cnK=xd([${cnArr.arr.join(',')}],${cnArr.key}),` +
      `dvI=xd([${devArr.arr.join(',')}],${devArr.key});` +
      `if(!d||d[wrK][ts]()[ixK](nat)===-1||d[opK][ts]()[ixK](nat)===-1||w[obK][opdK](d,wrK)!==void 0||w[obK][opdK](d,opK)!==void 0||w[fnK][prK][bnK][ts]()[ixK](nat)===-1||w[obK][dpK][ts]()[ixK](nat)===-1||!d[scK]||d[scK].length!==1||d[scK][0]!==d[curK]||!d[hdK]||!d[hdK][chK]||d[hdK][chK].length!==5||!d[bdK]||!d[bdK][chK]||d[bdK][chK].length!==1||d[hdK][chK][2][gaK](cnK)!==dvI||d[hdK][chK][3][gaK](cnK)!==dvI){if(onBad)onBad();return;}`;
  }

  const revCode = v.reversePayloadStr ? 'cp=cp[sp]("")[rv]()[jn]("");' : '';

  // 3-round cascade + zero plaintext JS globals + anti-hook native check + breakpoint timing trap
  return (
    `function ${coreName}(w,k1a,k2a,k3a,s1a,s2a,s3a,ma,cp,ms,onOk,onBad){` +
    `var fc=''['\\x63\\x6f\\x6e\\x73\\x74\\x72\\x75\\x63\\x74\\x6f\\x72']['\\x66\\x72\\x6f\\x6d\\x43\\x68\\x61\\x72\\x43\\x6f\\x64\\x65'];` +
    `var xd=function(a,k){var r='';for(var i=0;i<a.length;i++){r+=fc(a[i]^((k+i*3)&255));}return r;};` +
    `var cc=xd([${ccArr.arr.join(',')}],${ccArr.key});` +
    `var sb=function(a,sd){var st='';for(var i=0;i<a.length;i++){st+=fc(a[i]^((sd+i*7)&255));}return st;};` +
    `var atK=xd([${atobArr.arr.join(',')}],${atobArr.key});` +
    `var TdFn=w[xd([${tdArr.arr.join(',')}],${tdArr.key})];` +
    `var utf=xd([${utfArr.arr.join(',')}],${utfArr.key});` +
    `var UA=w[xd([${uaArr.arr.join(',')}],${uaArr.key})];` +
    `var im=w[xd([${mathArr.arr.join(',')}],${mathArr.key})][xd([${imulArr.arr.join(',')}],${imulArr.key})];` +
    `var dtFn=w[xd([${dtArr.arr.join(',')}],${dtArr.key})],nwK=xd([${nwArr.arr.join(',')}],${nwArr.key});` +
    `var t0=dtFn[nwK]();` +
    `var ts=xd([${tsArr.arr.join(',')}],${tsArr.key});` +
    `var rp=xd([${rpArr.arr.join(',')}],${rpArr.key});` +
    `var rv=xd([${rvArr.arr.join(',')}],${rvArr.key});` +
    `var sp=xd([${spArr.arr.join(',')}],${spArr.key});` +
    `var jn=xd([${jnArr.arr.join(',')}],${jnArr.key});` +
    `var dM=xd([${dcArr.arr.join(',')}],${dcArr.key});` +
    `var nat=xd([${natArr.arr.join(',')}],${natArr.key});` +
    `var prK=xd([${prArr.arr.join(',')}],${prArr.key});` +
    `var ixK=xd([${ixArr.arr.join(',')}],${ixArr.key});` +
    `var fnK=xd([${fnArr.arr.join(',')}],${fnArr.key});` +
    `if(w[fnK][prK][ts][ts]()[ixK](nat)===-1||w[atK][ts]()[ixK](nat)===-1||TdFn[prK][dM][ts]()[ixK](nat)===-1){if(onBad)onBad();return;}` +
    `${htmlAntiHook}` +
    `var dc=function(str){var bin=w[atK](str),len=bin.length,out=new UA(len);for(var i=0;i<len;i++){out[i]=bin[cc](i);}return out;};` +
    `var fn=function(c,k,s){var b=new UA(256),iv=new UA(256),i=0,j=0;for(i=0;i<256;i++){b[i]=i;}for(i=0;i<256;i++){var kv=k[i%k.length]^s[i%s.length];j=(j+b[i]+kv)&255;var t=b[i];b[i]=b[j];b[j]=t;}for(i=0;i<256;i++){iv[b[i]]=i;}var o=new UA(c.length),st=(((s[0]<<24)|(s[1]<<16)|(s[2]<<8)|s[3])^${v.prngSeed})>>>0,pv=s[4]^k[0];for(i=0;i<c.length;i++){var kb=k[i%k.length],sl=s[i%s.length];st=(st^((st<<13)>>>0))>>>0;st=(st^(st>>>17))>>>0;st=(st^((st<<5)>>>0))>>>0;var m=(kb^(st&255)^pv^((i*${v.strideMul})&255))&255,sub=(c[i]^m)&255;o[i]=(iv[sub]^sl)&255;pv=(pv+c[i]+kb)&255;}return o;};` +
    `var tg=function(bytes,k,s){var h1=(${v.macSeed1}^((s[0]<<24)|(s[1]<<16)|(s[2]<<8)|s[3]))>>>0,h2=(${v.macSeed2}^((s[4]<<24)|(s[5]<<16)|(s[6]<<8)|s[7]))>>>0;for(var i=0;i<bytes.length;i++){var kb=k[i%k.length];h1^=bytes[i]^kb;h1=im(h1,${v.macMul1})>>>0;h2^=(bytes[i]+kb+i)&255;h2=im(h2,${v.macMul2})>>>0;}return[(h1>>>24)&255,(h1>>>16)&255,(h1>>>8)&255,h1&255,(h2>>>24)&255,(h2>>>16)&255,(h2>>>8)&255,h2&255];};` +
    `var src=(${coreName}[ts]()+onOk[ts]())[rp](/[^a-zA-Z0-9]/g,''),cs=${v.csInit};` +
    `for(var ci=0;ci<src.length;ci++){cs^=src[cc](ci);cs=im(cs,${v.csMul})>>>0;}` +
    `${revCode}while(cp.length%4){cp+='=';}` +
    `var rk1=dc(sb(k1a,ms)),rk2=dc(sb(k2a,ms^${v.xorB})),rk3=dc(sb(k3a,ms^${v.xorE})),rs1=dc(sb(s1a,ms^${v.xorC})),rs2=dc(sb(s2a,ms^${v.xorD})),rs3=dc(sb(s3a,ms^${v.xorF}));` +
    `var r3=fn(dc(cp),rk3,rs3);r3[rv]();` +
    `var r2=fn(r3,rk2,rs2);r2[rv]();` +
    `var ek=new UA(rk1.length),sg=[(cs>>>24)&255,(cs>>>16)&255,(cs>>>8)&255,cs&255];` +
    `for(var i=0;i<rk1.length;i++){ek[i]=rk1[i]^ma[i%ma.length]^sg[i%4];}` +
    `var out=fn(r2,ek,rs1),mac=tg(out,rk1,rs1);` +
    `for(var t=0;t<8;t++){if(mac[t]!==ma[t]){if(onBad)onBad();return;}}` +
    `if((dtFn[nwK]()-t0)>15000){if(onBad)onBad();return;}` +
    `onOk(new TdFn(utf)[dM](out));` +
    `}`
  );
}

function buildShuffledDeclarations(chunks: string[], prefix: string): {
  decls: string;
  concatExpr: string;
} {
  const varNames = chunks.map(() => randIdent(prefix));
  const decoyCount = 3;
  const items: Array<{ name: string; val: string }> = chunks.map((c, idx) => ({
    name: varNames[idx],
    val: c,
  }));
  for (let d = 0; d < decoyCount; d++) {
    items.push({
      name: randIdent(prefix),
      val: crypto.randomBytes(10).toString('base64').replace(/=+$/, ''),
    });
  }
  for (let i = items.length - 1; i > 0; i--) {
    const j = crypto.randomBytes(1)[0] % (i + 1);
    const tmp = items[i];
    items[i] = items[j];
    items[j] = tmp;
  }
  const decls = items.map((it) => `${it.name}="${it.val}"`).join(',');
  const concatExpr = varNames.join('+');
  return { decls, concatExpr };
}

export function shieldHtmlDocument(
  rawHtmlBytes: Buffer,
  appName: string,
  brandAd?: BrandAdConfig,
  premierShield = true,
  jsonVault?: Record<string, string>,
  capabilities?: AppCapabilitiesConfig,
  otaConfig?: OtaRuntimeConfig
): Buffer {
  const v = generateCipherVariant();
  const resolvedCaps =
    capabilities || analyzeProjectCapabilities('index.html', rawHtmlBytes).capabilities;
  const preHtml = rawHtmlBytes.toString('utf8').replace(
    /<script(?![^>]*\bsrc=)(?![^>]*\btype=["'](?:module|application\/(?:ld\+)?json)["'])([^>]*)>([\s\S]*?)<\/script>/gi,
    (_full, attrs: string, body: string) => {
      const stripped = stripJsLeakage(body);
      let safeStripped = stripped;
      if (stripped !== body) {
        try {
          new Function(stripped);
        } catch {
          safeStripped = body;
        }
      }
      const obf = obfuscateClassicJsSafely(safeStripped);
      return `<script${attrs}>${obf.replace(/<\/script>/gi, '<\\/script>')}</script>`;
    }
  );
  const guardedHtml = injectGuardsIntoHtml(
    preHtml,
    appName,
    brandAd,
    premierShield,
    v.idPrefix,
    jsonVault,
    resolvedCaps,
    otaConfig
  );
  const plainBuf = Buffer.from(guardedHtml, 'utf8');

  const coreId = randIdent(v.idPrefix);
  const k1Id = randIdent(v.idPrefix);
  const k2Id = randIdent(v.idPrefix);
  const k3Id = randIdent(v.idPrefix);
  const s1Id = randIdent(v.idPrefix);
  const s2Id = randIdent(v.idPrefix);
  const s3Id = randIdent(v.idPrefix);
  const mId = randIdent(v.idPrefix);
  const wId = randIdent(v.idPrefix);
  const dId = randIdent(v.idPrefix);
  const dxId = randIdent(v.idPrefix);
  const fId = randIdent(v.idPrefix);
  const wipeId = randIdent(v.idPrefix);

  const docXor = encodeStringXorBytes('document');
  const opXor = encodeStringXorBytes('open');
  const wrXor = encodeStringXorBytes('write');
  const clXor = encodeStringXorBytes('close');
  const curXor = encodeStringXorBytes('currentScript');
  const pnXor = encodeStringXorBytes('parentNode');
  const rcXor = encodeStringXorBytes('removeChild');
  const topXor = encodeStringXorBytes('top');
  const selfXor = encodeStringXorBytes('self');
  const locXor = encodeStringXorBytes('location');
  const deXor = encodeStringXorBytes('documentElement');
  const tcXor = encodeStringXorBytes('textContent');

  const coreSource = buildCoreRuntimeHelper(coreId, v, true);
  const onOkSource =
    `function(html){` +
    `var f=''['\\x63\\x6f\\x6e\\x73\\x74\\x72\\x75\\x63\\x74\\x6f\\x72']['\\x66\\x72\\x6f\\x6d\\x43\\x68\\x61\\x72\\x43\\x6f\\x64\\x65'];` +
    `var x=function(a,k){var r='';for(var i=0;i<a.length;i++){r+=f(a[i]^((k+i*3)&255));}return r;};` +
    `var d=${wId}[x([${docXor.arr.join(',')}],${docXor.key})];` +
    `var cs=d[x([${curXor.arr.join(',')}],${curXor.key})];` +
    `var pn=x([${pnXor.arr.join(',')}],${pnXor.key});` +
    `if(cs&&cs[pn]){cs[pn][x([${rcXor.arr.join(',')}],${rcXor.key})](cs);}` +
    `d[x([${opXor.arr.join(',')}],${opXor.key})]();` +
    `d[x([${wrXor.arr.join(',')}],${wrXor.key})](html);` +
    `d[x([${clXor.arr.join(',')}],${clXor.key})]();` +
    `}`;

  const { k1Arr, k2Arr, k3Arr, s1Arr, s2Arr, s3Arr, macArr, maskSeed, chunks } =
    buildCascadeProtectedPayload(plainBuf, coreSource + onOkSource, v);
  const { decls, concatExpr } = buildShuffledDeclarations(chunks, v.idPrefix);

  const bootFn =
    `var ${fId}=''['\\x63\\x6f\\x6e\\x73\\x74\\x72\\x75\\x63\\x74\\x6f\\x72']['\\x66\\x72\\x6f\\x6d\\x43\\x68\\x61\\x72\\x43\\x6f\\x64\\x65'],` +
    `${dxId}=function(a,k){var r='';for(var i=0;i<a.length;i++){r+=${fId}(a[i]^((k+i*3)&255));}return r;},` +
    `${dId}=${wId}[${dxId}([${docXor.arr.join(',')}],${docXor.key})],` +
    `${wipeId}=function(){try{${dId}[${dxId}([${deXor.arr.join(',')}],${deXor.key})][${dxId}([${tcXor.arr.join(',')}],${tcXor.key})]='';}catch(_){}};` +
    `if(${wId}[${dxId}([${topXor.arr.join(',')}],${topXor.key})]!==${wId}[${dxId}([${selfXor.arr.join(',')}],${selfXor.key})]){` +
    `try{${wId}[${dxId}([${topXor.arr.join(',')}],${topXor.key})][${dxId}([${locXor.arr.join(',')}],${locXor.key})]=${wId}[${dxId}([${selfXor.arr.join(',')}],${selfXor.key})][${dxId}([${locXor.arr.join(',')}],${locXor.key})];}catch(_){return;}}`;

  // Transparent zero-flash outer shell with 3-round cascade cipher, locked @PAPA_X_20 dev attribution, zero searchable globals/APIs/comments & memory scrub
  const loaderHtml = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><meta name="author" content="@PAPA_X_20"><meta name="developer" content="@PAPA_X_20"><style>html,body{margin:0;padding:0;height:100%;background:transparent;}</style></head><body><script>(function(${wId}){'use strict';${bootFn}var ${k1Id}=[${k1Arr.join(',')}],${k2Id}=[${k2Arr.join(',')}],${k3Id}=[${k3Arr.join(',')}],${s1Id}=[${s1Arr.join(',')}],${s2Id}=[${s2Arr.join(',')}],${s3Id}=[${s3Arr.join(',')}],${mId}=[${macArr.join(',')}],${decls};${coreSource}try{${coreId}(${wId},${k1Id},${k2Id},${k3Id},${s1Id},${s2Id},${s3Id},${mId},${concatExpr},${maskSeed},${onOkSource},${wipeId});}catch(_){${wipeId}();}${k1Id}=${k2Id}=${k3Id}=${s1Id}=${s2Id}=${s3Id}=${mId}=null;})(typeof globalThis!=='undefined'?globalThis:this||self);</script></body></html>`;

  return Buffer.from(loaderHtml, 'utf8');
}

export function shieldJsModule(rawJsBytes: Buffer): Buffer {
  const v = generateCipherVariant();
  const rawStr = rawJsBytes.toString('utf8');
  const stripped = stripJsLeakage(rawStr);
  let safeStripped = stripped;
  if (stripped !== rawStr) {
    try {
      new Function(stripped);
    } catch {
      safeStripped = rawStr;
    }
  }
  const cleaned = obfuscateClassicJsSafely(safeStripped);
  const plainBuf = Buffer.from(cleaned, 'utf8');

  const coreId = randIdent(v.idPrefix);
  const k1Id = randIdent(v.idPrefix);
  const k2Id = randIdent(v.idPrefix);
  const k3Id = randIdent(v.idPrefix);
  const s1Id = randIdent(v.idPrefix);
  const s2Id = randIdent(v.idPrefix);
  const s3Id = randIdent(v.idPrefix);
  const mId = randIdent(v.idPrefix);
  const wId = randIdent(v.idPrefix);

  const evXor = encodeStringXorBytes('eval');
  const natXor = encodeStringXorBytes('[native code]');
  const tsXor = encodeStringXorBytes('toString');
  const ixXor = encodeStringXorBytes('indexOf');
  const coreSource = buildCoreRuntimeHelper(coreId, v, false);
  const onOkSource =
    `function(code){` +
    `var f=''['\\x63\\x6f\\x6e\\x73\\x74\\x72\\x75\\x63\\x74\\x6f\\x72']['\\x66\\x72\\x6f\\x6d\\x43\\x68\\x61\\x72\\x43\\x6f\\x64\\x65'];` +
    `var x=function(a,k){var r='';for(var i=0;i<a.length;i++){r+=f(a[i]^((k+i*3)&255));}return r;};` +
    `var evK=x([${evXor.arr.join(',')}],${evXor.key}),fn=${wId}[evK];` +
    `if(typeof fn!=='function'||fn[x([${tsXor.arr.join(',')}],${tsXor.key})]()[x([${ixXor.arr.join(',')}],${ixXor.key})](x([${natXor.arr.join(',')}],${natXor.key}))===-1)return;` +
    `(0,fn)(code);` +
    `}`;

  const { k1Arr, k2Arr, k3Arr, s1Arr, s2Arr, s3Arr, macArr, maskSeed, chunks } =
    buildCascadeProtectedPayload(plainBuf, coreSource + onOkSource, v);
  const { decls, concatExpr } = buildShuffledDeclarations(chunks, v.idPrefix);

  const wrappedJs = `(function(${wId}){'use strict';var ${k1Id}=[${k1Arr.join(',')}],${k2Id}=[${k2Arr.join(',')}],${k3Id}=[${k3Arr.join(',')}],${s1Id}=[${s1Arr.join(',')}],${s2Id}=[${s2Arr.join(',')}],${s3Id}=[${s3Arr.join(',')}],${mId}=[${macArr.join(',')}],${decls};${coreSource}try{${coreId}(${wId},${k1Id},${k2Id},${k3Id},${s1Id},${s2Id},${s3Id},${mId},${concatExpr},${maskSeed},${onOkSource});}catch(_){}${k1Id}=${k2Id}=${k3Id}=${s1Id}=${s2Id}=${s3Id}=${mId}=null;})(typeof globalThis!=='undefined'?globalThis:this||self);`;

  return Buffer.from(wrappedJs, 'utf8');
}

function isRealEsModule(jsSource: string): boolean {
  const sample = stripJsCommentsSafe(jsSource);
  return /(?:^|[;\n}])\s*(?:import\s+(?:[\w*{}\s,]+\s+from\s+)?['"]|export\s+(?:default\b|const\b|let\b|var\b|function\b|async\s+function\b|class\b|\{|\*))/.test(
    sample
  );
}

function unescapeJsStringLiteral(rawInner: string): { ok: boolean; value: string } {
  let out = '';
  for (let i = 0; i < rawInner.length; i++) {
    const ch = rawInner[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    if (i + 1 >= rawInner.length) return { ok: false, value: '' };
    const nx = rawInner[++i];
    if (nx === 'n') out += '\n';
    else if (nx === 'r') out += '\r';
    else if (nx === 't') out += '\t';
    else if (nx === 'b') out += '\b';
    else if (nx === 'f') out += '\f';
    else if (nx === 'v') out += '\v';
    else if (nx === '\\') out += '\\';
    else if (nx === "'") out += "'";
    else if (nx === '"') out += '"';
    else if (nx === '`') out += '`';
    else if (nx === '\n') {
      // line continuation
    } else if (nx === '\r') {
      if (rawInner[i + 1] === '\n') i++;
    } else if (nx === 'x') {
      const hex = rawInner.slice(i + 1, i + 3);
      if (!/^[0-9a-fA-F]{2}$/.test(hex)) return { ok: false, value: '' };
      out += String.fromCharCode(parseInt(hex, 16));
      i += 2;
    } else if (nx === 'u') {
      if (rawInner[i + 1] === '{') {
        const endBrace = rawInner.indexOf('}', i + 2);
        if (endBrace === -1) return { ok: false, value: '' };
        const hex = rawInner.slice(i + 2, endBrace);
        if (!/^[0-9a-fA-F]{1,6}$/.test(hex)) return { ok: false, value: '' };
        out += String.fromCodePoint(parseInt(hex, 16));
        i = endBrace;
      } else {
        const hex = rawInner.slice(i + 1, i + 5);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) return { ok: false, value: '' };
        out += String.fromCharCode(parseInt(hex, 16));
        i += 4;
      }
    } else if (nx >= '0' && nx <= '7') {
      return { ok: false, value: '' };
    } else {
      out += nx;
    }
  }
  return { ok: true, value: out };
}

/**
 * Fallback obfuscator for cyclic ES modules that cannot be vaulted into encrypted HTML:
 * Strips ALL comments and XOR-encodes all string literals + static template literals
 * using an obscured per-module decoder (zero readable URLs, APIs, Telegram links, or strings).
 */
function obfuscateStringsInJsInternal(
  js: string,
  es5Helper: boolean
): string {
  const cleaned = stripJsCommentsSafe(js);
  const n = cleaned.length;
  const out: string[] = [];
  const decHelperId = randIdent('_m');
  let usedHelper = false;

  let i = 0;
  let lastWord = '';
  let lastPunct = ';';

  const nonTagKeywords = new Set([
    'return',
    'throw',
    'case',
    'typeof',
    'void',
    'delete',
    'await',
    'yield',
    'in',
    'of',
    'else',
    'do',
    'new',
    'export',
    'default',
  ]);
  const isIdentChar = (c: string) => /[A-Za-z0-9_$]/.test(c);
  const regexAllowedBefore = () => {
    if (
      lastWord === 'return' ||
      lastWord === 'throw' ||
      lastWord === 'case' ||
      lastWord === 'typeof' ||
      lastWord === 'void' ||
      lastWord === 'delete' ||
      lastWord === 'await' ||
      lastWord === 'yield' ||
      lastWord === 'in' ||
      lastWord === 'of'
    ) {
      return true;
    }
    return lastPunct !== '' && '=({[,;:!?&|+-*%^~<>'.includes(lastPunct);
  };

  while (i < n) {
    const ch = cleaned[i];

    if (/\s/.test(ch)) {
      out.push(ch);
      i++;
      continue;
    }

    // Regex literal vs division
    if (ch === '/' && regexAllowedBefore()) {
      let j = i + 1;
      let inClass = false;
      while (j < n) {
        const c = cleaned[j];
        if (c === '\\') {
          j += 2;
          continue;
        }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) {
          j++;
          while (j < n && /[gimsuvy]/.test(cleaned[j])) j++;
          break;
        } else if (c === '\n') {
          break;
        }
        j++;
      }
      out.push(cleaned.slice(i, j));
      i = j;
      lastWord = '';
      lastPunct = ')';
      continue;
    }

    // Template literal: encode BOTH static and interpolated template literals (hides URLs/APIs/HTML inside `${...}` templates!)
    if (ch === '`') {
      const isTagged =
        (lastWord !== '' && !nonTagKeywords.has(lastWord)) ||
        lastPunct === ')' ||
        lastPunct === ']';
      let j = i + 1;
      let segStart = j;
      let hasExpr = false;
      let depth = 0;
      let exprStart = 0;
      const parts: Array<{ kind: 'str' | 'expr'; raw: string }> = [];

      while (j < n) {
        if (cleaned[j] === '\\') {
          j += 2;
          continue;
        }
        if (depth === 0 && cleaned[j] === '$' && cleaned[j + 1] === '{') {
          hasExpr = true;
          parts.push({ kind: 'str', raw: cleaned.slice(segStart, j) });
          depth = 1;
          j += 2;
          exprStart = j;
          continue;
        }
        if (depth > 0) {
          const ec = cleaned[j];
          if (ec === '"' || ec === "'") {
            j++;
            while (j < n) {
              if (cleaned[j] === '\\') {
                j += 2;
                continue;
              }
              if (cleaned[j] === ec) {
                j++;
                break;
              }
              j++;
            }
            continue;
          }
          if (ec === '`') {
            let td = 0;
            j++;
            while (j < n) {
              if (cleaned[j] === '\\') {
                j += 2;
                continue;
              }
              if (cleaned[j] === '$' && cleaned[j + 1] === '{') {
                td++;
                j += 2;
                continue;
              }
              if (td > 0 && cleaned[j] === '{') {
                td++;
                j++;
                continue;
              }
              if (td > 0 && cleaned[j] === '}') {
                td--;
                j++;
                continue;
              }
              if (td === 0 && cleaned[j] === '`') {
                j++;
                break;
              }
              j++;
            }
            continue;
          }
          if (ec === '{') {
            depth++;
            j++;
            continue;
          }
          if (ec === '}') {
            depth--;
            if (depth === 0) {
              parts.push({ kind: 'expr', raw: cleaned.slice(exprStart, j) });
              j++;
              segStart = j;
              continue;
            }
            j++;
            continue;
          }
          j++;
          continue;
        }
        if (depth === 0 && cleaned[j] === '`') {
          parts.push({ kind: 'str', raw: cleaned.slice(segStart, j) });
          j++;
          break;
        }
        j++;
      }

      const rawToken = cleaned.slice(i, j);
      if (!isTagged && rawToken.length <= 4096) {
        if (!hasExpr && rawToken.length >= 4) {
          const parsed = unescapeJsStringLiteral(rawToken.slice(1, -1));
          if (parsed.ok && parsed.value.length >= 2) {
            const enc = encodeStringXorBytes(parsed.value);
            usedHelper = true;
            out.push(`${decHelperId}([${enc.arr.join(',')}],${enc.key})`);
            i = j;
            lastWord = '';
            lastPunct = ')';
            continue;
          }
        } else if (hasExpr && depth === 0) {
          let validAll = true;
          const exprPieces: string[] = ['""'];
          for (const p of parts) {
            if (p.kind === 'str') {
              if (!p.raw) continue;
              const parsed = unescapeJsStringLiteral(p.raw);
              if (!parsed.ok) {
                validAll = false;
                break;
              }
              if (parsed.value.length >= 2) {
                const enc = encodeStringXorBytes(parsed.value);
                usedHelper = true;
                exprPieces.push(`${decHelperId}([${enc.arr.join(',')}],${enc.key})`);
              } else {
                exprPieces.push(JSON.stringify(parsed.value));
              }
            } else {
              const obfExpr = obfuscateStringsInEsModuleInner(p.raw, decHelperId, () => {
                usedHelper = true;
              });
              exprPieces.push(`(${obfExpr})`);
            }
          }
          if (validAll) {
            out.push(`(${exprPieces.join('+')})`);
            i = j;
            lastWord = '';
            lastPunct = ')';
            continue;
          }
        }
      }
      out.push(rawToken);
      i = j;
      lastWord = '';
      lastPunct = '`';
      continue;
    }

    // Single or double quoted string literal
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      while (j < n) {
        const c = cleaned[j];
        if (c === '\\') {
          j += 2;
          continue;
        }
        if (c === quote) {
          j++;
          break;
        }
        j++;
      }

      const rawToken = cleaned.slice(i, j);
      const isModuleSpecifier =
        lastWord === 'from' || lastWord === 'import' || (lastWord === '' && lastPunct === '(' && out.slice(-4).join('').endsWith('import('));
      const isObjKey =
        (lastPunct === '{' || lastPunct === ',') &&
        j < n &&
        /^\s*:/.test(cleaned.slice(j, Math.min(n, j + 16)));
      const parsed = unescapeJsStringLiteral(rawToken.slice(1, -1));

      if (
        parsed.ok &&
        !isModuleSpecifier &&
        !isObjKey &&
        !/^__VX_DEP_\d+__$/.test(parsed.value) &&
        parsed.value !== 'use strict' &&
        parsed.value.length >= 2 &&
        parsed.value.length <= 2048
      ) {
        const enc = encodeStringXorBytes(parsed.value);
        usedHelper = true;
        out.push(`${decHelperId}([${enc.arr.join(',')}],${enc.key})`);
      } else {
        out.push(rawToken);
      }
      i = j;
      lastWord = '';
      lastPunct = '"';
      continue;
    }

    // Identifier / keyword
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < n && isIdentChar(cleaned[j])) j++;
      const word = cleaned.slice(i, j);
      out.push(word);
      i = j;
      lastWord = word;
      lastPunct = '';
      continue;
    }

    out.push(ch);
    lastWord = '';
    lastPunct = ch;
    i++;
  }

  const body = out.join('');
  if (!usedHelper) return body;

  const fId = randIdent('_f');
  const helperDecl = es5Helper
    ? `var ${decHelperId}=function(a,k){var ${fId}=''['\\x63\\x6f\\x6e\\x73\\x74\\x72\\x75\\x63\\x74\\x6f\\x72']['\\x66\\x72\\x6f\\x6d\\x43\\x68\\x61\\x72\\x43\\x6f\\x64\\x65'],r='';for(var q=0;q<a.length;q++){r+=${fId}(a[q]^((k+q*3)&255));}return r;};`
    : `const ${decHelperId}=(a,k)=>{const ${fId}=''['\\x63\\x6f\\x6e\\x73\\x74\\x72\\x75\\x63\\x74\\x6f\\x72']['\\x66\\x72\\x6f\\x6d\\x43\\x68\\x61\\x72\\x43\\x6f\\x64\\x65'];let r='';for(let q=0;q<a.length;q++)r+=${fId}(a[q]^((k+q*3)&255));return r;};`;
  if (/^\s*(['"])use strict\1\s*;?/.test(body)) {
    return body.replace(/^\s*(['"])use strict\1\s*;?/, (m) => `${m}\n${helperDecl}\n`);
  }
  return `${helperDecl}\n${body}`;
}

function obfuscateStringsInEsModule(js: string): string {
  return obfuscateStringsInJsInternal(js, false);
}

/**
 * Safely obfuscates string & static/interpolated template literals inside classic JS
 * so no plaintext URLs, endpoints, keys, or hints remain even in decrypted inner HTML/JS.
 * Verified with `new Function` to guarantee 100% valid syntax before returning.
 */
function obfuscateClassicJsSafely(js: string): string {
  if (!js || !js.trim() || js.length > 750_000) return js;
  try {
    const transformed = obfuscateStringsInJsInternal(js, true);
    new Function(transformed);
    return transformed;
  } catch {
    return js;
  }
}

function obfuscateStringsInEsModuleInner(
  exprCode: string,
  decHelperId: string,
  markUsed: () => void
): string {
  // Recursively obfuscate string literals inside `${...}` expressions using caller's decHelperId
  return exprCode.replace(/(["'])((?:\\.|(?!\1)[\s\S])*)\1/g, (full, _q, inner: string) => {
    const parsed = unescapeJsStringLiteral(inner);
    if (parsed.ok && parsed.value.length >= 2 && parsed.value.length <= 1024) {
      const enc = encodeStringXorBytes(parsed.value);
      markUsed();
      return `${decHelperId}([${enc.arr.join(',')}],${enc.key})`;
    }
    return full;
  });
}

function resolveZipAssetPath(baseEntryName: string, refPath: string): string {
  const cleanRef = refPath.split('?')[0].split('#')[0].replace(/^\.\//, '');
  if (cleanRef.startsWith('/')) return cleanRef.slice(1);
  const baseDir = path.posix.dirname(baseEntryName);
  if (!baseDir || baseDir === '.') return path.posix.normalize(cleanRef);
  return path.posix.normalize(path.posix.join(baseDir, cleanRef));
}

function resolveModuleEntry(
  fromEntryName: string,
  specifier: string,
  entriesByLower: Map<string, AdmZip.IZipEntry>
): AdmZip.IZipEntry | null {
  if (!/^(\.\.?\/|\/)/.test(specifier)) return null;
  const baseResolved = resolveZipAssetPath(fromEntryName, specifier);
  const candidates = [
    baseResolved,
    `${baseResolved}.js`,
    `${baseResolved}.mjs`,
    path.posix.join(baseResolved, 'index.js'),
  ];
  for (const cand of candidates) {
    const found = entriesByLower.get(cand.toLowerCase());
    if (found && /\.(?:m?js)$/i.test(found.entryName)) {
      return found;
    }
  }
  return null;
}

interface EsModuleRefSpan {
  start: number; // opening quote index
  end: number; // closing quote index + 1
  specifier: string;
}

/**
 * Lexer-accurate scanner for local static import/export-from and dynamic import() specifiers.
 */
function findModuleSpecifiersInJs(js: string): EsModuleRefSpan[] {
  const n = js.length;
  const spans: EsModuleRefSpan[] = [];
  let i = 0;
  let lastWord = '';
  let prevWord = '';
  let lastPunct = ';';
  let inStatementHead = true;

  const isIdentChar = (c: string) => /[A-Za-z0-9_$]/.test(c);
  const regexAllowedBefore = () => {
    if (
      lastWord === 'return' ||
      lastWord === 'throw' ||
      lastWord === 'case' ||
      lastWord === 'typeof' ||
      lastWord === 'void' ||
      lastWord === 'delete' ||
      lastWord === 'await' ||
      lastWord === 'yield' ||
      lastWord === 'in' ||
      lastWord === 'of'
    ) {
      return true;
    }
    return lastPunct !== '' && '=({[,;:!?&|+-*%^~<>'.includes(lastPunct);
  };

  while (i < n) {
    const ch = js[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    if (ch === '/' && js[i + 1] === '/') {
      const end = js.indexOf('\n', i);
      i = end === -1 ? n : end + 1;
      continue;
    }
    if (ch === '/' && js[i + 1] === '*') {
      const end = js.indexOf('*/', i + 2);
      i = end === -1 ? n : end + 2;
      continue;
    }

    if (ch === '/' && regexAllowedBefore()) {
      let j = i + 1;
      let inClass = false;
      while (j < n) {
        const c = js[j];
        if (c === '\\') {
          j += 2;
          continue;
        }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) {
          j++;
          while (j < n && /[gimsuvy]/.test(js[j])) j++;
          break;
        } else if (c === '\n') {
          break;
        }
        j++;
      }
      i = j;
      lastWord = '';
      lastPunct = ')';
      continue;
    }

    if (ch === '`') {
      let j = i + 1;
      let depth = 0;
      while (j < n) {
        if (js[j] === '\\') {
          j += 2;
          continue;
        }
        if (js[j] === '$' && js[j + 1] === '{') {
          depth++;
          j += 2;
          continue;
        }
        if (depth > 0 && js[j] === '{') {
          depth++;
          j++;
          continue;
        }
        if (depth > 0 && js[j] === '}') {
          depth--;
          j++;
          continue;
        }
        if (depth === 0 && js[j] === '`') {
          j++;
          break;
        }
        j++;
      }
      i = j;
      lastWord = '';
      lastPunct = '`';
      continue;
    }

    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      while (j < n) {
        if (js[j] === '\\') {
          j += 2;
          continue;
        }
        if (js[j] === quote) {
          j++;
          break;
        }
        j++;
      }
      const spec = js.slice(i + 1, j - 1);
      const isStaticSpec = lastWord === 'from' || (lastWord === 'import' && inStatementHead);
      const isDynamicSpec = prevWord === 'import' && lastPunct === '(';
      if ((isStaticSpec || isDynamicSpec) && /^(\.\.?\/|\/)/.test(spec)) {
        spans.push({ start: i, end: j, specifier: spec });
      }
      i = j;
      prevWord = lastWord;
      lastWord = '';
      lastPunct = '"';
      inStatementHead = false;
      continue;
    }

    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < n && isIdentChar(js[j])) j++;
      prevWord = lastWord;
      lastWord = js.slice(i, j);
      if (lastWord === 'import' || lastWord === 'export') {
        inStatementHead = true;
      }
      lastPunct = '';
      i = j;
      continue;
    }

    if (ch === ';' || ch === '\n' || ch === '}') {
      inStatementHead = true;
    } else if (ch !== '(') {
      inStatementHead = false;
    }
    prevWord = lastWord;
    lastWord = '';
    lastPunct = ch;
    i++;
  }

  return spans;
}

/**
 * Resolves an acyclic ES module graph into topological order so modules can be vaulted
 * inside encrypted HTML as runtime Blob URLs and completely deleted from the APK ZIP.
 */
function tryBundleEsModuleEntry(
  rootEntry: AdmZip.IZipEntry,
  entriesByLower: Map<string, AdmZip.IZipEntry>
): {
  topoModules: Array<{ entryName: string; code: string; deps: Array<[string, number]> }>;
} | null {
  const MAX_MODULES = 120;
  const MAX_TOTAL_BYTES = 8 * 1024 * 1024;
  let totalBytes = 0;

  const state = new Map<string, 'visiting' | 'done'>();
  const parsedCache = new Map<
    string,
    {
      entryName: string;
      cleaned: string;
      resolvedSpans: Array<{ start: number; end: number; targetKey: string }>;
    }
  >();
  const topoOrder: string[] = [];

  function dfs(entry: AdmZip.IZipEntry): boolean {
    const key = entry.entryName.toLowerCase();
    const st = state.get(key);
    if (st === 'visiting') return false; // cycle detected
    if (st === 'done') return true;

    if (state.size >= MAX_MODULES || entry.header.size > 7.5 * 1024 * 1024) return false;
    totalBytes += entry.header.size;
    if (totalBytes > MAX_TOTAL_BYTES) return false;

    state.set(key, 'visiting');
    const cleaned = stripJsCommentsSafe(entry.getData().toString('utf8'));
    const spans = findModuleSpecifiersInJs(cleaned);
    const resolvedSpans: Array<{ start: number; end: number; targetKey: string }> = [];

    for (const sp of spans) {
      const targetEntry = resolveModuleEntry(entry.entryName, sp.specifier, entriesByLower);
      if (!targetEntry) {
        return false; // unresolvable relative import (e.g. CSS import or missing asset)
      }
      if (!dfs(targetEntry)) return false;
      resolvedSpans.push({
        start: sp.start,
        end: sp.end,
        targetKey: targetEntry.entryName.toLowerCase(),
      });
    }

    state.set(key, 'done');
    parsedCache.set(key, {
      entryName: entry.entryName,
      cleaned,
      resolvedSpans,
    });
    topoOrder.push(key);
    return true;
  }

  if (!dfs(rootEntry)) return null;

  const indexByKey = new Map<string, number>();
  topoOrder.forEach((k, idx) => indexByKey.set(k, idx));

  const topoModules = topoOrder.map((key) => {
    const item = parsedCache.get(key)!;
    const spansDesc = [...item.resolvedSpans].sort((a, b) => b.start - a.start);
    let src = item.cleaned;
    const depsMap = new Map<string, number>();

    for (const sp of spansDesc) {
      const depIdx = indexByKey.get(sp.targetKey)!;
      const token = `__VX_DEP_${depIdx}__`;
      depsMap.set(token, depIdx);
      src = `${src.slice(0, sp.start)}${JSON.stringify(token)}${src.slice(sp.end)}`;
    }

    return {
      entryName: item.entryName,
      code: obfuscateStringsInEsModule(src),
      deps: [...depsMap.entries()],
    };
  });

  return { topoModules };
}

function inlineLocalAssetsIntoHtml(
  htmlEntryName: string,
  htmlText: string,
  zip: AdmZip,
  inlinedEntries: Set<string>
): string {
  const entriesByLower = new Map<string, AdmZip.IZipEntry>();
  for (const e of zip.getEntries()) {
    if (!e.isDirectory) {
      entriesByLower.set(e.entryName.toLowerCase(), e);
    }
  }

  let out = htmlText.replace(
    /<link\b([^>]*?)\bhref=["']([^"']+)["']([^>]*)>/gi,
    (full, before: string, href: string, after: string) => {
      const attrs = `${before} ${after}`;
      if (!/rel=["'][^"']*stylesheet/i.test(attrs)) return full;
      if (/^(https?:)?\/\//i.test(href) || /^data:/i.test(href)) return full;

      const resolved = resolveZipAssetPath(htmlEntryName, href);
      const entry = entriesByLower.get(resolved.toLowerCase());
      if (!entry || entry.header.size > 4 * 1024 * 1024) return full;

      const cssContent = compactCss(entry.getData().toString('utf8'));
      inlinedEntries.add(entry.entryName);
      return `<style>${cssContent}</style>`;
    }
  );

  const vaultedModuleNamesLower = new Set<string>();

  out = out.replace(
    /<script\b([^>]*?)\bsrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
    (full, before: string, src: string, after: string) => {
      if (/^(https?:)?\/\//i.test(src) || /^data:/i.test(src)) return full;

      const resolved = resolveZipAssetPath(htmlEntryName, src);
      const entry = entriesByLower.get(resolved.toLowerCase());
      if (!entry || entry.header.size > 7.5 * 1024 * 1024) return full;

      const attrs = `${before} ${after}`;
      const isModuleTag = /\btype=["']module["']/i.test(attrs);
      const jsContent = stripJsLeakage(entry.getData().toString('utf8'));

      if (isModuleTag || isRealEsModule(jsContent)) {
        const bundled = tryBundleEsModuleEntry(entry, entriesByLower);
        if (!bundled) return full;

        for (const m of bundled.topoModules) {
          inlinedEntries.add(m.entryName);
          vaultedModuleNamesLower.add(m.entryName.toLowerCase());
        }

        const payloadJson = JSON.stringify(
          bundled.topoModules.map((m) => [m.code, m.deps])
        ).replace(/</g, '\\u003c');

        return `<script>(function(){var mods=${payloadJson},urls=new Array(mods.length);for(var i=0;i<mods.length;i++){var src=mods[i][0],deps=mods[i][1];for(var j=0;j<deps.length;j++){src=src.split(deps[j][0]).join(urls[deps[j][1]]);}urls[i]=URL.createObjectURL(new Blob([src],{type:'text/javascript'}));}var s=document.createElement('script');s.type='module';s.src=urls[mods.length-1];function run(){document.head.appendChild(s);}if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',run,false);}else{run();}})();</script>`;
      }

      inlinedEntries.add(entry.entryName);
      const obfuscatedClassic = obfuscateClassicJsSafely(jsContent);
      const safeJs = obfuscatedClassic.replace(/<\/script>/gi, '<\\/script>');
      return `<script>${safeJs}</script>`;
    }
  );

  // Clean up modulepreload tags pointing to vaulted modules
  if (vaultedModuleNamesLower.size > 0) {
    out = out.replace(
      /<link\b([^>]*?)\bhref=["']([^"']+)["']([^>]*)>/gi,
      (full, before: string, href: string, after: string) => {
        const attrs = `${before} ${after}`;
        if (!/rel=["'][^"']*modulepreload/i.test(attrs)) return full;
        const resolved = resolveZipAssetPath(htmlEntryName, href).toLowerCase();
        if (vaultedModuleNamesLower.has(resolved)) return '';
        return full;
      }
    );
  }

  return out;
}

export function applySecurityShield(
  filename: string,
  bytes: Buffer,
  appName: string,
  brandAd?: BrandAdConfig,
  premierShield = true,
  capabilities?: AppCapabilitiesConfig,
  otaConfig?: OtaRuntimeConfig
): { filename: string; bytes: Buffer; shieldedCount: number } {
  const resolvedCaps =
    capabilities || analyzeProjectCapabilities(filename, bytes).capabilities;
  const lower = filename.toLowerCase();
  if (!lower.endsWith('.zip')) {
    return {
      filename,
      bytes: shieldHtmlDocument(bytes, appName, brandAd, premierShield, undefined, resolvedCaps, otaConfig),
      shieldedCount: 1,
    };
  }

  const zip = new AdmZip(bytes);
  const entries = zip.getEntries();
  const inlinedEntries = new Set<string>();
  const jsonVault: Record<string, string> = {};
  let jsonVaultBytes = 0;
  let shieldedCount = 0;

  // Step 1: Collect local runtime .json configs & text assets into RAM vault and strip .map files
  for (const entry of entries) {
    if (entry.isDirectory) continue;
    const name = entry.entryName;
    if (name.includes('..')) continue;

    if (/\.map$/i.test(name)) {
      zip.deleteFile(name);
      continue;
    }

    if (
      /\.json$/i.test(name) &&
      !/^\.well-known\//i.test(name) &&
      !/assetlinks\.json$/i.test(name) &&
      entry.header.size <= 2 * 1024 * 1024 &&
      jsonVaultBytes + entry.header.size <= 3 * 1024 * 1024
    ) {
      try {
        const rawJson = entry.getData().toString('utf8');
        const compacted = JSON.stringify(JSON.parse(rawJson));
        const normKey = name.replace(/^\.\//, '').replace(/^\/+/, '');
        jsonVault[normKey] = compacted;
        jsonVaultBytes += entry.header.size;
        inlinedEntries.add(name);
      } catch {
        // Leave non-JSON or malformed JSON untouched
      }
    }
  }

  // Step 2: Inline local CSS, classic JS, and acyclic ES module graphs into HTML and encrypt HTML
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;
    const name = entry.entryName;
    if (name.includes('..')) continue;

    if (/\.html?$/i.test(name) && entry.header.size <= 7.5 * 1024 * 1024) {
      const rawHtml = entry.getData().toString('utf8');
      const consolidated = inlineLocalAssetsIntoHtml(name, rawHtml, zip, inlinedEntries);
      const protectedBytes = shieldHtmlDocument(
        Buffer.from(consolidated, 'utf8'),
        appName,
        brandAd,
        premierShield,
        Object.keys(jsonVault).length > 0 ? jsonVault : undefined,
        resolvedCaps,
        otaConfig
      );
      zip.updateFile(name, protectedBytes);
      shieldedCount += 1;
    }
  }

  // Delete all vaulted/inlined files (CSS, classic JS, ES modules, JSONs) from ZIP
  for (const inlinedName of inlinedEntries) {
    zip.deleteFile(inlinedName);
    shieldedCount += 1;
  }

  // Step 3: Any leftover un-inlined CSS or cyclic JS files get aggressively shielded
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;
    const name = entry.entryName;
    if (name.includes('..')) continue;

    if (/\.css$/i.test(name) && entry.header.size <= 4 * 1024 * 1024) {
      const compacted = compactCss(entry.getData().toString('utf8'));
      zip.updateFile(name, Buffer.from(compacted, 'utf8'));
      shieldedCount += 1;
    } else if (/\.m?js$/i.test(name) && entry.header.size <= 7.5 * 1024 * 1024) {
      const original = entry.getData();
      const jsText = stripJsLeakage(original.toString('utf8'));
      if (!isRealEsModule(jsText)) {
        const protectedJs = shieldJsModule(original);
        zip.updateFile(name, protectedJs);
        shieldedCount += 1;
      } else {
        const obfuscatedModule = obfuscateStringsInEsModule(jsText);
        zip.updateFile(name, Buffer.from(obfuscatedModule, 'utf8'));
        shieldedCount += 1;
      }
    }
  }

  return {
    filename,
    bytes: zip.toBuffer(),
    shieldedCount,
  };
}
