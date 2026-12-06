import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BellPlus,
  CandlestickChart,
  ChevronDown,
  Columns2,
  GitCompare,
  LayoutGrid,
  Maximize2,
  Minimize2,
  PanelRight,
  PencilRuler,
  Redo2,
  RotateCcw,
  Save,
  Search,
  Settings2,
  SlidersHorizontal,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type {
  DeskWorkspacePreferences,
  MarketFeedStatus,
  Timeframe,
} from '../../../server/types';
import { formatDataTimestamp, formatPct, formatPrice } from '../../../utils/format';
import type { LiveInstrumentRow } from '../DashboardView';
import { FeedStatusBadge } from '../FeedStatusBadge';
import {
  ChartVisualType,
  DESK_TIMEFRAMES,
  DrawingToolKind,
} from './deskTypes';

interface TopTradingToolbarProps {
  instruments: LiveInstrumentRow[];
  activeInst?: LiveInstrumentRow;
  selectedSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  liveMark: number | null;
  feedStatus: MarketFeedStatus;
  providerName: string;
  dataTimestamp: string | null;
  timeframe: Timeframe;
  onSelectTimeframe: (tf: Timeframe) => void;
  workspace: DeskWorkspacePreferences;
  onUpdateWorkspace: (
    updater: (prev: DeskWorkspacePreferences) => DeskWorkspacePreferences
  ) => void;
  drawMode: DrawingToolKind;
  onSetDrawMode: (mode: DrawingToolKind) => void;
  onClearDrawings: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  compareSymbol: string | null;
  onSelectCompare: (symbol: string | null) => void;
  onCreateQuickAlert: (condition: 'above' | 'below', price: number) => Promise<void>;
  onSaveNamedLayout: (name: string) => void;
  onApplyNamedLayout: (id: string) => void;
  onRestoreDefaultLayout: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  openSearchSignal: number;
  onToggleExecutionPanel: () => void;
  executionPanelActive: boolean;
}

type PopoverKey =
  | null
  | 'symbol'
  | 'chartType'
  | 'indicators'
  | 'drawings'
  | 'compare'
  | 'alert'
  | 'settings'
  | 'layout';

export const TopTradingToolbar: React.FC<TopTradingToolbarProps> = ({
  instruments,
  activeInst,
  selectedSymbol,
  onSelectSymbol,
  liveMark,
  feedStatus,
  providerName,
  dataTimestamp,
  timeframe,
  onSelectTimeframe,
  workspace,
  onUpdateWorkspace,
  drawMode,
  onSetDrawMode,
  onClearDrawings,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  compareSymbol,
  onSelectCompare,
  onCreateQuickAlert,
  onSaveNamedLayout,
  onApplyNamedLayout,
  onRestoreDefaultLayout,
  isFullscreen,
  onToggleFullscreen,
  openSearchSignal,
  onToggleExecutionPanel,
  executionPanelActive,
}) => {
  const [openMenu, setOpenMenu] = useState<PopoverKey>(null);
  const [symbolSearch, setSymbolSearch] = useState('');
  const [assetFilter, setAssetFilter] = useState<'All' | 'Crypto' | 'Equities' | 'Indices' | 'FX'>('All');
  const [alertPrice, setAlertPrice] = useState('');
  const [alertCond, setAlertCond] = useState<'above' | 'below'>('above');
  const [alertNotice, setAlertNotice] = useState<string | null>(null);
  const [layoutName, setLayoutName] = useState('');

  const barRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (openSearchSignal > 0) {
      setOpenMenu('symbol');
      setTimeout(() => searchInputRef.current?.focus(), 30);
    }
  }, [openSearchSignal]);

  useEffect(() => {
    if (liveMark !== null) {
      const dec = liveMark < 10 ? 4 : 2;
      setAlertPrice((liveMark * 1.005).toFixed(dec));
    }
  }, [selectedSymbol, liveMark !== null]);

  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', onDocDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const filteredSymbols = useMemo(() => {
    const q = symbolSearch.trim().toLowerCase();
    return instruments.filter((inst) => {
      const clsOk = assetFilter === 'All' || inst.assetClass === assetFilter;
      const qOk =
        !q ||
        inst.symbol.toLowerCase().includes(q) ||
        inst.name.toLowerCase().includes(q);
      return clsOk && qOk;
    });
  }, [instruments, symbolSearch, assetFilter]);

  const activeIndCount =
    Number(workspace.indicators.sma20) +
    Number(workspace.indicators.ema20) +
    Number(workspace.indicators.bb) +
    Number(workspace.indicators.vwap) +
    Number(workspace.indicators.subPane !== 'none');

  const chartTypeLabels: Record<ChartVisualType, string> = {
    candles: 'Candles',
    hollow: 'Hollow',
    bars: 'OHLC Bars',
    line: 'Line',
    area: 'Area',
  };

  const toggleMenu = (key: Exclude<PopoverKey, null>) => {
    setOpenMenu((prev) => (prev === key ? null : key));
  };

  return (
    <div
      className={`pointer-events-none fixed inset-x-0 z-20 px-3 transition-all duration-150 ${
        isFullscreen ? 'top-2.5' : 'top-[54px]'
      }`}
    >
      <div
        ref={barRef}
        className="keepline-desk-glass pointer-events-auto relative flex min-h-[42px] w-full flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-xl px-3 py-1 select-none"
      >
        {/* LEFT: Instrument Selector + Symbol Search + Live Price & Feed Status */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="relative">
            <button
              type="button"
              title="Switch or search instrument (/)"
              onClick={() => {
                toggleMenu('symbol');
                setTimeout(() => searchInputRef.current?.focus(), 30);
              }}
              className="flex items-center gap-2 rounded-lg border border-white/[0.12] bg-white/[0.04] px-2.5 py-1 text-left transition-colors hover:border-[#D4AF37]/45 hover:bg-white/[0.08]"
            >
              <Search className="h-3.5 w-3.5 text-[#D4AF37]" />
              <span className="font-mono text-xs font-semibold text-white whitespace-nowrap">
                {selectedSymbol}
              </span>
              <span className="hidden max-w-[140px] truncate text-[11px] text-slate-300/80 xl:inline">
                {activeInst?.name}
              </span>
              <ChevronDown className="h-3 w-3 text-slate-400" />
            </button>

            {openMenu === 'symbol' && (
              <div className="keepline-desk-glass-popover absolute left-0 top-full mt-2 w-[330px] max-w-[90vw] rounded-xl p-3 z-40">
                <div className="flex items-center gap-2 rounded-lg border border-white/[0.12] bg-[rgba(6,10,18,0.45)] px-2.5 py-1.5">
                <Search className="h-3.5 w-3.5 text-slate-400" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={symbolSearch}
                  onChange={(e) => setSymbolSearch(e.target.value)}
                  placeholder="Search symbol or company..."
                  className="w-full bg-transparent text-xs text-slate-100 outline-none"
                />
                {symbolSearch && (
                  <button
                    type="button"
                    onClick={() => setSymbolSearch('')}
                    className="text-slate-500 hover:text-slate-200"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              <div className="mt-2 flex gap-1 overflow-x-auto pb-1">
                {(['All', 'Crypto', 'Equities', 'Indices', 'FX'] as const).map((cls) => (
                  <button
                    key={cls}
                    type="button"
                    onClick={() => setAssetFilter(cls)}
                    className={`rounded px-2 py-0.5 text-[10px] font-medium whitespace-nowrap ${
                      assetFilter === cls
                        ? 'bg-[#D4AF37]/20 text-[#D4AF37]'
                        : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200'
                    }`}
                  >
                    {cls}
                  </button>
                ))}
              </div>

              <div className="mt-1.5 max-h-60 space-y-0.5 overflow-y-auto pr-0.5">
                {filteredSymbols.map((inst) => (
                  <button
                    key={inst.symbol}
                    type="button"
                    onClick={() => {
                      onSelectSymbol(inst.symbol);
                      setOpenMenu(null);
                    }}
                    className={`flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs transition-colors ${
                      inst.symbol === selectedSymbol
                        ? 'bg-[#D4AF37]/15 text-amber-100'
                        : 'hover:bg-white/[0.05] text-slate-200'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-semibold">{inst.symbol}</span>
                        <span className="text-[10px] text-slate-500">{inst.assetClass}</span>
                      </div>
                      <div className="truncate text-[11px] text-slate-400">{inst.name}</div>
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      <div className="text-xs text-slate-100">
                        {inst.price !== null ? `$${formatPrice(inst.price)}` : '—'}
                      </div>
                      <div
                        className={`text-[10px] ${
                          inst.changePct === null
                            ? 'text-slate-500'
                            : inst.changePct >= 0
                              ? 'text-emerald-400'
                              : 'text-red-400'
                        }`}
                      >
                        {inst.changePct !== null ? formatPct(inst.changePct) : inst.feedStatus}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Live Quote & Honest Feed Metadata */}
        <div className="flex items-center gap-2 border-l border-white/[0.08] pl-2.5">
          <span className="font-mono text-sm font-semibold text-white tabular-nums whitespace-nowrap">
            {liveMark !== null ? `$${formatPrice(liveMark)}` : '—'}
          </span>
          {activeInst?.changePct !== null && activeInst?.changePct !== undefined && (
            <span
              className={`font-mono text-[11px] tabular-nums whitespace-nowrap ${
                activeInst.changePct >= 0 ? 'text-emerald-400' : 'text-red-400'
              }`}
            >
              {formatPct(activeInst.changePct)}
            </span>
          )}
          <FeedStatusBadge status={feedStatus} compact />
          <span
            title={`${providerName} · ${formatDataTimestamp(dataTimestamp)}`}
            className="hidden font-mono text-[10px] text-slate-500 2xl:inline whitespace-nowrap"
          >
            {providerName} · {formatDataTimestamp(dataTimestamp)}
          </span>
        </div>
      </div>

      {/* CENTRE: Timeframes, Chart Type, Indicators, Drawings, Compare */}
      <div className="flex items-center gap-1.5 overflow-x-auto py-0.5">
        {/* Timeframe Selector */}
        <div className="flex items-center rounded-lg border border-white/[0.1] bg-[rgba(6,10,18,0.38)] p-0.5">
          {DESK_TIMEFRAMES.map((tf) => (
            <button
              key={tf.id}
              type="button"
              onClick={() => onSelectTimeframe(tf.id)}
              title={`Timeframe ${tf.label}`}
              className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                timeframe === tf.id
                  ? 'bg-[#D4AF37]/20 text-[#D4AF37]'
                  : 'text-slate-300/80 hover:text-white'
              }`}
            >
              {tf.label}
            </button>
          ))}
        </div>

        {/* Chart Type */}
        <div className="relative">
          <button
            type="button"
            title="Chart display style"
            onClick={() => toggleMenu('chartType')}
            className="flex items-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.04] px-2 py-1 text-[11px] text-slate-200 hover:border-white/25 hover:text-white whitespace-nowrap shrink-0"
          >
            <CandlestickChart className="h-3.5 w-3.5 text-[#D4AF37]" />
            <span className="hidden sm:inline">{chartTypeLabels[workspace.chartType]}</span>
            <ChevronDown className="h-3 w-3 text-slate-400" />
          </button>

          {openMenu === 'chartType' && (
            <div className="keepline-desk-glass-popover fixed sm:absolute left-auto top-auto sm:top-full mt-2 w-40 rounded-xl p-1.5 z-40">
              {(Object.keys(chartTypeLabels) as ChartVisualType[]).map((ct) => (
                <button
                  key={ct}
                  type="button"
                  onClick={() => {
                    onUpdateWorkspace((w) => ({ ...w, chartType: ct }));
                    setOpenMenu(null);
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs ${
                    workspace.chartType === ct
                      ? 'bg-[#D4AF37]/15 text-[#D4AF37]'
                      : 'text-slate-200 hover:bg-white/[0.06]'
                  }`}
                >
                  <span>{chartTypeLabels[ct]}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Indicators */}
        {workspace.visibleToolbarTools.indicators && (
          <div className="relative">
            <button
              type="button"
              title="Technical indicators & oscillators"
              onClick={() => toggleMenu('indicators')}
              className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition-colors whitespace-nowrap shrink-0 ${
                activeIndCount > 0
                  ? 'border-[#5B8DEF]/45 bg-[#5B8DEF]/12 text-blue-200'
                  : 'border-white/[0.1] bg-white/[0.04] text-slate-200 hover:text-white'
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Indicators ({activeIndCount})</span>
            </button>

            {openMenu === 'indicators' && (
              <div className="keepline-desk-glass-popover fixed sm:absolute right-auto sm:left-0 top-auto sm:top-full mt-2 w-60 rounded-xl p-3 z-40 space-y-2">
                <div className="text-[11px] font-semibold text-slate-200">
                  Price Overlays
                </div>
                {(
                  [
                    { key: 'sma20', label: 'SMA (20)', color: 'text-[#5B8DEF]' },
                    { key: 'ema20', label: 'EMA (20)', color: 'text-[#D4AF37]' },
                    { key: 'bb', label: 'Bollinger Bands (20, 2)', color: 'text-slate-300' },
                    { key: 'vwap', label: 'Session VWAP', color: 'text-purple-300' },
                    { key: 'volume', label: 'Volume Histogram', color: 'text-emerald-300' },
                  ] as const
                ).map((item) => (
                  <label
                    key={item.key}
                    className="flex cursor-pointer items-center justify-between rounded px-2 py-1 text-xs hover:bg-white/[0.04]"
                  >
                    <span className={item.color}>{item.label}</span>
                    <input
                      type="checkbox"
                      checked={workspace.indicators[item.key]}
                      onChange={(e) =>
                        onUpdateWorkspace((w) => ({
                          ...w,
                          indicators: {
                            ...w.indicators,
                            [item.key]: e.target.checked,
                          },
                        }))
                      }
                      className="accent-[#D4AF37]"
                    />
                  </label>
                ))}

                <div className="border-t border-white/[0.08] pt-2 text-[11px] font-semibold text-slate-200">
                  Lower Oscillator Pane
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'none', label: 'Off' },
                      { id: 'rsi', label: 'RSI 14' },
                      { id: 'macd', label: 'MACD' },
                    ] as const
                  ).map((pane) => (
                    <button
                      key={pane.id}
                      type="button"
                      onClick={() =>
                        onUpdateWorkspace((w) => ({
                          ...w,
                          indicators: { ...w.indicators, subPane: pane.id },
                        }))
                      }
                      className={`rounded border py-1 text-[11px] ${
                        workspace.indicators.subPane === pane.id
                          ? 'border-[#D4AF37]/50 bg-[#D4AF37]/15 text-[#D4AF37]'
                          : 'border-white/[0.08] text-slate-400 hover:text-white'
                      }`}
                    >
                      {pane.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Drawing Tools */}
        {workspace.visibleToolbarTools.drawings && (
          <div className="relative">
            <button
              type="button"
              title="Chart drawing tools (H-Line, Trendline, Fib, Rectangle)"
              onClick={() => toggleMenu('drawings')}
              className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition-colors whitespace-nowrap shrink-0 ${
                drawMode !== 'none'
                  ? 'border-[#D4AF37]/60 bg-[#D4AF37]/15 text-[#D4AF37]'
                  : 'border-white/[0.1] bg-white/[0.04] text-slate-200 hover:text-white'
              }`}
            >
              <PencilRuler className="h-3.5 w-3.5" />
              <span className="hidden md:inline">
                {drawMode === 'none'
                  ? 'Draw'
                  : drawMode === 'horizontal'
                    ? 'H-Line'
                    : drawMode === 'trendline'
                      ? 'Trend'
                      : drawMode === 'fibonacci'
                        ? 'Fib'
                        : 'Zone'}
              </span>
            </button>

            {openMenu === 'drawings' && (
              <div className="keepline-desk-glass-popover fixed sm:absolute right-auto sm:left-0 top-auto sm:top-full mt-2 w-48 rounded-xl p-1.5 z-40 space-y-0.5">
                {(
                  [
                    { id: 'none', label: 'Crosshair / Pan' },
                    { id: 'horizontal', label: 'Horizontal Level' },
                    { id: 'trendline', label: 'Trendline (2-Point)' },
                    { id: 'fibonacci', label: 'Fibonacci Retracement' },
                    { id: 'rectangle', label: 'Supply/Demand Zone' },
                  ] as const
                ).map((tool) => (
                  <button
                    key={tool.id}
                    type="button"
                    onClick={() => {
                      onSetDrawMode(tool.id);
                      setOpenMenu(null);
                    }}
                    className={`flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs ${
                      drawMode === tool.id
                        ? 'bg-[#D4AF37]/15 text-[#D4AF37]'
                        : 'text-slate-300 hover:bg-white/[0.05]'
                    }`}
                  >
                    <span>{tool.label}</span>
                  </button>
                ))}
                <div className="border-t border-white/[0.08] pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      onClearDrawings();
                      setOpenMenu(null);
                    }}
                    className="flex w-full items-center gap-1.5 rounded px-2.5 py-1.5 text-left text-xs text-red-300 hover:bg-red-500/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Clear Symbol Drawings</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Compare Instrument */}
        {workspace.visibleToolbarTools.compare && (
          <div className="relative">
            <button
              type="button"
              title="Compare % performance against another symbol"
              onClick={() => toggleMenu('compare')}
              className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition-colors whitespace-nowrap shrink-0 ${
                compareSymbol
                  ? 'border-amber-400/50 bg-amber-400/12 text-amber-200'
                  : 'border-white/[0.1] bg-white/[0.04] text-slate-200 hover:text-white'
              }`}
            >
              <GitCompare className="h-3.5 w-3.5" />
              <span className="hidden md:inline">
                {compareSymbol ? `vs ${compareSymbol}` : 'Compare'}
              </span>
            </button>

            {openMenu === 'compare' && (
              <div className="keepline-desk-glass-popover fixed sm:absolute right-auto sm:left-0 top-auto sm:top-full mt-2 w-52 rounded-xl p-2 z-40 space-y-1">
                <div className="px-1.5 pb-1 text-[11px] font-semibold text-slate-300">
                  Overlay % Comparison
                </div>
                {compareSymbol && (
                  <button
                    type="button"
                    onClick={() => {
                      onSelectCompare(null);
                      setOpenMenu(null);
                    }}
                    className="w-full rounded px-2 py-1 text-left text-xs text-red-300 hover:bg-red-500/10"
                  >
                    Remove {compareSymbol}
                  </button>
                )}
                {instruments
                  .filter((i) => i.symbol !== selectedSymbol)
                  .map((i) => (
                    <button
                      key={i.symbol}
                      type="button"
                      onClick={() => {
                        onSelectCompare(i.symbol);
                        setOpenMenu(null);
                      }}
                      className={`flex w-full items-center justify-between rounded px-2 py-1 text-left text-xs ${
                        compareSymbol === i.symbol
                          ? 'bg-[#D4AF37]/15 text-[#D4AF37]'
                          : 'text-slate-300 hover:bg-white/[0.05]'
                      }`}
                    >
                      <span className="font-mono">{i.symbol}</span>
                      <span className="text-[10px] text-slate-500">{i.assetClass}</span>
                    </button>
                  ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* RIGHT: Alerts, Undo/Redo, Chart Settings, Layout Controls, Buy/Sell Toggle, Watchlist, Fullscreen */}
      <div className="flex items-center gap-1.5 shrink-0">
        {workspace.visibleToolbarTools.alerts && (
          <div className="relative">
            <button
              type="button"
              title="Create price alert"
              onClick={() => toggleMenu('alert')}
              className="flex items-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.04] px-2 py-1 text-[11px] text-slate-200 hover:border-[#D4AF37]/40 hover:text-white whitespace-nowrap"
            >
              <BellPlus className="h-3.5 w-3.5 text-[#D4AF37]" />
              <span className="hidden xl:inline">Alert</span>
            </button>

            {openMenu === 'alert' && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const p = Number(alertPrice);
                  if (!Number.isFinite(p) || p <= 0) return;
                  await onCreateQuickAlert(alertCond, p);
                  setAlertNotice(`Alert armed at $${formatPrice(p)}`);
                  setTimeout(() => {
                    setAlertNotice(null);
                    setOpenMenu(null);
                  }, 900);
                }}
                className="keepline-desk-glass-popover absolute right-0 top-full mt-2 w-64 rounded-xl p-3 z-40 space-y-2.5"
              >
                <div className="text-xs font-semibold text-white">
                  Alert on {selectedSymbol}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={alertCond}
                    onChange={(e) => setAlertCond(e.target.value as 'above' | 'below')}
                    className="rounded border border-white/15 bg-[rgba(6,10,18,0.55)] px-2 py-1.5 text-xs text-slate-200"
                  >
                    <option value="above">Crosses Above</option>
                    <option value="below">Crosses Below</option>
                  </select>
                  <input
                    type="number"
                    step="any"
                    required
                    value={alertPrice}
                    onChange={(e) => setAlertPrice(e.target.value)}
                    className="rounded border border-white/15 bg-[rgba(6,10,18,0.55)] px-2 py-1.5 font-mono text-xs text-slate-100"
                  />
                </div>
                {alertNotice && (
                  <div className="text-[11px] text-emerald-400">{alertNotice}</div>
                )}
                <button
                  type="submit"
                  className="w-full rounded-lg bg-[#D4AF37] py-1.5 text-xs font-semibold text-[#06090F] hover:bg-[#e1bf4d]"
                >
                  Create Price Alert
                </button>
              </form>
            )}
          </div>
        )}

        {workspace.visibleToolbarTools.undoRedo && (
          <div className="hidden items-center rounded-lg border border-white/[0.1] bg-white/[0.04] sm:flex">
            <button
              type="button"
              disabled={!canUndo}
              onClick={onUndo}
              title="Undo drawing (Ctrl+Z)"
              className="p-1 text-slate-300 hover:text-white disabled:opacity-30"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={onRedo}
              title="Redo drawing (Ctrl+Y)"
              className="border-l border-white/[0.08] p-1 text-slate-300 hover:text-white disabled:opacity-30"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Chart Settings & Visible Tools */}
        <div className="relative">
          <button
            type="button"
            title="Chart settings & toolbar customization"
            onClick={() => toggleMenu('settings')}
            className="flex items-center justify-center rounded-lg border border-white/[0.1] bg-white/[0.04] p-1 text-slate-200 hover:border-white/25 hover:text-white"
          >
            <Settings2 className="h-3.5 w-3.5" />
          </button>

          {openMenu === 'settings' && (
            <div className="keepline-desk-glass-popover absolute right-0 top-full mt-2 w-64 rounded-xl p-3 z-40 space-y-2">
              <div className="text-[11px] font-semibold text-slate-200">
                Chart Display
              </div>
              {(
                [
                  { key: 'showGrid', label: 'Background Grid Lines' },
                  { key: 'autoScale', label: 'Auto-Scale Price Axis' },
                  { key: 'logScale', label: 'Logarithmic Price Scale' },
                  { key: 'showPositionLines', label: 'Open Position Entry Lines' },
                  { key: 'showOrderLines', label: 'Pending Order & SL/TP Lines' },
                ] as const
              ).map((item) => (
                <label
                  key={item.key}
                  className="flex cursor-pointer items-center justify-between rounded px-2 py-1 text-xs text-slate-300 hover:bg-white/[0.04]"
                >
                  <span>{item.label}</span>
                  <input
                    type="checkbox"
                    checked={workspace.chartSettings[item.key]}
                    onChange={(e) =>
                      onUpdateWorkspace((w) => ({
                        ...w,
                        chartSettings: {
                          ...w.chartSettings,
                          [item.key]: e.target.checked,
                        },
                      }))
                    }
                    className="accent-[#D4AF37]"
                  />
                </label>
              ))}

              <div className="border-t border-white/[0.08] pt-2 text-[11px] font-semibold text-slate-200">
                Visible Toolbar Controls
              </div>
              {(
                [
                  { key: 'indicators', label: 'Indicators Menu' },
                  { key: 'drawings', label: 'Drawing Tools' },
                  { key: 'compare', label: 'Compare Symbol' },
                  { key: 'alerts', label: 'Quick Price Alert' },
                  { key: 'undoRedo', label: 'Undo / Redo' },
                ] as const
              ).map((tool) => (
                <label
                  key={tool.key}
                  className="flex cursor-pointer items-center justify-between rounded px-2 py-1 text-xs text-slate-300 hover:bg-white/[0.04]"
                >
                  <span>{tool.label}</span>
                  <input
                    type="checkbox"
                    checked={workspace.visibleToolbarTools[tool.key]}
                    onChange={(e) =>
                      onUpdateWorkspace((w) => ({
                        ...w,
                        visibleToolbarTools: {
                          ...w.visibleToolbarTools,
                          [tool.key]: e.target.checked,
                        },
                      }))
                    }
                    className="accent-[#D4AF37]"
                  />
                </label>
              ))}
            </div>
          )}
        </div>

        {/* Layout Controls */}
        <div className="relative">
          <button
            type="button"
            title="Workspace layout presets & panels"
            onClick={() => toggleMenu('layout')}
            className="flex items-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.04] px-2 py-1 text-[11px] text-slate-200 hover:border-white/25 hover:text-white whitespace-nowrap"
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Layout</span>
          </button>

          {openMenu === 'layout' && (
            <div className="keepline-desk-glass-popover absolute right-0 top-full mt-2 w-72 rounded-xl p-3 z-40 space-y-2.5">
              <div className="text-[11px] font-semibold text-slate-200">
                Workspace Panels
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={onToggleExecutionPanel}
                  className={`flex items-center gap-1.5 rounded-lg border px-2 py-1.5 ${
                    executionPanelActive
                      ? 'border-[#D4AF37]/45 bg-[#D4AF37]/15 text-[#D4AF37]'
                      : 'border-white/10 text-slate-300'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>Execution</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateWorkspace((w) => ({
                      ...w,
                      sidePanelOpen: !w.sidePanelOpen,
                    }))
                  }
                  className={`flex items-center gap-1.5 rounded-lg border px-2 py-1.5 ${
                    workspace.sidePanelOpen
                      ? 'border-[#D4AF37]/45 bg-[#D4AF37]/15 text-[#D4AF37]'
                      : 'border-white/10 text-slate-300'
                  }`}
                >
                  <PanelRight className="h-3.5 w-3.5" />
                  <span>Watchlist/Info</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateWorkspace((w) => ({
                      ...w,
                      executionMode:
                        w.executionMode === 'expanded' ? 'compact' : 'expanded',
                    }))
                  }
                  className="flex items-center gap-1.5 rounded-lg border border-white/10 px-2 py-1.5 text-slate-200 hover:border-white/25"
                >
                  <Columns2 className="h-3.5 w-3.5" />
                  <span>
                    {workspace.executionMode === 'expanded' ? 'Compact Ticket' : 'Expanded Ticket'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onRestoreDefaultLayout();
                    setOpenMenu(null);
                  }}
                  className="flex items-center gap-1.5 rounded-lg border border-white/10 px-2 py-1.5 text-slate-200 hover:border-amber-400/40 hover:text-amber-200"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Reset Default</span>
                </button>
              </div>

              <div className="border-t border-white/[0.08] pt-2">
                <div className="mb-1.5 text-[11px] font-semibold text-slate-200">
                  Save Custom Layout
                </div>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={layoutName}
                    onChange={(e) => setLayoutName(e.target.value)}
                    placeholder="e.g. Scalping Focus"
                    className="flex-1 rounded-lg border border-white/15 bg-[rgba(6,10,18,0.5)] px-2 py-1 text-xs text-slate-100 outline-none focus:border-[#D4AF37]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!layoutName.trim()) return;
                      onSaveNamedLayout(layoutName.trim());
                      setLayoutName('');
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#D4AF37] px-2.5 py-1 text-xs font-semibold text-[#06090F]"
                  >
                    <Save className="h-3 w-3" />
                    <span>Save</span>
                  </button>
                </div>
              </div>

              {(workspace.savedLayouts?.length ?? 0) > 0 && (
                <div className="space-y-1 border-t border-white/[0.08] pt-2">
                  <div className="text-[11px] text-slate-400">Saved Layouts</div>
                  {workspace.savedLayouts!.map((lay) => (
                    <button
                      key={lay.id}
                      type="button"
                      onClick={() => {
                        onApplyNamedLayout(lay.id);
                        setOpenMenu(null);
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-2 py-1 text-xs ${
                        workspace.activeLayoutId === lay.id
                          ? 'bg-[#D4AF37]/15 text-[#D4AF37]'
                          : 'text-slate-200 hover:bg-white/[0.06]'
                      }`}
                    >
                      <span className="truncate">{lay.name}</span>
                      <span className="font-mono text-[10px] text-slate-400">
                        {new Date(lay.updatedAt).toLocaleDateString()}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Toggle Floating Buy/Sell Order Execution Panel */}
        <button
          type="button"
          title="Toggle floating Buy/Sell order panel"
          onClick={onToggleExecutionPanel}
          className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
            executionPanelActive
              ? 'border-[#D4AF37]/50 bg-[#D4AF37]/15 text-[#D4AF37]'
              : 'border-white/[0.1] bg-white/[0.04] text-slate-200 hover:text-white'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span className="hidden md:inline">Order Ticket</span>
        </button>

        {/* Toggle Watchlist / Info Floating Drawer */}
        <button
          type="button"
          title="Toggle Watchlist, Depth & Alerts panel (W)"
          onClick={() =>
            onUpdateWorkspace((w) => ({ ...w, sidePanelOpen: !w.sidePanelOpen }))
          }
          className={`hidden items-center justify-center rounded-lg border p-1 transition-colors sm:flex ${
            workspace.sidePanelOpen
              ? 'border-[#D4AF37]/50 bg-[#D4AF37]/15 text-[#D4AF37]'
              : 'border-white/[0.1] bg-white/[0.04] text-slate-200 hover:text-white'
          }`}
        >
          <PanelRight className="h-3.5 w-3.5" />
        </button>

        {/* Fullscreen Toggle */}
        <button
          type="button"
          title="Toggle full-screen terminal (F)"
          onClick={onToggleFullscreen}
          className="flex items-center justify-center rounded-lg border border-white/[0.1] bg-white/[0.04] p-1 text-slate-200 hover:border-[#D4AF37]/40 hover:text-white"
        >
          {isFullscreen ? (
            <Minimize2 className="h-3.5 w-3.5 text-[#D4AF37]" />
          ) : (
            <Maximize2 className="h-3.5 w-3.5" />
          )}
        </button>
      </div>
      </div>
    </div>
  );
};
