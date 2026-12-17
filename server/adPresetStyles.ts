import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';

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
  closeBgSvg: string;
  closeColor: string;
}

export const AD_BANNER_PRESETS: AdPresetSpec[] = [
  {
    id: 'obsidian_pill',
    num: 1,
    name: 'Obsidian Glass',
    shortTag: 'Sleek Dark',
    bgCss: 'rgba(9,13,24,0.92)',
    bgSvg: '#090D18',
    borderCss: 'rgba(255,255,255,0.22)',
    borderSvg: '#475569',
    textColor: '#F8FAFC',
    accent1: '#38BDF8',
    accent2: '#A855F7',
    closeBgCss: 'rgba(255,255,255,0.16)',
    closeBgSvg: '#334155',
    closeColor: '#E2E8F0',
  },
  {
    id: 'neon_cyan',
    num: 2,
    name: 'Neon Cyan',
    shortTag: 'Cyber Glow',
    bgCss: 'linear-gradient(135deg,rgba(6,24,38,0.95),rgba(12,35,58,0.95))',
    bgSvg: '#071B2B',
    borderCss: 'rgba(34,211,238,0.62)',
    borderSvg: '#22D3EE',
    textColor: '#ECFEFF',
    accent1: '#22D3EE',
    accent2: '#3B82F6',
    closeBgCss: 'rgba(34,211,238,0.2)',
    closeBgSvg: '#164E63',
    closeColor: '#A5F3FC',
  },
  {
    id: 'gold_ribbon',
    num: 3,
    name: 'Sunset Gold',
    shortTag: 'Luxury Pro',
    bgCss: 'linear-gradient(135deg,rgba(25,18,6,0.95),rgba(38,24,8,0.95))',
    bgSvg: '#1D1406',
    borderCss: 'rgba(251,191,36,0.62)',
    borderSvg: '#FBBF24',
    textColor: '#FFFBEB',
    accent1: '#F59E0B',
    accent2: '#FDE047',
    closeBgCss: 'rgba(251,191,36,0.2)',
    closeBgSvg: '#78350F',
    closeColor: '#FDE68A',
  },
  {
    id: 'emerald_mint',
    num: 4,
    name: 'Emerald Mint',
    shortTag: 'Fresh Compact',
    bgCss: 'linear-gradient(135deg,rgba(5,27,20,0.95),rgba(6,44,32,0.95))',
    bgSvg: '#051E16',
    borderCss: 'rgba(52,211,153,0.58)',
    borderSvg: '#34D399',
    textColor: '#ECFDF5',
    accent1: '#10B981',
    accent2: '#34D399',
    closeBgCss: 'rgba(52,211,153,0.2)',
    closeBgSvg: '#064E3B',
    closeColor: '#A7F3D0',
  },
  {
    id: 'violet_chip',
    num: 5,
    name: 'Royal Violet',
    shortTag: 'Neon Studio',
    bgCss: 'linear-gradient(135deg,rgba(21,10,36,0.95),rgba(34,12,56,0.95))',
    bgSvg: '#180B29',
    borderCss: 'rgba(192,132,252,0.6)',
    borderSvg: '#C084FC',
    textColor: '#FAF5FF',
    accent1: '#A855F7',
    accent2: '#EC4899',
    closeBgCss: 'rgba(192,132,252,0.22)',
    closeBgSvg: '#581C87',
    closeColor: '#E9D5FF',
  },
  {
    id: 'frosted_light',
    num: 6,
    name: 'Frosted Light',
    shortTag: 'Clean Bright',
    bgCss: 'rgba(255,255,255,0.94)',
    bgSvg: '#F8FAFC',
    borderCss: 'rgba(15,23,42,0.16)',
    borderSvg: '#CBD5E1',
    textColor: '#0F172A',
    accent1: '#2563EB',
    accent2: '#0EA5E9',
    closeBgCss: 'rgba(15,23,42,0.1)',
    closeBgSvg: '#E2E8F0',
    closeColor: '#334155',
  },
];

export function resolveAdPreset(preset?: BrandAdPreset): AdPresetSpec {
  return AD_BANNER_PRESETS.find((p) => p.id === preset) || AD_BANNER_PRESETS[0];
}

export function resolveCornerRadiusPx(corner?: BrandAdCorner): number {
  if (corner === 'rounded') return 14;
  if (corner === 'soft') return 8;
  return 999;
}

export function describeCornerLabel(corner?: BrandAdCorner): string {
  if (corner === 'rounded') return 'Rounded (14px)';
  if (corner === 'soft') return 'Soft Box (8px)';
  return 'Pill (Full Round)';
}

export function describePositionLabel(pos?: BrandAdPosition): string {
  return pos === 'bottom-left' ? 'Bottom-Left' : 'Bottom-Right';
}

export function describeAdStyleLabel(style?: BrandAdStyle): string {
  if (style === 'mini_logo') return 'Mini Logo / DV Icon';
  if (style === 'wide') return 'Wide Chip';
  if (style === 'banner') return 'Bottom Banner';
  return 'Corner Pill';
}

export function resolveAdMonogram(logoText?: string, fallbackLabel?: string): string {
  const custom = (logoText || '').replace(/[<>&"'\\\s]+/g, '').trim();
  if (custom) {
    return Array.from(custom).slice(0, 3).join('').toUpperCase();
  }
  const cleanLabel = (fallbackLabel || 'DV').replace(/[<>&"'\\]+/g, '').trim();
  if (!cleanLabel) return 'DV';
  const words = cleanLabel.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase();
  }
  return Array.from(words[0]).slice(0, 2).join('').toUpperCase() || 'DV';
}

export function compressAdLogoPngDataUrl(bytes: Buffer): string {
  const isJpg = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8;
  const isPng =
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47;
  if (!isJpg && !isPng) {
    throw new Error('Please upload a PNG or JPEG image for the Ad Logo.');
  }
  const mime = isJpg ? 'image/jpeg' : 'image/png';
  const rawDataUri = `data:${mime};base64,${bytes.toString('base64')}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><image href="${rawDataUri}" x="0" y="0" width="96" height="96" preserveAspectRatio="xMidYMid slice"/></svg>`;
  const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: 96 } });
  const pngOut = Buffer.from(resvg.render().asPng());
  return `data:image/png;base64,${pngOut.toString('base64')}`;
}

const GALLERY_ASSET_PATH = path.resolve(
  process.cwd(),
  'server',
  'assets',
  'ad_banner_designer_gallery.png'
);

let cachedGalleryPng: Buffer | null = null;

export function buildDesignerGalleryPng(): Buffer {
  const fontStack =
    'Noto Sans, Noto Sans Display, Noto Sans Bengali, DejaVu Sans, Liberation Sans, sans-serif';
  const W = 1380;
  const H = 980;

  const cols = 3;
  const cardW = 408;
  const cardH = 392;
  const gapX = 28;
  const gapY = 28;
  const startX = Math.round((W - (cols * cardW + (cols - 1) * gapX)) / 2);
  const startY = 128;

  const cardsSvg = AD_BANNER_PRESETS.map((preset, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cx = startX + col * (cardW + gapX);
    const cy = startY + row * (cardH + gapY);

    const mockX = cx + 22;
    const mockY = cy + 68;
    const mockW = cardW - 44;
    const mockH = 264;

    const pillW = 186;
    const pillH = 34;
    const pillRx = idx === 2 || idx === 4 ? 12 : 17;
    const isLeftSample = idx === 4;
    const pillX = isLeftSample ? mockX + 14 : mockX + mockW - pillW - 14;
    const pillY = mockY + mockH - pillH - 22;
    const iconGradId = `galIc_${idx}`;
    const clipId = `galClip_${idx}`;

    return `
      <g>
        <defs>
          <linearGradient id="${iconGradId}" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="${preset.accent1}"/>
            <stop offset="100%" stop-color="${preset.accent2}"/>
          </linearGradient>
          <clipPath id="${clipId}">
            <rect x="${mockX}" y="${mockY}" width="${mockW}" height="${mockH}" rx="20"/>
          </clipPath>
        </defs>

        <!-- Designer Card -->
        <rect x="${cx}" y="${cy}" width="${cardW}" height="${cardH}" rx="24" fill="#0D162B" stroke="#FFFFFF" stroke-opacity="0.12" stroke-width="1.5"/>

        <!-- Number Badge & Title -->
        <circle cx="${cx + 38}" cy="${cy + 36}" r="16" fill="url(#${iconGradId})"/>
        <text x="${cx + 38}" y="${cy + 41}" text-anchor="middle" font-family="${fontStack}" font-size="14" font-weight="800" fill="#04101E">#${preset.num}</text>
        <text x="${cx + 64}" y="${cy + 35}" font-family="${fontStack}" font-size="17" font-weight="800" fill="#F8FAFC">${preset.name}</text>
        <text x="${cx + 64}" y="${cy + 53}" font-family="${fontStack}" font-size="11.5" font-weight="600" fill="#94A3B8">${preset.shortTag} · Compact Corner</text>

        <!-- Miniature Phone Bottom Screen Mockup -->
        <rect x="${mockX}" y="${mockY}" width="${mockW}" height="${mockH}" rx="20" fill="#13213D" stroke="#334155" stroke-width="1.5"/>
        <g clip-path="url(#${clipId})">
          <!-- Simulated App UI Content Behind Corner Ad -->
          <rect x="${mockX}" y="${mockY}" width="${mockW}" height="44" fill="#0E172A"/>
          <rect x="${mockX + 16}" y="${mockY + 14}" width="110" height="14" rx="7" fill="#334155"/>
          <rect x="${mockX + mockW - 58}" y="${mockY + 12}" width="42" height="18" rx="9" fill="url(#${iconGradId})" fill-opacity="0.35"/>

          <rect x="${mockX + 16}" y="${mockY + 60}" width="${mockW - 32}" height="74" rx="14" fill="#1A2B4C" stroke="#FFFFFF" stroke-opacity="0.06"/>
          <rect x="${mockX + 30}" y="${mockY + 76}" width="146" height="12" rx="6" fill="#CBD5E1" fill-opacity="0.55"/>
          <rect x="${mockX + 30}" y="${mockY + 98}" width="210" height="8" rx="4" fill="#64748B" fill-opacity="0.5"/>
          <rect x="${mockX + 30}" y="${mockY + 112}" width="130" height="8" rx="4" fill="#64748B" fill-opacity="0.35"/>

          <rect x="${mockX + 16}" y="${mockY + 148}" width="${(mockW - 44) / 2}" height="58" rx="12" fill="#182745"/>
          <rect x="${mockX + 28 + (mockW - 44) / 2}" y="${mockY + 148}" width="${(mockW - 44) / 2}" height="58" rx="12" fill="#182745"/>

          <!-- Bottom App Bar Hint -->
          <rect x="${mockX + mockW / 2 - 42}" y="${mockY + mockH - 10}" width="84" height="3.5" rx="2" fill="#FFFFFF" fill-opacity="0.28"/>

          <!-- THE COMPACT CORNER AD BANNER -->
          <rect x="${pillX}" y="${pillY + 3}" width="${pillW}" height="${pillH}" rx="${pillRx}" fill="#000000" fill-opacity="0.46"/>
          <rect x="${pillX}" y="${pillY}" width="${pillW}" height="${pillH}" rx="${pillRx}" fill="${preset.bgSvg}" stroke="${preset.borderSvg}" stroke-width="1.5"/>
          <rect x="${pillX + 9}" y="${pillY + 7}" width="20" height="20" rx="6" fill="url(#${iconGradId})"/>
          <polygon points="${pillX + 20},${pillY + 10} ${pillX + 15.5},${pillY + 18} ${pillX + 19},${pillY + 18} ${pillX + 18},${pillY + 24} ${pillX + 23},${pillY + 16} ${pillX + 19.5},${pillY + 16}" fill="#FFFFFF"/>
          <text x="${pillX + 36}" y="${pillY + 21}" font-family="${fontStack}" font-size="11.5" font-weight="800" fill="${preset.textColor}">YOUR AD NAME</text>
          <circle cx="${pillX + pillW - 15}" cy="${pillY + 17}" r="8" fill="${preset.closeBgSvg}"/>
          <path d="M${pillX + pillW - 18},${pillY + 14} L${pillX + pillW - 12},${pillY + 20} M${pillX + pillW - 12},${pillY + 14} L${pillX + pillW - 18},${pillY + 20}" stroke="${preset.closeColor}" stroke-width="1.5" stroke-linecap="round"/>
        </g>

        <!-- Bottom Caption Hint -->
        <text x="${cx + 24}" y="${cy + 366}" font-family="${fontStack}" font-size="12" font-weight="700" fill="#94A3B8">Corner Badge · Radius: ${idx === 2 || idx === 4 ? 'Rounded' : 'Full Pill'}</text>
        <text x="${cx + cardW - 24}" y="${cy + 366}" text-anchor="end" font-family="${fontStack}" font-size="12" font-weight="800" fill="${preset.accent1}">TAP #${preset.num}</text>
      </g>
    `;
  });

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <defs>
      <linearGradient id="galBg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#050814"/>
        <stop offset="50%" stop-color="#0A1328"/>
        <stop offset="100%" stop-color="#050814"/>
      </linearGradient>
    </defs>
    <rect width="${W}" height="${H}" fill="url(#galBg)"/>
    <text x="${W / 2}" y="52" text-anchor="middle" font-family="${fontStack}" font-size="14" font-weight="800" letter-spacing="2.8" fill="#38BDF8">DESIGNER AD BANNER GALLERY</text>
    <text x="${W / 2}" y="90" text-anchor="middle" font-family="${fontStack}" font-size="26" font-weight="800" fill="#FFFFFF">Select Compact Corner Ad Design (#1 – #6)</text>
    ${cardsSvg.join('')}
    <text x="${W / 2}" y="${H - 22}" text-anchor="middle" font-family="${fontStack}" font-size="13" font-weight="700" fill="#64748B">ALL DESIGNS ARE ULTRA-COMPACT CORNER PILLS · LEFT OR RIGHT SIDE &amp; CORNER RADIUS CUSTOMIZABLE</text>
  </svg>`;

  const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: W } });
  return Buffer.from(resvg.render().asPng());
}

/**
 * Returns the saved Designer Ad Banner Showcase PNG.
 * Reads from disk/memory cache so it never has to re-generate on every click.
 */
export function getDesignerGalleryPngBuffer(): Buffer {
  if (cachedGalleryPng && cachedGalleryPng.length > 0) {
    return cachedGalleryPng;
  }
  try {
    if (fs.existsSync(GALLERY_ASSET_PATH)) {
      const existing = fs.readFileSync(GALLERY_ASSET_PATH);
      if (existing.length > 0) {
        cachedGalleryPng = existing;
        return cachedGalleryPng;
      }
    }
  } catch {
    // Regenerate below if unreadable
  }

  const generated = buildDesignerGalleryPng();
  cachedGalleryPng = generated;
  try {
    const dir = path.dirname(GALLERY_ASSET_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(GALLERY_ASSET_PATH, generated);
  } catch (err) {
    console.warn('[AdPresetStyles] Could not persist designer gallery cache:', err);
  }
  return cachedGalleryPng;
}
