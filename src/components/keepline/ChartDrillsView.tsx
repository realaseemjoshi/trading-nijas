import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, HelpCircle } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../lib/apiClient';
import type { Drill, DrillAttempt } from '../../server/types';
import { formatPrice } from '../../utils/format';
import { InteractiveButton, InteractiveSurface } from '../particles/InteractiveSurface';
import { useParticles } from '../particles/ParticleSystem';

export const ChartDrillsView: React.FC = () => {
  const { refreshMe } = useAuth();
  const { emitProfit, emitLoss, emitAchievement } = useParticles();

  const [drills, setDrills] = useState<Drill[]>([]);
  const [attempts, setAttempts] = useState<DrillAttempt[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [showHint, setShowHint] = useState(false);

  const [clickedPrice, setClickedPrice] = useState<number | null>(null);
  const [sharesInput, setSharesInput] = useState('');
  const [mcChoice, setMcChoice] = useState<number | null>(null);
  const [resultBanner, setResultBanner] = useState<{
    passed: boolean;
    score: number;
    feedback: string;
    xpAwarded: number;
  } | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);

  const load = async () => {
    const res = await apiRequest<{ drills: Drill[]; attempts: DrillAttempt[] }>(
      '/api/drills'
    );
    setDrills(res.drills);
    setAttempts(res.attempts);
    if (!selectedId && res.drills[0]) setSelectedId(res.drills[0].id);
  };

  useEffect(() => {
    void load();
  }, []);

  const currentDrill = drills.find((d) => d.id === selectedId) ?? drills[0];

  useEffect(() => {
    setClickedPrice(null);
    setSharesInput('');
    setMcChoice(null);
    setResultBanner(null);
    setShowHint(false);
  }, [currentDrill?.id]);

  if (!currentDrill) {
    return <div className="text-xs text-slate-400">Loading chart drills...</div>;
  }

  const candles = currentDrill.candles;
  const w = 680;
  const h = 250;
  const padL = 12;
  const padR = 62;
  const padT = 16;
  const padB = 20;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const minP = Math.min(...candles.map((c) => c.low)) * 0.996;
  const maxP = Math.max(...candles.map((c) => c.high)) * 1.004;
  const toY = (p: number) =>
    padT + plotH - ((p - minP) / Math.max(1e-6, maxP - minP)) * plotH;
  const stepX = plotW / Math.max(1, candles.length);

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (currentDrill.kind !== 'price_level' || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const relY = ((e.clientY - rect.top) / rect.height) * h;
    const price = minP + (1 - (relY - padT) / Math.max(1, plotH)) * (maxP - minP);
    setClickedPrice(Number(price.toFixed(2)));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const answer =
      currentDrill.kind === 'price_level'
        ? clickedPrice
        : currentDrill.kind === 'position_size'
          ? Number(sharesInput)
          : mcChoice;

    if (answer === null || answer === undefined || Number.isNaN(answer)) return;

    const res = await apiRequest<{
      attempt: DrillAttempt;
      xpAwarded: number;
      unlockedAchievements: string[];
    }>(`/api/drills/${currentDrill.id}/attempt`, {
      method: 'POST',
      body: { answer },
    });

    setResultBanner({
      passed: res.attempt.passed,
      score: res.attempt.score,
      feedback: res.attempt.feedback,
      xpAwarded: res.xpAwarded,
    });

    if (res.attempt.passed) {
      if (res.unlockedAchievements.length > 0) emitAchievement();
      else if (svgRef.current) emitProfit(svgRef.current.getBoundingClientRect());
    } else if (svgRef.current) {
      emitLoss(svgRef.current.getBoundingClientRect());
    }

    await Promise.all([load(), refreshMe()]);
  };

  const passedIds = new Set(attempts.filter((a) => a.passed).map((a) => a.drillId));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/70 pb-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">
            Interactive Chart Drills
          </h2>
          <p className="text-xs text-slate-400">
            {passedIds.size} of {drills.length} drills passed · Every attempt is
            scored and persisted on the server.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Drill Selector */}
        <div className="space-y-2 lg:col-span-4">
          {drills.map((drl) => {
            const passed = passedIds.has(drl.id);
            const active = drl.id === currentDrill.id;
            return (
              <button
                key={drl.id}
                type="button"
                onClick={() => setSelectedId(drl.id)}
                className={`w-full rounded-xl border p-4 text-left transition-colors ${
                  active
                    ? 'border-[#D4AF37]/45 bg-[#D4AF37]/10'
                    : 'border-slate-800/80 bg-[#0B1018] hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>
                    {drl.category} · {drl.difficulty}
                  </span>
                  {passed ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  ) : (
                    <span className="font-mono text-[#D4AF37]">
                      +{drl.xpReward} XP
                    </span>
                  )}
                </div>
                <div className="mt-1 text-sm font-semibold text-slate-100">
                  {drl.title}
                </div>
              </button>
            );
          })}
        </div>

        {/* Drill Exercise Stage */}
        <div className="lg:col-span-8">
          <InteractiveSurface
            tone="blue"
            lift={false}
            className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800/70 pb-3">
              <div>
                <div className="text-xs text-slate-400">
                  {currentDrill.symbol} · {currentDrill.category} · +{currentDrill.xpReward} XP
                </div>
                <h3 className="mt-1 text-base font-semibold text-slate-100">
                  {currentDrill.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowHint((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:text-white"
              >
                <HelpCircle className="h-3.5 w-3.5 text-[#D4AF37]" />
                <span>{showHint ? 'Hide Hint' : 'Show Hint'}</span>
              </button>
            </div>

            <p className="mt-3 text-sm text-slate-300">{currentDrill.instructions}</p>

            {showHint && (
              <div className="mt-3 rounded-lg border border-[#D4AF37]/30 bg-[#D4AF37]/10 px-3 py-2 text-xs text-amber-100">
                Hint: {currentDrill.hint}
              </div>
            )}

            {/* Interactive SVG Chart */}
            <svg
              ref={svgRef}
              viewBox={`0 0 ${w} ${h}`}
              onClick={handleSvgClick}
              className={`mt-4 h-60 w-full select-none rounded-lg border border-slate-800/80 bg-[#070A10] ${
                currentDrill.kind === 'price_level' ? 'cursor-crosshair' : ''
              }`}
            >
              {[0.2, 0.4, 0.6, 0.8].map((r) => {
                const lvl = minP + (maxP - minP) * r;
                const y = toY(lvl);
                return (
                  <g key={r}>
                    <line
                      x1={padL}
                      y1={y}
                      x2={w - padR}
                      y2={y}
                      stroke="rgba(148,163,184,0.08)"
                    />
                    <text
                      x={w - padR + 6}
                      y={y + 3}
                      fill="#64748B"
                      fontSize="10"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {formatPrice(lvl)}
                    </text>
                  </g>
                );
              })}

              {candles.map((c, i) => {
                const cx = padL + i * stepX + stepX * 0.5;
                const up = c.close >= c.open;
                const col = up ? '#10B981' : '#EF4444';
                const top = Math.min(toY(c.open), toY(c.close));
                const bh = Math.max(2, Math.abs(toY(c.close) - toY(c.open)));
                const bw = Math.max(3, stepX * 0.55);
                return (
                  <g key={i}>
                    <line
                      x1={cx}
                      y1={toY(c.high)}
                      x2={cx}
                      y2={toY(c.low)}
                      stroke={col}
                      strokeWidth="1.2"
                    />
                    <rect x={cx - bw * 0.5} y={top} width={bw} height={bh} fill={col} />
                  </g>
                );
              })}

              {clickedPrice !== null && (
                <g>
                  <line
                    x1={padL}
                    y1={toY(clickedPrice)}
                    x2={w - padR}
                    y2={toY(clickedPrice)}
                    stroke="#D4AF37"
                    strokeWidth="1.6"
                    strokeDasharray="4 3"
                  />
                  <text
                    x={padL + 6}
                    y={toY(clickedPrice) - 5}
                    fill="#D4AF37"
                    fontSize="11"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    Selected: ${formatPrice(clickedPrice)}
                  </text>
                </g>
              )}
            </svg>

            <form onSubmit={handleSubmit} className="mt-4 space-y-4">
              {currentDrill.kind === 'price_level' && (
                <div className="text-xs text-slate-400">
                  {clickedPrice !== null
                    ? `Marked level: $${formatPrice(clickedPrice)}`
                    : 'Click on the chart above to mark your selected price level.'}
                </div>
              )}

              {currentDrill.kind === 'position_size' && (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    Share Quantity
                  </label>
                  <input
                    type="number"
                    step="1"
                    required
                    value={sharesInput}
                    onChange={(e) => setSharesInput(e.target.value)}
                    placeholder="Enter calculated share count"
                    className="w-56 rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 font-mono text-sm text-slate-100 outline-none focus:border-[#D4AF37]"
                  />
                </div>
              )}

              {currentDrill.kind === 'multiple_choice' && currentDrill.options && (
                <div className="space-y-2">
                  {currentDrill.options.map((opt, idx) => (
                    <label
                      key={idx}
                      className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-slate-800 bg-[#070A10] px-3.5 py-2.5 text-xs text-slate-200 hover:border-slate-700"
                    >
                      <input
                        type="radio"
                        name="drill-mc"
                        checked={mcChoice === idx}
                        onChange={() => setMcChoice(idx)}
                        className="accent-[#D4AF37]"
                      />
                      <span>{opt}</span>
                    </label>
                  ))}
                </div>
              )}

              {resultBanner && (
                <div
                  className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                    resultBanner.passed
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                      : 'border-red-500/35 bg-red-500/10 text-red-200'
                  }`}
                >
                  <div className="font-semibold">
                    {resultBanner.passed ? 'Drill Passed' : 'Needs Calibration'} · Score{' '}
                    {resultBanner.score}/100
                    {resultBanner.xpAwarded > 0 && ` (+${resultBanner.xpAwarded} XP)`}
                  </div>
                  <div className="mt-0.5">{resultBanner.feedback}</div>
                </div>
              )}

              <div className="flex items-center gap-3">
                <InteractiveButton
                  type="submit"
                  tone="gold"
                  className="rounded-lg bg-[#D4AF37] px-4 py-2 text-xs font-semibold text-[#05070B] hover:bg-[#e0be4e]"
                >
                  Evaluate Submission
                </InteractiveButton>
                {resultBanner && (
                  <button
                    type="button"
                    onClick={() => {
                      setClickedPrice(null);
                      setSharesInput('');
                      setMcChoice(null);
                      setResultBanner(null);
                    }}
                    className="text-xs text-slate-400 hover:text-white"
                  >
                    Retry Drill
                  </button>
                )}
              </div>
            </form>
          </InteractiveSurface>
        </div>
      </div>
    </div>
  );
};
