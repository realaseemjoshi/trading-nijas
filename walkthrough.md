# Security Summary

KEEPLINE has been upgraded with defense-in-depth protections covering session management, cross-site request forgery (CSRF), brute-force resistance, market-data integrity, role-based access control, and browser security headers. Every verification claim below is backed by the automated end-to-end suite (`npm test`) and dependency security scan (`bun audit`).

## Threat Model

1. **Entry Points & Trust Boundaries**
   - **Browser SPA (`/`)**: Untrusted user input enters through React forms and chart interactions and communicates over JSON HTTP (`credentials: 'include'`) and a public market WebSocket (`/ws`).
   - **REST API (`/api/*`)**: Strict JSON boundary (`express.json({ limit: '1mb' })`) behind security headers, origin verification, and per-route authentication/authorization checks.
   - **WebSocket Market Channel (`/ws`)**: Read-only broadcast stream carrying strictly public market quotes (`market_tick`) and provider health (`market_health`); no private user orders, alerts, or account identifiers are broadcast.
   - **External Market Adapters (`Coinbase Exchange Public REST + WebSocket`, `Alpaca Market Data`, `Twelve Data`)**: Server-side outbound-only feeds; API keys stay exclusively in server environment variables and are never exposed to the browser or API responses.

2. **Public vs. Authenticated & Privileged Routes**
   - **Public routes**: `/api/health`, `/api/auth/register`, `/api/auth/login`, `/api/auth/verify-email`, `/api/auth/forgot-password`, and `/api/auth/reset-password` (auth endpoints are protected by sliding-window rate limits).
   - **Authenticated member routes**: `/api/auth/me`, `/api/auth/rotate`, `/api/auth/logout`, `/api/auth/change-password`, `/api/auth/settings`, and all `/api/trading/*`, `/api/academy/*`, `/api/drills/*`, `/api/strategies/*`, `/api/backtests/*`, `/api/journal/*`, `/api/progression/*`, `/api/leaderboards`, and `/api/community/*` routes enforce `requireAuth`.
   - **Moderator / Admin routes**: `/api/admin/overview` and `/api/admin/reports/:id` require `admin` or `moderator` role; `/api/admin/users/:id/status` requires `admin` role.

3. **Session & Credential Lifecycle**
   - Passwords are salted per user and hashed with `crypto.scrypt`, verified with `crypto.timingSafeEqual`.
   - Session tokens are generated with 32 bytes of cryptographic randomness, stored server-side only as keyed `HMAC-SHA256` hashes, and delivered via `HttpOnly` cookies (`keepline_session`; `Secure; SameSite=None; Partitioned` over HTTPS, `SameSite=Lax` over local HTTP). Browser storage (`localStorage` / `sessionStorage`) is never used for session tokens.
   - Sessions rotate atomically—immediately invalidating the prior token hash—on explicit rotation (`POST /api/auth/rotate`), password changes (`POST /api/auth/change-password`, which also revokes other devices while preserving unrelated users' sessions), and administrator role promotion (`POST /api/admin/claim`).

4. **CSRF & Origin Enforcement**
   - All mutating `/api/*` requests validate `Origin` (or `Referer`) host matching against the request `Host` / `X-Forwarded-Host` and require `application/json` or `X-Requested-With: XMLHttpRequest` to block simple cross-site HTML form submissions.
   - Cookie-authenticated state-changing requests additionally require a per-session `X-CSRF-Token` header verified against the server-stored `csrfTokenHash` (derived deterministically from `sessionId`, `tokenHash`, and the server secret so multi-tab `GET /api/auth/me` hydration never invalidates an active tab).

5. **Cross-User Isolation & Access Control**
   - Watchlists, orders, positions, journal entries, custom strategies, backtest runs, price alerts, chart drawings, and session revocations filter strictly by `req.authUser.id` and return `404` when targeting another user's resource ID.
   - Administrator bootstrap (`POST /api/admin/claim`) either checks `ADMIN_PASSCODE` using constant-time comparison or restricts self-claim strictly to the first-ever admin when no passcode is configured.

6. **Input Validation & Safe URL Handling**
   - Email format, password complexity (8–128 chars with upper/lower/digit), trading quantities, stop-loss/take-profit geometry, strategy parameters, and post lengths are validated server-side.
   - Journal screenshot URLs accept only `https://` URLs or local asset paths, rejecting `javascript:` and `data:` schemes with `400`.

7. **Security Headers & Content Security Policy**
   - Global responses set `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, and `Strict-Transport-Security` on HTTPS.
   - `/api/*` responses enforce `Cache-Control: no-store` and `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`.
   - SPA HTML responses enforce a CSP permitting only self and trusted preview origins in `frame-ancestors` (`'self' https://aistudio.google.com https://*.google.com`) rather than `X-Frame-Options` so embedded preview stays functional.

8. **Brute-Force & Rate-Limiting Protections**
   - Sensitive auth endpoints share a 30-requests-per-15-minute sliding window limiter per client IP and path.
   - Account-level login protection tracks consecutive failed sign-in attempts across both existing and nonexistent accounts and temporarily locks logins for 5 minutes (`429`) upon the 5th failed attempt, resetting cleanly only after a successful login or an expired lockout window.

9. **Market-Data Integrity & Honest Failure Handling**
   - Synthetic random price generators and simulated equity histories have been completely removed.
   - Orders against `DATA UNAVAILABLE` or `DISCONNECTED` instruments, market orders against `MARKET CLOSED` equities, and backtests lacking at least 30 real historical bars are rejected (`400`); non-market equity orders placed while markets are closed remain `pending` without immediate fills.
   - Fresh accounts with zero trades return `equityCurve: []` rather than fabricated performance points.

10. **Persistence Boundary (Honest Disclosure)**
    - Application state currently persists through a serialized atomic JSON file (`src/server/store.ts`, `.data/keepline-store.json`) using temp-file-and-rename writes. Managed relational storage (Cloud SQL PostgreSQL) requires explicit interactive provisioning approval from the user before schema migration is executed.

11. **Audit Logging & Operational Visibility**
    - Authentication outcomes, lockouts, session rotations, password changes, paper account resets, admin promotions, content reports, and moderation actions append structured records to `auditLogs` and structured JSON server logs without printing sensitive secrets or passwords.

## PoC Verification

Verified via `npm test` (`8/8` passing in `src/server/__tests__/keepline.test.ts`), `bun audit` (`0` known vulnerabilities across 262 packages), TypeScript lint (`npm run lint`), and production Vite build (`npm run build`):

- **Cookie & CSRF Rejection**: Registering or signing in issues an `HttpOnly` `keepline_session` cookie; cookie-authenticated `POST /api/trading/watchlists` without `X-CSRF-Token` or with a forged cross-site `Origin: https://evil-attacker.example` header is rejected with `403`.
- **Session Rotation & Old Token Revocation**: Calling `POST /api/auth/rotate`, `POST /api/auth/change-password`, or `POST /api/admin/claim` issues fresh session/CSRF tokens and immediately causes `GET /api/auth/me` or `/api/admin/overview` using the pre-rotation token to fail with `401`. Changing User B's password preserves User A's active session.
- **Brute-Force Lockout**: Submitting 5 consecutive invalid passwords to `POST /api/auth/login` triggers a `429` lockout on the 5th attempt.
- **Cross-User & Privilege Isolation**: User B attempting `DELETE /api/trading/watchlists/:id` or `POST /api/trading/positions/:id/close` on User A's resources receives `404`; accessing `GET /api/admin/overview` without admin role returns `403`.
- **Input & Market-Integrity Enforcement**: Submitting `screenshotUrl: "javascript:alert(1)"` to `POST /api/journal` returns `400`. Market orders on `DATA UNAVAILABLE` (`NVDA`) or `MARKET CLOSED` (`AAPL`), over-leveraged orders, inverted stop-loss geometry, and backtests on unavailable symbols all return `400`, while valid `BTC-USD` live trades and causal backtests succeed and new accounts report `equityCurve: []`.

## Remaining Production Prerequisites

- Approve and provision Cloud SQL PostgreSQL (and migrate `src/server/store.ts` from JSON persistence) before scaling to multi-instance production traffic.
- Configure `APCA_API_KEY_ID` / `APCA_API_SECRET_KEY` (or `TWELVEDATA_API_KEY`) in server environment variables to activate live/delayed US equity and FX feeds alongside the out-of-the-box Coinbase Exchange crypto feed, and run an independent penetration test prior to live external launch.
