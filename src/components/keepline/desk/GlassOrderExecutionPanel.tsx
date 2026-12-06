import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Columns2,
  GripVertical,
  ShieldAlert,
  X,
} from 'lucide-react';
import type {
  DeskWorkspacePreferences,
  MarketFeedStatus,
  OrderSide,
  OrderType,
} from '../../../server/types';
import { formatCurrency, formatPrice } from '../../../utils/format';
import type { LiveInstrumentRow } from '../DashboardView';
import { FeedStatusBadge } from '../FeedStatusBadge';

interface GlassOrderExecutionPanelProps {
  symbol: string;
  instrument?: LiveInstrumentRow;
  liveMark: number | null;
  feedStatus: MarketFeedStatus;
  buyingPower: number;
  equity: number;
  confirmBeforeOrder: boolean;
  workspace: DeskWorkspacePreferences;
  onUpdateWorkspace: (
    updater: (prev: DeskWorkspacePreferences) => DeskWorkspacePreferences
  ) => void;
  side: OrderSide;
  onChangeSide: (side: OrderSide) => void;
  orderType: OrderType;
  onChangeOrderType: (type: OrderType) => void;
  onSubmitOrder: (payload: {
    side: OrderSide;
    type: OrderType;
    qty: number;
    limitPrice?: number;
    stopPrice?: number;
    stopLoss?: number;
    takeProfit?: number;
  }) => Promise<{ ok: boolean; message: string }>;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  isFullscreen?: boolean;
}

export const GlassOrderExecutionPanel: React.FC<GlassOrderExecutionPanelProps> = ({
  symbol,
  instrument,
  liveMark,
  feedStatus,
  buyingPower,
  equity,
  confirmBeforeOrder,
  workspace,
  onUpdateWorkspace,
  side,
  onChangeSide,
  orderType,
  onChangeOrderType,
  onSubmitOrder,
  mobileOpen,
  onCloseMobile,
  isFullscreen = false,
}) => {
  const [sizingMode, setSizingMode] = useState<'qty' | 'usd'>('qty');
  const [qtyInput, setQtyInput] = useState('0.02');
  const [usdInput, setUsdInput] = useState('250');
  const [limitInput, setLimitInput] = useState('');
  const [stopInput, setStopInput] = useState('');
  const [slInput, setSlInput] = useState('');
  const [tpInput, setTpInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [awaitingConfirm, setAwaitingConfirm] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null
  );

  const isCompact = workspace.executionMode === 'compact';
  const panelWidth = isCompact ? 248 : 292;
  const isOpen = workspace.executionOpen ?? true;

  const getDefaultPos = () => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
    return {
      x: Math.max(16, vw - panelWidth - 92),
      y: isFullscreen ? 58 : 106,
    };
  };

  const [dragPos, setDragPos] = useState<{ x: number; y: number }>(() => {
    return workspace.executionPosition ?? getDefaultPos();
  });

  useEffect(() => {
    if (workspace.executionPosition) {
      setDragPos(workspace.executionPosition);
    }
  }, [workspace.executionPosition?.x, workspace.executionPosition?.y]);

  // Clamp position smoothly on window resize so panel never gets stranded off-screen
  useEffect(() => {
    const clamp = () => {
      setDragPos((prev) => ({
        x: Math.max(10, Math.min(window.innerWidth - 180, prev.x)),
        y: Math.max(48, Math.min(window.innerHeight - 90, prev.y)),
      }));
    };
    window.addEventListener('resize', clamp);
    return () => window.removeEventListener('resize', clamp);
  }, []);

  const dragOriginRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const startDragMove = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    dragOriginRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: dragPos.x,
      origY: dragPos.y,
    };
    let latestPos = dragPos;
    const onMove = (ev: MouseEvent) => {
      if (!dragOriginRef.current) return;
      const dx = ev.clientX - dragOriginRef.current.startX;
      const dy = ev.clientY - dragOriginRef.current.startY;
      latestPos = {
        x: Math.max(
          10,
          Math.min(window.innerWidth - panelWidth - 10, dragOriginRef.current.origX + dx)
        ),
        y: Math.max(
          48,
          Math.min(window.innerHeight - 80, dragOriginRef.current.origY + dy)
        ),
      };
      setDragPos(latestPos);
    };
    const onUp = () => {
      dragOriginRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      onUpdateWorkspace((w) => ({
        ...w,
        executionPosition: latestPos,
      }));
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const referencePrice = useMemo(() => {
    if (orderType === 'limit' && Number(limitInput) > 0) return Number(limitInput);
    if (
      (orderType === 'stop' || orderType === 'stop_limit') &&
      Number(stopInput) > 0
    ) {
      return orderType === 'stop_limit' && Number(limitInput) > 0
        ? Number(limitInput)
        : Number(stopInput);
    }
    return liveMark ?? 0;
  }, [orderType, limitInput, stopInput, liveMark]);

  const effectiveQty = useMemo(() => {
    if (sizingMode === 'qty') {
      const q = Number(qtyInput);
      return Number.isFinite(q) && q > 0 ? q : 0;
    }
    const usd = Number(usdInput);
    if (!Number.isFinite(usd) || usd <= 0 || referencePrice <= 0) return 0;
    return Number((usd / referencePrice).toFixed(6));
  }, [sizingMode, qtyInput, usdInput, referencePrice]);

  const estOrderValue = effectiveQty * referencePrice;
  const estFee = estOrderValue > 0 ? Math.max(0.1, estOrderValue * 0.0005) : 0;
  const remainingBuyingPower = Math.max(0, buyingPower - estOrderValue - estFee);

  const slNum = Number(slInput);
  const tpNum = Number(tpInput);
  const hasValidSl =
    Number.isFinite(slNum) &&
    slNum > 0 &&
    referencePrice > 0 &&
    (side === 'buy' ? slNum < referencePrice : slNum > referencePrice);
  const hasValidTp =
    Number.isFinite(tpNum) &&
    tpNum > 0 &&
    referencePrice > 0 &&
    (side === 'buy' ? tpNum > referencePrice : tpNum < referencePrice);

  const maxLoss = hasValidSl
    ? Math.abs(referencePrice - slNum) * effectiveQty
    : null;
  const maxReward = hasValidTp
    ? Math.abs(tpNum - referencePrice) * effectiveQty
    : null;
  const riskPct =
    maxLoss !== null && equity > 0 ? (maxLoss / equity) * 100 : null;
  const rrRatio =
    maxLoss !== null && maxLoss > 0 && maxReward !== null
      ? maxReward / maxLoss
      : null;

  const isHighExposure =
    (buyingPower > 0 && estOrderValue / buyingPower > 0.25) ||
    (riskPct !== null && riskPct > 2.5);
  const needsConfirmation = confirmBeforeOrder || isHighExposure;

  const applyBuyingPowerPct = (pct: number) => {
    if (referencePrice <= 0 || buyingPower <= 0) return;
    const alloc = buyingPower * pct;
    if (sizingMode === 'usd') {
      setUsdInput(alloc.toFixed(2));
    } else {
      const decimals = referencePrice > 1000 ? 4 : 2;
      setQtyInput((alloc / referencePrice).toFixed(decimals));
    }
    setAwaitingConfirm(false);
  };

  const applyRMultipleTp = (r: number) => {
    if (!hasValidSl || referencePrice <= 0) return;
    const riskPerUnit = Math.abs(referencePrice - slNum);
    const target =
      side === 'buy'
        ? referencePrice + riskPerUnit * r
        : referencePrice - riskPerUnit * r;
    const dec = referencePrice < 10 ? 4 : 2;
    setTpInput(target.toFixed(dec));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFeedback(null);

    if (effectiveQty <= 0) {
      setFeedback({ kind: 'err', text: 'Enter a positive order size.' });
      return;
    }
    if (feedStatus !== 'LIVE' && feedStatus !== 'DELAYED') {
      setFeedback({
        kind: 'err',
        text: `Execution blocked while ${symbol} is ${feedStatus}.`,
      });
      return;
    }
    if (needsConfirmation && !awaitingConfirm) {
      setAwaitingConfirm(true);
      return;
    }

    setSubmitting(true);
    try {
      const res = await onSubmitOrder({
        side,
        type: orderType,
        qty: effectiveQty,
        limitPrice:
          orderType === 'limit' || orderType === 'stop_limit'
            ? Number(limitInput) || undefined
            : undefined,
        stopPrice:
          orderType === 'stop' || orderType === 'stop_limit'
            ? Number(stopInput) || undefined
            : undefined,
        stopLoss: Number(slInput) > 0 ? Number(slInput) : undefined,
        takeProfit: Number(tpInput) > 0 ? Number(tpInput) : undefined,
      });
      setFeedback({
        kind: res.ok ? 'ok' : 'err',
        text: res.message,
      });
      setAwaitingConfirm(false);
    } finally {
      setSubmitting(false);
    }
  };

  const renderTicketBody = (isMobileSheet = false) => (
    <form
      onSubmit={handleSubmit}
      className="flex max-h-[calc(100vh-140px)] flex-col justify-between overflow-y-auto p-3 text-xs"
    >
      <div className="space-y-2.5">
        {/* Movable Header */}
        <div
          onMouseDown={!isMobileSheet ? startDragMove : undefined}
          title={!isMobileSheet ? 'Drag to reposition execution panel' : undefined}
          className={`flex items-center justify-between border-b border-white/[0.1] pb-2 ${
            !isMobileSheet ? 'cursor-grab active:cursor-grabbing select-none' : ''
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            {!isMobileSheet && (
              <GripVertical className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-xs font-semibold text-white">
                  {symbol}
                </span>
                <FeedStatusBadge status={feedStatus} compact />
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-slate-300 tabular-nums">
                Mark {liveMark !== null ? `$${formatPrice(liveMark)}` : '—'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            {!isMobileSheet && (
              <>
                <button
                  type="button"
                  title={isCompact ? 'Expanded ticket' : 'Compact ticket'}
                  onClick={() =>
                    onUpdateWorkspace((w) => ({
                      ...w,
                      executionMode: isCompact ? 'expanded' : 'compact',
                    }))
                  }
                  className="rounded p-1 text-slate-300 hover:bg-white/[0.08] hover:text-white"
                >
                  <Columns2 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="Collapse floating ticket"
                  onClick={() =>
                    onUpdateWorkspace((w) => ({ ...w, executionCollapsed: true }))
                  }
                  className="rounded p-1 text-slate-300 hover:bg-white/[0.08] hover:text-white"
                >
                  <ChevronUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="Dismiss order ticket"
                  onClick={() =>
                    onUpdateWorkspace((w) => ({ ...w, executionOpen: false }))
                  }
                  className="rounded p-1 text-slate-300 hover:bg-white/[0.08] hover:text-red-300"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </>
            )}
            {isMobileSheet && (
              <button
                type="button"
                onClick={onCloseMobile}
                className="rounded p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* Buying Power */}
        <div className="flex items-center justify-between rounded-lg border border-white/[0.08] bg-[rgba(6,10,18,0.36)] px-2.5 py-1.5 font-mono text-[11px] tabular-nums">
          <span className="text-slate-300/80">Buying Power</span>
          <span className="font-semibold text-white">
            {formatCurrency(buyingPower)}
          </span>
        </div>

        {/* Side Toggle */}
        <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-white/[0.1] bg-[rgba(6,10,18,0.4)] p-1">
          <button
            type="button"
            onClick={() => {
              onChangeSide('buy');
              setAwaitingConfirm(false);
            }}
            className={`rounded-md py-1.5 text-xs font-semibold transition-colors ${
              side === 'buy'
                ? 'border border-emerald-500/45 bg-emerald-500/22 text-emerald-300'
                : 'text-slate-300/80 hover:text-white'
            }`}
          >
            BUY / LONG
          </button>
          <button
            type="button"
            onClick={() => {
              onChangeSide('sell');
              setAwaitingConfirm(false);
            }}
            className={`rounded-md py-1.5 text-xs font-semibold transition-colors ${
              side === 'sell'
                ? 'border border-red-500/45 bg-red-500/22 text-red-300'
                : 'text-slate-300/80 hover:text-white'
            }`}
          >
            SELL / SHORT
          </button>
        </div>

        {/* Order Type */}
        <div className="grid grid-cols-4 gap-1">
          {(
            [
              { id: 'market', label: 'MKT' },
              { id: 'limit', label: 'LMT' },
              { id: 'stop', label: 'STP' },
              { id: 'stop_limit', label: 'S-LMT' },
            ] as const
          ).map((ot) => (
            <button
              key={ot.id}
              type="button"
              onClick={() => {
                onChangeOrderType(ot.id);
                setAwaitingConfirm(false);
              }}
              className={`rounded-md border py-1 font-mono text-[10px] font-medium transition-colors ${
                orderType === ot.id
                  ? 'border-[#D4AF37]/55 bg-[#D4AF37]/18 text-[#D4AF37]'
                  : 'border-white/[0.1] bg-[rgba(6,10,18,0.36)] text-slate-300 hover:text-white'
              }`}
            >
              {ot.label}
            </button>
          ))}
        </div>

        {/* Size Mode Toggle + Input */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-300">
              {sizingMode === 'qty' ? 'Quantity (Units)' : 'Order Value (USD)'}
            </span>
            <button
              type="button"
              onClick={() => setSizingMode((m) => (m === 'qty' ? 'usd' : 'qty'))}
              className="font-mono text-[10px] text-[#D4AF37] hover:underline"
            >
              Use {sizingMode === 'qty' ? '$ Value' : 'Units'}
            </button>
          </div>
          <input
            type="number"
            step="any"
            min="0"
            value={sizingMode === 'qty' ? qtyInput : usdInput}
            onChange={(e) => {
              if (sizingMode === 'qty') setQtyInput(e.target.value);
              else setUsdInput(e.target.value);
              setAwaitingConfirm(false);
            }}
            className="w-full rounded-lg border border-white/[0.12] bg-[rgba(6,10,18,0.46)] px-2.5 py-1.5 font-mono text-xs text-white outline-none focus:border-[#D4AF37] tabular-nums"
          />
          <div className="grid grid-cols-4 gap-1">
            {[0.1, 0.25, 0.5, 0.75].map((pct) => (
              <button
                key={pct}
                type="button"
                onClick={() => applyBuyingPowerPct(pct)}
                className="rounded-md border border-white/[0.1] bg-[rgba(6,10,18,0.34)] py-1 font-mono text-[10px] text-slate-300 hover:border-[#D4AF37]/45 hover:text-[#D4AF37]"
              >
                {pct * 100}%
              </button>
            ))}
          </div>
        </div>

        {/* Conditional Limit / Stop Price Inputs */}
        {(orderType === 'stop' || orderType === 'stop_limit') && (
          <div>
            <label className="mb-1 block text-[11px] text-slate-300">
              Stop Trigger Price
            </label>
            <input
              type="number"
              step="any"
              required
              value={stopInput}
              onChange={(e) => setStopInput(e.target.value)}
              placeholder={liveMark ? formatPrice(liveMark) : 'Trigger price'}
              className="w-full rounded-lg border border-white/[0.12] bg-[rgba(6,10,18,0.46)] px-2.5 py-1.5 font-mono text-xs text-white outline-none focus:border-[#D4AF37] tabular-nums"
            />
          </div>
        )}

        {(orderType === 'limit' || orderType === 'stop_limit') && (
          <div>
            <label className="mb-1 block text-[11px] text-slate-300">
              Limit Price
            </label>
            <input
              type="number"
              step="any"
              required
              value={limitInput}
              onChange={(e) => setLimitInput(e.target.value)}
              placeholder={liveMark ? formatPrice(liveMark) : 'Limit price'}
              className="w-full rounded-lg border border-white/[0.12] bg-[rgba(6,10,18,0.46)] px-2.5 py-1.5 font-mono text-xs text-white outline-none focus:border-[#D4AF37] tabular-nums"
            />
          </div>
        )}

        {/* SL & TP */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="mb-1 block text-[11px] text-red-300">Stop Loss</label>
            <input
              type="number"
              step="any"
              value={slInput}
              onChange={(e) => {
                setSlInput(e.target.value);
                setAwaitingConfirm(false);
              }}
              placeholder="Optional"
              className="w-full rounded-lg border border-white/[0.12] bg-[rgba(6,10,18,0.46)] px-2 py-1.5 font-mono text-xs text-white outline-none focus:border-red-400/60 tabular-nums"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-emerald-300">
              Take Profit
            </label>
            <input
              type="number"
              step="any"
              value={tpInput}
              onChange={(e) => {
                setTpInput(e.target.value);
                setAwaitingConfirm(false);
              }}
              placeholder="Optional"
              className="w-full rounded-lg border border-white/[0.12] bg-[rgba(6,10,18,0.46)] px-2 py-1.5 font-mono text-xs text-white outline-none focus:border-emerald-400/60 tabular-nums"
            />
          </div>
        </div>

        {hasValidSl && (
          <div className="flex items-center justify-between gap-1 text-[10px]">
            <span className="text-slate-400">Quick TP:</span>
            <div className="flex gap-1">
              {[1.5, 2, 3].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => applyRMultipleTp(r)}
                  className="rounded border border-white/[0.12] bg-[rgba(6,10,18,0.4)] px-1.5 py-0.5 font-mono text-slate-200 hover:border-emerald-400/50 hover:text-emerald-300"
                >
                  {r}R
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Pre-Trade Metrics */}
        <div className="space-y-1 rounded-lg border border-white/[0.08] bg-[rgba(6,10,18,0.34)] p-2.5 font-mono text-[11px] tabular-nums">
          <div className="flex justify-between">
            <span className="text-slate-300/80">Est. Value</span>
            <span className="text-white">{formatCurrency(estOrderValue)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-300/80">Est. Fee (0.05%)</span>
            <span className="text-slate-200">{formatCurrency(estFee)}</span>
          </div>
          {!isCompact && (
            <>
              <div className="flex justify-between">
                <span className="text-slate-300/80">Max Loss (SL)</span>
                <span className={maxLoss !== null ? 'text-red-300' : 'text-slate-400'}>
                  {maxLoss !== null ? formatCurrency(maxLoss) : 'No SL set'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-300/80">Risk % / R:R</span>
                <span className="text-slate-100">
                  {riskPct !== null ? `${riskPct.toFixed(2)}%` : '—'} /{' '}
                  {rrRatio !== null ? `${rrRatio.toFixed(2)}R` : '—'}
                </span>
              </div>
              <div className="flex justify-between border-t border-white/[0.08] pt-1">
                <span className="text-slate-300/80">Post-Trade BP</span>
                <span className="text-slate-100">
                  {formatCurrency(remainingBuyingPower)}
                </span>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Confirmation & Submit Footer */}
      <div className="mt-2.5 space-y-2 border-t border-white/[0.08] pt-2.5">
        {awaitingConfirm && (
          <div className="rounded-lg border border-amber-400/45 bg-amber-500/15 p-2 text-[11px] text-amber-100">
            <div className="flex items-center gap-1.5 font-semibold">
              <ShieldAlert className="h-3.5 w-3.5 text-amber-300" />
              <span>
                {isHighExposure ? 'High-Exposure Confirmation' : 'Confirm Order'}
              </span>
            </div>
            <p className="mt-0.5 text-[10px] text-amber-100/85">
              {side.toUpperCase()} {effectiveQty} {symbol} ({formatCurrency(estOrderValue)}). Click confirm below to transmit.
            </p>
          </div>
        )}

        {feedback && (
          <div
            className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${
              feedback.kind === 'ok'
                ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200'
                : 'border-red-500/45 bg-red-500/15 text-red-200'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {feedStatus !== 'LIVE' && feedStatus !== 'DELAYED' && (
          <div className="flex items-center gap-1.5 text-[10px] text-amber-300">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>
              {instrument?.symbol ?? symbol} is {feedStatus}. Live orders disabled.
            </span>
          </div>
        )}

        <button
          type="submit"
          disabled={
            submitting ||
            (feedStatus !== 'LIVE' && feedStatus !== 'DELAYED') ||
            effectiveQty <= 0
          }
          className={`w-full rounded-lg py-2 text-xs font-semibold tracking-wide transition-colors disabled:opacity-40 ${
            side === 'buy'
              ? 'bg-emerald-500 text-[#04130D] hover:bg-emerald-400'
              : 'bg-red-500 text-white hover:bg-red-400'
          }`}
        >
          {submitting
            ? 'Routing Order...'
            : awaitingConfirm
              ? `Confirm ${side === 'buy' ? 'BUY' : 'SELL'} ${symbol}`
              : `${side === 'buy' ? 'Buy / Long' : 'Sell / Short'} ${symbol}`}
        </button>
      </div>
    </form>
  );

  return (
    <>
      {/* Desktop Floating, Movable, Collapsible, Dismissible Glass Ticket */}
      {isOpen && (
        <div
          style={{
            left: dragPos.x,
            top: dragPos.y,
            width: workspace.executionCollapsed ? 'auto' : panelWidth,
          }}
          className="fixed z-25 hidden lg:block pointer-events-auto"
        >
          {workspace.executionCollapsed ? (
            <div
              onMouseDown={startDragMove}
              title="Drag to move · Click expand to open order ticket"
              className="keepline-desk-glass flex cursor-grab items-center gap-2.5 rounded-xl px-3 py-1.5 active:cursor-grabbing select-none"
            >
              <GripVertical className="h-3.5 w-3.5 text-slate-400" />
              <span className="font-mono text-xs font-semibold text-white">
                {symbol}
              </span>
              <span className="font-mono text-[11px] text-slate-200 tabular-nums">
                {liveMark !== null ? `$${formatPrice(liveMark)}` : '—'}
              </span>
              <button
                type="button"
                onClick={() =>
                  onUpdateWorkspace((w) => ({ ...w, executionCollapsed: false }))
                }
                title="Expand order ticket"
                className="rounded p-1 text-slate-300 hover:bg-white/[0.08] hover:text-[#D4AF37]"
              >
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateWorkspace((w) => ({ ...w, executionOpen: false }))
                }
                title="Dismiss order ticket"
                className="rounded p-1 text-slate-300 hover:bg-white/[0.08] hover:text-red-300"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <aside className="keepline-desk-glass rounded-xl transition-shadow">
              {renderTicketBody(false)}
            </aside>
          )}
        </div>
      )}

      {/* Tablet / Mobile Translucent Glass Bottom Sheet */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-end bg-black/45 backdrop-blur-xs lg:hidden">
          <div
            className="absolute inset-0"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="keepline-desk-glass-popover relative z-10 max-h-[88vh] w-full sm:max-w-sm rounded-t-2xl sm:rounded-l-2xl sm:rounded-tr-none overflow-y-auto">
            {renderTicketBody(true)}
          </div>
        </div>
      )}
    </>
  );
};
