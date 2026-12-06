import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PanelRight, SlidersHorizontal } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiRequest } from '../../lib/apiClient';
import type {
  AccountTransaction,
  CandlePoint,
  ChartDrawing,
  DeskSavedLayout,
  DeskWorkspacePreferences,
  MarketFeedStatus,
  Order,
  OrderSide,
  OrderType,
  Position,
  PriceAlert,
  Timeframe,
  Trade,
  Watchlist,
} from '../../server/types';
import { formatCurrency, formatPrice } from '../../utils/format';
import { useParticles } from '../particles/ParticleSystem';
import type { LiveInstrumentRow } from './DashboardView';
import { BottomPositionsPanel } from './desk/BottomPositionsPanel';
import {
  DEFAULT_DESK_WORKSPACE,
  DrawingToolKind,
} from './desk/deskTypes';
import { GlassOrderExecutionPanel } from './desk/GlassOrderExecutionPanel';
import { LightweightChartCanvas } from './desk/LightweightChartCanvas';
import { OptionalInfoDrawer } from './desk/OptionalInfoDrawer';
import { TopTradingToolbar } from './desk/TopTradingToolbar';

interface TradingDeskViewProps {
  selectedSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  instruments: LiveInstrumentRow[];
}

function getTimeframeBucketMs(tf: Timeframe): number {
  switch (tf) {
    case '1M':
      return 60_000;
    case '5M':
      return 5 * 60_000;
    case '15M':
      return 15 * 60_000;
    case '30M':
      return 30 * 60_000;
    case '1H':
      return 60 * 60_000;
    case '4H':
      return 4 * 60 * 60_000;
    case '1D':
      return 24 * 60 * 60_000;
    case '1W':
      return 7 * 24 * 60 * 60_000;
  }
}

function mergeWorkspacePrefs(
  raw?: Partial<DeskWorkspacePreferences> | null
): DeskWorkspacePreferences {
  if (!raw) return DEFAULT_DESK_WORKSPACE;
  return {
    ...DEFAULT_DESK_WORKSPACE,
    ...raw,
    executionOpen: raw.executionOpen ?? DEFAULT_DESK_WORKSPACE.executionOpen,
    indicators: {
      ...DEFAULT_DESK_WORKSPACE.indicators,
      ...(raw.indicators ?? {}),
    },
    chartSettings: {
      ...DEFAULT_DESK_WORKSPACE.chartSettings,
      ...(raw.chartSettings ?? {}),
    },
    visibleToolbarTools: {
      ...DEFAULT_DESK_WORKSPACE.visibleToolbarTools,
      ...(raw.visibleToolbarTools ?? {}),
    },
    savedLayouts: Array.isArray(raw.savedLayouts)
      ? raw.savedLayouts
      : DEFAULT_DESK_WORKSPACE.savedLayouts,
  };
}

export const TradingDeskView: React.FC<TradingDeskViewProps> = ({
  selectedSymbol,
  onSelectSymbol,
  instruments,
}) => {
  const { session, refreshMe } = useAuth();
  const { emitTradeSuccess, emitProfit, emitLoss } = useParticles();

  const userId = session?.user.id ?? 'anon';
  const localWsKey = `keepline_desk_ws_${userId}`;

  const [workspace, setWorkspace] = useState<DeskWorkspacePreferences>(() => {
    try {
      const cached = localStorage.getItem(localWsKey);
      if (cached) {
        return mergeWorkspacePrefs(JSON.parse(cached));
      }
    } catch {
      // Ignore storage error
    }
    return mergeWorkspacePrefs(session?.settings.deskWorkspace);
  });

  useEffect(() => {
    if (session?.settings.deskWorkspace) {
      setWorkspace((prev) => {
        try {
          if (localStorage.getItem(localWsKey)) return prev;
        } catch {
          // Ignore storage error
        }
        return mergeWorkspacePrefs(session.settings.deskWorkspace);
      });
    }
  }, [session?.user.id]);

  const wsSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const updateWorkspace = useCallback(
    (updater: (prev: DeskWorkspacePreferences) => DeskWorkspacePreferences) => {
      setWorkspace((prev) => {
        const next = updater(prev);
        try {
          localStorage.setItem(localWsKey, JSON.stringify(next));
        } catch {
          // Ignore quota error
        }
        if (wsSaveTimerRef.current) clearTimeout(wsSaveTimerRef.current);
        wsSaveTimerRef.current = setTimeout(() => {
          void apiRequest('/api/auth/settings', {
            method: 'PATCH',
            body: { deskWorkspace: next },
          }).catch(() => undefined);
        }, 450);
        return next;
      });
    },
    [localWsKey]
  );

  useEffect(() => {
    return () => {
      if (wsSaveTimerRef.current) clearTimeout(wsSaveTimerRef.current);
    };
  }, []);

  const [timeframe, setTimeframe] = useState<Timeframe>('15M');
  const [candles, setCandles] = useState<CandlePoint[]>([]);
  const [compareSymbol, setCompareSymbol] = useState<string | null>(null);
  const [compareCandles, setCompareCandles] = useState<CandlePoint[]>([]);
  const [feedMeta, setFeedMeta] = useState<{
    feedStatus: MarketFeedStatus;
    providerName: string;
    dataTimestamp: string | null;
    sessionNote: string;
    error?: string;
  } | null>(null);
  const [chartLoading, setChartLoading] = useState(false);

  const [drawings, setDrawings] = useState<ChartDrawing[]>([]);
  const [drawMode, setDrawMode] = useState<DrawingToolKind>('none');
  const [undoStack, setUndoStack] = useState<
    Array<{ action: 'add' | 'delete'; drawing: ChartDrawing }>
  >([]);
  const [redoStack, setRedoStack] = useState<
    Array<{ action: 'add' | 'delete'; drawing: ChartDrawing }>
  >([]);

  const [buyingPower, setBuyingPower] = useState(10000);
  const [equity, setEquity] = useState(10000);
  const [openPositions, setOpenPositions] = useState<Position[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [trades, setTrades] = useState<Trade[]>([]);
  const [transactions, setTransactions] = useState<AccountTransaction[]>([]);
  const [alerts, setAlerts] = useState<PriceAlert[]>([]);
  const [watchlists, setWatchlists] = useState<Watchlist[]>([]);

  const [side, setSide] = useState<OrderSide>('buy');
  const [orderType, setOrderType] = useState<OrderType>(
    session?.settings.defaultOrderType ?? 'market'
  );
  const [mobileTicketOpen, setMobileTicketOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [openSearchSignal, setOpenSearchSignal] = useState(0);
  const [deskToast, setDeskToast] = useState<string | null>(null);

  const terminalRootRef = useRef<HTMLDivElement | null>(null);

  const loadDeskData = useCallback(async () => {
    setChartLoading(true);
    try {
      const [candleRes, portRes, drawRes, alertRes, wlRes] = await Promise.all([
        apiRequest<{
          instrument: LiveInstrumentRow;
          candles: CandlePoint[];
          error?: string;
        }>(
          `/api/trading/market/candles/${encodeURIComponent(
            selectedSymbol
          )}?timeframe=${timeframe}`
        ),
        apiRequest<{
          snapshot: { buyingPower: number; equity: number };
          openPositions: Position[];
          orders: Order[];
          trades: Trade[];
          transactions: AccountTransaction[];
        }>('/api/trading/portfolio'),
        apiRequest<{ drawings: ChartDrawing[] }>(
          `/api/trading/drawings?symbol=${encodeURIComponent(selectedSymbol)}`
        ),
        apiRequest<{ alerts: PriceAlert[] }>('/api/trading/alerts'),
        apiRequest<{ watchlists: Watchlist[] }>('/api/trading/watchlists'),
      ]);

      setCandles(candleRes.candles);
      setFeedMeta({
        feedStatus: candleRes.instrument.feedStatus,
        providerName: candleRes.instrument.providerName,
        dataTimestamp: candleRes.instrument.dataTimestamp,
        sessionNote: candleRes.instrument.sessionNote,
        error: candleRes.error,
      });
      setBuyingPower(portRes.snapshot.buyingPower);
      setEquity(portRes.snapshot.equity);
      setOpenPositions(portRes.openPositions);
      setOrders(portRes.orders);
      setTrades(portRes.trades);
      setTransactions(portRes.transactions ?? []);
      setDrawings(drawRes.drawings);
      setAlerts(alertRes.alerts);
      setWatchlists(wlRes.watchlists);
    } catch {
      // Keep honest unavailable state
    } finally {
      setChartLoading(false);
    }
  }, [selectedSymbol, timeframe]);

  useEffect(() => {
    setUndoStack([]);
    setRedoStack([]);
    void loadDeskData();
    const poll = setInterval(() => {
      void loadDeskData();
    }, 30_000);
    return () => clearInterval(poll);
  }, [loadDeskData]);

  useEffect(() => {
    if (!compareSymbol || compareSymbol === selectedSymbol) {
      setCompareCandles([]);
      return;
    }
    let cancelled = false;
    void apiRequest<{ candles: CandlePoint[] }>(
      `/api/trading/market/candles/${encodeURIComponent(
        compareSymbol
      )}?timeframe=${timeframe}`
    )
      .then((res) => {
        if (!cancelled) setCompareCandles(res.candles);
      })
      .catch(() => {
        if (!cancelled) setCompareCandles([]);
      });
    return () => {
      cancelled = true;
    };
  }, [compareSymbol, selectedSymbol, timeframe]);

  const activeInst = useMemo(
    () => instruments.find((i) => i.symbol === selectedSymbol),
    [instruments, selectedSymbol]
  );

  const liveMark = activeInst?.price ?? null;
  const effectiveFeedStatus: MarketFeedStatus =
    activeInst?.feedStatus ?? feedMeta?.feedStatus ?? 'DATA UNAVAILABLE';

  const syncedCandles = useMemo(() => {
    if (candles.length === 0 || liveMark === null || !activeInst?.dataTimestamp) {
      return candles;
    }
    const tickMs = new Date(activeInst.dataTimestamp).getTime();
    if (!Number.isFinite(tickMs)) return candles;
    const bucketMs = getTimeframeBucketMs(timeframe);
    const bucketStart = Math.floor(tickMs / bucketMs) * bucketMs;
    const last = candles[candles.length - 1];

    if (bucketStart > last.timestamp) {
      return [
        ...candles.slice(1),
        {
          time: new Date(bucketStart).toISOString(),
          timestamp: bucketStart,
          open: last.close,
          high: Math.max(last.close, liveMark),
          low: Math.min(last.close, liveMark),
          close: liveMark,
          volume: 0,
        },
      ];
    }

    const updated = [...candles];
    updated[updated.length - 1] = {
      ...last,
      high: Math.max(last.high, liveMark),
      low: Math.min(last.low, liveMark),
      close: liveMark,
    };
    return updated;
  }, [candles, liveMark, activeInst?.dataTimestamp, timeframe]);

  useEffect(() => {
    const onFsChange = () => {
      if (document.fullscreenElement) setIsFullscreen(true);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    if (!isFullscreen) {
      try {
        if (terminalRootRef.current?.requestFullscreen) {
          await terminalRootRef.current.requestFullscreen();
        }
      } catch {
        // Iframe sandbox fallback uses fixed full-viewport mode
      }
      setIsFullscreen(true);
    } else {
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
        }
      } catch {
        // Ignore
      }
      setIsFullscreen(false);
    }
  }, [isFullscreen]);

  const handleCreateDrawing = useCallback(
    async (payload: {
      kind: Exclude<DrawingToolKind, 'none'>;
      p1: { index: number; price: number; timestamp?: number };
      p2?: { index: number; price: number; timestamp?: number };
      label?: string;
    }) => {
      const res = await apiRequest<{ drawing: ChartDrawing }>(
        '/api/trading/drawings',
        {
          method: 'POST',
          body: { symbol: selectedSymbol, ...payload },
        }
      );
      setDrawings((prev) => [...prev, res.drawing]);
      setUndoStack((prev) => [...prev, { action: 'add', drawing: res.drawing }]);
      setRedoStack([]);
    },
    [selectedSymbol]
  );

  const handleDeleteDrawing = useCallback(
    async (id: string) => {
      const target = drawings.find((d) => d.id === id);
      await apiRequest(`/api/trading/drawings/${id}`, { method: 'DELETE' });
      setDrawings((prev) => prev.filter((d) => d.id !== id));
      if (target) {
        setUndoStack((prev) => [...prev, { action: 'delete', drawing: target }]);
        setRedoStack([]);
      }
    },
    [drawings]
  );

  const handleClearDrawings = useCallback(async () => {
    await apiRequest(
      `/api/trading/drawings/symbol/${encodeURIComponent(selectedSymbol)}`,
      { method: 'DELETE' }
    );
    setDrawings([]);
    setUndoStack([]);
    setRedoStack([]);
  }, [selectedSymbol]);

  const handleUndo = useCallback(async () => {
    const last = undoStack[undoStack.length - 1];
    if (!last) return;
    setUndoStack((s) => s.slice(0, -1));
    if (last.action === 'add') {
      await apiRequest(`/api/trading/drawings/${last.drawing.id}`, {
        method: 'DELETE',
      });
      setDrawings((prev) => prev.filter((d) => d.id !== last.drawing.id));
      setRedoStack((s) => [...s, last]);
    } else {
      const res = await apiRequest<{ drawing: ChartDrawing }>(
        '/api/trading/drawings',
        {
          method: 'POST',
          body: {
            symbol: last.drawing.symbol,
            kind: last.drawing.kind,
            p1: last.drawing.p1,
            p2: last.drawing.p2,
            color: last.drawing.color,
            label: last.drawing.label,
          },
        }
      );
      setDrawings((prev) => [...prev, res.drawing]);
      setRedoStack((s) => [...s, { action: 'delete', drawing: res.drawing }]);
    }
  }, [undoStack]);

  const handleRedo = useCallback(async () => {
    const last = redoStack[redoStack.length - 1];
    if (!last) return;
    setRedoStack((s) => s.slice(0, -1));
    if (last.action === 'add') {
      const res = await apiRequest<{ drawing: ChartDrawing }>(
        '/api/trading/drawings',
        {
          method: 'POST',
          body: {
            symbol: last.drawing.symbol,
            kind: last.drawing.kind,
            p1: last.drawing.p1,
            p2: last.drawing.p2,
            color: last.drawing.color,
            label: last.drawing.label,
          },
        }
      );
      setDrawings((prev) => [...prev, res.drawing]);
      setUndoStack((s) => [...s, { action: 'add', drawing: res.drawing }]);
    } else {
      await apiRequest(`/api/trading/drawings/${last.drawing.id}`, {
        method: 'DELETE',
      });
      setDrawings((prev) => prev.filter((d) => d.id !== last.drawing.id));
      setUndoStack((s) => [...s, last]);
    }
  }, [redoStack]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) void handleRedo();
        else void handleUndo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        void handleRedo();
        return;
      }

      if (e.key === '/') {
        e.preventDefault();
        setOpenSearchSignal((n) => n + 1);
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        void toggleFullscreen();
      } else if (e.key.toLowerCase() === 'w') {
        e.preventDefault();
        updateWorkspace((w) => ({ ...w, sidePanelOpen: !w.sidePanelOpen }));
      } else if (e.key.toLowerCase() === 'b') {
        setSide('buy');
      } else if (e.key.toLowerCase() === 's') {
        setSide('sell');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo, toggleFullscreen, updateWorkspace]);

  const handleSubmitOrder = async (payload: {
    side: OrderSide;
    type: OrderType;
    qty: number;
    limitPrice?: number;
    stopPrice?: number;
    stopLoss?: number;
    takeProfit?: number;
  }): Promise<{ ok: boolean; message: string }> => {
    try {
      const res = await apiRequest<{
        order: Order;
        snapshot: { buyingPower: number; equity: number };
      }>('/api/trading/orders', {
        method: 'POST',
        body: { symbol: selectedSymbol, ...payload },
      });

      const rect =
        terminalRootRef.current?.getBoundingClientRect() ?? new DOMRect(0, 0, 100, 100);
      emitTradeSuccess(rect);
      setBuyingPower(res.snapshot.buyingPower);
      setEquity(res.snapshot.equity);
      await Promise.all([loadDeskData(), refreshMe()]);

      return {
        ok: true,
        message:
          res.order.status === 'filled'
            ? `Filled ${res.order.side.toUpperCase()} ${res.order.qty} ${selectedSymbol} @ $${formatPrice(res.order.filledPrice)}`
            : `Armed ${res.order.type.toUpperCase()} ${res.order.side.toUpperCase()} order.`,
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof ApiError ? err.message : 'Order execution failed.',
      };
    }
  };

  const handleClosePosition = async (positionId: string) => {
    try {
      const res = await apiRequest<{ position: Position }>(
        `/api/trading/positions/${positionId}/close`,
        { method: 'POST', body: {} }
      );
      const pnl = res.position.realizedPnl ?? 0;
      const rect =
        terminalRootRef.current?.getBoundingClientRect() ?? new DOMRect(0, 0, 100, 100);
      if (pnl >= 0) emitProfit(rect);
      else emitLoss(rect);
      setDeskToast(
        `Closed ${res.position.symbol} (${formatCurrency(pnl, true)})`
      );
      setTimeout(() => setDeskToast(null), 2600);
      await Promise.all([loadDeskData(), refreshMe()]);
    } catch (err) {
      setDeskToast(
        err instanceof ApiError ? err.message : 'Unable to close position.'
      );
      setTimeout(() => setDeskToast(null), 3000);
    }
  };

  const handleUpdatePositionRisk = async (
    positionId: string,
    stopLoss?: number | null,
    takeProfit?: number | null
  ) => {
    await apiRequest(`/api/trading/positions/${positionId}`, {
      method: 'PATCH',
      body: { stopLoss, takeProfit },
    });
    await loadDeskData();
  };

  const handleModifyPendingOrder = async (
    orderId: string,
    patch: {
      limitPrice?: number | null;
      stopPrice?: number | null;
      stopLoss?: number | null;
      takeProfit?: number | null;
    }
  ) => {
    await apiRequest(`/api/trading/orders/${orderId}`, {
      method: 'PATCH',
      body: patch,
    });
    await loadDeskData();
  };

  const handleCancelOrder = async (orderId: string) => {
    await apiRequest(`/api/trading/orders/${orderId}`, { method: 'DELETE' });
    await loadDeskData();
  };

  const handleCreateAlert = async (
    condition: 'above' | 'below',
    targetPrice: number
  ) => {
    await apiRequest('/api/trading/alerts', {
      method: 'POST',
      body: { symbol: selectedSymbol, condition, targetPrice },
    });
    await loadDeskData();
  };

  const handleDeleteAlert = async (id: string) => {
    await apiRequest(`/api/trading/alerts/${id}`, { method: 'DELETE' });
    setAlerts((prev) => prev.filter((a) => a.id !== id));
  };

  const handleToggleWatchlistSymbol = async (
    watchlistId: string,
    symbol: string,
    inList: boolean
  ) => {
    const res = inList
      ? await apiRequest<{ watchlist: Watchlist }>(
          `/api/trading/watchlists/${watchlistId}/items/${encodeURIComponent(symbol)}`,
          { method: 'DELETE' }
        )
      : await apiRequest<{ watchlist: Watchlist }>(
          `/api/trading/watchlists/${watchlistId}/items`,
          { method: 'POST', body: { symbol } }
        );
    setWatchlists((prev) =>
      prev.map((w) => (w.id === watchlistId ? res.watchlist : w))
    );
  };

  const handleSaveNamedLayout = (name: string) => {
    const layout: DeskSavedLayout = {
      id: `lay-${Date.now()}`,
      name,
      updatedAt: new Date().toISOString(),
      config: {
        executionMode: workspace.executionMode,
        executionOpen: workspace.executionOpen ?? true,
        executionCollapsed: workspace.executionCollapsed,
        executionPosition: workspace.executionPosition,
        sidePanelOpen: workspace.sidePanelOpen,
        sidePanelTab: workspace.sidePanelTab,
        bottomPanelCollapsed: workspace.bottomPanelCollapsed,
        bottomPanelHeight: workspace.bottomPanelHeight,
        chartType: workspace.chartType,
        indicators: workspace.indicators,
        chartSettings: workspace.chartSettings,
        visibleToolbarTools: workspace.visibleToolbarTools,
      },
    };
    updateWorkspace((w) => ({
      ...w,
      activeLayoutId: layout.id,
      savedLayouts: [layout, ...(w.savedLayouts ?? [])].slice(0, 8),
    }));
  };

  const handleApplyNamedLayout = (id: string) => {
    const target = workspace.savedLayouts?.find((l) => l.id === id);
    if (!target) return;
    updateWorkspace((w) => ({
      ...w,
      ...target.config,
      activeLayoutId: target.id,
      savedLayouts: w.savedLayouts ?? [],
    }));
  };

  const handleRestoreDefaultLayout = () => {
    updateWorkspace((w) => ({
      ...DEFAULT_DESK_WORKSPACE,
      savedLayouts: w.savedLayouts ?? [],
    }));
  };

  const handleToggleExecutionPanel = () => {
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setMobileTicketOpen((v) => !v);
      return;
    }
    updateWorkspace((w) => {
      const open = w.executionOpen ?? true;
      if (!open) {
        return { ...w, executionOpen: true, executionCollapsed: false };
      }
      return { ...w, executionOpen: false };
    });
  };

  const symbolPositions = useMemo(
    () => openPositions.filter((p) => p.symbol === selectedSymbol),
    [openPositions, selectedSymbol]
  );
  const symbolPendingOrders = useMemo(
    () => orders.filter((o) => o.symbol === selectedSymbol && o.status === 'pending'),
    [orders, selectedSymbol]
  );
  const symbolTrades = useMemo(
    () => trades.filter((t) => t.symbol === selectedSymbol),
    [trades, selectedSymbol]
  );
  const symbolAlerts = useMemo(
    () => alerts.filter((a) => a.symbol === selectedSymbol),
    [alerts, selectedSymbol]
  );

  return (
    <div
      ref={terminalRootRef}
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 h-screen w-screen overflow-hidden bg-[#06090F]'
          : 'relative h-full w-full overflow-hidden bg-[#06090F]'
      }
    >
      {/* 1. CONTINUOUS FULL-SCREEN LIVE CHART FOUNDATION (100% of viewport) */}
      <LightweightChartCanvas
        symbol={selectedSymbol}
        instrument={activeInst}
        allInstruments={instruments}
        candles={syncedCandles}
        compareSymbol={compareSymbol}
        compareCandles={compareCandles}
        workspace={workspace}
        drawMode={drawMode}
        onSetDrawMode={setDrawMode}
        drawings={drawings}
        onCreateDrawing={handleCreateDrawing}
        onDeleteDrawing={handleDeleteDrawing}
        onSelectSymbol={onSelectSymbol}
        openPositions={symbolPositions}
        pendingOrders={symbolPendingOrders}
        symbolTrades={symbolTrades}
        symbolAlerts={symbolAlerts}
        liveMark={liveMark}
        feedStatus={effectiveFeedStatus}
        providerName={
          activeInst?.providerName ?? feedMeta?.providerName ?? 'Unconfigured'
        }
        dataTimestamp={
          activeInst?.dataTimestamp ?? feedMeta?.dataTimestamp ?? null
        }
        sessionNote={activeInst?.sessionNote ?? feedMeta?.sessionNote ?? ''}
        chartLoading={chartLoading}
        feedError={feedMeta?.error}
        isFullscreen={isFullscreen}
      />

      {/* 2. FLOATING GLASS TOP TOOLBAR */}
      <TopTradingToolbar
        instruments={instruments}
        activeInst={activeInst}
        selectedSymbol={selectedSymbol}
        onSelectSymbol={onSelectSymbol}
        liveMark={liveMark}
        feedStatus={effectiveFeedStatus}
        providerName={activeInst?.providerName ?? feedMeta?.providerName ?? 'Unconfigured'}
        dataTimestamp={activeInst?.dataTimestamp ?? feedMeta?.dataTimestamp ?? null}
        timeframe={timeframe}
        onSelectTimeframe={setTimeframe}
        workspace={workspace}
        onUpdateWorkspace={updateWorkspace}
        drawMode={drawMode}
        onSetDrawMode={setDrawMode}
        onClearDrawings={() => void handleClearDrawings()}
        canUndo={undoStack.length > 0}
        canRedo={redoStack.length > 0}
        onUndo={() => void handleUndo()}
        onRedo={() => void handleRedo()}
        compareSymbol={compareSymbol}
        onSelectCompare={setCompareSymbol}
        onCreateQuickAlert={handleCreateAlert}
        onSaveNamedLayout={handleSaveNamedLayout}
        onApplyNamedLayout={handleApplyNamedLayout}
        onRestoreDefaultLayout={handleRestoreDefaultLayout}
        isFullscreen={isFullscreen}
        onToggleFullscreen={() => void toggleFullscreen()}
        openSearchSignal={openSearchSignal}
        onToggleExecutionPanel={handleToggleExecutionPanel}
        executionPanelActive={workspace.executionOpen ?? true}
      />

      {deskToast && (
        <div className="keepline-desk-glass-popover pointer-events-none fixed right-4 top-28 z-50 rounded-xl px-3 py-2 font-mono text-xs text-amber-100">
          {deskToast}
        </div>
      )}

      {/* 3. FLOATING, MOVABLE, COLLAPSIBLE GLASS ORDER EXECUTION PANEL */}
      <GlassOrderExecutionPanel
        symbol={selectedSymbol}
        instrument={activeInst}
        liveMark={liveMark}
        feedStatus={effectiveFeedStatus}
        buyingPower={buyingPower}
        equity={equity}
        confirmBeforeOrder={session?.settings.confirmBeforeOrder ?? false}
        workspace={workspace}
        onUpdateWorkspace={updateWorkspace}
        side={side}
        onChangeSide={setSide}
        orderType={orderType}
        onChangeOrderType={setOrderType}
        onSubmitOrder={handleSubmitOrder}
        mobileOpen={mobileTicketOpen}
        onCloseMobile={() => setMobileTicketOpen(false)}
        isFullscreen={isFullscreen}
      />

      {/* 4. FLOATING OPTIONAL WATCHLIST / L2 DEPTH / ALERTS GLASS DRAWER */}
      <OptionalInfoDrawer
        open={workspace.sidePanelOpen}
        activeTab={workspace.sidePanelTab}
        onChangeTab={(tab) =>
          updateWorkspace((w) => ({ ...w, sidePanelTab: tab }))
        }
        onClose={() => updateWorkspace((w) => ({ ...w, sidePanelOpen: false }))}
        selectedSymbol={selectedSymbol}
        activeInst={activeInst}
        instruments={instruments}
        onSelectSymbol={onSelectSymbol}
        watchlists={watchlists}
        onToggleWatchlistSymbol={handleToggleWatchlistSymbol}
        alerts={alerts}
        onCreateAlert={handleCreateAlert}
        onDeleteAlert={handleDeleteAlert}
        symbolTrades={symbolTrades}
        isFullscreen={isFullscreen}
      />

      {/* 5. FLOATING BOTTOM GLASS POSITIONS / ORDERS / TRADES / LEDGER DRAWER */}
      <BottomPositionsPanel
        height={workspace.bottomPanelHeight}
        collapsed={workspace.bottomPanelCollapsed}
        onChangeHeight={(h) =>
          updateWorkspace((w) => ({ ...w, bottomPanelHeight: h }))
        }
        onToggleCollapse={() =>
          updateWorkspace((w) => ({
            ...w,
            bottomPanelCollapsed: !w.bottomPanelCollapsed,
          }))
        }
        openPositions={openPositions}
        orders={orders}
        trades={trades}
        transactions={transactions}
        instruments={instruments}
        onSelectSymbol={onSelectSymbol}
        onClosePosition={handleClosePosition}
        onUpdatePositionRisk={handleUpdatePositionRisk}
        onModifyPendingOrder={handleModifyPendingOrder}
        onCancelPendingOrder={handleCancelOrder}
      />

      {/* 6. MOBILE FLOATING GLASS BUY/SELL STRIP (< 1024px) */}
      <div className="pointer-events-none fixed inset-x-3 bottom-2 z-25 flex justify-between lg:hidden">
        <div className="keepline-desk-glass pointer-events-auto flex w-full items-center justify-between gap-2 rounded-xl px-3 py-1.5">
          <div className="min-w-0 font-mono text-[11px] tabular-nums">
            <span className="text-slate-300/80">BP </span>
            <span className="font-semibold text-white">
              {formatCurrency(buyingPower)}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                updateWorkspace((w) => ({ ...w, sidePanelOpen: !w.sidePanelOpen }))
              }
              className="flex h-8 items-center gap-1 rounded-lg border border-white/[0.12] bg-white/[0.05] px-2.5 text-xs text-slate-200"
            >
              <PanelRight className="h-3.5 w-3.5" />
              <span>Info</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSide('buy');
                setMobileTicketOpen(true);
              }}
              className="h-8 rounded-lg bg-emerald-500 px-3.5 text-xs font-semibold text-[#04130D]"
            >
              Buy
            </button>
            <button
              type="button"
              onClick={() => {
                setSide('sell');
                setMobileTicketOpen(true);
              }}
              className="h-8 rounded-lg bg-red-500 px-3.5 text-xs font-semibold text-white"
            >
              Sell
            </button>
            <button
              type="button"
              onClick={() => setMobileTicketOpen(true)}
              title="Order ticket"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.12] bg-white/[0.05] text-slate-200"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
