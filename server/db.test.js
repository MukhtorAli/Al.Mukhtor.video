import test from "node:test";
import assert from "node:assert/strict";
import { withUserDb, withSessionTokenDb } from "./db.js";

const USER_ID = "2f6c9a1e-1d3b-4a2c-8e7f-123456789abc";

function fakePool({ failAt } = {}) {
  const calls = [];
  let released = false;
  const client = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql === failAt) throw new Error("simulated database failure");
      if (sql === "SELECT 42") return { rows: [{ value: 42 }] };
      return { rows: [] };
    },
    release() { released = true; }
  };
  return { calls, client, get released() { return released; }, async connect() { calls.push({ sql: "CONNECT" }); return client; } };
}

test("sets the RLS user inside the same transaction and commits", async () => {
  const pool = fakePool();
  const result = await withUserDb(pool, USER_ID, async (client) => {
    const response = await client.query("SELECT 42");
    return response.rows[0].value;
  });
  assert.equal(result, 42);
  assert.deepEqual(pool.calls.map((call) => call.sql), [
    "CONNECT",
    "BEGIN",
    "SELECT set_config('app.user_id', $1, true)",
    "SELECT 42",
    "COMMIT"
  ]);
  assert.deepEqual(pool.calls[2].params, [USER_ID]);
  assert.equal(pool.released, true);
});

test("rolls back on operation failure and always releases the client", async () => {
  const pool = fakePool();
  await assert.rejects(
    () => withUserDb(pool, USER_ID, async () => { throw new Error("operation failed"); }),
    /operation failed/
  );
  assert.equal(pool.calls.at(-1).sql, "ROLLBACK");
  assert.equal(pool.released, true);
});

test("rejects invalid user IDs before acquiring a connection", async () => {
  const pool = fakePool();
  await assert.rejects(() => withUserDb(pool, "not-a-uuid", async () => {}), /valid authenticated user UUID/);
  assert.equal(pool.calls.length, 0);
});

test("rolls back when setting the RLS context fails", async () => {
  const pool = fakePool({ failAt: "SELECT set_config('app.user_id', $1, true)" });
  await assert.rejects(() => withUserDb(pool, USER_ID, async () => {}), /simulated database failure/);
  assert.equal(pool.calls.at(-1).sql, "ROLLBACK");
  assert.equal(pool.released, true);
});

test("rolls back and releases the client when commit fails", async () => {
  const pool = fakePool({ failAt: "COMMIT" });
  await assert.rejects(
    () => withUserDb(pool, USER_ID, async () => "done"),
    /simulated database failure/
  );
  assert.equal(pool.calls.at(-1).sql, "ROLLBACK");
  assert.equal(pool.released, true);
});


test("sets a transaction-local session token hash for pre-auth lookup", async () => {
  const pool = fakePool();
  const hash = "a".repeat(64);
  const result = await withSessionTokenDb(pool, hash, async (client) => {
    await client.query("SELECT 42");
    return "session";
  });
  assert.equal(result, "session");
  assert.deepEqual(pool.calls.map((call) => call.sql), [
    "CONNECT",
    "BEGIN",
    "SELECT set_config('app.session_token_hash', $1, true)",
    "SELECT 42",
    "COMMIT"
  ]);
  assert.deepEqual(pool.calls[2].params, [hash]);
  assert.equal(pool.released, true);
});

test("rejects malformed token hashes before acquiring a connection", async () => {
  const pool = fakePool();
  await assert.rejects(() => withSessionTokenDb(pool, "not-a-hash", async () => {}), /valid session token hash/);
  assert.equal(pool.calls.length, 0);
});

test("rolls back failed session lookup and releases the client", async () => {
  const pool = fakePool();
  await assert.rejects(
    () => withSessionTokenDb(pool, "b".repeat(64), async () => { throw new Error("lookup failed"); }),
    /lookup failed/
  );
  assert.equal(pool.calls.at(-1).sql, "ROLLBACK");
  assert.equal(pool.released, true);
});
