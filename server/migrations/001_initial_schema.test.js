import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const schema = await readFile(new URL("./001_initial_schema.sql", import.meta.url), "utf8");

test("initial migration creates account, session, generation and spend tables", () => {
  for (const table of ["app_users", "app_sessions", "generation_jobs", "spend_reservations"]) {
    assert.match(schema, new RegExp("CREATE TABLE IF NOT EXISTS\\s+" + table + "\\b", "i"));
  }
});

test("generation jobs enforce user ownership with forced row-level security", () => {
  assert.match(schema, /ALTER TABLE generation_jobs ENABLE ROW LEVEL SECURITY/i);
  assert.match(schema, /ALTER TABLE generation_jobs FORCE ROW LEVEL SECURITY/i);
  assert.match(schema, /user_id = nullif\\(current_setting\\('app\\.user_id', true\\), ''\\)::uuid/i);
  assert.match(schema, /WITH CHECK \\(user_id = nullif\\(current_setting\\('app\\.user_id', true\\), ''\\)::uuid\\)/i);
});

test("session rows are isolated to the authenticated user", () => {
  assert.match(schema, /ALTER TABLE app_sessions ENABLE ROW LEVEL SECURITY/i);
  assert.match(schema, /ALTER TABLE app_sessions FORCE ROW LEVEL SECURITY/i);
  assert.match(schema, /CREATE POLICY app_sessions_user_isolation/i);
});

test("provider spend ledger is globally unique per job and positive", () => {
  assert.match(schema, /job_id uuid PRIMARY KEY/i);
  assert.match(schema, /amount_cents integer NOT NULL CHECK \\(amount_cents > 0\\)/i);
});

test("migration is wrapped in a transaction", () => {
  assert.match(schema.trim(), /^--[\\s\\S]*?BEGIN;/);
  assert.match(schema.trim(), /COMMIT;$/);
});
