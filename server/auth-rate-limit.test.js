import test from "node:test";
import assert from "node:assert/strict";
import { createAuthRateLimiter } from "./auth-rate-limit.js";

test("allows the configured number of attempts and then limits", () => {
  let now = 1_000;
  const limiter = createAuthRateLimiter({ windowMs: 100, maxAttempts: 2, now: () => now });
  assert.equal(limiter.isLimited("client-a"), false);
  assert.equal(limiter.isLimited("client-a"), false);
  assert.equal(limiter.isLimited("client-a"), true);
  now += 101;
  assert.equal(limiter.isLimited("client-a"), false);
});

test("bounds tracked keys and fails closed when all slots are active", () => {
  const limiter = createAuthRateLimiter({ maxTrackedKeys: 1, now: () => 1_000 });
  assert.equal(limiter.isLimited("client-a"), false);
  assert.equal(limiter.isLimited("client-b"), true);
});

test("reclaims expired keys when capacity is reached", () => {
  let now = 1_000;
  const limiter = createAuthRateLimiter({ windowMs: 50, maxTrackedKeys: 1, now: () => now });
  assert.equal(limiter.isLimited("client-a"), false);
  now += 51;
  assert.equal(limiter.isLimited("client-b"), false);
});
