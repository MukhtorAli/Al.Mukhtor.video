# AI Video Generator

Responsive multilingual (Russian, Uzbek, English) frontend prototype plus a provider-neutral Node.js API scaffold.

## Current status

- [x] Responsive frontend and multilingual video prompt form
- [x] Prompt settings: aspect ratio, duration, style, quality
- [x] Node.js HTTP API scaffold with health endpoint
- [x] Request validation and automated validation tests
- [x] Provider adapter boundary and safe environment template
- [ ] Real video model integration (paid provider not authorized; no API key configured)
- [ ] Persistent job queue, database, authentication, and video storage
- [x] Frontend-to-backend request flow (provider remains intentionally unconfigured)
- [ ] Deployment, production hardening, and end-to-end tests
- [x] Provider pricing comparison and integration requirements (`docs/provider-selection.md`)
- [x] Test that the provider boundary fails closed when no provider is configured

## Run locally

Requires Node.js 20 or newer.

```bash
npm test
npm start
```

The app and API are served together at `http://127.0.0.1:3000` by default. Open that address in your browser after running `npm start`.

- Health check: `GET /api/health`
- Generation contract: `POST /api/generations`

Example request:

```json
{
  "prompt": "A cinematic mountain sunrise",
  "aspect_ratio": "16:9",
  "duration_seconds": 5,
  "style": "cinematic",
  "quality": "standard"
}
```

Until a video provider adapter is implemented and configured, `POST /api/generations` returns HTTP 503 with `VIDEO_PROVIDER_NOT_CONFIGURED`. This is intentional: the API does not create fake jobs or claim to generate videos.

Copy `.env.example` to `.env` only for local configuration. Never commit real API keys.

## Scope and limitations

This is an early development scaffold, not a deployed service. It has no production database, authentication, durable queue, video storage, or connected video model. The current health endpoint reports scaffold mode.
