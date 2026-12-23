import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJobStore } from "./job-store.js";

test("job metadata survives store re-initialization", async () => {
  const directory = await mkdtemp(join(tmpdir(), "video-jobs-"));
  const file = join(directory, "jobs.json");
  try {
    const first = createJobStore(file);
    await first.init();
    await first.create("public-job-id", {
      providerTaskId: "provider-task-123",
      createdAt: "2026-12-23T00:00:00.000Z"
    });

    const restarted = createJobStore(file);
    await restarted.init();
    assert.deepEqual(restarted.get("public-job-id"), {
      providerTaskId: "provider-task-123",
      createdAt: "2026-12-23T00:00:00.000Z"
    });
    assert.equal(restarted.get("missing"), undefined);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("concurrent job writes are serialized and retained", async () => {
  const directory = await mkdtemp(join(tmpdir(), "video-jobs-"));
  const file = join(directory, "jobs.json");
  try {
    const store = createJobStore(file);
    await store.init();
    await Promise.all(Array.from({ length: 12 }, (_, index) =>
      store.create(`job-${index}`, { providerTaskId: `task-${index}` })
    ));
    const restarted = createJobStore(file);
    await restarted.init();
    for (let index = 0; index < 12; index += 1) {
      assert.equal(restarted.get(`job-${index}`).providerTaskId, `task-${index}`);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
