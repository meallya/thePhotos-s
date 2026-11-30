# ThePhoto's Security Audit & Hardening Report

## 1. Scope & Architecture Overview

ThePhoto's is a React + Vite client-side photobooth deployed on Vercel with Node.js Serverless Functions under `api/`:

- `api/email.js` & `api/whatsapp.js` (currently hard-disabled via `rejectPhotoDelivery()` returning `410 Gone`)
- `api/together/[action].js` (Together Mode room management, signaling, countdown sync, and temporary couple capture storage)
- Static SPA served via `dist/` with Vercel rewrites in `vercel.json`

## 2. Security Audit Findings & Hardening Implemented

### Infrastructure & HTTP Headers (`vercel.json`)
- **Finding:** `vercel.json` previously contained no security headers (`Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`).
- **Fix:** Added strict response headers for `/(.*)` and `Cache-Control: no-store, max-age=0` for `/api/(.*)`:
  - `Content-Security-Policy`: `default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-src 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; upgrade-insecure-requests`
  - `Strict-Transport-Security`: `max-age=63072000; includeSubDomains; preload`
  - `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Cross-Origin-Opener-Policy: same-origin`
  - `Permissions-Policy`: `camera=(self), microphone=(self), geolocation=(), payment=(), usb=()`

### API & CSRF Protection (`src/server/security.js`, `src/server/delivery.js`, `api/*.js`)
- **Finding:** `getClientIp()` trusted `x-forwarded-for` without IP format validation or Vercel edge-priority `x-vercel-forwarded-for`. State-changing `POST` endpoints lacked same-origin checks (`Origin` / `Sec-Fetch-Site`) and `nosniff` headers on error responses.
- **Fix:**
  - Added `getTrustedClientIp()` preferring `x-vercel-forwarded-for`, validating IP syntax via `node:net` `isIP()`, and hashing rate-limit keys with SHA-256 + configurable `RATE_LIMIT_SALT`.
  - Added `assertSameOriginRequest()` rejecting cross-site/cross-origin `POST`/`PUT`/`PATCH`/`DELETE` requests with `403`.
  - Enforced `applyApiSecurityHeaders()` on all JSON/error API responses.

### Input, Email & Upload Validation (`src/lib/deliveryValidation.js`, `src/server/delivery.js`, `src/server/togetherHandlers.js`)
- **Finding:** `normalizeEmailAddress()` allowed commas and angle-bracket characters (`<`, `>`, `,`, `;`, `"`) when no whitespace was present. `readPngBody()` checked only the 8-byte PNG signature without verifying chunk headers.
- **Fix:**
  - Hardened `normalizeEmailAddress()` to reject control chars, delimiters, quotes, angle brackets, and consecutive dots (`..`).
  - Strengthened `readPngBody()` to require `MIN_PNG_BYTES >= 24` and the `IHDR` chunk at bytes 12..15.
  - Enforced strict JPEG (`FF D8 FF`) and PNG (`89 50 4E 71 ... IHDR`) magic-byte inspection plus a 1.5 MB byte cap on Together Mode captures (`validateCaptureImageDataUrl()`), blocking SVG/HTML/XSS payloads.

### Together Mode Authorization & Signaling Security
- **Room Identifiers & Tokens:** Rooms use 96-bit CSPRNG URL-safe IDs (`generateRoomId()`). Participant credentials use 256-bit CSPRNG bearer tokens; only SHA-256 hashes are stored server-side and verified with `timingSafeEqual`.
- **Atomic 2-Participant Enforcement:** Guest joins execute an atomic Redis Lua script (`JOIN_ROOM_LUA`) so concurrent join races cannot exceed 2 participants (`409 ROOM_FULL`).
- **Server-Derived Roles:** Client-supplied roles or sender IDs are ignored; `host` vs `guest` is derived exclusively from the verified token hash.
- **TURN Secret Protection:** TURN credentials (`TURN_SHARED_SECRET` HMAC or `TURN_USERNAME`/`TURN_CREDENTIAL`) remain strictly server-side and are exposed only to authenticated room members via `GET /api/together/ice`.

### Secrets & Dependencies
- `.gitignore` excludes `.env`, `.env.*`, `.vercel`, `*.key`, `*.pem`, `*.db`, `*.sqlite`.
- No secrets exist in tracked files; `npm audit` reports `0` known vulnerabilities across 122 installed packages.

## 3. Remaining Risks & Operational Notes

1. **Redis & TURN Environment Provisioning:** `vercel env ls` confirms no environment variables are currently provisioned on the Vercel project (`thephotos`). Until `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are configured, Together Mode fails closed with `503`. Until `TURN_URLS` and TURN credentials are set, WebRTC uses public STUN only, which may fail across strict symmetric NATs.
2. **Bearer Token in `sessionStorage`:** Room session tokens are stored in `sessionStorage` to support refresh/reconnect within the 30-minute TTL without putting secrets in URLs. While protected by strict CSP (`script-src 'self'`), any future third-party script injection would risk token access.
3. **Client-Side Captured Media Trust:** Together Mode accepts partner JPEG/PNG frames sized `<= 1.5 MB`; both participants see each other's uploaded frames within the private room until the 30-minute TTL expires or the host closes the room.
4. **Unused `SpotifyEmbed.jsx` Component:** `SpotifyEmbed.jsx` remains in the repository (covered by existing tests) though unmounted; if ever re-enabled, `vercel.json` CSP would need explicit `https://open.spotify.com` allowances.
