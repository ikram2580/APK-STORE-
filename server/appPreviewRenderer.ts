import { Resvg } from '@resvg/resvg-js';
import {
  BrandAdCorner,
  BrandAdPosition,
  BrandAdPreset,
  BrandAdStyle,
  HtmlUiBlueprint,
  SiteAnalysisSummary,
} from './securityShield.ts';
import { resolveAdMonogram, resolveAdPreset } from './adPresetStyles.ts';

function escapeXml(value: string): string {
  return (value || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function truncateText(text: string, maxLen: number): string {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, Math.max(1, maxLen - 1)).trimEnd() + '…';
}

function wrapLines(text: string, maxCharsPerLine: number, maxLines: number): string[] {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const w of words) {
    const word = w.length > maxCharsPerLine ? w.slice(0, maxCharsPerLine - 1) + '…' : w;
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxCharsPerLine) {
      current += ' ' + word;
    } else {
      lines.push(current);
      if (lines.length >= maxLines) break;
      current = word;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length + 2) {
    const last = lines[maxLines - 1];
    if (!last.endsWith('…')) {
      lines[maxLines - 1] = last.slice(0, Math.max(1, maxCharsPerLine - 1)).trimEnd() + '…';
    }
  }
  return lines;
}

function normalizeHex(hex: string | undefined, fallback: string): string {
  const trimmed = (hex || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const r = trimmed[1];
    const g = trimmed[2];
    const b = trimmed[3];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return fallback;
}

function resolvePalette(summary: SiteAnalysisSummary): {
  primary: string;
  secondary: string;
  isDarkBg: boolean;
  appBg: string;
  surface: string;
  surfaceBorder: string;
  textMain: string;
  textMuted: string;
} {
  const bp = summary.uiBlueprint;
  const candidates = [bp?.primaryHex, summary.themeColor, ...(summary.detectedPalette || [])]
    .map((c) => normalizeHex(c, ''))
    .filter((c) => Boolean(c) && c.toLowerCase() !== '#ffffff' && c.toLowerCase() !== '#000000');

  const primary = candidates[0] || '#38BDF8';
  const secondary =
    normalizeHex(bp?.secondaryHex, '') ||
    candidates.find((c) => c.toLowerCase() !== primary.toLowerCase()) ||
    (primary.toLowerCase() === '#38bdf8' ? '#818CF8' : '#22D3EE');

  const isDarkBg = bp ? bp.isDarkBg : true;
  if (!isDarkBg) {
    return {
      primary,
      secondary,
      isDarkBg: false,
      appBg: normalizeHex(bp?.bgHex, '#F1F5F9'),
      surface: '#FFFFFF',
      surfaceBorder: '#CBD5E1',
      textMain: '#0F172A',
      textMuted: '#475569',
    };
  }

  return {
    primary,
    secondary,
    isDarkBg: true,
    appBg: normalizeHex(bp?.bgHex, '#091021'),
    surface: '#111A2E',
    surfaceBorder: '#24324D',
    textMain: '#F8FAFC',
    textMuted: '#94A3B8',
  };
}

function detectImageMime(bytes: Buffer): 'image/png' | 'image/jpeg' {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    return 'image/jpeg';
  }
  return 'image/png';
}

function layoutLabelFor(bp?: HtmlUiBlueprint): string {
  switch (bp?.layoutKind) {
    case 'game':
      return 'Interactive Game / Canvas';
    case 'form':
      return 'Form / Input Application';
    case 'commerce':
      return 'E-Commerce / Storefront';
    case 'dashboard':
      return 'Dashboard / Analytics';
    case 'media':
      return 'Media & Player Interface';
    default:
      return 'Responsive Web Interface';
  }
}

export interface AdBannerPreviewConfig {
  enabled: boolean;
  label: string;
  url: string;
  style: BrandAdStyle;
  preset?: BrandAdPreset;
  position?: BrandAdPosition;
  corner?: BrandAdCorner;
  logoText?: string;
  logoDataUrl?: string;
}

function renderAdBannerOverlaySvg(params: {
  x: number;
  y: number;
  w: number;
  h: number;
  adBanner?: AdBannerPreviewConfig;
  fontStack: string;
  uid: string;
}): string {
  const { x, y, w, h, adBanner, fontStack, uid } = params;
  if (!adBanner || !adBanner.enabled) return '';

  const presetSpec = resolveAdPreset(adBanner.preset);
  const safeAdLabel = escapeXml(truncateText(adBanner.label || 'VEXO STUDIO', 18));
  const adGradId = `adIconGrad_${uid}`;
  const miniClipId = `adMiniClip_${uid}`;
  const radius =
    adBanner.corner === 'rounded' ? 12 : adBanner.corner === 'soft' ? 7 : 17;
  const isLeft = adBanner.position === 'bottom-left';
  const monogram = escapeXml(resolveAdMonogram(adBanner.logoText, adBanner.label));
  const safeLogoUrl =
    adBanner.logoDataUrl && /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(adBanner.logoDataUrl)
      ? escapeXml(adBanner.logoDataUrl)
      : '';
  const hasCustomMark = Boolean(safeLogoUrl || (adBanner.logoText && adBanner.logoText.trim()));

  if (adBanner.style === 'mini_logo') {
    const bs = 40;
    const mRad = adBanner.corner === 'rounded' ? 13 : adBanner.corner === 'soft' ? 8 : 20;
    const bx = isLeft ? x + 16 : x + w - bs - 16;
    const by = y + h - 62;
    const mFontSize = monogram.length >= 3 ? 12 : monogram.length === 2 ? 15 : 18;

    return `
      <defs>
        <linearGradient id="${adGradId}" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="${presetSpec.accent1}"/>
          <stop offset="100%" stop-color="${presetSpec.accent2}"/>
        </linearGradient>
        <clipPath id="${miniClipId}">
          <rect x="${bx}" y="${by}" width="${bs}" height="${bs}" rx="${mRad}"/>
        </clipPath>
      </defs>
      <g>
        <rect x="${bx}" y="${by + 3}" width="${bs}" height="${bs}" rx="${mRad}" fill="#000000" fill-opacity="0.48"/>
        <rect x="${bx}" y="${by}" width="${bs}" height="${bs}" rx="${mRad}" fill="url(#${adGradId})"/>
        ${
          safeLogoUrl
            ? `<image href="${safeLogoUrl}" x="${bx}" y="${by}" width="${bs}" height="${bs}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${miniClipId})"/>`
            : `<text x="${bx + bs / 2}" y="${by + bs / 2 + mFontSize * 0.36}" text-anchor="middle" font-family="${fontStack}" font-size="${mFontSize}" font-weight="900" fill="#FFFFFF">${monogram}</text>`
        }
        <rect x="${bx}" y="${by}" width="${bs}" height="${bs}" rx="${mRad}" fill="none" stroke="${presetSpec.borderSvg}" stroke-width="1.4"/>
        <circle cx="${bx + bs - 2}" cy="${by + 2}" r="7.5" fill="${presetSpec.bgSvg}" stroke="${presetSpec.borderSvg}" stroke-width="1"/>
        <path d="M${bx + bs - 4.5},${by - 0.5} L${bx + bs + 0.5},${by + 4.5} M${bx + bs + 0.5},${by - 0.5} L${bx + bs - 4.5},${by + 4.5}" stroke="${presetSpec.textColor}" stroke-width="1.4" stroke-linecap="round"/>
      </g>`;
  }

  if (adBanner.style === 'banner') {
    const bx = x + 14;
    const bw = w - 28;
    const bh = 38;
    const by = y + h - 62;
    return `
      <defs>
        <linearGradient id="${adGradId}" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="${presetSpec.accent1}"/>
          <stop offset="100%" stop-color="${presetSpec.accent2}"/>
        </linearGradient>
        <clipPath id="${miniClipId}">
          <rect x="${bx + 12}" y="${by + 9}" width="20" height="20" rx="6"/>
        </clipPath>
      </defs>
      <g>
        <rect x="${bx}" y="${by + 3}" width="${bw}" height="${bh}" rx="${Math.min(radius, 16)}" fill="#000000" fill-opacity="0.45"/>
        <rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="${Math.min(radius, 16)}" fill="${presetSpec.bgSvg}" stroke="${presetSpec.borderSvg}" stroke-width="1.4"/>
        <rect x="${bx + 12}" y="${by + 9}" width="20" height="20" rx="6" fill="url(#${adGradId})"/>
        ${
          safeLogoUrl
            ? `<image href="${safeLogoUrl}" x="${bx + 12}" y="${by + 9}" width="20" height="20" preserveAspectRatio="xMidYMid slice" clip-path="url(#${miniClipId})"/>`
            : hasCustomMark
              ? `<text x="${bx + 22}" y="${by + 22.5}" text-anchor="middle" font-family="${fontStack}" font-size="8.5" font-weight="900" fill="#FFFFFF">${monogram}</text>`
              : `<polygon points="${bx + 23},${by + 12} ${bx + 18.5},${by + 20} ${bx + 22},${by + 20} ${bx + 21},${by + 26} ${bx + 26},${by + 18} ${bx + 22.5},${by + 18}" fill="#FFFFFF"/>`
        }
        <text x="${bx + 40}" y="${by + 23}" font-family="${fontStack}" font-size="12" font-weight="800" fill="${presetSpec.textColor}">${safeAdLabel}</text>
        <circle cx="${bx + bw - 17}" cy="${by + 19}" r="8.5" fill="${presetSpec.closeBgSvg}"/>
        <path d="M${bx + bw - 20},${by + 16} L${bx + bw - 14},${by + 22} M${bx + bw - 14},${by + 16} L${bx + bw - 20},${by + 22}" stroke="${presetSpec.closeColor}" stroke-width="1.5" stroke-linecap="round"/>
      </g>`;
  }

  // Ultra-compact one-side corner pill/card (default)
  const estLabelW = Math.min(130, Math.max(58, (adBanner.label || 'VEXO STUDIO').length * 6.5));
  const bw = Math.min(adBanner.style === 'wide' ? 210 : 182, Math.round(estLabelW + 66));
  const bh = 32;
  const bx = isLeft ? x + 14 : x + w - bw - 14;
  const by = y + h - 58;

  return `
    <defs>
      <linearGradient id="${adGradId}" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${presetSpec.accent1}"/>
        <stop offset="100%" stop-color="${presetSpec.accent2}"/>
      </linearGradient>
      <clipPath id="${miniClipId}">
        <rect x="${bx + 8}" y="${by + 7}" width="18" height="18" rx="5.5"/>
      </clipPath>
    </defs>
    <g>
      <rect x="${bx}" y="${by + 3}" width="${bw}" height="${bh}" rx="${radius}" fill="#000000" fill-opacity="0.45"/>
      <rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="${radius}" fill="${presetSpec.bgSvg}" stroke="${presetSpec.borderSvg}" stroke-width="1.4"/>
      <rect x="${bx + 8}" y="${by + 7}" width="18" height="18" rx="5.5" fill="url(#${adGradId})"/>
      ${
        safeLogoUrl
          ? `<image href="${safeLogoUrl}" x="${bx + 8}" y="${by + 7}" width="18" height="18" preserveAspectRatio="xMidYMid slice" clip-path="url(#${miniClipId})"/>`
          : hasCustomMark
            ? `<text x="${bx + 17}" y="${by + 19}" text-anchor="middle" font-family="${fontStack}" font-size="8" font-weight="900" fill="#FFFFFF">${monogram}</text>`
            : `<polygon points="${bx + 18},${by + 9.5} ${bx + 14},${by + 16.5} ${bx + 17.5},${by + 16.5} ${bx + 16.5},${by + 22.5} ${bx + 21},${by + 15.5} ${bx + 17.5},${by + 15.5}" fill="#FFFFFF"/>`
      }
      <text x="${bx + 32}" y="${by + 20}" font-family="${fontStack}" font-size="11" font-weight="800" fill="${presetSpec.textColor}">${safeAdLabel}</text>
      <circle cx="${bx + bw - 14}" cy="${by + 16}" r="7.5" fill="${presetSpec.closeBgSvg}"/>
      <path d="M${bx + bw - 16.8},${by + 13.2} L${bx + bw - 11.2},${by + 18.8} M${bx + bw - 11.2},${by + 13.2} L${bx + bw - 16.8},${by + 18.8}" stroke="${presetSpec.closeColor}" stroke-width="1.4" stroke-linecap="round"/>
    </g>`;
}

function renderInnerAppScreenSvg(params: {
  x: number;
  y: number;
  w: number;
  h: number;
  appName: string;
  filename: string;
  summary: SiteAnalysisSummary;
  websiteUrl?: string;
  websiteMode?: 'embed' | 'redirect';
  palette: ReturnType<typeof resolvePalette>;
  adBanner?: AdBannerPreviewConfig;
  uid: string;
}): string {
  const { x, y, w, h, appName, filename, summary, websiteUrl, palette, adBanner, uid } = params;
  const clipId = `screenClip_${uid}`;
  const heroGrad = `heroGrad_${uid}`;
  const bp = summary.uiBlueprint;

  const fontStack =
    'Noto Sans, Noto Sans Display, Noto Sans Bengali, DejaVu Sans, Liberation Sans, sans-serif';

  const topBarY = y + 34;
  const appBarY = y + 58;
  const navBarY = y + 114;
  const hasNav = Boolean(bp && bp.navItems.length > 0);
  const contentStartY = hasNav ? y + 152 : y + 118;

  const hostBadge = websiteUrl
    ? truncateText(websiteUrl.replace(/^https?:\/\//i, ''), 28)
    : truncateText(filename, 28);

  const primaryCta = truncateText(bp?.buttons[0] || 'Continue', 16);
  const secondaryCta = bp?.buttons[1] ? truncateText(bp.buttons[1], 14) : '';
  const headline = truncateText(bp?.heroHeadline || summary.headings[0] || summary.title || appName, 22);
  const subLines = wrapLines(
    bp?.heroSubtext ||
      summary.description ||
      summary.textExcerpt ||
      (websiteUrl ? `Live view of ${websiteUrl.replace(/^https?:\/\//i, '')}` : `Compiled from ${filename}`),
    35,
    2
  );

  // Header & optional nav bar matching extracted code theme
  const headerBarFill = palette.isDarkBg ? '#101B33' : '#FFFFFF';
  const cardFill = palette.isDarkBg ? '#121E38' : '#FFFFFF';
  const cardBorder = palette.isDarkBg ? 'rgba(255,255,255,0.09)' : '#CBD5E1';
  const softPillBg = palette.isDarkBg ? 'rgba(255,255,255,0.08)' : '#E2E8F0';
  const statusTextCol = palette.isDarkBg ? '#E2E8F0' : '#0F172A';

  const navRowSvg = hasNav
    ? bp!.navItems
        .slice(0, 4)
        .map((label, idx) => {
          const itemW = Math.floor((w - 44) / Math.min(4, bp!.navItems.length));
          const ix = x + 16 + idx * (itemW + 4);
          const isFirst = idx === 0;
          return `
            <rect x="${ix}" y="${navBarY}" width="${itemW}" height="26" rx="13" fill="${isFirst ? palette.primary : softPillBg}" fill-opacity="${isFirst ? '0.92' : '1'}"/>
            <text x="${ix + itemW / 2}" y="${navBarY + 17}" text-anchor="middle" font-family="${fontStack}" font-size="10.5" font-weight="700" fill="${isFirst ? '#FFFFFF' : palette.textMuted}">${escapeXml(truncateText(label, 10))}</text>
          `;
        })
        .join('')
    : '';

  // Render code-faithful layout body based on extracted HtmlUiBlueprint
  let bodyContentSvg = '';
  const layoutKind = bp?.layoutKind || 'content';

  if (layoutKind === 'game') {
    const stageH = 278;
    bodyContentSvg = `
      <!-- HUD Header -->
      <rect x="${x + 16}" y="${contentStartY}" width="${w - 32}" height="38" rx="12" fill="${cardFill}" stroke="${cardBorder}" stroke-width="1"/>
      <text x="${x + 30}" y="${contentStartY + 24}" font-family="${fontStack}" font-size="12" font-weight="800" fill="${palette.textMain}">${escapeXml(headline)}</text>
      <rect x="${x + w - 102}" y="${contentStartY + 8}" width="74" height="22" rx="11" fill="${palette.primary}" fill-opacity="0.22"/>
      <text x="${x + w - 65}" y="${contentStartY + 23}" text-anchor="middle" font-family="${fontStack}" font-size="10.5" font-weight="800" fill="${palette.primary}">LIVE 2D/3D</text>

      <!-- Game Canvas Viewport -->
      <rect x="${x + 16}" y="${contentStartY + 48}" width="${w - 32}" height="${stageH}" rx="20" fill="#060D1E" stroke="url(#${heroGrad})" stroke-width="1.8"/>
      <circle cx="${x + w / 2}" cy="${contentStartY + 165}" r="74" fill="${palette.primary}" fill-opacity="0.16"/>
      <circle cx="${x + w / 2}" cy="${contentStartY + 165}" r="42" fill="none" stroke="${palette.primary}" stroke-width="2.5" stroke-dasharray="10 6"/>
      <polygon points="${x + w / 2 - 12},${contentStartY + 145} ${x + w / 2 + 18},${contentStartY + 165} ${x + w / 2 - 12},${contentStartY + 185}" fill="${palette.secondary}"/>
      <text x="${x + w / 2}" y="${contentStartY + 266}" text-anchor="middle" font-family="${fontStack}" font-size="12" font-weight="700" fill="#CBD5E1">INTERACTIVE CANVAS STAGE</text>

      <!-- Real Control Buttons -->
      <rect x="${x + 16}" y="${contentStartY + 340}" width="${w - 32}" height="44" rx="14" fill="url(#${heroGrad})"/>
      <text x="${x + w / 2}" y="${contentStartY + 367}" text-anchor="middle" font-family="${fontStack}" font-size="13.5" font-weight="800" fill="#FFFFFF">${escapeXml(primaryCta)}</text>
    `;
  } else if (layoutKind === 'form') {
    const inputsList = (bp?.inputs.length ? bp.inputs : ['Email / Username', 'Input Value']).slice(0, 3);
    const formCardY = contentStartY;
    const inputsSvg = inputsList
      .map((lbl, idx) => {
        const iy = formCardY + 104 + idx * 66;
        return `
          <text x="${x + 32}" y="${iy}" font-family="${fontStack}" font-size="11" font-weight="700" fill="${palette.textMuted}">${escapeXml(truncateText(lbl, 28))}</text>
          <rect x="${x + 32}" y="${iy + 8}" width="${w - 64}" height="38" rx="11" fill="${palette.isDarkBg ? '#0B1325' : '#F8FAFC'}" stroke="${cardBorder}" stroke-width="1.2"/>
          <text x="${x + 44}" y="${iy + 31}" font-family="${fontStack}" font-size="11.5" fill="${palette.textMuted}" fill-opacity="0.7">Enter ${escapeXml(truncateText(lbl, 20))}…</text>
        `;
      })
      .join('');
    const btnY = formCardY + 114 + inputsList.length * 66;
    bodyContentSvg = `
      <rect x="${x + 16}" y="${formCardY}" width="${w - 32}" height="${Math.min(h - 210, 185 + inputsList.length * 66)}" rx="22" fill="${cardFill}" stroke="${cardBorder}" stroke-width="1.2"/>
      <text x="${x + 32}" y="${formCardY + 38}" font-family="${fontStack}" font-size="18" font-weight="800" fill="${palette.textMain}">${escapeXml(headline)}</text>
      ${subLines
        .map(
          (ln, i) =>
            `<text x="${x + 32}" y="${formCardY + 62 + i * 16}" font-family="${fontStack}" font-size="11.5" fill="${palette.textMuted}">${escapeXml(ln)}</text>`
        )
        .join('')}
      ${inputsSvg}
      <rect x="${x + 32}" y="${btnY}" width="${w - 64}" height="42" rx="13" fill="url(#${heroGrad})"/>
      <text x="${x + w / 2}" y="${btnY + 26}" text-anchor="middle" font-family="${fontStack}" font-size="13" font-weight="800" fill="#FFFFFF">${escapeXml(primaryCta)}</text>
    `;
  } else {
    // Commerce / Dashboard / Media / Content rendered with real extracted Hero + real Cards
    const heroH = 160;
    const cardsList = (bp?.cards && bp.cards.length > 0
      ? bp.cards
      : [
          { title: summary.headings[1] || 'Main Section', subtitle: summary.detectedFeatures[0] || 'Core module active' },
          { title: summary.headings[2] || 'Quick Actions', subtitle: summary.detectedFeatures[1] || 'Interactive view ready' },
          { title: summary.headings[3] || 'Details', subtitle: 'Responsive Android WebView' },
        ]
    ).slice(0, 3);
    const cardsY = contentStartY + heroH + 16;

    const btnW = secondaryCta ? 136 : w - 64;
    const secBtnX = x + 32 + btnW + 10;

    bodyContentSvg = `
      <!-- Hero Card Matching App Theme -->
      <rect x="${x + 16}" y="${contentStartY}" width="${w - 32}" height="${heroH}" rx="20" fill="${cardFill}" stroke="${palette.primary}" stroke-opacity="0.45" stroke-width="1.3"/>
      <rect x="${x + 30}" y="${contentStartY + 14}" width="112" height="20" rx="10" fill="${palette.primary}" fill-opacity="0.16"/>
      <text x="${x + 86}" y="${contentStartY + 28}" text-anchor="middle" font-family="${fontStack}" font-size="9.5" font-weight="800" fill="${palette.primary}">${escapeXml(layoutKind.toUpperCase())} VIEW</text>
      <text x="${x + 30}" y="${contentStartY + 58}" font-family="${fontStack}" font-size="18.5" font-weight="800" fill="${palette.textMain}">${escapeXml(headline)}</text>
      ${subLines
        .map(
          (ln, idx) =>
            `<text x="${x + 30}" y="${contentStartY + 82 + idx * 16}" font-family="${fontStack}" font-size="11.5" fill="${palette.textMuted}">${escapeXml(ln)}</text>`
        )
        .join('')}
      <rect x="${x + 30}" y="${contentStartY + 114}" width="${btnW}" height="32" rx="11" fill="url(#${heroGrad})"/>
      <text x="${x + 30 + btnW / 2}" y="${contentStartY + 134}" text-anchor="middle" font-family="${fontStack}" font-size="11.5" font-weight="800" fill="#FFFFFF">${escapeXml(primaryCta)}</text>
      ${
        secondaryCta
          ? `<rect x="${secBtnX}" y="${contentStartY + 114}" width="${w - 64 - btnW - 10}" height="32" rx="11" fill="${softPillBg}"/><text x="${secBtnX + (w - 64 - btnW - 10) / 2}" y="${contentStartY + 134}" text-anchor="middle" font-family="${fontStack}" font-size="11" font-weight="700" fill="${palette.textMain}">${escapeXml(secondaryCta)}</text>`
          : ''
      }

      <!-- Extracted Content / Section Cards -->
      ${cardsList
        .map((card, idx) => {
          const cy = cardsY + idx * 68;
          return `
            <rect x="${x + 16}" y="${cy}" width="${w - 32}" height="58" rx="15" fill="${cardFill}" stroke="${cardBorder}" stroke-width="1"/>
            <rect x="${x + 28}" y="${cy + 13}" width="32" height="32" rx="9" fill="${palette.primary}" fill-opacity="0.16"/>
            <text x="${x + 44}" y="${cy + 34}" text-anchor="middle" font-family="${fontStack}" font-size="12" font-weight="800" fill="${palette.primary}">0${idx + 1}</text>
            <text x="${x + 70}" y="${cy + 26}" font-family="${fontStack}" font-size="13" font-weight="700" fill="${palette.textMain}">${escapeXml(truncateText(card.title, 22))}</text>
            <text x="${x + 70}" y="${cy + 43}" font-family="${fontStack}" font-size="10.5" fill="${palette.textMuted}">${escapeXml(truncateText(card.subtitle, 30))}</text>
            ${
              card.badge
                ? `<rect x="${x + w - 88}" y="${cy + 18}" width="62" height="22" rx="8" fill="${palette.primary}" fill-opacity="0.18"/><text x="${x + w - 57}" y="${cy + 33}" text-anchor="middle" font-family="${fontStack}" font-size="10.5" font-weight="800" fill="${palette.primary}">${escapeXml(truncateText(card.badge, 10))}</text>`
                : `<path d="M${x + w - 36},${cy + 24} L${x + w - 30},${cy + 29} L${x + w - 36},${cy + 34}" fill="none" stroke="${palette.textMuted}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
            }
          `;
        })
        .join('')}
    `;
  }

  const adOverlaySvg = renderAdBannerOverlaySvg({ x, y, w, h, adBanner, fontStack, uid });

  return `
    <defs>
      <clipPath id="${clipId}">
        <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="34"/>
      </clipPath>
      <linearGradient id="${heroGrad}" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${palette.primary}"/>
        <stop offset="100%" stop-color="${palette.secondary}"/>
      </linearGradient>
    </defs>

    <g clip-path="url(#${clipId})">
      <!-- Real Coded Theme Background -->
      <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${palette.appBg}"/>
      <circle cx="${x + w - 36}" cy="${y + 100}" r="130" fill="${palette.primary}" fill-opacity="${palette.isDarkBg ? '0.12' : '0.07'}"/>
      <circle cx="${x + 36}" cy="${y + h - 110}" r="120" fill="${palette.secondary}" fill-opacity="${palette.isDarkBg ? '0.10' : '0.06'}"/>

      <!-- Android Status Bar -->
      <text x="${x + 26}" y="${topBarY}" font-family="${fontStack}" font-size="12" font-weight="700" fill="${statusTextCol}">12:45</text>
      <circle cx="${x + w / 2}" cy="${topBarY - 4}" r="7.5" fill="#020617" stroke="#334155" stroke-width="1.4"/>
      <text x="${x + w - 82}" y="${topBarY}" font-family="${fontStack}" font-size="11" font-weight="700" fill="${palette.textMuted}">5G</text>
      <rect x="${x + w - 54}" y="${topBarY - 10}" width="22" height="11" rx="3" fill="none" stroke="${statusTextCol}" stroke-width="1.4"/>
      <rect x="${x + w - 51.5}" y="${topBarY - 7.5}" width="15" height="6" rx="1.5" fill="#22C55E"/>

      <!-- App Header Bar -->
      <rect x="${x + 14}" y="${appBarY}" width="${w - 28}" height="46" rx="15" fill="${headerBarFill}" stroke="${cardBorder}" stroke-width="1"/>
      <circle cx="${x + 36}" cy="${appBarY + 23}" r="11" fill="url(#${heroGrad})"/>
      <text x="${x + 36}" y="${appBarY + 27}" text-anchor="middle" font-family="${fontStack}" font-size="11" font-weight="800" fill="#FFFFFF">${escapeXml((appName || 'A').trim().charAt(0).toUpperCase() || 'A')}</text>
      <text x="${x + 56}" y="${appBarY + 20}" font-family="${fontStack}" font-size="13" font-weight="700" fill="${palette.textMain}">${escapeXml(truncateText(appName, 19))}</text>
      <text x="${x + 56}" y="${appBarY + 35}" font-family="${fontStack}" font-size="10" fill="${palette.textMuted}">${escapeXml(hostBadge)}</text>
      <rect x="${x + w - 78}" y="${appBarY + 12}" width="52" height="20" rx="10" fill="${palette.primary}" fill-opacity="0.16"/>
      <text x="${x + w - 52}" y="${appBarY + 25.5}" text-anchor="middle" font-family="${fontStack}" font-size="9.5" font-weight="800" fill="${palette.primary}">${websiteUrl ? 'WEB' : 'APP'}</text>

      <!-- Real Parsed Navigation Tabs -->
      ${navRowSvg}

      <!-- Real Code-Driven App UI Body -->
      ${bodyContentSvg}

      <!-- Real Corner / Selected Ad Banner Preview -->
      ${adOverlaySvg}

      <!-- Android Navigation Handle -->
      <rect x="${x + w / 2 - 46}" y="${y + h - 13}" width="92" height="4" rx="2" fill="${palette.isDarkBg ? '#FFFFFF' : '#0F172A'}" fill-opacity="0.38"/>
    </g>
  `;
}

function renderPhoneFrameOuter(x: number, y: number, w: number, h: number): string {
  return `
    <rect x="${x - 8}" y="${y - 6}" width="${w + 16}" height="${h + 18}" rx="46" fill="#000000" fill-opacity="0.55"/>
    <rect x="${x - 6}" y="${y - 6}" width="${w + 12}" height="${h + 12}" rx="42" fill="#1E293B" stroke="#475569" stroke-opacity="0.7" stroke-width="2"/>
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="34" fill="#060B16"/>
  `;
}

/**
 * Generates a studio preview PNG immediately after uploading a file or website link
 * showing how the uploaded code actually renders inside on an Android device.
 */
export function renderInsideAppPreviewPng(params: {
  appName: string;
  filename: string;
  summary: SiteAnalysisSummary;
  websiteUrl?: string;
  websiteMode?: 'embed' | 'redirect';
}): Buffer {
  const { appName, filename, summary, websiteUrl, websiteMode } = params;
  const palette = resolvePalette(summary);
  const bp = summary.uiBlueprint;
  const uid = `in_${Math.floor(Math.random() * 100_000)}`;
  const fontStack =
    'Noto Sans, Noto Sans Display, Noto Sans Bengali, DejaVu Sans, Liberation Sans, sans-serif';

  const W = 1200;
  const H = 900;
  const phoneW = 356;
  const phoneH = 688;
  const phoneX = 96;
  const phoneY = 108;

  const detectedList =
    summary.detectedFeatures.length > 0
      ? summary.detectedFeatures.slice(0, 4)
      : [layoutLabelFor(bp), 'Responsive Android WebView'];
  const sourceLabel = websiteUrl
    ? websiteMode === 'redirect'
      ? 'Website (Direct Launch)'
      : 'Website (Embedded)'
    : filename.toLowerCase().endsWith('.zip')
      ? `ZIP Bundle (${summary.fileCount} files)`
      : 'Standalone HTML App';

  const themeBadgeText = `${palette.isDarkBg ? 'Dark UI' : 'Light UI'} · ${palette.primary.toUpperCase()}`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <defs>
      <linearGradient id="bg_${uid}" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#050814"/>
        <stop offset="55%" stop-color="#0B1328"/>
        <stop offset="100%" stop-color="#060B19"/>
      </linearGradient>
      <radialGradient id="glow1_${uid}" cx="30%" cy="35%" r="55%">
        <stop offset="0%" stop-color="${palette.primary}" stop-opacity="0.24"/>
        <stop offset="100%" stop-color="${palette.primary}" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="glow2_${uid}" cx="82%" cy="75%" r="50%">
        <stop offset="0%" stop-color="${palette.secondary}" stop-opacity="0.22"/>
        <stop offset="100%" stop-color="${palette.secondary}" stop-opacity="0"/>
      </radialGradient>
    </defs>

    <rect width="${W}" height="${H}" fill="url(#bg_${uid})"/>
    <rect width="${W}" height="${H}" fill="url(#glow1_${uid})"/>
    <rect width="${W}" height="${H}" fill="url(#glow2_${uid})"/>

    <text x="96" y="64" font-family="${fontStack}" font-size="14" font-weight="800" letter-spacing="2.4" fill="${palette.primary}">CODE-PARSED IN-APP PREVIEW</text>
    <text x="${W - 72}" y="64" text-anchor="end" font-family="${fontStack}" font-size="13" font-weight="700" fill="#64748B">REAL UI &amp; THEME SIMULATION</text>

    ${renderPhoneFrameOuter(phoneX, phoneY, phoneW, phoneH)}
    ${renderInnerAppScreenSvg({
      x: phoneX,
      y: phoneY,
      w: phoneW,
      h: phoneH,
      appName,
      filename,
      summary,
      websiteUrl,
      websiteMode,
      palette,
      uid,
    })}

    <g>
      <rect x="518" y="132" width="608" height="638" rx="28" fill="#0D162B" fill-opacity="0.88" stroke="#FFFFFF" stroke-opacity="0.11" stroke-width="1.5"/>
      <text x="558" y="186" font-family="${fontStack}" font-size="13" font-weight="800" letter-spacing="1.8" fill="${palette.secondary}">DETECTED UI ARCHITECTURE</text>
      <text x="558" y="230" font-family="${fontStack}" font-size="34" font-weight="800" fill="#FFFFFF">${escapeXml(truncateText(appName, 24))}</text>
      <text x="558" y="262" font-family="${fontStack}" font-size="15" fill="#94A3B8">${escapeXml(truncateText(summary.title || layoutLabelFor(bp), 44))}</text>

      <line x1="558" y1="292" x2="1086" y2="292" stroke="#FFFFFF" stroke-opacity="0.09" stroke-width="1"/>

      <rect x="558" y="318" width="528" height="82" rx="16" fill="#121E38" stroke="#FFFFFF" stroke-opacity="0.08" stroke-width="1"/>
      <text x="580" y="348" font-family="${fontStack}" font-size="12" font-weight="700" fill="#64748B">PARSED LAYOUT &amp; SOURCE</text>
      <text x="580" y="378" font-family="${fontStack}" font-size="16" font-weight="700" fill="#E2E8F0">${escapeXml(layoutLabelFor(bp))} · ${escapeXml(truncateText(websiteUrl || filename, 24))}</text>

      <rect x="558" y="418" width="254" height="82" rx="16" fill="#121E38" stroke="#FFFFFF" stroke-opacity="0.08" stroke-width="1"/>
      <text x="580" y="448" font-family="${fontStack}" font-size="12" font-weight="700" fill="#64748B">PACKAGE TYPE</text>
      <text x="580" y="478" font-family="${fontStack}" font-size="15.5" font-weight="700" fill="#38BDF8">${escapeXml(truncateText(sourceLabel, 24))}</text>

      <rect x="832" y="418" width="254" height="82" rx="16" fill="#121E38" stroke="#FFFFFF" stroke-opacity="0.08" stroke-width="1"/>
      <text x="854" y="448" font-family="${fontStack}" font-size="12" font-weight="700" fill="#64748B">DETECTED THEME</text>
      <circle cx="868" cy="472" r="10" fill="${palette.primary}"/>
      <circle cx="894" cy="472" r="10" fill="${palette.appBg}" stroke="#94A3B8" stroke-width="1"/>
      <text x="916" y="477" font-family="${fontStack}" font-size="14" font-weight="700" fill="#F8FAFC">${escapeXml(themeBadgeText)}</text>

      <text x="558" y="544" font-family="${fontStack}" font-size="12.5" font-weight="800" letter-spacing="1.4" fill="#64748B">EXTRACTED UI &amp; CODE MODULES</text>
      ${detectedList
        .map((feat, idx) => {
          const rowY = 564 + idx * 46;
          return `
            <rect x="558" y="${rowY}" width="528" height="36" rx="10" fill="#0F1A31" stroke="${palette.primary}" stroke-opacity="0.22" stroke-width="1"/>
            <circle cx="578" cy="${rowY + 18}" r="4.5" fill="${palette.primary}"/>
            <text x="594" y="${rowY + 23}" font-family="${fontStack}" font-size="14" font-weight="600" fill="#E2E8F0">${escapeXml(truncateText(feat, 46))}</text>
          `;
        })
        .join('')}
    </g>
  </svg>`;

  const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: 1200 } });
  return Buffer.from(resvg.render().asPng());
}

function renderCleanVectorGlyph(kind: string, cx: number, cy: number): string {
  switch (kind) {
    case 'Photos':
      return `<circle cx="${cx}" cy="${cy}" r="11" fill="none" stroke="#FFF" stroke-width="2.2"/><circle cx="${cx}" cy="${cy}" r="4" fill="#FFF"/>`;
    case 'Browser':
      return `<circle cx="${cx}" cy="${cy}" r="11" fill="none" stroke="#FFF" stroke-width="2"/><ellipse cx="${cx}" cy="${cy}" rx="5" ry="11" fill="none" stroke="#FFF" stroke-width="1.6"/>`;
    case 'Files':
      return `<rect x="${cx - 11}" y="${cy - 8}" width="22" height="16" rx="3" fill="none" stroke="#FFF" stroke-width="2"/><line x1="${cx - 7}" y1="${cy}" x2="${cx + 7}" y2="${cy}" stroke="#FFF" stroke-width="1.8"/>`;
    case 'Notes':
      return `<rect x="${cx - 9}" y="${cy - 10}" width="18" height="20" rx="3" fill="none" stroke="#FFF" stroke-width="2"/><line x1="${cx - 5}" y1="${cy - 3}" x2="${cx + 5}" y2="${cy - 3}" stroke="#FFF" stroke-width="1.8"/><line x1="${cx - 5}" y1="${cy + 3}" x2="${cx + 3}" y2="${cy + 3}" stroke="#FFF" stroke-width="1.8"/>`;
    case 'Camera':
      return `<rect x="${cx - 12}" y="${cy - 8}" width="24" height="17" rx="4" fill="none" stroke="#FFF" stroke-width="2"/><circle cx="${cx}" cy="${cy + 0.5}" r="4.5" fill="#FFF"/>`;
    case 'Music':
      return `<circle cx="${cx - 5}" cy="${cy + 6}" r="4" fill="#FFF"/><circle cx="${cx + 6}" cy="${cy + 4}" r="4" fill="#FFF"/><path d="M${cx - 1},${cy + 6} L${cx - 1},${cy - 8} L${cx + 10},${cy - 10} L${cx + 10},${cy + 4}" fill="none" stroke="#FFF" stroke-width="2.2" stroke-linejoin="round"/>`;
    case 'Wallet':
      return `<rect x="${cx - 11}" y="${cy - 8}" width="22" height="16" rx="3.5" fill="none" stroke="#FFF" stroke-width="2"/><circle cx="${cx + 5}" cy="${cy}" r="2.2" fill="#FFF"/>`;
    case 'Clock':
      return `<circle cx="${cx}" cy="${cy}" r="11" fill="none" stroke="#FFF" stroke-width="2"/><path d="M${cx},${cy - 6} L${cx},${cy} L${cx + 5},${cy + 3}" fill="none" stroke="#FFF" stroke-width="2" stroke-linecap="round"/>`;
    case 'Calendar':
      return `<rect x="${cx - 10}" y="${cy - 9}" width="20" height="18" rx="3" fill="none" stroke="#FFF" stroke-width="2"/><line x1="${cx - 10}" y1="${cy - 3}" x2="${cx + 10}" y2="${cy - 3}" stroke="#FFF" stroke-width="1.8"/>`;
    case 'Store':
      return `<polygon points="${cx - 6},${cy - 8} ${cx + 9},${cy} ${cx - 6},${cy + 8}" fill="#FFF"/>`;
    default:
      return `<circle cx="${cx}" cy="${cy}" r="9" fill="none" stroke="#FFF" stroke-width="2.4"/><circle cx="${cx}" cy="${cy}" r="3.2" fill="#FFF"/>`;
  }
}

/**
 * Generates a dual mockup PNG right after logo confirmation showing:
 * Left phone: Android Home Screen with the user's confirmed App Icon & App Name
 * Right phone: Code-accurate Inside-App screen with the exact compact corner Ad Banner
 */
export function renderLaunchPreviewPng(params: {
  appName: string;
  filename: string;
  iconBytes: Buffer;
  summary: SiteAnalysisSummary;
  websiteUrl?: string;
  websiteMode?: 'embed' | 'redirect';
  adBanner?: AdBannerPreviewConfig;
}): Buffer {
  const { appName, filename, iconBytes, summary, websiteUrl, websiteMode, adBanner } = params;
  const palette = resolvePalette(summary);
  const uid = `ln_${Math.floor(Math.random() * 100_000)}`;
  const fontStack =
    'Noto Sans, Noto Sans Display, Noto Sans Bengali, DejaVu Sans, Liberation Sans, sans-serif';

  const mime = detectImageMime(iconBytes);
  const iconDataUri = `data:${mime};base64,${iconBytes.toString('base64')}`;

  const W = 1440;
  const H = 980;
  const phoneW = 368;
  const phoneH = 716;
  const leftX = 196;
  const rightX = 876;
  const phoneY = 152;

  const homeApps: Array<{ name: string; color1: string; color2: string; isUser?: boolean }> = [
    { name: 'Photos', color1: '#F59E0B', color2: '#EF4444' },
    { name: 'Browser', color1: '#3B82F6', color2: '#06B6D4' },
    { name: 'Files', color1: '#10B981', color2: '#059669' },
    { name: 'Notes', color1: '#FBBF24', color2: '#D97706' },
    { name: 'Camera', color1: '#64748B', color2: '#334155' },
    { name: appName, color1: palette.primary, color2: palette.secondary, isUser: true },
    { name: 'Music', color1: '#EC4899', color2: '#8B5CF6' },
    { name: 'Wallet', color1: '#14B8A6', color2: '#0F766E' },
    { name: 'Clock', color1: '#6366F1', color2: '#4338CA' },
    { name: 'Calendar', color1: '#38BDF8', color2: '#2563EB' },
    { name: 'Store', color1: '#22C55E', color2: '#0EA5E9' },
    { name: 'Settings', color1: '#475569', color2: '#1E293B' },
  ];

  const homeClipId = `homeClip_${uid}`;
  const iconClipId = `iconClip_${uid}`;
  const wallGrad = `wallGrad_${uid}`;

  const cols = 4;
  const cellW = 78;
  const gridStartX = leftX + 28;
  const gridStartY = phoneY + 150;
  const rowGap = 112;

  const homeIconsSvg = homeApps
    .map((item, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const ix = gridStartX + col * cellW;
      const iy = gridStartY + row * rowGap;
      const box = 62;
      const cx = ix + box / 2;
      const cy = iy + box / 2;

      if (item.isUser) {
        return `
          <g>
            <rect x="${ix - 7}" y="${iy - 7}" width="${box + 14}" height="${box + 14}" rx="20" fill="${palette.primary}" fill-opacity="0.28"/>
            <rect x="${ix - 4}" y="${iy - 4}" width="${box + 8}" height="${box + 8}" rx="18" fill="none" stroke="#FFFFFF" stroke-opacity="0.75" stroke-width="1.6"/>
            <clipPath id="${iconClipId}">
              <rect x="${ix}" y="${iy}" width="${box}" height="${box}" rx="15"/>
            </clipPath>
            <image href="${iconDataUri}" x="${ix}" y="${iy}" width="${box}" height="${box}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${iconClipId})"/>
            <text x="${cx}" y="${iy + box + 19}" text-anchor="middle" font-family="${fontStack}" font-size="11.5" font-weight="800" fill="#FFFFFF">${escapeXml(truncateText(appName, 11))}</text>
          </g>`;
      }

      const gId = `appG_${uid}_${idx}`;
      return `
        <g opacity="0.86">
          <defs>
            <linearGradient id="${gId}" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stop-color="${item.color1}" stop-opacity="0.88"/>
              <stop offset="100%" stop-color="${item.color2}" stop-opacity="0.88"/>
            </linearGradient>
          </defs>
          <rect x="${ix}" y="${iy}" width="${box}" height="${box}" rx="16" fill="url(#${gId})"/>
          ${renderCleanVectorGlyph(item.name, cx, cy)}
          <text x="${cx}" y="${iy + box + 18}" text-anchor="middle" font-family="${fontStack}" font-size="10.5" font-weight="500" fill="#CBD5E1">${escapeXml(item.name)}</text>
        </g>`;
    })
    .join('');

  const dockKinds = ['Files', 'Notes', 'Browser', 'Camera'];

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <defs>
      <linearGradient id="studioBg_${uid}" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#050814"/>
        <stop offset="50%" stop-color="#0A1224"/>
        <stop offset="100%" stop-color="#050915"/>
      </linearGradient>
      <linearGradient id="${wallGrad}" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#0D1935"/>
        <stop offset="50%" stop-color="#111C38"/>
        <stop offset="100%" stop-color="#090F22"/>
      </linearGradient>
      <clipPath id="${homeClipId}">
        <rect x="${leftX}" y="${phoneY}" width="${phoneW}" height="${phoneH}" rx="34"/>
      </clipPath>
    </defs>

    <rect width="${W}" height="${H}" fill="url(#studioBg_${uid})"/>
    <circle cx="380" cy="480" r="340" fill="${palette.primary}" fill-opacity="0.14"/>
    <circle cx="1060" cy="520" r="340" fill="${palette.secondary}" fill-opacity="0.14"/>

    <text x="${W / 2}" y="58" text-anchor="middle" font-family="${fontStack}" font-size="14" font-weight="800" letter-spacing="3" fill="${palette.primary}">DEVICE &amp; LAUNCH PREVIEW</text>
    <text x="${W / 2}" y="94" text-anchor="middle" font-family="${fontStack}" font-size="28" font-weight="800" fill="#FFFFFF">${escapeXml(truncateText(appName, 32))}</text>

    <text x="${leftX + phoneW / 2}" y="132" text-anchor="middle" font-family="${fontStack}" font-size="14" font-weight="800" letter-spacing="1.6" fill="#94A3B8">HOME SCREEN LAUNCHER</text>
    <text x="${rightX + phoneW / 2}" y="132" text-anchor="middle" font-family="${fontStack}" font-size="14" font-weight="800" letter-spacing="1.6" fill="#94A3B8">INSIDE RUNNING APP + CORNER AD</text>

    ${renderPhoneFrameOuter(leftX, phoneY, phoneW, phoneH)}
    <g clip-path="url(#${homeClipId})">
      <rect x="${leftX}" y="${phoneY}" width="${phoneW}" height="${phoneH}" fill="url(#${wallGrad})"/>
      <circle cx="${leftX + phoneW * 0.78}" cy="${phoneY + 210}" r="165" fill="${palette.primary}" fill-opacity="0.22"/>
      <circle cx="${leftX + phoneW * 0.25}" cy="${phoneY + 480}" r="185" fill="${palette.secondary}" fill-opacity="0.20"/>

      <text x="${leftX + 26}" y="${phoneY + 36}" font-family="${fontStack}" font-size="12.5" font-weight="700" fill="#F8FAFC">12:45</text>
      <circle cx="${leftX + phoneW / 2}" cy="${phoneY + 32}" r="7.5" fill="#020617" stroke="#1E293B" stroke-width="1.5"/>
      <text x="${leftX + phoneW - 82}" y="${phoneY + 36}" font-family="${fontStack}" font-size="11" font-weight="700" fill="#E2E8F0">5G</text>
      <rect x="${leftX + phoneW - 54}" y="${phoneY + 26}" width="22" height="11" rx="3" fill="none" stroke="#E2E8F0" stroke-width="1.4"/>
      <rect x="${leftX + phoneW - 51.5}" y="${phoneY + 28.5}" width="16" height="6" rx="1.5" fill="#4ADE80"/>

      <text x="${leftX + 28}" y="${phoneY + 78}" font-family="${fontStack}" font-size="15" font-weight="700" fill="#F1F5F9">Android Home</text>
      <rect x="${leftX + 24}" y="${phoneY + 94}" width="${phoneW - 48}" height="36" rx="18" fill="#FFFFFF" fill-opacity="0.11" stroke="#FFFFFF" stroke-opacity="0.16" stroke-width="1"/>
      <text x="${leftX + 44}" y="${phoneY + 116}" font-family="${fontStack}" font-size="12" fill="#CBD5E1">Search apps &amp; studio builds…</text>

      ${homeIconsSvg}

      <rect x="${leftX + 20}" y="${phoneY + phoneH - 94}" width="${phoneW - 40}" height="68" rx="24" fill="#091021" fill-opacity="0.65" stroke="#FFFFFF" stroke-opacity="0.12" stroke-width="1"/>
      ${dockKinds
        .map((kind, idx) => {
          const dx = leftX + 44 + idx * 78;
          const dy = phoneY + phoneH - 80;
          return `
            <rect x="${dx}" y="${dy}" width="44" height="40" rx="13" fill="#FFFFFF" fill-opacity="0.12"/>
            ${renderCleanVectorGlyph(kind, dx + 22, dy + 20)}
          `;
        })
        .join('')}
      <rect x="${leftX + phoneW / 2 - 48}" y="${phoneY + phoneH - 14}" width="96" height="4" rx="2" fill="#FFFFFF" fill-opacity="0.42"/>
    </g>

    ${renderPhoneFrameOuter(rightX, phoneY, phoneW, phoneH)}
    ${renderInnerAppScreenSvg({
      x: rightX,
      y: phoneY,
      w: phoneW,
      h: phoneH,
      appName,
      filename,
      summary,
      websiteUrl,
      websiteMode,
      palette,
      adBanner,
      uid,
    })}

    <g>
      <line x1="${leftX + phoneW + 24}" y1="505" x2="${rightX - 24}" y2="505" stroke="${palette.primary}" stroke-opacity="0.35" stroke-width="2" stroke-dasharray="6 6"/>
      <circle cx="${W / 2}" cy="505" r="32" fill="#0F172A" stroke="${palette.primary}" stroke-width="2.2"/>
      <path d="M${W / 2 - 10},505 L${W / 2 + 10},505 M${W / 2 + 3},498 L${W / 2 + 10},505 L${W / 2 + 3},512" fill="none" stroke="#F8FAFC" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
    </g>

    <text x="${W / 2}" y="932" text-anchor="middle" font-family="${fontStack}" font-size="14" font-weight="700" fill="#64748B">READY FOR PROTECTED ANDROID APK COMPILATION</text>
  </svg>`;

  const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: 1440 } });
  return Buffer.from(resvg.render().asPng());
}
