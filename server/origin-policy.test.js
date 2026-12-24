import test from "node:test";
import assert from "node:assert/strict";
import { isRequestOriginAllowed } from "./origin-policy.js";

test("allows safe requests without an Origin header", () => {
  for (const method of ["GET", "HEAD", "OPTIONS"]) {
    assert.equal(isRequestOriginAllowed({ method, production: true }), true);
  }
});

test("production state-changing requests require the configured exact origin", () => {
  const allowedOrigin = "https://video.example.com";
  assert.equal(isRequestOriginAllowed({ method: "POST", origin: allowedOrigin, allowedOrigin, production: true }), true);
  assert.equal(isRequestOriginAllowed({ method: "POST", origin: undefined, allowedOrigin, production: true }), false);
  assert.equal(isRequestOriginAllowed({ method: "POST", origin: "https://evil.example", allowedOrigin, production: true }), false);
  assert.equal(isRequestOriginAllowed({ method: "POST", origin: allowedOrigin, allowedOrigin: "", production: true }), false);
});

test("rejects a mismatched Origin whenever a trusted origin is configured", () => {
  assert.equal(isRequestOriginAllowed({
    method: "GET",
    origin: "https://evil.example",
    allowedOrigin: "https://video.example.com"
  }), false);
});

test("rejects opaque null origins, malformed origins, and invalid allowlist values", () => {
  const allowedOrigin = "https://video.example.com";
  for (const origin of ["null", "not-an-origin", "https://video.example.com/path", "https://user:pass@video.example.com"]) {
    assert.equal(isRequestOriginAllowed({ method: "POST", origin, allowedOrigin, production: true }), false);
  }
  for (const invalidAllowlist of ["null", "https://video.example.com/path", "ftp://video.example.com"]) {
    assert.equal(isRequestOriginAllowed({ method: "POST", origin: allowedOrigin, allowedOrigin: invalidAllowlist, production: true }), false);
  }
});

test("keeps local development usable without an origin allowlist", () => {
  assert.equal(isRequestOriginAllowed({ method: "POST", production: false }), true);
});
