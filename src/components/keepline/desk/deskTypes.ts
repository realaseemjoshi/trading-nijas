import type { UTCTimestamp } from 'lightweight-charts';
import type {
  CandlePoint,
  DeskWorkspacePreferences,
  Timeframe,
} from '../../../server/types';

export const DESK_TIMEFRAMES: { id: Timeframe; label: string }[] = [
  { id: '1M', label: '1m' },
  { id: '5M', label: '5m' },
  { id: '15M', label: '15m' },
  { id: '30M', label: '30m' },
  { id: '1H', label: '1H' },
  { id: '4H', label: '4H' },
  { id: '1D', label: '1D' },
  { id: '1W', label: '1W' },
];

export type ChartVisualType = 'candles' | 'hollow' | 'bars' | 'line' | 'area';
export type DrawingToolKind =
  | 'none'
  | 'horizontal'
  | 'trendline'
  | 'fibonacci'
  | 'rectangle';

export const DEFAULT_DESK_WORKSPACE: DeskWorkspacePreferences = {
  executionMode: 'expanded',
  executionOpen: true,
  executionCollapsed: false,
  sidePanelOpen: false,
  sidePanelTab: 'watchlist',
  bottomPanelCollapsed: false,
  bottomPanelHeight: 205,
  chartType: 'candles',
  indicators: {
    sma20: true,
    ema20: true,
    bb: false,
    vwap: false,
    volume: true,
    subPane: 'rsi',
  },
  chartSettings: {
    showGrid: true,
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
  savedLayouts: [],
};

export interface ChartBar {
  time: UTCTimestamp;
  timestampMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export function toUniqueSortedChartBars(candles: CandlePoint[]): ChartBar[] {
  const bySec = new Map<number, ChartBar>();
  for (const c of candles) {
    if (
      !Number.isFinite(c.timestamp) ||
      !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close)
    ) {
      continue;
    }
    const sec = Math.floor(c.timestamp / 1000);
    bySec.set(sec, {
      time: sec as UTCTimestamp,
      timestampMs: c.timestamp,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: Number.isFinite(c.volume) ? c.volume : 0,
    });
  }
  return Array.from(bySec.values()).sort((a, b) => Number(a.time) - Number(b.time));
}

export function calcSmaPoints(bars: ChartBar[], period: number) {
  const out: { time: UTCTimestamp; value: number }[] = [];
  for (let i = period - 1; i < bars.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += bars[j].close;
    out.push({ time: bars[i].time, value: sum / period });
  }
  return out;
}

export function calcEmaPoints(bars: ChartBar[], period: number) {
  if (bars.length === 0) return [];
  const k = 2 / (period + 1);
  let prev = bars[0].close;
  return bars.map((b, i) => {
    prev = i === 0 ? b.close : b.close * k + prev * (1 - k);
    return { time: b.time, value: prev };
  });
}

export function calcBollingerPoints(bars: ChartBar[], period = 20, mult = 2) {
  const upper: { time: UTCTimestamp; value: number }[] = [];
  const lower: { time: UTCTimestamp; value: number }[] = [];
  for (let i = period - 1; i < bars.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += bars[j].close;
    const mean = sum / period;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) sq += (bars[j].close - mean) ** 2;
    const sd = Math.sqrt(sq / period);
    upper.push({ time: bars[i].time, value: mean + mult * sd });
    lower.push({ time: bars[i].time, value: mean - mult * sd });
  }
  return { upper, lower };
}

export function calcVwapPoints(bars: ChartBar[]) {
  let cumPv = 0;
  let cumVol = 0;
  return bars.map((b) => {
    const typical = (b.high + b.low + b.close) / 3;
    cumPv += typical * b.volume;
    cumVol += b.volume;
    return {
      time: b.time,
      value: cumVol > 0 ? cumPv / cumVol : b.close,
    };
  });
}

export function calcRsiPoints(bars: ChartBar[], period = 14) {
  if (bars.length <= period) return [];
  let g = 0;
  let l = 0;
  for (let i = 1; i <= period; i++) {
    const d = bars[i].close - bars[i - 1].close;
    if (d >= 0) g += d;
    else l += Math.abs(d);
  }
  let ag = g / period;
  let al = l / period;
  const out: { time: UTCTimestamp; value: number }[] = [
    {
      time: bars[period].time,
      value: al === 0 ? 100 : 100 - 100 / (1 + ag / al),
    },
  ];
  for (let i = period + 1; i < bars.length; i++) {
    const d = bars[i].close - bars[i - 1].close;
    ag = (ag * (period - 1) + (d > 0 ? d : 0)) / period;
    al = (al * (period - 1) + (d < 0 ? Math.abs(d) : 0)) / period;
    out.push({
      time: bars[i].time,
      value: al === 0 ? 100 : 100 - 100 / (1 + ag / al),
    });
  }
  return out;
}

export function calcMacdPoints(bars: ChartBar[]) {
  if (bars.length === 0) return { macd: [], signal: [], hist: [] };
  const ema12 = calcEmaPoints(bars, 12);
  const ema26 = calcEmaPoints(bars, 26);
  const macd = bars.map((b, i) => ({
    time: b.time,
    value: ema12[i].value - ema26[i].value,
  }));
  const k = 2 / (9 + 1);
  let prevSig = macd[0]?.value ?? 0;
  const signal = macd.map((m, i) => {
    prevSig = i === 0 ? m.value : m.value * k + prevSig * (1 - k);
    return { time: m.time, value: prevSig };
  });
  const hist = macd.map((m, i) => {
    const diff = m.value - signal[i].value;
    return {
      time: m.time,
      value: diff,
      color: diff >= 0 ? 'rgba(16, 185, 129, 0.72)' : 'rgba(239, 68, 68, 0.72)',
    };
  });
  return { macd, signal, hist };
}
