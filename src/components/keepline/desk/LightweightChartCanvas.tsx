import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AreaSeries,
  BarSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  PriceScaleMode,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type Logical,
  type SeriesType,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { Trash2, X } from 'lucide-react';
import type {
  CandlePoint,
  ChartDrawing,
  DeskWorkspacePreferences,
  MarketFeedStatus,
  Order,
  Position,
  PriceAlert,
  Trade,
} from '../../../server/types';
import { formatDataTimestamp, formatPct, formatPrice } from '../../../utils/format';
import type { LiveInstrumentRow } from '../DashboardView';
import { FeedStatusBadge } from '../FeedStatusBadge';
import {
  ChartBar,
  DrawingToolKind,
  calcBollingerPoints,
  calcEmaPoints,
  calcMacdPoints,
  calcRsiPoints,
  calcSmaPoints,
  calcVwapPoints,
  toUniqueSortedChartBars,
} from './deskTypes';

interface LightweightChartCanvasProps {
  symbol: string;
  instrument?: LiveInstrumentRow;
  allInstruments: LiveInstrumentRow[];
  candles: CandlePoint[];
  compareSymbol: string | null;
  compareCandles: CandlePoint[];
  workspace: DeskWorkspacePreferences;
  drawMode: DrawingToolKind;
  onSetDrawMode: (mode: DrawingToolKind) => void;
  drawings: ChartDrawing[];
  onCreateDrawing: (payload: {
    kind: Exclude<DrawingToolKind, 'none'>;
    p1: { index: number; price: number; timestamp?: number };
    p2?: { index: number; price: number; timestamp?: number };
    label?: string;
  }) => Promise<void>;
  onDeleteDrawing: (id: string) => Promise<void>;
  onSelectSymbol: (symbol: string) => void;
  openPositions: Position[];
  pendingOrders: Order[];
  symbolTrades: Trade[];
  symbolAlerts: PriceAlert[];
  liveMark: number | null;
  feedStatus: MarketFeedStatus;
  providerName: string;
  dataTimestamp: string | null;
  sessionNote: string;
  chartLoading: boolean;
  feedError?: string;
  isFullscreen?: boolean;
}

interface HoverLegend {
  bar: ChartBar;
  sma?: number;
  ema?: number;
  bbUpper?: number;
  bbLower?: number;
  vwap?: number;
  rsi?: number;
  macd?: number;
  comparePct?: number;
}

interface PendingAnchor {
  index: number;
  price: number;
  timestamp: number;
}

const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const;

export const LightweightChartCanvas: React.FC<LightweightChartCanvasProps> = ({
  symbol,
  instrument,
  allInstruments,
  candles,
  compareSymbol,
  compareCandles,
  workspace,
  drawMode,
  onSetDrawMode,
  drawings,
  onCreateDrawing,
  onDeleteDrawing,
  onSelectSymbol,
  openPositions,
  pendingOrders,
  symbolTrades,
  symbolAlerts,
  liveMark,
  feedStatus,
  providerName,
  dataTimestamp,
  sessionNote,
  chartLoading,
  feedError,
  isFullscreen = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartHostRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const mainSeriesRef = useRef<ISeriesApi<SeriesType> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const smaSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const emaSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const bbUpperRef = useRef<ISeriesApi<'Line'> | null>(null);
  const bbLowerRef = useRef<ISeriesApi<'Line'> | null>(null);
  const vwapRef = useRef<ISeriesApi<'Line'> | null>(null);
  const compareRef = useRef<ISeriesApi<'Line'> | null>(null);
  const rsiRef = useRef<ISeriesApi<'Line'> | null>(null);
  const macdLineRef = useRef<ISeriesApi<'Line'> | null>(null);
  const macdSignalRef = useRef<ISeriesApi<'Line'> | null>(null);
  const macdHistRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const markersApiRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const lastFitKeyRef = useRef<string>('');

  const [canvasSize, setCanvasSize] = useState({ width: 800, height: 500 });
  const [hoverLegend, setHoverLegend] = useState<HoverLegend | null>(null);
  const [anchor, setAnchor] = useState<PendingAnchor | null>(null);
  const [cursorPoint, setCursorPoint] = useState<PendingAnchor | null>(null);
  const [layoutTick, setLayoutTick] = useState(0);

  const bars = useMemo(() => toUniqueSortedChartBars(candles), [candles]);
  const compareBars = useMemo(
    () => toUniqueSortedChartBars(compareCandles),
    [compareCandles]
  );

  const smaPoints = useMemo(
    () => (workspace.indicators.sma20 ? calcSmaPoints(bars, 20) : []),
    [bars, workspace.indicators.sma20]
  );
  const emaPoints = useMemo(
    () => (workspace.indicators.ema20 ? calcEmaPoints(bars, 20) : []),
    [bars, workspace.indicators.ema20]
  );
  const bbPoints = useMemo(
    () =>
      workspace.indicators.bb
        ? calcBollingerPoints(bars, 20, 2)
        : { upper: [], lower: [] },
    [bars, workspace.indicators.bb]
  );
  const vwapPoints = useMemo(
    () => (workspace.indicators.vwap ? calcVwapPoints(bars) : []),
    [bars, workspace.indicators.vwap]
  );
  const rsiPoints = useMemo(
    () => (workspace.indicators.subPane === 'rsi' ? calcRsiPoints(bars, 14) : []),
    [bars, workspace.indicators.subPane]
  );
  const macdPoints = useMemo(
    () =>
      workspace.indicators.subPane === 'macd'
        ? calcMacdPoints(bars)
        : { macd: [], signal: [], hist: [] },
    [bars, workspace.indicators.subPane]
  );

  // Reset pending drawing anchor when switching symbol or cancelling draw mode
  useEffect(() => {
    setAnchor(null);
    setCursorPoint(null);
  }, [symbol, drawMode]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (anchor) {
          setAnchor(null);
          setCursorPoint(null);
        } else if (drawMode !== 'none') {
          onSetDrawMode('none');
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [anchor, drawMode, onSetDrawMode]);

  // Mount & configure Lightweight Charts instance whenever chartType or subPane structure changes
  useEffect(() => {
    const host = chartHostRef.current;
    if (!host) return;

    const chart = createChart(host, {
      width: host.clientWidth || 800,
      height: host.clientHeight || 500,
      layout: {
        background: { type: ColorType.Solid, color: '#06090F' },
        textColor: '#94A3B8',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: 11,
        panes: {
          separatorColor: 'rgba(255,255,255,0.08)',
          separatorHoverColor: 'rgba(212,175,55,0.45)',
          enableResize: true,
        },
      },
      grid: {
        vertLines: {
          color: workspace.chartSettings.showGrid
            ? 'rgba(255, 255, 255, 0.04)'
            : 'transparent',
        },
        horzLines: {
          color: workspace.chartSettings.showGrid
            ? 'rgba(255, 255, 255, 0.04)'
            : 'transparent',
        },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: 'rgba(212, 175, 55, 0.42)',
          labelBackgroundColor: '#131C2B',
        },
        horzLine: {
          color: 'rgba(212, 175, 55, 0.42)',
          labelBackgroundColor: '#131C2B',
        },
      },
      rightPriceScale: {
        borderColor: 'rgba(255, 255, 255, 0.08)',
        autoScale: workspace.chartSettings.autoScale,
        mode: workspace.chartSettings.logScale
          ? PriceScaleMode.Logarithmic
          : PriceScaleMode.Normal,
        scaleMargins: {
          top: 0.14,
          bottom: workspace.indicators.volume ? 0.24 : 0.14,
        },
      },
      leftPriceScale: {
        visible: false,
        borderColor: 'rgba(255, 255, 255, 0.08)',
        mode: PriceScaleMode.Percentage,
      },
      timeScale: {
        borderColor: 'rgba(255, 255, 255, 0.08)',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 8,
        barSpacing: 8,
      },
    });

    let mainSeries: ISeriesApi<SeriesType>;
    if (workspace.chartType === 'candles') {
      mainSeries = chart.addSeries(CandlestickSeries, {
        upColor: '#10B981',
        downColor: '#EF4444',
        borderUpColor: '#10B981',
        borderDownColor: '#EF4444',
        wickUpColor: '#10B981',
        wickDownColor: '#EF4444',
      });
    } else if (workspace.chartType === 'hollow') {
      mainSeries = chart.addSeries(CandlestickSeries, {
        upColor: 'transparent',
        downColor: '#EF4444',
        borderUpColor: '#10B981',
        borderDownColor: '#EF4444',
        wickUpColor: '#10B981',
        wickDownColor: '#EF4444',
      });
    } else if (workspace.chartType === 'bars') {
      mainSeries = chart.addSeries(BarSeries, {
        upColor: '#10B981',
        downColor: '#EF4444',
        thinBars: false,
      });
    } else if (workspace.chartType === 'line') {
      mainSeries = chart.addSeries(LineSeries, {
        color: '#D4AF37',
        lineWidth: 2,
      });
    } else {
      mainSeries = chart.addSeries(AreaSeries, {
        lineColor: '#D4AF37',
        topColor: 'rgba(212, 175, 55, 0.25)',
        bottomColor: 'rgba(212, 175, 55, 0.01)',
        lineWidth: 2,
      });
    }

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
      lastValueVisible: false,
      priceLineVisible: false,
    });
    chart.priceScale('volume').applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });

    const smaSeries = chart.addSeries(LineSeries, {
      color: '#5B8DEF',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const emaSeries = chart.addSeries(LineSeries, {
      color: '#D4AF37',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const bbUpperSeries = chart.addSeries(LineSeries, {
      color: 'rgba(148, 163, 184, 0.55)',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const bbLowerSeries = chart.addSeries(LineSeries, {
      color: 'rgba(148, 163, 184, 0.55)',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const vwapSeries = chart.addSeries(LineSeries, {
      color: '#C084FC',
      lineWidth: 1,
      lineStyle: LineStyle.Dotted,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const compareSeries = chart.addSeries(LineSeries, {
      color: '#F59E0B',
      lineWidth: 2,
      priceScaleId: 'left',
      priceLineVisible: false,
    });

    let rsiSeries: ISeriesApi<'Line'> | null = null;
    let macdLineSeries: ISeriesApi<'Line'> | null = null;
    let macdSignalSeries: ISeriesApi<'Line'> | null = null;
    let macdHistSeries: ISeriesApi<'Histogram'> | null = null;

    if (workspace.indicators.subPane === 'rsi') {
      rsiSeries = chart.addSeries(
        LineSeries,
        {
          color: '#5B8DEF',
          lineWidth: 2,
          priceLineVisible: false,
        },
        1
      );
      rsiSeries.createPriceLine({
        price: 70,
        color: 'rgba(239, 68, 68, 0.35)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: 'OB',
      });
      rsiSeries.createPriceLine({
        price: 30,
        color: 'rgba(16, 185, 129, 0.35)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: 'OS',
      });
    } else if (workspace.indicators.subPane === 'macd') {
      macdHistSeries = chart.addSeries(
        HistogramSeries,
        {
          priceLineVisible: false,
          lastValueVisible: false,
        },
        1
      );
      macdLineSeries = chart.addSeries(
        LineSeries,
        {
          color: '#5B8DEF',
          lineWidth: 1,
          priceLineVisible: false,
        },
        1
      );
      macdSignalSeries = chart.addSeries(
        LineSeries,
        {
          color: '#D4AF37',
          lineWidth: 1,
          priceLineVisible: false,
        },
        1
      );
    }

    const panes = chart.panes();
    if (panes.length > 1) {
      panes[0].setStretchFactor(0.77);
      panes[1].setStretchFactor(0.23);
    }

    const markersApi = createSeriesMarkers(mainSeries, []);

    chartRef.current = chart;
    mainSeriesRef.current = mainSeries;
    volumeSeriesRef.current = volumeSeries;
    smaSeriesRef.current = smaSeries;
    emaSeriesRef.current = emaSeries;
    bbUpperRef.current = bbUpperSeries;
    bbLowerRef.current = bbLowerSeries;
    vwapRef.current = vwapSeries;
    compareRef.current = compareSeries;
    rsiRef.current = rsiSeries;
    macdLineRef.current = macdLineSeries;
    macdSignalRef.current = macdSignalSeries;
    macdHistRef.current = macdHistSeries;
    markersApiRef.current = markersApi;
    priceLinesRef.current = [];
    lastFitKeyRef.current = '';

    const handleVisibleRangeChange = () => {
      setLayoutTick((t) => t + 1);
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(handleVisibleRangeChange);

    const resizeObs = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      chart.resize(Math.floor(rect.width), Math.floor(rect.height));
      setCanvasSize({
        width: Math.floor(rect.width),
        height: Math.floor(rect.height),
      });
      setLayoutTick((t) => t + 1);
    });
    resizeObs.observe(host);

    return () => {
      resizeObs.disconnect();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleVisibleRangeChange);
      chart.remove();
      chartRef.current = null;
      mainSeriesRef.current = null;
      markersApiRef.current = null;
    };
  }, [workspace.chartType, workspace.indicators.subPane]);

  // Apply dynamic display options (grid, autoScale, logScale, compare left scale) without rebuilding chart
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.applyOptions({
      grid: {
        vertLines: {
          color: workspace.chartSettings.showGrid
            ? 'rgba(255, 255, 255, 0.04)'
            : 'transparent',
        },
        horzLines: {
          color: workspace.chartSettings.showGrid
            ? 'rgba(255, 255, 255, 0.04)'
            : 'transparent',
        },
      },
      rightPriceScale: {
        autoScale: workspace.chartSettings.autoScale,
        mode: workspace.chartSettings.logScale
          ? PriceScaleMode.Logarithmic
          : PriceScaleMode.Normal,
        scaleMargins: {
          top: 0.14,
          bottom: workspace.indicators.volume ? 0.24 : 0.14,
        },
      },
      leftPriceScale: {
        visible: Boolean(compareSymbol && compareBars.length > 0),
        mode: PriceScaleMode.Percentage,
      },
    });
  }, [
    workspace.chartSettings.showGrid,
    workspace.chartSettings.autoScale,
    workspace.chartSettings.logScale,
    workspace.indicators.volume,
    compareSymbol,
    compareBars.length,
  ]);

  // Crosshair legend subscription bound to latest series arrays
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const smaMap = new Map(smaPoints.map((p) => [Number(p.time), p.value]));
    const emaMap = new Map(emaPoints.map((p) => [Number(p.time), p.value]));
    const bbU = new Map(bbPoints.upper.map((p) => [Number(p.time), p.value]));
    const bbL = new Map(bbPoints.lower.map((p) => [Number(p.time), p.value]));
    const vwapMap = new Map(vwapPoints.map((p) => [Number(p.time), p.value]));
    const rsiMap = new Map(rsiPoints.map((p) => [Number(p.time), p.value]));
    const macdMap = new Map(macdPoints.macd.map((p) => [Number(p.time), p.value]));
    const barByTime = new Map(bars.map((b) => [Number(b.time), b]));

    const handler = (param: { time?: unknown }) => {
      if (!param.time || typeof param.time !== 'number') {
        setHoverLegend(null);
        return;
      }
      const b = barByTime.get(param.time);
      if (!b) {
        setHoverLegend(null);
        return;
      }
      setHoverLegend({
        bar: b,
        sma: smaMap.get(param.time),
        ema: emaMap.get(param.time),
        bbUpper: bbU.get(param.time),
        bbLower: bbL.get(param.time),
        vwap: vwapMap.get(param.time),
        rsi: rsiMap.get(param.time),
        macd: macdMap.get(param.time),
      });
    };

    chart.subscribeCrosshairMove(handler);
    return () => {
      chart.unsubscribeCrosshairMove(handler);
    };
  }, [bars, smaPoints, emaPoints, bbPoints, vwapPoints, rsiPoints, macdPoints]);

  // Push price, volume, indicator, and comparison series data
  useEffect(() => {
    const chart = chartRef.current;
    const mainSeries = mainSeriesRef.current;
    if (!chart || !mainSeries) return;

    if (workspace.chartType === 'line' || workspace.chartType === 'area') {
      mainSeries.setData(
        bars.map((b) => ({ time: b.time, value: b.close }))
      );
    } else {
      mainSeries.setData(
        bars.map((b) => ({
          time: b.time,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
        }))
      );
    }

    volumeSeriesRef.current?.setData(
      workspace.indicators.volume
        ? bars.map((b) => ({
            time: b.time,
            value: b.volume,
            color:
              b.close >= b.open
                ? 'rgba(16, 185, 129, 0.34)'
                : 'rgba(239, 68, 68, 0.34)',
          }))
        : []
    );

    smaSeriesRef.current?.setData(smaPoints);
    emaSeriesRef.current?.setData(emaPoints);
    bbUpperRef.current?.setData(bbPoints.upper);
    bbLowerRef.current?.setData(bbPoints.lower);
    vwapRef.current?.setData(vwapPoints);

    if (compareSymbol && compareBars.length > 0 && bars.length > 0) {
      const startTime = Number(bars[0].time);
      const filteredCompare = compareBars.filter((c) => Number(c.time) >= startTime);
      const baseClose = filteredCompare[0]?.close ?? compareBars[0].close;
      compareRef.current?.setData(
        filteredCompare.map((c) => ({
          time: c.time,
          value: baseClose > 0 ? ((c.close - baseClose) / baseClose) * 100 : 0,
        }))
      );
    } else {
      compareRef.current?.setData([]);
    }

    rsiRef.current?.setData(rsiPoints);
    macdHistRef.current?.setData(macdPoints.hist);
    macdLineRef.current?.setData(macdPoints.macd);
    macdSignalRef.current?.setData(macdPoints.signal);

    // Trade fill markers on main series
    if (markersApiRef.current && bars.length > 0) {
      const barTimes = bars.map((b) => Number(b.time));
      const markers = symbolTrades
        .slice(0, 40)
        .map((tr) => {
          const tSec = Math.floor(new Date(tr.executedAt).getTime() / 1000);
          let nearest = barTimes[0];
          let bestDiff = Math.abs(tSec - nearest);
          for (const bt of barTimes) {
            const d = Math.abs(tSec - bt);
            if (d < bestDiff) {
              bestDiff = d;
              nearest = bt;
            }
          }
          return {
            time: nearest as UTCTimestamp,
            position: tr.side === 'buy' ? ('belowBar' as const) : ('aboveBar' as const),
            color: tr.side === 'buy' ? '#10B981' : '#EF4444',
            shape: tr.side === 'buy' ? ('arrowUp' as const) : ('arrowDown' as const),
            text: `${tr.side.toUpperCase()} ${tr.qty}`,
          };
        })
        .sort((a, b) => Number(a.time) - Number(b.time));
      markersApiRef.current.setMarkers(markers);
    }

    const fitKey = `${symbol}:${bars.length > 0 ? Number(bars[0].time) : 0}:${workspace.chartType}:${workspace.indicators.subPane}`;
    if (bars.length > 0 && lastFitKeyRef.current !== fitKey) {
      lastFitKeyRef.current = fitKey;
      chart.timeScale().fitContent();
    }
    setLayoutTick((t) => t + 1);
  }, [
    symbol,
    bars,
    compareSymbol,
    compareBars,
    smaPoints,
    emaPoints,
    bbPoints,
    vwapPoints,
    rsiPoints,
    macdPoints,
    symbolTrades,
    workspace.chartType,
    workspace.indicators.volume,
    workspace.indicators.subPane,
  ]);

  // Price lines for positions, SL/TP, pending orders, and alerts
  useEffect(() => {
    const mainSeries = mainSeriesRef.current;
    if (!mainSeries) return;

    for (const pl of priceLinesRef.current) {
      try {
        mainSeries.removePriceLine(pl);
      } catch {
        // Ignore stale price line
      }
    }
    priceLinesRef.current = [];

    if (workspace.chartSettings.showPositionLines) {
      for (const pos of openPositions) {
        priceLinesRef.current.push(
          mainSeries.createPriceLine({
            price: pos.entryPrice,
            color: pos.side === 'buy' ? '#10B981' : '#EF4444',
            lineWidth: 1,
            lineStyle: LineStyle.Solid,
            axisLabelVisible: true,
            title: `${pos.side.toUpperCase()} ${pos.qty}`,
          })
        );
        if (workspace.chartSettings.showOrderLines && pos.stopLoss) {
          priceLinesRef.current.push(
            mainSeries.createPriceLine({
              price: pos.stopLoss,
              color: '#EF4444',
              lineWidth: 1,
              lineStyle: LineStyle.Dashed,
              axisLabelVisible: true,
              title: 'SL',
            })
          );
        }
        if (workspace.chartSettings.showOrderLines && pos.takeProfit) {
          priceLinesRef.current.push(
            mainSeries.createPriceLine({
              price: pos.takeProfit,
              color: '#10B981',
              lineWidth: 1,
              lineStyle: LineStyle.Dashed,
              axisLabelVisible: true,
              title: 'TP',
            })
          );
        }
      }
    }

    if (workspace.chartSettings.showOrderLines) {
      for (const ord of pendingOrders) {
        const triggerPrice = ord.limitPrice ?? ord.stopPrice;
        if (!triggerPrice) continue;
        priceLinesRef.current.push(
          mainSeries.createPriceLine({
            price: triggerPrice,
            color: '#F59E0B',
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: `${ord.type.toUpperCase()} ${ord.side.toUpperCase()}`,
          })
        );
      }
    }

    for (const alt of symbolAlerts.filter((a) => !a.triggered)) {
      priceLinesRef.current.push(
        mainSeries.createPriceLine({
          price: alt.targetPrice,
          color: '#D4AF37',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: `ALERT ${alt.condition === 'above' ? '↑' : '↓'}`,
        })
      );
    }
  }, [
    openPositions,
    pendingOrders,
    symbolAlerts,
    workspace.chartSettings.showPositionLines,
    workspace.chartSettings.showOrderLines,
    workspace.chartType,
    workspace.indicators.subPane,
  ]);

  // Coordinate helpers for SVG drawing overlay
  const pointFromMouse = (e: React.MouseEvent<SVGSVGElement>): PendingAnchor | null => {
    const chart = chartRef.current;
    const series = mainSeriesRef.current;
    const el = containerRef.current;
    if (!chart || !series || !el || bars.length === 0) return null;

    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const price = series.coordinateToPrice(y);
    if (price === null || !Number.isFinite(price)) return null;

    const timeScale = chart.timeScale();
    const logical = timeScale.coordinateToLogical(x);
    const idx =
      logical !== null && Number.isFinite(logical)
        ? Math.max(0, Math.min(bars.length - 1, Math.round(Number(logical))))
        : bars.length - 1;
    const tVal = timeScale.coordinateToTime(x);
    const tsSec =
      typeof tVal === 'number'
        ? tVal
        : Number(bars[idx]?.time ?? bars[bars.length - 1].time);

    return {
      index: idx,
      price: Number(price),
      timestamp: tsSec,
    };
  };

  const toCoords = (pt: { index: number; price: number; timestamp?: number }) => {
    const chart = chartRef.current;
    const series = mainSeriesRef.current;
    if (!chart || !series) return null;
    const y = series.priceToCoordinate(pt.price);
    if (y === null || !Number.isFinite(y)) return null;

    const ts = chart.timeScale();
    let x: number | null = null;
    if (typeof pt.timestamp === 'number') {
      const rawSec = pt.timestamp > 1e12 ? Math.floor(pt.timestamp / 1000) : pt.timestamp;
      const byTime = ts.timeToCoordinate(rawSec as UTCTimestamp);
      if (byTime !== null) x = Number(byTime);
    }
    if (x === null) {
      const byLogical = ts.logicalToCoordinate(pt.index as unknown as Logical);
      if (byLogical !== null) x = Number(byLogical);
    }
    if (x === null || !Number.isFinite(x)) return null;
    return { x, y: Number(y) };
  };

  const handleSvgClick = async (e: React.MouseEvent<SVGSVGElement>) => {
    if (drawMode === 'none') return;
    const pt = pointFromMouse(e);
    if (!pt) return;

    if (drawMode === 'horizontal') {
      await onCreateDrawing({
        kind: 'horizontal',
        p1: pt,
        label: `${formatPrice(pt.price)}`,
      });
      onSetDrawMode('none');
      return;
    }

    if (!anchor) {
      setAnchor(pt);
      setCursorPoint(pt);
      return;
    }

    await onCreateDrawing({
      kind: drawMode,
      p1: anchor,
      p2: pt,
    });
    setAnchor(null);
    setCursorPoint(null);
    onSetDrawMode('none');
  };

  const activeLegend = useMemo(() => {
    if (hoverLegend) return hoverLegend;
    const last = bars[bars.length - 1];
    if (!last) return null;
    return {
      bar: last,
      sma: smaPoints[smaPoints.length - 1]?.value,
      ema: emaPoints[emaPoints.length - 1]?.value,
      bbUpper: bbPoints.upper[bbPoints.upper.length - 1]?.value,
      bbLower: bbPoints.lower[bbPoints.lower.length - 1]?.value,
      vwap: vwapPoints[vwapPoints.length - 1]?.value,
      rsi: rsiPoints[rsiPoints.length - 1]?.value,
      macd: macdPoints.macd[macdPoints.macd.length - 1]?.value,
    };
  }, [
    hoverLegend,
    bars,
    smaPoints,
    emaPoints,
    bbPoints,
    vwapPoints,
    rsiPoints,
    macdPoints,
  ]);

  const cryptoSuggestions = useMemo(
    () => allInstruments.filter((i) => i.assetClass === 'Crypto').slice(0, 3),
    [allInstruments]
  );

  // Force recomputation of SVG coordinates when layoutTick updates
  const renderedDrawings = useMemo(() => {
    void layoutTick;
    return drawings.map((d) => ({
      drawing: d,
      c1: toCoords(d.p1),
      c2: d.p2 ? toCoords(d.p2) : null,
      yOnly: mainSeriesRef.current?.priceToCoordinate(d.p1.price) ?? null,
    }));
  }, [drawings, layoutTick, canvasSize, bars]);

  const previewCoords = useMemo(() => {
    void layoutTick;
    if (!anchor || !cursorPoint) return null;
    return {
      c1: toCoords(anchor),
      c2: toCoords(cursorPoint),
    };
  }, [anchor, cursorPoint, layoutTick]);

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden bg-[#06090F] select-none"
    >
      {/* Full-Viewport Chart Host */}
      <div ref={chartHostRef} className="h-full w-full" />

      {/* Top-Left Non-Obstructive Translucent OHLCV + Indicator Legend */}
      <div
        className={`pointer-events-none absolute left-3 z-10 flex max-w-[calc(100%-96px)] flex-col gap-1 transition-all duration-150 ${
          isFullscreen ? 'top-[58px]' : 'top-[106px]'
        }`}
      >
        <div className="keepline-desk-glass flex flex-wrap items-center gap-x-3 gap-y-0.5 rounded-lg px-2.5 py-1">
          <span className="font-mono text-xs font-semibold text-white">
            {symbol}
          </span>
          {activeLegend && (
            <div className="flex flex-wrap items-center gap-x-2.5 font-mono text-[11px] tabular-nums">
              <span className="text-slate-400">
                O <span className="text-slate-100">{formatPrice(activeLegend.bar.open)}</span>
              </span>
              <span className="text-slate-400">
                H <span className="text-emerald-400">{formatPrice(activeLegend.bar.high)}</span>
              </span>
              <span className="text-slate-400">
                L <span className="text-red-400">{formatPrice(activeLegend.bar.low)}</span>
              </span>
              <span className="text-slate-400">
                C{' '}
                <span
                  className={
                    activeLegend.bar.close >= activeLegend.bar.open
                      ? 'text-emerald-400'
                      : 'text-red-400'
                  }
                >
                  {formatPrice(activeLegend.bar.close)}
                </span>
              </span>
              <span className="hidden text-slate-400 sm:inline">
                V{' '}
                <span className="text-slate-200">
                  {activeLegend.bar.volume.toLocaleString('en-US', {
                    maximumFractionDigits: 2,
                  })}
                </span>
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-2 font-mono text-[10px] tabular-nums">
          {workspace.indicators.sma20 && activeLegend?.sma !== undefined && (
            <span className="text-[#5B8DEF]">
              SMA20 {formatPrice(activeLegend.sma)}
            </span>
          )}
          {workspace.indicators.ema20 && activeLegend?.ema !== undefined && (
            <span className="text-[#D4AF37]">
              EMA20 {formatPrice(activeLegend.ema)}
            </span>
          )}
          {workspace.indicators.bb &&
            activeLegend?.bbUpper !== undefined &&
            activeLegend?.bbLower !== undefined && (
              <span className="text-slate-400">
                BB {formatPrice(activeLegend.bbUpper)} / {formatPrice(activeLegend.bbLower)}
              </span>
            )}
          {workspace.indicators.vwap && activeLegend?.vwap !== undefined && (
            <span className="text-purple-300">
              VWAP {formatPrice(activeLegend.vwap)}
            </span>
          )}
          {workspace.indicators.subPane === 'rsi' && activeLegend?.rsi !== undefined && (
            <span className="text-[#5B8DEF]">RSI(14) {activeLegend.rsi.toFixed(1)}</span>
          )}
          {workspace.indicators.subPane === 'macd' && activeLegend?.macd !== undefined && (
            <span className="text-[#5B8DEF]">MACD {activeLegend.macd.toFixed(2)}</span>
          )}
          {compareSymbol && (
            <span className="text-amber-300">vs {compareSymbol} (%)</span>
          )}
          <span className="hidden text-slate-500 md:inline">
            {instrument?.sessionNote ?? sessionNote}
          </span>
        </div>
      </div>

      {/* Interactive Drawing Mode Banner */}
      {drawMode !== 'none' && (
        <div
          className={`keepline-desk-glass-popover fixed left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full px-3 py-1 text-[11px] text-amber-100 ${
            isFullscreen ? 'top-[58px]' : 'top-[106px]'
          }`}
        >
          <span>
            {drawMode === 'horizontal'
              ? 'Click chart to place horizontal level'
              : anchor
                ? 'Click second point to finish drawing'
                : `Click starting point for ${drawMode}`}
          </span>
          <button
            type="button"
            onClick={() => {
              setAnchor(null);
              onSetDrawMode('none');
            }}
            className="rounded-full p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
            title="Cancel drawing (Esc)"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* SVG Drawing Overlay */}
      <svg
        width={canvasSize.width}
        height={canvasSize.height}
        onClick={handleSvgClick}
        onMouseMove={(e) => {
          if (drawMode !== 'none' && anchor) {
            const pt = pointFromMouse(e);
            if (pt) setCursorPoint(pt);
          }
        }}
        className={`absolute inset-0 z-10 ${
          drawMode !== 'none' ? 'pointer-events-auto cursor-crosshair' : 'pointer-events-none'
        }`}
      >
        {renderedDrawings.map(({ drawing, c1, c2, yOnly }) => {
          if (drawing.kind === 'horizontal' && yOnly !== null) {
            const y = Number(yOnly);
            return (
              <g key={drawing.id}>
                <line
                  x1={0}
                  y1={y}
                  x2={Math.max(0, canvasSize.width - 70)}
                  y2={y}
                  stroke={drawing.color ?? '#D4AF37'}
                  strokeWidth={1.25}
                  strokeDasharray="5 3"
                />
                <text
                  x={12}
                  y={y - 5}
                  fill="#FDE68A"
                  fontSize="10"
                  fontFamily="ui-monospace, monospace"
                >
                  H {formatPrice(drawing.p1.price)}
                </text>
              </g>
            );
          }

          if (drawing.kind === 'trendline' && c1 && c2) {
            return (
              <g key={drawing.id}>
                <line
                  x1={c1.x}
                  y1={c1.y}
                  x2={c2.x}
                  y2={c2.y}
                  stroke={drawing.color ?? '#5B8DEF'}
                  strokeWidth={1.75}
                />
                <circle cx={c1.x} cy={c1.y} r={3} fill="#5B8DEF" />
                <circle cx={c2.x} cy={c2.y} r={3} fill="#5B8DEF" />
              </g>
            );
          }

          if (drawing.kind === 'rectangle' && c1 && c2) {
            const rx = Math.min(c1.x, c2.x);
            const ry = Math.min(c1.y, c2.y);
            const rw = Math.max(4, Math.abs(c2.x - c1.x));
            const rh = Math.max(4, Math.abs(c2.y - c1.y));
            return (
              <rect
                key={drawing.id}
                x={rx}
                y={ry}
                width={rw}
                height={rh}
                fill="rgba(212, 175, 55, 0.1)"
                stroke="#D4AF37"
                strokeWidth={1}
                strokeDasharray="3 3"
              />
            );
          }

          if (drawing.kind === 'fibonacci' && c1 && c2) {
            const leftX = Math.min(c1.x, c2.x);
            const rightX = Math.max(c1.x, c2.x, leftX + 90);
            const highP = Math.max(drawing.p1.price, drawing.p2?.price ?? drawing.p1.price);
            const lowP = Math.min(drawing.p1.price, drawing.p2?.price ?? drawing.p1.price);
            const series = mainSeriesRef.current;
            if (!series) return null;

            return (
              <g key={drawing.id}>
                <line
                  x1={c1.x}
                  y1={c1.y}
                  x2={c2.x}
                  y2={c2.y}
                  stroke="rgba(212, 175, 55, 0.45)"
                  strokeDasharray="2 3"
                />
                {FIB_LEVELS.map((lvl) => {
                  const p = highP - (highP - lowP) * lvl;
                  const yCoord = series.priceToCoordinate(p);
                  if (yCoord === null) return null;
                  const y = Number(yCoord);
                  const isGolden = lvl === 0.618 || lvl === 0.5;
                  return (
                    <g key={lvl}>
                      <line
                        x1={leftX}
                        y1={y}
                        x2={rightX}
                        y2={y}
                        stroke={isGolden ? '#D4AF37' : 'rgba(148, 163, 184, 0.45)'}
                        strokeWidth={isGolden ? 1.2 : 0.9}
                      />
                      <text
                        x={leftX + 4}
                        y={y - 3}
                        fill={isGolden ? '#FDE68A' : '#94A3B8'}
                        fontSize="9"
                        fontFamily="ui-monospace, monospace"
                      >
                        {(lvl * 100).toFixed(1)}% ({formatPrice(p)})
                      </text>
                    </g>
                  );
                })}
              </g>
            );
          }

          return null;
        })}

        {/* Live 2-point preview during active drawing */}
        {previewCoords?.c1 && previewCoords?.c2 && (
          <g opacity={0.8}>
            {drawMode === 'rectangle' ? (
              <rect
                x={Math.min(previewCoords.c1.x, previewCoords.c2.x)}
                y={Math.min(previewCoords.c1.y, previewCoords.c2.y)}
                width={Math.abs(previewCoords.c2.x - previewCoords.c1.x)}
                height={Math.abs(previewCoords.c2.y - previewCoords.c1.y)}
                fill="rgba(212, 175, 55, 0.14)"
                stroke="#D4AF37"
                strokeDasharray="4 2"
              />
            ) : (
              <line
                x1={previewCoords.c1.x}
                y1={previewCoords.c1.y}
                x2={previewCoords.c2.x}
                y2={previewCoords.c2.y}
                stroke="#D4AF37"
                strokeWidth={1.5}
                strokeDasharray="4 2"
              />
            )}
          </g>
        )}
      </svg>

      {/* Compact Active Drawings Chip Strip */}
      {drawings.length > 0 && (
        <div className="pointer-events-none fixed bottom-14 left-3 z-15 flex flex-wrap gap-1">
          {drawings.slice(-5).map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => void onDeleteDrawing(d.id)}
              title={`Delete ${d.kind} drawing`}
              className="keepline-desk-glass pointer-events-auto inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[10px] text-slate-200 hover:border-red-400/50 hover:text-red-300"
            >
              <span>
                {d.kind === 'horizontal'
                  ? `H ${formatPrice(d.p1.price)}`
                  : d.kind === 'trendline'
                    ? 'Trend'
                    : d.kind === 'fibonacci'
                      ? 'Fib'
                      : 'Zone'}
              </span>
              <Trash2 className="h-2.5 w-2.5" />
            </button>
          ))}
        </div>
      )}

      {/* Honest Empty / Unavailable Market Feed State */}
      {bars.length === 0 && (
        <div className="pointer-events-none fixed inset-0 z-10 flex items-center justify-center p-6">
          <div className="keepline-desk-glass-popover pointer-events-auto max-w-md space-y-3 rounded-xl p-5 text-center">
            <div className="flex items-center justify-center gap-2">
              <span className="font-mono text-sm font-semibold text-white">
                {symbol}
              </span>
              <FeedStatusBadge status={feedStatus} compact />
            </div>
            <p className="text-xs leading-relaxed text-slate-300">
              {chartLoading
                ? 'Loading historical OHLCV bars from market adapter...'
                : feedError ||
                  `Live candle feed is currently ${feedStatus.toLowerCase()} for ${symbol}. Keepline never displays fabricated candles or prices.`}
            </p>
            <div className="font-mono text-[11px] text-slate-500">
              {providerName} · {formatDataTimestamp(dataTimestamp)}
            </div>
            {!chartLoading && cryptoSuggestions.length > 0 && (
              <div className="pt-1">
                <div className="mb-2 text-[11px] text-slate-400">
                  Switch to a live 24/7 market feed:
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  {cryptoSuggestions.map((item) => (
                    <button
                      key={item.symbol}
                      type="button"
                      onClick={() => onSelectSymbol(item.symbol)}
                      className="rounded border border-[#D4AF37]/35 bg-[#D4AF37]/10 px-2.5 py-1 font-mono text-xs text-amber-200 hover:bg-[#D4AF37]/20"
                    >
                      {item.symbol}{' '}
                      {item.changePct !== null ? `(${formatPct(item.changePct)})` : ''}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Bottom-right Subtle Live Price Watermark */}
      {liveMark !== null && bars.length > 0 && (
        <div className="pointer-events-none absolute bottom-8 right-20 z-10 hidden font-mono text-[10px] text-slate-500 sm:block">
          Mark ${formatPrice(liveMark)} · {providerName}
        </div>
      )}
    </div>
  );
};
