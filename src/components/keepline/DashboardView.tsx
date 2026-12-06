import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Coins,
  Radio,
  Target,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../lib/apiClient';
import type {
  CandlePoint,
  MarketFeedStatus,
  PaperAccount,
  Position,
  Timeframe,
  Trade,
  Watchlist,
} from '../../server/types';
import {
  formatCurrency,
  formatDataTimestamp,
  formatPct,
  formatPrice,
} from '../../utils/format';
import type { KeeplinePage } from '../layout/KeeplineShell';
import { InteractiveSurface } from '../particles/InteractiveSurface';
import { FeedStatusBadge } from './FeedStatusBadge';

export interface LiveInstrumentRow {
  symbol: string;
  name: string;
  assetClass: string;
  price: number | null;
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

interface PortfolioPayload {
  snapshot: {
    account: PaperAccount;
    equity: number;
    unrealizedPnl: number;
    exposure: number;
    buyingPower: number;
    openPositionsCount: number;
    closedTradesCount: number;
    winRate: number;
    hasStaleMarks: boolean;
    lastPriceTimestamp: string | null;
  };
  openPositions: Position[];
  closedPositions: Position[];
  trades: Trade[];
  equityCurve: { label: string; equity: number }[];
}

interface DashboardViewProps {
  instruments: LiveInstrumentRow[];
  onNavigate: (page: KeeplinePage) => void;
  onSelectSymbolForDesk: (symbol: string) => void;
}

function computeSma(values: number[], period: number): (number | null)[] {
  return values.map((_, idx) => {
    if (idx < period - 1) return null;
    const slice = values.slice(idx - period + 1, idx + 1);
    return slice.reduce((a, b) => a + b, 0) / period;
  });
}

function computeEma(values: number[], period: number): number[] {
  const k = 2 / (period + 1);
  const out: number[] = [];
  let prev = values[0] ?? 0;
  for (let i = 0; i < values.length; i++) {
    prev = i === 0 ? values[0] : values[i] * k + prev * (1 - k);
    out.push(prev);
  }
  return out;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  instruments,
  onNavigate,
  onSelectSymbolForDesk,
}) => {
  const { session } = useAuth();
  const [portfolio, setPortfolio] = useState<PortfolioPayload | null>(null);
  const [watchlists, setWatchlists] = useState<Watchlist[]>([]);
  const [missions, setMissions] = useState<
    { id: string; title: string; progress: number; target: number; claimed: boolean }[]
  >([]);
  const [achievements, setAchievements] = useState<
    { id: string; title: string; unlocked: boolean; tier: string }[]
  >([]);
  const [lessonsDone, setLessonsDone] = useState({ done: 0, total: 10 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Primary Chart State
  const [chartSymbol, setChartSymbol] = useState<string>('BTC-USD');
  const [timeframe, setTimeframe] = useState<Timeframe>('15M');
  const [candles, setCandles] = useState<CandlePoint[]>([]);
  const [chartMeta, setChartMeta] = useState<{
    feedStatus: MarketFeedStatus;
    providerName: string;
    feedTier: string;
    dataTimestamp: string | null;
    sessionNote: string;
    error?: string;
  } | null>(null);
  const [chartLoading, setChartLoading] = useState(false);
  const [showSma, setShowSma] = useState(true);
  const [showEma, setShowEma] = useState(true);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const [p, w, prog, acad] = await Promise.all([
          apiRequest<PortfolioPayload>('/api/trading/portfolio'),
          apiRequest<{ watchlists: Watchlist[] }>('/api/trading/watchlists'),
          apiRequest<{
            missions: {
              id: string;
              title: string;
              progress: number;
              target: number;
              claimed: boolean;
            }[];
            achievements: {
              id: string;
              title: string;
              unlocked: boolean;
              tier: string;
            }[];
          }>('/api/progression'),
          apiRequest<{
            lessons: { id: string }[];
            progress: { completed: boolean }[];
          }>('/api/academy'),
        ]);
        if (!active) return;
        setPortfolio(p);
        setWatchlists(w.watchlists);
        setMissions(prog.missions);
        setAchievements(prog.achievements);
        setLessonsDone({
          done: acad.progress.filter((x) => x.completed).length,
          total: acad.lessons.length,
        });
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Load failed.');
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    setChartLoading(true);
    setHoverIdx(null);
    void apiRequest<{
      instrument: LiveInstrumentRow;
      candles: CandlePoint[];
      error?: string;
    }>(`/api/trading/market/candles/${encodeURIComponent(chartSymbol)}?timeframe=${timeframe}`)
      .then((res) => {
        if (!active) return;
        setCandles(res.candles);
        setChartMeta({
          feedStatus: res.instrument.feedStatus,
          providerName: res.instrument.providerName,
          feedTier: res.instrument.feedTier,
          dataTimestamp: res.instrument.dataTimestamp,
          sessionNote: res.instrument.sessionNote,
          error: res.error,
        });
      })
      .catch((err) => {
        if (!active) return;
        setCandles([]);
        setChartMeta({
          feedStatus: 'DISCONNECTED',
          providerName: 'Market Feed',
          feedTier: 'Unavailable',
          dataTimestamp: null,
          sessionNote: err instanceof Error ? err.message : 'Connection failed',
        });
      })
      .finally(() => {
        if (active) setChartLoading(false);
      });
    return () => {
      active = false;
    };
  }, [chartSymbol, timeframe]);

  const activeInst = useMemo(
    () => instruments.find((i) => i.symbol === chartSymbol) ?? null,
    [instruments, chartSymbol]
  );

  const syncedCandles = useMemo(() => {
    if (candles.length === 0) return candles;
    if (activeInst?.price && activeInst.feedStatus === 'LIVE') {
      const next = [...candles];
      const last = { ...next[next.length - 1] };
      last.close = activeInst.price;
      last.high = Math.max(last.high, activeInst.price);
      last.low = Math.min(last.low, activeInst.price);
      next[next.length - 1] = last;
      return next;
    }
    return candles;
  }, [candles, activeInst?.price, activeInst?.feedStatus]);

  const visibleCandles = useMemo(
    () => syncedCandles.slice(-60),
    [syncedCandles]
  );

  const indicators = useMemo(() => {
    const closes = visibleCandles.map((c) => c.close);
    return {
      sma20: computeSma(closes, 20),
      ema20: computeEma(closes, 20),
    };
  }, [visibleCandles]);

  if (loading) {
    return (
      <div className="space-y-8 pt-6">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          <div className="h-72 animate-pulse rounded-2xl bg-white/[0.04] lg:col-span-7" />
          <div className="h-72 animate-pulse rounded-2xl bg-white/[0.05] lg:col-span-5" />
        </div>
        <div className="h-24 animate-pulse border-t border-white/[0.1]" />
      </div>
    );
  }

  if (error || !portfolio || !session) {
    return (
      <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-5 text-sm text-red-200">
        {error || 'Unable to load dashboard.'}
      </div>
    );
  }

  const { snapshot, trades, equityCurve, openPositions } = portfolio;
  const netSessionPnl = snapshot.unrealizedPnl + snapshot.account.realizedPnl;
  const totalReturnPct =
    ((snapshot.equity - snapshot.account.initialBalance) /
      snapshot.account.initialBalance) *
    100;
  const riskExposurePct =
    snapshot.equity > 0 ? (snapshot.exposure / snapshot.equity) * 100 : 0;

  const coreWatchlist = watchlists[0]?.items ?? [];
  const priceMap = new Map(instruments.map((i) => [i.symbol, i]));

  const currentFeedStatus: MarketFeedStatus =
    activeInst?.feedStatus ?? chartMeta?.feedStatus ?? 'DATA UNAVAILABLE';
  const currentProvider =
    activeInst?.providerName ?? chartMeta?.providerName ?? 'Unconfigured';
  const currentTier = activeInst?.feedTier ?? chartMeta?.feedTier ?? '';
  const currentTimestamp =
    activeInst?.dataTimestamp ?? chartMeta?.dataTimestamp ?? null;
  const currentSessionNote =
    activeInst?.sessionNote ?? chartMeta?.sessionNote ?? '';

  // SVG Chart Geometry
  const svgW = 760;
  const svgH = 310;
  const padL = 10;
  const padR = 70;
  const padT = 16;
  const padB = 26;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const loPrice = visibleCandles.length
    ? Math.min(...visibleCandles.map((c) => c.low))
    : 0;
  const hiPrice = visibleCandles.length
    ? Math.max(...visibleCandles.map((c) => c.high))
    : 100;
  const priceSpan = Math.max(hiPrice - loPrice, (hiPrice || 1) * 0.004);
  const minP = loPrice - priceSpan * 0.1;
  const maxP = hiPrice + priceSpan * 0.1;
  const maxVol = Math.max(1, ...visibleCandles.map((c) => c.volume));
  const stepX = plotW / Math.max(1, visibleCandles.length);
  const toY = (p: number) =>
    padT + plotH - ((p - minP) / Math.max(1e-9, maxP - minP)) * plotH;

  const hoveredCandle =
    hoverIdx !== null
      ? visibleCandles[hoverIdx]
      : visibleCandles[visibleCandles.length - 1];

  // Equity Curve SVG geometry (strictly real trades)
  const eqValues = equityCurve.map((e) => e.equity);
  const minEq = eqValues.length ? Math.min(...eqValues) * 0.995 : 9900;
  const maxEq = eqValues.length ? Math.max(...eqValues) * 1.005 : 10100;
  const spanEq = Math.max(10, maxEq - minEq);
  const eqW = 360;
  const eqH = 108;
  const eqPath = equityCurve
    .map((pt, idx) => {
      const x =
        equityCurve.length <= 1
          ? eqW * 0.5
          : 10 + (idx / (equityCurve.length - 1)) * (eqW - 20);
      const y = eqH - 12 - ((pt.equity - minEq) / spanEq) * (eqH - 24);
      return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');

  const renderLineSeries = (values: (number | null)[], color: string) => {
    const pts: string[] = [];
    visibleCandles.forEach((_, idx) => {
      const val = values[idx];
      if (val === null || val === undefined) return;
      const x = padL + idx * stepX + stepX * 0.5;
      const y = toY(val);
      pts.push(`${pts.length === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`);
    });
    if (pts.length < 2) return null;
    return <path d={pts.join(' ')} fill="none" stroke={color} strokeWidth="1.25" />;
  };

  const trackedRows = coreWatchlist
    .map((item) => priceMap.get(item.symbol))
    .filter((x): x is LiveInstrumentRow => Boolean(x))
    .slice(0, 4);

  return (
    <div className="space-y-12">
      {/* 1. Asymmetric Editorial Hero Stage + Floating Translucent Watch Card */}
      <section className="grid grid-cols-1 items-center gap-10 pt-3 lg:grid-cols-12 lg:gap-12">
        {/* Left Editorial Stage */}
        <div className="space-y-6 lg:col-span-7">
          <div className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] text-slate-300/80">
            <Radio className="h-3.5 w-3.5 text-[#E56B4E]" />
            <span>
              {session.profile.displayName} ·{' '}
              {currentFeedStatus === 'LIVE'
                ? `${currentProvider} Live`
                : 'Paper Execution Desk'}
            </span>
          </div>

          <h1 className="text-balance font-display text-4xl font-semibold leading-[1.03] tracking-[-0.025em] text-white sm:text-5xl lg:text-[54px]">
            Markets move fast.
            <br />
            Discipline compounds.
          </h1>

          <p className="max-w-lg text-sm leading-relaxed text-slate-200/80 sm:text-[15px]">
            Real-time market telemetry, $10,000 paper-trading risk enforcement,
            and causal strategy validation inside one calm workspace.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => {
                onSelectSymbolForDesk(chartSymbol);
                onNavigate('trading');
              }}
              className="inline-flex items-center gap-2 rounded-full bg-[#E56B4E] px-5 py-2.5 text-xs font-semibold text-white shadow-[0_12px_28px_-8px_rgba(229,107,78,0.55)] transition-colors hover:bg-[#ef795d] sm:text-sm whitespace-nowrap shrink-0"
            >
              <span>Open Trading Desk</span>
              <ArrowUpRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('academy')}
              className="inline-flex items-center rounded-full bg-white px-5 py-2.5 text-xs font-semibold text-[#08101c] transition-colors hover:bg-slate-100 sm:text-sm whitespace-nowrap shrink-0"
            >
              Explore Academy
            </button>
          </div>
        </div>

        {/* Right Floating Translucent Watchlist Stack Card */}
        <div className="lg:col-span-5">
          <InteractiveSurface
            tone="gold"
            lift={false}
            className="keepline-glass-card rounded-2xl p-5"
          >
            <div className="flex items-center justify-between pb-3.5">
              <div className="flex items-center gap-2 text-xs text-slate-200/90">
                <Activity className="h-3.5 w-3.5 text-[#E56B4E]" />
                <span className="font-medium">Core Watchlist · Live Tape</span>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('watchlist')}
                className="text-xs font-medium text-slate-300 hover:text-white"
              >
                Manage
              </button>
            </div>

            <div className="space-y-2.5">
              {trackedRows.length === 0 ? (
                <div className="rounded-xl border border-white/[0.08] bg-[#07101d]/55 p-4 text-xs text-slate-400">
                  No instruments pinned in your core watchlist yet.
                </div>
              ) : (
                trackedRows.map((inst) => {
                  const selected = chartSymbol === inst.symbol;
                  return (
                    <button
                      key={inst.symbol}
                      type="button"
                      onClick={() => setChartSymbol(inst.symbol)}
                      className={`flex w-full items-center justify-between rounded-xl border px-4 py-3 text-left transition-colors ${
                        selected
                          ? 'border-[#E56B4E]/50 bg-[#0b182a]/85'
                          : 'border-white/[0.1] bg-[#07101d]/55 hover:border-white/25'
                      }`}
                    >
                      <div className="min-w-0 pr-3">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-white">
                            {inst.symbol}
                          </span>
                          <FeedStatusBadge status={inst.feedStatus} compact />
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-slate-400">
                          {inst.name}
                        </div>
                      </div>

                      <div className="text-right font-mono tabular-nums shrink-0">
                        <div className="text-sm font-semibold text-white">
                          {inst.price !== null
                            ? `$${formatPrice(inst.price)}`
                            : '—'}
                        </div>
                        <div
                          className={`text-[11px] ${
                            inst.changePct === null
                              ? 'text-slate-400'
                              : inst.changePct >= 0
                                ? 'text-emerald-400'
                                : 'text-red-400'
                          }`}
                        >
                          {formatPct(inst.changePct)}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            <div className="mt-4 flex items-center justify-between gap-3 pt-1">
              <button
                type="button"
                onClick={() => {
                  onSelectSymbolForDesk(chartSymbol);
                  onNavigate('trading');
                }}
                className="w-full rounded-full bg-[#E56B4E] px-4 py-2.5 text-center text-xs font-semibold text-white shadow-[0_10px_24px_-8px_rgba(229,107,78,0.55)] transition-colors hover:bg-[#ef795d]"
              >
                Trade {chartSymbol} on Desk
              </button>
            </div>
          </InteractiveSurface>
        </div>
      </section>

      {/* 2. Bottom-Anchored 5-Column Open Architectural Metric Strip */}
      <section
        aria-label="Account summary metrics"
        className="grid grid-cols-2 gap-6 border-t border-white/[0.14] pt-6 md:grid-cols-5"
      >
        <div className="relative">
          <div
            className="absolute -top-[25px] left-0 h-[2px] w-24 bg-[#E56B4E]"
            aria-hidden="true"
          />
          <div className="flex items-center gap-2 text-xs font-medium text-[#E56B4E]">
            <Wallet className="h-3.5 w-3.5" />
            <span>Portfolio Equity</span>
          </div>
          <div className="mt-2 font-mono text-xl font-semibold text-white tabular-nums sm:text-2xl">
            {formatCurrency(snapshot.equity)}
          </div>
          <div className="mt-1 font-mono text-xs text-slate-300/80 tabular-nums">
            Return{' '}
            <span
              className={
                totalReturnPct >= 0 ? 'text-emerald-400' : 'text-red-400'
              }
            >
              {formatPct(totalReturnPct)}
            </span>
          </div>
        </div>

        <div>
          <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
            <Coins className="h-3.5 w-3.5 text-slate-400" />
            <span>Available Cash</span>
          </div>
          <div className="mt-2 font-mono text-xl font-semibold text-white tabular-nums sm:text-2xl">
            {formatCurrency(snapshot.buyingPower)}
          </div>
          <div className="mt-1 font-mono text-xs text-slate-400 tabular-nums">
            Initial {formatCurrency(snapshot.account.initialBalance)}
          </div>
        </div>

        <div>
          <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
            <Activity className="h-3.5 w-3.5 text-slate-400" />
            <span>Market Exposure</span>
          </div>
          <div className="mt-2 font-mono text-xl font-semibold text-white tabular-nums sm:text-2xl">
            {formatCurrency(snapshot.exposure)}
          </div>
          <div className="mt-1 font-mono text-xs text-slate-400 tabular-nums">
            {riskExposurePct.toFixed(1)}% deployed · {openPositions.length} open
          </div>
        </div>

        <div>
          <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
            <TrendingUp className="h-3.5 w-3.5 text-slate-400" />
            <span>Net Session P&amp;L</span>
          </div>
          <div
            className={`mt-2 font-mono text-xl font-semibold tabular-nums sm:text-2xl ${
              netSessionPnl >= 0 ? 'text-emerald-400' : 'text-red-400'
            }`}
          >
            {formatCurrency(netSessionPnl, true)}
          </div>
          <div className="mt-1 font-mono text-xs text-slate-400 tabular-nums">
            Realized {formatCurrency(snapshot.account.realizedPnl, true)}
          </div>
        </div>

        <div className="col-span-2 md:col-span-1">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
            <Target className="h-3.5 w-3.5 text-slate-400" />
            <span>Win Rate &amp; Sample</span>
          </div>
          <div className="mt-2 font-mono text-xl font-semibold text-white tabular-nums sm:text-2xl">
            {snapshot.closedTradesCount > 0 ? `${snapshot.winRate}%` : '—'}
          </div>
          <div className="mt-1 font-mono text-xs text-slate-400 tabular-nums">
            {trades.length} fills · {snapshot.closedTradesCount} closed
          </div>
        </div>
      </section>

      {/* 3. Interactive Live Chart Stage & Verified Equity / Discipline Panel */}
      <section className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Live OHLCV Chart */}
        <InteractiveSurface
          tone="blue"
          lift={false}
          className="keepline-glass-card rounded-2xl p-5 xl:col-span-8"
        >
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.1] pb-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-3">
                <select
                  aria-label="Chart symbol"
                  value={chartSymbol}
                  onChange={(e) => setChartSymbol(e.target.value)}
                  className="rounded-lg border border-white/15 bg-[#07101d]/90 px-3 py-1.5 font-mono text-xs font-semibold text-white outline-none focus:border-[#E56B4E]"
                >
                  {instruments.map((inst) => (
                    <option key={inst.symbol} value={inst.symbol}>
                      {inst.symbol} — {inst.name}
                    </option>
                  ))}
                </select>

                <span className="font-mono text-xl font-semibold text-white tabular-nums">
                  {activeInst?.price !== null && activeInst?.price !== undefined
                    ? `$${formatPrice(activeInst.price)}`
                    : '—'}
                </span>

                {activeInst?.changePct !== null &&
                  activeInst?.changePct !== undefined && (
                    <span
                      className={`font-mono text-xs tabular-nums ${
                        activeInst.changePct >= 0
                          ? 'text-emerald-400'
                          : 'text-red-400'
                      }`}
                    >
                      {formatPct(activeInst.changePct)}
                    </span>
                  )}

                <FeedStatusBadge status={currentFeedStatus} />
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-slate-400">
                <span>
                  {currentProvider}
                  {currentTier ? ` · ${currentTier}` : ''}
                </span>
                <span aria-hidden="true">·</span>
                <span>{formatDataTimestamp(currentTimestamp)}</span>
                {currentSessionNote && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-400/80">{currentSessionNote}</span>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowSma((v) => !v)}
                className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] ${
                  showSma
                    ? 'border-[#5B8DEF]/50 bg-[#5B8DEF]/10 text-blue-200'
                    : 'border-white/10 text-slate-400 hover:text-slate-200'
                }`}
              >
                SMA 20
              </button>
              <button
                type="button"
                onClick={() => setShowEma((v) => !v)}
                className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] ${
                  showEma
                    ? 'border-[#D4AF37]/50 bg-[#D4AF37]/10 text-amber-200'
                    : 'border-white/10 text-slate-400 hover:text-slate-200'
                }`}
              >
                EMA 20
              </button>
              <span className="mx-1 h-4 w-[1px] bg-white/15" aria-hidden="true" />
              {(['15M', '1H', '4H', '1D'] as Timeframe[]).map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setTimeframe(tf)}
                  className={`rounded-lg px-2.5 py-1 font-mono text-[11px] font-medium whitespace-nowrap ${
                    timeframe === tf
                      ? 'bg-white/[0.12] text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-2.5 flex min-h-[20px] flex-wrap items-center gap-4 font-mono text-[11px] tabular-nums text-slate-400">
            {hoveredCandle ? (
              <>
                <span className="text-slate-200">{hoveredCandle.time}</span>
                <span>O {formatPrice(hoveredCandle.open)}</span>
                <span>H {formatPrice(hoveredCandle.high)}</span>
                <span>L {formatPrice(hoveredCandle.low)}</span>
                <span>C {formatPrice(hoveredCandle.close)}</span>
                <span>Vol {hoveredCandle.volume}</span>
              </>
            ) : (
              <span>
                {chartLoading
                  ? 'Fetching verified exchange bars...'
                  : 'No candle data loaded for selected instrument.'}
              </span>
            )}
          </div>

          {chartLoading ? (
            <div className="mt-3 flex h-[310px] items-center justify-center rounded-xl border border-dashed border-white/[0.1] text-xs text-slate-400">
              Loading market bars from {currentProvider}...
            </div>
          ) : visibleCandles.length === 0 ? (
            <div className="mt-3 flex h-[310px] flex-col items-center justify-center rounded-xl border border-dashed border-white/[0.12] bg-[#07101d]/60 px-6 text-center">
              <FeedStatusBadge status={currentFeedStatus} />
              <p className="mt-3 max-w-md text-sm font-medium text-slate-100">
                Real-time and historical bars for {chartSymbol} are unavailable.
              </p>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">
                {chartMeta?.error ||
                  'Keepline never fabricates placeholder equity or FX prices. Configure server provider keys (APCA_API_KEY_ID or TWELVEDATA_API_KEY) or inspect live 24/7 Coinbase Exchange pairs.'}
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {['BTC-USD', 'ETH-USD', 'SOL-USD'].map((sym) => (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => setChartSymbol(sym)}
                    className="rounded-full border border-[#E56B4E]/50 bg-[#E56B4E]/15 px-3.5 py-1.5 font-mono text-xs text-white hover:bg-[#E56B4E]/25"
                  >
                    Switch to {sym} (Live)
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <svg
              ref={svgRef}
              viewBox={`0 0 ${svgW} ${svgH}`}
              onMouseMove={(e) => {
                if (!svgRef.current) return;
                const rect = svgRef.current.getBoundingClientRect();
                const relX = ((e.clientX - rect.left) / rect.width) * svgW;
                const idx = Math.floor((relX - padL) / stepX);
                setHoverIdx(
                  idx >= 0 && idx < visibleCandles.length ? idx : null
                );
              }}
              onMouseLeave={() => setHoverIdx(null)}
              className="mt-2 h-[310px] w-full cursor-crosshair select-none"
              role="img"
              aria-label={`${chartSymbol} ${timeframe} market chart`}
            >
              {[0, 0.25, 0.5, 0.75, 1].map((r) => {
                const lvl = minP + (maxP - minP) * r;
                const y = toY(lvl);
                return (
                  <g key={r}>
                    <line
                      x1={padL}
                      y1={y}
                      x2={svgW - padR}
                      y2={y}
                      stroke="rgba(255,255,255,0.07)"
                      strokeDasharray="3 4"
                    />
                    <text
                      x={svgW - padR + 8}
                      y={y + 3}
                      fill="#94A3B8"
                      fontSize="10"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {formatPrice(lvl)}
                    </text>
                  </g>
                );
              })}

              {visibleCandles.map((c, idx) => {
                const x = padL + idx * stepX + stepX * 0.24;
                const vh = (c.volume / maxVol) * 32;
                return (
                  <rect
                    key={`dv-${idx}`}
                    x={x}
                    y={padT + plotH - vh}
                    width={Math.max(2, stepX * 0.52)}
                    height={vh}
                    fill={
                      c.close >= c.open
                        ? 'rgba(16,185,129,0.18)'
                        : 'rgba(239,68,68,0.16)'
                    }
                  />
                );
              })}

              {visibleCandles.map((c, idx) => {
                const cx = padL + idx * stepX + stepX * 0.5;
                const up = c.close >= c.open;
                const col = up ? '#10B981' : '#EF4444';
                const top = Math.min(toY(c.open), toY(c.close));
                const h = Math.max(1.5, Math.abs(toY(c.close) - toY(c.open)));
                const w = Math.max(2.5, stepX * 0.56);
                return (
                  <g key={`dc-${idx}`}>
                    <line
                      x1={cx}
                      y1={toY(c.high)}
                      x2={cx}
                      y2={toY(c.low)}
                      stroke={col}
                      strokeWidth="1.15"
                    />
                    <rect
                      x={cx - w * 0.5}
                      y={top}
                      width={w}
                      height={h}
                      fill={col}
                    />
                  </g>
                );
              })}

              {showSma && renderLineSeries(indicators.sma20, '#5B8DEF')}
              {showEma && renderLineSeries(indicators.ema20, '#D4AF37')}

              {hoverIdx !== null && visibleCandles[hoverIdx] && (
                <line
                  x1={padL + hoverIdx * stepX + stepX * 0.5}
                  y1={padT}
                  x2={padL + hoverIdx * stepX + stepX * 0.5}
                  y2={padT + plotH}
                  stroke="rgba(226,232,240,0.28)"
                  strokeDasharray="3 3"
                />
              )}
            </svg>
          )}
        </InteractiveSurface>

        {/* Right Side Panel: Verified Equity Curve + Academy & Discipline */}
        <aside className="keepline-glass-card flex flex-col justify-between gap-6 rounded-2xl p-5 xl:col-span-4">
          <div>
            <div className="flex items-center justify-between border-b border-white/[0.1] pb-3">
              <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-200">
                Verified Equity Curve
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('portfolio')}
                className="text-xs font-medium text-[#E56B4E] hover:underline"
              >
                Full Ledger
              </button>
            </div>

            {equityCurve.length === 0 ? (
              <div className="mt-4 rounded-xl border border-dashed border-white/[0.12] bg-[#07101d]/55 p-4 text-xs leading-relaxed text-slate-300/80">
                Starting cash balance is $10,000.00. No positions opened or
                closed yet—execute your first paper trade to record real equity
                points.
              </div>
            ) : (
              <div className="mt-3">
                <svg
                  viewBox={`0 0 ${eqW} ${eqH}`}
                  className="h-28 w-full"
                  role="img"
                  aria-label="Verified account equity curve"
                >
                  <line
                    x1="10"
                    y1={eqH - 12}
                    x2={eqW - 10}
                    y2={eqH - 12}
                    stroke="rgba(255,255,255,0.1)"
                  />
                  <path
                    d={eqPath}
                    fill="none"
                    stroke="#E56B4E"
                    strokeWidth="2.2"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>
            )}
          </div>

          <div className="space-y-4 border-t border-white/[0.1] pt-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-200">
                Academy &amp; Discipline
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('academy')}
                className="text-xs font-medium text-[#E56B4E] hover:underline"
              >
                Curriculum
              </button>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-300">Lessons Completed</span>
                <span className="font-mono text-white tabular-nums">
                  {lessonsDone.done} / {lessonsDone.total}
                </span>
              </div>
              <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-white/[0.1]">
                <div
                  className="h-full origin-left bg-[#5B8DEF]"
                  style={{
                    transform: `scaleX(${
                      lessonsDone.total > 0
                        ? lessonsDone.done / lessonsDone.total
                        : 0
                    })`,
                  }}
                />
              </div>
            </div>

            <div className="space-y-2 border-t border-white/[0.08] pt-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-300">Active Missions</span>
                <button
                  type="button"
                  onClick={() => onNavigate('missions')}
                  className="text-[#E56B4E] hover:underline"
                >
                  View All
                </button>
              </div>
              {missions.slice(0, 3).map((m) => (
                <div
                  key={m.id}
                  className="flex items-center justify-between text-xs"
                >
                  <span className="truncate text-slate-300/90">{m.title}</span>
                  <span className="font-mono text-slate-400 tabular-nums shrink-0">
                    {m.progress}/{m.target}
                  </span>
                </div>
              ))}
            </div>

            <div className="border-t border-white/[0.08] pt-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-300">Milestones</span>
                <span className="font-mono text-slate-200 tabular-nums">
                  {achievements.filter((a) => a.unlocked).length}/
                  {achievements.length}
                </span>
              </div>
            </div>
          </div>
        </aside>
      </section>

      {/* 4. Open-Divided Recent Executions Ledger */}
      <section className="border-t border-white/[0.12] pt-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-3">
          <div>
            <h3 className="text-sm font-semibold text-white">
              Recent Trading Activity
            </h3>
            <p className="text-xs text-slate-400">
              Server-verified paper fills, commissions, and realized settlements
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('trading')}
            className="text-xs font-medium text-[#E56B4E] hover:underline"
          >
            Execute Trade
          </button>
        </div>

        {trades.length === 0 ? (
          <p className="py-6 text-xs text-slate-400">
            No executions recorded yet. Open Trading Desk to place a paper order
            on live markets.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/[0.1] text-slate-400">
                  <th className="py-2.5 font-medium">Instrument</th>
                  <th className="py-2.5 font-medium">Side</th>
                  <th className="py-2.5 text-right font-medium">Qty</th>
                  <th className="py-2.5 text-right font-medium">Fill Price</th>
                  <th className="py-2.5 text-right font-medium">Realized P&amp;L</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {trades.slice(0, 8).map((t) => (
                  <tr key={t.id}>
                    <td className="py-2.5 font-mono font-semibold text-white">
                      {t.symbol}
                    </td>
                    <td
                      className={`py-2.5 capitalize ${
                        t.side === 'buy' ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {t.side}
                    </td>
                    <td className="py-2.5 text-right font-mono tabular-nums text-slate-200">
                      {t.qty}
                    </td>
                    <td className="py-2.5 text-right font-mono tabular-nums text-slate-100">
                      ${formatPrice(t.price)}
                    </td>
                    <td className="py-2.5 text-right font-mono tabular-nums">
                      {t.realizedPnl !== undefined ? (
                        <span
                          className={
                            t.realizedPnl >= 0
                              ? 'text-emerald-400'
                              : 'text-red-400'
                          }
                        >
                          {formatCurrency(t.realizedPnl, true)}
                        </span>
                      ) : (
                        <span className="text-slate-500">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
