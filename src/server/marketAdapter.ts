import WebSocket from 'ws';
import { logEvent } from './security.ts';
import type { CandlePoint, MarketFeedStatus, Timeframe } from './types.ts';

export interface LiveQuoteUpdate {
  symbol: string;
  price: number;
  prevClose: number | null;
  changePct: number | null;
  high24h: number | null;
  low24h: number | null;
  volume: string | null;
  feedStatus: MarketFeedStatus;
  providerName: string;
  feedTier: string;
  dataTimestamp: string | null;
  sessionNote: string;
}

export interface CandleFetchResult {
  symbol: string;
  timeframe: Timeframe;
  candles: CandlePoint[];
  feedStatus: MarketFeedStatus;
  providerName: string;
  feedTier: string;
  dataTimestamp: string | null;
  sessionNote: string;
  error?: string;
}

export interface TestMarketOverride {
  quotes: Record<string, LiveQuoteUpdate>;
  candles: Record<string, CandlePoint[]>;
}

let testOverride: TestMarketOverride | null = null;

export function setTestMarketDataOverride(override: TestMarketOverride | null): void {
  testOverride = override;
}

const CRYPTO_SYMBOLS = new Set(['BTC-USD', 'ETH-USD', 'SOL-USD']);
const EQUITY_SYMBOLS = new Set(['NVDA', 'AAPL', 'MSFT', 'SPY', 'QQQ']);
const FX_SYMBOLS = new Set(['EUR/USD']);

export function getEquityMarketSessionInfo(now = new Date()): {
  isOpen: boolean;
  sessionNote: string;
} {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);

    const weekday = parts.find((p) => p.type === 'weekday')?.value ?? 'Sat';
    const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
    const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    const mins = hour * 60 + minute;

    const isWeekday = !['Sat', 'Sun'].includes(weekday);
    const isRegular = isWeekday && mins >= 9 * 60 + 30 && mins < 16 * 60;

    return {
      isOpen: isRegular,
      sessionNote: isRegular
        ? 'US Regular Session Open (09:30–16:00 ET)'
        : 'US Equity Market Closed (Outside 09:30–16:00 ET)',
    };
  } catch {
    return {
      isOpen: false,
      sessionNote: 'US Equity Session Unknown',
    };
  }
}

export function getFxMarketSessionInfo(now = new Date()): {
  isOpen: boolean;
  sessionNote: string;
} {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      weekday: 'short',
      hour: '2-digit',
      hour12: false,
    }).formatToParts(now);

    const weekday = parts.find((p) => p.type === 'weekday')?.value ?? 'Sat';
    const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');

    const isClosed =
      weekday === 'Sat' ||
      (weekday === 'Fri' && hour >= 17) ||
      (weekday === 'Sun' && hour < 17);

    return {
      isOpen: !isClosed,
      sessionNote: isClosed
        ? 'Global FX Market Closed (Weekend)'
        : 'Global FX Interbank Session Open',
    };
  } catch {
    return { isOpen: true, sessionNote: 'Global FX Session' };
  }
}

function getAlpacaConfig() {
  const keyId = process.env.APCA_API_KEY_ID?.trim() || '';
  const secretKey = process.env.APCA_API_SECRET_KEY?.trim() || '';
  const feed =
    process.env.ALPACA_FEED?.trim().toLowerCase() === 'sip' ? 'sip' : 'iex';
  return {
    configured: Boolean(keyId && secretKey),
    keyId,
    secretKey,
    feed,
  };
}

function getTwelveDataKey(): string {
  return (
    process.env.TWELVEDATA_API_KEY?.trim() ||
    process.env.MARKET_DATA_API_KEY?.trim() ||
    ''
  );
}

export function getProviderHealthSummary() {
  const alpaca = getAlpacaConfig();
  const twelveKey = getTwelveDataKey();
  return {
    cryptoProvider: 'Coinbase Exchange Public REST + WebSocket',
    cryptoWsState: coinbaseWsState,
    cryptoLastTickAt: lastAnyCryptoTickAt,
    equityProvider: alpaca.configured
      ? `Alpaca Market Data (${alpaca.feed.toUpperCase()})`
      : twelveKey
        ? 'Twelve Data'
        : 'Unconfigured (Requires APCA_API_KEY_ID or TWELVEDATA_API_KEY)',
    fxProvider: twelveKey
      ? 'Twelve Data'
      : 'Unconfigured (Requires TWELVEDATA_API_KEY)',
    equitySession: getEquityMarketSessionInfo(),
    subscribedSymbols: Array.from(CRYPTO_SYMBOLS),
  };
}

// --- Caching & Reconnect State ---
interface CandleCacheEntry {
  candles: CandlePoint[];
  fetchedAtMs: number;
  dataTimestamp: string | null;
  providerName: string;
  feedTier: string;
}

const candleCache = new Map<string, CandleCacheEntry>();
const liveQuotes = new Map<string, LiveQuoteUpdate>();
const lastSymbolTickMs = new Map<string, number>();

let coinbaseWs: WebSocket | null = null;
let coinbaseWsState: 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected' =
  'idle';
let reconnectAttempt = 0;
let reconnectTimer: NodeJS.Timeout | null = null;
let watchdogTimer: NodeJS.Timeout | null = null;
let lastAnyCryptoTickAt: string | null = null;
let quoteListener: ((update: LiveQuoteUpdate) => void) | null = null;

function formatCompactVolume(vol: number, symbol: string): string {
  if (!Number.isFinite(vol) || vol <= 0) return '0';
  if (symbol.endsWith('-USD')) {
    return `${vol.toLocaleString('en-US', { maximumFractionDigits: 0 })} units`;
  }
  if (vol >= 1_000_000) return `${(vol / 1_000_000).toFixed(2)}M`;
  if (vol >= 1_000) return `${(vol / 1_000).toFixed(1)}K`;
  return String(Math.round(vol));
}

function formatTimeLabel(tsMs: number, tf: Timeframe): string {
  const d = new Date(tsMs);
  if (tf === '1D' || tf === '1W') {
    return `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(
      d.getUTCDate()
    ).padStart(2, '0')}`;
  }
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(
    d.getUTCMinutes()
  ).padStart(2, '0')}`;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = 7000
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Keepline-MarketData/1.0',
        ...headers,
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from market provider`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchCoinbaseCandles(
  symbol: string,
  timeframe: Timeframe
): Promise<CandleFetchResult> {
  const cacheKey = `${symbol}:${timeframe}`;
  const existing = candleCache.get(cacheKey);
  if (existing && Date.now() - existing.fetchedAtMs < 30_000) {
    const q = liveQuotes.get(symbol);
    return {
      symbol,
      timeframe,
      candles: existing.candles,
      feedStatus: q?.feedStatus ?? 'DELAYED',
      providerName: existing.providerName,
      feedTier: existing.feedTier,
      dataTimestamp: q?.dataTimestamp ?? existing.dataTimestamp,
      sessionNote: '24/7 Continuous Spot',
    };
  }

  const rawGranularity =
    timeframe === '1M'
      ? 60
      : timeframe === '5M'
        ? 300
        : timeframe === '15M' || timeframe === '30M'
          ? 900
          : timeframe === '1H' || timeframe === '4H'
            ? 3600
            : 86400;

  try {
    const raw = await fetchJsonWithTimeout<number[][]>(
      `https://api.exchange.coinbase.com/products/${encodeURIComponent(symbol)}/candles?granularity=${rawGranularity}`
    );

    if (!Array.isArray(raw) || raw.length === 0) {
      throw new Error('Empty candle array returned by Coinbase Exchange');
    }

    // Coinbase format: [time_sec, low, high, open, close, volume] descending
    const baseCandles: CandlePoint[] = raw
      .filter(
        (row) =>
          Array.isArray(row) &&
          row.length >= 6 &&
          row.every((v) => typeof v === 'number' && Number.isFinite(v))
      )
      .map((row) => {
        const tsMs = row[0] * 1000;
        return {
          time: formatTimeLabel(tsMs, timeframe),
          timestamp: tsMs,
          open: row[3],
          high: row[2],
          low: row[1],
          close: row[4],
          volume: Number(row[5].toFixed(2)),
        };
      })
      .sort((a, b) => a.timestamp - b.timestamp);

    const groupFactor =
      timeframe === '30M' ? 2 : timeframe === '4H' ? 4 : timeframe === '1W' ? 7 : 1;
    let candles = baseCandles;
    if (groupFactor > 1) {
      const grouped: CandlePoint[] = [];
      for (let i = 0; i < baseCandles.length; i += groupFactor) {
        const slice = baseCandles.slice(i, i + groupFactor);
        if (!slice.length) continue;
        grouped.push({
          time: formatTimeLabel(slice[0].timestamp, timeframe),
          timestamp: slice[0].timestamp,
          open: slice[0].open,
          high: Math.max(...slice.map((c) => c.high)),
          low: Math.min(...slice.map((c) => c.low)),
          close: slice[slice.length - 1].close,
          volume: Number(slice.reduce((acc, c) => acc + c.volume, 0).toFixed(2)),
        });
      }
      candles = grouped;
    }

    candles = candles.slice(-240);
    const latestTs = candles[candles.length - 1]?.timestamp;
    const dataTimestamp = latestTs ? new Date(latestTs).toISOString() : null;

    candleCache.set(cacheKey, {
      candles,
      fetchedAtMs: Date.now(),
      dataTimestamp,
      providerName: 'Coinbase Exchange Public',
      feedTier: '24/7 Spot Feed',
    });

    // Seed quote if WebSocket hasn't pushed a newer tick yet
    if (!liveQuotes.has(symbol) && candles.length > 0) {
      const last = candles[candles.length - 1];
      const refIdx = Math.max(0, candles.length - (timeframe === '15M' ? 96 : 2));
      const prevClose = candles[refIdx]?.close ?? last.open;
      const changePct =
        prevClose > 0
          ? Number((((last.close - prevClose) / prevClose) * 100).toFixed(2))
          : 0;
      liveQuotes.set(symbol, {
        symbol,
        price: last.close,
        prevClose,
        changePct,
        high24h: Math.max(...candles.slice(-24).map((c) => c.high)),
        low24h: Math.min(...candles.slice(-24).map((c) => c.low)),
        volume: formatCompactVolume(last.volume, symbol),
        feedStatus: coinbaseWsState === 'connected' ? 'LIVE' : 'DELAYED',
        providerName: 'Coinbase Exchange Public',
        feedTier: '24/7 Spot Feed',
        dataTimestamp,
        sessionNote: '24/7 Continuous Spot',
      });
    }

    const q = liveQuotes.get(symbol);
    return {
      symbol,
      timeframe,
      candles,
      feedStatus: q?.feedStatus ?? 'DELAYED',
      providerName: 'Coinbase Exchange Public',
      feedTier: '24/7 Spot Feed',
      dataTimestamp: q?.dataTimestamp ?? dataTimestamp,
      sessionNote: '24/7 Continuous Spot',
    };
  } catch (err) {
    logEvent('warn', 'coinbase_candles_error', {
      symbol,
      timeframe,
      error: String(err),
    });
    if (existing) {
      return {
        symbol,
        timeframe,
        candles: existing.candles,
        feedStatus: 'STALE DATA',
        providerName: existing.providerName,
        feedTier: existing.feedTier,
        dataTimestamp: existing.dataTimestamp,
        sessionNote: '24/7 Continuous Spot (Cached on Provider Error)',
        error: 'Provider refresh failed; showing last valid candle snapshot.',
      };
    }
    return {
      symbol,
      timeframe,
      candles: [],
      feedStatus: 'DISCONNECTED',
      providerName: 'Coinbase Exchange Public',
      feedTier: '24/7 Spot Feed',
      dataTimestamp: null,
      sessionNote: '24/7 Continuous Spot',
      error: 'Unable to reach Coinbase Exchange market API.',
    };
  }
}

async function fetchAlpacaCandles(
  symbol: string,
  timeframe: Timeframe
): Promise<CandleFetchResult> {
  const alpaca = getAlpacaConfig();
  const session = getEquityMarketSessionInfo();
  const feedTier =
    alpaca.feed === 'sip' ? 'SIP Consolidated' : 'IEX Real-Time';
  const cacheKey = `${symbol}:${timeframe}`;
  const existing = candleCache.get(cacheKey);

  if (existing && Date.now() - existing.fetchedAtMs < 30_000) {
    const q = liveQuotes.get(symbol);
    return {
      symbol,
      timeframe,
      candles: existing.candles,
      feedStatus: session.isOpen ? q?.feedStatus ?? 'LIVE' : 'MARKET CLOSED',
      providerName: 'Alpaca Market Data',
      feedTier,
      dataTimestamp: q?.dataTimestamp ?? existing.dataTimestamp,
      sessionNote: session.sessionNote,
    };
  }

  const tfMap: Record<Timeframe, string> = {
    '1M': '1Min',
    '5M': '5Min',
    '15M': '15Min',
    '30M': '30Min',
    '1H': '1Hour',
    '4H': '4Hour',
    '1D': '1Day',
    '1W': '1Week',
  };
  const tfParam = tfMap[timeframe] ?? '15Min';

  try {
    const lookbackDays =
      timeframe === '1W'
        ? 720
        : timeframe === '1D'
          ? 240
          : timeframe === '1M' || timeframe === '5M'
            ? 5
            : 21;
    const startIso = new Date(Date.now() - lookbackDays * 86400_000).toISOString();
    const url = `https://data.alpaca.markets/v2/stocks/bars?symbols=${encodeURIComponent(
      symbol
    )}&timeframe=${tfParam}&start=${encodeURIComponent(startIso)}&limit=240&feed=${alpaca.feed}`;

    const data = await fetchJsonWithTimeout<{
      bars?: Record<
        string,
        { t: string; o: number; h: number; l: number; c: number; v: number }[]
      >;
    }>(url, {
      'APCA-API-KEY-ID': alpaca.keyId,
      'APCA-API-SECRET-KEY': alpaca.secretKey,
    });

    const rawBars = data.bars?.[symbol] ?? [];
    if (!rawBars.length) {
      throw new Error('No historical bars returned by Alpaca');
    }

    const candles: CandlePoint[] = rawBars.map((b) => {
      const tsMs = Date.parse(b.t);
      return {
        time: formatTimeLabel(tsMs, timeframe),
        timestamp: tsMs,
        open: b.o,
        high: b.h,
        low: b.l,
        close: b.c,
        volume: b.v,
      };
    });

    const lastBar = rawBars[rawBars.length - 1];
    const prevBar = rawBars[Math.max(0, rawBars.length - 2)];
    const changePct =
      prevBar && prevBar.c > 0
        ? Number((((lastBar.c - prevBar.c) / prevBar.c) * 100).toFixed(2))
        : 0;
    const status: MarketFeedStatus = session.isOpen ? 'LIVE' : 'MARKET CLOSED';

    candleCache.set(cacheKey, {
      candles,
      fetchedAtMs: Date.now(),
      dataTimestamp: lastBar.t,
      providerName: 'Alpaca Market Data',
      feedTier,
    });

    liveQuotes.set(symbol, {
      symbol,
      price: lastBar.c,
      prevClose: prevBar?.c ?? lastBar.o,
      changePct,
      high24h: Math.max(...candles.slice(-24).map((c) => c.high)),
      low24h: Math.min(...candles.slice(-24).map((c) => c.low)),
      volume: formatCompactVolume(lastBar.v, symbol),
      feedStatus: status,
      providerName: 'Alpaca Market Data',
      feedTier,
      dataTimestamp: lastBar.t,
      sessionNote: session.sessionNote,
    });

    return {
      symbol,
      timeframe,
      candles,
      feedStatus: status,
      providerName: 'Alpaca Market Data',
      feedTier,
      dataTimestamp: lastBar.t,
      sessionNote: session.sessionNote,
    };
  } catch (err) {
    logEvent('warn', 'alpaca_candles_error', {
      symbol,
      timeframe,
      error: String(err),
    });
    if (existing) {
      return {
        symbol,
        timeframe,
        candles: existing.candles,
        feedStatus: 'STALE DATA',
        providerName: existing.providerName,
        feedTier: existing.feedTier,
        dataTimestamp: existing.dataTimestamp,
        sessionNote: session.sessionNote,
        error: 'Alpaca refresh error; showing last valid candles.',
      };
    }
    return {
      symbol,
      timeframe,
      candles: [],
      feedStatus: 'DISCONNECTED',
      providerName: 'Alpaca Market Data',
      feedTier,
      dataTimestamp: null,
      sessionNote: session.sessionNote,
      error: 'Unable to fetch historical data from Alpaca.',
    };
  }
}

async function fetchTwelveDataCandles(
  symbol: string,
  timeframe: Timeframe
): Promise<CandleFetchResult> {
  const apiKey = getTwelveDataKey();
  const isFx = FX_SYMBOLS.has(symbol);
  const session = isFx ? getFxMarketSessionInfo() : getEquityMarketSessionInfo();
  const cacheKey = `${symbol}:${timeframe}`;
  const existing = candleCache.get(cacheKey);

  if (existing && Date.now() - existing.fetchedAtMs < 45_000) {
    return {
      symbol,
      timeframe,
      candles: existing.candles,
      feedStatus: session.isOpen ? 'DELAYED' : 'MARKET CLOSED',
      providerName: 'Twelve Data',
      feedTier: 'Twelve Data REST',
      dataTimestamp: existing.dataTimestamp,
      sessionNote: session.sessionNote,
    };
  }

  const intervalMap: Record<Timeframe, string> = {
    '1M': '1min',
    '5M': '5min',
    '15M': '15min',
    '30M': '30min',
    '1H': '1h',
    '4H': '4h',
    '1D': '1day',
    '1W': '1week',
  };
  const interval = intervalMap[timeframe] ?? '15min';

  try {
    const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(
      symbol
    )}&interval=${interval}&outputsize=180&apikey=${encodeURIComponent(apiKey)}`;

    const data = await fetchJsonWithTimeout<{
      status?: string;
      message?: string;
      values?: {
        datetime: string;
        open: string;
        high: string;
        low: string;
        close: string;
        volume?: string;
      }[];
    }>(url);

    if (data.status === 'error' || !Array.isArray(data.values) || !data.values.length) {
      throw new Error(data.message || 'Empty series from Twelve Data');
    }

    const candles: CandlePoint[] = data.values
      .map((v) => {
        const tsMs = Date.parse(v.datetime.includes('T') ? v.datetime : `${v.datetime.replace(' ', 'T')}Z`);
        return {
          time: formatTimeLabel(tsMs, timeframe),
          timestamp: tsMs,
          open: Number(v.open),
          high: Number(v.high),
          low: Number(v.low),
          close: Number(v.close),
          volume: Number(v.volume || 0),
        };
      })
      .filter((c) => Number.isFinite(c.close) && Number.isFinite(c.timestamp))
      .sort((a, b) => a.timestamp - b.timestamp);

    const last = candles[candles.length - 1];
    const prev = candles[Math.max(0, candles.length - 2)];
    const dataTimestamp = last ? new Date(last.timestamp).toISOString() : null;
    const status: MarketFeedStatus = session.isOpen ? 'DELAYED' : 'MARKET CLOSED';

    candleCache.set(cacheKey, {
      candles,
      fetchedAtMs: Date.now(),
      dataTimestamp,
      providerName: 'Twelve Data',
      feedTier: 'Twelve Data REST',
    });

    if (last) {
      liveQuotes.set(symbol, {
        symbol,
        price: last.close,
        prevClose: prev?.close ?? last.open,
        changePct:
          prev && prev.close > 0
            ? Number((((last.close - prev.close) / prev.close) * 100).toFixed(2))
            : 0,
        high24h: Math.max(...candles.slice(-24).map((c) => c.high)),
        low24h: Math.min(...candles.slice(-24).map((c) => c.low)),
        volume: last.volume > 0 ? formatCompactVolume(last.volume, symbol) : 'Spot',
        feedStatus: status,
        providerName: 'Twelve Data',
        feedTier: 'Twelve Data REST',
        dataTimestamp,
        sessionNote: session.sessionNote,
      });
    }

    return {
      symbol,
      timeframe,
      candles,
      feedStatus: status,
      providerName: 'Twelve Data',
      feedTier: 'Twelve Data REST',
      dataTimestamp,
      sessionNote: session.sessionNote,
    };
  } catch (err) {
    logEvent('warn', 'twelvedata_candles_error', {
      symbol,
      timeframe,
      error: String(err),
    });
    if (existing) {
      return {
        symbol,
        timeframe,
        candles: existing.candles,
        feedStatus: 'STALE DATA',
        providerName: 'Twelve Data',
        feedTier: 'Twelve Data REST',
        dataTimestamp: existing.dataTimestamp,
        sessionNote: session.sessionNote,
        error: 'Twelve Data refresh failed; showing cached candles.',
      };
    }
    return {
      symbol,
      timeframe,
      candles: [],
      feedStatus: 'DISCONNECTED',
      providerName: 'Twelve Data',
      feedTier: 'Twelve Data REST',
      dataTimestamp: null,
      sessionNote: session.sessionNote,
      error: 'Unable to fetch data from Twelve Data.',
    };
  }
}

export async function getMarketCandles(
  symbol: string,
  timeframe: Timeframe
): Promise<CandleFetchResult> {
  if (testOverride) {
    const q = testOverride.quotes[symbol];
    const c = testOverride.candles[symbol] ?? [];
    if (!q) {
      return {
        symbol,
        timeframe,
        candles: [],
        feedStatus: 'DATA UNAVAILABLE',
        providerName: 'Test Fixture',
        feedTier: 'Unconfigured',
        dataTimestamp: null,
        sessionNote: 'No provider configured for symbol',
      };
    }
    return {
      symbol,
      timeframe,
      candles: c,
      feedStatus: q.feedStatus,
      providerName: q.providerName,
      feedTier: q.feedTier,
      dataTimestamp: q.dataTimestamp,
      sessionNote: q.sessionNote,
    };
  }

  if (CRYPTO_SYMBOLS.has(symbol)) {
    return fetchCoinbaseCandles(symbol, timeframe);
  }

  const alpaca = getAlpacaConfig();
  if (EQUITY_SYMBOLS.has(symbol) && alpaca.configured) {
    return fetchAlpacaCandles(symbol, timeframe);
  }

  const twelveKey = getTwelveDataKey();
  if ((EQUITY_SYMBOLS.has(symbol) || FX_SYMBOLS.has(symbol)) && twelveKey) {
    return fetchTwelveDataCandles(symbol, timeframe);
  }

  const session = FX_SYMBOLS.has(symbol)
    ? getFxMarketSessionInfo()
    : getEquityMarketSessionInfo();

  return {
    symbol,
    timeframe,
    candles: [],
    feedStatus: 'DATA UNAVAILABLE',
    providerName: 'Unconfigured',
    feedTier: FX_SYMBOLS.has(symbol)
      ? 'Requires TWELVEDATA_API_KEY'
      : 'Requires APCA_API_KEY_ID or TWELVEDATA_API_KEY',
    dataTimestamp: null,
    sessionNote: session.sessionNote,
    error: `Configure server market-data secrets to load real ${symbol} candles.`,
  };
}

export interface MarketDepthLevel {
  price: number;
  size: number;
  total: number;
}

export interface MarketDepthSnapshot {
  symbol: string;
  supported: boolean;
  providerName: string;
  reason?: string;
  timestamp: string | null;
  bids: MarketDepthLevel[];
  asks: MarketDepthLevel[];
}

export async function getMarketDepth(symbol: string): Promise<MarketDepthSnapshot> {
  if (testOverride) {
    return {
      symbol,
      supported: false,
      providerName: 'Test Fixture',
      reason: 'Orderbook depth unavailable in isolated test mode.',
      timestamp: null,
      bids: [],
      asks: [],
    };
  }
  if (!CRYPTO_SYMBOLS.has(symbol)) {
    return {
      symbol,
      supported: false,
      providerName: getAlpacaConfig().configured
        ? 'Alpaca Market Data'
        : getTwelveDataKey()
          ? 'Twelve Data'
          : 'Unconfigured',
      reason:
        'Level-2 orderbook depth is not available on the configured equities/FX feed tier.',
      timestamp: null,
      bids: [],
      asks: [],
    };
  }
  try {
    const data = await fetchJsonWithTimeout<{
      bids?: [string, string, number][];
      asks?: [string, string, number][];
    }>(`https://api.exchange.coinbase.com/products/${encodeURIComponent(symbol)}/book?level=2`, {}, 4500);
    let bidCum = 0;
    const bids = (data.bids ?? []).slice(0, 12).map(([p, s]) => {
      const price = Number(p);
      const size = Number(s);
      bidCum += size;
      return { price, size, total: Number(bidCum.toFixed(4)) };
    });
    let askCum = 0;
    const asks = (data.asks ?? []).slice(0, 12).map(([p, s]) => {
      const price = Number(p);
      const size = Number(s);
      askCum += size;
      return { price, size, total: Number(askCum.toFixed(4)) };
    });
    return {
      symbol,
      supported: true,
      providerName: 'Coinbase Exchange L2 Book',
      timestamp: new Date().toISOString(),
      bids,
      asks,
    };
  } catch {
    return {
      symbol,
      supported: false,
      providerName: 'Coinbase Exchange L2 Book',
      reason: 'Unable to fetch Level-2 depth snapshot right now.',
      timestamp: null,
      bids: [],
      asks: [],
    };
  }
}

export async function getLatestQuoteForSymbol(
  symbol: string
): Promise<LiveQuoteUpdate | null> {
  if (testOverride) {
    return testOverride.quotes[symbol] ?? null;
  }

  if (!liveQuotes.has(symbol)) {
    await getMarketCandles(symbol, '15M');
  }
  return liveQuotes.get(symbol) ?? null;
}

export async function refreshAllAvailableQuotes(): Promise<LiveQuoteUpdate[]> {
  if (testOverride) {
    return Object.values(testOverride.quotes);
  }

  const symbolsToRefresh = [...CRYPTO_SYMBOLS];
  if (getAlpacaConfig().configured) {
    symbolsToRefresh.push(...EQUITY_SYMBOLS);
  } else if (getTwelveDataKey()) {
    symbolsToRefresh.push(...EQUITY_SYMBOLS, ...FX_SYMBOLS);
  }

  await Promise.allSettled(
    symbolsToRefresh.map((sym) => getMarketCandles(sym, '15M'))
  );

  return Array.from(liveQuotes.values());
}

function updateLiveBucketCandle(symbol: string, price: number, tsIso: string) {
  const cacheKey = `${symbol}:15M`;
  const entry = candleCache.get(cacheKey);
  if (!entry || entry.candles.length === 0) return;

  const tsMs = Date.parse(tsIso);
  if (!Number.isFinite(tsMs)) return;

  const bucketMs = Math.floor(tsMs / (15 * 60 * 1000)) * (15 * 60 * 1000);
  const last = entry.candles[entry.candles.length - 1];

  if (bucketMs === last.timestamp) {
    last.close = price;
    last.high = Math.max(last.high, price);
    last.low = Math.min(last.low, price);
  } else if (bucketMs > last.timestamp) {
    entry.candles.push({
      time: formatTimeLabel(bucketMs, '15M'),
      timestamp: bucketMs,
      open: last.close,
      high: Math.max(last.close, price),
      low: Math.min(last.close, price),
      close: price,
      volume: 0,
    });
    if (entry.candles.length > 120) {
      entry.candles.shift();
    }
  }
  entry.dataTimestamp = tsIso;
}

function scheduleCoinbaseReconnect() {
  if (reconnectTimer) return;
  coinbaseWsState = 'reconnecting';
  for (const sym of CRYPTO_SYMBOLS) {
    const existing = liveQuotes.get(sym);
    if (existing) {
      existing.feedStatus = 'RECONNECTING';
    }
  }
  const delayMs = Math.min(30_000, 2000 * Math.pow(2, reconnectAttempt));
  reconnectAttempt += 1;
  logEvent('warn', 'coinbase_ws_reconnecting', { attempt: reconnectAttempt, delayMs });

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectCoinbaseWebSocket();
  }, delayMs);
}

function connectCoinbaseWebSocket() {
  if (testOverride) return;
  if (coinbaseWs && (coinbaseWs.readyState === WebSocket.OPEN || coinbaseWs.readyState === WebSocket.CONNECTING)) {
    return;
  }

  coinbaseWsState = 'connecting';
  try {
    const ws = new WebSocket('wss://ws-feed.exchange.coinbase.com');
    coinbaseWs = ws;

    ws.on('open', () => {
      coinbaseWsState = 'connected';
      reconnectAttempt = 0;
      logEvent('info', 'coinbase_ws_connected', {
        symbols: Array.from(CRYPTO_SYMBOLS),
      });
      ws.send(
        JSON.stringify({
          type: 'subscribe',
          product_ids: Array.from(CRYPTO_SYMBOLS),
          channels: ['ticker'],
        })
      );
    });

    ws.on('message', (rawBuf) => {
      try {
        const msg = JSON.parse(rawBuf.toString()) as {
          type?: string;
          product_id?: string;
          price?: string;
          open_24h?: string;
          high_24h?: string;
          low_24h?: string;
          volume_24h?: string;
          time?: string;
        };
        if (msg.type !== 'ticker' || !msg.product_id || !msg.price) return;
        const symbol = msg.product_id;
        if (!CRYPTO_SYMBOLS.has(symbol)) return;

        const price = Number(msg.price);
        if (!Number.isFinite(price) || price <= 0) return;

        const tsIso =
          msg.time && Number.isFinite(Date.parse(msg.time))
            ? new Date(msg.time).toISOString()
            : new Date().toISOString();

        const open24h = msg.open_24h ? Number(msg.open_24h) : null;
        const high24h = msg.high_24h ? Number(msg.high_24h) : null;
        const low24h = msg.low_24h ? Number(msg.low_24h) : null;
        const vol24h = msg.volume_24h ? Number(msg.volume_24h) : null;
        const changePct =
          open24h && open24h > 0
            ? Number((((price - open24h) / open24h) * 100).toFixed(2))
            : null;

        const update: LiveQuoteUpdate = {
          symbol,
          price,
          prevClose: open24h,
          changePct,
          high24h,
          low24h,
          volume: vol24h ? formatCompactVolume(vol24h, symbol) : null,
          feedStatus: 'LIVE',
          providerName: 'Coinbase Exchange Public',
          feedTier: '24/7 Real-Time Ticker',
          dataTimestamp: tsIso,
          sessionNote: '24/7 Continuous Spot',
        };

        liveQuotes.set(symbol, update);
        lastSymbolTickMs.set(symbol, Date.now());
        lastAnyCryptoTickAt = tsIso;
        updateLiveBucketCandle(symbol, price, tsIso);
        quoteListener?.(update);
      } catch {
        // Ignore malformed upstream message
      }
    });

    ws.on('error', (err) => {
      logEvent('warn', 'coinbase_ws_error', { error: String(err) });
    });

    ws.on('close', () => {
      coinbaseWs = null;
      if (coinbaseWsState !== 'idle') {
        scheduleCoinbaseReconnect();
      }
    });
  } catch (err) {
    logEvent('error', 'coinbase_ws_init_failed', { error: String(err) });
    scheduleCoinbaseReconnect();
  }
}

export function startSharedMarketStream(
  onQuote: (update: LiveQuoteUpdate) => void
): () => void {
  quoteListener = onQuote;
  void refreshAllAvailableQuotes();
  connectCoinbaseWebSocket();

  if (watchdogTimer) clearInterval(watchdogTimer);
  watchdogTimer = setInterval(() => {
    const now = Date.now();
    for (const sym of CRYPTO_SYMBOLS) {
      const q = liveQuotes.get(sym);
      const lastMs = lastSymbolTickMs.get(sym);
      if (q && q.feedStatus === 'LIVE' && lastMs && now - lastMs > 25_000) {
        q.feedStatus = coinbaseWsState === 'reconnecting' ? 'RECONNECTING' : 'STALE DATA';
      }
    }
  }, 5000);

  return () => {
    quoteListener = null;
    coinbaseWsState = 'idle';
    if (watchdogTimer) {
      clearInterval(watchdogTimer);
      watchdogTimer = null;
    }
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (coinbaseWs) {
      coinbaseWs.close();
      coinbaseWs = null;
    }
  };
}
