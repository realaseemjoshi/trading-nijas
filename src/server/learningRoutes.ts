import { Router } from 'express';
import { getMarketCandles } from './marketAdapter.ts';
import {
  getPeriodChallengeMetrics,
  grantXp,
  syncProgressionMetrics,
} from './progression.ts';
import { AuthenticatedRequest, requireAuth, validateSafeUrl } from './security.ts';
import { appendAuditLog, readState, updateState } from './store.ts';
import { calculateCommission } from './tradingEngine.ts';
import type {
  BacktestTrade,
  CandlePoint,
  DatabaseState,
  JournalEmotion,
  JournalEntry,
  OrderSide,
  Timeframe,
  TradingSessionName,
} from './types.ts';

function computeEma(values: number[], period: number): number[] {
  const k = 2 / (period + 1);
  const out: number[] = [];
  let prev = values[0] ?? 0;
  for (let i = 0; i < values.length; i++) {
    if (i === 0) {
      out.push(values[0]);
      prev = values[0];
    } else {
      const next = values[i] * k + prev * (1 - k);
      out.push(next);
      prev = next;
    }
  }
  return out;
}

function computeRsi(closes: number[], period = 14): number[] {
  const rsi = new Array<number>(closes.length).fill(50);
  if (closes.length <= period) return rsi;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  rsi[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    rsi[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return rsi;
}

export function runCausalBacktest(params: {
  candles: CandlePoint[];
  stopLossPct: number;
  takeProfitPct: number;
  riskPerTradePct: number;
  initialCapital?: number;
}) {
  const { candles, stopLossPct, takeProfitPct, riskPerTradePct } = params;
  const initialCapital = params.initialCapital ?? 10000;
  const closes = candles.map((c) => c.close);
  const emaFast = computeEma(closes, 9);
  const emaSlow = computeEma(closes, 21);
  const rsi = computeRsi(closes, 14);

  let capital = initialCapital;
  let peakCapital = initialCapital;
  let maxDrawdownPct = 0;

  const trades: BacktestTrade[] = [];
  const equityCurve: { step: string; equity: number }[] = [
    { step: candles[0]?.time ?? 'Start', equity: initialCapital },
  ];

  let openPosition: {
    entryIdx: number;
    entryTime: string;
    entryPrice: number;
    qty: number;
    stopPrice: number;
    targetPrice: number;
    entryFee: number;
  } | null = null;

  for (let i = 21; i < candles.length - 1; i++) {
    const bar = candles[i];

    if (openPosition) {
      let exitPrice: number | null = null;
      let exitReason: BacktestTrade['exitReason'] = 'signal_exit';

      if (bar.low <= openPosition.stopPrice) {
        exitPrice = openPosition.stopPrice;
        exitReason = 'stop_loss';
      } else if (bar.high >= openPosition.targetPrice) {
        exitPrice = openPosition.targetPrice;
        exitReason = 'take_profit';
      } else if (emaFast[i] < emaSlow[i] && i > openPosition.entryIdx + 1) {
        exitPrice = candles[i + 1].open;
        exitReason = 'signal_exit';
      }

      if (exitPrice !== null) {
        const exitFee = calculateCommission(exitPrice * openPosition.qty);
        const gross = (exitPrice - openPosition.entryPrice) * openPosition.qty;
        const netPnl = Number((gross - openPosition.entryFee - exitFee).toFixed(2));
        const riskPerShare = openPosition.entryPrice - openPosition.stopPrice;
        const rMultiple =
          riskPerShare > 0
            ? Number(((exitPrice - openPosition.entryPrice) / riskPerShare).toFixed(2))
            : 0;

        capital = Number((capital + netPnl).toFixed(2));
        peakCapital = Math.max(peakCapital, capital);
        const dd = ((peakCapital - capital) / peakCapital) * 100;
        maxDrawdownPct = Math.max(maxDrawdownPct, dd);

        trades.push({
          entryTime: openPosition.entryTime,
          exitTime: bar.time,
          side: 'buy',
          entryPrice: openPosition.entryPrice,
          exitPrice: Number(exitPrice.toFixed(4)),
          pnl: netPnl,
          rMultiple,
          fee: Number((openPosition.entryFee + exitFee).toFixed(2)),
          exitReason,
        });
        equityCurve.push({ step: bar.time, equity: capital });
        openPosition = null;
        continue;
      }
    }

    if (
      !openPosition &&
      emaFast[i - 1] <= emaSlow[i - 1] &&
      emaFast[i] > emaSlow[i] &&
      rsi[i] < 72
    ) {
      const nextOpen = candles[i + 1].open;
      const stopPrice = nextOpen * (1 - stopLossPct / 100);
      const targetPrice = nextOpen * (1 + takeProfitPct / 100);
      const riskBudget = capital * (riskPerTradePct / 100);
      const riskPerUnit = Math.max(nextOpen * 0.002, nextOpen - stopPrice);
      const maxAffordableUnits = (capital * 0.8) / nextOpen;
      const qty = Number(
        Math.min(maxAffordableUnits, riskBudget / riskPerUnit).toFixed(3)
      );

      if (qty > 0) {
        const entryFee = calculateCommission(nextOpen * qty);
        openPosition = {
          entryIdx: i + 1,
          entryTime: candles[i + 1].time,
          entryPrice: nextOpen,
          qty,
          stopPrice,
          targetPrice,
          entryFee,
        };
      }
    }
  }

  const winning = trades.filter((t) => t.pnl > 0);
  const losing = trades.filter((t) => t.pnl <= 0);
  const grossWin = winning.reduce((a, t) => a + t.pnl, 0);
  const grossLoss = Math.abs(losing.reduce((a, t) => a + t.pnl, 0));
  const totalTrades = trades.length;
  const winRate =
    totalTrades > 0 ? Number(((winning.length / totalTrades) * 100).toFixed(1)) : 0;
  const profitFactor =
    grossLoss > 0
      ? Number((grossWin / grossLoss).toFixed(2))
      : grossWin > 0
        ? 99
        : 0;
  const netReturnPct = Number(
    (((capital - initialCapital) / initialCapital) * 100).toFixed(2)
  );
  const averageR =
    totalTrades > 0
      ? Number((trades.reduce((a, t) => a + t.rMultiple, 0) / totalTrades).toFixed(2))
      : 0;
  const expectancy =
    totalTrades > 0
      ? Number((trades.reduce((a, t) => a + t.pnl, 0) / totalTrades).toFixed(2))
      : 0;

  return {
    initialCapital,
    finalCapital: capital,
    totalTrades,
    winningTrades: winning.length,
    losingTrades: losing.length,
    winRate,
    profitFactor,
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    netReturnPct,
    averageR,
    expectancy,
    equityCurve,
    trades,
  };
}

function buildAcademyStagesSummary(state: DatabaseState, userId: string) {
  const completedIds = new Set(
    state.lessonProgress
      .filter((p) => p.userId === userId && p.completed)
      .map((p) => p.lessonId)
  );
  const sortedCourses = [...state.courses].sort((a, b) => a.sortOrder - b.sortOrder);

  let previousStageCompleted = true;
  return sortedCourses.map((stage) => {
    const stageLessons = state.lessons
      .filter((l) => l.courseId === stage.id)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const completedCount = stageLessons.filter((l) => completedIds.has(l.id)).length;
    const totalCount = stageLessons.length;
    const unlocked = stage.sortOrder === 1 || previousStageCompleted;
    const stageDone = totalCount > 0 && completedCount === totalCount;
    previousStageCompleted = stageDone;

    return {
      ...stage,
      unlocked,
      completedCount,
      totalCount,
      completionPct: totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0,
      completed: stageDone,
    };
  });
}

function computeJournalAnalytics(entries: JournalEntry[]) {
  const totalEntries = entries.length;
  const tradesReviewed = entries.filter((e) => Boolean(e.tradeId || e.positionId)).length;
  const withR = entries.filter((e) => typeof e.outcomeR === 'number' && Number.isFinite(e.outcomeR));
  const avgR =
    withR.length > 0
      ? Number((withR.reduce((s, e) => s + (e.outcomeR ?? 0), 0) / withR.length).toFixed(2))
      : null;

  const winningR = withR.filter((e) => (e.outcomeR ?? 0) > 0);
  const losingR = withR.filter((e) => (e.outcomeR ?? 0) < 0);
  const avgWinningR =
    winningR.length > 0
      ? Number((winningR.reduce((s, e) => s + (e.outcomeR ?? 0), 0) / winningR.length).toFixed(2))
      : null;
  const avgLosingR =
    losingR.length > 0
      ? Number((losingR.reduce((s, e) => s + (e.outcomeR ?? 0), 0) / losingR.length).toFixed(2))
      : null;

  const planTracked = entries.filter((e) => typeof e.followedPlan === 'boolean');
  const ruleAdherencePct =
    planTracked.length > 0
      ? Math.round((planTracked.filter((e) => e.followedPlan).length / planTracked.length) * 100)
      : null;

  const groupAgg = (keyFn: (e: JournalEntry) => string) => {
    const map = new Map<
      string,
      { label: string; count: number; rSum: number; rCount: number; wins: number }
    >();
    for (const e of entries) {
      const label = keyFn(e);
      if (!label) continue;
      const cur = map.get(label) ?? { label, count: 0, rSum: 0, rCount: 0, wins: 0 };
      cur.count += 1;
      if (typeof e.outcomeR === 'number' && Number.isFinite(e.outcomeR)) {
        cur.rSum += e.outcomeR;
        cur.rCount += 1;
        if (e.outcomeR > 0) cur.wins += 1;
      }
      map.set(label, cur);
    }
    return Array.from(map.values())
      .map((item) => ({
        label: item.label,
        count: item.count,
        avgR: item.rCount > 0 ? Number((item.rSum / item.rCount).toFixed(2)) : null,
        winRate: item.rCount > 0 ? Math.round((item.wins / item.rCount) * 100) : null,
      }))
      .sort((a, b) => b.count - a.count);
  };

  const bySetup = groupAgg((e) => e.setup.trim());
  const byInstrument = groupAgg((e) => e.symbol);
  const bySession = groupAgg((e) => e.session || 'Unspecified');
  const byEmotion = groupAgg((e) => e.emotion);

  const mistakeCounts = new Map<string, number>();
  for (const e of entries) {
    const m = e.mistakes.trim();
    if (!m || m.toLowerCase() === 'none') continue;
    mistakeCounts.set(m, (mistakeCounts.get(m) ?? 0) + 1);
  }
  const topMistakes = Array.from(mistakeCounts.entries())
    .map(([mistake, count]) => ({ mistake, count }))
    .sort((a, b) => b.count - a.count);

  return {
    totalEntries,
    tradesReviewed,
    averageR: avgR,
    avgWinningR,
    avgLosingR,
    ruleAdherencePct,
    mostCommonSetup: bySetup[0]?.label ?? null,
    mostCommonMistake: topMistakes[0]?.mistake ?? null,
    bySetup: bySetup.slice(0, 8),
    byInstrument: byInstrument.slice(0, 8),
    bySession: bySession.slice(0, 6),
    byEmotion,
    topMistakes: topMistakes.slice(0, 6),
    descriptiveNote:
      'Emotion and session breakdowns show historical counts and observed average R only; sample correlation does not imply causation.',
  };
}

export function createLearningRouter(): Router {
  const router = Router();

  // --- Academy Base + Gamified Hub ---
  router.get('/academy', requireAuth, async (req: AuthenticatedRequest, res) => {
    const state = await readState();
    const userId = req.authUser!.id;
    const progress = state.lessonProgress.filter((p) => p.userId === userId);
    res.json({
      courses: state.courses,
      lessons: state.lessons,
      progress,
    });
  });

  router.get('/academy/overview', requireAuth, async (req: AuthenticatedRequest, res) => {
    const userId = req.authUser!.id;
    const state = await updateState((draft) => {
      syncProgressionMetrics(draft, userId);
      return draft;
    });

    const profile = state.profiles.find((p) => p.userId === userId)!;
    const progress = state.lessonProgress.filter((p) => p.userId === userId);
    const stages = buildAcademyStagesSummary(state, userId);

    const totalLessons = state.lessons.length;
    const completedLessons = progress.filter((p) => p.completed).length;
    const overallCompletionPct =
      totalLessons > 0 ? Math.round((completedLessons / totalLessons) * 100) : 0;

    const unlockedStageIds = new Set(stages.filter((s) => s.unlocked).map((s) => s.id));
    const completedSet = new Set(
      progress.filter((p) => p.completed).map((p) => p.lessonId)
    );
    const continueLesson =
      state.lessons
        .filter((l) => unlockedStageIds.has(l.courseId) && !completedSet.has(l.id))
        .sort((a, b) => a.sortOrder - b.sortOrder)[0] ?? state.lessons[0];

    const period = getPeriodChallengeMetrics(state, userId);
    const challenges = state.academyChallenges.map((c) => {
      const pKey = c.cadence === 'daily' ? period.dailyKey : period.weeklyKey;
      const val =
        c.cadence === 'daily'
          ? period.daily[c.metricKey] ?? 0
          : period.weekly[c.metricKey] ?? 0;
      const claimed = state.challengeClaims.some(
        (cl) =>
          cl.userId === userId && cl.challengeId === c.id && cl.periodKey === pKey
      );
      return {
        ...c,
        periodKey: pKey,
        progress: Math.min(c.target, val),
        claimed,
      };
    });

    const userAch = state.userAchievements.filter((ua) => ua.userId === userId);
    const recentAchievements = userAch
      .sort((a, b) => Date.parse(b.unlockedAt) - Date.parse(a.unlockedAt))
      .slice(0, 4)
      .map((ua) => {
        const def = state.achievements.find((a) => a.id === ua.achievementId)!;
        return { ...def, unlockedAt: ua.unlockedAt };
      })
      .filter(Boolean);

    const unlockedIds = new Set(userAch.map((u) => u.achievementId));
    const upcomingAchievements = state.achievements
      .filter((a) => !unlockedIds.has(a.id))
      .slice(0, 4);

    const activeMission = state.missions
      .map((m) => {
        const um = state.userMissions.find(
          (u) => u.userId === userId && u.missionId === m.id
        );
        return {
          ...m,
          progress: um?.progress ?? 0,
          claimed: um?.claimed ?? false,
        };
      })
      .find((m) => !m.claimed);

    const learningLeaderboard = state.users
      .filter((u) => u.status === 'active')
      .map((u) => {
        const p = state.profiles.find((prof) => prof.userId === u.id)!;
        const done = state.lessonProgress.filter(
          (lp) => lp.userId === u.id && lp.completed
        ).length;
        const totalXp = p.xp + (p.level - 1) * 250;
        const isSelf = u.id === userId;
        return {
          handle: p.privacyPublicLeaderboard || isSelf ? p.handle : `Desk-${u.id.slice(-4)}`,
          level: p.level,
          totalXp,
          lessonsDone: done,
          streakDays: p.learningStreakDays,
          isSelf,
        };
      })
      .sort((a, b) => b.totalXp - a.totalXp || b.lessonsDone - a.lessonsDone)
      .slice(0, 10);

    res.json({
      profile,
      xpRules: state.xpRules,
      overallCompletionPct,
      completedLessons,
      totalLessons,
      continueLessonId: continueLesson?.id ?? null,
      stages,
      lessons: state.lessons,
      progress,
      challenges,
      activeMission: activeMission ?? null,
      recentAchievements,
      upcomingAchievements,
      learningLeaderboard,
    });
  });

  // Start Timed Academy Knowledge Challenge
  router.post(
    '/academy/timed-challenge/start',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const lessonId = String(req.body?.lessonId ?? '').trim();
      const userId = req.authUser!.id;

      const session = await updateState((draft) => {
        const lesson = draft.lessons.find((l) => l.id === lessonId);
        if (!lesson) return null;
        const durationSeconds = lesson.timedSeconds ?? 60;
        const now = Date.now();
        const item = {
          id: `tch-${now}-${Math.random().toString(36).slice(2, 6)}`,
          userId,
          lessonId,
          startedAt: new Date(now).toISOString(),
          expiresAt: new Date(now + durationSeconds * 1000).toISOString(),
          durationSeconds,
        };
        draft.timedChallenges.unshift(item);
        return item;
      });

      if (!session) return res.status(404).json({ error: 'Lesson not found.' });
      res.status(201).json({ challenge: session });
    }
  );

  // Submit Timed Challenge (Server verifies clock deadline & grades answers)
  router.post(
    '/academy/timed-challenge/submit',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const challengeId = String(req.body?.challengeId ?? '').trim();
      const answers = Array.isArray(req.body?.answers) ? req.body.answers : [];
      const userId = req.authUser!.id;

      const result = await updateState((draft) => {
        const session = draft.timedChallenges.find(
          (tc) => tc.id === challengeId && tc.userId === userId
        );
        if (!session) return { error: 'Challenge session not found.', status: 404 };
        if (session.completedAt) {
          return { error: 'Timed challenge already submitted.', status: 400 };
        }
        const lesson = draft.lessons.find((l) => l.id === session.lessonId);
        if (!lesson) return { error: 'Lesson not found.', status: 404 };

        const nowMs = Date.now();
        const expired = nowMs > Date.parse(session.expiresAt);
        const elapsedSec = Math.max(
          1,
          Math.round((nowMs - Date.parse(session.startedAt)) / 1000)
        );

        let correct = 0;
        lesson.quiz.forEach((q, idx) => {
          if (Number(answers[idx]) === q.correctIndex) correct += 1;
        });
        const score =
          lesson.quiz.length > 0
            ? Math.round((correct / lesson.quiz.length) * 100)
            : 100;
        const passed = !expired && score >= 70;

        session.completedAt = new Date(nowMs).toISOString();
        session.score = score;
        session.passed = passed;

        const alreadyTimed = draft.lessonProgress.find(
          (p) => p.userId === userId && p.lessonId === lesson.id
        )?.timedChallengePassed;

        let lp = draft.lessonProgress.find(
          (p) => p.userId === userId && p.lessonId === lesson.id
        );
        if (!lp) {
          lp = {
            userId,
            lessonId: lesson.id,
            completed: passed,
            bookmarked: false,
            notes: '',
            quizScore: score,
            timedChallengePassed: passed,
            timedChallengeBestSec: passed ? elapsedSec : undefined,
            completedAt: passed ? session.completedAt : undefined,
          };
          draft.lessonProgress.push(lp);
        } else {
          lp.quizScore = Math.max(lp.quizScore ?? 0, score);
          if (passed) {
            lp.completed = true;
            lp.completedAt = lp.completedAt || session.completedAt;
            lp.timedChallengePassed = true;
            lp.timedChallengeBestSec =
              lp.timedChallengeBestSec !== undefined
                ? Math.min(lp.timedChallengeBestSec, elapsedSec)
                : elapsedSec;
          }
        }

        let xpAwarded = 0;
        if (passed && !alreadyTimed) {
          xpAwarded = draft.xpRules?.timedChallengeXp ?? 110;
          grantXp(
            draft,
            userId,
            xpAwarded,
            'timed_challenge',
            `Passed timed challenge (${elapsedSec}s): ${lesson.title}`
          );
        }

        const unlocked = syncProgressionMetrics(draft, userId);
        return {
          passed,
          expired,
          elapsedSec,
          score,
          xpAwarded,
          unlockedAchievements: unlocked,
        };
      });

      if ('error' in result) {
        return res.status(result.status ?? 400).json({ error: result.error });
      }
      res.json(result);
    }
  );

  // Claim Daily / Weekly Academy Challenge Reward
  router.post(
    '/academy/challenges/:id/claim',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const challengeId = String(req.params.id);
      const userId = req.authUser!.id;

      const outcome = await updateState((draft) => {
        const ch = draft.academyChallenges.find((c) => c.id === challengeId);
        if (!ch) return { error: 'Challenge not found.', status: 404 };

        const period = getPeriodChallengeMetrics(draft, userId);
        const periodKey = ch.cadence === 'daily' ? period.dailyKey : period.weeklyKey;
        const val =
          ch.cadence === 'daily'
            ? period.daily[ch.metricKey] ?? 0
            : period.weekly[ch.metricKey] ?? 0;

        if (val < ch.target) {
          return { error: 'Challenge target not met yet.', status: 400 };
        }
        const already = draft.challengeClaims.some(
          (cl) =>
            cl.userId === userId &&
            cl.challengeId === ch.id &&
            cl.periodKey === periodKey
        );
        if (already) {
          return { error: 'Reward already claimed for this period.', status: 409 };
        }

        draft.challengeClaims.unshift({
          userId,
          challengeId: ch.id,
          periodKey,
          claimedAt: new Date().toISOString(),
        });

        const xpAmount =
          ch.cadence === 'daily'
            ? draft.xpRules?.dailyChallengeXp ?? ch.xpReward
            : draft.xpRules?.weeklyChallengeXp ?? ch.xpReward;
        const lvl = grantXp(
          draft,
          userId,
          xpAmount,
          ch.cadence === 'daily' ? 'daily_challenge' : 'weekly_challenge',
          `Completed ${ch.cadence} challenge: ${ch.title}`
        );
        const unlocked = syncProgressionMetrics(draft, userId);
        return {
          xpAwarded: xpAmount,
          leveledUp: lvl.leveledUp,
          unlockedAchievements: unlocked,
        };
      });

      if ('error' in outcome) {
        return res.status(outcome.status ?? 400).json({ error: outcome.error });
      }
      res.json(outcome);
    }
  );

  router.post(
    '/academy/lessons/:id/complete',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const lessonId = String(req.params.id);
      const answers = Array.isArray(req.body?.answers) ? req.body.answers : [];

      const result = await updateState((draft) => {
        const lesson = draft.lessons.find((l) => l.id === lessonId);
        if (!lesson) return { error: 'Lesson not found.', status: 404 };

        let correctCount = 0;
        lesson.quiz.forEach((q, idx) => {
          if (Number(answers[idx]) === q.correctIndex) {
            correctCount += 1;
          }
        });

        const quizScore =
          lesson.quiz.length > 0
            ? Math.round((correctCount / lesson.quiz.length) * 100)
            : 100;
        const passed = quizScore >= 70;

        let lp = draft.lessonProgress.find(
          (p) => p.userId === req.authUser!.id && p.lessonId === lessonId
        );
        const alreadyCompleted = Boolean(lp?.completed);

        if (!lp) {
          lp = {
            userId: req.authUser!.id,
            lessonId,
            completed: passed,
            bookmarked: false,
            notes: '',
            quizScore,
            completedAt: passed ? new Date().toISOString() : undefined,
          };
          draft.lessonProgress.push(lp);
        } else {
          lp.quizScore = Math.max(lp.quizScore ?? 0, quizScore);
          if (passed && !lp.completed) {
            lp.completed = true;
            lp.completedAt = new Date().toISOString();
          }
        }

        let xpAwarded = 0;
        if (passed && !alreadyCompleted) {
          xpAwarded = lesson.xpReward || draft.xpRules?.lessonCompletionXp || 75;
          grantXp(
            draft,
            req.authUser!.id,
            xpAwarded,
            'academy',
            `Completed lesson: ${lesson.title}`
          );
        }

        const unlocked = syncProgressionMetrics(draft, req.authUser!.id);
        return {
          progress: lp,
          passed,
          quizScore,
          xpAwarded,
          unlockedAchievements: unlocked,
        };
      });

      if ('error' in result) {
        return res.status(result.status ?? 400).json({ error: result.error });
      }
      res.json(result);
    }
  );

  router.patch(
    '/academy/lessons/:id/notes',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const lessonId = String(req.params.id);
      const notes = String(req.body?.notes ?? '').slice(0, 4000);
      const bookmarked = req.body?.bookmarked;

      const updated = await updateState((draft) => {
        const lesson = draft.lessons.find((l) => l.id === lessonId);
        if (!lesson) return null;

        let lp = draft.lessonProgress.find(
          (p) => p.userId === req.authUser!.id && p.lessonId === lessonId
        );
        if (!lp) {
          lp = {
            userId: req.authUser!.id,
            lessonId,
            completed: false,
            bookmarked: Boolean(bookmarked),
            notes,
          };
          draft.lessonProgress.push(lp);
        } else {
          lp.notes = notes;
          if (typeof bookmarked === 'boolean') lp.bookmarked = bookmarked;
        }
        return lp;
      });

      if (!updated) return res.status(404).json({ error: 'Lesson not found.' });
      res.json({ progress: updated });
    }
  );

  // --- Interactive Chart Drills ---
  router.get('/drills', requireAuth, async (req: AuthenticatedRequest, res) => {
    const state = await readState();
    const attempts = state.drillAttempts.filter(
      (a) => a.userId === req.authUser!.id
    );
    res.json({
      drills: state.drills,
      attempts,
    });
  });

  router.post(
    '/drills/:id/attempt',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const drillId = String(req.params.id);
      const answerRaw = req.body?.answer;

      const result = await updateState((draft) => {
        const drill = draft.drills.find((d) => d.id === drillId);
        if (!drill) return { error: 'Drill not found.', status: 404 };

        let passed = false;
        let score = 0;
        let feedback = '';

        if (drill.kind === 'price_level' && drill.targetPrice !== undefined) {
          const submittedPrice = Number(answerRaw);
          if (!Number.isFinite(submittedPrice) || submittedPrice <= 0) {
            return { error: 'Click a valid price level on the chart.', status: 400 };
          }
          const diffPct =
            (Math.abs(submittedPrice - drill.targetPrice) / drill.targetPrice) * 100;
          const tolerance = drill.tolerancePct ?? 1.8;
          passed = diffPct <= tolerance;
          score = passed
            ? Math.max(70, Math.round(100 - diffPct * 15))
            : Math.max(0, Math.round(60 - diffPct * 10));
          feedback = passed
            ? `Accurate level at $${submittedPrice.toFixed(2)} (target $${drill.targetPrice.toFixed(2)}, ${diffPct.toFixed(2)}% variance).`
            : `Submitted $${submittedPrice.toFixed(2)} is ${diffPct.toFixed(2)}% away from the structural zone near $${drill.targetPrice.toFixed(2)}.`;
        } else if (
          drill.kind === 'position_size' &&
          drill.expectedShares !== undefined
        ) {
          const shares = Number(answerRaw);
          if (!Number.isFinite(shares) || shares <= 0) {
            return { error: 'Enter a valid positive share quantity.', status: 400 };
          }
          passed = Math.abs(shares - drill.expectedShares) <= 1;
          score = passed ? 100 : 25;
          feedback = passed
            ? `Correct: ${drill.expectedShares} shares caps dollar risk strictly at ${drill.riskPct}% ($${((drill.accountSize ?? 10000) * ((drill.riskPct ?? 1) / 100)).toFixed(0)}).`
            : `Submitted ${shares} shares. Divide dollar risk ($${((drill.accountSize ?? 10000) * ((drill.riskPct ?? 1) / 100)).toFixed(0)}) by the $${drill.stopDistance} stop distance = ${drill.expectedShares} shares.`;
        } else if (
          drill.kind === 'multiple_choice' &&
          drill.correctOptionIndex !== undefined
        ) {
          const choice = Number(answerRaw);
          passed = choice === drill.correctOptionIndex;
          score = passed ? 100 : 0;
          feedback = passed
            ? 'Correct structural evaluation.'
            : `Review the hint: ${drill.hint}`;
        }

        const alreadyPassed = draft.drillAttempts.some(
          (a) => a.userId === req.authUser!.id && a.drillId === drillId && a.passed
        );

        const attempt = {
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          userId: req.authUser!.id,
          drillId,
          passed,
          score,
          submittedAnswer: String(answerRaw),
          feedback,
          createdAt: new Date().toISOString(),
        };
        draft.drillAttempts.unshift(attempt);

        let xpAwarded = 0;
        if (passed && !alreadyPassed) {
          xpAwarded = drill.xpReward || draft.xpRules?.chartDrillXp || 100;
          grantXp(
            draft,
            req.authUser!.id,
            xpAwarded,
            'drill',
            `Passed chart drill: ${drill.title}`
          );
        }

        const unlocked = syncProgressionMetrics(draft, req.authUser!.id);
        return { attempt, xpAwarded, unlockedAchievements: unlocked };
      });

      if ('error' in result) {
        return res.status(result.status ?? 400).json({ error: result.error });
      }
      res.json(result);
    }
  );

  // --- Strategy Lab ---
  router.get('/strategies', requireAuth, async (req: AuthenticatedRequest, res) => {
    const state = await readState();
    res.json({
      strategies: state.strategies.filter((s) => s.userId === req.authUser!.id),
    });
  });

  router.post('/strategies', requireAuth, async (req: AuthenticatedRequest, res) => {
    const name = String(req.body?.name ?? '').trim();
    const description = String(req.body?.description ?? '').trim();
    const timeframe = (req.body?.timeframe as Timeframe) || '15M';
    const entryRules = String(req.body?.entryRules ?? '').trim();
    const exitRules = String(req.body?.exitRules ?? '').trim();
    const stopLossPct = Number(req.body?.stopLossPct ?? 1.2);
    const takeProfitPct = Number(req.body?.takeProfitPct ?? 2.4);
    const riskPerTradePct = Number(req.body?.riskPerTradePct ?? 1.0);
    const instruments = Array.isArray(req.body?.instruments)
      ? req.body.instruments.map(String).slice(0, 6)
      : ['NVDA'];
    const indicators = Array.isArray(req.body?.indicators)
      ? req.body.indicators.map(String).slice(0, 6)
      : ['EMA 20', 'RSI 14'];

    if (name.length < 2 || name.length > 64) {
      return res.status(400).json({ error: 'Strategy name must be 2–64 characters.' });
    }
    if (
      !Number.isFinite(stopLossPct) ||
      stopLossPct <= 0.1 ||
      !Number.isFinite(takeProfitPct) ||
      takeProfitPct <= 0.1 ||
      !Number.isFinite(riskPerTradePct) ||
      riskPerTradePct <= 0.1 ||
      riskPerTradePct > 5
    ) {
      return res.status(400).json({ error: 'Invalid stop-loss, take-profit, or risk parameters.' });
    }

    const strategy = await updateState((draft) => {
      const nowIso = new Date().toISOString();
      const item = {
        id: `str-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        userId: req.authUser!.id,
        name,
        description: description || 'Custom quantitative execution rule set.',
        instruments,
        timeframe,
        indicators,
        entryRules: entryRules || 'EMA 9/21 bullish crossover with RSI < 72.',
        exitRules: exitRules || 'Exit at target R:R or EMA reversal cross.',
        stopLossPct,
        takeProfitPct,
        riskPerTradePct,
        version: 1,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      draft.strategies.unshift(item);
      return item;
    });

    res.status(201).json({ strategy });
  });

  router.delete(
    '/strategies/:id',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const id = String(req.params.id);
      await updateState((draft) => {
        draft.strategies = draft.strategies.filter(
          (s) => !(s.id === id && s.userId === req.authUser!.id)
        );
      });
      res.json({ ok: true });
    }
  );

  // --- Backtesting ---
  router.get('/backtests', requireAuth, async (req: AuthenticatedRequest, res) => {
    const state = await readState();
    res.json({
      backtests: state.backtests.filter((b) => b.userId === req.authUser!.id),
    });
  });

  router.post('/backtests', requireAuth, async (req: AuthenticatedRequest, res) => {
    const strategyId = String(req.body?.strategyId ?? '');
    const symbol = String(req.body?.symbol ?? 'BTC-USD');
    const tfRaw = String(req.body?.timeframe ?? '15M').toUpperCase();
    const timeframe: Timeframe =
      tfRaw === '1H' || tfRaw === '4H' || tfRaw === '1D' ? tfRaw : '15M';

    const candleResult = await getMarketCandles(symbol, timeframe);
    if (!candleResult.candles || candleResult.candles.length < 30) {
      return res.status(400).json({
        error:
          candleResult.error ||
          `Historical market data is currently unavailable for ${symbol} (${candleResult.feedStatus}). Run backtests on active pairs such as BTC-USD, ETH-USD, or SOL-USD, or configure equity provider keys.`,
      });
    }

    const outcome = await updateState((draft) => {
      const strategy = draft.strategies.find(
        (s) => s.id === strategyId && s.userId === req.authUser!.id
      );
      if (!strategy) return { error: 'Strategy not found.', status: 404 };

      const instrument = draft.instruments.find((i) => i.symbol === symbol);
      if (!instrument) return { error: 'Instrument not found.', status: 404 };

      const metrics = runCausalBacktest({
        candles: candleResult.candles,
        stopLossPct: strategy.stopLossPct,
        takeProfitPct: strategy.takeProfitPct,
        riskPerTradePct: strategy.riskPerTradePct,
        initialCapital: 10000,
      });

      const backtest = {
        id: `bt-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        userId: req.authUser!.id,
        strategyId: strategy.id,
        strategyName: strategy.name,
        symbol,
        timeframe,
        dataSourceLabel: `${candleResult.providerName} (${candleResult.feedTier} · Causal Non-Lookahead)`,
        ...metrics,
        createdAt: new Date().toISOString(),
      };

      draft.backtests.unshift(backtest);
      const unlocked = syncProgressionMetrics(draft, req.authUser!.id);
      appendAuditLog(draft, {
        userId: req.authUser!.id,
        action: 'backtest_executed',
        resource: 'backtests',
        details: `${strategy.name} on ${symbol} (${timeframe}): ${metrics.totalTrades} trades`,
      });

      return { backtest, unlockedAchievements: unlocked };
    });

    if ('error' in outcome) {
      return res.status(outcome.status ?? 400).json({ error: outcome.error });
    }
    res.status(201).json(outcome);
  });

  // --- Redesigned Trading Journal ---
  router.get('/journal', requireAuth, async (req: AuthenticatedRequest, res) => {
    const state = await readState();
    const userId = req.authUser!.id;
    const q = String(req.query.q || '').trim().toLowerCase();
    const emotion = String(req.query.emotion || 'All');
    const setup = String(req.query.setup || 'All');
    const symbolFilter = String(req.query.symbol || 'All');
    const from = req.query.from ? Date.parse(String(req.query.from)) : null;
    const to = req.query.to ? Date.parse(String(req.query.to)) : null;

    const allUserEntries = state.journalEntries.filter((j) => j.userId === userId);
    const filtered = allUserEntries.filter((e) => {
      if (emotion !== 'All' && e.emotion !== emotion) return false;
      if (setup !== 'All' && e.setup !== setup) return false;
      if (symbolFilter !== 'All' && e.symbol !== symbolFilter) return false;
      const ts = Date.parse(e.entryDate || e.createdAt);
      if (from && Number.isFinite(from) && ts < from) return false;
      if (to && Number.isFinite(to) && ts > to + 86400_000) return false;
      if (q) {
        const hay = `${e.symbol} ${e.setup} ${e.reasoning} ${e.mistakes} ${e.lessonsLearned}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    res.json({
      entries: filtered,
      analytics: computeJournalAnalytics(allUserEntries),
    });
  });

  router.get('/journal/analytics', requireAuth, async (req: AuthenticatedRequest, res) => {
    const state = await readState();
    const entries = state.journalEntries.filter((j) => j.userId === req.authUser!.id);
    res.json({ analytics: computeJournalAnalytics(entries) });
  });

  router.get(
    '/journal/unreviewed-trades',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const state = await readState();
      const userId = req.authUser!.id;
      const reviewedIds = new Set(
        state.journalEntries
          .filter((j) => j.userId === userId)
          .flatMap((j) => [j.tradeId, j.positionId].filter(Boolean) as string[])
      );

      const unreviewed = state.positions
        .filter(
          (p) =>
            p.userId === userId &&
            p.status === 'closed' &&
            !reviewedIds.has(p.id)
        )
        .map((p) => ({
          positionId: p.id,
          symbol: p.symbol,
          direction: p.side,
          qty: p.qty,
          entryPrice: p.entryPrice,
          exitPrice: p.exitPrice,
          realizedPnl: p.realizedPnl ?? 0,
          rMultiple: p.rMultiple,
          openedAt: p.openedAt,
          closedAt: p.closedAt,
        }));

      res.json({ unreviewedTrades: unreviewed });
    }
  );

  router.get('/journal/export', requireAuth, async (req: AuthenticatedRequest, res) => {
    const state = await readState();
    const entries = state.journalEntries.filter((j) => j.userId === req.authUser!.id);
    const format = req.query.format === 'csv' ? 'csv' : 'json';

    if (format === 'csv') {
      const escape = (v: unknown) =>
        `"${String(v ?? '').replace(/"/g, '""')}"`;
      const headers = [
        'Date',
        'Symbol',
        'Direction',
        'Setup',
        'Emotion',
        'ExecutionQuality',
        'FollowedPlan',
        'OutcomeR',
        'RealizedPnl',
        'Reasoning',
        'Mistakes',
        'LessonsLearned',
      ];
      const rows = entries.map((e) =>
        [
          e.entryDate || e.createdAt,
          e.symbol,
          e.direction || '',
          e.setup,
          e.emotion,
          e.executionQuality ?? '',
          e.followedPlan ?? '',
          e.outcomeR ?? '',
          e.realizedPnl ?? '',
          e.reasoning,
          e.mistakes,
          e.lessonsLearned,
        ]
          .map(escape)
          .join(',')
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="keepline-journal.csv"');
      return res.send([headers.join(','), ...rows].join('\n'));
    }

    res.json({ entries });
  });

  router.post('/journal', requireAuth, async (req: AuthenticatedRequest, res) => {
    const symbol = String(req.body?.symbol ?? '').trim();
    const setup = String(req.body?.setup ?? '').trim();
    const reasoning = String(
      req.body?.reasoning || req.body?.entryReasoning || ''
    ).trim();
    const emotion = (req.body?.emotion || 'Calm') as JournalEmotion;
    const mistakes = String(req.body?.mistakes ?? '').trim();
    const lessonsLearned = String(req.body?.lessonsLearned ?? '').trim();
    const tradeId = req.body?.tradeId ? String(req.body.tradeId) : undefined;
    const positionId = req.body?.positionId ? String(req.body.positionId) : undefined;
    const direction =
      req.body?.direction === 'buy' || req.body?.direction === 'sell'
        ? (req.body.direction as OrderSide)
        : undefined;
    const session = req.body?.session as TradingSessionName | undefined;
    const entryDate = req.body?.entryDate ? String(req.body.entryDate) : undefined;
    const exitDate = req.body?.exitDate ? String(req.body.exitDate) : undefined;
    const marketConditions = req.body?.marketConditions
      ? String(req.body.marketConditions).slice(0, 400)
      : undefined;
    const entryReasoning = req.body?.entryReasoning
      ? String(req.body.entryReasoning).slice(0, 1200)
      : undefined;
    const stopLossReasoning = req.body?.stopLossReasoning
      ? String(req.body.stopLossReasoning).slice(0, 800)
      : undefined;
    const exitReasoning = req.body?.exitReasoning
      ? String(req.body.exitReasoning).slice(0, 800)
      : undefined;
    const executionQuality =
      req.body?.executionQuality !== undefined && req.body?.executionQuality !== ''
        ? Math.min(5, Math.max(1, Math.round(Number(req.body.executionQuality))))
        : undefined;
    const followedPlan =
      typeof req.body?.followedPlan === 'boolean' ? req.body.followedPlan : undefined;
    const outcomeR =
      req.body?.outcomeR !== undefined && req.body?.outcomeR !== ''
        ? Number(req.body.outcomeR)
        : undefined;
    const realizedPnl =
      req.body?.realizedPnl !== undefined && req.body?.realizedPnl !== ''
        ? Number(req.body.realizedPnl)
        : undefined;
    const rawScreenshot = req.body?.screenshotUrl
      ? String(req.body.screenshotUrl)
      : undefined;
    const safeUrl = validateSafeUrl(rawScreenshot);

    if (rawScreenshot && !safeUrl) {
      return res
        .status(400)
        .json({ error: 'Screenshot URL must be a valid https:// URL.' });
    }
    if (!symbol || setup.length < 2 || reasoning.length < 5) {
      return res
        .status(400)
        .json({ error: 'Symbol, setup tag, and trade reasoning are required.' });
    }

    const result = await updateState((draft) => {
      const nowIso = new Date().toISOString();
      const linkedPos = positionId
        ? draft.positions.find((p) => p.id === positionId && p.userId === req.authUser!.id)
        : undefined;

      const entry: JournalEntry = {
        id: `jrn-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        userId: req.authUser!.id,
        tradeId,
        positionId,
        symbol,
        direction: direction ?? linkedPos?.side,
        entryDate: entryDate ?? linkedPos?.openedAt ?? nowIso,
        exitDate: exitDate ?? linkedPos?.closedAt,
        session,
        setup: setup.slice(0, 48),
        marketConditions,
        reasoning: reasoning.slice(0, 2000),
        entryReasoning,
        stopLossReasoning,
        exitReasoning,
        emotion,
        executionQuality,
        followedPlan,
        mistakes: mistakes.slice(0, 1000),
        lessonsLearned: lessonsLearned.slice(0, 1000),
        screenshotUrl: safeUrl,
        outcomeR: Number.isFinite(outcomeR) ? outcomeR : linkedPos?.rMultiple,
        realizedPnl: Number.isFinite(realizedPnl)
          ? realizedPnl
          : linkedPos?.realizedPnl,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      draft.journalEntries.unshift(entry);
      const xpAmount = draft.xpRules?.journalReflectionXp ?? 40;
      grantXp(
        draft,
        req.authUser!.id,
        xpAmount,
        'journal',
        `Logged trade reflection: ${symbol} (${setup})`
      );
      const unlocked = syncProgressionMetrics(draft, req.authUser!.id);
      return { entry, xpAwarded: xpAmount, unlockedAchievements: unlocked };
    });

    res.status(201).json(result);
  });

  router.patch('/journal/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    const rawScreenshot = req.body?.screenshotUrl
      ? String(req.body.screenshotUrl)
      : undefined;
    const safeUrl = validateSafeUrl(rawScreenshot);
    if (rawScreenshot && !safeUrl) {
      return res.status(400).json({ error: 'Screenshot URL must be https://' });
    }

    const updated = await updateState((draft) => {
      const entry = draft.journalEntries.find(
        (j) => j.id === id && j.userId === req.authUser!.id
      );
      if (!entry) return null;

      if (req.body?.setup !== undefined) entry.setup = String(req.body.setup).trim().slice(0, 48);
      if (req.body?.reasoning !== undefined)
        entry.reasoning = String(req.body.reasoning).trim().slice(0, 2000);
      if (req.body?.entryReasoning !== undefined)
        entry.entryReasoning = String(req.body.entryReasoning).slice(0, 1200);
      if (req.body?.stopLossReasoning !== undefined)
        entry.stopLossReasoning = String(req.body.stopLossReasoning).slice(0, 800);
      if (req.body?.exitReasoning !== undefined)
        entry.exitReasoning = String(req.body.exitReasoning).slice(0, 800);
      if (req.body?.marketConditions !== undefined)
        entry.marketConditions = String(req.body.marketConditions).slice(0, 400);
      if (req.body?.emotion !== undefined) entry.emotion = req.body.emotion;
      if (req.body?.session !== undefined) entry.session = req.body.session;
      if (req.body?.mistakes !== undefined)
        entry.mistakes = String(req.body.mistakes).slice(0, 1000);
      if (req.body?.lessonsLearned !== undefined)
        entry.lessonsLearned = String(req.body.lessonsLearned).slice(0, 1000);
      if (req.body?.executionQuality !== undefined)
        entry.executionQuality = Math.min(
          5,
          Math.max(1, Math.round(Number(req.body.executionQuality)))
        );
      if (typeof req.body?.followedPlan === 'boolean')
        entry.followedPlan = req.body.followedPlan;
      if (req.body?.outcomeR !== undefined && req.body?.outcomeR !== '') {
        const val = Number(req.body.outcomeR);
        if (Number.isFinite(val)) entry.outcomeR = val;
      }
      if (safeUrl !== undefined) entry.screenshotUrl = safeUrl;
      entry.updatedAt = new Date().toISOString();
      syncProgressionMetrics(draft, req.authUser!.id);
      return entry;
    });

    if (!updated) return res.status(404).json({ error: 'Journal entry not found.' });
    res.json({ entry: updated });
  });

  router.delete(
    '/journal/:id',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const id = String(req.params.id);
      await updateState((draft) => {
        draft.journalEntries = draft.journalEntries.filter(
          (j) => !(j.id === id && j.userId === req.authUser!.id)
        );
      });
      res.json({ ok: true });
    }
  );

  return router;
}
