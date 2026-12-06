import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createKeeplineApp } from '../../../server.ts';
import { configureMediaRoot } from '../courseMediaService.ts';
import { setTestMarketDataOverride } from '../marketAdapter.ts';
import { generateTotpCode } from '../security.ts';
import { configureStorePath } from '../store.ts';
import type { CandlePoint } from '../types.ts';

let server: http.Server;
let baseUrl = '';
let tempDir = '';

function buildDeterministicBars(count: number, startPrice: number): CandlePoint[] {
  const bars: CandlePoint[] = [];
  const startMs = Date.UTC(2026, 11, 1, 0, 0, 0);
  let price = startPrice;
  for (let i = 0; i < count; i++) {
    // Deterministic wave so EMA crossovers trigger cleanly during backtest validation
    const delta = Math.sin(i * 0.45) * 420 + (i % 7 === 0 ? 180 : -65);
    const open = Number(price.toFixed(2));
    const close = Number(Math.max(1000, open + delta).toFixed(2));
    const high = Number((Math.max(open, close) + 190).toFixed(2));
    const low = Number((Math.min(open, close) - 165).toFixed(2));
    const ts = startMs + i * 15 * 60 * 1000;
    const d = new Date(ts);
    bars.push({
      time: `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`,
      timestamp: ts,
      open,
      high,
      low,
      close,
      volume: 120 + i * 3,
    });
    price = close;
  }
  return bars;
}

function extractSessionCookie(res: Response): string | undefined {
  const setCookie = res.headers.get('set-cookie');
  if (!setCookie) return undefined;
  const match = setCookie.match(/keepline_session=([^;]+)/);
  return match ? `keepline_session=${match[1]}` : undefined;
}

async function api(
  pathname: string,
  options: {
    method?: string;
    token?: string;
    cookie?: string;
    csrfToken?: string;
    origin?: string;
    contentType?: string;
    body?: unknown;
  } = {}
) {
  const headers: Record<string, string> = {};
  if (options.contentType !== undefined) {
    headers['Content-Type'] = options.contentType;
  } else {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.cookie) {
    headers.Cookie = options.cookie;
  }
  if (options.csrfToken) {
    headers['X-CSRF-Token'] = options.csrfToken;
  }
  if (options.origin) {
    headers.Origin = options.origin;
  }

  const res = await fetch(`${baseUrl}${pathname}`, {
    method: options.method ?? 'GET',
    headers,
    body:
      options.body === undefined
        ? undefined
        : typeof options.body === 'string'
          ? options.body
          : JSON.stringify(options.body),
  });

  const text = await res.text();
  let json: Record<string, any> = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }

  return {
    status: res.status,
    data: json,
    headers: res.headers,
    sessionCookie: extractSessionCookie(res),
    rawSetCookie: res.headers.get('set-cookie') || '',
  };
}

const btcBars = buildDeterministicBars(50, 91200);
const btcLastClose = btcBars[btcBars.length - 1].close;
const quoteTimestamp = '2026-12-06T12:00:00.000Z';

function applyStandardMarketFixture() {
  setTestMarketDataOverride({
    quotes: {
      'BTC-USD': {
        symbol: 'BTC-USD',
        price: btcLastClose,
        prevClose: btcBars[0].open,
        changePct: 2.14,
        high24h: Math.max(...btcBars.map((b) => b.high)),
        low24h: Math.min(...btcBars.map((b) => b.low)),
        volume: '14,820 units',
        feedStatus: 'LIVE',
        providerName: 'Coinbase Exchange Public',
        feedTier: '24/7 Real-Time Ticker',
        dataTimestamp: quoteTimestamp,
        sessionNote: '24/7 Continuous Spot',
      },
      AAPL: {
        symbol: 'AAPL',
        price: 229.4,
        prevClose: 228.1,
        changePct: 0.57,
        high24h: 230.2,
        low24h: 227.8,
        volume: '38.4M',
        feedStatus: 'MARKET CLOSED',
        providerName: 'Alpaca Market Data',
        feedTier: 'IEX Real-Time',
        dataTimestamp: '2026-12-04T21:00:00.000Z',
        sessionNote: 'US Equity Market Closed (Outside 09:30–16:00 ET)',
      },
      // NVDA intentionally omitted -> resolves cleanly to DATA UNAVAILABLE
    },
    candles: {
      'BTC-USD': btcBars,
      AAPL: buildDeterministicBars(36, 226),
    },
  });
}

describe('KEEPLINE End-to-End Platform, Market Data & Security Suite', () => {
  let tokenA = '';
  let csrfA = '';
  let cookieA = '';
  let userAId = '';
  let verifyTokenA = '';
  let watchlistIdA = '';
  let positionIdA = '';
  let strategyIdA = '';
  let tokenB = '';
  let cookieB = '';
  let csrfB = '';

  before(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'keepline-test-'));
    configureStorePath(path.join(tempDir, 'test-store.json'));
    configureMediaRoot(path.join(tempDir, 'media'));
    process.env.PAYMENT_WEBHOOK_SECRET = 'keepline-test-webhook-secret-123456';
    applyStandardMarketFixture();

    const app = createKeeplineApp();
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    setTestMarketDataOverride(null);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('1. serves health status, security headers, and seeded catalog without secrets', async () => {
    const res = await api('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.data.status, 'ok');
    assert.ok(res.data.counts.instruments >= 8);
    assert.ok(res.data.counts.lessons >= 10);
    assert.ok(res.data.counts.drills >= 5);

    // Security headers on API responses
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('x-frame-options'), null);
    assert.ok(res.headers.get('content-security-policy')?.includes("default-src 'none'"));

    const rawBody = JSON.stringify(res.data);
    assert.equal(rawBody.includes('APCA_API_SECRET_KEY='), false);
    assert.equal(rawBody.includes('TWELVEDATA_API_KEY='), false);
  });

  it('2. registers user A with HttpOnly session cookie, $10k paper balance, empty equity curve & email verification', async () => {
    const reg = await api('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'trader.alpha@keepline.test',
        password: 'Password123',
        displayName: 'Alpha Trader',
      },
    });
    assert.equal(reg.status, 201);
    assert.ok(reg.data.token);
    assert.ok(reg.data.csrfToken);
    assert.ok(reg.sessionCookie);
    assert.ok(reg.rawSetCookie.toLowerCase().includes('httponly'));
    assert.equal(reg.data.account.cashBalance, 10000);
    assert.equal(reg.data.user.emailVerified, false);

    tokenA = reg.data.token;
    csrfA = reg.data.csrfToken;
    cookieA = reg.sessionCookie!;
    userAId = reg.data.user.id;
    verifyTokenA = reg.data.devVerificationToken;
    assert.ok(verifyTokenA);

    const verify = await api('/api/auth/verify-email', {
      method: 'POST',
      body: { token: verifyTokenA },
    });
    assert.equal(verify.status, 200);

    // Cookie-only session hydration (no Bearer header) restores user and issues fresh CSRF token
    const meCookieOnly = await api('/api/auth/me', { cookie: cookieA });
    assert.equal(meCookieOnly.status, 200);
    assert.equal(meCookieOnly.data.user.emailVerified, true);
    assert.ok(meCookieOnly.data.csrfToken);
    csrfA = meCookieOnly.data.csrfToken;

    // Zero trading activity -> zero synthetic equity curve points
    const portfolio = await api('/api/trading/portfolio', { cookie: cookieA });
    assert.equal(portfolio.status, 200);
    assert.deepEqual(portfolio.data.equityCurve, []);
  });

  it('3. enforces CSRF token, Origin validation, session rotation & brute-force lockout', async () => {
    // Missing X-CSRF-Token on cookie-authenticated mutation -> 403
    const missingCsrf = await api('/api/trading/watchlists', {
      method: 'POST',
      cookie: cookieA,
      body: { name: 'Blocked List' },
    });
    assert.equal(missingCsrf.status, 403);

    // Cross-origin Origin header -> 403
    const badOrigin = await api('/api/trading/watchlists', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      origin: 'https://evil-attacker.example',
      body: { name: 'Cross Origin Blocked' },
    });
    assert.equal(badOrigin.status, 403);

    // Session rotation revokes old token & issues new cookie/token/CSRF
    const oldToken = tokenA;
    const rotated = await api('/api/auth/rotate', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: {},
    });
    assert.equal(rotated.status, 200);
    assert.ok(rotated.data.token);
    assert.notEqual(rotated.data.token, oldToken);
    assert.ok(rotated.sessionCookie);
    tokenA = rotated.data.token;
    csrfA = rotated.data.csrfToken;
    cookieA = rotated.sessionCookie!;

    // Old token must immediately return 401
    const oldTokenRejected = await api('/api/auth/me', { token: oldToken });
    assert.equal(oldTokenRejected.status, 401);

    // Logout clears session
    const logout = await api('/api/auth/logout', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: {},
    });
    assert.equal(logout.status, 200);

    const afterLogout = await api('/api/auth/me', { token: tokenA });
    assert.equal(afterLogout.status, 401);

    // Sign back in
    const login = await api('/api/auth/login', {
      method: 'POST',
      body: {
        email: 'trader.alpha@keepline.test',
        password: 'Password123',
        rememberMe: true,
      },
    });
    assert.equal(login.status, 200);
    assert.ok(login.data.token);
    assert.ok(login.sessionCookie);
    assert.equal(login.data.user.id, userAId);
    tokenA = login.data.token;
    csrfA = login.data.csrfToken;
    cookieA = login.sessionCookie!;

    // Brute-force login lockout on separate probe account (5 failed attempts -> 429)
    const regProbe = await api('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'lockout.probe@keepline.test',
        password: 'Password123',
        displayName: 'Lockout Probe',
      },
    });
    assert.equal(regProbe.status, 201);
    for (let i = 0; i < 4; i++) {
      const fail = await api('/api/auth/login', {
        method: 'POST',
        body: { email: 'lockout.probe@keepline.test', password: 'WrongPassword1' },
      });
      assert.equal(fail.status, 401);
    }
    const fifthFail = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'lockout.probe@keepline.test', password: 'WrongPassword1' },
    });
    assert.equal(fifthFail.status, 429);
  });

  it('4. manages watchlists with cookie + CSRF authentication', async () => {
    const listRes = await api('/api/trading/watchlists', { cookie: cookieA });
    assert.equal(listRes.status, 200);
    assert.ok(listRes.data.watchlists.length >= 1);

    const created = await api('/api/trading/watchlists', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: { name: 'Spot Focus' },
    });
    assert.equal(created.status, 201);
    watchlistIdA = created.data.watchlist.id;

    const add1 = await api(`/api/trading/watchlists/${watchlistIdA}/items`, {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: { symbol: 'BTC-USD' },
    });
    assert.equal(add1.status, 200);

    const add2 = await api(`/api/trading/watchlists/${watchlistIdA}/items`, {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: { symbol: 'ETH-USD' },
    });
    assert.equal(add2.status, 200);
    assert.equal(add2.data.watchlist.items.length, 2);

    const reorder = await api(
      `/api/trading/watchlists/${watchlistIdA}/reorder`,
      {
        method: 'PATCH',
        cookie: cookieA,
        csrfToken: csrfA,
        body: { symbols: ['ETH-USD', 'BTC-USD'] },
      }
    );
    assert.equal(reorder.status, 200);
    assert.equal(reorder.data.watchlist.items[0].symbol, 'ETH-USD');

    const delItem = await api(
      `/api/trading/watchlists/${watchlistIdA}/items/ETH-USD`,
      {
        method: 'DELETE',
        cookie: cookieA,
        csrfToken: csrfA,
      }
    );
    assert.equal(delItem.status, 200);
    assert.equal(delItem.data.watchlist.items.length, 1);
  });

  it('5. validates live market states: blocks unavailable/closed market orders, queues closed limits, executes live BTC-USD & tracks real equity', async () => {
    const instRes = await api('/api/trading/market/instruments', { cookie: cookieA });
    assert.equal(instRes.status, 200);
    const btc = instRes.data.instruments.find((i: { symbol: string }) => i.symbol === 'BTC-USD');
    const nvda = instRes.data.instruments.find((i: { symbol: string }) => i.symbol === 'NVDA');
    const aapl = instRes.data.instruments.find((i: { symbol: string }) => i.symbol === 'AAPL');

    assert.equal(btc.feedStatus, 'LIVE');
    assert.equal(btc.dataTimestamp, quoteTimestamp);
    assert.equal(aapl.feedStatus, 'MARKET CLOSED');
    assert.equal(nvda.feedStatus, 'DATA UNAVAILABLE');
    assert.equal(nvda.price, null);

    // Reject trade on DATA UNAVAILABLE instrument cleanly
    const unavailableTrade = await api('/api/trading/orders', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: { symbol: 'NVDA', side: 'buy', type: 'market', qty: 1 },
    });
    assert.equal(unavailableTrade.status, 400);

    // Reject market order on MARKET CLOSED instrument cleanly
    const closedMarketTrade = await api('/api/trading/orders', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: { symbol: 'AAPL', side: 'buy', type: 'market', qty: 1 },
    });
    assert.equal(closedMarketTrade.status, 400);

    // Limit order on MARKET CLOSED instrument queues as pending (never fills)
    const closedLimitTrade = await api('/api/trading/orders', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: { symbol: 'AAPL', side: 'buy', type: 'limit', qty: 1, limitPrice: 225 },
    });
    assert.equal(closedLimitTrade.status, 201);
    assert.equal(closedLimitTrade.data.order.status, 'pending');

    // Cancel pending order
    const cancelRes = await api(`/api/trading/orders/${closedLimitTrade.data.order.id}`, {
      method: 'DELETE',
      cookie: cookieA,
      csrfToken: csrfA,
    });
    assert.equal(cancelRes.status, 200);

    // Reject over-leveraged order on LIVE BTC-USD
    const over = await api('/api/trading/orders', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: { symbol: 'BTC-USD', side: 'buy', type: 'market', qty: 2 },
    });
    assert.equal(over.status, 400);

    // Reject invalid SL geometry (long SL above entry)
    const badSl = await api('/api/trading/orders', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: {
        symbol: 'BTC-USD',
        side: 'buy',
        type: 'market',
        qty: 0.05,
        stopLoss: Number((btc.price * 1.1).toFixed(2)),
      },
    });
    assert.equal(badSl.status, 400);

    // Valid market buy on LIVE BTC-USD with SL & TP
    const orderRes = await api('/api/trading/orders', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: {
        symbol: 'BTC-USD',
        side: 'buy',
        type: 'market',
        qty: 0.05,
        stopLoss: Number((btc.price * 0.96).toFixed(2)),
        takeProfit: Number((btc.price * 1.06).toFixed(2)),
      },
    });
    assert.equal(orderRes.status, 201);
    assert.equal(orderRes.data.order.status, 'filled');
    assert.ok(orderRes.data.position);
    assert.ok(orderRes.data.snapshot.account.cashBalance < 10000);
    assert.ok(orderRes.data.snapshot.account.totalFeesPaid > 0);
    positionIdA = orderRes.data.position.id;

    // Degraded state check: STALE DATA / DISCONNECTED never silently masquerades as LIVE
    setTestMarketDataOverride({
      quotes: {
        'BTC-USD': {
          symbol: 'BTC-USD',
          price: btcLastClose,
          prevClose: btcBars[0].open,
          changePct: 2.14,
          high24h: Math.max(...btcBars.map((b) => b.high)),
          low24h: Math.min(...btcBars.map((b) => b.low)),
          volume: '14,820 units',
          feedStatus: 'STALE DATA',
          providerName: 'Coinbase Exchange Public',
          feedTier: '24/7 Real-Time Ticker',
          dataTimestamp: quoteTimestamp,
          sessionNote: '24/7 Continuous Spot',
        },
      },
      candles: { 'BTC-USD': btcBars },
    });

    const staleCandles = await api('/api/trading/market/candles/BTC-USD?timeframe=15M', {
      cookie: cookieA,
    });
    assert.equal(staleCandles.status, 200);
    assert.equal(staleCandles.data.instrument.feedStatus, 'STALE DATA');
    assert.ok(staleCandles.data.candles.length >= 30);

    const stalePortfolio = await api('/api/trading/portfolio', { cookie: cookieA });
    assert.equal(stalePortfolio.status, 200);
    assert.equal(stalePortfolio.data.snapshot.hasStaleMarks, true);
    assert.ok(stalePortfolio.data.equityCurve.length >= 2);

    // Restore LIVE fixture before closing position
    applyStandardMarketFixture();

    const closeRes = await api(`/api/trading/positions/${positionIdA}/close`, {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: {},
    });
    assert.equal(closeRes.status, 200);
    assert.equal(closeRes.data.position.status, 'closed');
    assert.equal(closeRes.data.snapshot.openPositionsCount, 0);
    assert.equal(closeRes.data.snapshot.closedTradesCount, 1);
  });

  it('6. enforces strict cross-user data isolation, RBAC & multi-user session preservation on password change', async () => {
    const regB = await api('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'trader.beta@keepline.test',
        password: 'Password123',
        displayName: 'Beta Trader',
      },
    });
    assert.equal(regB.status, 201);
    tokenB = regB.data.token;
    cookieB = regB.sessionCookie!;
    csrfB = regB.data.csrfToken;

    // User B cannot delete User A's watchlist
    const delWl = await api(`/api/trading/watchlists/${watchlistIdA}`, {
      method: 'DELETE',
      cookie: cookieB,
      csrfToken: csrfB,
    });
    assert.equal(delWl.status, 404);

    // User B cannot close User A's position
    const closeOther = await api(`/api/trading/positions/${positionIdA}/close`, {
      method: 'POST',
      cookie: cookieB,
      csrfToken: csrfB,
      body: {},
    });
    assert.equal(closeOther.status, 404);

    // Non-admin User B cannot access /api/admin/overview
    const adminFail = await api('/api/admin/overview', { cookie: cookieB });
    assert.equal(adminFail.status, 403);

    // Changing password for User B rotates User B's session without affecting User A's active session
    const oldTokenB = tokenB;
    const chgPw = await api('/api/auth/change-password', {
      method: 'POST',
      cookie: cookieB,
      csrfToken: csrfB,
      body: { currentPassword: 'Password123', newPassword: 'Password456' },
    });
    assert.equal(chgPw.status, 200);
    assert.ok(chgPw.data.token);
    assert.notEqual(chgPw.data.token, oldTokenB);
    tokenB = chgPw.data.token;
    csrfB = chgPw.data.csrfToken;
    cookieB = chgPw.sessionCookie || cookieB;

    const oldTokenBRejected = await api('/api/auth/me', { token: oldTokenB });
    assert.equal(oldTokenBRejected.status, 401);

    const userAStillAlive = await api('/api/auth/me', { cookie: cookieA });
    assert.equal(userAStillAlive.status, 200);
  });

  it('7. completes academy lesson, passes chart drill, logs journal, runs causal backtest on real candles & rejects unavailable backtest', async () => {
    // Complete lesson les-1 (quiz correctIndex = 1)
    const lesRes = await api('/api/academy/lessons/les-1/complete', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: { answers: [1] },
    });
    assert.equal(lesRes.status, 200);
    assert.equal(lesRes.data.passed, true);
    assert.ok(lesRes.data.xpAwarded > 0);

    // Pass chart drill drl-1 (targetPrice 135.5)
    const drlRes = await api('/api/drills/drl-1/attempt', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: { answer: 135.5 },
    });
    assert.equal(drlRes.status, 200);
    assert.equal(drlRes.data.attempt.passed, true);

    // Reject javascript: screenshot URL in Journal
    const badJournalUrl = await api('/api/journal', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: {
        symbol: 'BTC-USD',
        setup: 'XSS Attempt',
        reasoning: 'Should reject non-https URL.',
        screenshotUrl: 'javascript:alert(1)',
      },
    });
    assert.equal(badJournalUrl.status, 400);

    // Create valid journal entry
    const jrnRes = await api('/api/journal', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: {
        symbol: 'BTC-USD',
        setup: 'BOS Pullback',
        reasoning: 'Entered on pullback into 15M EMA 20 with defined invalidation.',
        emotion: 'Focused',
        mistakes: 'None',
        lessonsLearned: 'Sticking to fixed 1% risk keeps execution calm.',
      },
    });
    assert.equal(jrnRes.status, 201);
    assert.equal(jrnRes.data.entry.symbol, 'BTC-USD');

    // Fetch strategies & run causal backtest on BTC-USD
    const strList = await api('/api/strategies', { cookie: cookieA });
    assert.equal(strList.status, 200);
    assert.ok(strList.data.strategies.length >= 1);
    strategyIdA = strList.data.strategies[0].id;

    // Unavailable symbol backtest returns 400 cleanly
    const btUnavailable = await api('/api/backtests', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: { strategyId: strategyIdA, symbol: 'NVDA', timeframe: '15M' },
    });
    assert.equal(btUnavailable.status, 400);

    const btRes = await api('/api/backtests', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: { strategyId: strategyIdA, symbol: 'BTC-USD', timeframe: '15M' },
    });
    assert.equal(btRes.status, 201);
    assert.ok(btRes.data.backtest.equityCurve.length >= 1);
    assert.ok(btRes.data.backtest.dataSourceLabel.includes('Coinbase Exchange Public'));

    // Leaderboard includes user A (has 1 closed trade)
    const lbRes = await api('/api/leaderboards?category=risk_adjusted', {
      cookie: cookieA,
    });
    assert.equal(lbRes.status, 200);
    assert.ok(lbRes.data.entries.some((e: { isSelf: boolean }) => e.isSelf));
  });

  it('8. blocks legacy admin self-claim, verifies designated super_admin after email verification, and tracks reset audit logs', async () => {
    const resetFail = await api('/api/trading/account/reset', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: { confirm: false },
    });
    assert.equal(resetFail.status, 400);

    const resetOk = await api('/api/trading/account/reset', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: { confirm: true },
    });
    assert.equal(resetOk.status, 200);
    assert.equal(resetOk.data.snapshot.account.cashBalance, 10000);
    assert.equal(resetOk.data.snapshot.account.resetCount, 1);

    // Self-claim elevation is permanently blocked (403)
    const claimRes = await api('/api/admin/claim', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: {},
    });
    assert.equal(claimRes.status, 403);

    // Designated Super Admin starts as 'member' before verification, then elevates strictly on verified email
    const regAdmin = await api('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'joshiaseem6@gmail.com',
        password: 'Password123',
        displayName: 'Aseem Joshi',
      },
    });
    assert.equal(regAdmin.status, 201);
    assert.equal(regAdmin.data.user.role, 'member');
    const adminCookie = regAdmin.sessionCookie!;
    const adminVerifyToken = regAdmin.data.devVerificationToken;

    // Cannot access admin endpoints prior to email verification
    const preVerifyAdmin = await api('/api/admin/analytics', { cookie: adminCookie });
    assert.equal(preVerifyAdmin.status, 403);

    const verifyAdmin = await api('/api/auth/verify-email', {
      method: 'POST',
      body: { token: adminVerifyToken },
    });
    assert.equal(verifyAdmin.status, 200);

    const meAdmin = await api('/api/auth/me', { cookie: adminCookie });
    assert.equal(meAdmin.status, 200);
    assert.equal(meAdmin.data.user.role, 'super_admin');
    const adminCsrf = meAdmin.data.csrfToken;

    // Super Admin can access analytics with INR=0 and USD=0 baseline
    const analytics = await api('/api/admin/analytics', { cookie: adminCookie });
    assert.equal(analytics.status, 200);
    assert.equal(analytics.data.financialAnalytics.byCurrency.INR.grossMinor, 0);
    assert.equal(analytics.data.financialAnalytics.byCurrency.USD.grossMinor, 0);

    const overview = await api('/api/admin/overview', { cookie: adminCookie });
    assert.equal(overview.status, 200);
    assert.ok(
      overview.data.auditLogs.some(
        (l: { action: string }) => l.action === 'paper_account_reset'
      )
    );
    assert.ok(
      overview.data.auditLogs.some(
        (l: { action: string }) => l.action === 'super_admin_provisioned'
      )
    );

    // Super Admin can assign staff role to User B, while non-super-admin cannot
    const roleAssign = await api(`/api/admin/users/${userAId}/role`, {
      method: 'PATCH',
      cookie: adminCookie,
      csrfToken: adminCsrf,
      body: { role: 'support_staff' },
    });
    assert.equal(roleAssign.status, 200);
    assert.equal(roleAssign.data.user.role, 'support_staff');

    const nonSuperRoleAssign = await api(`/api/admin/users/${userAId}/role`, {
      method: 'PATCH',
      cookie: cookieB,
      csrfToken: csrfB,
      body: { role: 'super_admin' },
    });
    assert.equal(nonSuperRoleAssign.status, 403);
  });

  it('9. enforces TOTP two-factor authentication setup and login verification', async () => {
    const setupRes = await api('/api/auth/mfa/setup', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: {},
    });
    assert.equal(setupRes.status, 200);
    const secret = setupRes.data.secret;
    assert.ok(secret);

    const code = generateTotpCode(secret);
    const enableRes = await api('/api/auth/mfa/enable', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: { code },
    });
    assert.equal(enableRes.status, 200);
    assert.equal(enableRes.data.mfaEnabled, true);

    // Login without MFA code must challenge with mfaRequired=true
    const missingCodeLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'trader.alpha@keepline.test', password: 'Password123' },
    });
    assert.equal(missingCodeLogin.status, 401);
    assert.equal(missingCodeLogin.data.mfaRequired, true);

    // Login with valid TOTP code succeeds
    const validLogin = await api('/api/auth/login', {
      method: 'POST',
      body: {
        email: 'trader.alpha@keepline.test',
        password: 'Password123',
        mfaCode: generateTotpCode(secret),
      },
    });
    assert.equal(validLogin.status, 200);
    tokenA = validLogin.data.token;
    csrfA = validLogin.data.csrfToken;
    cookieA = validLogin.sessionCookie!;
  });

  it('10. delivers 6-stage gamified Academy, timed challenge, quest claims, and 29 verified achievements', async () => {
    const ov = await api('/api/academy/overview', { cookie: cookieA });
    assert.equal(ov.status, 200);
    assert.equal(ov.data.stages.length, 6);
    assert.ok(ov.data.lessons.length >= 12);
    assert.ok(ov.data.challenges.length >= 3);

    // Start & submit timed challenge on les-1
    const startRes = await api('/api/academy/timed-challenge/start', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: { lessonId: 'les-1' },
    });
    assert.equal(startRes.status, 201);

    const submitRes = await api('/api/academy/timed-challenge/submit', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: { challengeId: startRes.data.challenge.id, answers: [1] },
    });
    assert.equal(submitRes.status, 200);
    assert.equal(submitRes.data.passed, true);
    assert.ok(submitRes.data.xpAwarded > 0);

    // Claim daily lesson quest (target = 1 lesson today -> already met)
    const dailyClaim = await api('/api/academy/challenges/chg-daily-lesson/claim', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: {},
    });
    assert.equal(dailyClaim.status, 200);
    assert.ok(dailyClaim.data.xpAwarded > 0);

    // 29 backend-verified achievements returned
    const prog = await api('/api/progression', { cookie: cookieA });
    assert.equal(prog.status, 200);
    assert.equal(prog.data.achievements.length, 29);
    assert.ok(prog.data.achievements.some((a: { unlocked: boolean }) => a.unlocked));
  });

  it('11. starts public Courses strictly empty, supports waitlist, admin private media & HMAC-verified INR payment/refunds', async () => {
    // Public catalog is strictly empty initially
    const emptyCourses = await api('/api/courses', { cookie: cookieB });
    assert.equal(emptyCourses.status, 200);
    assert.deepEqual(emptyCourses.data.courses, []);

    // Waitlist requires explicit consent
    const badWaitlist = await api('/api/courses/waitlist', {
      method: 'POST',
      cookie: cookieB,
      csrfToken: csrfB,
      body: { email: 'trader.beta@keepline.test', consent: false },
    });
    assert.equal(badWaitlist.status, 400);

    const okWaitlist = await api('/api/courses/waitlist', {
      method: 'POST',
      cookie: cookieB,
      csrfToken: csrfB,
      body: { email: 'trader.beta@keepline.test', consent: true },
    });
    assert.equal(okWaitlist.status, 201);

    // Sign in designated Super Admin to create draft course + upload private media + publish
    const adminLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'joshiaseem6@gmail.com', password: 'Password123' },
    });
    assert.equal(adminLogin.status, 200);
    const sCookie = adminLogin.sessionCookie!;
    const sCsrf = adminLogin.data.csrfToken;

    const draftCourse = await api('/api/admin/courses', {
      method: 'POST',
      cookie: sCookie,
      csrfToken: sCsrf,
      body: {
        title: 'Institutional Orderflow Execution',
        description: 'Structured video masterclass on orderflow, liquidity, and risk.',
        currency: 'INR',
        priceMinor: 499900,
      },
    });
    assert.equal(draftCourse.status, 201);
    const courseId = draftCourse.data.course.id;

    // Draft courses MUST NOT appear in public catalog
    const stillEmpty = await api('/api/courses', { cookie: cookieB });
    assert.equal(stillEmpty.data.courses.length, 0);

    // Add module & lesson
    const modRes = await api(`/api/admin/courses/${courseId}/modules`, {
      method: 'POST',
      cookie: sCookie,
      csrfToken: sCsrf,
      body: { title: 'Module 1: Liquidity Frameworks' },
    });
    assert.equal(modRes.status, 201);

    const lesRes = await api(`/api/admin/courses/${courseId}/lessons`, {
      method: 'POST',
      cookie: sCookie,
      csrfToken: sCsrf,
      body: {
        moduleId: modRes.data.module.id,
        title: 'Reading Bid-Ask Absorption',
        durationMinutes: 18,
        isFreePreview: false,
      },
    });
    assert.equal(lesRes.status, 201);
    const courseLessonId = lesRes.data.lesson.id;

    // Upload private binary MP4 video directly to private media store
    const videoRes = await fetch(
      `${baseUrl}/api/admin/courses/${courseId}/media?kind=video&lessonId=${courseLessonId}`,
      {
        method: 'POST',
        headers: {
          Cookie: sCookie,
          'X-CSRF-Token': sCsrf,
          'Content-Type': 'video/mp4',
          'X-Media-Mime': 'video/mp4',
          'X-Media-Filename': 'absorption.mp4',
        },
        body: Buffer.from('000000206674797069736f6d', 'hex'),
      }
    );
    assert.equal(videoRes.status, 201);

    // Publish course
    const pubRes = await api(`/api/admin/courses/${courseId}`, {
      method: 'PATCH',
      cookie: sCookie,
      csrfToken: sCsrf,
      body: { status: 'published' },
    });
    assert.equal(pubRes.status, 200);

    // Non-enrolled User B is blocked from streaming non-preview video (403)
    const blockedStream = await api(
      `/api/courses/${courseId}/lessons/${courseLessonId}/playback`,
      { cookie: cookieB }
    );
    assert.equal(blockedStream.status, 403);

    // Initiate INR checkout
    const checkout = await api(`/api/courses/${courseId}/checkout`, {
      method: 'POST',
      cookie: cookieB,
      csrfToken: csrfB,
      body: { gateway: 'razorpay' },
    });
    assert.equal(checkout.status, 201);
    const orderId = checkout.data.payment.orderId;

    // Unsigned / forged webhook must fail with 401
    const forgedHook = await api('/api/payments/webhook', {
      method: 'POST',
      body: { eventId: 'evt-bad', orderId, event: 'payment.captured' },
    });
    assert.equal(forgedHook.status, 401);

    // Valid HMAC-signed webhook settles payment & unlocks course enrollment
    const hookPayload = {
      eventId: 'evt-cap-1',
      orderId,
      gatewayPaymentId: 'pay_rzp_123',
      event: 'payment.captured',
    };
    const sig = crypto
      .createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET!)
      .update(JSON.stringify(hookPayload))
      .digest('hex');

    const hookRes = await fetch(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Webhook-Signature': sig,
      },
      body: JSON.stringify(hookPayload),
    });
    assert.equal(hookRes.status, 200);

    // Enrolled User B can now request signed playback URL & stream private video
    const playback = await api(
      `/api/courses/${courseId}/lessons/${courseLessonId}/playback`,
      { cookie: cookieB }
    );
    assert.equal(playback.status, 200);
    const stream = await fetch(`${baseUrl}${playback.data.url}`, {
      headers: { Cookie: cookieB },
    });
    assert.equal(stream.status, 200);

    // Admin Analytics strictly records INR gross=499900 and USD=0
    const finAnalytics = await api('/api/admin/analytics', { cookie: sCookie });
    assert.equal(finAnalytics.data.financialAnalytics.byCurrency.INR.grossMinor, 499900);
    assert.equal(finAnalytics.data.financialAnalytics.byCurrency.USD.grossMinor, 0);
  });

  it('12. persists Global Live Chat messages, enforces flood rate limit, and supports moderation mute/delete', async () => {
    const adminLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'joshiaseem6@gmail.com', password: 'Password123' },
    });
    const sCookie = adminLogin.sessionCookie!;
    const sCsrf = adminLogin.data.csrfToken;

    const msg1 = await api('/api/chat/messages', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: { body: 'Watching BTC-USD 15M liquidity sweep carefully.' },
    });
    assert.equal(msg1.status, 201);
    const msgId = msg1.data.message.id;

    // Duplicate spam blocked (429)
    const dupMsg = await api('/api/chat/messages', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: { body: 'Watching BTC-USD 15M liquidity sweep carefully.' },
    });
    assert.equal(dupMsg.status, 429);

    // Moderator mutes User A
    const muteRes = await api('/api/admin/chat/mute', {
      method: 'POST',
      cookie: sCookie,
      csrfToken: sCsrf,
      body: { userId: userAId, minutes: 30, reason: 'Testing mute' },
    });
    assert.equal(muteRes.status, 200);

    const mutedSend = await api('/api/chat/messages', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: { body: 'Should be blocked while muted' },
    });
    assert.equal(mutedSend.status, 403);

    // Moderator deletes message
    const delRes = await api(`/api/chat/messages/${msgId}`, {
      method: 'DELETE',
      cookie: sCookie,
      csrfToken: sCsrf,
    });
    assert.equal(delRes.status, 200);
  });

  it('13. updates Journal analytics, edits entries, exports CSV, and checks period leaderboards', async () => {
    const jList = await api('/api/journal', { cookie: cookieA });
    assert.equal(jList.status, 200);
    assert.ok(jList.data.analytics.totalEntries >= 1);
    const entryId = jList.data.entries[0].id;

    const editRes = await api(`/api/journal/${entryId}`, {
      method: 'PATCH',
      cookie: cookieA,
      csrfToken: csrfA,
      body: { followedPlan: true, executionQuality: 5, outcomeR: 2.1 },
    });
    assert.equal(editRes.status, 200);
    assert.equal(editRes.data.entry.outcomeR, 2.1);

    const csvRes = await fetch(`${baseUrl}/api/journal/export?format=csv`, {
      headers: { Cookie: cookieA },
    });
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.ok(csvText.includes('Symbol,Direction,Setup'));

    const lbProfit = await api('/api/leaderboards?category=profit&period=all', {
      cookie: cookieA,
    });
    assert.equal(lbProfit.status, 200);
    assert.ok(lbProfit.data.eligibilityNote.includes('unrealized'));
  });

  it('14. supports expanded desk timeframes, market depth, pending order/position edits, new drawings & deskWorkspace persistence', async () => {
    const tf1m = await api('/api/trading/market/candles/BTC-USD?timeframe=1M', {
      cookie: cookieA,
    });
    assert.equal(tf1m.status, 200);
    assert.equal(tf1m.data.timeframe, '1M');

    const tf1w = await api('/api/trading/market/candles/BTC-USD?timeframe=1W', {
      cookie: cookieA,
    });
    assert.equal(tf1w.status, 200);
    assert.equal(tf1w.data.timeframe, '1W');

    const depthRes = await api('/api/trading/market/depth/BTC-USD', {
      cookie: cookieA,
    });
    assert.equal(depthRes.status, 200);
    assert.equal(depthRes.data.symbol, 'BTC-USD');

    // Place pending limit order and modify it
    const pendRes = await api('/api/trading/orders', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: {
        symbol: 'BTC-USD',
        side: 'buy',
        type: 'limit',
        qty: 0.01,
        limitPrice: 50000,
      },
    });
    assert.equal(pendRes.status, 201);
    const pendingOrderId = pendRes.data.order.id;

    const modOrderRes = await api(`/api/trading/orders/${pendingOrderId}`, {
      method: 'PATCH',
      cookie: cookieA,
      csrfToken: csrfA,
      body: { limitPrice: 51000, stopLoss: 48000, takeProfit: 56000 },
    });
    assert.equal(modOrderRes.status, 200);
    assert.equal(modOrderRes.data.order.limitPrice, 51000);
    assert.equal(modOrderRes.data.order.stopLoss, 48000);

    await api(`/api/trading/orders/${pendingOrderId}`, {
      method: 'DELETE',
      cookie: cookieA,
      csrfToken: csrfA,
    });

    // Open a position and update SL/TP via PATCH /positions/:id
    const mktPos = await api('/api/trading/orders', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: { symbol: 'BTC-USD', side: 'buy', type: 'market', qty: 0.01 },
    });
    assert.equal(mktPos.status, 201);
    const posId = mktPos.data.position.id;

    const modPos = await api(`/api/trading/positions/${posId}`, {
      method: 'PATCH',
      cookie: cookieA,
      csrfToken: csrfA,
      body: { stopLoss: 55000, takeProfit: 79000 },
    });
    assert.equal(modPos.status, 200);
    assert.equal(modPos.data.position.stopLoss, 55000);
    assert.equal(modPos.data.position.takeProfit, 79000);

    await api(`/api/trading/positions/${posId}/close`, {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: {},
    });

    // Fibonacci & Rectangle drawings + clear by symbol
    const fibRes = await api('/api/trading/drawings', {
      method: 'POST',
      cookie: cookieA,
      csrfToken: csrfA,
      body: {
        symbol: 'BTC-USD',
        kind: 'fibonacci',
        p1: { index: 5, price: 62000, timestamp: 1700000000 },
        p2: { index: 20, price: 64000, timestamp: 1700010000 },
      },
    });
    assert.equal(fibRes.status, 201);
    assert.equal(fibRes.data.drawing.kind, 'fibonacci');

    const clrRes = await api('/api/trading/drawings/symbol/BTC-USD', {
      method: 'DELETE',
      cookie: cookieA,
      csrfToken: csrfA,
    });
    assert.equal(clrRes.status, 200);

    // Persist deskWorkspace settings per user
    const wsSave = await api('/api/auth/settings', {
      method: 'PATCH',
      cookie: cookieA,
      csrfToken: csrfA,
      body: {
        confirmBeforeOrder: true,
        deskWorkspace: {
          executionMode: 'compact',
          executionCollapsed: false,
          sidePanelOpen: true,
          sidePanelTab: 'depth',
          bottomPanelCollapsed: false,
          bottomPanelHeight: 240,
          chartType: 'hollow',
          indicators: {
            sma20: true,
            ema20: false,
            bb: true,
            vwap: true,
            volume: true,
            subPane: 'macd',
          },
          chartSettings: {
            showGrid: false,
            autoScale: true,
            logScale: false,
            showPositionLines: true,
            showOrderLines: true,
          },
          visibleToolbarTools: {
            compare: true,
            indicators: true,
            drawings: true,
            alerts: true,
            undoRedo: true,
          },
        },
      },
    });
    assert.equal(wsSave.status, 200);
    assert.equal(wsSave.data.settings.confirmBeforeOrder, true);
    assert.equal(wsSave.data.settings.deskWorkspace.chartType, 'hollow');
    assert.equal(wsSave.data.settings.deskWorkspace.indicators.subPane, 'macd');
  });
});
