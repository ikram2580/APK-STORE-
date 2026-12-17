import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { Resvg } from '@resvg/resvg-js';
import { SiteAnalysisSummary } from './securityShield.ts';

let cachedAiClient: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in Secrets.');
  }
  if (!cachedAiClient) {
    cachedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAiClient;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function normalizeHex(hex: string | undefined, fallback: string): string {
  const trimmed = (hex || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`;
  }
  return fallback;
}

function sanitizeSvg(rawSvg: string, stripAllText = true): string {
  let svg = (rawSvg || '').trim();
  const svgStart = svg.indexOf('<svg');
  const svgEnd = svg.lastIndexOf('</svg>');
  if (svgStart === -1 || svgEnd === -1) {
    throw new Error('AI returned invalid vector artwork.');
  }
  svg = svg.slice(svgStart, svgEnd + 6);

  svg = svg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<image\b[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(?:href|xlink:href)\s*=\s*(?:"(?!#)[^"]*"|'(?!#)[^']*')/gi, '');

  if (stripAllText) {
    svg = svg.replace(/<text\b[\s\S]*?<\/text>/gi, '');
  }

  if (!/viewBox\s*=/i.test(svg)) {
    svg = svg.replace('<svg', '<svg viewBox="0 0 1024 1024"');
  }
  if (!/xmlns\s*=/i.test(svg)) {
    svg = svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  }

  return svg;
}

function measureEstimatedWidth(text: string, fontSize: number): number {
  let units = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) || 0;
    if (code === 32) {
      units += 0.34;
    } else if (code >= 0x0980 && code <= 0x09ff) {
      // Bengali glyphs & vowel signs average compact connected width
      units += /[\u09BC\u09BE-\u09CD\u09D7]/.test(ch) ? 0.36 : 0.72;
    } else if (code > 127) {
      units += 0.85;
    } else if (/[WM@#%&]/.test(ch)) {
      units += 0.88;
    } else if (/[IJLT1il.,:|!]/.test(ch)) {
      units += 0.42;
    } else {
      units += 0.65;
    }
  }
  return units * fontSize;
}

function buildStylishNameOverlay(
  logoText: string,
  primaryHex: string,
  secondaryHex: string
): string {
  const clean = logoText.trim().slice(0, 22);
  if (!clean) return '';

  const hasBengali = /[\u0980-\u09FF]/.test(clean);
  const display = hasBengali ? clean : clean.toUpperCase();
  const accent1 = normalizeHex(primaryHex, '#38BDF8');
  const accent2 = normalizeHex(secondaryHex, '#A855F7');

  let fontSize =
    display.length <= 6 ? 84 : display.length <= 10 ? 70 : display.length <= 15 ? 56 : 45;
  const maxTextWidth = 736;
  while (fontSize > 28 && measureEstimatedWidth(display, fontSize) > maxTextWidth) {
    fontSize -= 2;
  }

  const estWidth = measureEstimatedWidth(display, fontSize);
  const pillWidth = Math.min(916, Math.max(456, Math.round(estWidth + 168)));
  const pillX = Math.round((1024 - pillWidth) / 2);
  const pillY = 720;
  const pillHeight = 176;
  const textY = pillY + Math.round(pillHeight / 2 + fontSize * 0.34);
  // Bengali conjuncts/vowel marks break visually if SVG letter-spacing > 0
  const letterSpacing = hasBengali ? '0' : display.length <= 10 ? '3' : '1.4';

  const uid = Math.floor(Math.random() * 100_000);
  const plateGrad = `plateGrad_${uid}`;
  const rimGrad = `rimGrad_${uid}`;
  const txtGrad = `txtGrad_${uid}`;
  const shineGrad = `shineGrad_${uid}`;
  const glowGrad = `glowGrad_${uid}`;

  const leftBarX = pillX + 34;
  const rightBarX = pillX + pillWidth - 42;
  const midY = pillY + Math.round(pillHeight / 2);
  const fontStack =
    'Noto Sans, Noto Sans Display, Noto Sans Bengali, DejaVu Sans, Liberation Sans, sans-serif';

  return `
  <defs>
    <linearGradient id="${plateGrad}" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#050814" stop-opacity="0.95"/>
      <stop offset="50%" stop-color="#0F172A" stop-opacity="0.97"/>
      <stop offset="100%" stop-color="#050814" stop-opacity="0.95"/>
    </linearGradient>
    <linearGradient id="${rimGrad}" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${accent1}" stop-opacity="0.98"/>
      <stop offset="50%" stop-color="#FFFFFF" stop-opacity="0.94"/>
      <stop offset="100%" stop-color="${accent2}" stop-opacity="0.98"/>
    </linearGradient>
    <linearGradient id="${txtGrad}" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF"/>
      <stop offset="55%" stop-color="#F1F5F9"/>
      <stop offset="100%" stop-color="${accent1}"/>
    </linearGradient>
    <linearGradient id="${shineGrad}" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
    </linearGradient>
    <radialGradient id="${glowGrad}" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${accent1}" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="${accent1}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <g>
    <ellipse cx="512" cy="${pillY + pillHeight + 6}" rx="${Math.round(pillWidth * 0.44)}" ry="26" fill="url(#${glowGrad})"/>
    <rect x="${pillX - 6}" y="${pillY + 14}" width="${pillWidth + 12}" height="${pillHeight}" rx="48" fill="#000000" fill-opacity="0.62"/>
    <rect x="${pillX}" y="${pillY}" width="${pillWidth}" height="${pillHeight}" rx="44" fill="url(#${plateGrad})" stroke="url(#${rimGrad})" stroke-width="5.5"/>
    <rect x="${pillX + 10}" y="${pillY + 8}" width="${pillWidth - 20}" height="${Math.round(pillHeight * 0.44)}" rx="36" fill="url(#${shineGrad})"/>
    <rect x="${leftBarX}" y="${midY - 20}" width="8" height="40" rx="4" fill="${accent1}"/>
    <rect x="${rightBarX}" y="${midY - 20}" width="8" height="40" rx="4" fill="${accent2}"/>
    <text
      x="512"
      y="${textY + 4}"
      text-anchor="middle"
      font-family="${fontStack}"
      font-size="${fontSize}"
      font-weight="800"
      letter-spacing="${letterSpacing}"
      fill="#020617"
      fill-opacity="0.86"
    >${escapeXml(display)}</text>
    <text
      x="512"
      y="${textY}"
      text-anchor="middle"
      font-family="${fontStack}"
      font-size="${fontSize}"
      font-weight="800"
      letter-spacing="${letterSpacing}"
      fill="url(#${txtGrad})"
    >${escapeXml(display)}</text>
  </g>`;
}

function injectStudioFinish(
  svg: string,
  primaryHex: string,
  secondaryHex: string,
  logoText?: string
): string {
  const accent1 = normalizeHex(primaryHex, '#38BDF8');
  const accent2 = normalizeHex(secondaryHex, '#A855F7');
  const uid = Math.floor(Math.random() * 100_000);
  const sheenId = `studioSheen_${uid}`;
  const rimId = `studioRim_${uid}`;

  const finishLayer = `
  <defs>
    <linearGradient id="${sheenId}" x1="0%" y1="0%" x2="65%" y2="85%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.16"/>
      <stop offset="45%" stop-color="#FFFFFF" stop-opacity="0.03"/>
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="${rimId}" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${accent1}" stop-opacity="0.45"/>
      <stop offset="50%" stop-color="#FFFFFF" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="${accent2}" stop-opacity="0.45"/>
    </linearGradient>
  </defs>
  <g pointer-events="none">
    <path d="M0,0 L1024,0 L1024,380 Q560,260 0,460 Z" fill="url(#${sheenId})"/>
    <rect x="14" y="14" width="996" height="996" rx="196" fill="none" stroke="url(#${rimId})" stroke-width="5"/>
  </g>`;

  const nameplate = logoText ? buildStylishNameOverlay(logoText, accent1, accent2) : '';
  const closeIdx = svg.lastIndexOf('</svg>');
  if (closeIdx === -1) return svg;
  return svg.slice(0, closeIdx) + finishLayer + nameplate + '</svg>';
}

function inferDomainArtDirection(params: {
  appName: string;
  websiteUrl?: string;
  summary: SiteAnalysisSummary;
}): { domainLabel: string; visualCues: string } {
  const corpus = [
    params.appName,
    params.websiteUrl || '',
    params.summary.title,
    params.summary.description,
    ...params.summary.headings,
    ...params.summary.detectedFeatures,
    params.summary.textExcerpt,
  ]
    .join(' ')
    .toLowerCase();

  if (/(pay|wallet|bank|cash|taka|bdt|usd|finance|crypto|trade|invoice|ledger)/.test(corpus)) {
    return {
      domainLabel: 'Fintech & Digital Wallet',
      visualCues:
        'Crisp faceted vault shield, glowing currency/flow ribbon, precision layered metallic cards with emerald/cyan or gold highlights.',
    };
  }
  if (/(shop|store|cart|mart|order|product|commerce|price|buy|sell|fashion|bazar)/.test(corpus)) {
    return {
      domainLabel: 'E-Commerce & Storefront',
      visualCues:
        'Sleek stylized geometric shopping emblem or prism parcel badge with dynamic ribbon handle and warm studio rim glow.',
    };
  }
  if (/(game|play|arcade|esport|quiz|score|arena|win|ludo|tournament)/.test(corpus)) {
    return {
      domainLabel: 'Gaming & Interactive Arena',
      visualCues:
        'Bold kinetic crest, razor-sharp futuristic crystal/controller silhouette, neon rim energy, high-contrast esports aesthetics.',
    };
  }
  if (/(edu|learn|course|school|academy|book|study|class|exam|tutor)/.test(corpus)) {
    return {
      domainLabel: 'Education & Knowledge Platform',
      visualCues:
        'Precision origami book/flame or luminous compass emblem symbolizing mastery, clean symmetrical balance.',
    };
  }
  if (/(video|stream|tv|movie|music|audio|player|podcast|radio|media|tube)/.test(corpus)) {
    return {
      domainLabel: 'Streaming & Media Studio',
      visualCues:
        'Sculpted translucent play prism with acoustic wave rings, glossy cinema lens depth, vibrant studio flare.',
    };
  }
  if (/(news|blog|press|portal|article|magazine|daily|media|tv24)/.test(corpus)) {
    return {
      domainLabel: 'News & Digital Portal',
      visualCues:
        'Authoritative globe-pulse emblem or crisp folded editorial beacon with high-contrast broadcast clarity.',
    };
  }
  if (/(chat|social|community|message|connect|forum|network|feed)/.test(corpus)) {
    return {
      domainLabel: 'Social & Messaging Hub',
      visualCues:
        'Interlocking rounded glass speech ribbons, luminous spark node, warm inviting multi-stop gradients.',
    };
  }
  if (/(shield|vpn|lock|guard|admin|panel|dashboard|analytics|cloud|api|tool)/.test(corpus)) {
    return {
      domainLabel: 'Pro Dashboard & Utility',
      visualCues:
        'Precision hex-core or turbine blade emblem inside frosted dark glass tile, sharp engineering geometry.',
    };
  }

  return {
    domainLabel: 'Modern Web Application',
    visualCues:
      'Distinctive layered geometric monolith or luminous prism mark with depth shadows, inner rim shine, and instant recognizability.',
  };
}

export interface GeneratedAiLogo {
  pngBytes: Buffer;
  category: string;
  concept: string;
  detectedFeatures: string[];
}

export async function generateAiLogoFromSite(params: {
  appName: string;
  filename: string;
  summary: SiteAnalysisSummary;
  logoText?: string;
  websiteUrl?: string;
}): Promise<GeneratedAiLogo> {
  const ai = getAiClient();
  const { appName, filename, summary, logoText, websiteUrl } = params;
  const cleanLogoText = (logoText || '').trim().slice(0, 22);
  const hasOverlayText = cleanLogoText.length > 0;
  const domainHint = inferDomainArtDirection({ appName, websiteUrl, summary });

  const prompt = [
    `Analyze this project deeply and craft an award-winning, flagship Google Play Store / iOS App Store quality 1024x1024 Android app icon in crisp vector SVG.`,
    ``,
    `Project Profile:`,
    `- App Name: ${appName}`,
    `- Inferred Industry / Vertical: ${domainHint.domainLabel}`,
    `- Art Direction Metaphor: ${domainHint.visualCues}`,
    websiteUrl ? `- Live Website URL: ${websiteUrl}` : `- Uploaded Source: ${filename} (${summary.fileCount} file(s))`,
    `- Detected Technical Features: ${summary.detectedFeatures.join(', ') || 'Modern Web Application'}`,
    `- HTML Title: ${summary.title || 'N/A'}`,
    `- Meta Description: ${summary.description || 'N/A'}`,
    `- Key Headings: ${summary.headings.join(' | ') || 'N/A'}`,
    `- Theme / Brand Colors: ${[summary.themeColor, ...summary.detectedPalette].filter(Boolean).join(', ') || 'Select a rich, harmonious studio dark+vibrant neon/glass palette'}`,
    `- Content Context: ${summary.textExcerpt || 'N/A'}`,
    ``,
    `Strict Visual Craft Rules:`,
    `1. Output standalone <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">.`,
    `2. Rich multi-stop <radialGradient> & <linearGradient> deep studio background filling 0..1024 with atmospheric radial glow orbs and subtle geometric depth plates (no plain flat white/solid fills).`,
    `3. Craft a bold, sculpted centerpiece symbol using 6 to 14 layered clean vector paths/shapes with drop-shadow depth, frosted translucent overlay facets, crisp bright specular edge strokes, and unmistakable visual identity tailored to what the app actually does.`,
    `4. Use bold, chunky icon proportions readable at small 48px Android launcher size (avoid razor-thin 1px hairlines or noisy micro-details).`,
    hasOverlayText
      ? `5. IMPORTANT: Center the emblem cleanly inside the upper zone (y=95 to y=645) and keep the bottom region (y=690 to y=940) smooth, clean, and uncluttered so a luxury nameplate sits beneath. STRICTLY DO NOT include any <text> elements in your SVG.`
      : `5. Center the emblem heroically across the full 1024x1024 canvas (~64% scale). STRICTLY DO NOT include any <text>, letters, words, or watermarks in your SVG.`,
    `6. Forbidden tags: <script>, <foreignObject>, <image>, <iframe>, <text>, or external URLs.`,
  ].join('\n');

  const controller = new AbortController();
  const timeoutMs = 25_000;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  const response = await Promise.race([
    ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        abortSignal: controller.signal,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction:
          'You are a Principal Brand & Mobile App Icon Designer (Dribbble / Apple Design Award caliber). Return strictly valid JSON with category, accentHex, secondaryHex, concept, and standalone 1024x1024 vector SVG markup containing ZERO <text> elements.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            category: {
              type: Type.STRING,
              description: 'Concise detected category of the coded project (2-4 words).',
            },
            accentHex: {
              type: Type.STRING,
              description: 'Primary vibrant #RRGGBB accent hex color.',
            },
            secondaryHex: {
              type: Type.STRING,
              description: 'Secondary harmonious #RRGGBB highlight hex color.',
            },
            concept: {
              type: Type.STRING,
              description: 'One concise sentence explaining how the emblem matches the app.',
            },
            svg: {
              type: Type.STRING,
              description:
                'Complete standalone 1024x1024 SVG markup starting with <svg and ending with </svg> without any <text> tags.',
            },
          },
          required: ['category', 'accentHex', 'secondaryHex', 'concept', 'svg'],
        },
      },
    }),
    new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        try {
          controller.abort();
        } catch {
          // ignore
        }
        reject(new Error('AI Logo generation timed out after 25s. Please try again.'));
      }, timeoutMs);
    }),
  ]).finally(() => {
    if (timeoutId) clearTimeout(timeoutId);
  });

  const rawJson = (response.text ?? '').trim();
  if (!rawJson) {
    throw new Error('AI returned an empty response while designing the logo.');
  }

  const parsed = JSON.parse(rawJson) as {
    category?: string;
    accentHex?: string;
    secondaryHex?: string;
    concept?: string;
    svg?: string;
  };

  let cleanSvg = sanitizeSvg(parsed.svg || '', true);
  cleanSvg = injectStudioFinish(
    cleanSvg,
    parsed.accentHex || summary.themeColor || '#38BDF8',
    parsed.secondaryHex || '#A855F7',
    hasOverlayText ? cleanLogoText : undefined
  );

  const resvg = new Resvg(cleanSvg, {
    fitTo: { mode: 'width', value: 1024 },
  });
  const rendered = resvg.render();
  const pngBytes = Buffer.from(rendered.asPng());

  if (pngBytes.length === 0) {
    throw new Error('Failed to render AI SVG logo into PNG.');
  }

  return {
    pngBytes,
    category: (parsed.category || domainHint.domainLabel).slice(0, 60),
    concept: (parsed.concept || 'Flagship geometric emblem tailored to your project.').slice(0, 220),
    detectedFeatures: summary.detectedFeatures,
  };
}

