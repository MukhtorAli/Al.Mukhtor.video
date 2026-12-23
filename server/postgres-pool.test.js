import test from "node:test";
import assert from "node:assert/strict";
import { createPostgresPool, getPostgresPoolConfig } from "./postgres-pool.js";

const base = {
  DATABASE_URL: "postgresql://app_user:secret@db.example.test:5432/video_app",
  NODE_ENV: "development"
};

test("requires a database URL before PostgreSQL can be enabled", () => {
  assert.throws(() => getPostgresPoolConfig({ NODE_ENV: "development" }), /DATABASE_URL is required/);
});

test("accepts PostgreSQL URLs and bounded pool settings", () => {
  const config = getPostgresPoolConfig({
    ...base,
    PG_POOL_MAX: "12",
    PG_IDLE_TIMEOUT_MS: "45000",
    PG_CONNECTION_TIMEOUT_MS: "7000"
  });
  assert.equal(config.max, 12);
  assert.equal(config.idleTimeoutMillis, 45000);
  assert.equal(config.connectionTimeoutMillis, 7000);
  assert.equal(config.application_name, "ai-video-generator");
  assert.equal("ssl" in config, false);
});

test("rejects non-PostgreSQL URLs and malformed connection settings", () => {
  assert.throws(() => getPostgresPoolConfig({ ...base, DATABASE_URL: "https://db.example.test/app" }), /postgres/);
  assert.throws(() => getPostgresPoolConfig({ ...base, PG_POOL_MAX: "0" }), /PG_POOL_MAX/);
  assert.throws(() => getPostgresPoolConfig({ ...base, PG_POOL_MAX: "999" }), /PG_POOL_MAX/);
  assert.throws(() => getPostgresPoolConfig({ ...base, DATABASE_SSL: "sometimes" }), /DATABASE_SSL/);
});

test("requires verified TLS for production connections", () => {
  assert.throws(() => getPostgresPoolConfig({ ...base, NODE_ENV: "production", DATABASE_SSL: "disable" }), /SSL cannot be disabled/);
  const config = getPostgresPoolConfig({ ...base, NODE_ENV: "production", DATABASE_SSL: "verify-full" });
  assert.deepEqual(config.ssl, { rejectUnauthorized: true });
});

test("constructs a pool only when an explicit Pool implementation is supplied", () => {
  let received;
  class FakePool {
    constructor(config) { received = config; }
  }
  const pool = createPostgresPool(FakePool, { ...base, DATABASE_SSL: "require" });
  assert.ok(pool instanceof FakePool);
  assert.equal(received.connectionString, base.DATABASE_URL);
  assert.deepEqual(received.ssl, { rejectUnauthorized: true });
  assert.throws(() => createPostgresPool(null, base), /Pool constructor/);
});
