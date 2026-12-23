import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMonthlyBudget } from "./monthly-budget.js";

async function withBudget(run) {
  const directory = await mkdtemp(join(tmpdir(), "video-budget-"));
  try {
    await run(join(directory, "budget.json"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("reserves costs up to the monthly cap and rejects the next request", async () => {
  await withBudget(async (filePath) => {
    const budget = createMonthlyBudget({ filePath, limitUsd: 10 });
    await budget.init();
    assert.equal((await budget.reserve("job-1", 1.2)).ok, true);
    assert.equal((await budget.reserve("job-2", 8.8)).remainingUsd, 0);
    const rejected = await budget.reserve("job-3", 0.01);
    assert.equal(rejected.ok, false);
    assert.equal(rejected.remainingUsd, 0);
  });
});

test("serializes concurrent reservations so the cap cannot be crossed", async () => {
  await withBudget(async (filePath) => {
    const budget = createMonthlyBudget({ filePath, limitUsd: 10 });
    await budget.init();
    const results = await Promise.all([
      budget.reserve("job-a", 6),
      budget.reserve("job-b", 6)
    ]);
    assert.equal(results.filter((item) => item.ok).length, 1);
    assert.equal(budget.getUsage().reservedUsd, 6);
  });
});

test("persists reservations across restarts and does not double reserve a job", async () => {
  await withBudget(async (filePath) => {
    const first = createMonthlyBudget({ filePath, limitUsd: 10 });
    await first.init();
    await first.reserve("job-1", 2.5);
    const second = createMonthlyBudget({ filePath, limitUsd: 10 });
    await second.init();
    const duplicate = await second.reserve("job-1", 2.5);
    assert.equal(duplicate.duplicate, true);
    assert.equal(second.getUsage().reservedUsd, 2.5);
    const stored = JSON.parse(await readFile(filePath, "utf8"));
    assert.equal(stored.reservations.length, 1);
  });
});

test("keeps reservations in the rolling 30-day window across calendar months", async () => {
  await withBudget(async (filePath) => {
    let now = Date.parse("2026-12-31T23:59:00.000Z");
    const budget = createMonthlyBudget({ filePath, limitUsd: 10, now: () => now });
    await budget.init();
    await budget.reserve("december-job", 10);
    now = Date.parse("2027-01-01T00:01:00.000Z");
    assert.equal(budget.getUsage().reservedUsd, 10);
    assert.equal((await budget.reserve("january-job", 0.01)).ok, false);
    now += 30 * 24 * 60 * 60 * 1000 + 1;
    assert.equal(budget.getUsage().reservedUsd, 0);
    assert.equal((await budget.reserve("february-job", 10)).ok, true);
  });
});

test("rejects reuse of a reservation ID with a different amount", async () => {
  await withBudget(async (filePath) => {
    const budget = createMonthlyBudget({ filePath, limitUsd: 10 });
    await budget.init();
    await budget.reserve("stable-job", 2);
    await assert.rejects(() => budget.reserve("stable-job", 3), /different amount/);
    assert.equal(budget.getUsage().reservedUsd, 2);
  });
});

test("fails closed instead of discarding malformed persisted reservations", async () => {
  await withBudget(async (filePath) => {
    const { writeFile } = await import("node:fs/promises");
    await writeFile(filePath, JSON.stringify({
      reservations: [{ jobId: "broken", amountCents: -100, reservedAt: "not-a-date" }]
    }));
    const budget = createMonthlyBudget({ filePath, limitUsd: 10 });
    await assert.rejects(() => budget.init(), /invalid reservation/);
  });
});

test("counts future-dated reservations conservatively", async () => {
  await withBudget(async (filePath) => {
    let now = Date.parse("2026-12-23T00:00:00.000Z");
    const budget = createMonthlyBudget({ filePath, limitUsd: 10, now: () => now });
    await budget.init();
    await budget.reserve("future-job", 4);
    now -= 60 * 60 * 1000;
    assert.equal(budget.getUsage().reservedUsd, 4);
  });
});
