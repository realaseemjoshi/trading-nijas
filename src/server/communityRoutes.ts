import { Router } from 'express';
import {
  computeUserAchievementMetrics,
  grantXp,
  syncProgressionMetrics,
} from './progression.ts';
import { broadcastWsEvent, getOnlinePresenceSummary } from './realtimeHub.ts';
import {
  AuthenticatedRequest,
  requireAuth,
  requireRole,
} from './security.ts';
import { appendAuditLog, readState, updateState } from './store.ts';
import { computePortfolioSnapshot } from './tradingEngine.ts';

// Server-side in-memory rate-limit & flood guard for global live chat
const chatRateBuckets = new Map<string, number[]>();
const lastChatByUser = new Map<string, { body: string; ts: number }>();

export async function createPersistedChatMessage(params: {
  userId: string;
  body: string;
  replyToId?: string;
}): Promise<
  | { error: string; status: number }
  | { message: any; unlockedAchievements: string[] }
> {
  const cleanBody = String(params.body || '').trim();
  if (cleanBody.length < 1 || cleanBody.length > 500) {
    return { error: 'Chat message must be 1–500 characters.', status: 400 };
  }

  const nowMs = Date.now();
  const history = (chatRateBuckets.get(params.userId) ?? []).filter(
    (t) => nowMs - t < 10_000
  );
  if (history.length >= 5) {
    return {
      error: 'Slow down—maximum 5 messages every 10 seconds.',
      status: 429,
    };
  }

  const lastMsg = lastChatByUser.get(params.userId);
  if (
    lastMsg &&
    lastMsg.body.toLowerCase() === cleanBody.toLowerCase() &&
    nowMs - lastMsg.ts < 20_000
  ) {
    return { error: 'Duplicate spam message blocked.', status: 429 };
  }

  history.push(nowMs);
  chatRateBuckets.set(params.userId, history);
  lastChatByUser.set(params.userId, { body: cleanBody, ts: nowMs });

  const outcome = await updateState((draft) => {
    const user = draft.users.find((u) => u.id === params.userId);
    const profile = draft.profiles.find((p) => p.userId === params.userId);
    if (!user || !profile) {
      return { error: 'Account not found.', status: 404 };
    }
    if (user.status === 'suspended') {
      return { error: 'Suspended accounts cannot post in chat.', status: 403 };
    }
    if (user.mutedUntil && Date.parse(user.mutedUntil) > Date.now()) {
      return {
        error: `You are muted until ${new Date(user.mutedUntil).toLocaleString()}.`,
        status: 403,
      };
    }

    const msg = {
      id: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      userId: user.id,
      authorHandle: profile.handle,
      authorName: profile.displayName,
      authorLevel: profile.level,
      authorRole: user.role,
      body: cleanBody,
      replyToId: params.replyToId || undefined,
      reactions: {},
      deleted: false,
      createdAt: new Date().toISOString(),
    };

    draft.globalChatMessages.push(msg);
    if (draft.globalChatMessages.length > 500) {
      draft.globalChatMessages = draft.globalChatMessages.slice(-500);
    }

    const unlocked = syncProgressionMetrics(draft, user.id);
    return { message: msg, unlockedAchievements: unlocked };
  });

  if (!('error' in outcome)) {
    broadcastWsEvent(
      {
        type: 'chat:message',
        message: outcome.message,
      },
      { requireAuth: true }
    );
  }
  return outcome;
}

export function createCommunityRouter(): Router {
  const router = Router();

  // --- Missions, 29 Achievements, XP History ---
  router.get('/progression', requireAuth, async (req: AuthenticatedRequest, res) => {
    const userId = req.authUser!.id;
    const state = await updateState((draft) => {
      syncProgressionMetrics(draft, userId);
      return draft;
    });

    const userMissions = state.userMissions.filter((m) => m.userId === userId);
    const userAchievements = state.userAchievements.filter(
      (a) => a.userId === userId
    );
    const metrics = computeUserAchievementMetrics(state, userId);
    const xpHistory = state.xpTransactions
      .filter((x) => x.userId === userId)
      .slice(0, 60);

    res.json({
      missions: state.missions.map((m) => {
        const um = userMissions.find((u) => u.missionId === m.id);
        return {
          ...m,
          progress: um?.progress ?? 0,
          claimed: um?.claimed ?? false,
          claimedAt: um?.claimedAt,
        };
      }),
      achievements: state.achievements.map((a) => {
        const ua = userAchievements.find((u) => u.achievementId === a.id);
        const liveVal = Math.min(a.target, metrics[a.metricKey] ?? 0);
        return {
          ...a,
          progress: ua ? a.target : liveVal,
          unlocked: Boolean(ua),
          unlockedAt: ua?.unlockedAt,
        };
      }),
      xpHistory,
    });
  });

  router.post(
    '/progression/missions/:id/claim',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const missionId = String(req.params.id);
      const userId = req.authUser!.id;

      const outcome = await updateState((draft) => {
        const mission = draft.missions.find((m) => m.id === missionId);
        if (!mission) return { error: 'Mission not found.', status: 404 };

        syncProgressionMetrics(draft, userId);
        const um = draft.userMissions.find(
          (u) => u.userId === userId && u.missionId === missionId
        );
        if (!um || um.progress < mission.target) {
          return { error: 'Mission requirements are not met yet.', status: 400 };
        }
        if (um.claimed) {
          return { error: 'Mission reward already claimed.', status: 400 };
        }

        um.claimed = true;
        um.claimedAt = new Date().toISOString();
        const lvlResult = grantXp(
          draft,
          userId,
          mission.xpReward,
          'mission',
          `Mission completed: ${mission.title}`
        );
        const unlocked = syncProgressionMetrics(draft, userId);
        const profile = draft.profiles.find((p) => p.userId === userId);

        return {
          xpAwarded: mission.xpReward,
          leveledUp: lvlResult.leveledUp,
          profile,
          unlockedAchievements: unlocked,
        };
      });

      if ('error' in outcome) {
        return res.status(outcome.status ?? 400).json({ error: outcome.error });
      }
      res.json(outcome);
    }
  );

  // --- Live Real P&L Community Leaderboard (Strictly Closed Simulated Trades) ---
  router.get('/leaderboards', requireAuth, async (req: AuthenticatedRequest, res) => {
    const category = String(req.query.category || 'risk_adjusted');
    const period = String(req.query.period || 'all');

    const now = new Date();
    let periodStartMs = 0;
    if (period === 'today') {
      periodStartMs = Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`);
    } else if (period === 'week') {
      periodStartMs = now.getTime() - 7 * 24 * 60 * 60 * 1000;
    } else if (period === 'month') {
      periodStartMs = now.getTime() - 30 * 24 * 60 * 60 * 1000;
    }

    const [rawState, liveInstruments] = await Promise.all([
      readState(),
      import('./marketService.ts').then((m) => m.getInstrumentsWithLiveState()),
    ]);
    const liveMap = new Map(liveInstruments.map((i) => [i.symbol, i]));
    const state = {
      ...rawState,
      instruments: rawState.instruments.map((inst) => {
        const live = liveMap.get(inst.symbol);
        return live ? { ...live, candles: inst.candles } : inst;
      }),
    };

    const rows = state.users
      .filter((u) => u.status === 'active')
      .map((u) => {
        const profile = state.profiles.find((p) => p.userId === u.id)!;
        const account = state.accounts.find((a) => a.userId === u.id)!;
        const snap = computePortfolioSnapshot(state, u.id);

        const allClosed = state.positions.filter(
          (p) => p.userId === u.id && p.status === 'closed'
        );
        const periodClosed = allClosed.filter((p) => {
          const ts = p.closedAt ? Date.parse(p.closedAt) : 0;
          return ts >= periodStartMs;
        });

        const realizedPnl = Number(
          periodClosed.reduce((sum, p) => sum + (p.realizedPnl ?? 0), 0).toFixed(2)
        );
        const returnPct = Number(
          ((realizedPnl / Math.max(1, account.initialBalance)) * 100).toFixed(2)
        );
        const wins = periodClosed.filter((p) => (p.realizedPnl ?? 0) > 0).length;
        const winRate =
          periodClosed.length > 0
            ? Number(((wins / periodClosed.length) * 100).toFixed(1))
            : 0;

        // Period max drawdown across closed trades
        let peak = account.initialBalance;
        let running = peak;
        let maxDrawdownPct = 0;
        for (const p of [...periodClosed].reverse()) {
          running += p.realizedPnl ?? 0;
          peak = Math.max(peak, running);
          const dd = peak > 0 ? ((peak - running) / peak) * 100 : 0;
          maxDrawdownPct = Math.max(maxDrawdownPct, dd);
        }

        const slProtected = state.orders.filter(
          (o) => o.userId === u.id && o.stopLoss !== undefined
        ).length;
        const totalOrders = state.orders.filter((o) => o.userId === u.id).length;
        const lessonsDone = state.lessonProgress.filter(
          (l) => l.userId === u.id && l.completed
        ).length;
        const slDisciplinePct =
          totalOrders > 0 ? Math.round((slProtected / totalOrders) * 100) : 0;

        const disqualifiedReset = Boolean(account.disqualifiedFromLeaderboard);
        const eligibleTrading = periodClosed.length >= 1 && !disqualifiedReset;
        const riskAdjustedScore = Number(
          (
            returnPct * 0.6 +
            winRate * 0.15 +
            slDisciplinePct * 0.25 -
            maxDrawdownPct * 0.2
          ).toFixed(2)
        );
        const consistencyScore = Number(
          (winRate * 0.5 + slDisciplinePct * 0.5).toFixed(1)
        );

        const isSelf = u.id === req.authUser!.id;
        return {
          userId: isSelf ? u.id : undefined,
          isSelf,
          optedOut: !profile.privacyPublicLeaderboard,
          handle: profile.handle,
          displayName: profile.displayName,
          level: profile.level,
          xp: profile.xp + (profile.level - 1) * 250,
          tradesCount: periodClosed.length,
          winRate,
          realizedPnl,
          unrealizedPnl: isSelf ? snap.unrealizedPnl : undefined,
          returnPct,
          maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
          slDisciplinePct,
          lessonsDone,
          riskAdjustedScore,
          consistencyScore,
          eligibleTrading,
          disqualifiedReset,
        };
      })
      .filter((r) => !r.optedOut || r.isSelf);

    const sorted =
      category === 'learning'
        ? [...rows].sort((a, b) => b.xp - a.xp || b.lessonsDone - a.lessonsDone)
        : category === 'profit'
          ? rows
              .filter((r) => r.eligibleTrading)
              .sort((a, b) => b.realizedPnl - a.realizedPnl)
          : category === 'return'
            ? rows
                .filter((r) => r.eligibleTrading)
                .sort((a, b) => b.returnPct - a.returnPct)
            : category === 'consistency'
              ? rows
                  .filter((r) => r.eligibleTrading)
                  .sort((a, b) => b.consistencyScore - a.consistencyScore)
              : rows
                  .filter((r) => r.eligibleTrading)
                  .sort((a, b) => b.riskAdjustedScore - a.riskAdjustedScore);

    res.json({
      category,
      period,
      eligibilityNote:
        'Verified closed simulated trades only (unrealized P&L excluded). Accounts that reset after losses are ineligible for profit rankings.',
      entries: sorted.slice(0, 30),
    });
  });

  // --- Community Channels, Search, Sort, Pagination, Threaded Comments, Reactions ---
  router.get('/community', requireAuth, async (req: AuthenticatedRequest, res) => {
    const channelId = req.query.channelId ? String(req.query.channelId) : undefined;
    const q = String(req.query.q || '').trim().toLowerCase();
    const sort = String(req.query.sort || 'recent');
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(50, Math.max(5, Number(req.query.limit || 20)));

    const state = await readState();
    const blockedIds = new Set(
      state.userBlocks
        .filter((b) => b.blockerUserId === req.authUser!.id)
        .map((b) => b.blockedUserId)
    );

    let posts = state.posts
      .filter((p) => !p.hidden && !blockedIds.has(p.userId) && (!channelId || p.channelId === channelId))
      .filter((p) => {
        if (!q) return true;
        return (
          p.title.toLowerCase().includes(q) ||
          p.body.toLowerCase().includes(q) ||
          p.setupTag.toLowerCase().includes(q) ||
          p.authorHandle.toLowerCase().includes(q)
        );
      })
      .map((p) => ({
        ...p,
        reactions: p.reactions ?? {},
        comments: state.comments.filter(
          (c) => c.postId === p.id && !c.hidden && !blockedIds.has(c.userId)
        ),
      }));

    if (sort === 'top') {
      posts = posts.sort(
        (a, b) =>
          (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) ||
          b.likesUserIds.length - a.likesUserIds.length
      );
    } else if (sort === 'discussed') {
      posts = posts.sort(
        (a, b) =>
          (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) ||
          b.comments.length - a.comments.length
      );
    } else {
      posts = posts.sort(
        (a, b) =>
          (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) ||
          Date.parse(b.createdAt) - Date.parse(a.createdAt)
      );
    }

    const total = posts.length;
    const paged = posts.slice((page - 1) * limit, page * limit);

    res.json({
      channels: state.channels,
      posts: paged,
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    });
  });

  router.post('/community/posts', requireAuth, async (req: AuthenticatedRequest, res) => {
    const channelId = String(req.body?.channelId ?? '').trim();
    const title = String(req.body?.title ?? '').trim();
    const body = String(req.body?.body ?? '').trim();
    const setupTag = String(req.body?.setupTag ?? 'Discussion').trim().slice(0, 32);

    if (title.length < 4 || title.length > 120 || body.length < 10 || body.length > 3000) {
      return res.status(400).json({
        error: 'Post title (4–120 chars) and body (10–3000 chars) are required.',
      });
    }

    const created = await updateState((draft) => {
      if (!draft.channels.some((c) => c.id === channelId)) {
        return null;
      }
      const profile = draft.profiles.find((p) => p.userId === req.authUser!.id)!;
      const post = {
        id: `pst-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        channelId,
        userId: req.authUser!.id,
        authorHandle: profile.handle,
        authorLevel: profile.level,
        title,
        body,
        setupTag: setupTag || 'Discussion',
        likesUserIds: [],
        reactions: {},
        pinned: false,
        hidden: false,
        createdAt: new Date().toISOString(),
      };
      draft.posts.unshift(post);
      syncProgressionMetrics(draft, req.authUser!.id);
      return { ...post, comments: [] };
    });

    if (!created) return res.status(404).json({ error: 'Channel not found.' });
    res.status(201).json({ post: created });
  });

  router.post(
    '/community/posts/:id/like',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const postId = String(req.params.id);
      const updated = await updateState((draft) => {
        const post = draft.posts.find((p) => p.id === postId && !p.hidden);
        if (!post) return null;
        const idx = post.likesUserIds.indexOf(req.authUser!.id);
        if (idx === -1) post.likesUserIds.push(req.authUser!.id);
        else post.likesUserIds.splice(idx, 1);
        syncProgressionMetrics(draft, post.userId);
        return post;
      });
      if (!updated) return res.status(404).json({ error: 'Post not found.' });
      res.json({ likesUserIds: updated.likesUserIds });
    }
  );

  router.post(
    '/community/posts/:id/react',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const postId = String(req.params.id);
      const reaction = String(req.body?.reaction || '').trim();
      if (!['helpful', 'insightful', 'disciplined'].includes(reaction)) {
        return res.status(400).json({ error: 'Unsupported reaction.' });
      }
      const updated = await updateState((draft) => {
        const post = draft.posts.find((p) => p.id === postId && !p.hidden);
        if (!post) return null;
        post.reactions = post.reactions ?? {};
        const list = post.reactions[reaction] ?? [];
        const idx = list.indexOf(req.authUser!.id);
        if (idx === -1) list.push(req.authUser!.id);
        else list.splice(idx, 1);
        post.reactions[reaction] = list;
        return post.reactions;
      });
      if (!updated) return res.status(404).json({ error: 'Post not found.' });
      res.json({ reactions: updated });
    }
  );

  router.post(
    '/community/posts/:id/comments',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const postId = String(req.params.id);
      const body = String(req.body?.body ?? '').trim();
      const parentCommentId = req.body?.parentCommentId
        ? String(req.body.parentCommentId)
        : undefined;

      if (body.length < 2 || body.length > 1000) {
        return res
          .status(400)
          .json({ error: 'Comment must be 2–1000 characters.' });
      }

      const comment = await updateState((draft) => {
        const post = draft.posts.find((p) => p.id === postId && !p.hidden);
        if (!post) return null;
        const profile = draft.profiles.find((p) => p.userId === req.authUser!.id)!;
        const item = {
          id: `cmt-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          postId,
          parentCommentId,
          userId: req.authUser!.id,
          authorHandle: profile.handle,
          body,
          hidden: false,
          createdAt: new Date().toISOString(),
        };
        draft.comments.push(item);
        if (post.userId !== req.authUser!.id && !post.userId.startsWith('system')) {
          draft.notifications.unshift({
            id: `not-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            userId: post.userId,
            title: 'New Community Reply',
            body: `@${profile.handle} replied on "${post.title.slice(0, 48)}"`,
            read: false,
            createdAt: new Date().toISOString(),
          });
        }
        syncProgressionMetrics(draft, req.authUser!.id);
        return item;
      });

      if (!comment) return res.status(404).json({ error: 'Post not found.' });
      res.status(201).json({ comment });
    }
  );

  router.post('/community/report', requireAuth, async (req: AuthenticatedRequest, res) => {
    const targetType = req.body?.targetType;
    const targetId = String(req.body?.targetId ?? '');
    const reason = String(req.body?.reason ?? '').trim();
    if (
      !['post', 'comment', 'chat_message', 'user'].includes(targetType) ||
      reason.length < 4
    ) {
      return res.status(400).json({ error: 'Valid target and report reason required.' });
    }

    const report = await updateState((draft) => {
      const item = {
        id: `rep-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        reporterUserId: req.authUser!.id,
        targetType: targetType as 'post' | 'comment' | 'chat_message' | 'user',
        targetId,
        reason: reason.slice(0, 400),
        status: 'open' as const,
        createdAt: new Date().toISOString(),
      };
      draft.reports.unshift(item);
      appendAuditLog(draft, {
        userId: req.authUser!.id,
        action: 'content_reported',
        resource: 'reports',
        details: `Reported ${targetType} ${targetId}: ${reason.slice(0, 80)}`,
      });
      return item;
    });
    res.status(201).json({ report });
  });

  // --- Global Live Chat (Authenticated + Real-time WebSocket + Moderation) ---
  router.get('/chat/messages', requireAuth, async (req: AuthenticatedRequest, res) => {
    const state = await readState();
    const blockedIds = new Set(
      state.userBlocks
        .filter((b) => b.blockerUserId === req.authUser!.id)
        .map((b) => b.blockedUserId)
    );
    const messages = state.globalChatMessages
      .filter((m) => !m.deleted && !blockedIds.has(m.userId))
      .slice(-100);

    res.json({
      messages,
      presence: getOnlinePresenceSummary(),
      blockedUserIds: Array.from(blockedIds),
    });
  });

  router.post('/chat/messages', requireAuth, async (req: AuthenticatedRequest, res) => {
    const body = String(req.body?.body ?? '');
    const replyToId = req.body?.replyToId ? String(req.body.replyToId) : undefined;
    const result = await createPersistedChatMessage({
      userId: req.authUser!.id,
      body,
      replyToId,
    });
    if ('error' in result) {
      return res.status(result.status).json({ error: result.error });
    }
    res.status(201).json(result);
  });

  router.post(
    '/chat/messages/:id/react',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const msgId = String(req.params.id);
      const reaction = String(req.body?.reaction || '').trim();
      if (!['up', 'fire', 'insight'].includes(reaction)) {
        return res.status(400).json({ error: 'Unsupported chat reaction.' });
      }
      const updated = await updateState((draft) => {
        const msg = draft.globalChatMessages.find((m) => m.id === msgId && !m.deleted);
        if (!msg) return null;
        const arr = msg.reactions[reaction] ?? [];
        const idx = arr.indexOf(req.authUser!.id);
        if (idx === -1) arr.push(req.authUser!.id);
        else arr.splice(idx, 1);
        msg.reactions[reaction] = arr;
        return msg;
      });
      if (!updated) return res.status(404).json({ error: 'Message not found.' });
      broadcastWsEvent(
        { type: 'chat:reaction', messageId: updated.id, reactions: updated.reactions },
        { requireAuth: true }
      );
      res.json({ reactions: updated.reactions });
    }
  );

  router.delete(
    '/chat/messages/:id',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const msgId = String(req.params.id);
      const isMod = ['super_admin', 'admin', 'community_moderator', 'moderator'].includes(
        req.authUser!.role
      );
      const outcome = await updateState((draft) => {
        const msg = draft.globalChatMessages.find((m) => m.id === msgId);
        if (!msg) return { error: 'Message not found.', status: 404 };
        if (msg.userId !== req.authUser!.id && !isMod) {
          return { error: 'Not authorized to delete this message.', status: 403 };
        }
        msg.deleted = true;
        msg.deletedBy = req.authUser!.id;
        if (isMod && msg.userId !== req.authUser!.id) {
          draft.chatModerationActions.unshift({
            id: `cmod-${Date.now()}`,
            messageId: msg.id,
            targetUserId: msg.userId,
            moderatorId: req.authUser!.id,
            action: 'delete_message',
            reason: 'Removed by moderator',
            createdAt: new Date().toISOString(),
          });
          appendAuditLog(draft, {
            userId: req.authUser!.id,
            action: 'chat_message_deleted_mod',
            resource: 'globalChatMessages',
            details: `Moderator deleted chat message ${msg.id}`,
          });
        }
        return { ok: true, id: msg.id };
      });
      if ('error' in outcome) {
        return res.status(outcome.status ?? 400).json({ error: outcome.error });
      }
      broadcastWsEvent({ type: 'chat:deleted', messageId: msgId }, { requireAuth: true });
      res.json({ ok: true });
    }
  );

  router.post('/chat/block', requireAuth, async (req: AuthenticatedRequest, res) => {
    const blockedUserId = String(req.body?.userId || '').trim();
    if (!blockedUserId || blockedUserId === req.authUser!.id) {
      return res.status(400).json({ error: 'Valid target user required.' });
    }
    await updateState((draft) => {
      const exists = draft.userBlocks.some(
        (b) => b.blockerUserId === req.authUser!.id && b.blockedUserId === blockedUserId
      );
      if (!exists) {
        draft.userBlocks.push({
          blockerUserId: req.authUser!.id,
          blockedUserId,
          createdAt: new Date().toISOString(),
        });
      }
    });
    res.json({ ok: true });
  });

  router.delete(
    '/chat/block/:userId',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const targetId = String(req.params.userId);
      await updateState((draft) => {
        draft.userBlocks = draft.userBlocks.filter(
          (b) => !(b.blockerUserId === req.authUser!.id && b.blockedUserId === targetId)
        );
      });
      res.json({ ok: true });
    }
  );

  router.post(
    '/admin/chat/mute',
    requireAuth,
    requireRole('super_admin', 'admin', 'community_moderator', 'moderator'),
    async (req: AuthenticatedRequest, res) => {
      const targetUserId = String(req.body?.userId || '').trim();
      const minutes = Math.min(10080, Math.max(0, Number(req.body?.minutes ?? 60)));
      const reason = String(req.body?.reason || 'Chat policy violation').slice(0, 200);

      const updated = await updateState((draft) => {
        const user = draft.users.find((u) => u.id === targetUserId);
        if (!user) return null;
        if (minutes === 0) {
          user.mutedUntil = undefined;
          user.muteReason = undefined;
        } else {
          user.mutedUntil = new Date(Date.now() + minutes * 60_000).toISOString();
          user.muteReason = reason;
        }
        draft.chatModerationActions.unshift({
          id: `cmod-${Date.now()}`,
          targetUserId,
          moderatorId: req.authUser!.id,
          action: minutes === 0 ? 'unmute_user' : 'mute_user',
          reason,
          expiresAt: user.mutedUntil,
          createdAt: new Date().toISOString(),
        });
        appendAuditLog(draft, {
          userId: req.authUser!.id,
          action: minutes === 0 ? 'chat_user_unmuted' : 'chat_user_muted',
          resource: 'users',
          details: `${minutes === 0 ? 'Unmuted' : `Muted ${minutes}m`} user ${user.email}: ${reason}`,
        });
        return { mutedUntil: user.mutedUntil };
      });
      if (!updated) return res.status(404).json({ error: 'User not found.' });
      res.json(updated);
    }
  );

  return router;
}
