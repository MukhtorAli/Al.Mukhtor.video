import test from "node:test";
import assert from "node:assert/strict";
import { validateGeneration } from "./validation.js";

test("accepts a valid generation request and trims its prompt", () => {
  const result = validateGeneration({
    prompt: "  A cinematic mountain sunrise  ",
    aspect_ratio: "16:9",
    duration_seconds: 5,
    style: "cinematic",
    quality: "standard"
  });
  assert.equal(result.ok, true);
  assert.equal(result.value.prompt, "A cinematic mountain sunrise");
});

test("rejects an empty prompt", () => {
  assert.equal(validateGeneration({ prompt: " " }).ok, false);
});

test("rejects an unsupported aspect ratio", () => {
  assert.equal(validateGeneration({ prompt: "A scene", aspect_ratio: "4:3" }).ok, false);
});

test("rejects an unsupported duration", () => {
  assert.equal(validateGeneration({ prompt: "A scene", duration_seconds: 30 }).ok, false);
});

test("rejects an unsupported style", () => {
  assert.equal(validateGeneration({ prompt: "A scene", style: "unknown" }).ok, false);
});

test("rejects non-object input", () => {
  assert.equal(validateGeneration("not an object").ok, false);
});

test("rejects quality settings not supported by the pinned Gen-4.5 configuration", () => {
  assert.equal(validateGeneration({ prompt: "A scene", quality: "high" }).ok, false);
});
