# PostgreSQL migration notes

These migrations are prepared source files. They have **not** been applied to a live database, and the current Node.js server still uses local JSON files. Do not describe PostgreSQL as connected until a database is provisioned, migrations are applied, and integration tests pass.

## Apply order

Run with a dedicated migration-owner connection:

1. `db/migrations/0001_initial_schema.sql`
2. `db/migrations/0002_enable_row_level_security.sql`
3. `db/migrations/0003_transactional_budget_reservations.sql`
4. Provision the `app_auth_bootstrap` and `app_runtime` roles as described in `0004_auth_bootstrap_functions.sql` (use a DBA/migration-owner connection; do not grant the bootstrap role to the runtime login).
5. `db/migrations/0004_auth_bootstrap_functions.sql`

Take a backup before applying migrations to any database that contains data.

## Runtime role

Create a separate application role. It must not be a superuser, must not have `BYPASSRLS`, and must not own the protected tables. Grant only the required table and sequence privileges. Keep the migration-owner credentials out of the application runtime.

The policies use the transaction-local PostgreSQL setting `app.user_id`. The application must derive this UUID from a validated server-side session, never from a request body, query parameter, or browser-controlled header.

## Required query pattern

Every protected operation must run in a database transaction. After validating the session on the server, set the authenticated user ID locally in that same transaction, then perform the query:

```sql
BEGIN;
SELECT set_config('app.user_id', $1, true);
SELECT id, prompt, status, created_at
FROM generation_jobs
ORDER BY created_at DESC;
COMMIT;
```

The third argument to `set_config` is `true`, making the setting transaction-local so it does not leak to the next pooled connection user. Do not run protected queries outside that transaction. If no valid user ID is set, the policies return no rows and reject writes.

## Registration and login — integration blocker

The current RLS policies are sufficient for already-authenticated per-user queries, but they do **not** by themselves provide a complete login bootstrap:

- Before login, the server does not yet know the user's UUID. The current `users_select_self` policy therefore prevents a normal email lookup, and `sessions_select_self` prevents resolving a cookie token to its user.
- Registration can generate the UUID on the server, set that UUID as transaction-local `app.user_id`, and insert the account in the same transaction. This does not solve login or session restoration.
- Migration `0004_auth_bootstrap_functions.sql` now prepares a narrowly scoped bootstrap path for account lookup and session-token resolution. It accepts a server-computed token hash (never the raw browser token), returns only required fields, enforces expiry/revocation, and grants the runtime role EXECUTE on two fixed functions rather than broad cross-user SELECT access. This SQL is prepared source only and still requires independent security review and live-database verification.
- Do not solve this by disabling RLS, granting the runtime role `BYPASSRLS`, exposing all users/sessions, or trusting a user ID supplied by the browser. If using a database function or restricted view, explicitly verify its owner privileges, fixed `search_path`, EXECUTE/SELECT grants, returned columns, and behavior under `FORCE ROW LEVEL SECURITY`.
- After the bootstrap resolves a valid user, set that UUID transaction-locally and perform ordinary session/job operations under the existing per-user policies. Store only a cryptographic hash of the opaque session token.
- Add integration tests for valid, expired, revoked, unknown, and cross-user tokens before replacing the current JSON auth store.

This is a deliberate blocker, not an implemented feature. The current JSON auth store must not be described as PostgreSQL-backed authentication.

## Verification checklist before switching the application

- [ ] Provision PostgreSQL, the `app_auth_bootstrap` NOLOGIN/BYPASSRLS function-owner role, and a least-privilege `app_runtime` role with no `BYPASSRLS`; verify the runtime role is not a member of the bootstrap role.
- [ ] Apply both migrations and record their versions.
- [ ] Verify user A cannot select, update, or delete user B's sessions or generation jobs.
- [ ] Verify missing or empty `app.user_id` returns no protected rows and rejects inserts.
- [ ] Verify a pooled connection does not retain the prior transaction's user ID.
- [ ] Verify audit events are append-only for the runtime role.
- [ ] Independently review migration 0004's SECURITY DEFINER ownership, fixed search_path, column grants, and EXECUTE permissions before applying it.
- [x] Implement and unit-test the transaction wrapper in `server/db.js` (injected pool; not wired to the running server yet).
- [ ] Replace local JSON auth/job stores and test restart and concurrent requests against PostgreSQL.
- [ ] Grant the runtime role EXECUTE on `reserve_generation_budget(uuid, uuid, integer)` only; do not grant direct table access to `budget_reservations`.
- [ ] Verify concurrent reservations from multiple connections cannot exceed the global USD 10.00 rolling 30-day cap, and that duplicate job IDs are idempotent.

RLS is defense in depth, not a replacement for server-side authorization checks. The Node.js application must continue to verify that the authenticated user owns the requested job. `server/db.js` provides `withUserDb(pool, userId, callback)`, which begins a transaction, sets `app.user_id` with transaction-local `set_config`, commits or rolls back, and always releases the pooled client. It is unit-tested with a fake pool but is not yet connected to a PostgreSQL instance or used by the current JSON-backed server.


## Transactional generation budget (migration 0003)

`0003_transactional_budget_reservations.sql` adds a project-wide rolling 30-day reservation ledger. Amounts are stored as integer cents, and a PostgreSQL transaction advisory lock serializes reservations across users and application instances. The cap is fixed in the function at 1000 cents (USD 10.00); raising it requires a new migration and renewed owner approval. The function checks that `p_user_id` matches the transaction-local `app.user_id`, rejects mismatched idempotency reuse, and reserves before a provider request. The runtime role should receive EXECUTE on the function only, with no direct privileges on `budget_reservations`.

This migration is prepared source code only. It has not been applied or integration-tested against a live PostgreSQL server. The current Node.js server still uses its single-process JSON budget ledger; this SQL function is not yet called by the API. Do not enable paid generation or multiple server instances on the strength of this migration alone.

## PostgreSQL pool configuration

The application currently does not instantiate a PostgreSQL pool in the HTTP server. The pure configuration helper in `server/postgres-pool.js` validates `DATABASE_URL`, bounded pool sizes/timeouts, and TLS policy before a future adapter can construct a pool using the `pg` package. Production requires TLS with certificate verification enabled. This helper does not prove connectivity, apply migrations, or enable PostgreSQL-backed routes. Do not remove the production fail-closed runtime gate until the driver, repositories, live database, migrations, and integration/security tests are in place.

Environment settings:
- `DATABASE_URL`: PostgreSQL connection URL (required to construct a pool).
- `DATABASE_SSL`: `disable` for local development, `require` or `verify-full` for TLS; production rejects `disable`.
- `PG_POOL_MAX`: 1–50, default 10.
- `PG_IDLE_TIMEOUT_MS`: 1–300000, default 30000.
- `PG_CONNECTION_TIMEOUT_MS`: 1–60000, default 5000.

