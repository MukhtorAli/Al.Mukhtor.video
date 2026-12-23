import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lookupPostgresUser, resolvePostgresSessionUserId } from "./postgres-auth-bootstrap.js";

const USER_ID = "123e4567-e89b-42d3-a456-426614174000";
const TOKEN = "A".repeat(43);

test("PostgreSQL login lookup normalizes email and uses a parameterized narrow function", async () => {
  const calls = [];
  const pool = { async query(sql, values) {
    calls.push({ sql, values });
    return { rows: [{ user_id: USER_ID, email: "person@example.com", password_salt: "salt", password_hash: "hash" }] };
  } };
  const user = await lookupPostgresUser(pool, " Person@Example.com ");
  assert.deepEqual(user, { id: USER_ID, email: "person@example.com", salt: "salt", passwordHash: "hash" });
  assert.match(calls[0].sql, /auth_lookup_user\(\$1\)/);
  assert.deepEqual(calls[0].values, ["person@example.com"]);
});

test("invalid email is rejected without querying PostgreSQL", async () => {
  let called = false;
  const pool = { async query() { called = true; return { rows: [] }; } };
  assert.equal(await lookupPostgresUser(pool, "not-an-email"), null);
  assert.equal(called, false);
});

test("session resolver sends only SHA-256 of a valid opaque token", async () => {
  const calls = [];
  const pool = { async query(sql, values) {
    calls.push({ sql, values });
    return { rows: [{ user_id: USER_ID }] };
  } };
  assert.equal(await resolvePostgresSessionUserId(pool, TOKEN), USER_ID);
  assert.match(calls[0].sql, /auth_resolve_session\(\$1\)/);
  assert.deepEqual(calls[0].values, [createHash("sha256").update(TOKEN).digest("hex")]);
  assert.notEqual(calls[0].values[0], TOKEN);
});

test("invalid session token is rejected without querying PostgreSQL", async () => {
  let called = false;
  const pool = { async query() { called = true; return { rows: [] }; } };
  assert.equal(await resolvePostgresSessionUserId(pool, "bad-token"), null);
  assert.equal(called, false);
});

test("malformed database rows fail closed", async () => {
  const pool = { async query() { return { rows: [{ user_id: "not-a-uuid" }] }; } };
  assert.equal(await lookupPostgresUser(pool, "person@example.com"), null);
  assert.equal(await resolvePostgresSessionUserId(pool, TOKEN), null);
});
