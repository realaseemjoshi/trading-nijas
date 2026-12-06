import React, { useState } from 'react';
import {
  Award,
  BarChart3,
  Bell,
  BookOpen,
  Briefcase,
  CandlestickChart,
  Compass,
  Crosshair,
  FlaskConical,
  GraduationCap,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  MessageCircle,
  MessageSquare,
  Radio,
  Settings,
  Shield,
  Target,
  Trophy,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../lib/apiClient';
import type { MarketFeedStatus, UserRole } from '../../server/types';
import { FeedStatusBadge } from '../keepline/FeedStatusBadge';

export type KeeplinePage =
  | 'dashboard'
  | 'trading'
  | 'portfolio'
  | 'watchlist'
  | 'academy'
  | 'courses'
  | 'drills'
  | 'strategies'
  | 'backtesting'
  | 'journal'
  | 'leaderboards'
  | 'missions'
  | 'achievements'
  | 'community'
  | 'chat'
  | 'profile'
  | 'settings'
  | 'admin';

const ADMIN_PORTAL_ROLES: UserRole[] = [
  'super_admin',
  'admin',
  'course_manager',
  'community_moderator',
  'support_staff',
  'moderator',
];

const PRIMARY_NAV: { id: KeeplinePage; label: string }[] = [
  { id: 'dashboard', label: 'Overview' },
  { id: 'trading', label: 'Desk' },
  { id: 'portfolio', label: 'Portfolio' },
  { id: 'academy', label: 'Academy' },
  { id: 'courses', label: 'Courses' },
  { id: 'journal', label: 'Journal' },
  { id: 'community', label: 'Community' },
];

const ALL_NAV_GROUPS: {
  label: string;
  adminOnly?: boolean;
  items: {
    id: KeeplinePage;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[];
}[] = [
  {
    label: 'Markets & Execution',
    items: [
      { id: 'dashboard', label: 'Overview', icon: LayoutDashboard },
      { id: 'trading', label: 'Trading Desk', icon: CandlestickChart },
      { id: 'portfolio', label: 'Portfolio & Ledger', icon: Briefcase },
      { id: 'watchlist', label: 'Watchlists', icon: ListChecks },
    ],
  },
  {
    label: 'Research & Academy',
    items: [
      { id: 'academy', label: 'Academy', icon: BookOpen },
      { id: 'courses', label: 'Courses', icon: GraduationCap },
      { id: 'drills', label: 'Chart Drills', icon: Crosshair },
      { id: 'strategies', label: 'Strategy Lab', icon: FlaskConical },
      { id: 'backtesting', label: 'Backtesting', icon: BarChart3 },
      { id: 'journal', label: 'Trading Journal', icon: Compass },
    ],
  },
  {
    label: 'Discipline & Community',
    items: [
      { id: 'leaderboards', label: 'Leaderboards', icon: Trophy },
      { id: 'missions', label: 'Missions', icon: Target },
      { id: 'achievements', label: 'Achievements', icon: Award },
      { id: 'community', label: 'Community', icon: MessageSquare },
      { id: 'chat', label: 'Global Live Chat', icon: MessageCircle },
    ],
  },
  {
    label: 'Account',
    items: [
      { id: 'profile', label: 'Trader Profile', icon: User },
      { id: 'settings', label: 'Settings & Security', icon: Settings },
    ],
  },
  {
    label: 'Operations',
    adminOnly: true,
    items: [{ id: 'admin', label: 'Admin Portal', icon: Shield }],
  },
];

const PAGE_LABELS: Record<KeeplinePage, string> = {
  dashboard: 'Overview',
  trading: 'Trading Desk',
  portfolio: 'Portfolio & Ledger',
  watchlist: 'Watchlists',
  academy: 'Academy',
  courses: 'Courses',
  drills: 'Chart Drills',
  strategies: 'Strategy Lab',
  backtesting: 'Backtesting',
  journal: 'Trading Journal',
  leaderboards: 'Leaderboards',
  missions: 'Missions',
  achievements: 'Achievements',
  community: 'Community',
  chat: 'Global Live Chat',
  profile: 'Trader Profile',
  settings: 'Settings & Security',
  admin: 'Keepline Admin Portal',
};

interface KeeplineShellProps {
  activePage: KeeplinePage;
  onNavigate: (page: KeeplinePage) => void;
  wsConnected: boolean;
  feedSummaryStatus: MarketFeedStatus;
  children: React.ReactNode;
}

export const KeeplineShell: React.FC<KeeplineShellProps> = ({
  activePage,
  onNavigate,
  wsConnected,
  feedSummaryStatus,
  children,
}) => {
  const { session, devVerifyToken, logout, refreshMe, clearDevVerifyToken } =
    useAuth();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [verifying, setVerifying] = useState(false);

  if (!session) return null;
  const { user, profile, notifications } = session;
  const isStaff = ADMIN_PORTAL_ROLES.includes(user.role);
  const unreadCount = notifications.filter((n) => !n.read).length;
  const xpRatio = Math.min(1, profile.xp / Math.max(1, profile.xpToNext));

  const handleQuickVerify = async () => {
    if (!devVerifyToken) return;
    setVerifying(true);
    try {
      await apiRequest('/api/auth/verify-email', {
        method: 'POST',
        body: { token: devVerifyToken },
      });
      clearDevVerifyToken();
      await refreshMe();
    } finally {
      setVerifying(false);
    }
  };

  const handleMarkRead = async (id: string) => {
    await apiRequest(`/api/auth/notifications/${id}/read`, { method: 'POST' });
    await refreshMe();
  };

  const navigateAndClose = (page: KeeplinePage) => {
    onNavigate(page);
    setDrawerOpen(false);
  };

  const isTradingTerminal = activePage === 'trading';

  return (
    <div
      className={
        isTradingTerminal
          ? 'relative z-10 h-screen w-screen overflow-hidden bg-[#06090F] text-slate-100'
          : 'bg-keepline-fluted relative z-10 flex min-h-screen flex-col text-slate-100'
      }
    >
      {/* Top Navigation */}
      <header
        className={
          isTradingTerminal
            ? 'pointer-events-none fixed inset-x-0 top-0 z-30 px-3 pt-2'
            : 'sticky top-0 z-30 w-full pt-4 pb-2'
        }
      >
        <div
          className={
            isTradingTerminal
              ? 'keepline-desk-glass pointer-events-auto flex h-10 w-full items-center justify-between gap-4 rounded-xl px-3.5 transition-colors'
              : 'mx-auto flex w-full max-w-[1380px] items-center justify-between gap-4 px-5 sm:px-8'
          }
        >
          {/* Brand Mark */}
          <button
            type="button"
            onClick={() => navigateAndClose('dashboard')}
            className="group flex items-center gap-2 text-left whitespace-nowrap shrink-0 focus-visible:outline-none"
          >
            <svg
              viewBox="0 0 24 24"
              className="h-4 w-4 text-slate-200 transition-transform duration-200 group-hover:scale-105"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              aria-hidden="true"
            >
              <path
                d="M3 14c2.5-4 4.5-4 7 0s4.5 4 7 0 2.5-2.5 4-4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span className="font-display text-[14px] font-semibold tracking-[0.14em] text-white">
              Keepline
            </span>
          </button>

          {/* Center Primary Navigation */}
          <nav
            aria-label="Primary navigation"
            className={
              isTradingTerminal
                ? 'hidden items-center gap-1 lg:flex'
                : 'hidden items-center gap-1 rounded-full border border-white/[0.14] bg-[#0b1727]/65 px-2 py-1.5 backdrop-blur-xl shadow-[0_14px_34px_-12px_rgba(0,0,0,0.6)] lg:flex'
            }
          >
            {PRIMARY_NAV.map((item) => {
              const active = activePage === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateAndClose(item.id)}
                  className={
                    isTradingTerminal
                      ? `inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? 'bg-white/[0.08] text-[#D4AF37]'
                            : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-100'
                        }`
                      : `inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? 'bg-white/[0.09] text-white'
                            : 'text-slate-300/80 hover:bg-white/[0.04] hover:text-white'
                        }`
                  }
                >
                  {active && !isTradingTerminal && (
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-[#E56B4E]"
                      aria-hidden="true"
                    />
                  )}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right Utility Controls */}
          <div className="flex items-center gap-2 shrink-0">
            {isStaff && (
              <button
                type="button"
                onClick={() => navigateAndClose('admin')}
                className={`hidden items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium backdrop-blur-lg transition-colors md:flex whitespace-nowrap shrink-0 ${
                  activePage === 'admin'
                    ? 'border-[#D4AF37]/50 bg-[#D4AF37]/15 text-[#D4AF37]'
                    : 'border-[#D4AF37]/30 bg-white/[0.04] text-amber-200 hover:border-[#D4AF37]/60'
                }`}
              >
                <Shield className="h-3.5 w-3.5 text-[#D4AF37]" />
                <span>Admin</span>
              </button>
            )}

            <div className="hidden items-center gap-2 rounded-full border border-white/[0.12] bg-white/[0.04] px-2.5 py-1 backdrop-blur-lg sm:flex whitespace-nowrap">
              <Radio
                className={`h-3.5 w-3.5 ${
                  wsConnected && feedSummaryStatus === 'LIVE'
                    ? 'text-emerald-400'
                    : 'text-slate-400'
                }`}
              />
              <FeedStatusBadge status={feedSummaryStatus} compact />
            </div>

            {/* Notifications Circular Control */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                aria-label="Notifications"
                className={`relative flex items-center justify-center rounded-full border border-white/[0.14] bg-white/[0.05] text-slate-200 backdrop-blur-xl transition-colors hover:border-white/30 hover:text-white ${
                  isTradingTerminal ? 'h-7 w-7' : 'h-9 w-9'
                }`}
              >
                <Bell className={isTradingTerminal ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
                {unreadCount > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#E56B4E] px-1 font-mono text-[10px] font-semibold text-white">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="keepline-desk-glass-popover absolute right-0 mt-2.5 w-80 rounded-2xl p-4 z-40">
                  <div className="flex items-center justify-between border-b border-white/[0.1] pb-2.5 text-xs font-semibold text-slate-100">
                    <span>Workspace Alerts</span>
                    <button
                      type="button"
                      onClick={() => setNotifOpen(false)}
                      className="text-slate-400 hover:text-white"
                    >
                      Close
                    </button>
                  </div>
                  <div className="mt-3 max-h-64 space-y-2 overflow-y-auto">
                    {notifications.length === 0 ? (
                      <p className="py-5 text-center text-xs text-slate-400">
                        No notifications yet.
                      </p>
                    ) : (
                      notifications.map((n) => (
                        <div
                          key={n.id}
                          className={`rounded-xl border px-3 py-2.5 text-xs ${
                            n.read
                              ? 'border-white/[0.06] bg-white/[0.02] text-slate-400'
                              : 'border-[#E56B4E]/35 bg-[#E56B4E]/[0.08] text-slate-100'
                          }`}
                        >
                          <div className="font-medium">{n.title}</div>
                          <div className="mt-0.5 text-[11px] text-slate-300/80">
                            {n.body}
                          </div>
                          {!n.read && (
                            <button
                              type="button"
                              onClick={() => void handleMarkRead(n.id)}
                              className="mt-1.5 text-[11px] font-medium text-[#E56B4E] hover:underline"
                            >
                              Mark read
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Workspace Command Drawer Trigger (All 15 Modules + Account) */}
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open workspace menu"
              className={`flex items-center gap-1.5 rounded-full border border-white/[0.14] bg-white/[0.05] px-2.5 text-xs font-medium text-slate-100 backdrop-blur-xl transition-colors hover:border-white/30 hover:text-white whitespace-nowrap shrink-0 ${
                isTradingTerminal ? 'h-7' : 'h-9 px-3'
              }`}
            >
              <Menu className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Workspace</span>
            </button>
          </div>
        </div>

        {/* Sub-page breadcrumb / quick bar when visiting non-overview pages (omitted in full-screen Trading Desk) */}
        {activePage !== 'dashboard' && !isTradingTerminal && (
          <div className="mx-auto mt-2.5 flex w-full max-w-[1380px] items-center justify-between px-5 sm:px-8">
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <button
                type="button"
                onClick={() => navigateAndClose('dashboard')}
                className="hover:text-slate-100 transition-colors"
              >
                Overview
              </button>
              <span aria-hidden="true">/</span>
              <span className="font-medium text-slate-100">
                {PAGE_LABELS[activePage]}
              </span>
            </div>
            <span className="hidden font-mono text-[11px] text-slate-400 sm:inline">
              {profile.displayName} · Lv.{profile.level}
            </span>
          </div>
        )}
      </header>

      {/* Slide-out Glass Workspace Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-black/65 backdrop-blur-xs"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="keepline-glass-card relative z-10 flex h-full w-80 max-w-full flex-col justify-between rounded-l-2xl border-r-0 p-5">
            <div className="min-h-0 flex-1 overflow-y-auto pr-1">
              <div className="flex items-center justify-between border-b border-white/[0.1] pb-4">
                <div>
                  <div className="font-display text-sm font-semibold tracking-[0.14em] text-white">
                    KEEPLINE
                  </div>
                  <div className="mt-0.5 font-mono text-[10px] uppercase tracking-[0.14em] text-slate-400">
                    All Workspace Modules
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Close workspace menu"
                  onClick={() => setDrawerOpen(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-full border border-white/10 text-slate-300 hover:border-white/25 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-5 space-y-5">
                {ALL_NAV_GROUPS.filter((g) => !g.adminOnly || isStaff).map((group) => (
                  <div key={group.label}>
                    <div className="px-2 pb-2 font-mono text-[10px] uppercase tracking-[0.14em] text-slate-400">
                      {group.label}
                    </div>
                    <div className="space-y-1">
                      {group.items.map((item) => {
                        const Icon = item.icon;
                        const active = activePage === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => navigateAndClose(item.id)}
                            className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-medium transition-colors ${
                              active
                                ? 'bg-white/[0.1] text-white'
                                : 'text-slate-300/85 hover:bg-white/[0.05] hover:text-white'
                            }`}
                          >
                            <Icon
                              className={`h-4 w-4 shrink-0 ${
                                active ? 'text-[#E56B4E]' : 'text-slate-400'
                              }`}
                            />
                            <span>{item.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-4 border-t border-white/[0.1] pt-4">
              <div className="flex items-center justify-between text-xs">
                <span className="truncate font-medium text-slate-100">
                  {profile.displayName} · Lv.{profile.level}
                </span>
                <span className="font-mono text-[11px] text-[#D4AF37] tabular-nums">
                  {profile.xp}/{profile.xpToNext} XP
                </span>
              </div>
              <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-white/[0.1]">
                <div
                  className="h-full origin-left bg-[#E56B4E] transition-transform duration-500"
                  style={{ transform: `scaleX(${xpRatio})` }}
                />
              </div>
              <button
                type="button"
                onClick={() => void logout()}
                className="mt-3.5 flex w-full items-center justify-between rounded-xl border border-white/[0.12] px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-white/25 hover:text-white"
              >
                <span>Sign Out</span>
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Email Verification Reminder (compact in full-screen trading mode) */}
      {!user.emailVerified && !isTradingTerminal && (
        <div className="mx-auto mt-1 flex w-full max-w-[1380px] px-5 sm:px-8">
          <div className="flex w-full flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/25 bg-amber-400/[0.08] px-4 py-2 text-xs text-amber-100 backdrop-blur-md">
            <span>
              Email verification pending for{' '}
              <span className="font-mono">{user.email}</span>.
            </span>
            {devVerifyToken ? (
              <button
                type="button"
                disabled={verifying}
                onClick={() => void handleQuickVerify()}
                className="rounded-full bg-amber-400 px-3 py-1 text-xs font-semibold text-[#05080E] hover:bg-amber-300"
              >
                {verifying ? 'Verifying...' : 'Verify Email (Preview Token)'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigateAndClose('settings')}
                className="font-medium text-amber-300 hover:underline"
              >
                Manage in Settings
              </button>
            )}
          </div>
        </div>
      )}

      <main
        className={
          isTradingTerminal
            ? 'absolute inset-0 h-full w-full overflow-hidden'
            : 'mx-auto w-full max-w-[1380px] flex-1 px-5 pb-12 pt-4 sm:px-8'
        }
      >
        {children}
      </main>
    </div>
  );
};
