import React, { useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../lib/apiClient';
import type { AccountTransaction, PaperAccount, Position } from '../../server/types';
import { formatCurrency, formatDataTimestamp, formatPrice } from '../../utils/format';
import { InteractiveButton } from '../particles/InteractiveSurface';
import type { LiveInstrumentRow } from './DashboardView';

interface PortfolioViewProps {
  instruments: LiveInstrumentRow[];
}

export const PortfolioView: React.FC<PortfolioViewProps> = ({ instruments }) => {
  const { refreshMe } = useAuth();
  const [data, setData] = useState<{
    snapshot: {
      account: PaperAccount;
      equity: number;
      unrealizedPnl: number;
      exposure: number;
      buyingPower: number;
      winRate: number;
      hasStaleMarks: boolean;
      lastPriceTimestamp: string | null;
    };
    openPositions: Position[];
    closedPositions: Position[];
    transactions: AccountTransaction[];
  } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);

  const load = async () => {
    const res = await apiRequest<typeof data>('/api/trading/portfolio');
    setData(res);
  };

  useEffect(() => {
    void load();
  }, []);

  const handleResetAccount = async () => {
    setResetting(true);
    try {
      await apiRequest('/api/trading/account/reset', {
        method: 'POST',
        body: { confirm: true },
      });
      setConfirmReset(false);
      await Promise.all([load(), refreshMe()]);
    } finally {
      setResetting(false);
    }
  };

  if (!data) {
    return <div className="text-xs text-slate-400">Loading portfolio ledger...</div>;
  }

  const priceMap = new Map(instruments.map((i) => [i.symbol, i.price]));
  const { snapshot, openPositions, closedPositions, transactions } = data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">
            Paper Portfolio &amp; Account Ledger
          </h2>
          <p className="text-xs text-slate-400">
            Balances, commissions, and P&amp;L settlements computed on the server.
            {snapshot.lastPriceTimestamp &&
              ` Latest mark: ${formatDataTimestamp(snapshot.lastPriceTimestamp)}.`}
            {snapshot.hasStaleMarks &&
              ' One or more open positions are marked using entry price due to unavailable/stale feed.'}
          </p>
        </div>

        <InteractiveButton
          type="button"
          tone="loss"
          onClick={() => setConfirmReset(true)}
          className="inline-flex items-center gap-1.5 border border-white/15 bg-[#080D16] px-3 py-1.5 text-xs font-medium text-slate-300 hover:border-red-500/40 hover:text-red-300"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Reset Account ($10,000)</span>
        </InteractiveButton>
      </div>

      {confirmReset && (
        <div className="border border-red-500/40 bg-red-500/10 p-4">
          <div className="text-sm font-semibold text-red-200">
            Confirm Controlled Account Reset
          </div>
          <p className="mt-1 text-xs text-slate-300">
            This closes open paper positions, cancels pending orders, resets virtual
            cash to $10,000.00, and records an immutable audit event.
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              disabled={resetting}
              onClick={() => void handleResetAccount()}
              className="bg-red-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-400"
            >
              {resetting ? 'Resetting...' : 'Confirm Reset'}
            </button>
            <button
              type="button"
              onClick={() => setConfirmReset(false)}
              className="border border-white/15 px-3 py-1.5 text-xs text-slate-300 hover:text-white"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* 5-Column Hairline Metrics */}
      <div className="grid grid-cols-2 divide-y divide-white/[0.08] border-y border-white/[0.08] lg:grid-cols-5 lg:divide-x lg:divide-y-0">
        {[
          { label: 'Equity', val: formatCurrency(snapshot.equity) },
          { label: 'Cash Balance', val: formatCurrency(snapshot.buyingPower) },
          { label: 'Market Exposure', val: formatCurrency(snapshot.exposure) },
          {
            label: 'Realized P&L',
            val: formatCurrency(snapshot.account.realizedPnl, true),
          },
          {
            label: 'Fees Paid',
            val: formatCurrency(snapshot.account.totalFeesPaid),
          },
        ].map((item) => (
          <div key={item.label} className="px-4 py-4">
            <div className="text-xs text-slate-400">{item.label}</div>
            <div className="mt-1 font-mono text-lg font-semibold text-slate-100 tabular-nums">
              {item.val}
            </div>
          </div>
        ))}
      </div>

      {/* Asset Allocation & Closed Trades */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="border border-white/[0.08] bg-[#080D16]/75 p-5">
          <h3 className="border-b border-white/[0.08] pb-3 text-sm font-semibold text-slate-100">
            Open Exposure Allocation
          </h3>
          {openPositions.length === 0 ? (
            <p className="py-6 text-xs text-slate-500">
              100% Cash · No active position exposure.
            </p>
          ) : (
            <div className="mt-3 space-y-3">
              {openPositions.map((p) => {
                const livePrice = priceMap.get(p.symbol) ?? p.entryPrice;
                const val = livePrice * p.qty;
                const pct = snapshot.exposure > 0 ? (val / snapshot.exposure) * 100 : 0;
                return (
                  <div key={p.id}>
                    <div className="flex justify-between text-xs">
                      <span className="font-mono font-semibold text-slate-200">
                        {p.symbol} ({p.side === 'buy' ? 'Long' : 'Short'})
                      </span>
                      <span className="font-mono text-slate-300 tabular-nums">
                        {formatCurrency(val)} · {pct.toFixed(1)}%
                      </span>
                    </div>
                    <div className="mt-1 h-[3px] w-full bg-white/[0.08]">
                      <div
                        className="h-full bg-[#D4AF37]"
                        style={{ width: `${Math.min(100, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="border border-white/[0.08] bg-[#080D16]/75 p-5">
          <h3 className="border-b border-white/[0.08] pb-3 text-sm font-semibold text-slate-100">
            Closed Positions ({closedPositions.length})
          </h3>
          {closedPositions.length === 0 ? (
            <p className="py-6 text-xs text-slate-500">No closed positions yet.</p>
          ) : (
            <div className="mt-3 max-h-56 divide-y divide-white/[0.05] overflow-y-auto text-xs">
              {closedPositions.map((p) => (
                <div key={p.id} className="flex justify-between py-2">
                  <div>
                    <span className="font-mono font-semibold">{p.symbol}</span>
                    <span className="ml-2 text-slate-500">
                      {p.qty} @ ${formatPrice(p.entryPrice)} → $
                      {formatPrice(p.exitPrice ?? p.entryPrice)}
                    </span>
                  </div>
                  <span
                    className={`font-mono tabular-nums ${
                      (p.realizedPnl ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    {formatCurrency(p.realizedPnl ?? 0, true)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Account Transaction Ledger */}
      <div className="border-t border-white/[0.08] pt-5">
        <h3 className="border-b border-white/[0.08] pb-3 text-sm font-semibold text-slate-100">
          Account Transaction History
        </h3>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[600px] text-left text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] text-slate-400">
                <th className="py-2 font-medium">Timestamp</th>
                <th className="py-2 font-medium">Type</th>
                <th className="py-2 font-medium">Details</th>
                <th className="py-2 text-right font-medium">Amount</th>
                <th className="py-2 text-right font-medium">Balance After</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {transactions.map((tx) => (
                <tr key={tx.id}>
                  <td className="py-2 font-mono text-slate-400 tabular-nums">
                    {new Date(tx.createdAt).toLocaleString()}
                  </td>
                  <td className="py-2 capitalize text-slate-300">
                    {tx.type.replace('_', ' ')}
                  </td>
                  <td className="py-2 text-slate-400">{tx.note}</td>
                  <td
                    className={`py-2 text-right font-mono tabular-nums ${
                      tx.amount >= 0 ? 'text-emerald-400' : 'text-slate-300'
                    }`}
                  >
                    {formatCurrency(tx.amount, true)}
                  </td>
                  <td className="py-2 text-right font-mono text-slate-100 tabular-nums">
                    {formatCurrency(tx.balanceAfter)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
