import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import { apiRequest, setApiToken, setCsrfToken } from '../lib/apiClient';
import type {
  Notification,
  PaperAccount,
  UserProfile,
  UserRole,
  UserSettings,
} from '../server/types';

export interface AuthUserSummary {
  id: string;
  email: string;
  role: UserRole;
  status: string;
  emailVerified: boolean;
  mfaEnabled?: boolean;
  mutedUntil?: string;
  createdAt: string;
}

export interface ActiveSessionInfo {
  id: string;
  userAgent: string;
  rememberMe: boolean;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string;
}

export interface AuthSessionState {
  user: AuthUserSummary;
  profile: UserProfile;
  settings: UserSettings;
  account: PaperAccount;
  sessions: ActiveSessionInfo[];
  notifications: Notification[];
  wsTicket?: string;
  canClaimFirstAdmin: boolean;
  adminPasscodeConfigured: boolean;
}

interface AuthContextValue {
  session: AuthSessionState | null;
  hydrating: boolean;
  devVerifyToken: string | null;
  refreshMe: () => Promise<void>;
  rotateSession: () => Promise<void>;
  applyAuthResponse: (
    data: AuthSessionState & {
      token?: string;
      csrfToken?: string;
      devVerificationToken?: string;
    }
  ) => void;
  logout: () => Promise<void>;
  clearDevVerifyToken: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [session, setSession] = useState<AuthSessionState | null>(null);
  const [hydrating, setHydrating] = useState(true);
  const [devVerifyToken, setDevVerifyToken] = useState<string | null>(null);

  const applyAuthResponse = useCallback(
    (
      data: AuthSessionState & {
        token?: string;
        csrfToken?: string;
        wsTicket?: string;
        devVerificationToken?: string;
      }
    ) => {
      if (data.token) {
        setApiToken(data.token);
      }
      if (data.csrfToken) {
        setCsrfToken(data.csrfToken);
      }
      if (data.devVerificationToken) {
        setDevVerifyToken(data.devVerificationToken);
      }
      setSession({
        user: data.user,
        profile: data.profile,
        settings: data.settings,
        account: data.account,
        sessions: data.sessions,
        notifications: data.notifications,
        wsTicket: data.wsTicket,
        canClaimFirstAdmin: data.canClaimFirstAdmin,
        adminPasscodeConfigured: data.adminPasscodeConfigured,
      });
    },
    []
  );

  const refreshMe = useCallback(async () => {
    const data = await apiRequest<
      AuthSessionState & { csrfToken?: string; wsTicket?: string }
    >('/api/auth/me');
    if (data.csrfToken) {
      setCsrfToken(data.csrfToken);
    }
    setSession({
      user: data.user,
      profile: data.profile,
      settings: data.settings,
      account: data.account,
      sessions: data.sessions,
      notifications: data.notifications,
      wsTicket: data.wsTicket,
      canClaimFirstAdmin: data.canClaimFirstAdmin,
      adminPasscodeConfigured: data.adminPasscodeConfigured,
    });
  }, []);

  const rotateSession = useCallback(async () => {
    const data = await apiRequest<
      AuthSessionState & { token?: string; csrfToken?: string }
    >('/api/auth/rotate', { method: 'POST' });
    applyAuthResponse(data);
  }, [applyAuthResponse]);

  useEffect(() => {
    let active = true;
    void apiRequest<AuthSessionState & { csrfToken?: string }>('/api/auth/me')
      .then((data) => {
        if (!active) return;
        applyAuthResponse(data);
      })
      .catch(() => {
        if (!active) return;
        setSession(null);
      })
      .finally(() => {
        if (active) setHydrating(false);
      });
    return () => {
      active = false;
    };
  }, [applyAuthResponse]);

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session regardless
    }
    setApiToken(null);
    setCsrfToken(null);
    setDevVerifyToken(null);
    setSession(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        session,
        hydrating,
        devVerifyToken,
        refreshMe,
        rotateSession,
        applyAuthResponse,
        logout,
        clearDevVerifyToken: () => setDevVerifyToken(null),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
