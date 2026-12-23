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


test("generation history is isolated by user and sorted newest first", async () => {
  const directory = await mkdtemp(join(tmpdir(), "video-jobs-"));
  const file = join(directory, "jobs.json");
  try {
    const store = createJobStore(file);
    await store.init();
    await store.create("job-old", { providerTaskId: "task-old", userId: "user-a", createdAt: "2026-12-20T00:00:00.000Z" });
    await store.create("job-new", { providerTaskId: "task-new", userId: "user-a", createdAt: "2026-12-23T00:00:00.000Z" });
    await store.create("job-other", { providerTaskId: "task-other", userId: "user-b", createdAt: "2026-12-24T00:00:00.000Z" });
    assert.deepEqual(store.listForUser("user-a").map((job) => job.id), ["job-new", "job-old"]);
    assert.deepEqual(store.listForUser("user-b").map((job) => job.id), ["job-other"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});


test("failed persistence rolls back the job and later writes can recover", async () => {
  const directory = await mkdtemp(join(tmpdir(), "video-jobs-"));
  const file = join(directory, "jobs.json");
  try {
    await (await import("node:fs/promises")).writeFile(file, "not a directory");
    const store = createJobStore(join(file, "jobs.json"));
    await store.init().catch(() => {});
    await assert.rejects(() => store.create("job-fail", { providerTaskId: "task-fail" }));
    assert.equal(store.get("job-fail"), undefined);

    await rm(file, { recursive: true, force: true });
    await store.create("job-retry", { providerTaskId: "task-retry" });
    assert.equal(store.get("job-retry").providerTaskId, "task-retry");

    const restarted = createJobStore(join(file, "jobs.json"));
    await restarted.init();
    assert.equal(restarted.get("job-retry").providerTaskId, "task-retry");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
