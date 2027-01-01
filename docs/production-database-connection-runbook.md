# Production PostgreSQL connection runbook

Status: prepared; database is not yet provisioned or connected.

## Current verified application state

- The HTTP API in `server/index.js` still uses the local JSON auth, generation-job, and monthly-budget stores.
- The production runtime gate in `server/runtime-mode.js` must remain enabled until all three stores are replaced and live integration/security tests pass.
- The canonical first-integration schema decision is `server/migrations/001_initial_schema.sql` (`app_users`, `app_sessions`, `generation_jobs`, `spend_reservations`).
- The separate `db/migrations` track is a different schema and must not be applied to the same database.
- The current `server/postgres-auth-store.js` and `server/postgres-auth-bootstrap.js` target the selected `app_users`/`app_sessions` schema and its `auth_lookup_user` / `auth_resolve_session` functions. They are still not wired into the HTTP server; job and transactional spend repositories also need to be aligned and tested before production.
- Latest checked CI passed Node.js 20, Node.js 22, backend tests, and selected-server-schema RLS checks. CI does not provision a live database or prove API integration.

## Required order before enabling production

1. Provision one managed PostgreSQL database (a free tier is acceptable for initial development).
2. Apply `server/migrations/001_initial_schema.sql` using a separate migration/admin credential.
3. Apply `server/migrations/002_auth_bootstrap_functions.sql` using the migration owner. It defines the narrow `auth_lookup_user(text)` and `auth_resolve_session(text)` SECURITY DEFINER functions, revokes default PUBLIC execution, and grants execution to `app_runtime` only if that role already exists. If `app_runtime` is created later, re-run the two explicit GRANT statements as the function owner before deployment. Keep the function owner separate from the runtime role; do not grant the runtime role unrestricted cross-user access to `app_users`.
4. Align the auth, job, and spend repositories to this selected schema. Do not reuse the existing `db/migrations`-based auth scaffold without a reviewed schema migration.
5. Add the `pg` Node.js dependency and initialize the pool from `DATABASE_URL`; fail closed if configuration or database health checks fail.
6. Wire HTTP routes to asynchronous PostgreSQL repositories. Remove JSON stores from production paths only after live integration tests pass.
7. Test registration, login, logout, session restore/expiry, per-user job isolation, history, concurrent spend reservations, rollback, and the USD 10 rolling-30-day hard cap.
8. Deploy with a least-privilege runtime role (no table ownership, no `BYPASSRLS`) and keep provider generation disabled by default.

## Deployment secrets and settings

Set these only in the hosting provider's encrypted environment/secrets panel, never in source code, a commit, issue, or chat:

- `DATABASE_URL`: PostgreSQL connection URL for the least-privilege runtime role.
- `DATABASE_SSL=require` (production must use TLS).
- `NODE_ENV=production`.
- `PORT`: supplied by the hosting platform.
- `HOST=0.0.0.0` if required by the hosting platform.
- `ALLOWED_ORIGIN`: exact HTTPS origin of the deployed frontend.
- `MAX_GENERATION_COST_USD=0` until the owner deliberately configures a positive per-video ceiling. The rolling 30-day cap remains USD 10 and must never be raised without renewed approval.

Use a separate migration credential for schema changes. Never send database passwords or provider API keys in this repository or chat.

## Current blocker / hand-off

No managed database instance or encrypted `DATABASE_URL` is available to this repository session. Therefore no real connection, migration against a live database, or production deployment can truthfully be reported yet. The code must not switch away from JSON stores or remove the production gate until the schema alignment and live tests above are complete.
