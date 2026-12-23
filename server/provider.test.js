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
