# Database schema decision

Date: 2026-12-24

## Decision

Use `server/migrations/001_initial_schema.sql` as the canonical schema for the first HTTP API PostgreSQL integration.

## Evidence

- The current HTTP API imports the development JSON stores (`createAuthStore`, `createJobStore`, and `createMonthlyBudget`) and has an explicit production runtime safety gate.
- `server/postgres-repositories.js` queries `generation_jobs` and `spend_reservations`; those names and columns are defined by `server/migrations/001_initial_schema.sql`.
- The Backend tests workflow retains its existing `db/migrations` checks and now has a separate `selected-server-schema` job that applies `server/migrations/001_initial_schema.sql` and runs `server/tests/rls-integration.sql`. The new job has been committed but its GitHub Actions result is not yet available.
- The current `server/postgres-repositories.js` expects `spend_reservations`, while the CI migration track uses `budget_reservations`; the account/session tables also differ (`app_users`/`app_sessions` versus `users`/`sessions`).
- The previously successful RLS run validates only the `db/migrations` track. The newly added job is intended to validate the selected server schema's RLS behavior; it does not yet validate the HTTP API integration or PostgreSQL repositories against a live database.

## Scope and safeguards

- This is a repository integration decision, not a claim that a production database exists or is connected.
- Do not apply both migration tracks to the same database.
- Do not delete the `db/migrations` track in this change. Keep it untouched until its history and intended use are reviewed; mark it as non-canonical for the current API integration.
- Keep the production runtime gate in place while HTTP routes still use JSON stores.
- Keep runtime DB credentials least-privileged and without `BYPASSRLS`; migration credentials must remain separate.
- Keep provider calls disabled by default and retain the owner-approved USD $10 rolling 30-day ceiling. No paid generation request is authorized by this decision.

## Required implementation sequence

1. Confirm the new `selected-server-schema` CI job passes. Keep the legacy migration checks isolated; do not apply both migration tracks to one database.
2. Add/verify a PostgreSQL connection pool and safe startup configuration; fail closed if production DB configuration is absent.
3. Implemented an initial PostgreSQL auth repository scaffold and token-hash RLS context helper. Next, wire password hashing and the repository methods into the HTTP routes, then add live integration tests for registration, login, session restore, revocation, and expiry.
4. Replace JSON generation/job and budget persistence with PostgreSQL transactions and repositories.
5. Add live integration tests for registration/login/logout/session restore, cross-user access denial, job persistence, concurrent spend reservations, rollback, and the $10 rolling cap.
6. Only after these pass, consider removing the production runtime gate and proceed to deployment review.

## Current status

The canonical schema has been selected for the first integration path. CI now has separate jobs for the legacy migration track and the selected server schema; the new server-schema job is awaiting its first result. The PostgreSQL auth repository scaffold is committed but not connected to the HTTP API. The HTTP API still uses JSON stores; no production database has been provisioned, and the service is not deployed.
