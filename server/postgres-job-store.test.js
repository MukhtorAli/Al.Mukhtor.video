import test from "node:test";
import assert from "node:assert/strict";
import { createPostgresJobStore } from "./postgres-job-store.js";

const USER = "2f6c9a1e-1d3b-4a2c-8e7f-123456789abc";
const JOB = {
  userId: USER, provider: "runway", providerTaskId: "provider-task-123",
  model: "gen4.5", prompt: "A mountain sunrise", aspect_ratio: "16:9",
  duration_seconds: 5, style: "cinematic", quality: "standard",
  estimatedCostUsd: 0.6, status: "submitted"
};

function fakePool({ rows = [] } = {}) {
  const calls = [];
  const pool = {
    calls,
    async connect() {
      return {
        async query(sql, params) {
          calls.push({ sql, params });
          if (sql.includes("INSERT INTO public.generation_jobs") || sql.includes("FROM public.generation_jobs")) {
            return { rows };
          }
          return { rows: [] };
        },
        release() { calls.push({ sql: "RELEASE" }); }
      };
    }
  };
  return pool;
}

test("requires a PostgreSQL pool", () => {
  assert.throws(() => createPostgresJobStore(null), /PostgreSQL pool/);
});

test("validates job fields before opening a database transaction", async () => {
  const pool = fakePool();
  const store = createPostgresJobStore(pool);
  await assert.rejects(store.create("job-1", JOB), /Job ID must be a UUID/);
  await assert.rejects(store.create("123e4567-e89b-42d3-a456-426614174000", { ...JOB, duration_seconds: 8 }), /duration/);
  assert.equal(pool.calls.length, 0);
});

test("creates a job inside a transaction-scoped RLS context", async () => {
  const row = {
    id: "123e4567-e89b-42d3-a456-426614174000", user_id: USER,
    provider: "runway", provider_task_id: JOB.providerTaskId, model: JOB.model,
    prompt: JOB.prompt, aspect_ratio: JOB.aspect_ratio, duration_seconds: 5,
    style: JOB.style, quality: JOB.quality, estimated_cost_usd: "0.6000",
    status: "submitted", created_at: "2026-12-23T12:00:00.000Z"
  };
  const pool = fakePool({ rows: [row] });
  const store = createPostgresJobStore(pool);
  const created = await store.create(row.id, JOB);
  assert.equal(created.userId, USER);
  assert.equal(created.estimatedCostUsd, 0.6);
  assert.ok(pool.calls.some((call) => call.sql === "SELECT set_config('app.user_id', $1, true)" && call.params[0] === USER));
  const insert = pool.calls.find((call) => call.sql?.startsWith("INSERT INTO public.generation_jobs"));
  assert.ok(insert);
  assert.equal(insert.params[1], USER);
  assert.ok(pool.calls.some((call) => call.sql === "COMMIT"));
  assert.ok(pool.calls.some((call) => call.sql === "RELEASE"));
});

test("reads and lists jobs only within the authenticated RLS transaction", async () => {
  const row = {
    id: "123e4567-e89b-42d3-a456-426614174000", user_id: USER,
    provider: "runway", provider_task_id: JOB.providerTaskId, model: JOB.model,
    prompt: JOB.prompt, aspect_ratio: JOB.aspect_ratio, duration_seconds: 5,
    style: JOB.style, quality: JOB.quality, estimated_cost_usd: "0.6000",
    status: "submitted", created_at: "2026-12-23T12:00:00.000Z"
  };
  const pool = fakePool({ rows: [row] });
  const store = createPostgresJobStore(pool);
  assert.equal((await store.get(row.id, USER)).id, row.id);
  assert.equal((await store.listForUser(USER)).length, 1);
  const protectedQueries = pool.calls.filter((call) => call.sql?.includes("FROM public.generation_jobs"));
  assert.equal(protectedQueries.length, 2);
  assert.ok(protectedQueries.every((call) => !call.sql.includes("user_id = $2")));
  assert.equal(pool.calls.filter((call) => call.sql === "BEGIN").length, 2);
});

test("returns undefined for a job not visible under RLS", async () => {
  const pool = fakePool({ rows: [] });
  const store = createPostgresJobStore(pool);
  assert.equal(await store.get("123e4567-e89b-42d3-a456-426614174000", USER), undefined);
});
