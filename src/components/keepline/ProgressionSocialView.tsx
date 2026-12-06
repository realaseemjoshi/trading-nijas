import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Ban,
  CheckCircle2,
  Flame,
  Flag,
  Heart,
  KeyRound,
  Lock,
  MessageCircle,
  Send,
  Shield,
  ThumbsUp,
  Trash2,
  Users,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiRequest, setApiToken, setCsrfToken } from '../../lib/apiClient';
import type {
  AchievementRarity,
  CommunityChannel,
  CommunityComment,
  CommunityPost,
  GlobalChatMessage,
  XPTransaction,
} from '../../server/types';
import { InteractiveButton, InteractiveSurface } from '../particles/InteractiveSurface';
import { useParticles } from '../particles/ParticleSystem';

export interface LiveChatWsEvent {
  seq: number;
  type: string;
  payload: any;
}

// --- 1. Live Real P&L Community Leaderboards ---
export const LeaderboardsView: React.FC<{ leaderboardSignal?: number }> = ({
  leaderboardSignal = 0,
}) => {
  const [category, setCategory] = useState<
    'risk_adjusted' | 'profit' | 'return' | 'consistency' | 'learning'
  >('risk_adjusted');
  const [period, setPeriod] = useState<'today' | 'week' | 'month' | 'all'>('all');
  const [data, setData] = useState<{
    eligibilityNote: string;
    entries: {
      isSelf: boolean;
      handle: string;
      level: number;
      xp: number;
      tradesCount: number;
      winRate: number;
      realizedPnl: number;
      returnPct: number;
      maxDrawdownPct: number;
      slDisciplinePct: number;
      lessonsDone: number;
      riskAdjustedScore: number;
      consistencyScore: number;
      disqualifiedReset: boolean;
    }[];
  } | null>(null);

  useEffect(() => {
    void apiRequest<typeof data>(
      `/api/leaderboards?category=${category}&period=${period}`
    ).then(setData);
  }, [category, period, leaderboardSignal]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/70 pb-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">
            Live Verified Leaderboards
          </h2>
          <p className="text-xs text-slate-400">
            {data?.eligibilityNote ??
              'Closed simulated trades only (unrealized P&L excluded).'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-[#0B1018] p-0.5">
            {(
              [
                { id: 'today', label: 'Today' },
                { id: 'week', label: 'Week' },
                { id: 'month', label: 'Month' },
                { id: 'all', label: 'All-Time' },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPeriod(p.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                  period === p.id
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-800 bg-[#0B1018] p-0.5">
            {[
              { id: 'risk_adjusted' as const, label: 'Risk-Adjusted' },
              { id: 'profit' as const, label: 'Realized Profit' },
              { id: 'return' as const, label: '% Return' },
              { id: 'consistency' as const, label: 'Consistency' },
              { id: 'learning' as const, label: 'Academy XP' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategory(tab.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                  category === tab.id
                    ? 'bg-slate-800 text-[#D4AF37]'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-5">
        {!data || data.entries.length === 0 ? (
          <p className="py-8 text-center text-xs text-slate-500">
            No eligible accounts yet for this period and ranking category. Close at
            least one simulated trade or complete Academy lessons to qualify.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800/70 text-slate-400">
                  <th className="py-2">Rank</th>
                  <th className="py-2">Trader</th>
                  <th className="py-2 text-right">Level</th>
                  <th className="py-2 text-right">Closed</th>
                  <th className="py-2 text-right">Realized P&amp;L</th>
                  <th className="py-2 text-right">Return</th>
                  <th className="py-2 text-right">Max DD</th>
                  <th className="py-2 text-right">Win Rate</th>
                  <th className="py-2 text-right">Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/50">
                {data.entries.map((row, idx) => (
                  <tr
                    key={`${row.handle}-${idx}`}
                    className={row.isSelf ? 'bg-[#D4AF37]/[0.07]' : ''}
                  >
                    <td className="py-2.5 font-mono text-slate-400 tabular-nums">
                      #{idx + 1}
                    </td>
                    <td className="py-2.5 font-medium text-slate-100">
                      {row.handle}{' '}
                      {row.isSelf && (
                        <span className="ml-1 text-[11px] text-[#D4AF37]">(You)</span>
                      )}
                      {row.disqualifiedReset && (
                        <span className="ml-2 text-[10px] text-red-400">
                          Reset Ineligible
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 text-right font-mono tabular-nums">
                      Lv.{row.level}
                    </td>
                    <td className="py-2.5 text-right font-mono tabular-nums">
                      {row.tradesCount}
                    </td>
                    <td
                      className={`py-2.5 text-right font-mono tabular-nums ${
                        row.realizedPnl >= 0 ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {row.realizedPnl >= 0 ? '+' : ''}${row.realizedPnl.toFixed(2)}
                    </td>
                    <td
                      className={`py-2.5 text-right font-mono tabular-nums ${
                        row.returnPct >= 0 ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {row.returnPct >= 0 ? '+' : ''}
                      {row.returnPct}%
                    </td>
                    <td className="py-2.5 text-right font-mono text-slate-300 tabular-nums">
                      {row.maxDrawdownPct}%
                    </td>
                    <td className="py-2.5 text-right font-mono tabular-nums">
                      {row.winRate}%
                    </td>
                    <td className="py-2.5 text-right font-mono font-semibold text-[#D4AF37] tabular-nums">
                      {category === 'learning'
                        ? `${row.xp} XP`
                        : category === 'profit'
                          ? `$${row.realizedPnl.toFixed(2)}`
                          : category === 'return'
                            ? `${row.returnPct}%`
                            : category === 'consistency'
                              ? row.consistencyScore
                              : row.riskAdjustedScore}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

// --- 2. Missions ---
export const MissionsView: React.FC = () => {
  const { refreshMe } = useAuth();
  const { emitLevelUp, emitAchievement } = useParticles();
  const [missions, setMissions] = useState<
    {
      id: string;
      title: string;
      description: string;
      category: string;
      progress: number;
      target: number;
      xpReward: number;
      claimed: boolean;
    }[]
  >([]);

  const load = async () => {
    const res = await apiRequest<{ missions: typeof missions }>('/api/progression');
    setMissions(res.missions);
  };

  useEffect(() => {
    void load();
  }, []);

  const handleClaim = async (id: string, rect: DOMRect) => {
    const res = await apiRequest<{
      leveledUp: boolean;
      unlockedAchievements: string[];
    }>(`/api/progression/missions/${id}/claim`, { method: 'POST' });
    if (res.leveledUp) emitLevelUp(rect);
    if (res.unlockedAchievements.length > 0) emitAchievement(rect);
    await Promise.all([load(), refreshMe()]);
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-800/70 pb-4">
        <h2 className="text-lg font-semibold text-slate-100">
          Discipline &amp; Learning Missions
        </h2>
        <p className="text-xs text-slate-400">
          Progression rewards education, stop-loss protection, backtesting, and
          journaling—never reckless over-trading.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {missions.map((m) => {
          const ready = m.progress >= m.target && !m.claimed;
          const pct = Math.min(1, m.progress / Math.max(1, m.target));
          return (
            <InteractiveSurface
              key={m.id}
              tone={ready ? 'gold' : 'blue'}
              className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-5"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs text-slate-400">
                    {m.category} ·{' '}
                    <span className="font-mono text-[#D4AF37]">+{m.xpReward} XP</span>
                  </div>
                  <h3 className="mt-1 text-base font-semibold text-slate-100">
                    {m.title}
                  </h3>
                </div>
                {m.claimed ? (
                  <span className="inline-flex items-center gap-1 text-xs text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>Claimed</span>
                  </span>
                ) : (
                  <InteractiveButton
                    type="button"
                    tone="gold"
                    disabled={!ready}
                    onClick={(e) =>
                      void handleClaim(
                        m.id,
                        e.currentTarget.getBoundingClientRect()
                      )
                    }
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                      ready
                        ? 'bg-[#D4AF37] text-[#05070B] hover:bg-[#e0be4e]'
                        : 'border border-slate-800 text-slate-500 cursor-not-allowed'
                    }`}
                  >
                    {ready ? 'Claim XP' : 'In Progress'}
                  </InteractiveButton>
                )}
              </div>
              <p className="mt-2 text-xs text-slate-400">{m.description}</p>
              <div className="mt-4">
                <div className="mb-1 flex justify-between font-mono text-[11px] text-slate-400 tabular-nums">
                  <span>Progress</span>
                  <span>
                    {m.progress} / {m.target}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full w-full origin-left rounded-full bg-[#D4AF37] transition-transform duration-500"
                    style={{ transform: `scaleX(${pct})` }}
                  />
                </div>
              </div>
            </InteractiveSurface>
          );
        })}
      </div>
    </div>
  );
};

// --- 3. 29 Backend-Verified Achievements ---
export const AchievementsView: React.FC = () => {
  const { emitAchievement } = useParticles();
  const [rarityFilter, setRarityFilter] = useState<'All' | AchievementRarity>('All');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [achievements, setAchievements] = useState<
    {
      id: string;
      title: string;
      description: string;
      category?: string;
      rarity?: AchievementRarity;
      tier: string;
      xpReward: number;
      target: number;
      progress: number;
      unlocked: boolean;
      unlockedAt?: string;
    }[]
  >([]);

  useEffect(() => {
    void apiRequest<{ achievements: typeof achievements }>('/api/progression').then(
      (res) => setAchievements(res.achievements)
    );
  }, []);

  const categories = useMemo(
    () => [
      'All',
      ...Array.from(new Set(achievements.map((a) => a.category || a.tier))),
    ],
    [achievements]
  );

  const filtered = useMemo(
    () =>
      achievements.filter((a) => {
        const rOk = rarityFilter === 'All' || (a.rarity || 'Common') === rarityFilter;
        const cOk = categoryFilter === 'All' || (a.category || a.tier) === categoryFilter;
        return rOk && cOk;
      }),
    [achievements, rarityFilter, categoryFilter]
  );

  const unlockedCount = achievements.filter((a) => a.unlocked).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/70 pb-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">
            Achievements ({unlockedCount} / {achievements.length} Unlocked)
          </h2>
          <p className="text-xs text-slate-400">
            Every achievement is evaluated server-side from verified trading, Academy, and community milestones.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-lg border border-slate-800 bg-[#0B1018] px-3 py-1.5 text-xs text-slate-200"
          >
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select
            value={rarityFilter}
            onChange={(e) =>
              setRarityFilter(e.target.value as 'All' | AchievementRarity)
            }
            className="rounded-lg border border-slate-800 bg-[#0B1018] px-3 py-1.5 text-xs text-slate-200"
          >
            {['All', 'Common', 'Uncommon', 'Rare', 'Epic', 'Legendary'].map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {filtered.map((a) => {
          const pct = Math.min(1, a.progress / Math.max(1, a.target));
          return (
            <InteractiveSurface
              key={a.id}
              tone={a.unlocked ? 'gold' : 'blue'}
              className={`rounded-xl border p-5 ${
                a.unlocked
                  ? 'border-[#D4AF37]/35 bg-[#0D131E]'
                  : 'border-slate-800/70 bg-[#090D14] opacity-85'
              }`}
            >
              <div className="flex items-start justify-between">
                <span className="text-xs text-slate-400">
                  {a.rarity || a.tier} · {a.category || a.tier} ·{' '}
                  <span className="font-mono text-[#D4AF37]">+{a.xpReward} XP</span>
                </span>
                {a.unlocked ? (
                  <Award className="h-5 w-5 text-[#D4AF37]" />
                ) : (
                  <Lock className="h-4 w-4 text-slate-500" />
                )}
              </div>
              <h3 className="mt-2 text-base font-semibold text-slate-100">
                {a.title}
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                {a.description}
              </p>

              <div className="mt-3">
                <div className="mb-1 flex justify-between font-mono text-[10px] text-slate-400 tabular-nums">
                  <span>Progress</span>
                  <span>
                    {a.progress} / {a.target}
                  </span>
                </div>
                <div className="h-1 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full w-full origin-left rounded-full ${
                      a.unlocked ? 'bg-emerald-400' : 'bg-[#D4AF37]'
                    }`}
                    style={{ transform: `scaleX(${pct})` }}
                  />
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-slate-800/60 pt-3 text-xs">
                {a.unlocked ? (
                  <>
                    <span className="text-emerald-400">
                      Unlocked {new Date(a.unlockedAt!).toLocaleDateString()}
                    </span>
                    <button
                      type="button"
                      onClick={(e) =>
                        emitAchievement(e.currentTarget.getBoundingClientRect())
                      }
                      className="text-[#D4AF37] hover:underline"
                    >
                      Spark Preview
                    </button>
                  </>
                ) : (
                  <span className="text-slate-500">Locked</span>
                )}
              </div>
            </InteractiveSurface>
          );
        })}
      </div>
    </div>
  );
};

// --- 4. Global Live Chat (WebSocket + REST Persistence + Moderation) ---
type ChatOnlineUser = {
  userId: string;
  handle: string;
  displayName: string;
  level: number;
};

export const GlobalChatView: React.FC<{
  wsConnected?: boolean;
  wsAuthenticated?: boolean;
  lastWsEvent?: LiveChatWsEvent | null;
  sendWs?: (payload: unknown) => boolean;
}> = ({ wsConnected = false, wsAuthenticated = false, lastWsEvent, sendWs }) => {
  const { session } = useAuth();
  const [messages, setMessages] = useState<GlobalChatMessage[]>([]);
  const [presence, setPresence] = useState<{
    onlineCount: number;
    onlineUsers: ChatOnlineUser[];
  }>({ onlineCount: 0, onlineUsers: [] });
  const [blockedIds, setBlockedIds] = useState<string[]>([]);
  const [typingHandles, setTypingHandles] = useState<Record<string, number>>({});
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [replyTo, setReplyTo] = useState<GlobalChatMessage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);

  const isMod = Boolean(
    session &&
      ['super_admin', 'admin', 'community_moderator', 'moderator'].includes(
        session.user.role
      )
  );

  const normalizePresence = (p?: {
    onlineCount?: number;
    onlineUsers?: ChatOnlineUser[];
    users?: ChatOnlineUser[];
  }) => {
    const list = Array.isArray(p?.onlineUsers)
      ? p.onlineUsers
      : Array.isArray(p?.users)
        ? p.users
        : [];
    return {
      onlineCount: typeof p?.onlineCount === 'number' ? p.onlineCount : list.length,
      onlineUsers: list,
    };
  };

  const loadMessages = async () => {
    try {
      const res = await apiRequest<{
        messages: GlobalChatMessage[];
        presence?: {
          onlineCount?: number;
          onlineUsers?: ChatOnlineUser[];
          users?: ChatOnlineUser[];
        };
        blockedUserIds?: string[];
      }>('/api/chat/messages');
      setMessages(Array.isArray(res.messages) ? res.messages : []);
      setPresence(normalizePresence(res.presence));
      setBlockedIds(Array.isArray(res.blockedUserIds) ? res.blockedUserIds : []);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Could not load global live chat.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadMessages();
  }, [wsAuthenticated]);

  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      setTypingHandles((prev) => {
        const entries = Object.entries(prev).filter(([, ts]) => now - ts < 4000);
        if (entries.length === Object.keys(prev).length) return prev;
        return Object.fromEntries(entries);
      });
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!lastWsEvent) return;
    const { type, payload } = lastWsEvent;
    if (type === 'chat:message' && payload.message) {
      const m = payload.message as GlobalChatMessage;
      setMessages((prev) =>
        prev.some((x) => x.id === m.id) ? prev : [...prev.slice(-99), m]
      );
    } else if (type === 'chat:presence') {
      setPresence(normalizePresence(payload));
    } else if (type === 'chat:reaction') {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === payload.messageId ? { ...m, reactions: payload.reactions } : m
        )
      );
    } else if (type === 'chat:deleted') {
      setMessages((prev) => prev.filter((m) => m.id !== payload.messageId));
    } else if (
      type === 'chat:typing' &&
      payload.handle &&
      payload.userId !== session?.user.id
    ) {
      setTypingHandles((prev) => {
        const next = { ...prev };
        if (payload.isTyping) next[payload.handle] = Date.now();
        else delete next[payload.handle];
        return next;
      });
    } else if (type === 'chat:error' && payload.error) {
      setError(payload.error);
    }
  }, [lastWsEvent?.seq]);

  const visibleMessages = useMemo(
    () => messages.filter((m) => !blockedIds.includes(m.userId)),
    [messages, blockedIds]
  );

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [visibleMessages.length]);

  const activeTypers = useMemo(() => {
    const now = Date.now();
    return Object.entries(typingHandles)
      .filter(([, ts]) => now - ts < 4000)
      .map(([h]) => h);
  }, [typingHandles]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draft.trim();
    if (!clean || sending) return;
    setError(null);
    setSending(true);
    try {
      const res = await apiRequest<{ message: GlobalChatMessage }>(
        '/api/chat/messages',
        {
          method: 'POST',
          body: { body: clean, replyToId: replyTo?.id },
        }
      );
      setMessages((prev) =>
        prev.some((x) => x.id === res.message.id)
          ? prev
          : [...prev.slice(-99), res.message]
      );
      setDraft('');
      setReplyTo(null);
      sendWs?.({ type: 'chat_typing', isTyping: false });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send message.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      <div className="flex flex-col rounded-xl border border-slate-800/80 bg-[#0B1018] p-5 lg:col-span-9">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/70 pb-3">
          <div className="flex items-center gap-2">
            <MessageCircle className="h-4 w-4 text-[#D4AF37]" />
            <h3 className="text-sm font-semibold text-white">
              Global Live Trader Chat
            </h3>
          </div>
          <span className="font-mono text-[11px] text-emerald-400">
            {presence.onlineCount} online ·{' '}
            {wsConnected && wsAuthenticated
              ? 'Real-Time WS'
              : wsConnected
                ? 'WS Syncing'
                : 'REST Sync'}
          </span>
        </div>

        <div className="mt-3 h-[380px] space-y-2.5 overflow-y-auto pr-1">
          {loading ? (
            <div className="py-16 text-center text-xs text-slate-500">
              Loading live trader channel...
            </div>
          ) : visibleMessages.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-500">
              No live chat messages yet. Start a disciplined market discussion.
            </div>
          ) : (
            visibleMessages.map((m) => {
              const quoted = m.replyToId
                ? messages.find((q) => q.id === m.replyToId)
                : undefined;
              const isAuthor = m.userId === session?.user.id;
              return (
                <div
                  key={m.id}
                  className="rounded-lg border border-slate-800/70 bg-[#070A10] px-3.5 py-2.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-100">
                        @{m.authorHandle}
                      </span>
                      <span className="font-mono text-[10px] text-[#D4AF37]">
                        Lv.{m.authorLevel}
                      </span>
                      {(m.authorRole === 'super_admin' || m.authorRole === 'admin') && (
                        <span className="rounded bg-[#D4AF37]/15 px-1.5 py-0.5 font-mono text-[10px] text-[#D4AF37]">
                          STAFF
                        </span>
                      )}
                      <span className="text-[10px] text-slate-500">
                        {new Date(m.createdAt).toLocaleTimeString()}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 text-slate-500">
                      <button
                        type="button"
                        onClick={() => setReplyTo(m)}
                        className="hover:text-slate-200"
                      >
                        Reply
                      </button>
                      {!isAuthor && (
                        <>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await apiRequest('/api/community/report', {
                                  method: 'POST',
                                  body: {
                                    targetType: 'chat_message',
                                    targetId: m.id,
                                    reason: 'Reported in live chat',
                                  },
                                });
                                setError('Message reported to moderators.');
                              } catch (err) {
                                setError(
                                  err instanceof ApiError
                                    ? err.message
                                    : 'Unable to report message.'
                                );
                              }
                            }}
                            title="Report message"
                            className="hover:text-amber-300"
                          >
                            <Flag className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await apiRequest('/api/chat/block', {
                                  method: 'POST',
                                  body: { userId: m.userId },
                                });
                                setBlockedIds((prev) =>
                                  prev.includes(m.userId) ? prev : [...prev, m.userId]
                                );
                              } catch (err) {
                                setError(
                                  err instanceof ApiError
                                    ? err.message
                                    : 'Unable to block user.'
                                );
                              }
                            }}
                            title="Block user"
                            className="hover:text-red-300"
                          >
                            <Ban className="h-3 w-3" />
                          </button>
                        </>
                      )}
                      {isMod && !isAuthor && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await apiRequest('/api/admin/chat/mute', {
                                method: 'POST',
                                body: { userId: m.userId, minutes: 30 },
                              });
                              setError(`Muted @${m.authorHandle} for 30m.`);
                            } catch (err) {
                              setError(
                                err instanceof ApiError
                                  ? err.message
                                  : 'Unable to mute user.'
                              );
                            }
                          }}
                          className="text-[10px] text-amber-300 hover:underline"
                        >
                          Mute 30m
                        </button>
                      )}
                      {(isAuthor || isMod) && (
                        <button
                          type="button"
                          aria-label="Delete message"
                          onClick={async () => {
                            try {
                              await apiRequest(`/api/chat/messages/${m.id}`, {
                                method: 'DELETE',
                              });
                              setMessages((prev) => prev.filter((x) => x.id !== m.id));
                            } catch (err) {
                              setError(
                                err instanceof ApiError
                                  ? err.message
                                  : 'Unable to delete message.'
                              );
                            }
                          }}
                          className="hover:text-red-400"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  {quoted && (
                    <div className="mt-1 border-l-2 border-[#D4AF37]/40 pl-2 text-[11px] text-slate-400">
                      @{quoted.authorHandle}: {quoted.body.slice(0, 80)}
                    </div>
                  )}

                  <p className="mt-1.5 text-slate-200">{m.body}</p>

                  <div className="mt-2 flex items-center gap-2">
                    {[
                      { id: 'up', label: 'Agree' },
                      { id: 'insight', label: 'Insight' },
                      { id: 'fire', label: 'Sharp' },
                    ].map((rx) => {
                      const count = m.reactions?.[rx.id]?.length ?? 0;
                      const active =
                        session && m.reactions?.[rx.id]?.includes(session.user.id);
                      return (
                        <button
                          key={rx.id}
                          type="button"
                          onClick={async () => {
                            try {
                              const res = await apiRequest<{
                                reactions: Record<string, string[]>;
                              }>(`/api/chat/messages/${m.id}/react`, {
                                method: 'POST',
                                body: { reaction: rx.id },
                              });
                              setMessages((prev) =>
                                prev.map((item) =>
                                  item.id === m.id
                                    ? { ...item, reactions: res.reactions }
                                    : item
                                )
                              );
                            } catch (err) {
                              setError(
                                err instanceof ApiError
                                  ? err.message
                                  : 'Unable to update reaction.'
                              );
                            }
                          }}
                          className={`rounded border px-2 py-0.5 text-[10px] ${
                            active
                              ? 'border-[#D4AF37]/50 bg-[#D4AF37]/10 text-[#D4AF37]'
                              : 'border-slate-800 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {rx.label} {count > 0 ? count : ''}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
          <div ref={feedEndRef} />
        </div>

        {activeTypers.length > 0 && (
          <div className="mt-1.5 text-[11px] text-slate-400">
            {activeTypers.join(', ')} typing...
          </div>
        )}
        {error && <div className="mt-2 text-xs text-amber-300">{error}</div>}
        {replyTo && (
          <div className="mt-2 flex items-center justify-between rounded bg-[#070A10] px-3 py-1.5 text-[11px] text-slate-400">
            <span>Replying to @{replyTo.authorHandle}</span>
            <button
              type="button"
              onClick={() => setReplyTo(null)}
              className="text-slate-300 hover:text-white"
            >
              Cancel
            </button>
          </div>
        )}

        <form onSubmit={handleSend} className="mt-3 flex gap-2">
          <input
            type="text"
            maxLength={500}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              if (wsAuthenticated) {
                sendWs?.({ type: 'chat_typing', isTyping: e.target.value.length > 0 });
              }
            }}
            placeholder="Share a market observation or setup level..."
            className="flex-1 rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 text-xs text-slate-100 outline-none focus:border-[#D4AF37]"
          />
          <InteractiveButton
            type="submit"
            disabled={sending}
            tone="gold"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#D4AF37] px-4 py-2 text-xs font-semibold text-[#05080E] disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            <span>{sending ? 'Sending...' : 'Send'}</span>
          </InteractiveButton>
        </form>
      </div>

      {/* Online Presence Sidebar */}
      <div className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-5 lg:col-span-3">
        <div className="flex items-center gap-2 border-b border-slate-800/70 pb-3 text-xs font-semibold text-slate-100">
          <Users className="h-4 w-4 text-emerald-400" />
          <span>Online Traders ({presence.onlineCount})</span>
        </div>
        <div className="mt-3 space-y-2 text-xs">
          {presence.onlineUsers.length === 0 ? (
            <p className="text-slate-500">Connecting presence...</p>
          ) : (
            presence.onlineUsers.map((u) => (
              <div
                key={u.userId}
                className="flex items-center justify-between rounded-lg border border-slate-800/60 bg-[#070A10] px-3 py-2"
              >
                <span className="truncate text-slate-200">@{u.handle}</span>
                <span className="font-mono text-[10px] text-[#D4AF37]">
                  Lv.{u.level}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

// --- 5. Community Forum + Integrated Global Live Chat Tab ---
export const CommunityView: React.FC<{
  wsConnected?: boolean;
  wsAuthenticated?: boolean;
  lastWsEvent?: LiveChatWsEvent | null;
  sendWs?: (payload: unknown) => boolean;
}> = ({ wsConnected, wsAuthenticated, lastWsEvent, sendWs }) => {
  const { session } = useAuth();
  const [subTab, setSubTab] = useState<'discussions' | 'live_chat'>('discussions');
  const [channels, setChannels] = useState<CommunityChannel[]>([]);
  const [posts, setPosts] = useState<
    (CommunityPost & { comments: CommunityComment[] })[]
  >([]);
  const [channelId, setChannelId] = useState('');
  const [searchQ, setSearchQ] = useState('');
  const [sort, setSort] = useState<'recent' | 'top' | 'discussed'>('recent');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [setupTag, setSetupTag] = useState('Risk Review');
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [replyParentId, setReplyParentId] = useState<Record<string, string | undefined>>({});
  const [notice, setNotice] = useState<string | null>(null);

  const load = async (cid?: string) => {
    const params = new URLSearchParams();
    if (cid) params.set('channelId', cid);
    if (searchQ.trim()) params.set('q', searchQ.trim());
    params.set('sort', sort);
    const res = await apiRequest<{
      channels: CommunityChannel[];
      posts: (CommunityPost & { comments: CommunityComment[] })[];
    }>(`/api/community?${params.toString()}`);
    setChannels(res.channels);
    setPosts(res.posts);
    if (!channelId && res.channels[0]) setChannelId(res.channels[0].id);
  };

  useEffect(() => {
    void load(channelId || undefined);
  }, [searchQ, sort]);

  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    await apiRequest('/api/community/posts', {
      method: 'POST',
      body: { channelId, title, body, setupTag },
    });
    setTitle('');
    setBody('');
    await load(channelId);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/70 pb-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">
            Keepline Trader Community
          </h2>
          <p className="text-xs text-slate-400">
            Structured research channels, threaded trade reviews, and real-time trader chat.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-[#0B1018] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setSubTab('discussions')}
            className={`rounded-md px-3 py-1.5 font-medium ${
              subTab === 'discussions'
                ? 'bg-slate-800 text-[#D4AF37]'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Channel Discussions
          </button>
          <button
            type="button"
            onClick={() => setSubTab('live_chat')}
            className={`rounded-md px-3 py-1.5 font-medium ${
              subTab === 'live_chat'
                ? 'bg-slate-800 text-[#D4AF37]'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Global Live Chat
          </button>
        </div>
      </div>

      {subTab === 'live_chat' ? (
        <GlobalChatView
          wsConnected={wsConnected}
          wsAuthenticated={wsAuthenticated}
          lastWsEvent={lastWsEvent}
          sendWs={sendWs}
        />
      ) : (
        <>
          {notice && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-200">
              {notice}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              {channels.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setChannelId(c.id);
                    void load(c.id);
                  }}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                    channelId === c.id
                      ? 'border-[#D4AF37]/45 bg-[#D4AF37]/10 text-amber-100'
                      : 'border-slate-800 bg-[#0B1018] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  # {c.name}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="Search discussions..."
                className="rounded-lg border border-slate-800 bg-[#0B1018] px-3 py-1.5 text-xs text-slate-100"
              />
              <select
                value={sort}
                onChange={(e) =>
                  setSort(e.target.value as 'recent' | 'top' | 'discussed')
                }
                className="rounded-lg border border-slate-800 bg-[#0B1018] px-2.5 py-1.5 text-xs text-slate-200"
              >
                <option value="recent">Recent</option>
                <option value="top">Top Liked</option>
                <option value="discussed">Most Discussed</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <form
              onSubmit={handleCreatePost}
              className="space-y-3 rounded-xl border border-slate-800/80 bg-[#0B1018] p-5 lg:col-span-4 lg:self-start"
            >
              <h3 className="text-sm font-semibold text-slate-100">
                Publish Discussion
              </h3>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Post title..."
                className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 text-xs text-slate-100"
              />
              <input
                type="text"
                value={setupTag}
                onChange={(e) => setSetupTag(e.target.value)}
                placeholder="Topic tag (e.g. Macro)"
                className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 text-xs text-slate-100"
              />
              <textarea
                rows={4}
                required
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Share thesis, invalidation, or lesson..."
                className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 text-xs text-slate-100"
              />
              <InteractiveButton
                type="submit"
                tone="gold"
                className="w-full rounded-lg bg-[#D4AF37] py-2 text-xs font-semibold text-[#05070B] hover:bg-[#e0be4e]"
              >
                Publish Post
              </InteractiveButton>
            </form>

            <div className="space-y-4 lg:col-span-8">
              {posts.map((post) => {
                const liked = session
                  ? post.likesUserIds.includes(session.user.id)
                  : false;
                const rootComments = post.comments.filter((c) => !c.parentCommentId);
                return (
                  <div
                    key={post.id}
                    className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="text-xs text-slate-400">
                        <span className="font-medium text-slate-200">
                          {post.authorHandle}
                        </span>
                        <span className="mx-1.5">·</span>
                        <span>Lv.{post.authorLevel}</span>
                        <span className="mx-1.5">·</span>
                        <span>{post.setupTag}</span>
                      </div>
                      <button
                        type="button"
                        aria-label="Report post"
                        onClick={async () => {
                          await apiRequest('/api/community/report', {
                            method: 'POST',
                            body: {
                              targetType: 'post',
                              targetId: post.id,
                              reason: 'Reported for moderator review',
                            },
                          });
                          setNotice('Post flagged for moderation review.');
                        }}
                        className="text-slate-500 hover:text-amber-300"
                      >
                        <Flag className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <h4 className="mt-2 text-base font-semibold text-slate-100">
                      {post.title}
                    </h4>
                    <p className="mt-2 text-sm leading-relaxed text-slate-300">
                      {post.body}
                    </p>

                    <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-slate-800/60 pt-3 text-xs">
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/api/community/posts/${post.id}/like`, {
                            method: 'POST',
                          });
                          await load(channelId);
                        }}
                        className={`inline-flex items-center gap-1.5 ${
                          liked ? 'text-[#D4AF37]' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        <Heart className="h-3.5 w-3.5" />
                        <span className="font-mono tabular-nums">
                          {post.likesUserIds.length}
                        </span>
                      </button>

                      {(['helpful', 'insightful', 'disciplined'] as const).map(
                        (rx) => {
                          const cnt = post.reactions?.[rx]?.length ?? 0;
                          const active =
                            session && post.reactions?.[rx]?.includes(session.user.id);
                          return (
                            <button
                              key={rx}
                              type="button"
                              onClick={async () => {
                                await apiRequest(
                                  `/api/community/posts/${post.id}/react`,
                                  { method: 'POST', body: { reaction: rx } }
                                );
                                await load(channelId);
                              }}
                              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] capitalize ${
                                active
                                  ? 'border-[#D4AF37]/45 bg-[#D4AF37]/10 text-[#D4AF37]'
                                  : 'border-slate-800 text-slate-400 hover:text-slate-200'
                              }`}
                            >
                              <ThumbsUp className="h-3 w-3" />
                              <span>
                                {rx} {cnt > 0 ? cnt : ''}
                              </span>
                            </button>
                          );
                        }
                      )}

                      <span className="text-slate-500">
                        {post.comments.length} replies
                      </span>
                    </div>

                    {/* Threaded Comments */}
                    {rootComments.length > 0 && (
                      <div className="mt-3 space-y-2 border-t border-slate-800/50 pt-3">
                        {rootComments.map((c) => {
                          const childReplies = post.comments.filter(
                            (r) => r.parentCommentId === c.id
                          );
                          return (
                            <div key={c.id} className="space-y-1.5 text-xs">
                              <div className="flex items-center justify-between">
                                <div>
                                  <span className="font-medium text-slate-200">
                                    {c.authorHandle}:{' '}
                                  </span>
                                  <span className="text-slate-400">{c.body}</span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReplyParentId((prev) => ({
                                      ...prev,
                                      [post.id]: c.id,
                                    }))
                                  }
                                  className="text-[11px] text-[#D4AF37] hover:underline"
                                >
                                  Reply
                                </button>
                              </div>
                              {childReplies.map((cr) => (
                                <div
                                  key={cr.id}
                                  className="ml-4 border-l border-slate-800 pl-3 text-[11px]"
                                >
                                  <span className="font-medium text-slate-300">
                                    {cr.authorHandle}:{' '}
                                  </span>
                                  <span className="text-slate-400">{cr.body}</span>
                                </div>
                              ))}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const text = commentDrafts[post.id]?.trim();
                        if (!text) return;
                        await apiRequest(`/api/community/posts/${post.id}/comments`, {
                          method: 'POST',
                          body: {
                            body: text,
                            parentCommentId: replyParentId[post.id],
                          },
                        });
                        setCommentDrafts((prev) => ({ ...prev, [post.id]: '' }));
                        setReplyParentId((prev) => ({
                          ...prev,
                          [post.id]: undefined,
                        }));
                        await load(channelId);
                      }}
                      className="mt-3 flex gap-2"
                    >
                      <input
                        type="text"
                        value={commentDrafts[post.id] ?? ''}
                        onChange={(e) =>
                          setCommentDrafts((prev) => ({
                            ...prev,
                            [post.id]: e.target.value,
                          }))
                        }
                        placeholder={
                          replyParentId[post.id]
                            ? 'Write threaded reply...'
                            : 'Add constructive feedback...'
                        }
                        className="flex-1 rounded-lg border border-slate-800 bg-[#05070B] px-3 py-1.5 text-xs text-slate-100"
                      />
                      <button
                        type="submit"
                        className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                      >
                        Reply
                      </button>
                    </form>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

// --- 6. Trader Profile ---
export const ProfileView: React.FC = () => {
  const { session } = useAuth();
  const [xpHistory, setXpHistory] = useState<XPTransaction[]>([]);
  const [unlockedBadges, setUnlockedBadges] = useState<
    { id: string; title: string; rarity?: string; unlocked: boolean }[]
  >([]);

  useEffect(() => {
    void apiRequest<{
      xpHistory: XPTransaction[];
      achievements: typeof unlockedBadges;
    }>('/api/progression').then((res) => {
      setXpHistory(res.xpHistory);
      setUnlockedBadges(res.achievements.filter((a) => a.unlocked));
    });
  }, []);

  if (!session) return null;
  const { user, profile, account } = session;
  const xpRatio = Math.min(1, profile.xp / Math.max(1, profile.xpToNext));

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <InteractiveSurface
          tone="gold"
          className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-6"
        >
          <div className="flex items-center gap-4">
            <div className="flex h-14 w-14 items-center justify-center rounded-xl border border-[#D4AF37]/30 bg-[#070A10] font-display text-lg font-semibold text-[#D4AF37]">
              {profile.displayName.slice(0, 2).toUpperCase()}
            </div>
            <div>
              <h2 className="text-lg font-semibold text-slate-100">
                {profile.displayName}
              </h2>
              <p className="text-xs text-slate-400">
                @{profile.handle} · {user.role}
              </p>
              <p className="mt-0.5 inline-flex items-center gap-1.5 text-xs text-slate-500">
                <span>{profile.experienceLevel}</span>
                <span>·</span>
                <Flame className="h-3 w-3 text-[#E56B4E]" />
                <span>{profile.learningStreakDays}d streak</span>
              </p>
            </div>
          </div>

          <p className="mt-4 text-xs leading-relaxed text-slate-400">
            {profile.bio}
          </p>

          <div className="mt-5 border-t border-slate-800/70 pt-4">
            <div className="flex justify-between text-xs">
              <span className="text-slate-300">Level {profile.level}</span>
              <span className="font-mono text-[#D4AF37] tabular-nums">
                {profile.xp} / {profile.xpToNext} XP
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full w-full origin-left rounded-full bg-[#D4AF37]"
                style={{ transform: `scaleX(${xpRatio})` }}
              />
            </div>
            <div className="mt-4 text-xs text-slate-400">
              Account Resets: <span className="font-mono">{account.resetCount}</span>
            </div>
          </div>

          {unlockedBadges.length > 0 && (
            <div className="mt-5 border-t border-slate-800/70 pt-4">
              <div className="mb-2 text-xs font-semibold text-slate-300">
                Verified Badges ({unlockedBadges.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {unlockedBadges.slice(0, 8).map((b) => (
                  <span
                    key={b.id}
                    className="rounded border border-[#D4AF37]/30 bg-[#D4AF37]/10 px-2 py-0.5 text-[10px] text-amber-100"
                  >
                    {b.title}
                  </span>
                ))}
              </div>
            </div>
          )}
        </InteractiveSurface>

        <div className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-6 lg:col-span-2">
          <h3 className="border-b border-slate-800/70 pb-3 text-sm font-semibold text-slate-100">
            XP Progression Ledger
          </h3>
          {xpHistory.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500">
              No XP transactions yet. Complete Academy lessons, Chart Drills, or
              Missions to build your progression log.
            </p>
          ) : (
            <div className="mt-3 max-h-72 divide-y divide-slate-800/50 overflow-y-auto text-xs">
              {xpHistory.map((item) => (
                <div key={item.id} className="flex justify-between py-2.5">
                  <div>
                    <span className="font-medium capitalize text-slate-200">
                      {item.source}
                    </span>
                    <span className="ml-2 text-slate-400">{item.note}</span>
                  </div>
                  <span className="font-mono text-[#D4AF37] tabular-nums">
                    +{item.amount} XP
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// --- 7. Settings & Security (Includes Real TOTP MFA, Zero Self-Claim Admin) ---
export const SettingsView: React.FC = () => {
  const { session, refreshMe, rotateSession } = useAuth();
  const [displayName, setDisplayName] = useState(
    session?.profile.displayName ?? ''
  );
  const [bio, setBio] = useState(session?.profile.bio ?? '');
  const [publicBoard, setPublicBoard] = useState(
    session?.profile.privacyPublicLeaderboard ?? true
  );
  const [ambient, setAmbient] = useState(
    session?.settings.ambientParticles ?? true
  );
  const [cursorFx, setCursorFx] = useState(
    session?.settings.cursorParticles ?? true
  );
  const [density, setDensity] = useState<'low' | 'medium' | 'high'>(
    session?.settings.particleDensity ?? 'medium'
  );

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  // TOTP MFA Setup State
  const [mfaSetup, setMfaSetup] = useState<{
    secret: string;
    otpauthUrl: string;
  } | null>(null);
  const [mfaVerifyCode, setMfaVerifyCode] = useState('');
  const [mfaDisablePassword, setMfaDisablePassword] = useState('');

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  if (!session) return null;

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setErr(null);
    try {
      await apiRequest('/api/auth/settings', {
        method: 'PATCH',
        body: {
          displayName,
          bio,
          privacyPublicLeaderboard: publicBoard,
          ambientParticles: ambient,
          cursorParticles: cursorFx,
          particleDensity: density,
        },
      });
      await refreshMe();
      setMsg('Account settings saved.');
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Save failed.');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setErr(null);
    try {
      const res = await apiRequest<{ token?: string; csrfToken?: string }>(
        '/api/auth/change-password',
        {
          method: 'POST',
          body: { currentPassword, newPassword },
        }
      );
      if (res.token) setApiToken(res.token);
      if (res.csrfToken) setCsrfToken(res.csrfToken);
      await refreshMe();
      setCurrentPassword('');
      setNewPassword('');
      setMsg('Password updated and session rotated.');
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Password change failed.');
    }
  };

  const handleStartMfaSetup = async () => {
    setErr(null);
    setMsg(null);
    const res = await apiRequest<{ secret: string; otpauthUrl: string }>(
      '/api/auth/mfa/setup',
      { method: 'POST' }
    );
    setMfaSetup(res);
  };

  const handleEnableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await apiRequest('/api/auth/mfa/enable', {
        method: 'POST',
        body: { code: mfaVerifyCode },
      });
      setMfaSetup(null);
      setMfaVerifyCode('');
      await refreshMe();
      setMsg('Two-factor TOTP authenticator enabled.');
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Invalid authenticator code.');
    }
  };

  const handleDisableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await apiRequest('/api/auth/mfa/disable', {
        method: 'POST',
        body: { password: mfaDisablePassword },
      });
      setMfaDisablePassword('');
      await refreshMe();
      setMsg('Two-factor authenticator disabled.');
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Could not disable MFA.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-800/70 pb-4">
        <h2 className="text-lg font-semibold text-slate-100">
          Account Settings &amp; Security
        </h2>
      </div>

      {msg && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-200">
          {msg}
        </div>
      )}
      {err && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-xs text-red-200">
          {err}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <form
          onSubmit={handleSaveSettings}
          className="space-y-3.5 rounded-xl border border-slate-800/80 bg-[#0B1018] p-5"
        >
          <h3 className="text-sm font-semibold text-slate-100">
            Profile &amp; Interface Preferences
          </h3>
          <div>
            <label className="mb-1 block text-xs text-slate-400">
              Display Name
            </label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 text-xs text-slate-100"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">Bio</label>
            <textarea
              rows={2}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 text-xs text-slate-100"
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={publicBoard}
              onChange={(e) => setPublicBoard(e.target.checked)}
              className="accent-[#D4AF37]"
            />
            <span>Show my handle on public leaderboards</span>
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={ambient}
              onChange={(e) => setAmbient(e.target.checked)}
              className="accent-[#D4AF37]"
            />
            <span>Enable ambient background particle atmosphere</span>
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={cursorFx}
              onChange={(e) => setCursorFx(e.target.checked)}
              className="accent-[#D4AF37]"
            />
            <span>Enable interactive cursor particles</span>
          </label>
          <div>
            <label className="mb-1 block text-xs text-slate-400">
              Particle Density
            </label>
            <select
              value={density}
              onChange={(e) =>
                setDensity(e.target.value as 'low' | 'medium' | 'high')
              }
              className="rounded-lg border border-slate-800 bg-[#05070B] px-3 py-1.5 text-xs text-slate-100"
            >
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </select>
          </div>
          <button
            type="submit"
            className="rounded-lg bg-[#D4AF37] px-4 py-2 text-xs font-semibold text-[#05070B] hover:bg-[#e0be4e]"
          >
            Save Preferences
          </button>
        </form>

        <div className="space-y-5">
          {/* Two-Factor Authentication (TOTP MFA) */}
          <div className="space-y-3 rounded-xl border border-slate-800/80 bg-[#0B1018] p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                <KeyRound className="h-4 w-4 text-[#D4AF37]" />
                <span>Two-Factor Authentication (TOTP)</span>
              </div>
              <span
                className={`font-mono text-[11px] ${
                  session.user.mfaEnabled ? 'text-emerald-400' : 'text-slate-400'
                }`}
              >
                {session.user.mfaEnabled ? 'ENABLED' : 'OFF'}
              </span>
            </div>

            {session.user.mfaEnabled ? (
              <form onSubmit={handleDisableMfa} className="space-y-2.5 text-xs">
                <p className="text-slate-400">
                  Your account requires a 6-digit authenticator code during sign-in.
                </p>
                <div className="flex gap-2">
                  <input
                    type="password"
                    required
                    value={mfaDisablePassword}
                    onChange={(e) => setMfaDisablePassword(e.target.value)}
                    placeholder="Confirm password to disable MFA"
                    className="flex-1 rounded-lg border border-slate-800 bg-[#05070B] px-3 py-1.5 text-xs text-slate-100"
                  />
                  <button
                    type="submit"
                    className="rounded-lg border border-red-500/40 px-3 py-1.5 text-xs text-red-300 hover:bg-red-500/10"
                  >
                    Disable MFA
                  </button>
                </div>
              </form>
            ) : mfaSetup ? (
              <form onSubmit={handleEnableMfa} className="space-y-2.5 text-xs">
                <div className="rounded-lg border border-[#D4AF37]/30 bg-[#05070B] p-3">
                  <div className="text-slate-400">
                    Add this secret key to your Authenticator app (1Password, Google Authenticator, Authy):
                  </div>
                  <div className="mt-1 select-all font-mono text-xs font-semibold text-[#D4AF37]">
                    {mfaSetup.secret}
                  </div>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={mfaVerifyCode}
                    onChange={(e) => setMfaVerifyCode(e.target.value)}
                    placeholder="Enter 6-digit verification code"
                    className="flex-1 rounded-lg border border-slate-800 bg-[#05070B] px-3 py-1.5 font-mono text-xs text-slate-100"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-[#D4AF37] px-3.5 py-1.5 text-xs font-semibold text-[#05080E]"
                  >
                    Verify &amp; Enable
                  </button>
                </div>
              </form>
            ) : (
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">
                  Recommended for Super Admins and high-discipline accounts.
                </span>
                <button
                  type="button"
                  onClick={() => void handleStartMfaSetup()}
                  className="rounded-lg border border-[#D4AF37]/40 bg-[#D4AF37]/10 px-3 py-1.5 font-medium text-[#D4AF37] hover:bg-[#D4AF37]/20"
                >
                  Setup TOTP MFA
                </button>
              </div>
            )}
          </div>

          <form
            onSubmit={handleChangePassword}
            className="space-y-3 rounded-xl border border-slate-800/80 bg-[#0B1018] p-5"
          >
            <h3 className="text-sm font-semibold text-slate-100">
              Change Password
            </h3>
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Current password"
              className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 text-xs text-slate-100"
            />
            <input
              type="password"
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="New password (min 8 chars, upper, lower, number)"
              className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 text-xs text-slate-100"
            />
            <button
              type="submit"
              className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-100 hover:bg-slate-700"
            >
              Update Password
            </button>
          </form>

          {/* Active Sessions */}
          <div className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-100">
                Active Sessions ({session.sessions.length})
              </h3>
              <button
                type="button"
                onClick={async () => {
                  setErr(null);
                  await rotateSession();
                  setMsg('Current session token and CSRF token rotated.');
                }}
                className="border border-white/15 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-[#D4AF37]/50 hover:text-[#D4AF37]"
              >
                Rotate Session
              </button>
            </div>
            <div className="space-y-2 text-xs">
              {session.sessions.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between rounded-lg border border-slate-800/70 bg-[#070A10] px-3 py-2"
                >
                  <div className="min-w-0 pr-2">
                    <div className="truncate text-slate-200">{s.userAgent}</div>
                    <div className="text-[11px] text-slate-500">
                      Expires {new Date(s.expiresAt).toLocaleDateString()}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Revoke session"
                    onClick={async () => {
                      await apiRequest(`/api/auth/sessions/${s.id}`, {
                        method: 'DELETE',
                      });
                      await refreshMe();
                    }}
                    className="text-slate-500 hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {['super_admin', 'admin', 'course_manager', 'community_moderator', 'support_staff', 'moderator'].includes(
            session.user.role
          ) && (
            <div className="flex items-center gap-2 rounded-xl border border-[#D4AF37]/30 bg-[#D4AF37]/[0.06] px-4 py-3 text-xs text-amber-100">
              <Shield className="h-4 w-4 text-[#D4AF37]" />
              <span>
                Staff operations moved to the dedicated{' '}
                <strong>Admin Portal</strong> in the top navigation.
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
