import React, { useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Edit3,
  GripHorizontal,
  X,
} from 'lucide-react';
import type {
  AccountTransaction,
  Order,
  Position,
  Trade,
} from '../../../server/types';
import { formatCurrency, formatPrice } from '../../../utils/format';
import type { LiveInstrumentRow } from '../DashboardView';

type BottomTab =
  | 'positions'
  | 'openOrders'
  | 'orderHistory'
  | 'tradeHistory'
  | 'accountHistory';

interface BottomPositionsPanelProps {
  height: number;
  collapsed: boolean;
  onChangeHeight: (nextHeight: number) => void;
  onToggleCollapse: () => void;
  openPositions: Position[];
  orders: Order[];
  trades: Trade[];
  transactions: AccountTransaction[];
  instruments: LiveInstrumentRow[];
  onSelectSymbol: (symbol: string) => void;
  onClosePosition: (id: string) => Promise<void>;
  onUpdatePositionRisk: (
    id: string,
    stopLoss?: number | null,
    takeProfit?: number | null
  ) => Promise<void>;
  onModifyPendingOrder: (
    id: string,
    patch: {
      limitPrice?: number | null;
      stopPrice?: number | null;
      stopLoss?: number | null;
      takeProfit?: number | null;
    }
  ) => Promise<void>;
  onCancelPendingOrder: (id: string) => Promise<void>;
}

export const BottomPositionsPanel: React.FC<BottomPositionsPanelProps> = ({
  height,
  collapsed,
  onChangeHeight,
  onToggleCollapse,
  openPositions,
  orders,
  trades,
  transactions,
  instruments,
  onSelectSymbol,
  onClosePosition,
  onUpdatePositionRisk,
  onModifyPendingOrder,
  onCancelPendingOrder,
}) => {
  const [tab, setTab] = useState<BottomTab>('positions');
  const [editingPosId, setEditingPosId] = useState<string | null>(null);
  const [posSl, setPosSl] = useState('');
  const [posTp, setPosTp] = useState('');

  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
  const [ordLimit, setOrdLimit] = useState('');
  const [ordStop, setOrdStop] = useState('');
  const [ordSl, setOrdSl] = useState('');
  const [ordTp, setOrdTp] = useState('');

  const dragStartRef = useRef<{ y: number; h: number } | null>(null);
  const instMap = new Map(instruments.map((i) => [i.symbol, i]));
  const pendingOrders = orders.filter((o) => o.status === 'pending');

  const startDragResize = (e: React.MouseEvent) => {
    e.preventDefault();
    dragStartRef.current = { y: e.clientY, h: height };
    const onMove = (ev: MouseEvent) => {
      if (!dragStartRef.current) return;
      const delta = dragStartRef.current.y - ev.clientY;
      const clamped = Math.max(135, Math.min(420, dragStartRef.current.h + delta));
      onChangeHeight(clamped);
    };
    const onUp = () => {
      dragStartRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-14 lg:bottom-3 sm:right-[86px] z-20 flex flex-col items-start">
      <section
        style={collapsed ? undefined : { height }}
        className={`keepline-desk-glass pointer-events-auto flex flex-col overflow-hidden rounded-xl transition-shadow ${
          collapsed ? 'w-fit max-w-full' : 'w-full'
        }`}
      >
        {/* Drag Resize Handle */}
        {!collapsed && (
          <div
            onMouseDown={startDragResize}
            title="Drag to resize bottom floating drawer"
            className="flex h-2 w-full cursor-ns-resize items-center justify-center bg-transparent hover:bg-[#D4AF37]/25 transition-colors"
          >
            <GripHorizontal className="h-3 w-3 text-slate-400" />
          </div>
        )}

        {/* Slim Floating Tab Strip */}
        <div className="flex h-9 shrink-0 items-center justify-between gap-2 px-2.5">
          <div className="flex items-center gap-1 overflow-x-auto">
            {(
              [
                { id: 'positions', label: `Positions (${openPositions.length})` },
                { id: 'openOrders', label: `Open Orders (${pendingOrders.length})` },
                { id: 'orderHistory', label: `Orders (${orders.length})` },
                { id: 'tradeHistory', label: `Trades (${trades.length})` },
                { id: 'accountHistory', label: `Account (${transactions.length})` },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  if (collapsed) onToggleCollapse();
                }}
                className={`rounded-lg px-2.5 py-1 font-mono text-[11px] whitespace-nowrap transition-colors ${
                  tab === item.id && !collapsed
                    ? 'bg-[#D4AF37]/20 text-[#D4AF37]'
                    : 'text-slate-200/85 hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onToggleCollapse}
            title={collapsed ? 'Expand bottom trading drawer' : 'Collapse to tab strip'}
            className="rounded-lg p-1 text-slate-300 hover:bg-white/[0.08] hover:text-white shrink-0"
          >
            {collapsed ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {/* Translucent Table Content */}
        {!collapsed && (
          <div className="flex-1 min-h-0 overflow-auto border-t border-white/[0.08] px-3 py-1.5">
            {tab === 'positions' && (
              <table className="w-full min-w-[740px] text-left font-mono text-xs tabular-nums">
                <thead className="sticky top-0 bg-[rgba(12,18,30,0.68)] backdrop-blur-md text-[10px] uppercase tracking-wider text-slate-300/80">
                  <tr className="border-b border-white/[0.08]">
                    <th className="py-1.5 pr-3">Symbol</th>
                    <th className="py-1.5 pr-3">Side</th>
                    <th className="py-1.5 pr-3">Qty</th>
                    <th className="py-1.5 pr-3">Entry Price</th>
                    <th className="py-1.5 pr-3">Mark Price</th>
                    <th className="py-1.5 pr-3">SL</th>
                    <th className="py-1.5 pr-3">TP</th>
                    <th className="py-1.5 pr-3">Unrealized P&amp;L</th>
                    <th className="py-1.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {openPositions.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-6 text-center text-xs text-slate-300/80">
                        No open positions. Use the floating order ticket to open a paper trade.
                      </td>
                    </tr>
                  ) : (
                    openPositions.map((pos) => {
                      const inst = instMap.get(pos.symbol);
                      const mark = inst?.price ?? null;
                      const uPnl =
                        mark !== null
                          ? pos.side === 'buy'
                            ? (mark - pos.entryPrice) * pos.qty
                            : (pos.entryPrice - mark) * pos.qty
                          : null;
                      const isEditing = editingPosId === pos.id;
                      return (
                        <tr key={pos.id} className="hover:bg-white/[0.04]">
                          <td className="py-1.5 pr-3">
                            <button
                              type="button"
                              onClick={() => onSelectSymbol(pos.symbol)}
                              className="font-semibold text-white hover:text-[#D4AF37]"
                            >
                              {pos.symbol}
                            </button>
                          </td>
                          <td
                            className={`py-1.5 pr-3 font-semibold ${
                              pos.side === 'buy' ? 'text-emerald-400' : 'text-red-400'
                            }`}
                          >
                            {pos.side.toUpperCase()}
                          </td>
                          <td className="py-1.5 pr-3 text-slate-100">{pos.qty}</td>
                          <td className="py-1.5 pr-3 text-slate-100">
                            ${formatPrice(pos.entryPrice)}
                          </td>
                          <td className="py-1.5 pr-3 text-slate-100">
                            {mark !== null ? `$${formatPrice(mark)}` : inst?.feedStatus ?? '—'}
                          </td>
                          <td className="py-1.5 pr-3 text-red-300">
                            {isEditing ? (
                              <input
                                type="number"
                                step="any"
                                value={posSl}
                                onChange={(e) => setPosSl(e.target.value)}
                                className="w-24 rounded border border-white/15 bg-[rgba(6,10,18,0.6)] px-1.5 py-0.5 text-xs text-white"
                              />
                            ) : pos.stopLoss ? (
                              `$${formatPrice(pos.stopLoss)}`
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-1.5 pr-3 text-emerald-300">
                            {isEditing ? (
                              <input
                                type="number"
                                step="any"
                                value={posTp}
                                onChange={(e) => setPosTp(e.target.value)}
                                className="w-24 rounded border border-white/15 bg-[rgba(6,10,18,0.6)] px-1.5 py-0.5 text-xs text-white"
                              />
                            ) : pos.takeProfit ? (
                              `$${formatPrice(pos.takeProfit)}`
                            ) : (
                              '—'
                            )}
                          </td>
                          <td
                            className={`py-1.5 pr-3 font-semibold ${
                              uPnl === null
                                ? 'text-slate-300'
                                : uPnl >= 0
                                  ? 'text-emerald-400'
                                  : 'text-red-400'
                            }`}
                          >
                            {uPnl !== null ? formatCurrency(uPnl, true) : 'Feed paused'}
                          </td>
                          <td className="py-1.5 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {isEditing ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await onUpdatePositionRisk(
                                        pos.id,
                                        posSl ? Number(posSl) : null,
                                        posTp ? Number(posTp) : null
                                      );
                                      setEditingPosId(null);
                                    }}
                                    className="rounded border border-emerald-500/45 bg-emerald-500/20 px-2 py-0.5 text-[11px] text-emerald-200"
                                  >
                                    <Check className="inline h-3 w-3" /> Save
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingPosId(null)}
                                    className="rounded border border-white/15 px-1.5 py-0.5 text-[11px] text-slate-300"
                                  >
                                    <X className="inline h-3 w-3" />
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingPosId(pos.id);
                                      setPosSl(pos.stopLoss ? String(pos.stopLoss) : '');
                                      setPosTp(pos.takeProfit ? String(pos.takeProfit) : '');
                                    }}
                                    className="rounded border border-white/15 px-2 py-0.5 text-[11px] text-slate-200 hover:border-[#D4AF37]/45 hover:text-[#D4AF37]"
                                  >
                                    <Edit3 className="inline h-3 w-3 mr-0.5" /> SL/TP
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void onClosePosition(pos.id)}
                                    className="rounded border border-red-500/40 bg-red-500/15 px-2 py-0.5 text-[11px] text-red-200 hover:bg-red-500/25"
                                  >
                                    Close
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            )}

            {tab === 'openOrders' && (
              <table className="w-full min-w-[740px] text-left font-mono text-xs tabular-nums">
                <thead className="sticky top-0 bg-[rgba(12,18,30,0.68)] backdrop-blur-md text-[10px] uppercase tracking-wider text-slate-300/80">
                  <tr className="border-b border-white/[0.08]">
                    <th className="py-1.5 pr-3">Symbol</th>
                    <th className="py-1.5 pr-3">Side</th>
                    <th className="py-1.5 pr-3">Type</th>
                    <th className="py-1.5 pr-3">Qty</th>
                    <th className="py-1.5 pr-3">Limit</th>
                    <th className="py-1.5 pr-3">Stop</th>
                    <th className="py-1.5 pr-3">SL / TP</th>
                    <th className="py-1.5 pr-3">Status</th>
                    <th className="py-1.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {pendingOrders.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-6 text-center text-xs text-slate-300/80">
                        No pending Limit, Stop, or Stop-Limit orders.
                      </td>
                    </tr>
                  ) : (
                    pendingOrders.map((ord) => {
                      const isEd = editingOrderId === ord.id;
                      return (
                        <tr key={ord.id} className="hover:bg-white/[0.04]">
                          <td className="py-1.5 pr-3">
                            <button
                              type="button"
                              onClick={() => onSelectSymbol(ord.symbol)}
                              className="font-semibold text-white hover:text-[#D4AF37]"
                            >
                              {ord.symbol}
                            </button>
                          </td>
                          <td
                            className={`py-1.5 pr-3 font-semibold ${
                              ord.side === 'buy' ? 'text-emerald-400' : 'text-red-400'
                            }`}
                          >
                            {ord.side.toUpperCase()}
                          </td>
                          <td className="py-1.5 pr-3 uppercase text-slate-200">
                            {ord.type}
                          </td>
                          <td className="py-1.5 pr-3 text-slate-100">{ord.qty}</td>
                          <td className="py-1.5 pr-3 text-slate-100">
                            {isEd && (ord.type === 'limit' || ord.type === 'stop_limit') ? (
                              <input
                                type="number"
                                step="any"
                                value={ordLimit}
                                onChange={(e) => setOrdLimit(e.target.value)}
                                className="w-24 rounded border border-white/15 bg-[rgba(6,10,18,0.6)] px-1.5 py-0.5 text-xs text-white"
                              />
                            ) : ord.limitPrice ? (
                              `$${formatPrice(ord.limitPrice)}`
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-1.5 pr-3 text-slate-100">
                            {isEd && (ord.type === 'stop' || ord.type === 'stop_limit') ? (
                              <input
                                type="number"
                                step="any"
                                value={ordStop}
                                onChange={(e) => setOrdStop(e.target.value)}
                                className="w-24 rounded border border-white/15 bg-[rgba(6,10,18,0.6)] px-1.5 py-0.5 text-xs text-white"
                              />
                            ) : ord.stopPrice ? (
                              `$${formatPrice(ord.stopPrice)}`
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-1.5 pr-3 text-slate-200">
                            {isEd ? (
                              <div className="flex gap-1">
                                <input
                                  type="number"
                                  step="any"
                                  placeholder="SL"
                                  value={ordSl}
                                  onChange={(e) => setOrdSl(e.target.value)}
                                  className="w-20 rounded border border-white/15 bg-[rgba(6,10,18,0.6)] px-1 py-0.5 text-xs text-white"
                                />
                                <input
                                  type="number"
                                  step="any"
                                  placeholder="TP"
                                  value={ordTp}
                                  onChange={(e) => setOrdTp(e.target.value)}
                                  className="w-20 rounded border border-white/15 bg-[rgba(6,10,18,0.6)] px-1 py-0.5 text-xs text-white"
                                />
                              </div>
                            ) : (
                              `${ord.stopLoss ? `$${formatPrice(ord.stopLoss)}` : '—'} / ${
                                ord.takeProfit ? `$${formatPrice(ord.takeProfit)}` : '—'
                              }`
                            )}
                          </td>
                          <td className="py-1.5 pr-3 text-amber-300 uppercase">
                            {ord.status}
                          </td>
                          <td className="py-1.5 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {isEd ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await onModifyPendingOrder(ord.id, {
                                        limitPrice: ordLimit ? Number(ordLimit) : undefined,
                                        stopPrice: ordStop ? Number(ordStop) : undefined,
                                        stopLoss: ordSl ? Number(ordSl) : null,
                                        takeProfit: ordTp ? Number(ordTp) : null,
                                      });
                                      setEditingOrderId(null);
                                    }}
                                    className="rounded border border-emerald-500/45 bg-emerald-500/20 px-2 py-0.5 text-[11px] text-emerald-200"
                                  >
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingOrderId(null)}
                                    className="rounded border border-white/15 px-1.5 py-0.5 text-[11px] text-slate-300"
                                  >
                                    Cancel
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingOrderId(ord.id);
                                      setOrdLimit(ord.limitPrice ? String(ord.limitPrice) : '');
                                      setOrdStop(ord.stopPrice ? String(ord.stopPrice) : '');
                                      setOrdSl(ord.stopLoss ? String(ord.stopLoss) : '');
                                      setOrdTp(ord.takeProfit ? String(ord.takeProfit) : '');
                                    }}
                                    className="rounded border border-white/15 px-2 py-0.5 text-[11px] text-slate-200 hover:border-[#D4AF37]/45 hover:text-[#D4AF37]"
                                  >
                                    Modify
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void onCancelPendingOrder(ord.id)}
                                    className="rounded border border-red-500/40 bg-red-500/15 px-2 py-0.5 text-[11px] text-red-200 hover:bg-red-500/25"
                                  >
                                    Cancel Order
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            )}

            {tab === 'orderHistory' && (
              <table className="w-full min-w-[700px] text-left font-mono text-xs tabular-nums">
                <thead className="sticky top-0 bg-[rgba(12,18,30,0.68)] backdrop-blur-md text-[10px] uppercase tracking-wider text-slate-300/80">
                  <tr className="border-b border-white/[0.08]">
                    <th className="py-1.5 pr-3">Symbol</th>
                    <th className="py-1.5 pr-3">Side</th>
                    <th className="py-1.5 pr-3">Type</th>
                    <th className="py-1.5 pr-3">Qty</th>
                    <th className="py-1.5 pr-3">Fill / Trigger</th>
                    <th className="py-1.5 pr-3">Fee</th>
                    <th className="py-1.5 pr-3">Status</th>
                    <th className="py-1.5 text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {orders.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-6 text-center text-xs text-slate-300/80">
                        No order history recorded yet.
                      </td>
                    </tr>
                  ) : (
                    orders.map((ord) => (
                      <tr key={ord.id} className="hover:bg-white/[0.04]">
                        <td className="py-1.5 pr-3 font-semibold text-white">
                          {ord.symbol}
                        </td>
                        <td
                          className={`py-1.5 pr-3 ${
                            ord.side === 'buy' ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {ord.side.toUpperCase()}
                        </td>
                        <td className="py-1.5 pr-3 uppercase text-slate-200">{ord.type}</td>
                        <td className="py-1.5 pr-3 text-slate-100">{ord.qty}</td>
                        <td className="py-1.5 pr-3 text-slate-100">
                          {ord.filledPrice
                            ? `$${formatPrice(ord.filledPrice)}`
                            : ord.limitPrice
                              ? `$${formatPrice(ord.limitPrice)}`
                              : ord.stopPrice
                                ? `$${formatPrice(ord.stopPrice)}`
                                : '—'}
                        </td>
                        <td className="py-1.5 pr-3 text-slate-300">
                          {formatCurrency(ord.feePaid)}
                        </td>
                        <td className="py-1.5 pr-3 uppercase text-slate-200">
                          {ord.status}
                        </td>
                        <td className="py-1.5 text-right text-slate-400">
                          {new Date(ord.updatedAt).toLocaleString()}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}

            {tab === 'tradeHistory' && (
              <table className="w-full min-w-[660px] text-left font-mono text-xs tabular-nums">
                <thead className="sticky top-0 bg-[rgba(12,18,30,0.68)] backdrop-blur-md text-[10px] uppercase tracking-wider text-slate-300/80">
                  <tr className="border-b border-white/[0.08]">
                    <th className="py-1.5 pr-3">Symbol</th>
                    <th className="py-1.5 pr-3">Side</th>
                    <th className="py-1.5 pr-3">Qty</th>
                    <th className="py-1.5 pr-3">Execution Price</th>
                    <th className="py-1.5 pr-3">Fee</th>
                    <th className="py-1.5 pr-3">Realized P&amp;L</th>
                    <th className="py-1.5 text-right">Executed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {trades.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-xs text-slate-300/80">
                        No executed trades yet.
                      </td>
                    </tr>
                  ) : (
                    trades.map((tr) => (
                      <tr key={tr.id} className="hover:bg-white/[0.04]">
                        <td className="py-1.5 pr-3 font-semibold text-white">
                          {tr.symbol}
                        </td>
                        <td
                          className={`py-1.5 pr-3 ${
                            tr.side === 'buy' ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {tr.side.toUpperCase()}
                        </td>
                        <td className="py-1.5 pr-3 text-slate-100">{tr.qty}</td>
                        <td className="py-1.5 pr-3 text-slate-100">
                          ${formatPrice(tr.price)}
                        </td>
                        <td className="py-1.5 pr-3 text-slate-300">
                          {formatCurrency(tr.fee)}
                        </td>
                        <td
                          className={`py-1.5 pr-3 font-semibold ${
                            tr.realizedPnl === undefined
                              ? 'text-slate-400'
                              : tr.realizedPnl >= 0
                                ? 'text-emerald-400'
                                : 'text-red-400'
                          }`}
                        >
                          {tr.realizedPnl !== undefined
                            ? formatCurrency(tr.realizedPnl, true)
                            : 'Entry'}
                        </td>
                        <td className="py-1.5 text-right text-slate-400">
                          {new Date(tr.executedAt).toLocaleString()}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}

            {tab === 'accountHistory' && (
              <table className="w-full min-w-[660px] text-left font-mono text-xs tabular-nums">
                <thead className="sticky top-0 bg-[rgba(12,18,30,0.68)] backdrop-blur-md text-[10px] uppercase tracking-wider text-slate-300/80">
                  <tr className="border-b border-white/[0.08]">
                    <th className="py-1.5 pr-3">Event</th>
                    <th className="py-1.5 pr-3">Details</th>
                    <th className="py-1.5 pr-3">Amount</th>
                    <th className="py-1.5 pr-3">Cash Balance</th>
                    <th className="py-1.5 text-right">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {transactions.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-xs text-slate-300/80">
                        No account ledger entries recorded yet.
                      </td>
                    </tr>
                  ) : (
                    transactions.map((tx) => (
                      <tr key={tx.id} className="hover:bg-white/[0.04]">
                        <td className="py-1.5 pr-3 uppercase text-[#D4AF37]">
                          {tx.type.replace(/_/g, ' ')}
                        </td>
                        <td className="py-1.5 pr-3 text-slate-200">{tx.note}</td>
                        <td
                          className={`py-1.5 pr-3 font-semibold ${
                            tx.amount >= 0 ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {formatCurrency(tx.amount, true)}
                        </td>
                        <td className="py-1.5 pr-3 text-slate-100">
                          {formatCurrency(tx.balanceAfter)}
                        </td>
                        <td className="py-1.5 text-right text-slate-400">
                          {new Date(tx.createdAt).toLocaleString()}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
