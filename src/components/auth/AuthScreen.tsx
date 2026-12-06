import React, { useState } from 'react';
import { ArrowRight, CheckCircle2, Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiRequest } from '../../lib/apiClient';
import type { AuthSessionState } from '../../context/AuthContext';
import { ParticleTypographyCanvas } from './ParticleTypographyCanvas';

type AuthMode = 'login' | 'register' | 'forgot' | 'reset' | 'verify';

export const AuthScreen: React.FC = () => {
  const { applyAuthResponse } = useAuth();
  const [mode, setMode] = useState<AuthMode>('login');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);

  const [tokenInput, setTokenInput] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [devTokenNotice, setDevTokenNotice] = useState<string | null>(null);

  const clearFeedback = () => {
    setError(null);
    setInfoMessage(null);
    setDevTokenNotice(null);
  };

  const switchMode = (next: AuthMode) => {
    clearFeedback();
    setMfaRequired(false);
    setMfaCode('');
    setMode(next);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setLoading(true);
    try {
      const res = await apiRequest<AuthSessionState & { token: string }>(
        '/api/auth/login',
        {
          method: 'POST',
          body: {
            email,
            password,
            rememberMe,
            ...(mfaCode.trim() ? { mfaCode: mfaCode.trim() } : {}),
          },
        }
      );
      applyAuthResponse(res);
    } catch (err) {
      if (err instanceof ApiError && err.mfaRequired) {
        setMfaRequired(true);
      }
      setError(err instanceof ApiError ? err.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<
        AuthSessionState & { token: string; devVerificationToken?: string }
      >('/api/auth/register', {
        method: 'POST',
        body: { displayName, email, password },
      });
      applyAuthResponse(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Registration failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setLoading(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        message: string;
        devResetToken?: string;
      }>('/api/auth/forgot-password', {
        method: 'POST',
        body: { email },
      });
      setInfoMessage(res.message);
      if (res.devResetToken) {
        setDevTokenNotice(res.devResetToken);
        setTokenInput(res.devResetToken);
      }
      setMode('reset');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Request failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setLoading(true);
    try {
      await apiRequest('/api/auth/reset-password', {
        method: 'POST',
        body: { token: tokenInput, newPassword },
      });
      setInfoMessage('Password updated. Sign in with your new credentials.');
      setPassword('');
      setNewPassword('');
      setMode('login');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Password reset failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setLoading(true);
    try {
      await apiRequest('/api/auth/verify-email', {
        method: 'POST',
        body: { token: tokenInput },
      });
      setInfoMessage('Email verified. You can sign in to your account.');
      setMode('login');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Verification failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#05070B] text-slate-100 lg:grid lg:grid-cols-12">
      {/* Left Column: Interactive Fine White Particle Typography */}
      <div className="relative flex min-h-[290px] flex-col justify-between border-b border-slate-800/60 bg-[#05070B] lg:col-span-7 lg:min-h-screen lg:border-b-0 lg:border-r">
        <div className="flex items-center justify-between px-6 pt-6 sm:px-10">
          <span className="font-display text-sm font-semibold tracking-[0.22em] text-slate-200">
            KEEPLINE
          </span>
          <span className="text-xs text-slate-500">
            Paper Trading · Academy · Quantitative Discipline
          </span>
        </div>

        <div className="relative flex-1">
          <ParticleTypographyCanvas />
        </div>

        <div className="border-t border-slate-800/50 px-6 py-5 sm:px-10">
          <div className="flex flex-wrap items-center justify-between gap-4 text-xs text-slate-400">
            <span>Move cursor across the field to disturb and settle the particle matrix</span>
            <span className="font-mono text-slate-500 tabular-nums">
              $10,000 Virtual Capital · Zero Live Brokerage Risk
            </span>
          </div>
        </div>
      </div>

      {/* Right Column: Clean, High-Contrast Authentication Panel */}
      <div className="flex items-center justify-center bg-[#070A10] px-5 py-10 sm:px-10 lg:col-span-5">
        <div className="w-full max-w-[410px]">
          <div className="mb-8">
            <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-50">
              {mode === 'login' && 'Sign in to your trading desk'}
              {mode === 'register' && 'Open your paper-trading account'}
              {mode === 'forgot' && 'Recover account access'}
              {mode === 'reset' && 'Set a new password'}
              {mode === 'verify' && 'Verify your email address'}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">
              {mode === 'login' &&
                'Access persistent portfolios, historical backtests, structured lessons, and your trade journal.'}
              {mode === 'register' &&
                'Every account initializes with $10,000 in virtual capital, watchlists, and server-verified metrics.'}
              {mode === 'forgot' &&
                'Enter your registered email to generate a time-limited password reset token.'}
              {mode === 'reset' &&
                'Apply your reset token and choose a strong password to invalidate prior sessions.'}
              {mode === 'verify' &&
                'Paste the verification token issued during registration to verify your account.'}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-5 rounded-lg border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200"
            >
              {error}
            </div>
          )}

          {infoMessage && (
            <div className="mb-5 flex items-start gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <span>{infoMessage}</span>
            </div>
          )}

          {devTokenNotice && (
            <div className="mb-5 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3.5 py-2.5 text-xs text-amber-100">
              <div className="font-medium text-amber-300">
                Development Reset Token (No SMTP configured)
              </div>
              <div className="mt-1 break-all font-mono text-[11px] text-slate-200">
                {devTokenNotice}
              </div>
            </div>
          )}

          {mode === 'login' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label
                  htmlFor="login-email"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Email Address
                </label>
                <input
                  id="login-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="trader@firm.com"
                  className="w-full rounded-lg border border-slate-800 bg-[#0B1018] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 outline-none transition-colors focus:border-[#D4AF37]/70"
                />
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label
                    htmlFor="login-password"
                    className="text-xs font-medium text-slate-300"
                  >
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => switchMode('forgot')}
                    className="text-xs text-slate-400 transition-colors hover:text-[#D4AF37]"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="w-full rounded-lg border border-slate-800 bg-[#0B1018] py-2.5 pl-3.5 pr-10 text-sm text-slate-100 placeholder:text-slate-600 outline-none transition-colors focus:border-[#D4AF37]/70"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              {mfaRequired && (
                <div>
                  <label
                    htmlFor="login-mfa"
                    className="mb-1.5 block text-xs font-medium text-[#D4AF37]"
                  >
                    Authenticator 6-Digit MFA Code
                  </label>
                  <input
                    id="login-mfa"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={6}
                    required
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                    placeholder="000000"
                    className="w-full rounded-lg border border-[#D4AF37]/50 bg-[#0B1018] px-3.5 py-2.5 font-mono text-sm tracking-[0.25em] text-slate-100 placeholder:text-slate-600 outline-none focus:border-[#D4AF37]"
                  />
                </div>
              )}

              <label className="flex cursor-pointer items-center gap-2.5 text-xs text-slate-400">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#D4AF37]"
                />
                <span>Keep session active for 30 days</span>
              </label>

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#D4AF37] px-4 py-2.5 text-sm font-semibold text-[#05070B] transition-colors hover:bg-[#e0be4e] disabled:opacity-50"
              >
                <span>{loading ? 'Authenticating...' : 'Sign In'}</span>
                <ArrowRight className="h-4 w-4" />
              </button>

              <div className="border-t border-slate-800/80 pt-4 text-xs text-slate-400">
                <div className="flex items-center justify-between">
                  <span>New to Keepline?</span>
                  <button
                    type="button"
                    onClick={() => switchMode('register')}
                    className="font-medium text-[#D4AF37] hover:underline"
                  >
                    Create an account
                  </button>
                </div>
                <div className="mt-2 flex items-center justify-between">
                  <span>Have a verification code?</span>
                  <button
                    type="button"
                    onClick={() => switchMode('verify')}
                    className="text-slate-300 hover:text-white hover:underline"
                  >
                    Verify email
                  </button>
                </div>
              </div>
            </form>
          )}

          {mode === 'register' && (
            <form onSubmit={handleRegister} className="space-y-4">
              <div>
                <label
                  htmlFor="reg-name"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Full Name
                </label>
                <input
                  id="reg-name"
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Alex Mercer"
                  className="w-full rounded-lg border border-slate-800 bg-[#0B1018] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 outline-none focus:border-[#D4AF37]/70"
                />
              </div>

              <div>
                <label
                  htmlFor="reg-email"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Email Address
                </label>
                <input
                  id="reg-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="alex@firm.com"
                  className="w-full rounded-lg border border-slate-800 bg-[#0B1018] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 outline-none focus:border-[#D4AF37]/70"
                />
              </div>

              <div>
                <label
                  htmlFor="reg-pass"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Password
                </label>
                <div className="relative">
                  <input
                    id="reg-pass"
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Min 8 chars, upper, lower & number"
                    className="w-full rounded-lg border border-slate-800 bg-[#0B1018] py-2.5 pl-3.5 pr-10 text-sm text-slate-100 placeholder:text-slate-600 outline-none focus:border-[#D4AF37]/70"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="reg-confirm"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Confirm Password
                </label>
                <input
                  id="reg-confirm"
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repeat password"
                  className="w-full rounded-lg border border-slate-800 bg-[#0B1018] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 outline-none focus:border-[#D4AF37]/70"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#D4AF37] px-4 py-2.5 text-sm font-semibold text-[#05070B] transition-colors hover:bg-[#e0be4e] disabled:opacity-50"
              >
                <span>{loading ? 'Creating Account...' : 'Create Paper Account'}</span>
                <ArrowRight className="h-4 w-4" />
              </button>

              <div className="border-t border-slate-800/80 pt-4 text-center text-xs text-slate-400">
                Already registered?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="font-medium text-[#D4AF37] hover:underline"
                >
                  Sign in
                </button>
              </div>
            </form>
          )}

          {mode === 'forgot' && (
            <form onSubmit={handleForgot} className="space-y-4">
              <div>
                <label
                  htmlFor="forgot-email"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Registered Email Address
                </label>
                <input
                  id="forgot-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-lg border border-slate-800 bg-[#0B1018] px-3.5 py-2.5 text-sm text-slate-100 outline-none focus:border-[#D4AF37]/70"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-lg bg-[#D4AF37] px-4 py-2.5 text-sm font-semibold text-[#05070B] hover:bg-[#e0be4e] disabled:opacity-50"
              >
                {loading ? 'Generating Token...' : 'Request Password Reset'}
              </button>
              <button
                type="button"
                onClick={() => switchMode('login')}
                className="w-full text-center text-xs text-slate-400 hover:text-slate-200"
              >
                Back to Sign In
              </button>
            </form>
          )}

          {mode === 'reset' && (
            <form onSubmit={handleReset} className="space-y-4">
              <div>
                <label
                  htmlFor="reset-token"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Reset Token
                </label>
                <input
                  id="reset-token"
                  type="text"
                  required
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-800 bg-[#0B1018] px-3.5 py-2.5 font-mono text-xs text-slate-100 outline-none focus:border-[#D4AF37]/70"
                />
              </div>
              <div>
                <label
                  htmlFor="reset-new-pass"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  New Password
                </label>
                <input
                  id="reset-new-pass"
                  type="password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Min 8 chars, upper, lower & number"
                  className="w-full rounded-lg border border-slate-800 bg-[#0B1018] px-3.5 py-2.5 text-sm text-slate-100 outline-none focus:border-[#D4AF37]/70"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-lg bg-[#D4AF37] px-4 py-2.5 text-sm font-semibold text-[#05070B] hover:bg-[#e0be4e] disabled:opacity-50"
              >
                {loading ? 'Updating Password...' : 'Reset Password'}
              </button>
              <button
                type="button"
                onClick={() => switchMode('login')}
                className="w-full text-center text-xs text-slate-400 hover:text-slate-200"
              >
                Back to Sign In
              </button>
            </form>
          )}

          {mode === 'verify' && (
            <form onSubmit={handleVerifyEmail} className="space-y-4">
              <div>
                <label
                  htmlFor="verify-token"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Verification Token
                </label>
                <input
                  id="verify-token"
                  type="text"
                  required
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-800 bg-[#0B1018] px-3.5 py-2.5 font-mono text-xs text-slate-100 outline-none focus:border-[#D4AF37]/70"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-lg bg-[#D4AF37] px-4 py-2.5 text-sm font-semibold text-[#05070B] hover:bg-[#e0be4e] disabled:opacity-50"
              >
                {loading ? 'Verifying...' : 'Verify Email'}
              </button>
              <button
                type="button"
                onClick={() => switchMode('login')}
                className="w-full text-center text-xs text-slate-400 hover:text-slate-200"
              >
                Back to Sign In
              </button>
            </form>
          )}

          {/* Security & Infrastructure Transparency Footer */}
          <div className="mt-8 flex items-center justify-between border-t border-slate-800/60 pt-4 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5 text-slate-500" />
              <span>scrypt + HMAC server sessions</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-slate-500" />
              <span>Google Auth requires OAuth setup</span>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
