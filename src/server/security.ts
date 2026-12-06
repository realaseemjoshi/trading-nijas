import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import type { User, UserRole } from './types.ts';
import { readState, updateState } from './store.ts';

const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');
export const SESSION_COOKIE_NAME = 'keepline_session';

export function getSessionSecret(): string {
  return process.env.SESSION_SECRET || EPHEMERAL_FALLBACK_SECRET;
}

export function isHttpsRequest(req: Request): boolean {
  const xfProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  return req.secure || xfProto === 'https';
}

export function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function setSessionCookie(
  res: Response,
  req: Request,
  rawToken: string,
  rememberMe: boolean
): void {
  const maxAgeSec = (rememberMe ? 30 : 1) * 24 * 60 * 60;
  const https = isHttpsRequest(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    'HttpOnly',
    https ? 'Secure' : '',
    https ? 'SameSite=None' : 'SameSite=Lax',
    https ? 'Partitioned' : '',
  ].filter(Boolean);
  res.append('Set-Cookie', attrs.join('; '));
}

export function clearSessionCookie(res: Response, req: Request): void {
  const https = isHttpsRequest(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
    https ? 'Secure' : '',
    https ? 'SameSite=None' : 'SameSite=Lax',
    https ? 'Partitioned' : '',
  ].filter(Boolean);
  res.append('Set-Cookie', attrs.join('; '));
}

export function securityHeadersMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  // Never emit X-Frame-Options so AI Studio cross-origin iframe preview stays functional;
  // use CSP frame-ancestors instead.
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=(), payment=()'
  );

  if (isHttpsRequest(req)) {
    res.setHeader(
      'Strict-Transport-Security',
      'max-age=31536000; includeSubDomains'
    );
  }

  if (req.path.startsWith('/api')) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; frame-ancestors 'none'"
    );
  } else {
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com data:",
        "img-src 'self' data: https:",
        "connect-src 'self' ws: wss: https:",
        "frame-ancestors 'self' https://aistudio.google.com https://*.google.com",
      ].join('; ')
    );
  }

  next();
}

export function hashPassword(password: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString('hex');
    crypto.scrypt(password, salt, 64, (err, derivedKey) => {
      if (err) return reject(err);
      resolve(`${salt}:${derivedKey.toString('hex')}`);
    });
  });
}

export function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const [salt, keyHex] = storedHash.split(':');
    if (!salt || !keyHex) return resolve(false);
    const keyBuf = Buffer.from(keyHex, 'hex');
    crypto.scrypt(password, salt, 64, (err, derivedKey) => {
      if (err) return reject(err);
      if (keyBuf.length !== derivedKey.length) return resolve(false);
      resolve(crypto.timingSafeEqual(keyBuf, derivedKey));
    });
  });
}

export function generateToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function hashToken(rawToken: string): string {
  return crypto
    .createHmac('sha256', getSessionSecret())
    .update(rawToken)
    .digest('hex');
}

export function deriveSessionCsrfToken(sessionId: string, tokenHash: string): string {
  return crypto
    .createHmac('sha256', getSessionSecret())
    .update(`csrf:${sessionId}:${tokenHash}`)
    .digest('hex');
}

export function validateEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

export function validatePasswordStrength(password: string): string | null {
  if (typeof password !== 'string' || password.length < 8) {
    return 'Password must be at least 8 characters long.';
  }
  if (password.length > 128) {
    return 'Password must not exceed 128 characters.';
  }
  if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)) {
    return 'Password must include uppercase, lowercase, and numeric characters.';
  }
  return null;
}

export function validateSafeUrl(input?: string): string | undefined {
  if (!input || !input.trim()) return undefined;
  const trimmed = input.trim();
  if (trimmed.startsWith('/assets/') || trimmed.startsWith('/src/assets/')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function logEvent(
  level: 'info' | 'warn' | 'error',
  event: string,
  meta: Record<string, unknown> = {}
): void {
  const payload = {
    ts: new Date().toISOString(),
    level,
    event,
    ...meta,
  };
  if (level === 'error') {
    console.error(JSON.stringify(payload));
  } else {
    console.log(JSON.stringify(payload));
  }
}

// Sliding window rate limiter for sensitive auth & mutation routes
export function createRateLimiter(windowMs: number, maxAttempts: number) {
  const buckets = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.ip || 'unknown'}:${req.path}`;
    const now = Date.now();
    const history = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);

    if (history.length >= maxAttempts) {
      logEvent('warn', 'rate_limit_exceeded', { path: req.path, ip: req.ip });
      return res.status(429).json({
        error: 'Too many requests. Please wait before trying again.',
      });
    }

    history.push(now);
    buckets.set(key, history);
    next();
  };
}

// Account-level brute-force lockout protection
const failedLoginTracker = new Map<string, { count: number; lockedUntil: number }>();

export function checkLoginLockout(email: string): number {
  const entry = failedLoginTracker.get(email);
  if (!entry) return 0;
  if (entry.lockedUntil > Date.now()) {
    return Math.ceil((entry.lockedUntil - Date.now()) / 1000);
  }
  if (entry.lockedUntil > 0) {
    failedLoginTracker.delete(email);
  }
  return 0;
}

export function recordFailedLoginAttempt(email: string): boolean {
  const prev = failedLoginTracker.get(email) ?? { count: 0, lockedUntil: 0 };
  const nextCount = prev.count + 1;
  const lockedUntil = nextCount >= 5 ? Date.now() + 5 * 60 * 1000 : 0;
  failedLoginTracker.set(email, { count: nextCount, lockedUntil });
  return lockedUntil > 0;
}

export function clearFailedLoginAttempts(email: string): void {
  failedLoginTracker.delete(email);
}

/**
 * Verifies same-origin for mutating API requests (Origin/Referer vs Host) and
 * prevents simple HTML form CSRF on unauthenticated auth endpoints.
 */
export function verifyOriginAndContentType(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!req.path.startsWith('/api')) return next();
  if (req.path === '/api/payments/webhook') return next();
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return next();
  }

  const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();

  const origin = req.headers.origin;
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (hostHeader && originHost !== hostHeader) {
        logEvent('warn', 'csrf_origin_mismatch', { originHost, hostHeader, path: req.path });
        res.status(403).json({ error: 'Cross-origin request blocked by CSRF protection.' });
        return;
      }
    } catch {
      res.status(403).json({ error: 'Invalid request Origin header.' });
      return;
    }
  } else if (req.headers.referer) {
    try {
      const refHost = new URL(req.headers.referer).host.toLowerCase();
      if (hostHeader && refHost !== hostHeader) {
        logEvent('warn', 'csrf_referer_mismatch', { refHost, hostHeader, path: req.path });
        res.status(403).json({ error: 'Cross-origin referer blocked by CSRF protection.' });
        return;
      }
    } catch {
      res.status(403).json({ error: 'Invalid Referer header.' });
      return;
    }
  }

  // Enforce JSON or custom XMLHttpRequest header on state-changing API calls,
  // while allowing raw binary media uploads to /api/admin/courses/:id/media
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  const xRequestedWith = String(req.headers['x-requested-with'] || '');
  const isCourseMediaUpload =
    /^\/api\/admin\/courses\/[^/]+\/media$/.test(req.path) &&
    (contentType.startsWith('image/') ||
      contentType.startsWith('video/') ||
      contentType === 'application/octet-stream');
  if (
    !isCourseMediaUpload &&
    req.body !== undefined &&
    !contentType.includes('application/json') &&
    xRequestedWith !== 'XMLHttpRequest'
  ) {
    res.status(415).json({ error: 'Unsupported content type for API mutation.' });
    return;
  }

  next();
}

export interface AuthenticatedRequest extends Request {
  authUser?: User;
  authSessionId?: string;
  authViaCookie?: boolean;
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  const header = req.headers.authorization;
  const cookies = parseCookies(req);
  const bearerToken =
    header && header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
  const cookieToken = cookies[SESSION_COOKIE_NAME] || '';

  const rawToken = bearerToken || cookieToken;
  const usedCookie = Boolean(cookieToken);

  if (!rawToken) {
    return res.status(401).json({ error: 'Authentication required.' });
  }

  const tokenHash = hashToken(rawToken);
  const state = await readState();
  const session = state.sessions.find((s) => s.tokenHash === tokenHash);

  if (!session) {
    if (usedCookie) clearSessionCookie(res, req);
    return res.status(401).json({ error: 'Session not found or expired.' });
  }

  if (new Date(session.expiresAt).getTime() <= Date.now()) {
    await updateState((draft) => {
      draft.sessions = draft.sessions.filter((s) => s.id !== session.id);
    });
    if (usedCookie) clearSessionCookie(res, req);
    return res.status(401).json({ error: 'Session expired. Please sign in again.' });
  }

  // Enforce synchronizer CSRF token verification on state-changing requests authenticated via cookie
  if (
    usedCookie &&
    req.method !== 'GET' &&
    req.method !== 'HEAD' &&
    req.method !== 'OPTIONS'
  ) {
    const csrfHeader = String(req.headers['x-csrf-token'] || '').trim();
    if (!csrfHeader || hashToken(csrfHeader) !== session.csrfTokenHash) {
      logEvent('warn', 'csrf_token_invalid', {
        userId: session.userId,
        path: req.path,
      });
      return res.status(403).json({ error: 'Invalid or missing CSRF token.' });
    }
  }

  const user = state.users.find((u) => u.id === session.userId);
  if (!user) {
    return res.status(401).json({ error: 'Account no longer exists.' });
  }

  if (user.status === 'suspended') {
    return res.status(403).json({ error: 'Account is suspended. Contact an administrator.' });
  }

  req.authUser = user;
  req.authSessionId = session.id;
  req.authViaCookie = usedCookie;
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.authUser) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if (!roles.includes(req.authUser.role)) {
      return res.status(403).json({ error: 'Insufficient permissions for this action.' });
    }
    next();
  };
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateTotpSecret(): string {
  const bytes = crypto.randomBytes(20);
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

function decodeBase32(secret: string): Buffer {
  const cleaned = secret.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpCode(secret: string, windowOffset = 0): string {
  const key = decodeBase32(secret);
  const counter = Math.floor(Date.now() / 1000 / 30) + windowOffset;
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(secret: string, submitted: string): boolean {
  const clean = String(submitted || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean)) return false;
  for (const offset of [-1, 0, 1]) {
    const expected = generateTotpCode(secret, offset);
    if (crypto.timingSafeEqual(Buffer.from(clean), Buffer.from(expected))) {
      return true;
    }
  }
  return false;
}

export function createWsTicket(userId: string, sessionId: string): string {
  const exp = Date.now() + 30 * 60 * 1000;
  const payload = Buffer.from(JSON.stringify({ userId, sessionId, exp }), 'utf8').toString(
    'base64url'
  );
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(`ws:${payload}`)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyWsTicket(
  ticket: string
): { userId: string; sessionId: string } | null {
  try {
    const [payload, sig] = String(ticket || '').split('.');
    if (!payload || !sig) return null;
    const expectedSig = crypto
      .createHmac('sha256', getSessionSecret())
      .update(`ws:${payload}`)
      .digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const parsed = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8')
    ) as { userId?: string; sessionId?: string; exp?: number };
    if (!parsed.userId || !parsed.sessionId || !parsed.exp || parsed.exp < Date.now()) {
      return null;
    }
    return { userId: parsed.userId, sessionId: parsed.sessionId };
  } catch {
    return null;
  }
}
