# PostgreSQL migration notes

These migrations are prepared source files. They have **not** been applied to a live database, and the current Node.js server still uses local JSON files. Do not describe PostgreSQL as connected until a database is provisioned, migrations are applied, and integration tests pass.

## Apply order

Run with a dedicated migration-owner connection:

1. `db/migrations/0001_initial_schema.sql`
2. `db/migrations/0002_enable_row_level_security.sql`
3. `db/migrations/0003_transactional_budget_reservations.sql`
4. Provision the roles described below, then run `db/migrations/0004_auth_bootstrap_functions.sql`.

Take a backup before applying migrations to any database that contains data.

## Runtime and bootstrap roles

The ordinary application role `app_runtime` must be a non-superuser, must not have `BYPASSRLS`, and must not own protected tables. Grant only the table/column privileges needed by the RLS-protected application queries. Keep migration-owner credentials out of the application runtime.

Migration 0004 requires two pre-provisioned roles:

- `app_runtime LOGIN NOBYPASSRLS`: the ordinary API database role.
- `app_auth_bootstrap NOLOGIN BYPASSRLS`: a non-login function-owner role. It must not be granted to `app_runtime`, directly or indirectly.

The migration owner must be allowed to transfer function ownership to `app_auth_bootstrap`. The bootstrap role receives column-level SELECT on only the account lookup and session validation columns. The API role receives EXECUTE on two fixed functions, not direct SELECT on users/sessions for pre-login lookup. The functions have a fixed `search_path`, static SQL, bounded return columns, and no dynamic SQL. The bootstrap role is elevated because PostgreSQL's `FORCE ROW LEVEL SECURITY` also applies to ordinary table owners; this exception is constrained to a NOLOGIN role that owns only these two functions and has only the required column grants.

Before deployment, a DBA/security reviewer must verify role membership, grants, function ownership, schema ownership, and that no other role can assume `app_auth_bootstrap`. Never grant that role to the web/API runtime. Do not add a general-purpose query function or accept SQL fragments from callers.

## Required query pattern

Every ordinary protected operation must run in a database transaction. After validating the session on the server, set the authenticated user ID locally in that same transaction, then perform the query:

```sql
BEGIN;
SELECT set_config('app.user_id', $1, true);
SELECT id, prompt, status, created_at
FROM generation_jobs
ORDER BY created_at DESC;
COMMIT;
```

The third argument to `set_config` is `true`, making the setting transaction-local so it does not leak to the next pooled connection user. Do not run protected queries outside that transaction. If no valid user ID is set, the policies return no rows and reject writes.

## Registration, login, and session restoration

Migration 0004 defines a deliberately narrow bootstrap boundary:

- For login, the server normalizes the email and calls `auth_lookup_user(email_normalized)`. It returns only the account ID, email, password salt, and password hash needed for password verification. The server must perform the existing scrypt verification and timing-safe comparison; the database function does not authenticate a password.
- For cookie restoration, the server hashes the opaque cookie token with SHA-256 and calls `auth_resolve_session(token_hash)`. The function returns only a user ID for a non-revoked, unexpired session. Never send the raw cookie token to SQL.
- After either function returns a user ID, the server must validate the session/authentication result and use `withUserDb(pool, user_id, ...)` for normal per-user reads and writes. The transaction-local `app.user_id` must be derived from this server-side result, never from browser input.
- Registration and session creation remain ordinary RLS-scoped inserts: generate the user UUID on the server, set it transaction-locally, and insert in the same transaction.

The bootstrap functions are source-only and have not been run against PostgreSQL. Their static Node tests verify selected SQL text, not actual database permissions or behavior. Before switching the JSON auth store, add live PostgreSQL integration tests for correct/incorrect credentials, valid/expired/revoked/unknown session hashes, cross-user isolation, missing context, role membership, and connection-pool transaction isolation.

Do not solve bootstrap by disabling RLS, granting the API role `BYPASSRLS`, exposing all users/sessions, or trusting a user ID supplied by the browser.

## Verification checklist before switching the application

- [ ] Provision PostgreSQL and least-privilege roles; verify `app_runtime` has no `BYPASSRLS` and cannot assume `app_auth_bootstrap`.
- [ ] Apply migrations 0001–0004 and record their versions.
- [ ] Verify the bootstrap role is NOLOGIN, owns only the two intended functions, and has only the listed column-level SELECT grants.
- [ ] Verify user A cannot select, update, or delete user B's sessions or generation jobs.
- [ ] Verify missing or empty `app.user_id` returns no protected rows and rejects inserts.
- [ ] Verify a pooled connection does not retain the prior transaction's user ID.
- [ ] Verify audit events are append-only for the runtime role.
- [x] Implement and unit-test the transaction wrapper in `server/db.js` (injected pool; not wired to the running server yet).
- [ ] Replace local JSON auth/job stores and test restart and concurrent requests against PostgreSQL.
- [ ] Grant the runtime role EXECUTE on `reserve_generation_budget(uuid, uuid, integer)` only; do not grant direct table access to `budget_reservations`.
- [ ] Verify concurrent reservations from multiple connections cannot exceed the global USD 10.00 rolling 30-day cap, and that duplicate job IDs are idempotent.

RLS is defense in depth, not a replacement for server-side authorization checks. The Node.js application must continue to verify that the authenticated user owns the requested job. `server/db.js` provides `withUserDb(pool, userId, callback)`, which begins a transaction, sets `app.user_id` with transaction-local `set_config`, commits or rolls back, and always releases the pooled client. It is unit-tested with a fake pool but is not yet connected to a PostgreSQL instance or used by the current JSON-backed server.

## Transactional generation budget (migration 0003)

`0003_transactional_budget_reservations.sql` adds a project-wide rolling 30-day reservation ledger. Amounts are stored as integer cents, and a PostgreSQL transaction advisory lock serializes reservations across users and application instances. The cap is fixed in the function at 1000 cents (USD 10.00); raising it requires a new migration and renewed owner approval. The function checks that `p_user_id` matches the transaction-local `app.user_id`, rejects mismatched idempotency reuse, and reserves before a provider request. The runtime role should receive EXECUTE on the function only, with no direct privileges on `budget_reservations`.

This migration is prepared source code only. It has not been applied or integration-tested against a live PostgreSQL server. The current Node.js server still uses its single-process JSON budget ledger; this SQL function is not yet called by the API. Do not enable paid generation or multiple server instances on the strength of this migration alone.
