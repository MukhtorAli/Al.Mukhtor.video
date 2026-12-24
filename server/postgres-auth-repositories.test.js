import test from "node:test";
import assert from "node:assert/strict";
import { createPostgresAuthRepositories } from "./postgres-auth-repositories.js";

const USER = "2f6c9a1e-1d3b-4a2c-8e7f-123456789abc";
const HASH = "a".repeat(64);

function fakePool(handler = async () => ({ rows: [], rowCount: 0 })) {
  const calls = [];
  let released = 0;
  const client = {
    async query(sql, params = []) {
      calls.push({ sql, params });
      return handler(sql, params);
    },
    release() { released += 1; }
  };
  return {
    calls,
    get released() { return released; },
    async connect() { return client; },
    async query(sql, params = []) {
      calls.push({ sql, params });
      return handler(sql, params);
    }
  };
}

test("creates normalized users using parameterized SQL", async () => {
  const pool = fakePool(async (sql) => sql.includes("INSERT INTO app_users")
    ? { rows: [{ id: USER, email: "person@example.com" }] }
    : { rows: [] });
  const result = await createPostgresAuthRepositories(pool).createUser({
    id: USER, email: " Person@Example.com ", salt: "salt-value", passwordHash: "b".repeat(128)
  });
  assert.equal(result.email, "person@example.com");
  assert.deepEqual(pool.calls[0].params, [USER, "person@example.com", "salt-value", "b".repeat(128)]);
});

test("loads a user by normalized email without exposing a session token", async () => {
  const pool = fakePool(async () => ({ rows: [{ id: USER, email: "person@example.com" }] }));
  const result = await createPostgresAuthRepositories(pool).getUserByEmail(" PERSON@example.com ");
  assert.equal(result.id, USER);
  assert.deepEqual(pool.calls[0].params, ["person@example.com"]);
});

test("creates sessions under the authenticated user's RLS context", async () => {
  const pool = fakePool(async (sql) => sql.includes("INSERT INTO app_sessions")
    ? { rows: [{ user_id: USER, token_hash: HASH }] }
    : { rows: [] });
  const result = await createPostgresAuthRepositories(pool).createSession({
    tokenHash: HASH, userId: USER, expiresAt: new Date(Date.now() + 60_000)
  });
  assert.equal(result.user_id, USER);
  assert.equal(pool.calls[1].sql, "SELECT set_config('app.user_id', $1, true)");
  assert.match(pool.calls[2].sql, /INSERT INTO app_sessions/);
  assert.deepEqual(pool.calls[2].params.slice(0, 2), [HASH, USER]);
  assert.equal(pool.calls.at(-1).sql, "COMMIT");
  assert.equal(pool.released, 1);
});

test("restores a user using only the transaction-scoped token digest", async () => {
  const pool = fakePool(async (sql) => sql.includes("JOIN app_users")
    ? { rows: [{ id: USER, email: "person@example.com" }] }
    : { rows: [] });
  const result = await createPostgresAuthRepositories(pool).getUserForTokenHash(HASH);
  assert.equal(result.id, USER);
  assert.equal(pool.calls[1].sql, "SELECT set_config('app.session_token_hash', $1, true)");
  assert.deepEqual(pool.calls[2].params, [HASH]);
  assert.match(pool.calls[3].sql, /expires_at > now\(\)/);
  assert.equal(pool.calls.at(-1).sql, "COMMIT");
});

test("revokes only the session matching the supplied digest", async () => {
  const pool = fakePool(async (sql) => sql.includes("DELETE FROM app_sessions")
    ? { rows: [{ token_hash: HASH }], rowCount: 1 }
    : { rows: [] });
  const result = await createPostgresAuthRepositories(pool).revokeSession(HASH);
  assert.equal(result, true);
  assert.match(pool.calls[2].sql, /DELETE FROM app_sessions WHERE token_hash = \$1/);
  assert.deepEqual(pool.calls[2].params, [HASH]);
  assert.equal(pool.calls.at(-1).sql, "COMMIT");
});

test("rejects malformed identifiers and token hashes before database access", async () => {
  const pool = fakePool();
  const repositories = createPostgresAuthRepositories(pool);
  await assert.rejects(() => repositories.createUser({
    id: "bad", email: "a@example.com", salt: "salt", passwordHash: "b".repeat(128)
  }), /valid UUID/);
  await assert.rejects(() => repositories.getUserForTokenHash("raw-cookie-token"), /SHA-256 hex digest/);
  await assert.rejects(() => repositories.revokeSession("bad"), /SHA-256 hex digest/);
  assert.equal(pool.calls.length, 0);
});
