import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { apiRequest, getApiToken } from './lib/apiClient';
import { AuthScreen } from './components/auth/AuthScreen';
import { KeeplinePage, KeeplineShell } from './components/layout/KeeplineShell';
import { DashboardView, type LiveInstrumentRow } from './components/keepline/DashboardView';
import { TradingDeskView } from './components/keepline/TradingDeskView';
import { PortfolioView } from './components/keepline/PortfolioView';
import { WatchlistView } from './components/keepline/WatchlistView';
import { AcademyView } from './components/keepline/AcademyView';
import { CoursesView } from './components/keepline/CoursesView';
import { AdminPortalView } from './components/keepline/AdminPortalView';
import { ChartDrillsView } from './components/keepline/ChartDrillsView';
import {
  BacktestingView,
  StrategyLabView,
} from './components/keepline/StrategyBacktestView';
import { JournalView } from './components/keepline/JournalView';
import {
  AchievementsView,
  CommunityView,
  GlobalChatView,
  LeaderboardsView,
  MissionsView,
  ProfileView,
  SettingsView,
  type LiveChatWsEvent,
} from './components/keepline/ProgressionSocialView';
import { ParticleSystem } from './components/particles/ParticleSystem';
import type { MarketFeedStatus } from './server/types';

const KeeplineAuthenticatedApp: React.FC = () => {
  const { session, hydrating } = useAuth();
  const [activePage, setActivePage] = useState<KeeplinePage>('dashboard');
  const [selectedSymbol, setSelectedSymbol] = useState<string>('BTC-USD');
  const [instruments, setInstruments] = useState<LiveInstrumentRow[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [wsAuthenticated, setWsAuthenticated] = useState(false);
  const [lastChatWsEvent, setLastChatWsEvent] = useState<LiveChatWsEvent | null>(null);
  const [leaderboardSignal, setLeaderboardSignal] = useState(0);
  const wsRef = useRef<WebSocket | null>(null);

  const sendWs = useCallback((payload: unknown): boolean => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(payload));
    return true;
  }, []);

  useEffect(() => {
    if (!session) return;

    void apiRequest<{ instruments: LiveInstrumentRow[] }>(
      '/api/trading/market/instruments'
    ).then((res) => setInstruments(res.instruments));

    let disposed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;

    const connectWs = () => {
      if (disposed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        setWsConnected(true);
        const token = getApiToken();
        if (token || session.wsTicket) {
          ws.send(
            JSON.stringify({
              type: 'chat_auth',
              token: token || undefined,
              wsTicket: session.wsTicket,
            })
          );
        }
        if (pingTimer) clearInterval(pingTimer);
        pingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'chat_ping' }));
          }
        }, 25_000);
      };

      ws.onclose = () => {
        setWsConnected(false);
        setWsAuthenticated(false);
        if (wsRef.current === ws) wsRef.current = null;
        if (pingTimer) {
          clearInterval(pingTimer);
          pingTimer = null;
        }
        if (!disposed) {
          reconnectTimer = setTimeout(connectWs, 2500);
        }
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (
            (msg.type === 'market_tick' || msg.type === 'market_health') &&
            Array.isArray(msg.quotes)
          ) {
            const quoteMap = new Map<string, Partial<LiveInstrumentRow>>(
              msg.quotes.map((q: LiveInstrumentRow) => [q.symbol, q])
            );
            setInstruments((prev) =>
              prev.map((inst) => {
                const next = quoteMap.get(inst.symbol);
                return next ? { ...inst, ...next } : inst;
              })
            );
          } else if (msg.type === 'connected') {
            if (msg.authenticated) {
              setWsAuthenticated(true);
            }
          } else if (msg.type === 'chat:auth_ok') {
            setWsAuthenticated(true);
            if (msg.presence) {
              setLastChatWsEvent({
                seq: Date.now() + Math.random(),
                type: 'chat:presence',
                payload: msg.presence,
              });
            }
          } else if (typeof msg.type === 'string' && msg.type.startsWith('chat:')) {
            setLastChatWsEvent({
              seq: Date.now() + Math.random(),
              type: msg.type,
              payload: msg,
            });
          } else if (msg.type === 'leaderboard:updated') {
            setLeaderboardSignal((n) => n + 1);
          }
        } catch {
          // Ignore malformed frame
        }
      };
    };

    connectWs();

    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (pingTimer) clearInterval(pingTimer);
      wsRef.current?.close();
    };
  }, [session?.user.id, session?.wsTicket]);

  const feedSummaryStatus: MarketFeedStatus = useMemo(() => {
    if (!wsConnected && instruments.length === 0) return 'RECONNECTING';
    if (instruments.some((i) => i.feedStatus === 'LIVE')) return 'LIVE';
    if (instruments.some((i) => i.feedStatus === 'RECONNECTING')) return 'RECONNECTING';
    if (instruments.some((i) => i.feedStatus === 'DELAYED')) return 'DELAYED';
    if (instruments.some((i) => i.feedStatus === 'STALE DATA')) return 'STALE DATA';
    if (instruments.some((i) => i.feedStatus === 'MARKET CLOSED')) return 'MARKET CLOSED';
    return wsConnected ? 'DATA UNAVAILABLE' : 'DISCONNECTED';
  }, [instruments, wsConnected]);

  if (hydrating) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#05080E] font-mono text-xs text-slate-400">
        Restoring encrypted Keepline session...
      </div>
    );
  }

  if (!session) {
    return <AuthScreen />;
  }

  const isStaff = [
    'super_admin',
    'admin',
    'course_manager',
    'community_moderator',
    'support_staff',
    'moderator',
  ].includes(session.user.role);

  return (
    <ParticleSystem
      colors={{
        gold: '#D4AF37',
        blue: '#5B8DEF',
        profit: '#10B981',
        loss: '#EF4444',
      }}
      density={session.settings.particleDensity}
      speed={0.9}
      interactionIntensity={0.8}
      ambientEnabled={activePage !== 'trading' && session.settings.ambientParticles}
      cursorEffectEnabled={activePage !== 'trading' && session.settings.cursorParticles}
    >
      <KeeplineShell
        activePage={activePage}
        onNavigate={setActivePage}
        wsConnected={wsConnected}
        feedSummaryStatus={feedSummaryStatus}
      >
        {activePage === 'dashboard' && (
          <DashboardView
            instruments={instruments}
            onNavigate={setActivePage}
            onSelectSymbolForDesk={(sym) => setSelectedSymbol(sym)}
          />
        )}
        {activePage === 'trading' && (
          <TradingDeskView
            selectedSymbol={selectedSymbol}
            onSelectSymbol={setSelectedSymbol}
            instruments={instruments}
          />
        )}
        {activePage === 'portfolio' && (
          <PortfolioView instruments={instruments} />
        )}
        {activePage === 'watchlist' && (
          <WatchlistView
            instruments={instruments}
            onOpenInDesk={(sym) => {
              setSelectedSymbol(sym);
              setActivePage('trading');
            }}
          />
        )}
        {activePage === 'academy' && <AcademyView onNavigate={setActivePage} />}
        {activePage === 'courses' && <CoursesView />}
        {activePage === 'drills' && <ChartDrillsView />}
        {activePage === 'strategies' && (
          <StrategyLabView
            instruments={instruments}
            onGoToBacktest={() => setActivePage('backtesting')}
          />
        )}
        {activePage === 'backtesting' && (
          <BacktestingView instruments={instruments} />
        )}
        {activePage === 'journal' && <JournalView instruments={instruments} />}
        {activePage === 'leaderboards' && (
          <LeaderboardsView leaderboardSignal={leaderboardSignal} />
        )}
        {activePage === 'missions' && <MissionsView />}
        {activePage === 'achievements' && <AchievementsView />}
        {activePage === 'community' && (
          <CommunityView
            wsConnected={wsConnected}
            wsAuthenticated={wsAuthenticated}
            lastWsEvent={lastChatWsEvent}
            sendWs={sendWs}
          />
        )}
        {activePage === 'chat' && (
          <GlobalChatView
            wsConnected={wsConnected}
            wsAuthenticated={wsAuthenticated}
            lastWsEvent={lastChatWsEvent}
            sendWs={sendWs}
          />
        )}
        {activePage === 'profile' && <ProfileView />}
        {activePage === 'settings' && <SettingsView />}
        {activePage === 'admin' && isStaff && <AdminPortalView />}
      </KeeplineShell>
    </ParticleSystem>
  );
};

export default function App() {
  return (
    <AuthProvider>
      <KeeplineAuthenticatedApp />
    </AuthProvider>
  );
}
