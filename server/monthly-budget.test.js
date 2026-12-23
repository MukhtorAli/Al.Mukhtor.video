import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMonthlyBudget } from "./monthly-budget.js";

async function withTempBudget(run) {
  const directory = await mkdtemp(join(tmpdir(), "video-budget-"));
  try {
    await run(join(directory, "budget.json"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("concurrent reservations never exceed the rolling budget cap", async () => {
  await withTempBudget(async (filePath) => {
    const budget = createMonthlyBudget({ filePath, limitUsd: 1 });
    await budget.init();
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, index) => budget.reserve(`job-${index}`, 0.30))
    );
    assert.equal(results.filter((result) => result.ok).length, 3);
    assert.equal(budget.getUsage().reservedUsd, 0.90);
    assert.equal(budget.getUsage().remainingUsd, 0.10);
  });
});

test("repeating the same reservation is idempotent and amount changes are rejected", async () => {
  await withTempBudget(async (filePath) => {
    const budget = createMonthlyBudget({ filePath, limitUsd: 2 });
    await budget.init();
    const first = await budget.reserve("job-1", 0.75);
    const duplicate = await budget.reserve("job-1", 0.75);
    assert.equal(first.ok, true);
    assert.equal(duplicate.ok, true);
    assert.equal(duplicate.duplicate, true);
    assert.equal(budget.getUsage().reservedUsd, 0.75);
    await assert.rejects(() => budget.reserve("job-1", 0.50), /cannot be reused/);
  });
});

test("reservations expire after the rolling 30-day window", async () => {
  await withTempBudget(async (filePath) => {
    let now = Date.UTC(2026, 0, 1);
    const budget = createMonthlyBudget({ filePath, limitUsd: 1, now: () => now });
    await budget.init();
    await budget.reserve("old-job", 1);
    assert.equal(budget.getUsage().remainingUsd, 0);
    now += 30 * 24 * 60 * 60 * 1000 + 1;
    assert.equal(budget.getUsage().reservedUsd, 0);
    assert.equal((await budget.reserve("new-job", 1)).ok, true);
  });
});

test("reservations survive store re-initialization", async () => {
  await withTempBudget(async (filePath) => {
    const first = createMonthlyBudget({ filePath, limitUsd: 3 });
    await first.init();
    await first.reserve("persisted-job", 1.25);
    const restarted = createMonthlyBudget({ filePath, limitUsd: 3 });
    await restarted.init();
    assert.equal(restarted.getUsage().reservedUsd, 1.25);
    assert.equal(restarted.getUsage().remainingUsd, 1.75);
  });
});

test("refuses to initialize a corrupted reservation ledger", async () => {
  await withTempBudget(async (filePath) => {
    await writeFile(filePath, JSON.stringify({ reservations: [{ jobId: "bad", amountCents: -1 }] }));
    const budget = createMonthlyBudget({ filePath, limitUsd: 3 });
    await assert.rejects(() => budget.init(), /invalid reservation/);
  });
});

test("failed persistence rolls back the in-memory reservation", async () => {
  await withTempBudget(async (filePath) => {
    await writeFile(filePath, "not a directory");
    const budget = createMonthlyBudget({ filePath: join(filePath, "budget.json"), limitUsd: 1 });
    await budget.init().catch(() => {});
    await assert.rejects(() => budget.reserve("job-fail", 0.50));
    assert.equal(budget.getUsage().reservedUsd, 0);
  });
});
