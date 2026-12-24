# Database schema decision

Date: 2026-12-24

## Decision

Use `server/migrations/001_initial_schema.sql` as the canonical schema for the first HTTP API PostgreSQL integration.

## Evidence

- The current HTTP API imports the development JSON stores (`createAuthStore`, `createJobStore`, and `createMonthlyBudget`) and has an explicit production runtime safety gate.
- `server/postgres-repositories.js` queries `generation_jobs` and `spend_reservations`; those names and columns are defined by `server/migrations/001_initial_schema.sql`.
- The current Backend tests workflow applies `db/migrations/0001` through `0003` and verifies RLS against that schema; it does **not** apply `server/migrations/001_initial_schema.sql`.
- The current `server/postgres-repositories.js` expects `spend_reservations`, while the CI migration track uses `budget_reservations`; the account/session tables also differ (`app_users`/`app_sessions` versus `users`/`sessions`).
- Therefore, the successful CI RLS check validates the `db/migrations` track only. It does not validate the schema selected here or the current server repository layer.

## Scope and safeguards

- This is a repository integration decision, not a claim that a production database exists or is connected.
- Do not apply both migration tracks to the same database.
- Do not delete the `db/migrations` track in this change. Keep it untouched until its history and intended use are reviewed; mark it as non-canonical for the current API integration.
- Keep the production runtime gate in place while HTTP routes still use JSON stores.
- Keep runtime DB credentials least-privileged and without `BYPASSRLS`; migration credentials must remain separate.
- Keep provider calls disabled by default and retain the owner-approved USD $10 rolling 30-day ceiling. No paid generation request is authorized by this decision.

## Required implementation sequence

1. Resolve the CI/schema mismatch first: either migrate the Backend tests workflow and RLS test to `server/migrations/001_initial_schema.sql`, or deliberately adapt the server repository layer to the `db/migrations` schema. Do not claim either path is verified until CI runs it.
2. Add/verify a PostgreSQL connection pool and safe startup configuration; fail closed if production DB configuration is absent.
3. Implement database-backed registration, login, session lookup, session revocation, and session expiry without exposing password hashes or raw session tokens.
4. Replace JSON generation/job and budget persistence with PostgreSQL transactions and repositories.
5. Add live integration tests for registration/login/logout/session restore, cross-user access denial, job persistence, concurrent spend reservations, rollback, and the $10 rolling cap.
6. Only after these pass, consider removing the production runtime gate and proceed to deployment review.

## Current status

The canonical schema has been selected for the first integration path, but the existing Backend tests workflow still exercises the competing `db/migrations` schema. The selected server schema has not yet been validated by that workflow. The HTTP API is not wired to PostgreSQL, no production database has been provisioned, and the service is not deployed.
