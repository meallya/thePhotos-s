# Together Mode (LDR Photobooth) Documentation

## 1. Architecture Overview

Together Mode is architecturally separated from Solo Photobooth:
- **Frontend Coordinator:** `src/components/together/TogetherMode.jsx`
  - `TogetherLobby.jsx` — Create room (`1–4` moments) or join via Room ID / `?mode=together&room=<roomId>`
  - `TogetherBooth.jsx` — Dual live video tiles, independent mic/camera/call/flip controls, ready indicator, synchronized countdown overlay, and moment capture filmstrip
  - `TogetherCustomization.jsx` — Couple strip preview, vertical (`2-col`) / horizontal (`2-row`) layout switch, frame/paper/filter/editor reuse, View Photo lightbox, and PNG export
- **Client Hook & Libs:**
  - `src/hooks/useTogetherRoom.js` — Room lifecycle, RTT-compensated clock sync, WebRTC `RTCPeerConnection` (polite guest / impolite host negotiation), independent media toggles, and synchronized capture
  - `src/lib/togetherApi.js` — Authenticated fetch client and `sessionStorage` persistence
  - `src/lib/coupleStrip.js` — `calculateCoupleStripLayout()` and `renderCouplePhotoStrip()`
- **Backend (Vercel Functions + Upstash Redis REST):**
  - `api/together/[action].js` — Single dynamic Vercel Function dispatching `/api/together/*`
  - `api/together/socket.js` — Authenticated WebSocket Function for WebRTC signaling. Browsers send the room token in the first WebSocket frame, never in the URL.
  - `src/server/togetherHandlers.js` — Validation, RBAC (`host` vs `guest`), rate limiting, countdown state machine, and image upload verification
  - `src/server/togetherSignaling.js` — Origin/auth checks, bounded signaling payloads, and WebSocket lifecycle/reconnect handling
  - `src/server/togetherStore.js` — Upstash Redis REST store with 30-minute TTLs, atomic Lua guest-join, and Pub/Sub signaling; `MemoryTogetherStore` is used solely in tests

## 2. API Reference (`/api/together/[action]`)

All state-changing endpoints enforce same-origin checks (`assertSameOriginRequest`), `no-store` cache headers, and Upstash Redis sliding-window rate limits. Authenticated HTTP endpoints require `Authorization: Bearer <token>`.

| Endpoint | Method | Auth | Purpose |
|---|---|---|---|
| `/api/together/rooms` | `POST` | Public (rate-limited) | Create room (`name`, `photoCount`), returns `roomId`, `host` `token`, and snapshot |
| `/api/together/join` | `POST` | Public (rate-limited) | Atomically join room as `guest` (max 2 participants; returns `409 ROOM_FULL` if occupied) |
| `/api/together/state?roomId=...` | `GET` | Bearer token | Refresh presence heartbeat and read authoritative room state / `serverTime` (state sync only; not signaling) |
| `/api/together/heartbeat` | `POST` | Bearer token | Update `ready`, `audioEnabled`, `videoEnabled`, `callActive` |
| `/api/together/leave` | `POST` | Bearer token | Mark participant disconnected and cancel any running countdown |
| `/api/together/close` | `POST` | Host only | Broadcast room closure, then delete room state and temporary photos |
| `/api/together/socket` | WebSocket | Auth frame | Realtime WebRTC signaling; first frame is `{ "type": "auth", "roomId": "...", "token": "..." }`, subsequent frames are `{ "type": "signal", "signal": { "type": "offer|answer|ice-candidate|bye", "payload": {} } }` |
| `/api/together/ice?roomId=...` | `GET` | Bearer token | Return STUN and time-limited TURN ICE server configuration |
| `/api/together/countdown` | `POST` | Host only | Start server-authoritative countdown (`shotIndex`, optional `retake`) once both participants are connected and ready |
| `/api/together/capture` | `POST` | Bearer token | Submit validated JPEG/PNG photo (or `failed: true`) bound to `sessionId + shotIndex` |
| `/api/together/photo?roomId=...&shotIndex=...&role=...` | `GET` | Bearer token | Fetch a captured host/guest photo for an authorized room participant |

## 3. Environment Variables

Configure these in Vercel Project Settings (**Production** and **Preview** environments should use separate Redis databases and secrets):

- `UPSTASH_REDIS_REST_URL` *(required)* — HTTPS Upstash Redis REST endpoint
- `UPSTASH_REDIS_REST_TOKEN` *(required)* — Upstash Redis REST token
- `RATE_LIMIT_SALT` *(recommended)* — Server salt for hashed IP rate-limit keys
- `ALLOWED_ORIGINS` *(optional)* — Comma-separated extra hosts allowed for cross-host preview domains
- `STUN_URLS` *(optional)* — Comma-separated STUN URLs (defaults to Google public STUN)
- `TURN_URLS` *(optional)* — Comma-separated `turn:` / `turns:` relay URLs
- `TURN_SHARED_SECRET` *(recommended if TURN enabled)* — HMAC shared secret for ephemeral TURN REST credentials
- `TURN_USERNAME` & `TURN_CREDENTIAL` *(optional alternative to `TURN_SHARED_SECRET`)*

See `.env.example` for the complete template. Never commit `.env` or `.env.local` files.
Both Upstash variables are validated server-side and must be provided together. Never prefix them with `VITE_`, expose them to the browser, or place credentials in a WebSocket URL. The client presents its per-room participant token only in the initial WebSocket message over same-origin `wss://`.

## 4. Storage, TTL, and realtime signaling

- Room records are created with `SET NX` and expire after 30 minutes. Temporary JPEG/PNG captures also have a TTL no longer than the room lifetime; no permanent photo file is stored in Redis.
- Guest assignment is a single Lua script that checks room status/expiry and claims the guest slot atomically. Concurrent joins cannot exceed the two-participant limit.
- Participant updates, leaving, countdown creation, and capture recording use Lua mutations against the current room value. Concurrent heartbeats cannot overwrite another participant's state; simultaneous photo submissions update their separate capture slots and photo keys atomically.
- Room and temporary photo writes retain only the remaining room TTL. Capture metadata and its temporary photo are written in one Redis script; no permanent photo file is stored in Redis.
- WebRTC SDP/ICE messages are sent over an authenticated Vercel WebSocket Function. The function validates every message and uses the server-only Upstash REST Pub/Sub client to fan out messages to the other participant's function instance. No signaling messages are placed in Redis lists and drained by client polling.
- The HTTP `/state` endpoint is still periodically read for room status and synchronized capture state; it is not used to deliver WebRTC signaling.
- Vercel WebSocket connections are configured with a 300-second function duration and may close at that limit; the client reconnects with backoff and reauthenticates using its room token.
- Redis connection and configuration failures fail closed with a service-unavailable response. They do not fall back to process-local room storage.

## 5. Vercel Deployment Instructions

1. Provision an Upstash Redis integration via Vercel Marketplace (`vercel integration add upstash`) or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` separately for Production and Preview environments.
2. Optionally configure `TURN_URLS` + `TURN_SHARED_SECRET` (e.g., Cloudflare Calls TURN, Metered, or coturn) for reliable WebRTC calls across strict NAT/mobile networks.
3. Verify locally with `npm test && npm run build`.
4. Deploy when explicitly ready via `vercel deploy --prod` or Git push to production branch.

## 6. Testing Documentation

Run the automated test suite (`node --test`) and production build:

```bash
npm test
npm run build
```

Test suites:
- `tests/securityHardening.test.js` — `vercel.json` headers, CSP, email sanitization, PNG IHDR checks, CSRF & IP validation
- `tests/togetherMode.test.js` — Fail-closed Redis configuration, unpredictable room IDs, atomic 2-participant cap, RBAC (`host` vs `guest`), WebSocket Pub/Sub signaling validation, duplicate capture protection, expiration cleanup, TURN HMAC generation, and couple strip PNG rendering
- `tests/horizontalAndCameraRevisions.test.js` — Balanced horizontal frame (`506×350`) and enlarged camera preview (`880px` / `659:379`)
- `tests/cameraAndFilterRevisions.test.js` — Camera flip, mirroring, flash/torch, numeric status, responsive paper color grid, custom color picker
- `tests/batchRevision.test.js`, `tests/photobooth.test.js`, `tests/retroExperience.test.js`, `tests/finalPreview.test.js`, `tests/directDelivery.test.js`, `tests/tutorial.test.js` — Solo photobooth regression coverage
