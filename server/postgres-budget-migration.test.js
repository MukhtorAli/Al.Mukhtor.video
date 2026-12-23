import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migrationUrl = new URL("../db/migrations/0003_transactional_budget_reservations.sql", import.meta.url);

test("PostgreSQL budget migration enforces a global rolling USD 10 cap", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.budget_reservations/i);
  assert.match(sql, /amount_cents integer NOT NULL CHECK \(amount_cents > 0\)/i);
  assert.match(sql, /reserved_at > now\(\) - interval '30 days'/i);
  assert.match(sql, /pg_advisory_xact_lock\(20261223, 1\)/i);
  assert.match(sql, /v_used_cents \+ p_amount_cents > 1000/i);
  assert.match(sql, /GREATEST\(0::bigint, 1000 - v_used_cents\)/i);
});

test("PostgreSQL budget reservation is user-bound and idempotent", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.match(sql, /current_setting\('app\.user_id', true\)/i);
  assert.match(sql, /v_context_user <> p_user_id/i);
  assert.match(sql, /v_existing_user <> p_user_id OR v_existing_amount <> p_amount_cents/i);
  assert.match(sql, /REVOKE ALL ON TABLE public\.budget_reservations FROM PUBLIC/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.reserve_generation_budget\(uuid, uuid, integer\) FROM PUBLIC/i);
});
