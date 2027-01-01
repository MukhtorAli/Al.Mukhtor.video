import test from "node:test";
import assert from "node:assert/strict";
import { createPostgresAuthStore } from "./postgres-auth-store.js";

function fakePool({ lookupRows = [], sessionRows = [], userRows = [], insertError = null } = {}) {
  const calls = [];
  const pool = {
    calls,
    async query(sql, params) {
      calls.push({ scope: "pool", sql, params });
      if (sql.includes("auth_lookup_user")) return { rows: lookupRows };
      if (sql.includes("auth_resolve_session")) return { rows: sessionRows };
      throw new Error("Unexpected pool query");
    },
    async connect() {
      return {
        async query(sql, params) {
          calls.push({ scope: "client", sql, params });
          if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
          if (sql.includes("SELECT set_config")) return { rows: [] };
          if (sql.includes("SELECT id, email FROM public.app_users")) return { rows: userRows };
          if (sql.startsWith("INSERT INTO public.app_users") && insertError) throw insertError;
          return { rows: [] };
        },
        release() { calls.push({ scope: "client", sql: "RELEASE" }); }
      };
    }
  };
  return pool;
}

const user = {
  user_id: "a1b2c3d4-e5f6-4789-8abc-1234567890ab",
  email: "person@example.com",
  password_salt: "0123456789abcdef0123456789abcdef",
  password_hash: "0".repeat(128)
};

test("rejects a missing pool", () => {
  assert.throws(() => createPostgresAuthStore(null), /PostgreSQL pool/);
});

test("registration validates input before database access", async () => {
  const pool = fakePool();
  const auth = createPostgresAuthStore(pool);
  assert.deepEqual(await auth.register("bad", "long-enough-password"), { error: "Enter a valid email address." });
  assert.deepEqual(await auth.register("person@example.com", "short"), { error: "Password must contain 12–128 characters." });
  assert.equal(pool.calls.length, 0);
});

test("registration checks duplicate email and uses a user-scoped transaction for insert", async () => {
  const existingPool = fakePool({ lookupRows: [user] });
  const existingAuth = createPostgresAuthStore(existingPool);
  const duplicate = await existingAuth.register("PERSON@example.com", "long-enough-password");
  assert.match(duplicate.error, /already exists/);
  assert.equal(existingPool.calls.length, 1);

  const pool = fakePool();
  const auth = createPostgresAuthStore(pool);
  const result = await auth.register(" Person@Example.com ", "long-enough-password");
  assert.match(result.user.id, /^[0-9a-f-]{36}$/i);
  assert.equal(result.user.email, "person@example.com");
  const insert = pool.calls.find((call) => call.sql?.startsWith("INSERT INTO public.app_users"));
  assert.ok(insert);
  assert.equal(insert.params[1], "person@example.com");
  assert.equal(insert.params[3].length, 128);
  assert.ok(pool.calls.some((call) => call.sql === "COMMIT"));
  assert.ok(pool.calls.some((call) => call.sql === "RELEASE"));
});

test("registration handles a concurrent duplicate-email unique violation", async () => {
  const pool = fakePool({
    insertError: Object.assign(new Error("duplicate key"), {
      code: "23505",
      constraint: "app_users_email_key"
    })
  });
  const auth = createPostgresAuthStore(pool);
  assert.deepEqual(await auth.register("person@example.com", "long-enough-password"), {
    error: "An account with this email already exists."
  });
  assert.ok(pool.calls.some((call) => call.sql === "ROLLBACK"));
  assert.ok(pool.calls.some((call) => call.sql === "RELEASE"));
});

test("registration rethrows unrelated database errors", async () => {
  const pool = fakePool({
    insertError: Object.assign(new Error("database unavailable"), { code: "08006" })
  });
  const auth = createPostgresAuthStore(pool);
  await assert.rejects(
    auth.register("person@example.com", "long-enough-password"),
    /database unavailable/
  );
});

test("login rejects malformed email and out-of-range passwords before database access", async () => {
  const pool = fakePool();
  const auth = createPostgresAuthStore(pool);
  const genericFailure = { error: "Email or password is incorrect." };

  assert.deepEqual(await auth.login("not-an-email", "correct horse battery"), genericFailure);
  assert.deepEqual(await auth.login("person@example.com", "short"), genericFailure);
  assert.deepEqual(await auth.login("person@example.com", "x".repeat(129)), genericFailure);
  assert.deepEqual(await auth.login("person@example.com", null), genericFailure);
  assert.equal(pool.calls.length, 0);
});

test("login verifies the stored scrypt hash and returns a generic failure", async () => {
  const pool = fakePool({ lookupRows: [user] });
  const auth = createPostgresAuthStore(pool);
  assert.deepEqual(await auth.login("person@example.com", "wrong-password"), {
    error: "Email or password is incorrect."
  });
});

test("session creation stores only a token digest in an RLS transaction", async () => {
  const pool = fakePool();
  const auth = createPostgresAuthStore(pool, { now: () => 1_800_000_000_000 });
  const token = await auth.createSession(user.user_id);
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  const insert = pool.calls.find((call) => call.sql?.startsWith("INSERT INTO public.app_sessions"));
  assert.ok(insert);
  assert.equal(insert.params[1], user.user_id);
  assert.notEqual(insert.params[0], token);
  assert.equal(insert.params[0].length, 64);
  assert.ok(pool.calls.some((call) => call.sql === "COMMIT"));
});

test("session resolution loads only the matching user under RLS context", async () => {
  const pool = fakePool({
    sessionRows: [{ user_id: user.user_id }],
    userRows: [{ id: user.user_id, email: user.email }]
  });
  const auth = createPostgresAuthStore(pool);
  const token = "A".repeat(43);
  assert.deepEqual(await auth.getUserForToken(token), { id: user.user_id, email: user.email });
  assert.ok(pool.calls.some((call) => call.sql?.includes("SELECT set_config")));
  assert.ok(pool.calls.some((call) => call.sql?.includes("SELECT id, email FROM public.app_users")));
});

test("invalid session tokens do not access the database", async () => {
  const pool = fakePool();
  const auth = createPostgresAuthStore(pool);
  assert.equal(await auth.getUserForToken("invalid"), null);
  await auth.revokeSession("invalid");
  assert.equal(pool.calls.length, 0);
});

test("revocation is scoped to the opaque token hash and parameterized", async () => {
  const pool = fakePool({ sessionRows: [{ user_id: user.user_id }] });
  const auth = createPostgresAuthStore(pool);
  await auth.revokeSession("A".repeat(43));
  const deletion = pool.calls.find((call) => call.sql?.startsWith("DELETE FROM public.app_sessions"));
  assert.ok(deletion);
  assert.equal(deletion.params[0], user.user_id);
  assert.equal(deletion.params[1].length, 64);
  assert.ok(pool.calls.some((call) => call.sql === "COMMIT"));
});

test("login accepts a valid scrypt password hash and normalizes the email", async () => {
  const { scrypt: scryptCallback } = await import("node:crypto");
  const { promisify } = await import("node:util");
  const scrypt = promisify(scryptCallback);
  const password = "correct horse battery";
  const salt = "0123456789abcdef0123456789abcdef";
  const passwordHash = (await scrypt(password, salt, 64)).toString("hex");
  const pool = fakePool({ lookupRows: [{ ...user, password_hash: passwordHash }] });
  const auth = createPostgresAuthStore(pool);

  assert.deepEqual(await auth.login(" Person@Example.com ", password), {
    user: { id: user.user_id, email: user.email }
  });
  assert.equal(pool.calls[0].params[0], "person@example.com");
});
