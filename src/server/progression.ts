import { appendAuditLog } from './store.ts';
import type { DatabaseState } from './types.ts';

export function getIsoWeekKey(date = new Date()): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function recordLoginActivity(draft: DatabaseState, userId: string): void {
  const profile = draft.profiles.find((p) => p.userId === userId);
  if (!profile) return;

  const today = new Date().toISOString().slice(0, 10);
  const loginDays = new Set(profile.loginDays ?? []);
  const isNewDay = !loginDays.has(today);
  loginDays.add(today);
  profile.loginDays = Array.from(loginDays).sort().slice(-120);

  if (profile.lastActivityDate !== today) {
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    if (profile.lastActivityDate === yesterday) {
      profile.learningStreakDays += 1;
    } else if ((profile.streakFreezeAvailable ?? 0) > 0 && profile.lastActivityDate) {
      // Auto-consume 1 streak freeze if user missed exactly 1 day
      const twoDaysAgo = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
      if (profile.lastActivityDate === twoDaysAgo) {
        profile.streakFreezeAvailable = Math.max(0, (profile.streakFreezeAvailable ?? 0) - 1);
        profile.learningStreakDays += 1;
      } else {
        profile.learningStreakDays = 1;
      }
    } else {
      profile.learningStreakDays = 1;
    }
    profile.lastActivityDate = today;

    if (isNewDay && profile.learningStreakDays > 1) {
      const bonus = draft.xpRules?.loginStreakBonusXp ?? 20;
      grantXp(
        draft,
        userId,
        bonus,
        'streak',
        `${profile.learningStreakDays}-day study & desk streak bonus`
      );
    }
  }
}

export function grantXp(
  draft: DatabaseState,
  userId: string,
  amount: number,
  source: string,
  note: string
): { leveledUp: boolean; newLevel: number } {
  const profile = draft.profiles.find((p) => p.userId === userId);
  if (!profile || amount <= 0) {
    return { leveledUp: false, newLevel: profile?.level ?? 1 };
  }

  profile.xp += amount;
  let leveledUp = false;

  while (profile.xp >= profile.xpToNext) {
    profile.xp -= profile.xpToNext;
    profile.level += 1;
    profile.xpToNext = Math.round(profile.xpToNext * 1.25);
    leveledUp = true;
  }

  const today = new Date().toISOString().slice(0, 10);
  const loginDays = new Set(profile.loginDays ?? []);
  loginDays.add(today);
  profile.loginDays = Array.from(loginDays).sort().slice(-120);

  if (profile.lastActivityDate !== today) {
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    profile.learningStreakDays =
      profile.lastActivityDate === yesterday ? profile.learningStreakDays + 1 : 1;
    profile.lastActivityDate = today;
  }

  draft.xpTransactions.unshift({
    id: `xp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    userId,
    amount,
    source,
    note,
    createdAt: new Date().toISOString(),
  });

  if (leveledUp) {
    draft.notifications.unshift({
      id: `not-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      userId,
      title: `Level ${profile.level} Achieved`,
      body: `Consistent discipline elevated your desk rank to Level ${profile.level}.`,
      read: false,
      createdAt: new Date().toISOString(),
    });
  }

  return { leveledUp, newLevel: profile.level };
}

export function computeUserAchievementMetrics(
  draft: DatabaseState,
  userId: string
): Record<string, number> {
  const user = draft.users.find((u) => u.id === userId);
  const profile = draft.profiles.find((p) => p.userId === userId);
  const account = draft.accounts.find((a) => a.userId === userId);

  const lessonsCompleted = draft.lessonProgress.filter(
    (lp) => lp.userId === userId && lp.completed
  ).length;
  const timedChallengesPassed = draft.timedChallenges.filter(
    (tc) => tc.userId === userId && tc.passed
  ).length;
  const drillsPassed = new Set(
    draft.drillAttempts
      .filter((da) => da.userId === userId && da.passed)
      .map((da) => da.drillId)
  ).size;
  const journalEntries = draft.journalEntries.filter(
    (je) => je.userId === userId
  ).length;

  const filledOrders = draft.orders.filter(
    (o) => o.userId === userId && o.status === 'filled'
  ).length;
  const slProtectedOrders = draft.orders.filter(
    (o) =>
      o.userId === userId && o.status === 'filled' && o.stopLoss !== undefined
  ).length;

  const closedPositions = draft.positions.filter(
    (p) => p.userId === userId && p.status === 'closed'
  );
  const winningClosed = closedPositions.filter(
    (p) => (p.realizedPnl ?? 0) > 0
  ).length;
  const losingClosed = closedPositions.filter(
    (p) => (p.realizedPnl ?? 0) < 0
  ).length;

  const maxPositionR = closedPositions.reduce(
    (best, p) => Math.max(best, p.rMultiple ?? 0),
    0
  );
  const maxJournalR = draft.journalEntries
    .filter((je) => je.userId === userId && typeof je.outcomeR === 'number')
    .reduce((best, je) => Math.max(best, je.outcomeR ?? 0), 0);
  const maxR = Math.max(maxPositionR, maxJournalR);

  const winRate =
    closedPositions.length > 0
      ? (winningClosed / closedPositions.length) * 100
      : 0;
  const consistencyQualified =
    closedPositions.length >= 4 && winRate >= 50 ? 1 : 0;

  // Max drawdown across closed equity sequence
  let peak = account?.initialBalance ?? 10000;
  let running = peak;
  let maxDdPct = 0;
  for (const pos of [...closedPositions].reverse()) {
    running += pos.realizedPnl ?? 0;
    peak = Math.max(peak, running);
    const dd = peak > 0 ? ((peak - running) / peak) * 100 : 0;
    maxDdPct = Math.max(maxDdPct, dd);
  }
  const drawdownDefenderQualified =
    slProtectedOrders >= 10 && closedPositions.length >= 10 && maxDdPct < 8
      ? 1
      : 0;

  const backtestsRun = draft.backtests.filter((b) => b.userId === userId).length;
  const watchlistItemsCount = draft.watchlists
    .filter((w) => w.userId === userId)
    .reduce((sum, w) => sum + w.items.length, 0);

  const communityPosts = draft.posts.filter(
    (p) => p.userId === userId && !p.hidden
  ).length;
  const communityComments = draft.comments.filter(
    (c) => c.userId === userId && !c.hidden
  ).length;
  const helpfulLikesReceived = draft.posts
    .filter((p) => p.userId === userId)
    .reduce((acc, p) => acc + p.likesUserIds.length, 0);
  const chatMessagesSent = draft.globalChatMessages.filter(
    (m) => m.userId === userId && !m.deleted
  ).length;

  return {
    account_created: user ? 1 : 0,
    email_verified: user?.emailVerified ? 1 : 0,
    watchlist_items_count: watchlistItemsCount,
    distinct_login_days: profile?.loginDays?.length ?? 1,
    streak_days: profile?.learningStreakDays ?? 1,
    filled_orders: filledOrders,
    winning_closed_trades: winningClosed,
    losing_closed_trades: losingClosed,
    closed_trades: closedPositions.length,
    sl_protected_orders: slProtectedOrders,
    risk_protected_trade: slProtectedOrders,
    max_r_multiple_x10: Math.round(maxR * 10),
    consistency_qualified: consistencyQualified,
    drawdown_defender_qualified: drawdownDefenderQualified,
    lessons_completed: lessonsCompleted,
    first_lesson: lessonsCompleted,
    drills_passed: drillsPassed,
    first_drill: drillsPassed,
    timed_challenges: timedChallengesPassed,
    journal_entries: journalEntries,
    journal_author: journalEntries,
    backtests_run: backtestsRun,
    backtest_researcher: backtestsRun,
    level_3: profile?.level ?? 1,
    community_posts: communityPosts,
    community_contributions: communityComments + helpfulLikesReceived,
    chat_messages_sent: chatMessagesSent,
  };
}

export function syncProgressionMetrics(draft: DatabaseState, userId: string): string[] {
  const metricValues = computeUserAchievementMetrics(draft, userId);

  for (const mission of draft.missions) {
    const val = metricValues[mission.metricKey] ?? 0;
    const existing = draft.userMissions.find(
      (um) => um.userId === userId && um.missionId === mission.id
    );
    if (existing) {
      existing.progress = Math.min(mission.target, val);
    } else {
      draft.userMissions.push({
        userId,
        missionId: mission.id,
        progress: Math.min(mission.target, val),
        claimed: false,
      });
    }
  }

  const newlyUnlocked: string[] = [];
  for (const ach of draft.achievements) {
    const existing = draft.userAchievements.find(
      (ua) => ua.userId === userId && ua.achievementId === ach.id
    );
    const val = metricValues[ach.metricKey] ?? 0;
    if (existing) {
      existing.progress = Math.min(ach.target, val);
      continue;
    }

    if (val >= ach.target) {
      draft.userAchievements.push({
        userId,
        achievementId: ach.id,
        progress: ach.target,
        unlockedAt: new Date().toISOString(),
      });
      grantXp(draft, userId, ach.xpReward, 'achievement', `Unlocked: ${ach.title}`);
      draft.notifications.unshift({
        id: `not-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        userId,
        title: `Achievement Unlocked: ${ach.title}`,
        body: `${ach.rarity} (${ach.tier}) · +${ach.xpReward} XP awarded`,
        read: false,
        createdAt: new Date().toISOString(),
      });
      appendAuditLog(draft, {
        userId,
        action: 'achievement_unlocked',
        resource: 'achievements',
        details: `${ach.title} [${ach.rarity}] (+${ach.xpReward} XP)`,
      });
      newlyUnlocked.push(ach.title);
    }
  }

  return newlyUnlocked;
}

export function getPeriodChallengeMetrics(
  draft: DatabaseState,
  userId: string
): { daily: Record<string, number>; weekly: Record<string, number>; dailyKey: string; weeklyKey: string } {
  const now = new Date();
  const dailyKey = now.toISOString().slice(0, 10);
  const weeklyKey = getIsoWeekKey(now);

  const dayStartMs = Date.parse(`${dailyKey}T00:00:00.000Z`);
  const d = new Date(now);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() - (day - 1));
  d.setUTCHours(0, 0, 0, 0);
  const weekStartMs = d.getTime();

  const countSince = (sinceMs: number) => ({
    lessons_completed: draft.lessonProgress.filter(
      (lp) => lp.userId === userId && lp.completed && lp.completedAt && Date.parse(lp.completedAt) >= sinceMs
    ).length,
    drills_passed:
      draft.drillAttempts.filter(
        (da) => da.userId === userId && da.passed && Date.parse(da.createdAt) >= sinceMs
      ).length +
      draft.timedChallenges.filter(
        (tc) => tc.userId === userId && tc.passed && tc.completedAt && Date.parse(tc.completedAt) >= sinceMs
      ).length,
    journal_entries: draft.journalEntries.filter(
      (j) => j.userId === userId && Date.parse(j.createdAt) >= sinceMs
    ).length,
    sl_protected_orders: draft.orders.filter(
      (o) =>
        o.userId === userId &&
        o.status === 'filled' &&
        o.stopLoss !== undefined &&
        Date.parse(o.createdAt) >= sinceMs
    ).length,
    timed_challenges: draft.timedChallenges.filter(
      (tc) => tc.userId === userId && tc.passed && tc.completedAt && Date.parse(tc.completedAt) >= sinceMs
    ).length,
  });

  return {
    dailyKey,
    weeklyKey,
    daily: countSince(dayStartMs),
    weekly: countSince(weekStartMs),
  };
}
