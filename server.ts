import 'dotenv/config';
import crypto from 'crypto';
import compression from 'compression';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  exportStructuredCloudSnapshot,
  restoreFromStructuredSnapshot,
} from './server/botStore.ts';
import { HOST_EMAIL, verifyHostBearerToken } from './server/googleAuthSync.ts';
import { trustedStudioCorsMiddleware } from './server/trustedCors.ts';
import {
  ensureTelegramBotActive,
  getBotStatus,
  handleTelegramUpdate,
  startTelegramBot,
  TelegramUpdate,
} from './server/telegramBot.ts';
import { createManagedAppsRouter, createPublicOtaRouter } from './server/otaRoutes.ts';
import { createWebStudioRouter } from './server/webStudioRoutes.ts';
import {
  createRateLimitMiddleware,
  getServerHardeningMetrics,
  recordUnauthorizedBlocked,
  securityHeadersMiddleware,
} from './server/serverHardening.ts';
import { getPublishedPreviewById } from './server/githubPreview.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = 3000;

async function createServer() {
  const app = express();
  app.use(compression({ threshold: 1024 }));
  app.use(securityHeadersMiddleware);

  const otaLimiter = createRateLimitMiddleware({
    name: 'public_ota',
    windowMs: 60_000,
    maxRequests: 180,
  });
  const studioLimiter = createRateLimitMiddleware({
    name: 'studio_api',
    windowMs: 60_000,
    maxRequests: 140,
  });
  const telegramLimiter = createRateLimitMiddleware({
    name: 'telegram_api',
    windowMs: 60_000,
    maxRequests: 120,
  });

  app.use('/api/ota', otaLimiter, createPublicOtaRouter());
  app.use('/api/studio/apps', studioLimiter, createManagedAppsRouter());
  app.use('/api/studio', studioLimiter, createWebStudioRouter());
  app.use(express.json({ limit: '512mb' }));

  app.use('/api/health', trustedStudioCorsMiddleware);
  app.use('/api/telegram', telegramLimiter, trustedStudioCorsMiddleware);
  app.use('/api/studio/cloud-snapshot', trustedStudioCorsMiddleware);
  app.use('/api/studio/cloud-restore', trustedStudioCorsMiddleware);

  app.get('/api/health', async (req, res) => {
    const verified = await verifyHostBearerToken(req.header('authorization'));
    if (!verified) {
      res.json({ ok: true });
      return;
    }
    res.json({ ok: true, hardening: getServerHardeningMetrics() });
  });

  app.get('/api/telegram/status', async (req, res) => {
    const decoded = await verifyHostBearerToken(req.header('authorization'));
    if (!decoded) {
      recordUnauthorizedBlocked();
      res.status(401).json({ error: `Exclusive Host access required (${HOST_EMAIL}).` });
      return;
    }
    const status = await ensureTelegramBotActive();
    res.setHeader('Cache-Control', 'no-store');
    res.json(status);
  });

  app.all('/api/telegram/activate', async (req, res) => {
    const decoded = await verifyHostBearerToken(req.header('authorization'));
    if (!decoded) {
      recordUnauthorizedBlocked();
      res.status(401).json({ error: `Exclusive Host access required (${HOST_EMAIL}).` });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    const status = await ensureTelegramBotActive();
    res.json({ ok: true, ...status });
  });

  app.get('/api/studio/cloud-snapshot', async (req, res) => {
    const decoded = await verifyHostBearerToken(req.header('authorization'));
    if (!decoded) {
      recordUnauthorizedBlocked();
      res.status(401).json({ error: 'Unauthorized host token' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      snapshot: exportStructuredCloudSnapshot(),
      botStatus: getBotStatus(),
    });
  });

  app.post('/api/studio/cloud-restore', async (req, res) => {
    const decoded = await verifyHostBearerToken(req.header('authorization'));
    if (!decoded) {
      recordUnauthorizedBlocked();
      res.status(401).json({ error: 'Unauthorized host token' });
      return;
    }
    const payload = req.body as { snapshot?: Record<string, unknown> } | undefined;
    if (!payload?.snapshot || typeof payload.snapshot !== 'object') {
      res.status(400).json({ error: 'Invalid cloud snapshot payload' });
      return;
    }
    const result = restoreFromStructuredSnapshot(payload.snapshot);
    if (!result.ok) {
      res.status(400).json({ error: result.message });
      return;
    }
    res.json({ ok: true, message: result.message });
  });

  app.post('/api/telegram/webhook', async (req, res) => {
    const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
    if (expectedSecret) {
      const provided = String(req.header('X-Telegram-Bot-Api-Secret-Token') || '');
      const a = Buffer.from(expectedSecret, 'utf8');
      const b = Buffer.from(provided, 'utf8');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        recordUnauthorizedBlocked();
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
    }

    const update = req.body as TelegramUpdate | undefined;
    if (!update || typeof update.update_id !== 'number') {
      res.status(400).json({ error: 'Invalid Telegram update payload' });
      return;
    }

    try {
      await handleTelegramUpdate(update);
      res.json({ ok: true });
    } catch (err) {
      console.error('[TelegramWebhook] Error processing update:', err);
      res.status(500).json({ error: 'Failed to process update' });
    }
  });

  app.get('/p/:previewId', (req, res) => {
    const found = getPublishedPreviewById(String(req.params.previewId || ''));
    if (!found) {
      res
        .status(404)
        .setHeader('Content-Type', 'text/html; charset=utf-8')
        .send(
          '<!doctype html><html><body style="font-family:system-ui;background:#0B111E;color:#F1F5F9;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0"><div style="text-align:center;padding:24px"><h2 style="margin:0 0 8px">Preview Not Found</h2><p style="color:#94A3B8;font-size:14px">This live preview link may have been removed. Republish from Vexo Studio.</p></div></body></html>'
        );
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.send(found.html);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
    void startTelegramBot();
  });
}

void createServer();
