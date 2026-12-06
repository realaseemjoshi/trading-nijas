import http from 'node:http';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { WebSocketServer } from 'ws';
import { createAdminRouter } from './src/server/adminRoutes.ts';
import { createAuthRouter } from './src/server/authRoutes.ts';
import {
  createCommunityRouter,
  createPersistedChatMessage,
} from './src/server/communityRoutes.ts';
import { createCourseRouter } from './src/server/courseRoutes.ts';
import { createLearningRouter } from './src/server/learningRoutes.ts';
import { startSharedMarketStream } from './src/server/marketAdapter.ts';
import {
  getInstrumentsWithLiveState,
  getMarketProviderStatus,
  processRealMarketTick,
} from './src/server/marketService.ts';
import {
  OnlineChatClient,
  broadcastWsEvent,
  getOnlinePresenceSummary,
  registerWsClient,
  unregisterWsClient,
  updateWsClientAuth,
} from './src/server/realtimeHub.ts';
import {
  SESSION_COOKIE_NAME,
  hashToken,
  logEvent,
  parseCookies,
  securityHeadersMiddleware,
  verifyOriginAndContentType,
  verifyWsTicket,
} from './src/server/security.ts';
import { readState } from './src/server/store.ts';
import { createTradingRouter } from './src/server/tradingRoutes.ts';

dotenv.config();

export function createKeeplineApp() {
  const app = express();
  app.set('trust proxy', true);
  app.use(securityHeadersMiddleware);
  app.use(express.json({ limit: '1mb' }));
  app.use(verifyOriginAndContentType);

  // Structured request timing log
  app.use((req, res, next) => {
    if (!req.path.startsWith('/api')) return next();
    const start = Date.now();
    res.on('finish', () => {
      logEvent('info', 'http_request', {
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Date.now() - start,
      });
    });
    next();
  });

  app.get('/api/health', async (_req, res) => {
    const state = await readState();
    res.json({
      status: 'ok',
      service: 'keepline-server',
      persistence: 'local-atomic-store',
      marketData: getMarketProviderStatus(),
      counts: {
        instruments: state.instruments.length,
        courses: state.courses.length,
        lessons: state.lessons.length,
        drills: state.drills.length,
        videoCoursesPublished: state.videoCourses.filter((c) => c.status === 'published')
          .length,
        achievements: state.achievements.length,
      },
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', createAuthRouter());
  app.use('/api/trading', createTradingRouter());
  app.use('/api', createLearningRouter());
  app.use('/api', createCourseRouter());
  app.use('/api', createAdminRouter());
  app.use('/api', createCommunityRouter());

  // Centralized API error handler
  app.use(
    (
      err: Error,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      logEvent('error', 'unhandled_api_error', { message: err.message });
      res.status(500).json({ error: 'Internal server error.' });
    }
  );

  return app;
}

async function resolveSessionUserFromRawToken(rawToken: string) {
  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);
  const state = await readState();
  const ses = state.sessions.find(
    (s) => s.tokenHash === tokenHash && Date.parse(s.expiresAt) > Date.now()
  );
  if (!ses) return null;
  const user = state.users.find((u) => u.id === ses.userId && u.status === 'active');
  if (!user) return null;
  const profile = state.profiles.find((p) => p.userId === user.id);
  return {
    userId: user.id,
    handle: profile?.handle || 'trader',
    displayName: profile?.displayName || 'Trader',
    level: profile?.level ?? 1,
    role: user.role,
  };
}

async function resolveSessionUserFromWsTicket(wsTicket: string) {
  const verified = verifyWsTicket(wsTicket);
  if (!verified) return null;
  const state = await readState();
  const ses = state.sessions.find(
    (s) =>
      s.id === verified.sessionId &&
      s.userId === verified.userId &&
      Date.parse(s.expiresAt) > Date.now()
  );
  if (!ses) return null;
  const user = state.users.find((u) => u.id === ses.userId && u.status === 'active');
  if (!user) return null;
  const profile = state.profiles.find((p) => p.userId === user.id);
  return {
    userId: user.id,
    handle: profile?.handle || 'trader',
    displayName: profile?.displayName || 'Trader',
    level: profile?.level ?? 1,
    role: user.role,
  };
}

async function startServer() {
  const app = createKeeplineApp();
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', async (ws, req) => {
    const client: OnlineChatClient = { ws };
    registerWsClient(client);

    // Authenticate via HttpOnly keepline_session cookie on HTTP upgrade if present
    try {
      const cookies = parseCookies(req as any);
      const rawToken = cookies[SESSION_COOKIE_NAME] || '';
      const resolved = await resolveSessionUserFromRawToken(rawToken);
      if (resolved) {
        updateWsClientAuth(client, resolved);
      }
    } catch {
      // Guest socket can still receive public market ticks until chat_auth
    }

    ws.send(
      JSON.stringify({
        type: 'connected',
        authenticated: Boolean(client.userId),
        presence: client.userId ? getOnlinePresenceSummary() : undefined,
        provider: getMarketProviderStatus(),
      })
    );

    ws.on('message', async (rawBuf) => {
      try {
        const msg = JSON.parse(rawBuf.toString()) as {
          type?: string;
          token?: string;
          wsTicket?: string;
          body?: string;
          replyToId?: string;
          isTyping?: boolean;
        };

        if (msg.type === 'chat_auth') {
          const resolved = msg.token
            ? await resolveSessionUserFromRawToken(String(msg.token))
            : msg.wsTicket
              ? await resolveSessionUserFromWsTicket(String(msg.wsTicket))
              : null;
          if (resolved) {
            updateWsClientAuth(client, resolved);
            ws.send(
              JSON.stringify({
                type: 'chat:auth_ok',
                userId: resolved.userId,
                presence: getOnlinePresenceSummary(),
              })
            );
          }
          return;
        }

        if (msg.type === 'chat_ping') {
          ws.send(JSON.stringify({ type: 'chat:pong' }));
          return;
        }

        if (!client.userId) {
          if (msg.type === 'chat_send') {
            ws.send(
              JSON.stringify({
                type: 'chat:error',
                error: 'Live chat socket is not authenticated yet.',
              })
            );
          }
          return;
        }

        if (msg.type === 'chat_typing') {
          broadcastWsEvent(
            {
              type: 'chat:typing',
              userId: client.userId,
              handle: client.handle,
              isTyping: Boolean(msg.isTyping),
            },
            { requireAuth: true }
          );
          return;
        }

        if (msg.type === 'chat_send' && typeof msg.body === 'string') {
          const outcome = await createPersistedChatMessage({
            userId: client.userId,
            body: msg.body,
            replyToId: msg.replyToId,
          });
          if ('error' in outcome) {
            ws.send(JSON.stringify({ type: 'chat:error', error: outcome.error }));
          }
        }
      } catch {
        // Ignore malformed WS client frame
      }
    });

    ws.on('close', () => {
      unregisterWsClient(client);
    });
  });

  // Single shared upstream WebSocket stream for real market ticks
  let lastBroadcastMs = 0;
  const pendingBroadcast = new Map<string, ReturnType<typeof Object>>();

  const stopMarketStream = startSharedMarketStream(async (update) => {
    try {
      await processRealMarketTick(update);
      pendingBroadcast.set(update.symbol, update);

      const now = Date.now();
      if (now - lastBroadcastMs < 750 || wss.clients.size === 0) return;
      lastBroadcastMs = now;

      const quotes = Array.from(pendingBroadcast.values());
      pendingBroadcast.clear();

      const payload = JSON.stringify({
        type: 'market_tick',
        quotes,
        provider: getMarketProviderStatus(),
        timestamp: new Date().toISOString(),
      });
      for (const client of wss.clients) {
        if (client.readyState === 1) {
          client.send(payload);
        }
      }
    } catch (err) {
      logEvent('error', 'ws_real_tick_error', { error: String(err) });
    }
  });

  const healthTimer = setInterval(async () => {
    if (wss.clients.size === 0) return;
    try {
      const instruments = await getInstrumentsWithLiveState();
      const payload = JSON.stringify({
        type: 'market_health',
        provider: getMarketProviderStatus(),
        quotes: instruments,
        timestamp: new Date().toISOString(),
      });
      for (const client of wss.clients) {
        if (client.readyState === 1) {
          client.send(payload);
        }
      }
    } catch (err) {
      logEvent('warn', 'ws_health_sync_error', { error: String(err) });
    }
  }, 15_000);

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  server.listen(port, '0.0.0.0', () => {
    logEvent('info', 'keepline_server_listening', {
      port,
      mode: isProd ? 'production' : 'development',
    });
  });

  process.on('SIGTERM', () => {
    clearInterval(healthTimer);
    stopMarketStream();
    server.close();
  });
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve('server.ts');

if (isMainModule) {
  startServer().catch((err) => {
    console.error('Failed to start KEEPLINE server:', err);
    process.exit(1);
  });
}
