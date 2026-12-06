import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  ChevronDown,
  ChevronUp,
  Download,
  Edit3,
  List,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  ApiError,
  apiRequest,
  downloadAuthenticatedFile,
} from '../../lib/apiClient';
import type {
  JournalEmotion,
  JournalEntry,
  OrderSide,
  Trade,
  TradingSessionName,
} from '../../server/types';
import { InteractiveButton, InteractiveSurface } from '../particles/InteractiveSurface';

interface JournalBreakdownRow {
  label: string;
  count: number;
  avgR: number | null;
  winRate: number | null;
}

interface JournalAnalytics {
  totalEntries: number;
  tradesReviewed: number;
  averageR: number | null;
  avgWinningR: number | null;
  avgLosingR: number | null;
  ruleAdherencePct: number | null;
  mostCommonSetup: string | null;
  mostCommonMistake: string | null;
  bySetup: JournalBreakdownRow[];
  byInstrument: JournalBreakdownRow[];
  bySession: JournalBreakdownRow[];
  byEmotion: JournalBreakdownRow[];
  topMistakes: { mistake: string; count: number }[];
  descriptiveNote: string;
}

interface UnreviewedClosedTrade {
  positionId: string;
  symbol: string;
  direction: OrderSide;
  qty: number;
  entryPrice: number;
  exitPrice?: number;
  realizedPnl: number;
  rMultiple?: number;
  openedAt: string;
  closedAt?: string;
}

const EMOTIONS: JournalEmotion[] = [
  'Calm',
  'Focused',
  'Disciplined',
  'Hesitant',
  'FOMO',
  'Overconfident',
  'Frustrated',
];

const SESSIONS: TradingSessionName[] = [
  'New York',
  'London',
  'Asia',
  '24/7 Crypto',
];

export const JournalView: React.FC<{ instruments: { symbol: string }[] }> = ({
  instruments,
}) => {
  const { refreshMe } = useAuth();
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [analytics, setAnalytics] = useState<JournalAnalytics | null>(null);
  const [unreviewed, setUnreviewed] = useState<UnreviewedClosedTrade[]>([]);
  const [trades, setTrades] = useState<Trade[]>([]);

  // Filters & View Mode
  const [viewMode, setViewMode] = useState<'timeline' | 'calendar' | 'analytics'>(
    'timeline'
  );
  const [query, setQuery] = useState('');
  const [emotionFilter, setEmotionFilter] = useState('All');
  const [symbolFilter, setSymbolFilter] = useState('All');
  const [setupFilter, setSetupFilter] = useState('All');

  // Composer Drawer & Progressive Disclosure
  const [composerOpen, setComposerOpen] = useState(false);
  const [deepDiveOpen, setDeepDiveOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<JournalEntry | null>(null);
  const [detailEntry, setDetailEntry] = useState<JournalEntry | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Form Fields
  const [symbol, setSymbol] = useState(instruments[0]?.symbol ?? 'BTC-USD');
  const [positionId, setPositionId] = useState('');
  const [tradeId, setTradeId] = useState('');
  const [direction, setDirection] = useState<OrderSide>('buy');
  const [sessionName, setSessionName] = useState<TradingSessionName>('New York');
  const [setup, setSetup] = useState('BOS Pullback');
  const [emotion, setEmotion] = useState<JournalEmotion>('Calm');
  const [outcomeR, setOutcomeR] = useState('');
  const [realizedPnl, setRealizedPnl] = useState('');
  const [followedPlan, setFollowedPlan] = useState(true);
  const [executionQuality, setExecutionQuality] = useState(4);
  const [marketConditions, setMarketConditions] = useState('');
  const [reasoning, setReasoning] = useState('');
  const [stopLossReasoning, setStopLossReasoning] = useState('');
  const [exitReasoning, setExitReasoning] = useState('');
  const [mistakes, setMistakes] = useState('');
  const [lessonsLearned, setLessonsLearned] = useState('');
  const [screenshotUrl, setScreenshotUrl] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const load = async () => {
    const params = new URLSearchParams();
    if (query.trim()) params.set('q', query.trim());
    if (emotionFilter !== 'All') params.set('emotion', emotionFilter);
    if (symbolFilter !== 'All') params.set('symbol', symbolFilter);
    if (setupFilter !== 'All') params.set('setup', setupFilter);

    const [jRes, uRes, pRes] = await Promise.all([
      apiRequest<{ entries: JournalEntry[]; analytics: JournalAnalytics }>(
        `/api/journal?${params.toString()}`
      ),
      apiRequest<{ unreviewedTrades: UnreviewedClosedTrade[] }>(
        '/api/journal/unreviewed-trades'
      ),
      apiRequest<{ trades: Trade[] }>('/api/trading/portfolio'),
    ]);
    setEntries(jRes.entries);
    setAnalytics(jRes.analytics);
    setUnreviewed(uRes.unreviewedTrades);
    setTrades(pRes.trades);
  };

  useEffect(() => {
    void load();
  }, [query, emotionFilter, symbolFilter, setupFilter]);

  const resetForm = () => {
    setEditingEntry(null);
    setPositionId('');
    setTradeId('');
    setSymbol(instruments[0]?.symbol ?? 'BTC-USD');
    setDirection('buy');
    setSetup('BOS Pullback');
    setEmotion('Calm');
    setOutcomeR('');
    setRealizedPnl('');
    setFollowedPlan(true);
    setExecutionQuality(4);
    setMarketConditions('');
    setReasoning('');
    setStopLossReasoning('');
    setExitReasoning('');
    setMistakes('');
    setLessonsLearned('');
    setScreenshotUrl('');
    setErr(null);
  };

  const openForUnreviewed = (t: UnreviewedClosedTrade) => {
    resetForm();
    setSymbol(t.symbol);
    setPositionId(t.positionId);
    setDirection(t.direction);
    setOutcomeR(t.rMultiple !== undefined ? String(t.rMultiple) : '');
    setRealizedPnl(String(t.realizedPnl));
    setSessionName(t.symbol.includes('-USD') ? '24/7 Crypto' : 'New York');
    setComposerOpen(true);
  };

  const openForEdit = (e: JournalEntry) => {
    setEditingEntry(e);
    setSymbol(e.symbol);
    setPositionId(e.positionId || '');
    setTradeId(e.tradeId || '');
    setDirection(e.direction || 'buy');
    setSessionName(e.session || 'New York');
    setSetup(e.setup);
    setEmotion(e.emotion);
    setOutcomeR(e.outcomeR !== undefined ? String(e.outcomeR) : '');
    setRealizedPnl(e.realizedPnl !== undefined ? String(e.realizedPnl) : '');
    setFollowedPlan(e.followedPlan ?? true);
    setExecutionQuality(e.executionQuality ?? 4);
    setMarketConditions(e.marketConditions || '');
    setReasoning(e.reasoning);
    setStopLossReasoning(e.stopLossReasoning || '');
    setExitReasoning(e.exitReasoning || '');
    setMistakes(e.mistakes);
    setLessonsLearned(e.lessonsLearned);
    setScreenshotUrl(e.screenshotUrl || '');
    setDeepDiveOpen(true);
    setComposerOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    const payload = {
      symbol,
      positionId: positionId || undefined,
      tradeId: tradeId || undefined,
      direction,
      session: sessionName,
      setup,
      emotion,
      followedPlan,
      executionQuality,
      marketConditions: marketConditions || undefined,
      outcomeR: outcomeR !== '' ? Number(outcomeR) : undefined,
      realizedPnl: realizedPnl !== '' ? Number(realizedPnl) : undefined,
      reasoning,
      stopLossReasoning: stopLossReasoning || undefined,
      exitReasoning: exitReasoning || undefined,
      mistakes,
      lessonsLearned,
      screenshotUrl: screenshotUrl || undefined,
    };

    try {
      if (editingEntry) {
        await apiRequest(`/api/journal/${editingEntry.id}`, {
          method: 'PATCH',
          body: payload,
        });
      } else {
        await apiRequest('/api/journal', {
          method: 'POST',
          body: payload,
        });
      }
      resetForm();
      setComposerOpen(false);
      await Promise.all([load(), refreshMe()]);
    } catch (error) {
      setErr(
        error instanceof ApiError
          ? error.message
          : 'Unable to save journal entry.'
      );
    }
  };

  // Calendar Grouping (Current Month)
  const calendarDays = useMemo(() => {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const firstWeekday = new Date(year, month, 1).getDay();

    const byDay = new Map<string, { count: number; rSum: number }>();
    for (const e of entries) {
      const key = (e.entryDate || e.createdAt).slice(0, 10);
      const cur = byDay.get(key) ?? { count: 0, rSum: 0 };
      cur.count += 1;
      cur.rSum += e.outcomeR ?? 0;
      byDay.set(key, cur);
    }

    const cells: {
      day: number | null;
      dateKey?: string;
      count?: number;
      rSum?: number;
    }[] = [];
    for (let i = 0; i < firstWeekday; i++) cells.push({ day: null });
    for (let d = 1; d <= daysInMonth; d++) {
      const dateKey = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const agg = byDay.get(dateKey);
      cells.push({
        day: d,
        dateKey,
        count: agg?.count ?? 0,
        rSum: agg ? Number(agg.rSum.toFixed(2)) : 0,
      });
    }
    return {
      monthLabel: now.toLocaleString('en-US', { month: 'long', year: 'numeric' }),
      cells,
    };
  }, [entries]);

  const uniqueSetups = useMemo(
    () => Array.from(new Set(analytics?.bySetup.map((s) => s.label) ?? [])),
    [analytics]
  );

  return (
    <div className="space-y-6">
      {/* Header + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/70 pb-4">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#D4AF37]">
            Execution Review &amp; Edge Analytics
          </div>
          <h1 className="mt-1 font-display text-2xl font-semibold text-white">
            Trading Journal
          </h1>
          <p className="mt-1 text-xs text-slate-400">
            Track execution quality, setup expectancy, rule adherence, and post-trade reflections.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              void downloadAuthenticatedFile(
                '/api/journal/export?format=csv',
                'keepline-journal.csv'
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0B1018] px-3 py-2 text-xs text-slate-300 hover:border-slate-600 hover:text-white"
          >
            <Download className="h-3.5 w-3.5" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={() =>
              void downloadAuthenticatedFile(
                '/api/journal/export?format=json',
                'keepline-journal.json'
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0B1018] px-3 py-2 text-xs text-slate-300 hover:border-slate-600 hover:text-white"
          >
            <Download className="h-3.5 w-3.5" />
            <span>JSON</span>
          </button>
          <InteractiveButton
            type="button"
            tone="gold"
            onClick={() => {
              resetForm();
              setComposerOpen((v) => !v);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#D4AF37] px-3.5 py-2 text-xs font-semibold text-[#05080E] hover:bg-[#e5c24f]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Reflection</span>
          </InteractiveButton>
        </div>
      </div>

      {/* Top Journal Analytics KPI Strip */}
      {analytics && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
          <div className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-3.5">
            <div className="text-[11px] text-slate-400">Entries</div>
            <div className="mt-1 font-mono text-lg font-semibold text-white tabular-nums">
              {analytics.totalEntries}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-3.5">
            <div className="text-[11px] text-slate-400">Trades Linked</div>
            <div className="mt-1 font-mono text-lg font-semibold text-white tabular-nums">
              {analytics.tradesReviewed}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-3.5">
            <div className="text-[11px] text-slate-400">Average R</div>
            <div
              className={`mt-1 font-mono text-lg font-semibold tabular-nums ${
                (analytics.averageR ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'
              }`}
            >
              {analytics.averageR !== null ? `${analytics.averageR}R` : '—'}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-3.5">
            <div className="text-[11px] text-slate-400">Rule Adherence</div>
            <div className="mt-1 font-mono text-lg font-semibold text-[#D4AF37] tabular-nums">
              {analytics.ruleAdherencePct !== null
                ? `${analytics.ruleAdherencePct}%`
                : '—'}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-3.5">
            <div className="text-[11px] text-slate-400">Top Setup</div>
            <div className="mt-1 truncate text-xs font-semibold text-slate-100">
              {analytics.mostCommonSetup ?? '—'}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-3.5">
            <div className="text-[11px] text-slate-400">Top Mistake</div>
            <div className="mt-1 truncate text-xs font-semibold text-red-300">
              {analytics.mostCommonMistake ?? 'None logged'}
            </div>
          </div>
        </div>
      )}

      {/* Unreviewed Closed Trades 1-Click Prompt */}
      {unreviewed.length > 0 && (
        <div className="rounded-xl border border-[#D4AF37]/30 bg-[#D4AF37]/[0.06] p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-100">
              <Sparkles className="h-4 w-4 text-[#D4AF37]" />
              <span>
                {unreviewed.length} Closed Paper Trade
                {unreviewed.length > 1 ? 's' : ''} Pending Journal Reflection
              </span>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {unreviewed.slice(0, 5).map((t) => (
              <button
                key={t.positionId}
                type="button"
                onClick={() => openForUnreviewed(t)}
                className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#070A10] px-3 py-1.5 text-xs text-slate-200 hover:border-[#D4AF37]/60"
              >
                <span className="font-mono font-semibold">{t.symbol}</span>
                <span className="uppercase text-slate-400">{t.direction}</span>
                <span
                  className={`font-mono tabular-nums ${
                    t.realizedPnl >= 0 ? 'text-emerald-400' : 'text-red-400'
                  }`}
                >
                  {t.realizedPnl >= 0 ? '+' : ''}${t.realizedPnl.toFixed(2)}
                </span>
                <span className="text-[#D4AF37]">Reflect →</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Progressive-Disclosure Reflection Composer */}
      {composerOpen && (
        <form
          onSubmit={handleSubmit}
          className="keepline-glass-card rounded-2xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
            <h3 className="text-sm font-semibold text-white">
              {editingEntry ? 'Edit Journal Entry' : 'Quick Trade Reflection'}
            </h3>
            <button
              type="button"
              onClick={() => setComposerOpen(false)}
              className="text-slate-400 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          {err && <p className="text-xs text-red-400">{err}</p>}

          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <div>
              <label className="mb-1 block text-xs text-slate-400">Instrument</label>
              <select
                value={symbol}
                onChange={(e) => setSymbol(e.target.value)}
                className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-2.5 py-2 font-mono text-xs text-slate-100"
              >
                {instruments.map((i) => (
                  <option key={i.symbol} value={i.symbol}>
                    {i.symbol}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Direction</label>
              <select
                value={direction}
                onChange={(e) => setDirection(e.target.value as OrderSide)}
                className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-2.5 py-2 text-xs text-slate-100"
              >
                <option value="buy">Long (Buy)</option>
                <option value="sell">Short (Sell)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Setup Tag</label>
              <input
                type="text"
                required
                value={setup}
                onChange={(e) => setSetup(e.target.value)}
                className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Emotion</label>
              <select
                value={emotion}
                onChange={(e) => setEmotion(e.target.value as JournalEmotion)}
                className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-2.5 py-2 text-xs text-slate-100"
              >
                {EMOTIONS.map((em) => (
                  <option key={em} value={em}>
                    {em}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Outcome (R)</label>
              <input
                type="number"
                step="0.1"
                value={outcomeR}
                onChange={(e) => setOutcomeR(e.target.value)}
                placeholder="e.g. 1.8"
                className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 font-mono text-xs text-slate-100"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-400">
              Trade Thesis &amp; Reasoning
            </label>
            <textarea
              rows={2}
              required
              value={reasoning}
              onChange={(e) => setReasoning(e.target.value)}
              placeholder="Higher-timeframe context, trigger, invalidation, and management..."
              className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 text-xs text-slate-100"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={followedPlan}
                onChange={(e) => setFollowedPlan(e.target.checked)}
                className="accent-[#D4AF37]"
              />
              <span>Followed trading rules &amp; risk plan</span>
            </label>

            <button
              type="button"
              onClick={() => setDeepDiveOpen((v) => !v)}
              className="inline-flex items-center gap-1 text-xs text-[#D4AF37] hover:underline"
            >
              {deepDiveOpen ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" />
                  <span>Hide Execution Deep-Dive</span>
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" />
                  <span>Add Execution Deep-Dive (Session, SL, Mistakes, Screenshot)</span>
                </>
              )}
            </button>
          </div>

          {deepDiveOpen && (
            <div className="space-y-3 border-t border-white/[0.08] pt-4">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs text-slate-400">Session</label>
                  <select
                    value={sessionName}
                    onChange={(e) =>
                      setSessionName(e.target.value as TradingSessionName)
                    }
                    className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-2.5 py-2 text-xs text-slate-100"
                  >
                    {SESSIONS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-400">
                    Execution Rating (1-5)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={executionQuality}
                    onChange={(e) => setExecutionQuality(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 font-mono text-xs text-slate-100"
                  />
                </div>
                {trades.length > 0 && (
                  <div>
                    <label className="mb-1 block text-xs text-slate-400">
                      Link Trade Fill
                    </label>
                    <select
                      value={tradeId}
                      onChange={(e) => setTradeId(e.target.value)}
                      className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-2.5 py-2 font-mono text-xs text-slate-100"
                    >
                      <option value="">None</option>
                      {trades.slice(0, 15).map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.symbol} · {t.side.toUpperCase()} {t.qty} @ ${t.price}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <input
                  type="text"
                  value={marketConditions}
                  onChange={(e) => setMarketConditions(e.target.value)}
                  placeholder="Market regime (e.g. Trending, Low-vol range)"
                  className="rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 text-xs text-slate-100"
                />
                <input
                  type="url"
                  value={screenshotUrl}
                  onChange={(e) => setScreenshotUrl(e.target.value)}
                  placeholder="Chart screenshot URL (https://...)"
                  className="rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 text-xs text-slate-100"
                />
                <input
                  type="text"
                  value={stopLossReasoning}
                  onChange={(e) => setStopLossReasoning(e.target.value)}
                  placeholder="Stop-loss placement rationale"
                  className="rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 text-xs text-slate-100"
                />
                <input
                  type="text"
                  value={exitReasoning}
                  onChange={(e) => setExitReasoning(e.target.value)}
                  placeholder="Exit / scaling rationale"
                  className="rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 text-xs text-slate-100"
                />
                <input
                  type="text"
                  value={mistakes}
                  onChange={(e) => setMistakes(e.target.value)}
                  placeholder="Mistakes or rule breaches"
                  className="rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 text-xs text-slate-100"
                />
                <input
                  type="text"
                  value={lessonsLearned}
                  onChange={(e) => setLessonsLearned(e.target.value)}
                  placeholder="Actionable lesson for next session"
                  className="rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 text-xs text-slate-100"
                />
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setComposerOpen(false)}
              className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-300"
            >
              Cancel
            </button>
            <InteractiveButton
              type="submit"
              tone="gold"
              className="rounded-lg bg-[#D4AF37] px-5 py-2 text-xs font-semibold text-[#05080E]"
            >
              {editingEntry ? 'Save Changes' : 'Save Reflection'}
            </InteractiveButton>
          </div>
        </form>
      )}

      {/* Search, Filters & View Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search symbol, setup, reasoning, mistakes..."
              className="w-full rounded-lg border border-slate-800 bg-[#0B1018] py-1.5 pl-8 pr-3 text-xs text-slate-100"
            />
          </div>
          <select
            value={symbolFilter}
            onChange={(e) => setSymbolFilter(e.target.value)}
            className="rounded-lg border border-slate-800 bg-[#0B1018] px-3 py-1.5 text-xs text-slate-200"
          >
            <option value="All">All Symbols</option>
            {instruments.map((i) => (
              <option key={i.symbol} value={i.symbol}>
                {i.symbol}
              </option>
            ))}
          </select>
          <select
            value={setupFilter}
            onChange={(e) => setSetupFilter(e.target.value)}
            className="rounded-lg border border-slate-800 bg-[#0B1018] px-3 py-1.5 text-xs text-slate-200"
          >
            <option value="All">All Setups</option>
            {uniqueSetups.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select
            value={emotionFilter}
            onChange={(e) => setEmotionFilter(e.target.value)}
            className="rounded-lg border border-slate-800 bg-[#0B1018] px-3 py-1.5 text-xs text-slate-200"
          >
            <option value="All">All Emotions</option>
            {EMOTIONS.map((em) => (
              <option key={em} value={em}>
                {em}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-[#0B1018] p-0.5 text-xs">
          {[
            { id: 'timeline' as const, label: 'Timeline', icon: List },
            { id: 'calendar' as const, label: 'Calendar', icon: Calendar },
            { id: 'analytics' as const, label: 'Breakdowns', icon: Sparkles },
          ].map((v) => {
            const Icon = v.icon;
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => setViewMode(v.id)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${
                  viewMode === v.id
                    ? 'bg-slate-800 text-[#D4AF37]'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{v.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* VIEW 1: TIMELINE */}
      {viewMode === 'timeline' && (
        <div className="space-y-3">
          {entries.length === 0 ? (
            <div className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-10 text-center text-xs text-slate-500">
              No journal entries match your filter yet. Click &ldquo;New Reflection&rdquo; to document your next setup.
            </div>
          ) : (
            entries.map((entry) => (
              <InteractiveSurface
                key={entry.id}
                tone={
                  (entry.outcomeR ?? 0) > 0
                    ? 'profit'
                    : (entry.outcomeR ?? 0) < 0
                      ? 'loss'
                      : 'blue'
                }
                className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setDetailEntry(entry)}
                    className="text-left"
                  >
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                      <span className="font-mono font-semibold text-slate-100">
                        {entry.symbol}
                      </span>
                      {entry.direction && (
                        <span className="uppercase text-[11px] text-slate-400">
                          {entry.direction}
                        </span>
                      )}
                      <span>·</span>
                      <span className="text-slate-200">{entry.setup}</span>
                      <span>·</span>
                      <span>{entry.emotion}</span>
                      {entry.session && (
                        <>
                          <span>·</span>
                          <span>{entry.session}</span>
                        </>
                      )}
                      {entry.outcomeR !== undefined && (
                        <>
                          <span>·</span>
                          <span
                            className={`font-mono font-semibold tabular-nums ${
                              entry.outcomeR >= 0 ? 'text-emerald-400' : 'text-red-400'
                            }`}
                          >
                            {entry.outcomeR >= 0 ? '+' : ''}
                            {entry.outcomeR}R
                          </span>
                        </>
                      )}
                      <span className="font-mono text-[11px] text-slate-500">
                        {(entry.entryDate || entry.createdAt).slice(0, 10)}
                      </span>
                    </div>
                  </button>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-label="Edit journal entry"
                      onClick={() => openForEdit(entry)}
                      className="text-slate-400 hover:text-[#D4AF37]"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Delete journal entry"
                      onClick={() => setConfirmDeleteId(entry.id)}
                      className="text-slate-500 hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <p className="mt-2.5 text-sm text-slate-200">{entry.reasoning}</p>
                <div className="mt-2 flex flex-wrap gap-4 text-xs">
                  {entry.mistakes && (
                    <span className="text-red-300/90">Mistake: {entry.mistakes}</span>
                  )}
                  {entry.lessonsLearned && (
                    <span className="text-emerald-300/90">
                      Lesson: {entry.lessonsLearned}
                    </span>
                  )}
                </div>
              </InteractiveSurface>
            ))
          )}
        </div>
      )}

      {/* VIEW 2: CALENDAR */}
      {viewMode === 'calendar' && (
        <div className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-5">
          <div className="mb-4 text-sm font-semibold text-white">
            {calendarDays.monthLabel} — Daily Review Activity
          </div>
          <div className="grid grid-cols-7 gap-2 text-center text-[11px] text-slate-400">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
              <div key={d} className="pb-1 font-mono uppercase">
                {d}
              </div>
            ))}
            {calendarDays.cells.map((cell, idx) =>
              cell.day === null ? (
                <div key={`empty-${idx}`} className="h-20 rounded-lg bg-[#070A10]/40" />
              ) : (
                <div
                  key={cell.dateKey}
                  className={`flex h-20 flex-col justify-between rounded-lg border p-2 text-left ${
                    (cell.count ?? 0) > 0
                      ? 'border-[#D4AF37]/35 bg-[#D4AF37]/[0.07]'
                      : 'border-slate-800/60 bg-[#070A10]'
                  }`}
                >
                  <span className="font-mono text-xs text-slate-300">{cell.day}</span>
                  {(cell.count ?? 0) > 0 && (
                    <div className="space-y-0.5">
                      <div className="text-[10px] text-slate-300">
                        {cell.count} {cell.count === 1 ? 'entry' : 'entries'}
                      </div>
                      <div
                        className={`font-mono text-[11px] font-semibold tabular-nums ${
                          (cell.rSum ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'
                        }`}
                      >
                        {(cell.rSum ?? 0) >= 0 ? '+' : ''}
                        {cell.rSum}R
                      </div>
                    </div>
                  )}
                </div>
              )
            )}
          </div>
        </div>
      )}

      {/* VIEW 3: BREAKDOWN ANALYTICS */}
      {viewMode === 'analytics' && analytics && (
        <div className="space-y-4">
          <p className="rounded-lg border border-slate-800 bg-[#0B1018] px-4 py-2.5 text-xs text-slate-400">
            {analytics.descriptiveNote}
          </p>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {[
              { title: 'Performance by Setup', rows: analytics.bySetup },
              { title: 'Performance by Instrument', rows: analytics.byInstrument },
              { title: 'Performance by Session', rows: analytics.bySession },
              { title: 'Observed Emotion Distribution', rows: analytics.byEmotion },
            ].map((section) => (
              <div
                key={section.title}
                className="rounded-xl border border-slate-800 bg-[#0B1018] p-5"
              >
                <h3 className="border-b border-slate-800/70 pb-2.5 text-xs font-semibold uppercase tracking-[0.1em] text-slate-300">
                  {section.title}
                </h3>
                {section.rows.length === 0 ? (
                  <p className="py-5 text-xs text-slate-500">No entries recorded yet.</p>
                ) : (
                  <div className="mt-3 space-y-2 text-xs">
                    {section.rows.map((row) => (
                      <div
                        key={row.label}
                        className="flex items-center justify-between rounded-lg border border-slate-800/60 bg-[#070A10] px-3 py-2"
                      >
                        <span className="font-medium text-slate-200">{row.label}</span>
                        <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
                          <span className="text-slate-400">{row.count} entries</span>
                          <span className="text-slate-300">
                            {row.winRate !== null ? `${row.winRate}% win` : '—'}
                          </span>
                          <span
                            className={
                              (row.avgR ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'
                            }
                          >
                            {row.avgR !== null ? `${row.avgR}R` : '—'}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Detail Modal */}
      {detailEntry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="keepline-glass-card max-w-xl w-full rounded-2xl p-6 space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
              <div className="font-mono text-sm font-semibold text-white">
                {detailEntry.symbol} · {detailEntry.setup}
              </div>
              <button
                type="button"
                onClick={() => setDetailEntry(null)}
                className="text-slate-400 hover:text-white"
              >
                Close
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 text-slate-300">
              <div>Emotion: {detailEntry.emotion}</div>
              <div>Session: {detailEntry.session || '—'}</div>
              <div>
                Outcome R:{' '}
                {detailEntry.outcomeR !== undefined ? `${detailEntry.outcomeR}R` : '—'}
              </div>
              <div>
                Followed Plan:{' '}
                {detailEntry.followedPlan === undefined
                  ? '—'
                  : detailEntry.followedPlan
                    ? 'Yes'
                    : 'No'}
              </div>
            </div>
            <div>
              <div className="font-semibold text-slate-200">Reasoning</div>
              <p className="mt-1 text-slate-300">{detailEntry.reasoning}</p>
            </div>
            {detailEntry.stopLossReasoning && (
              <div>
                <div className="font-semibold text-slate-200">Stop-Loss Rationale</div>
                <p className="mt-1 text-slate-400">{detailEntry.stopLossReasoning}</p>
              </div>
            )}
            {detailEntry.mistakes && (
              <div className="text-red-300">Mistakes: {detailEntry.mistakes}</div>
            )}
            {detailEntry.lessonsLearned && (
              <div className="text-emerald-300">
                Lessons: {detailEntry.lessonsLearned}
              </div>
            )}
            {detailEntry.screenshotUrl && (
              <a
                href={detailEntry.screenshotUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-block text-[#D4AF37] hover:underline"
              >
                Open Attached Chart Link ↗
              </a>
            )}
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDeleteId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="keepline-glass-card max-w-sm w-full rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-white">
              Delete Journal Reflection?
            </h3>
            <p className="text-xs text-slate-400">
              This action permanently removes this journal reflection from your execution log.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  await apiRequest(`/api/journal/${confirmDeleteId}`, {
                    method: 'DELETE',
                  });
                  setConfirmDeleteId(null);
                  await load();
                }}
                className="rounded-lg bg-red-500 px-3 py-1.5 text-xs font-semibold text-white"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
