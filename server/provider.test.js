import test from "node:test";
import assert from "node:assert/strict";
import { submitGeneration, estimateGenerationCost, MODEL, PRICE_PER_SECOND_USD } from "./provider.js";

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

test("pins the approved Runway Gen-4.5 model and verified price", () => {
  assert.equal(MODEL, "gen4.5");
  assert.equal(PRICE_PER_SECOND_USD, 0.12);
});

test("estimates 5- and 10-second Gen-4.5 jobs exactly", () => {
  assert.equal(estimateGenerationCost({ duration_seconds: 5 }), 0.6);
  assert.equal(estimateGenerationCost({ duration_seconds: 10 }), 1.2);
});

test("rejects durations outside the server-validated price schedule", () => {
  for (const duration_seconds of [0, 2, 6, 15, "10", null]) {
    assert.throws(() => estimateGenerationCost({ duration_seconds }), /Only 5- or 10-second/);
  }
  assert.throws(() => estimateGenerationCost(null), /Only 5- or 10-second/);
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
