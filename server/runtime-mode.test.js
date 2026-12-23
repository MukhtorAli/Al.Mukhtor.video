import test from "node:test";
import assert from "node:assert/strict";
import { assertSupportedRuntime } from "./runtime-mode.js";

test("allows local development and test runtimes", () => {
  assert.doesNotThrow(() => assertSupportedRuntime("development"));
  assert.doesNotThrow(() => assertSupportedRuntime("test"));
  assert.doesNotThrow(() => assertSupportedRuntime(undefined));
});

test("fails closed in production while JSON stores are active", () => {
  assert.throws(
    () => assertSupportedRuntime("production"),
    /PostgreSQL-backed auth, jobs, and transactional budget repositories are not wired yet/
  );
});
