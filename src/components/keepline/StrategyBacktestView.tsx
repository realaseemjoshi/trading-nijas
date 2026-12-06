import React, { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../lib/apiClient';
import type { BacktestResult, Strategy, Timeframe } from '../../server/types';
import { formatCurrency, formatPct } from '../../utils/format';
import { InteractiveButton, InteractiveSurface } from '../particles/InteractiveSurface';

export const StrategyLabView: React.FC<{
  instruments: { symbol: string }[];
  onGoToBacktest: () => void;
}> = ({ instruments, onGoToBacktest }) => {
  const [strategies, setStrategies] = useState<Strategy[]>([]);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [timeframe, setTimeframe] = useState<Timeframe>('15M');
  const [entryRules, setEntryRules] = useState(
    'EMA 9 crosses above EMA 21 with RSI < 70'
  );
  const [exitRules, setExitRules] = useState('Exit on 2.0R target or EMA cross');
  const [slPct, setSlPct] = useState('1.2');
  const [tpPct, setTpPct] = useState('2.5');
  const [riskPct, setRiskPct] = useState('1.0');
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    const res = await apiRequest<{ strategies: Strategy[] }>('/api/strategies');
    setStrategies(res.strategies);
  };

  useEffect(() => {
    void load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest('/api/strategies', {
        method: 'POST',
        body: {
          name,
          description,
          timeframe,
          instruments: instruments.slice(0, 3).map((i) => i.symbol),
          indicators: ['EMA 9', 'EMA 21', 'RSI 14'],
          entryRules,
          exitRules,
          stopLossPct: Number(slPct),
          takeProfitPct: Number(tpPct),
          riskPerTradePct: Number(riskPct),
        },
      });
      setName('');
      setDescription('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save strategy.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/70 pb-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">Strategy Lab</h2>
          <p className="text-xs text-slate-400">
            Define explicit entry, exit, stop-loss, and fixed-risk parameters for
            causal backtesting.
          </p>
        </div>
        <button
          type="button"
          onClick={onGoToBacktest}
          className="rounded-lg bg-[#D4AF37] px-3.5 py-1.5 text-xs font-semibold text-[#05070B] hover:bg-[#e0be4e]"
        >
          Open Backtesting
        </button>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <form
          onSubmit={handleCreate}
          className="space-y-3.5 rounded-xl border border-slate-800/80 bg-[#0B1018] p-5 lg:col-span-5"
        >
          <h3 className="text-sm font-semibold text-slate-100">
            Create Strategy Specification
          </h3>
          {error && <p className="text-xs text-red-400">{error}</p>}

          <div>
            <label className="mb-1 block text-xs text-slate-400">Strategy Name</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="EMA Trend Continuation"
              className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 text-xs text-slate-100 outline-none focus:border-[#D4AF37]"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-400">Description</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Hypothesis and market regime..."
              className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 text-xs text-slate-100 outline-none focus:border-[#D4AF37]"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs text-slate-400">Timeframe</label>
              <select
                value={timeframe}
                onChange={(e) => setTimeframe(e.target.value as Timeframe)}
                className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-2.5 py-2 text-xs text-slate-100"
              >
                <option value="15M">15M</option>
                <option value="1H">1H</option>
                <option value="4H">4H</option>
                <option value="1D">1D</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Risk / Trade %</label>
              <input
                type="number"
                step="0.1"
                value={riskPct}
                onChange={(e) => setRiskPct(e.target.value)}
                className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-2.5 py-2 font-mono text-xs text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs text-slate-400">Stop-Loss %</label>
              <input
                type="number"
                step="0.1"
                value={slPct}
                onChange={(e) => setSlPct(e.target.value)}
                className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-2.5 py-2 font-mono text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Take-Profit %</label>
              <input
                type="number"
                step="0.1"
                value={tpPct}
                onChange={(e) => setTpPct(e.target.value)}
                className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-2.5 py-2 font-mono text-xs text-slate-100"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-400">Entry Rules</label>
            <input
              type="text"
              value={entryRules}
              onChange={(e) => setEntryRules(e.target.value)}
              className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 text-xs text-slate-100"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-400">Exit Rules</label>
            <input
              type="text"
              value={exitRules}
              onChange={(e) => setExitRules(e.target.value)}
              className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 text-xs text-slate-100"
            />
          </div>

          <InteractiveButton
            type="submit"
            tone="gold"
            className="w-full rounded-lg bg-[#D4AF37] py-2 text-xs font-semibold text-[#05070B] hover:bg-[#e0be4e]"
          >
            Save Strategy
          </InteractiveButton>
        </form>

        <div className="space-y-3 lg:col-span-7">
          {strategies.map((s) => (
            <InteractiveSurface
              key={s.id}
              tone="blue"
              className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-5"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs text-slate-400">
                    v{s.version} · {s.timeframe} · Risk {s.riskPerTradePct}%
                  </div>
                  <h4 className="mt-0.5 text-base font-semibold text-slate-100">
                    {s.name}
                  </h4>
                </div>
                <button
                  type="button"
                  aria-label={`Delete ${s.name}`}
                  onClick={async () => {
                    await apiRequest(`/api/strategies/${s.id}`, {
                      method: 'DELETE',
                    });
                    await load();
                  }}
                  className="text-slate-500 hover:text-red-400"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-2 text-xs text-slate-400">{s.description}</p>
              <div className="mt-3 grid grid-cols-3 gap-3 border-t border-slate-800/70 pt-3 font-mono text-xs tabular-nums">
                <div>
                  <span className="text-slate-500">SL:</span> {s.stopLossPct}%
                </div>
                <div>
                  <span className="text-slate-500">TP:</span> {s.takeProfitPct}%
                </div>
                <div>
                  <span className="text-slate-500">Indicators:</span>{' '}
                  {s.indicators.join(', ')}
                </div>
              </div>
            </InteractiveSurface>
          ))}
        </div>
      </div>
    </div>
  );
};

export const BacktestingView: React.FC<{
  instruments: { symbol: string; name: string }[];
}> = ({ instruments }) => {
  const { refreshMe } = useAuth();
  const [strategies, setStrategies] = useState<Strategy[]>([]);
  const [backtests, setBacktests] = useState<BacktestResult[]>([]);
  const [strategyId, setStrategyId] = useState('');
  const [symbol, setSymbol] = useState(instruments[0]?.symbol ?? 'BTC-USD');
  const [timeframe, setTimeframe] = useState<Timeframe>('15M');
  const [running, setRunning] = useState(false);
  const [btError, setBtError] = useState<string | null>(null);

  const load = async () => {
    const [sRes, bRes] = await Promise.all([
      apiRequest<{ strategies: Strategy[] }>('/api/strategies'),
      apiRequest<{ backtests: BacktestResult[] }>('/api/backtests'),
    ]);
    setStrategies(sRes.strategies);
    setBacktests(bRes.backtests);
    if (!strategyId && sRes.strategies[0]) setStrategyId(sRes.strategies[0].id);
  };

  useEffect(() => {
    void load();
  }, []);

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!strategyId) return;
    setBtError(null);
    setRunning(true);
    try {
      await apiRequest('/api/backtests', {
        method: 'POST',
        body: { strategyId, symbol, timeframe },
      });
      await Promise.all([load(), refreshMe()]);
    } catch (err) {
      setBtError(
        err instanceof Error
          ? err.message
          : 'Unable to run backtest on selected instrument.'
      );
    } finally {
      setRunning(false);
    }
  };

  const latest = backtests[0];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">
            Causal Strategy Backtester
          </h2>
          <p className="text-xs text-slate-400">
            Zero look-ahead simulation using genuine exchange OHLCV bars (signals on bar close fill on next bar open, with 0.05% per-side fees).
          </p>
        </div>
      </div>

      {btError && (
        <div className="border border-amber-400/30 bg-amber-400/10 px-4 py-2.5 text-xs text-amber-200">
          {btError}
        </div>
      )}

      <form
        onSubmit={handleRun}
        className="flex flex-wrap items-end gap-3 border border-white/[0.08] bg-[#080D16]/75 p-4"
      >
        <div className="min-w-[200px] flex-1">
          <label className="mb-1 block text-xs text-slate-400">Strategy</label>
          <select
            value={strategyId}
            onChange={(e) => setStrategyId(e.target.value)}
            className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 text-xs text-slate-100"
          >
            {strategies.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs text-slate-400">Instrument</label>
          <select
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            className="rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 font-mono text-xs text-slate-100"
          >
            {instruments.map((i) => (
              <option key={i.symbol} value={i.symbol}>
                {i.symbol}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs text-slate-400">Timeframe</label>
          <select
            value={timeframe}
            onChange={(e) => setTimeframe(e.target.value as Timeframe)}
            className="rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 font-mono text-xs text-slate-100"
          >
            <option value="15M">15M</option>
            <option value="1H">1H</option>
            <option value="4H">4H</option>
          </select>
        </div>
        <InteractiveButton
          type="submit"
          tone="gold"
          disabled={running || !strategyId}
          className="rounded-lg bg-[#D4AF37] px-4 py-2 text-xs font-semibold text-[#05070B] hover:bg-[#e0be4e] disabled:opacity-50"
        >
          {running ? 'Simulating...' : 'Run Backtest'}
        </InteractiveButton>
      </form>

      {!latest ? (
        <div className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-8 text-center text-xs text-slate-500">
          No backtests run yet. Select a strategy and instrument above to simulate
          historical performance.
        </div>
      ) : (
        <div className="space-y-5">
          <div className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/70 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-100">
                  {latest.strategyName} · {latest.symbol} ({latest.timeframe})
                </h3>
                <p className="text-[11px] text-amber-300/80">
                  {latest.dataSourceLabel}
                </p>
              </div>
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                {new Date(latest.createdAt).toLocaleString()}
              </span>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-6">
              {[
                { label: 'Net Return', val: formatPct(latest.netReturnPct) },
                { label: 'Trades', val: `${latest.totalTrades} (${latest.winningTrades}W/${latest.losingTrades}L)` },
                { label: 'Win Rate', val: `${latest.winRate}%` },
                { label: 'Profit Factor', val: latest.profitFactor.toFixed(2) },
                { label: 'Max Drawdown', val: `-${latest.maxDrawdownPct}%` },
                {
                  label: 'Expectancy / Avg R',
                  val: `${formatCurrency(latest.expectancy, true)} / ${latest.averageR}R`,
                },
              ].map((m) => (
                <div key={m.label}>
                  <div className="text-[11px] text-slate-500">{m.label}</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-slate-100 tabular-nums">
                    {m.val}
                  </div>
                </div>
              ))}
            </div>

            {/* Equity Curve SVG */}
            {latest.equityCurve.length > 1 && (
              <svg viewBox="0 0 640 140" className="mt-5 h-36 w-full">
                {(() => {
                  const vals = latest.equityCurve.map((p) => p.equity);
                  const lo = Math.min(...vals) * 0.995;
                  const hi = Math.max(...vals) * 1.005;
                  const sp = Math.max(10, hi - lo);
                  const path = latest.equityCurve
                    .map((p, i) => {
                      const x = 10 + (i / (latest.equityCurve.length - 1)) * 620;
                      const y = 128 - ((p.equity - lo) / sp) * 114;
                      return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
                    })
                    .join(' ');
                  return (
                    <path
                      d={path}
                      fill="none"
                      stroke="#5B8DEF"
                      strokeWidth="2"
                    />
                  );
                })()}
              </svg>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
