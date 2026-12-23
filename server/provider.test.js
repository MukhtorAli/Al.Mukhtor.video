import test from "node:test";
import assert from "node:assert/strict";
import { submitGeneration } from "./provider.js";

test("provider boundary fails closed until a provider is configured", async () => {
  await assert.rejects(
    submitGeneration({ prompt: "A test scene" }),
    (error) => error.code === "VIDEO_PROVIDER_NOT_CONFIGURED"
  );
});
