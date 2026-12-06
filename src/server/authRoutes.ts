import { Router } from 'express';
import { recordLoginActivity, syncProgressionMetrics } from './progression.ts';
import {
  AuthenticatedRequest,
  checkLoginLockout,
  clearFailedLoginAttempts,
  clearSessionCookie,
  createRateLimiter,
  createWsTicket,
  deriveSessionCsrfToken,
  generateToken,
  generateTotpSecret,
  hashPassword,
  hashToken,
  logEvent,
  recordFailedLoginAttempt,
  requireAuth,
  setSessionCookie,
  validateEmail,
  validatePasswordStrength,
  verifyPassword,
  verifyTotpCode,
} from './security.ts';
import {
  SUPER_ADMIN_EMAILS,
  appendAuditLog,
  readState,
  updateState,
} from './store.ts';
import type { DatabaseState, DeskWorkspacePreferences } from './types.ts';

const authLimiter = createRateLimiter(15 * 60 * 1000, 40);

export function sanitizePublicStateForUser(state: DatabaseState, userId: string) {
  const user = state.users.find((u) => u.id === userId)!;
  const profile = state.profiles.find((p) => p.userId === userId)!;
  const settings = state.settings.find((s) => s.userId === userId)!;
  const account = state.accounts.find((a) => a.userId === userId)!;
  const sessions = state.sessions
    .filter((s) => s.userId === userId)
    .map((s) => ({
      id: s.id,
      userAgent: s.userAgent,
      rememberMe: s.rememberMe,
      createdAt: s.createdAt,
      expiresAt: s.expiresAt,
      lastUsedAt: s.lastUsedAt,
    }));
  const notifications = state.notifications
    .filter((n) => n.userId === userId)
    .slice(0, 25);

  return {
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
      status: user.status,
      emailVerified: user.emailVerified,
      mfaEnabled: Boolean(user.mfaEnabled),
      mutedUntil: user.mutedUntil,
      createdAt: user.createdAt,
    },
    profile,
    settings,
    account,
    sessions,
    notifications,
    canClaimFirstAdmin: false,
    adminPasscodeConfigured: false,
  };
}

export function createAuthRouter(): Router {
  const router = Router();

  // Registration: creates user (role='member'), profile, settings, $10,000 paper account, default watchlist & verification token
  router.post('/register', authLimiter, async (req, res) => {
    try {
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      const password = String(req.body?.password ?? '');
      const displayName = String(req.body?.displayName ?? '').trim();

      if (!validateEmail(email)) {
        return res.status(400).json({ error: 'Please enter a valid email address.' });
      }
      if (displayName.length < 2 || displayName.length > 48) {
        return res.status(400).json({ error: 'Full name must be between 2 and 48 characters.' });
      }
      const pwErr = validatePasswordStrength(password);
      if (pwErr) {
        return res.status(400).json({ error: pwErr });
      }

      const passwordHash = await hashPassword(password);
      const rawSessionToken = generateToken();
      const sessionId = `ses-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const sessionTokenHash = hashToken(rawSessionToken);
      const rawCsrfToken = deriveSessionCsrfToken(sessionId, sessionTokenHash);
      const rawVerifyToken = generateToken();
      const userId = `usr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const accountId = `acc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const now = new Date();
      const nowIso = now.toISOString();
      const todayKey = nowIso.slice(0, 10);
      const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
      const verifyExpiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();

      const handleBase =
        displayName
          .toLowerCase()
          .replace(/[^a-z0-9]/g, '')
          .slice(0, 12) || 'trader';
      const handle = `${handleBase}_${Math.floor(100 + Math.random() * 900)}`;

      const created = await updateState((draft) => {
        if (draft.users.some((u) => u.email === email)) {
          return { conflict: true as const };
        }

        // Designated super_admin emails are only promoted AFTER email verification;
        // initial registration always starts safely as 'member' until verified.
        draft.users.push({
          id: userId,
          email,
          passwordHash,
          role: 'member',
          status: 'active',
          emailVerified: false,
          createdAt: nowIso,
          updatedAt: nowIso,
        });

        draft.profiles.push({
          userId,
          displayName,
          handle,
          bio: 'Paper-trading portfolio & quantitative discipline workspace.',
          experienceLevel: 'Foundational',
          level: 1,
          xp: 0,
          xpToNext: 250,
          learningStreakDays: 1,
          lastActivityDate: todayKey,
          loginDays: [todayKey],
          streakFreezeAvailable: 1,
          privacyPublicLeaderboard: true,
        });

        draft.settings.push({
          userId,
          defaultRiskPct: 1.0,
          defaultOrderType: 'market',
          confirmBeforeOrder: false,
          ambientParticles: true,
          cursorParticles: true,
          particleDensity: 'medium',
        });

        draft.accounts.push({
          id: accountId,
          userId,
          initialBalance: 10000,
          cashBalance: 10000,
          realizedPnl: 0,
          totalFeesPaid: 0,
          resetCount: 0,
          createdAt: nowIso,
          updatedAt: nowIso,
        });

        draft.accountTransactions.push({
          id: `atx-${Date.now()}`,
          accountId,
          userId,
          type: 'initial_deposit',
          amount: 10000,
          balanceAfter: 10000,
          note: 'Initial virtual paper-trading allocation ($10,000)',
          createdAt: nowIso,
        });

        draft.watchlists.push({
          id: `wl-${Date.now()}`,
          userId,
          name: 'Core Watchlist',
          items: [
            { symbol: 'BTC-USD', sortOrder: 0, addedAt: nowIso },
            { symbol: 'ETH-USD', sortOrder: 1, addedAt: nowIso },
            { symbol: 'SOL-USD', sortOrder: 2, addedAt: nowIso },
            { symbol: 'NVDA', sortOrder: 3, addedAt: nowIso },
            { symbol: 'SPY', sortOrder: 4, addedAt: nowIso },
          ],
          createdAt: nowIso,
        });

        draft.strategies.push({
          id: `str-${Date.now()}`,
          userId,
          name: '4H Structure Pullback',
          description:
            'Wait for higher-timeframe BOS, enter on 15M pullback into EMA 20 discount with 1% fixed risk.',
          instruments: ['BTC-USD', 'ETH-USD', 'NVDA'],
          timeframe: '15M',
          indicators: ['EMA 20', 'RSI 14', 'VWAP'],
          entryRules: 'Price above EMA 20 with pullback holding prior swing support.',
          exitRules: 'Scale out at 2.0R target or close on structural break.',
          stopLossPct: 1.2,
          takeProfitPct: 2.6,
          riskPerTradePct: 1.0,
          version: 1,
          createdAt: nowIso,
          updatedAt: nowIso,
        });

        draft.sessions.push({
          id: sessionId,
          userId,
          tokenHash: sessionTokenHash,
          csrfTokenHash: hashToken(rawCsrfToken),
          userAgent: String(req.headers['user-agent'] || 'Web Browser').slice(0, 120),
          rememberMe: false,
          createdAt: nowIso,
          expiresAt,
          lastUsedAt: nowIso,
        });

        draft.verificationTokens.push({
          id: `tok-${Date.now()}`,
          userId,
          type: 'email_verify',
          tokenHash: hashToken(rawVerifyToken),
          expiresAt: verifyExpiresAt,
        });

        draft.notifications.push({
          id: `not-${Date.now()}`,
          userId,
          title: 'Welcome to KEEPLINE',
          body: 'Your $10,000 paper-trading account is active. Verify your email to unlock full platform progression.',
          read: false,
          createdAt: nowIso,
        });

        syncProgressionMetrics(draft, userId);

        appendAuditLog(draft, {
          userId,
          action: 'user_registered',
          resource: 'users',
          details: `Account initialized for ${email} with $10,000 virtual capital`,
        });

        return { conflict: false as const, data: sanitizePublicStateForUser(draft, userId) };
      });

      if (created.conflict) {
        return res.status(409).json({ error: 'An account with that email already exists.' });
      }

      setSessionCookie(res, req, rawSessionToken, false);
      logEvent('info', 'auth_register_success', { userId });
      res.status(201).json({
        token: rawSessionToken,
        csrfToken: rawCsrfToken,
        wsTicket: createWsTicket(userId, sessionId),
        ...created.data,
        devVerificationToken: rawVerifyToken,
      });
    } catch (err) {
      logEvent('error', 'auth_register_error', { error: String(err) });
      res.status(500).json({ error: 'Unable to create account right now.' });
    }
  });

  // Login with brute-force lockout protection + optional server-side TOTP MFA check
  router.post('/login', authLimiter, async (req, res) => {
    try {
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      const password = String(req.body?.password ?? '');
      const mfaCode = String(req.body?.mfaCode ?? '').trim();
      const rememberMe = Boolean(req.body?.rememberMe);

      if (!validateEmail(email) || !password) {
        return res.status(400).json({ error: 'Valid email and password are required.' });
      }

      const lockedSec = checkLoginLockout(email);
      if (lockedSec > 0) {
        return res.status(429).json({
          error: `Account temporarily locked after repeated failed attempts. Retry in ${lockedSec}s.`,
        });
      }

      const state = await readState();
      const user = state.users.find((u) => u.email === email);
      if (!user) {
        const nowLocked = recordFailedLoginAttempt(email);
        if (nowLocked) {
          return res.status(429).json({
            error: 'Too many failed sign-in attempts. Account temporarily locked for 5 minutes.',
          });
        }
        return res.status(401).json({ error: 'Invalid email or password.' });
      }

      if (user.status === 'suspended') {
        return res.status(403).json({ error: 'This account has been suspended.' });
      }

      const ok = await verifyPassword(password, user.passwordHash);
      if (!ok) {
        const nowLocked = recordFailedLoginAttempt(email);
        await updateState((draft) => {
          appendAuditLog(draft, {
            userId: user.id,
            action: nowLocked ? 'login_lockout' : 'login_failed',
            resource: 'sessions',
            details: nowLocked
              ? `Account locked for 5m after 5 consecutive failed logins (${email})`
              : `Failed login attempt for ${email}`,
          });
        });
        if (nowLocked) {
          return res.status(429).json({
            error: 'Too many failed sign-in attempts. Account temporarily locked for 5 minutes.',
          });
        }
        return res.status(401).json({ error: 'Invalid email or password.' });
      }

      if (user.mfaEnabled && user.mfaSecret) {
        if (!mfaCode) {
          return res.status(401).json({
            mfaRequired: true,
            error: 'Enter your 6-digit authenticator MFA code.',
          });
        }
        if (!verifyTotpCode(user.mfaSecret, mfaCode)) {
          return res.status(401).json({
            mfaRequired: true,
            error: 'Invalid MFA authenticator code.',
          });
        }
      }

      clearFailedLoginAttempts(email);

      const rawSessionToken = generateToken();
      const sessionId = `ses-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const sessionTokenHash = hashToken(rawSessionToken);
      const rawCsrfToken = deriveSessionCsrfToken(sessionId, sessionTokenHash);
      const now = new Date();
      const ttlMs = (rememberMe ? 30 : 1) * 24 * 60 * 60 * 1000;
      const expiresAt = new Date(now.getTime() + ttlMs).toISOString();

      const payload = await updateState((draft) => {
        draft.sessions.push({
          id: sessionId,
          userId: user.id,
          tokenHash: sessionTokenHash,
          csrfTokenHash: hashToken(rawCsrfToken),
          userAgent: String(req.headers['user-agent'] || 'Web Browser').slice(0, 120),
          rememberMe,
          createdAt: now.toISOString(),
          expiresAt,
          lastUsedAt: now.toISOString(),
        });

        recordLoginActivity(draft, user.id);
        syncProgressionMetrics(draft, user.id);

        appendAuditLog(draft, {
          userId: user.id,
          action: 'login_success',
          resource: 'sessions',
          details: `Signed in (${rememberMe ? '30-day' : '24-hour'} session)`,
        });

        return sanitizePublicStateForUser(draft, user.id);
      });

      setSessionCookie(res, req, rawSessionToken, rememberMe);
      res.json({
        token: rawSessionToken,
        csrfToken: rawCsrfToken,
        wsTicket: createWsTicket(user.id, sessionId),
        ...payload,
      });
    } catch (err) {
      logEvent('error', 'auth_login_error', { error: String(err) });
      res.status(500).json({ error: 'Sign in failed. Please try again.' });
    }
  });

  // Current Authenticated Session
  router.get('/me', requireAuth, async (req: AuthenticatedRequest, res) => {
    let csrfToken = '';
    const state = await updateState((draft) => {
      const ses = draft.sessions.find((s) => s.id === req.authSessionId);
      if (ses) {
        csrfToken = deriveSessionCsrfToken(ses.id, ses.tokenHash);
        ses.csrfTokenHash = hashToken(csrfToken);
        ses.lastUsedAt = new Date().toISOString();
      }
      recordLoginActivity(draft, req.authUser!.id);
      syncProgressionMetrics(draft, req.authUser!.id);
      return draft;
    });
    res.json({
      csrfToken,
      wsTicket: req.authSessionId
        ? createWsTicket(req.authUser!.id, req.authSessionId)
        : undefined,
      ...sanitizePublicStateForUser(state, req.authUser!.id),
    });
  });

  // Rotate current session ID & token atomically
  router.post('/rotate', requireAuth, async (req: AuthenticatedRequest, res) => {
    const nextToken = generateToken();
    const nextSessionId = `ses-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const nextTokenHash = hashToken(nextToken);
    const nextCsrf = deriveSessionCsrfToken(nextSessionId, nextTokenHash);
    const now = new Date();

    const rotated = await updateState((draft) => {
      const idx = draft.sessions.findIndex((s) => s.id === req.authSessionId);
      if (idx === -1) return null;
      const old = draft.sessions[idx];
      const ttlMs = (old.rememberMe ? 30 : 1) * 24 * 60 * 60 * 1000;
      const newSession = {
        id: nextSessionId,
        userId: old.userId,
        tokenHash: nextTokenHash,
        csrfTokenHash: hashToken(nextCsrf),
        userAgent: String(req.headers['user-agent'] || old.userAgent).slice(0, 120),
        rememberMe: old.rememberMe,
        createdAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + ttlMs).toISOString(),
        lastUsedAt: now.toISOString(),
        rotatedFromId: old.id,
      };
      draft.sessions.splice(idx, 1, newSession);
      appendAuditLog(draft, {
        userId: old.userId,
        action: 'session_rotated',
        resource: 'sessions',
        details: `Rotated session ${old.id} -> ${newSession.id}`,
      });
      return {
        rememberMe: old.rememberMe,
        data: sanitizePublicStateForUser(draft, old.userId),
      };
    });

    if (!rotated) {
      return res.status(401).json({ error: 'Session not found.' });
    }

    setSessionCookie(res, req, nextToken, rotated.rememberMe);
    res.json({
      token: nextToken,
      csrfToken: nextCsrf,
      wsTicket: createWsTicket(req.authUser!.id, nextSessionId),
      ...rotated.data,
    });
  });

  // Logout current session
  router.post('/logout', requireAuth, async (req: AuthenticatedRequest, res) => {
    await updateState((draft) => {
      draft.sessions = draft.sessions.filter((s) => s.id !== req.authSessionId);
      appendAuditLog(draft, {
        userId: req.authUser!.id,
        action: 'logout',
        resource: 'sessions',
        details: 'User signed out',
      });
    });
    clearSessionCookie(res, req);
    res.json({ ok: true });
  });

  // Revoke another active session
  router.delete('/sessions/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    const sessionId = String(req.params.id);
    const removed = await updateState((draft) => {
      const before = draft.sessions.length;
      draft.sessions = draft.sessions.filter(
        (s) => !(s.id === sessionId && s.userId === req.authUser!.id)
      );
      return draft.sessions.length < before;
    });
    if (!removed) {
      return res.status(404).json({ error: 'Session not found.' });
    }
    res.json({ ok: true });
  });

  // Resend verification token
  router.post('/resend-verification', requireAuth, async (req: AuthenticatedRequest, res) => {
    const rawVerifyToken = generateToken();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    await updateState((draft) => {
      draft.verificationTokens.push({
        id: `tok-${Date.now()}`,
        userId: req.authUser!.id,
        type: 'email_verify',
        tokenHash: hashToken(rawVerifyToken),
        expiresAt,
      });
    });

    res.json({
      ok: true,
      message: 'Verification token generated.',
      devVerificationToken: rawVerifyToken,
    });
  });

  // Verify email (assigns designated super_admin role strictly server-side after email verification)
  router.post('/verify-email', authLimiter, async (req, res) => {
    const rawToken = String(req.body?.token ?? '').trim();
    if (!rawToken) {
      return res.status(400).json({ error: 'Verification token is required.' });
    }
    const tokenHash = hashToken(rawToken);

    const outcome = await updateState((draft) => {
      const tok = draft.verificationTokens.find(
        (t) => t.tokenHash === tokenHash && t.type === 'email_verify' && !t.usedAt
      );
      if (!tok || new Date(tok.expiresAt).getTime() <= Date.now()) {
        return { valid: false as const };
      }
      tok.usedAt = new Date().toISOString();
      const user = draft.users.find((u) => u.id === tok.userId);
      if (user) {
        user.emailVerified = true;
        user.updatedAt = new Date().toISOString();

        if (SUPER_ADMIN_EMAILS.has(user.email.toLowerCase())) {
          user.role = 'super_admin';
          appendAuditLog(draft, {
            userId: user.id,
            action: 'super_admin_provisioned',
            resource: 'users',
            details: `Designated super admin verified and activated: ${user.email}`,
          });
        } else {
          appendAuditLog(draft, {
            userId: user.id,
            action: 'email_verified',
            resource: 'users',
            details: 'Email verification confirmed',
          });
        }

        syncProgressionMetrics(draft, user.id);
      }
      return { valid: true as const };
    });

    if (!outcome.valid) {
      return res.status(400).json({ error: 'Verification token is invalid or expired.' });
    }
    res.json({ ok: true });
  });

  // MFA Setup (TOTP)
  router.post('/mfa/setup', requireAuth, async (req: AuthenticatedRequest, res) => {
    const secret = generateTotpSecret();
    await updateState((draft) => {
      const u = draft.users.find((x) => x.id === req.authUser!.id);
      if (u) {
        u.mfaSecret = secret;
        u.updatedAt = new Date().toISOString();
      }
    });
    const label = encodeURIComponent(`Keepline:${req.authUser!.email}`);
    const otpauthUrl = `otpauth://totp/${label}?secret=${secret}&issuer=Keepline`;
    res.json({ secret, otpauthUrl });
  });

  router.post('/mfa/enable', requireAuth, async (req: AuthenticatedRequest, res) => {
    const code = String(req.body?.code ?? '').trim();
    const result = await updateState((draft) => {
      const u = draft.users.find((x) => x.id === req.authUser!.id);
      if (!u || !u.mfaSecret) {
        return { error: 'Run MFA setup first.', status: 400 };
      }
      if (!verifyTotpCode(u.mfaSecret, code)) {
        return { error: 'Invalid 6-digit authenticator code.', status: 400 };
      }
      u.mfaEnabled = true;
      u.updatedAt = new Date().toISOString();
      appendAuditLog(draft, {
        userId: u.id,
        action: 'mfa_enabled',
        resource: 'users',
        details: 'Two-factor TOTP authenticator enabled',
      });
      return { ok: true };
    });
    if ('error' in result) {
      return res.status(result.status ?? 400).json({ error: result.error });
    }
    res.json({ ok: true, mfaEnabled: true });
  });

  router.post('/mfa/disable', requireAuth, async (req: AuthenticatedRequest, res) => {
    const password = String(req.body?.password ?? '');
    const ok = await verifyPassword(password, req.authUser!.passwordHash);
    if (!ok) {
      return res.status(401).json({ error: 'Incorrect password.' });
    }
    await updateState((draft) => {
      const u = draft.users.find((x) => x.id === req.authUser!.id);
      if (u) {
        u.mfaEnabled = false;
        u.mfaSecret = undefined;
        u.updatedAt = new Date().toISOString();
        appendAuditLog(draft, {
          userId: u.id,
          action: 'mfa_disabled',
          resource: 'users',
          details: 'Two-factor TOTP authenticator disabled',
        });
      }
    });
    res.json({ ok: true, mfaEnabled: false });
  });

  // Forgot password
  router.post('/forgot-password', authLimiter, async (req, res) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    if (!validateEmail(email)) {
      return res.status(400).json({ error: 'Enter a valid email address.' });
    }

    const rawResetToken = generateToken();
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();

    const issued = await updateState((draft) => {
      const user = draft.users.find((u) => u.email === email);
      if (!user) return false;
      draft.verificationTokens.push({
        id: `tok-${Date.now()}`,
        userId: user.id,
        type: 'password_reset',
        tokenHash: hashToken(rawResetToken),
        expiresAt,
      });
      appendAuditLog(draft, {
        userId: user.id,
        action: 'password_reset_requested',
        resource: 'users',
        details: 'Password reset token generated',
      });
      return true;
    });

    res.json({
      ok: true,
      message:
        'If an account exists for that email, a password reset token has been generated.',
      ...(issued ? { devResetToken: rawResetToken } : {}),
    });
  });

  // Reset password
  router.post('/reset-password', authLimiter, async (req, res) => {
    const rawToken = String(req.body?.token ?? '').trim();
    const newPassword = String(req.body?.newPassword ?? '');

    if (!rawToken) {
      return res.status(400).json({ error: 'Reset token is required.' });
    }
    const pwErr = validatePasswordStrength(newPassword);
    if (pwErr) {
      return res.status(400).json({ error: pwErr });
    }

    const tokenHash = hashToken(rawToken);
    const newHash = await hashPassword(newPassword);

    const result = await updateState((draft) => {
      const tok = draft.verificationTokens.find(
        (t) => t.tokenHash === tokenHash && t.type === 'password_reset' && !t.usedAt
      );
      if (!tok || new Date(tok.expiresAt).getTime() <= Date.now()) {
        return false;
      }
      tok.usedAt = new Date().toISOString();
      const user = draft.users.find((u) => u.id === tok.userId);
      if (!user) return false;
      user.passwordHash = newHash;
      user.updatedAt = new Date().toISOString();
      draft.sessions = draft.sessions.filter((s) => s.userId !== user.id);
      appendAuditLog(draft, {
        userId: user.id,
        action: 'password_reset_completed',
        resource: 'users',
        details: 'Password updated and prior sessions invalidated',
      });
      return true;
    });

    if (!result) {
      return res.status(400).json({ error: 'Reset token is invalid or expired.' });
    }
    clearSessionCookie(res, req);
    res.json({ ok: true });
  });

  // Update account profile & settings
  router.patch('/settings', requireAuth, async (req: AuthenticatedRequest, res) => {
    const userId = req.authUser!.id;
    const displayName =
      req.body?.displayName !== undefined
        ? String(req.body.displayName).trim()
        : undefined;
    const bio =
      req.body?.bio !== undefined ? String(req.body.bio).trim().slice(0, 240) : undefined;
    const experienceLevel = req.body?.experienceLevel;
    const privacyPublicLeaderboard = req.body?.privacyPublicLeaderboard;
    const defaultRiskPct = req.body?.defaultRiskPct;
    const defaultOrderType = req.body?.defaultOrderType;
    const confirmBeforeOrder = req.body?.confirmBeforeOrder;
    const ambientParticles = req.body?.ambientParticles;
    const cursorParticles = req.body?.cursorParticles;
    const particleDensity = req.body?.particleDensity;
    const rawWorkspace = req.body?.deskWorkspace as
      | Partial<DeskWorkspacePreferences>
      | undefined;

    if (displayName !== undefined && (displayName.length < 2 || displayName.length > 48)) {
      return res.status(400).json({ error: 'Display name must be 2–48 characters.' });
    }

    const updated = await updateState((draft) => {
      const profile = draft.profiles.find((p) => p.userId === userId);
      const settings = draft.settings.find((s) => s.userId === userId);

      if (profile) {
        if (displayName !== undefined) profile.displayName = displayName;
        if (bio !== undefined) profile.bio = bio;
        if (
          experienceLevel === 'Foundational' ||
          experienceLevel === 'Intermediate' ||
          experienceLevel === 'Advanced'
        ) {
          profile.experienceLevel = experienceLevel;
        }
        if (typeof privacyPublicLeaderboard === 'boolean') {
          profile.privacyPublicLeaderboard = privacyPublicLeaderboard;
        }
      }

      if (settings) {
        if (typeof defaultRiskPct === 'number' && defaultRiskPct >= 0.25 && defaultRiskPct <= 5) {
          settings.defaultRiskPct = defaultRiskPct;
        }
        if (
          defaultOrderType === 'market' ||
          defaultOrderType === 'limit' ||
          defaultOrderType === 'stop' ||
          defaultOrderType === 'stop_limit'
        ) {
          settings.defaultOrderType = defaultOrderType;
        }
        if (typeof confirmBeforeOrder === 'boolean') {
          settings.confirmBeforeOrder = confirmBeforeOrder;
        }
        if (typeof ambientParticles === 'boolean') {
          settings.ambientParticles = ambientParticles;
        }
        if (typeof cursorParticles === 'boolean') {
          settings.cursorParticles = cursorParticles;
        }
        if (
          particleDensity === 'low' ||
          particleDensity === 'medium' ||
          particleDensity === 'high'
        ) {
          settings.particleDensity = particleDensity;
        }
        if (rawWorkspace && typeof rawWorkspace === 'object') {
          const prev = settings.deskWorkspace;
          const nextMode =
            rawWorkspace.executionMode === 'compact' ||
            rawWorkspace.executionMode === 'expanded'
              ? rawWorkspace.executionMode
              : prev?.executionMode ?? 'expanded';
          const nextSideTab =
            rawWorkspace.sidePanelTab === 'watchlist' ||
            rawWorkspace.sidePanelTab === 'depth' ||
            rawWorkspace.sidePanelTab === 'alerts' ||
            rawWorkspace.sidePanelTab === 'info'
              ? rawWorkspace.sidePanelTab
              : prev?.sidePanelTab ?? 'watchlist';
          const nextChartType =
            rawWorkspace.chartType === 'candles' ||
            rawWorkspace.chartType === 'hollow' ||
            rawWorkspace.chartType === 'bars' ||
            rawWorkspace.chartType === 'line' ||
            rawWorkspace.chartType === 'area'
              ? rawWorkspace.chartType
              : prev?.chartType ?? 'candles';
          const nextSubPane =
            rawWorkspace.indicators?.subPane === 'none' ||
            rawWorkspace.indicators?.subPane === 'rsi' ||
            rawWorkspace.indicators?.subPane === 'macd'
              ? rawWorkspace.indicators.subPane
              : prev?.indicators?.subPane ?? 'rsi';

          const rawPos = rawWorkspace.executionPosition;
          const nextExecPos =
            rawPos &&
            typeof rawPos.x === 'number' &&
            typeof rawPos.y === 'number' &&
            Number.isFinite(rawPos.x) &&
            Number.isFinite(rawPos.y)
              ? {
                  x: Math.max(0, Math.min(4000, Math.round(rawPos.x))),
                  y: Math.max(0, Math.min(3000, Math.round(rawPos.y))),
                }
              : prev?.executionPosition;

          settings.deskWorkspace = {
            executionMode: nextMode,
            executionOpen:
              typeof rawWorkspace.executionOpen === 'boolean'
                ? rawWorkspace.executionOpen
                : prev?.executionOpen ?? true,
            executionCollapsed:
              typeof rawWorkspace.executionCollapsed === 'boolean'
                ? rawWorkspace.executionCollapsed
                : prev?.executionCollapsed ?? false,
            executionPosition: nextExecPos,
            sidePanelOpen:
              typeof rawWorkspace.sidePanelOpen === 'boolean'
                ? rawWorkspace.sidePanelOpen
                : prev?.sidePanelOpen ?? false,
            sidePanelTab: nextSideTab,
            bottomPanelCollapsed:
              typeof rawWorkspace.bottomPanelCollapsed === 'boolean'
                ? rawWorkspace.bottomPanelCollapsed
                : prev?.bottomPanelCollapsed ?? false,
            bottomPanelHeight:
              typeof rawWorkspace.bottomPanelHeight === 'number' &&
              Number.isFinite(rawWorkspace.bottomPanelHeight)
                ? Math.min(440, Math.max(130, Math.round(rawWorkspace.bottomPanelHeight)))
                : prev?.bottomPanelHeight ?? 200,
            chartType: nextChartType,
            indicators: {
              sma20: Boolean(
                rawWorkspace.indicators?.sma20 ?? prev?.indicators?.sma20 ?? true
              ),
              ema20: Boolean(
                rawWorkspace.indicators?.ema20 ?? prev?.indicators?.ema20 ?? true
              ),
              bb: Boolean(rawWorkspace.indicators?.bb ?? prev?.indicators?.bb ?? false),
              vwap: Boolean(
                rawWorkspace.indicators?.vwap ?? prev?.indicators?.vwap ?? false
              ),
              volume: Boolean(
                rawWorkspace.indicators?.volume ?? prev?.indicators?.volume ?? true
              ),
              subPane: nextSubPane,
            },
            chartSettings: {
              showGrid: Boolean(
                rawWorkspace.chartSettings?.showGrid ??
                  prev?.chartSettings?.showGrid ??
                  true
              ),
              autoScale: Boolean(
                rawWorkspace.chartSettings?.autoScale ??
                  prev?.chartSettings?.autoScale ??
                  true
              ),
              logScale: Boolean(
                rawWorkspace.chartSettings?.logScale ??
                  prev?.chartSettings?.logScale ??
                  false
              ),
              showPositionLines: Boolean(
                rawWorkspace.chartSettings?.showPositionLines ??
                  prev?.chartSettings?.showPositionLines ??
                  true
              ),
              showOrderLines: Boolean(
                rawWorkspace.chartSettings?.showOrderLines ??
                  prev?.chartSettings?.showOrderLines ??
                  true
              ),
            },
            visibleToolbarTools: {
              compare: Boolean(
                rawWorkspace.visibleToolbarTools?.compare ??
                  prev?.visibleToolbarTools?.compare ??
                  true
              ),
              indicators: Boolean(
                rawWorkspace.visibleToolbarTools?.indicators ??
                  prev?.visibleToolbarTools?.indicators ??
                  true
              ),
              drawings: Boolean(
                rawWorkspace.visibleToolbarTools?.drawings ??
                  prev?.visibleToolbarTools?.drawings ??
                  true
              ),
              alerts: Boolean(
                rawWorkspace.visibleToolbarTools?.alerts ??
                  prev?.visibleToolbarTools?.alerts ??
                  true
              ),
              undoRedo: Boolean(
                rawWorkspace.visibleToolbarTools?.undoRedo ??
                  prev?.visibleToolbarTools?.undoRedo ??
                  true
              ),
            },
            activeLayoutId:
              typeof rawWorkspace.activeLayoutId === 'string'
                ? rawWorkspace.activeLayoutId.slice(0, 48)
                : prev?.activeLayoutId,
            savedLayouts: Array.isArray(rawWorkspace.savedLayouts)
              ? rawWorkspace.savedLayouts.slice(0, 8)
              : prev?.savedLayouts,
          };
        }
      }

      syncProgressionMetrics(draft, userId);
      return sanitizePublicStateForUser(draft, userId);
    });

    res.json(updated);
  });

  // Change password while signed in -> auto-rotates current session and revokes all other sessions
  router.post('/change-password', requireAuth, async (req: AuthenticatedRequest, res) => {
    const currentPassword = String(req.body?.currentPassword ?? '');
    const newPassword = String(req.body?.newPassword ?? '');

    const pwErr = validatePasswordStrength(newPassword);
    if (pwErr) {
      return res.status(400).json({ error: pwErr });
    }

    const ok = await verifyPassword(currentPassword, req.authUser!.passwordHash);
    if (!ok) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }

    const newHash = await hashPassword(newPassword);
    const nextToken = generateToken();
    const nextSessionId = `ses-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const nextTokenHash = hashToken(nextToken);
    const nextCsrf = deriveSessionCsrfToken(nextSessionId, nextTokenHash);
    const now = new Date();

    const rotated = await updateState((draft) => {
      const u = draft.users.find((x) => x.id === req.authUser!.id);
      if (!u) return { rememberMe: false };
      u.passwordHash = newHash;
      u.updatedAt = now.toISOString();

      const currentSes = draft.sessions.find((s) => s.id === req.authSessionId);
      const rememberMe = currentSes?.rememberMe ?? false;
      const ttlMs = (rememberMe ? 30 : 1) * 24 * 60 * 60 * 1000;

      draft.sessions = [
        ...draft.sessions.filter((s) => s.userId !== u.id),
        {
          id: nextSessionId,
          userId: u.id,
          tokenHash: nextTokenHash,
          csrfTokenHash: hashToken(nextCsrf),
          userAgent: String(req.headers['user-agent'] || 'Web Browser').slice(0, 120),
          rememberMe,
          createdAt: now.toISOString(),
          expiresAt: new Date(now.getTime() + ttlMs).toISOString(),
          lastUsedAt: now.toISOString(),
          rotatedFromId: req.authSessionId,
        },
      ];

      appendAuditLog(draft, {
        userId: u.id,
        action: 'password_changed_and_sessions_rotated',
        resource: 'users',
        details: 'Password updated, other sessions revoked, current session rotated',
      });
      return { rememberMe };
    });

    setSessionCookie(res, req, nextToken, rotated.rememberMe);
    res.json({ ok: true, token: nextToken, csrfToken: nextCsrf });
  });

  // Mark notification read
  router.post('/notifications/:id/read', requireAuth, async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    await updateState((draft) => {
      const n = draft.notifications.find(
        (item) => item.id === id && item.userId === req.authUser!.id
      );
      if (n) n.read = true;
    });
    res.json({ ok: true });
  });

  return router;
}
