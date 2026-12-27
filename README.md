# AI Video Generator

[![CI](https://github.com/MukhtorAli/Al.Mukhtor.video/actions/workflows/ci.yml/badge.svg)](https://github.com/MukhtorAli/Al.Mukhtor.video/actions/workflows/ci.yml)

Responsive multilingual (Russian, Uzbek, English) frontend prototype plus a provider-neutral Node.js API scaffold.

## Current status

- [x] Responsive frontend and multilingual video prompt form
- [x] Prompt settings: aspect ratio, duration, style, quality
- [x] Node.js HTTP API scaffold with health endpoint
- [x] Request validation and automated validation tests
- [x] Provider adapter boundary and safe environment template
- [x] Runway Dev adapter implemented (real requests require a private API key)
- [x] Development-session task registry and Runway status polling endpoint
- [x] Persistent local job metadata store (single-instance development; not a production database)
- [x] Development authentication foundation: scrypt password hashes, HttpOnly sessions, and per-user task ownership
- [x] Account UI: register, login, logout, session restore, and personal generation history
- [x] Authenticated generation history API with per-user filtering and task-status ownership checks
- [x] Automated test for generation-history isolation between users
- [x] Transaction-scoped PostgreSQL RLS helper in `server/db.js` with fake-pool unit tests (not yet connected to a live PostgreSQL database or the running API)
- [x] Initial PostgreSQL migration for users, sessions, generation jobs, and global spend reservations
- [x] Static migration safety tests for required tables, transaction boundaries, and forced RLS policies
- [x] PostgreSQL authentication repository scaffold for account lookup/creation, RLS-scoped sessions, token-hash session restoration, and revocation (unit-tested; not yet wired into HTTP routes)
- [x] PostgreSQL repository layer for user-scoped generation history and transactional monthly spend reservations
- [x] Fake-pool unit tests for repository SQL parameterization, RLS transaction context, spend-cap enforcement, idempotency, and rollback
- [x] Select `server/migrations/001_initial_schema.sql` as the canonical schema for the first API integration; decision and safeguards documented in [database schema decision](docs/database-schema-decision.md)
- [ ] Wire PostgreSQL repositories into HTTP authentication, generation, and history routes; install/configure PostgreSQL driver and run live integration tests (see [PostgreSQL integration status](docs/postgres-integration-status.md) and [database schema decision](docs/database-schema-decision.md))
- [ ] Execute migrations against a real PostgreSQL instance and add database-backed integration tests
- [ ] Managed PostgreSQL integration, durable queue, private video storage, production CSRF/rate-limit hardening
- [x] Frontend-to-backend request flow (provider remains intentionally unconfigured)
- [x] Trusted Origin allowlist for browser requests, with strict production write-request checks
- [x] Origin validation rejects opaque `null`, malformed, path-bearing, and credential-bearing origins
- [x] Automated tests for trusted-origin enforcement and malformed-origin rejection
- [x] Backend CI retains legacy `db/migrations` checks and adds a separate job for the selected `server/migrations` schema and session-token RLS behavior; latest verified push run passed both Node.js 20/22 CI and the selected-schema RLS job (see [PostgreSQL integration status](docs/postgres-integration-status.md))
- [ ] Deployment, production hardening, and end-to-end tests
- [x] Provider pricing comparison and integration requirements (`docs/provider-selection.md`)
- [x] Test that the provider boundary fails closed when no provider is configured
- [x] Persistent monthly spending reservations with the owner-approved hard cap of $10 per rolling 30-day window
- [x] Per-video spending ceiling must be explicitly configured (suggested initial ceiling: $1.20); paid generation stays disabled otherwise

## Runtime safety gate

The HTTP server intentionally refuses to start when `NODE_ENV=production`. Authentication, generation jobs, and the spending ledger still use local JSON stores; the PostgreSQL schema and transaction helper are prepared but are not wired into the API. This gate prevents an accidental public deployment from silently using single-process development storage. It may be removed only after PostgreSQL repositories are integrated and live cross-user, transaction, and spending-cap tests pass.

## Run locally

Requires Node.js 20 or newer.

```bash
npm test
npm start
```

The app and API are served together at `http://127.0.0.1:3000` by default. Open that address in your browser after running `npm start`.

- Health check: `GET /api/health`
- Generation contract: `POST /api/generations`
- Task status: `GET /api/generations/:id` (for jobs recorded in the local job store)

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

The Runway adapter is implemented. Until `RUNWAYML_API_SECRET` is configured on the server, `POST /api/generations` returns HTTP 503 with `VIDEO_PROVIDER_NOT_CONFIGURED`. Once configured, a valid request submits a paid Runway task and returns an internal job ID and an estimated cost. The API key must never be placed in frontend code or committed to GitHub. The `POST /api/estimate` endpoint calculates an estimate without creating a paid task. A persistent local budget ledger reserves each estimated job cost before contacting Runway and hard-stops at the explicitly approved $10 per rolling 30-day window; the per-video ceiling must be explicitly configured (suggested initial ceiling: $1.20). Reservations are deliberately conservative and remain counted for 30 days, including when a submission result is ambiguous. This ledger is safe only for one server process on persistent disk; it is not a distributed/production billing ledger and must be replaced with transactional database accounting before multiple instances or public launch. The frontend requires a second explicit click before submitting a paid generation request. The status endpoint polls Runway and reports task state. Job metadata is written atomically to `data/jobs.json` and survives a process restart on the same persistent disk. This local JSON store is a single-instance development bridge, not a production database: it does not coordinate multiple server instances and should be replaced with managed PostgreSQL before scaling. Runway output URLs are temporary (typically 24–48 hours) and are deliberately not exposed to the browser; private durable video storage is still required.

Copy `.env.example` to `.env` only for local configuration. Never commit real API keys.

## Scope and limitations

This is an early development scaffold, not a deployed service. It has development authentication backed by local JSON files, but no production database, durable queue, video storage, or configured Runway account/key. The health endpoint reports whether a server-side provider key is present; that does not verify billing status or successful generation. The current $10 rolling 30-day ledger is a single-process development safeguard, not a production-grade global billing control.

## Production launch gate

Do not expose the current scaffold as a public paid service until every item below is implemented and verified:

1. **Database:** migrate accounts, sessions, generation jobs, usage and billing records to managed PostgreSQL. Apply migrations and test tenant/user ownership at the database boundary.
2. **Sessions and request security:** enforce an explicit trusted-origin policy for state-changing requests, add CSRF protection appropriate to the cookie/session design, rotate session identifiers after login, and support revocation.
3. **Abuse and spending controls:** add distributed per-account and per-IP rate limits, per-account quotas, maximum duration/model allowlists, idempotency keys, and transactional spending accounting. Reject requests that exceed the approved monthly and per-job ceilings before contacting the provider.
4. **Job processing:** move provider submissions and polling to a durable queue with bounded retries, timeouts, dead-letter handling, and safe recovery after worker restarts.
5. **Video storage:** copy completed outputs into private object storage, issue short-lived signed playback links, and define retention/deletion rules. Never rely on temporary provider URLs as permanent user assets.
6. **Operations:** configure HTTPS, secrets management, backups, structured logs with secret/PII redaction, monitoring, alerts, and a documented incident/recovery procedure.
7. **Verification:** run unit, integration, authentication/authorization, cross-user isolation, payment-boundary, and end-to-end tests in CI; complete a security review before launch.

A successful health check or the presence of a provider key is not proof that billing, generation, storage, or production security works. The owner has approved a $10 rolling 30-day provider spend ceiling. Keep the provider key absent until it is privately configured in the hosting environment; no key is currently configured. Never send the key in chat or commit it to the repository.

## Runway setup (paid API)

1. Create a Runway Dev account at https://dev.runway.com/ and create an API key.
2. Store the key as `RUNWAYML_API_SECRET` in the hosting provider's private environment settings. Do not put it in GitHub or browser JavaScript.
3. Set `MAX_GENERATION_COST_USD=1.20` in the same private environment to explicitly enable the initial per-video ceiling; leave it at `0` to keep paid requests disabled.
4. The server pins Gen-4.5 and its verified $0.12/second price; model and price are not client-selectable. Recheck the official price before enabling paid requests after any provider pricing change.
5. The current server-side estimate uses the verified $0.12 per second Gen-4.5 rate: 5 seconds ≈ $0.60; 10 seconds ≈ $1.20, before taxes or any additional charges. The estimate is not a guaranteed quote.
6. The adapter sends a real paid request only when the secret exists. The task-status endpoint uses a local JSON metadata store. Generation creation and status lookup require a logged-in user; each task is associated with its owner. Authentication has email/password registration and login, scrypt password hashing, HttpOnly SameSite=Strict session cookies, logout, a basic per-IP attempt limit, and ownership checks on generation status and creation. Accounts and sessions are stored in the local JSON file `data/auth.json`; this is development-only, single-instance storage. There is not yet a managed database, distributed rate limiting, email verification, password reset, complete CSRF protection and production request-security review (a basic trusted-Origin allowlist is implemented, but is not a complete CSRF defense), per-user spending quotas, or private video storage. The personal cabinet currently lists generation task metadata only; it does not yet show finished video files or billing. Do not expose this endpoint publicly until these protections and a security review are complete.

Official docs: https://docs.dev.runwayml.com/api/ and https://dev.runwayml.com/pricing

- Production PostgreSQL connection runbook: [docs/production-database-connection-runbook.md](docs/production-database-connection-runbook.md)
