# thePhoto's

A retro-inspired browser photobooth built with React, Vite, and Vercel Serverless Functions.

## Modes & Features

### Solo Studio
- Live retro camera booth with front/back camera flip (`user` / `environment`), hardware torch + smooth pre-capture screen flash, and countdown (`3, 2, 1`).
- Configurable 1–4 photo sessions with per-shot retake.
- Balanced vertical (`564×390` slots) and horizontal (`506×350` slots) photo strip layouts.
- Custom frames, 12 preset paper colors + custom color picker, paper texture grain, border styles, film presets, caption, date stamp, and 1×–3× PNG export.
- A dedicated **My Frames** area ready for transparent PNG overlays.
- Built-in local vinyl soundtrack player.

### Together Mode (LDR Photobooth)
- Private two-person photobooth rooms with 96-bit room IDs, 30-minute auto-expiry, and atomic max-2 participant enforcement.
- Live WebRTC video & optional voice/video call with server-authenticated WebSocket signaling and Upstash Redis Pub/Sub fan-out.
- Redis-backed room state, temporary photo storage, TTL cleanup, and rate limits; Redis credentials remain server-side.
- Server-authoritative synchronized countdown and dual photo capture.
- Dedicated Couple Photo Strip (2-column vertical or 2-row horizontal) reusing the retro frame, paper, filter, editor, and PNG export pipeline.

## Run Locally

Requires Node.js 24.x.

```bash
npm install
npm run dev
```

For full serverless function parity including Together Mode (`/api/together/*`), configure `.env.local` based on `.env.example` (with Upstash Redis credentials) and run either `npm run dev` or `vercel dev`.

## Verification

```bash
npm test
npm run build
```

## Documentation

- [Security Audit & Hardening Report](docs/SECURITY.md)
- [Together Mode Architecture, API & Deployment Guide](docs/TOGETHER_MODE.md)
- [Adding custom PNG frames](docs/CUSTOM_FRAMES.md)
