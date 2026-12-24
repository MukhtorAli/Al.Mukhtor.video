import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const schema = await readFile(new URL("./001_initial_schema.sql", import.meta.url), "utf8");

test("initial migration creates account, session, generation and spend tables", () => {
  for (const table of ["app_users", "app_sessions", "generation_jobs", "spend_reservations"]) {
    assert.ok(schema.includes("CREATE TABLE IF NOT EXISTS " + table), "missing table: " + table);
  }
});

test("generation jobs enforce user ownership with forced row-level security", () => {
  assert.ok(schema.includes("ALTER TABLE generation_jobs ENABLE ROW LEVEL SECURITY"));
  assert.ok(schema.includes("ALTER TABLE generation_jobs FORCE ROW LEVEL SECURITY"));
  assert.ok(schema.includes("CREATE POLICY generation_jobs_user_isolation"));
  assert.ok(schema.includes("current_setting('app.user_id', true)"));
  assert.ok(schema.includes("WITH CHECK"));
});

test("session rows are isolated to the authenticated user", () => {
  assert.ok(schema.includes("ALTER TABLE app_sessions ENABLE ROW LEVEL SECURITY"));
  assert.ok(schema.includes("ALTER TABLE app_sessions FORCE ROW LEVEL SECURITY"));
  assert.ok(schema.includes("CREATE POLICY app_sessions_user_isolation"));
});

test("provider spend ledger is globally unique per job and positive", () => {
  assert.ok(schema.includes("job_id uuid PRIMARY KEY"));
  assert.ok(schema.includes("amount_cents integer NOT NULL CHECK (amount_cents > 0)"));
});

test("migration is wrapped in a transaction", () => {
  assert.ok(schema.trimStart().startsWith("-- Initial PostgreSQL schema"));
  assert.ok(schema.includes("BEGIN;"));
  assert.ok(schema.trimEnd().endsWith("COMMIT;"));
});
