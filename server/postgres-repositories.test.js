import test from "node:test";
import assert from "node:assert/strict";
import { createPostgresRepositories } from "./postgres-repositories.js";

const USER = "2f6c9a1e-1d3b-4a2c-8e7f-123456789abc";
const JOB = "3f6c9a1e-1d3b-4a2c-8e7f-123456789abc";

function fakePool(handler = async () => ({ rows: [] })) {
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
    async connect() { return client; }
  };
}

test("generation creation sets RLS identity before parameterized insert", async () => {
  const pool = fakePool(async (sql) => sql.includes("INSERT INTO generation_jobs")
    ? { rows: [{ id: JOB, status: "submitted" }] }
    : { rows: [] });
  const repositories = createPostgresRepositories(pool);
  const row = await repositories.createGeneration({
    id: JOB, userId: USER, providerTaskId: "runway-task-1", estimatedCostUsd: 0.6
  });
  assert.equal(row.id, JOB);
  assert.deepEqual(pool.calls.map((call) => call.sql), [
    "BEGIN",
    "SELECT set_config('app.user_id', $1, true)",
    pool.calls[2].sql,
    "COMMIT"
  ]);
  assert.match(pool.calls[2].sql, /INSERT INTO generation_jobs/);
  assert.deepEqual(pool.calls[1].params, [USER]);
  assert.deepEqual(pool.calls[2].params, [JOB, USER, "runway-task-1", 60]);
  assert.equal(pool.released, 1);
});

test("generation history query is user scoped inside RLS transaction", async () => {
  const pool = fakePool(async (sql) => sql.includes("SELECT id, provider")
    ? { rows: [{ id: JOB }] }
    : { rows: [] });
  const rows = await createPostgresRepositories(pool).listGenerations(USER);
  assert.deepEqual(rows, [{ id: JOB }]);
  assert.deepEqual(pool.calls[2].params, [USER]);
  assert.match(pool.calls[2].sql, /ORDER BY created_at DESC/);
  assert.equal(pool.calls.at(-1).sql, "COMMIT");
});

test("generation lookup returns null when no owned row exists", async () => {
  const pool = fakePool();
  const row = await createPostgresRepositories(pool).getGeneration(USER, JOB);
  assert.equal(row, null);
  assert.deepEqual(pool.calls[2].params, [JOB, USER]);
  assert.equal(pool.calls.at(-1).sql, "COMMIT");
});

test("invalid user or generation IDs are rejected before database access", async () => {
  const pool = fakePool();
  const repositories = createPostgresRepositories(pool);
  await assert.rejects(() => repositories.listGenerations("not-a-uuid"), /valid UUID/);
  await assert.rejects(() => repositories.getGeneration(USER, "not-a-uuid"), /valid UUID/);
  assert.equal(pool.calls.length, 0);
});

test("monthly spend reservation serializes cap check and inserts within one transaction", async () => {
  const pool = fakePool(async (sql) => {
    if (sql.includes("SELECT amount_cents")) return { rows: [] };
    if (sql.includes("SUM(amount_cents)")) return { rows: [{ reserved_cents: "300" }] };
    return { rows: [] };
  });
  const result = await createPostgresRepositories(pool, { monthlyLimitUsd: 10 }).reserveMonthlySpend(JOB, 0.6);
  assert.equal(result.ok, true);
  assert.equal(result.reservedUsd, 3.6);
  assert.equal(pool.calls[1].sql, "SELECT pg_advisory_xact_lock($1)");
  assert.ok(pool.calls.some((call) => call.sql.includes("INSERT INTO spend_reservations")));
  assert.equal(pool.calls.at(-1).sql, "COMMIT");
  assert.equal(pool.released, 1);
});

test("monthly spend reservation refuses to exceed the configured cap", async () => {
  const pool = fakePool(async (sql) => {
    if (sql.includes("SELECT amount_cents")) return { rows: [] };
    if (sql.includes("SUM(amount_cents)")) return { rows: [{ reserved_cents: "980" }] };
    return { rows: [] };
  });
  const result = await createPostgresRepositories(pool, { monthlyLimitUsd: 10 }).reserveMonthlySpend(JOB, 0.6);
  assert.equal(result.ok, false);
  assert.equal(result.remainingUsd, 0.2);
  assert.equal(pool.calls.some((call) => call.sql.includes("INSERT INTO spend_reservations")), false);
  assert.equal(pool.calls.at(-1).sql, "COMMIT");
});

test("duplicate monthly reservation is idempotent only for the same amount", async () => {
  const pool = fakePool(async (sql) => {
    if (sql.includes("SELECT amount_cents")) return { rows: [{ amount_cents: 60 }] };
    if (sql.includes("SUM(amount_cents)")) return { rows: [{ reserved_cents: "60" }] };
    return { rows: [] };
  });
  const result = await createPostgresRepositories(pool).reserveMonthlySpend(JOB, 0.6);
  assert.equal(result.ok, true);
  assert.equal(result.duplicate, true);
  assert.equal(pool.calls.some((call) => call.sql.includes("INSERT INTO spend_reservations")), false);
  await assert.rejects(
    () => createPostgresRepositories(pool).reserveMonthlySpend(JOB, 0.7),
    /cannot be reused/
  );
});

test("rolls back failed spend transactions and releases the connection", async () => {
  const pool = fakePool(async (sql) => {
    if (sql.includes("SELECT amount_cents")) return { rows: [{ amount_cents: 10 }] };
    return { rows: [] };
  });
  await assert.rejects(() => createPostgresRepositories(pool).reserveMonthlySpend(JOB, 0.6), /cannot be reused/);
  assert.equal(pool.calls.at(-1).sql, "ROLLBACK");
  assert.equal(pool.released, 1);
});
