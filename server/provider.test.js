import test from "node:test";
import assert from "node:assert/strict";
import { submitGeneration, estimateGenerationCost } from "./provider.js";

test("provider boundary fails closed until an API key is configured", async () => {
  const previous = process.env.RUNWAYML_API_SECRET;
  delete process.env.RUNWAYML_API_SECRET;
  try {
    await assert.rejects(
      submitGeneration({ prompt: "A test scene" }),
      (error) => error.code === "VIDEO_PROVIDER_NOT_CONFIGURED"
    );
  } finally {
    if (previous !== undefined) process.env.RUNWAYML_API_SECRET = previous;
  }
});

test("estimates cost using duration and configured per-second rate", () => {
  const previous = process.env.RUNWAY_PRICE_PER_SECOND_USD;
  process.env.RUNWAY_PRICE_PER_SECOND_USD = "0.12";
  try {
    assert.equal(estimateGenerationCost({ duration_seconds: 5 }), 0.6);
    assert.equal(estimateGenerationCost({ duration_seconds: 10 }), 1.2);
  } finally {
    if (previous === undefined) delete process.env.RUNWAY_PRICE_PER_SECOND_USD;
    else process.env.RUNWAY_PRICE_PER_SECOND_USD = previous;
  }
});

test("retrieves task status without exposing temporary output URLs", async () => {
  const previousKey = process.env.RUNWAYML_API_SECRET;
  const previousFetch = globalThis.fetch;
  process.env.RUNWAYML_API_SECRET = "test-key";
  globalThis.fetch = async (url, options) => {
    assert.match(String(url), /\/v1\/tasks\/task-123$/);
    assert.equal(options.headers["X-Runway-Version"], "2024-11-06");
    return new Response(JSON.stringify({
      id: "task-123",
      status: "SUCCEEDED",
      createdAt: "2026-12-23T00:00:00.000Z",
      output: ["https://temporary.example/video.mp4"]
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const { getGenerationStatus } = await import("./provider.js");
    const result = await getGenerationStatus("task-123");
    assert.equal(result.status, "SUCCEEDED");
    assert.equal(result.outputAvailable, true);
    assert.equal("output" in result, false);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.RUNWAYML_API_SECRET;
    else process.env.RUNWAYML_API_SECRET = previousKey;
  }
});
