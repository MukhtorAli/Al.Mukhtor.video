# PostgreSQL integration status

## Verified repository state

The HTTP API in `server/index.js` still initializes and uses the local JSON auth, generation-job, and monthly-budget stores. The production runtime gate remains enabled. The PostgreSQL repositories in `server/postgres-repositories.js` are not wired into those routes.

The active CI-backed migration path is currently `server/migrations/001_initial_schema.sql`. Its schema uses `app_users`, `app_sessions`, `generation_jobs`, and `spend_reservations`. The backend PostgreSQL CI workflow applies this migration and checks RLS using a least-privilege runtime role.

A second, separate migration track exists under `db/migrations/`. It defines a different schema: `users`, `sessions`, `generation_jobs`, `audit_events`, and `budget_reservations`. Its later migrations/functions refer to that second schema (including `email_normalized`, `revoked_at`, and `reserve_generation_budget`). It is not interchangeable with the `server/migrations` schema or the current `server/postgres-repositories.js` implementation.

## Integration blocker

Do not apply both migration tracks to the same database or connect the current repositories to the `db/migrations` schema by assumption. Their table and column names, spend-ledger design, and authentication bootstrap interfaces differ.

Before wiring the API, select one canonical schema and align, in one reviewed change:
1. the migration set and migration runner;
2. the Node.js PostgreSQL driver and connection/pool configuration;
3. authentication bootstrap (email lookup and opaque session-token resolution without granting broad cross-user table access);
4. session registration, creation, revocation, and expiry semantics;
5. generation job persistence and status updates;
6. the global rolling 30-day spend reservation path, preserving the approved USD 10 ceiling;
7. live PostgreSQL tests for registration, login, session restore/revocation, user isolation, generation history, concurrent reservations, rollback, and the hard cap.

The narrow bootstrap functions in `db/migrations/0004_auth_bootstrap_functions.sql` belong to the `db/migrations` schema track. They must not be applied to the `server/migrations` schema without a deliberate migration that reconciles their referenced tables and columns, plus an independent privilege/security review.

## Safety status

- No live production database has been connected or migrated by this repository inspection.
- No production deployment has been performed.
- Runway paid generation remains disabled unless the server is privately configured with the provider key and an explicit per-video ceiling. Never place secrets in GitHub or chat.
- The owner-approved provider spend cap remains USD 10 per rolling 30-day window; do not raise it without renewed approval.

## Latest CI verification (2027-01-01)

The push for commit `553952a35838d7cdcc4893caaf1d6982db3ce844` completed both GitHub Actions workflows successfully:

- [CI run 54](https://github.com/MukhtorAli/Al.Mukhtor.video/actions/runs/53146090356): passed.
- [Backend tests run 168](https://github.com/MukhtorAli/Al.Mukhtor.video/actions/runs/53146090360): passed.

This verifies the updated Node.js CI and selected-schema/RLS backend checks for that commit. It does **not** mean a managed PostgreSQL instance has been provisioned, the HTTP API has been switched from JSON stores, or live API/database integration has been verified.
