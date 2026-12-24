# Database schema decision

Date: 2026-12-24

## Decision

Use `server/migrations/001_initial_schema.sql` as the canonical schema for the first HTTP API PostgreSQL integration.

## Evidence

- The current HTTP API imports the development JSON stores (`createAuthStore`, `createJobStore`, and `createMonthlyBudget`) and has an explicit production runtime safety gate.
- `server/postgres-repositories.js` queries `generation_jobs` and `spend_reservations`; those names and columns are defined by `server/migrations/001_initial_schema.sql`.
- The observed Backend tests workflow has already applied the `server/migrations` schema and run a live PostgreSQL RLS isolation check successfully.
- The separate `db/migrations` track defines a different identity/session schema (`users`, `sessions`, `budget_reservations`, `audit_events`) and is not compatible with the current server repository SQL without a deliberate migration and code redesign.

## Scope and safeguards

- This is a repository integration decision, not a claim that a production database exists or is connected.
- Do not apply both migration tracks to the same database.
- Do not delete the `db/migrations` track in this change. Keep it untouched until its history and intended use are reviewed; mark it as non-canonical for the current API integration.
- Keep the production runtime gate in place while HTTP routes still use JSON stores.
- Keep runtime DB credentials least-privileged and without `BYPASSRLS`; migration credentials must remain separate.
- Keep provider calls disabled by default and retain the owner-approved USD $10 rolling 30-day ceiling. No paid generation request is authorized by this decision.

## Required implementation sequence

1. Confirm the canonical migration is applied by the backend CI workflow and that migration ordering is deterministic.
2. Add/verify a PostgreSQL connection pool and safe startup configuration; fail closed if production DB configuration is absent.
3. Implement database-backed registration, login, session lookup, session revocation, and session expiry without exposing password hashes or raw session tokens.
4. Replace JSON generation/job and budget persistence with PostgreSQL transactions and repositories.
5. Add live integration tests for registration/login/logout/session restore, cross-user access denial, job persistence, concurrent spend reservations, rollback, and the $10 rolling cap.
6. Only after these pass, consider removing the production runtime gate and proceed to deployment review.

## Current status

The canonical schema has been selected for the first integration path. The HTTP API is not yet wired to PostgreSQL, no production database has been provisioned, and the service is not deployed.
