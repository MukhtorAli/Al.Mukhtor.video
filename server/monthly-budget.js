import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";

function toCents(value) {
  if (!Number.isFinite(value) || value <= 0) throw new Error("Budget amounts must be positive finite numbers.");
  return Math.round(value * 100);
}

const WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Conservative single-process monthly spend guard.
 * Reservations are retained for a rolling 30-day window once a provider request may have
 * reached Runway. This intentionally prefers blocking later jobs over risking
 * spending beyond the configured cap. Use a transactional database before
 * running multiple server instances.
 */
export function createMonthlyBudget({ filePath = process.env.BUDGET_STORE_PATH || new URL("../data/budget.json", import.meta.url), limitUsd, now = () => Date.now() } = {}) {
  const limitCents = toCents(limitUsd);
  const target = filePath instanceof URL ? filePath : String(filePath);
  let reservations = [];
  let queue = Promise.resolve();

  async function persist() {
    const directory = target instanceof URL ? new URL(".", target) : dirname(target);
    const temporary = target instanceof URL ? new URL(`./budget.${randomUUID()}.tmp`, target) : `${target}.${randomUUID()}.tmp`;
    await mkdir(directory, { recursive: true });
    await writeFile(temporary, JSON.stringify({ reservations }, null, 2), { encoding: "utf8", mode: 0o600 });
    await rename(temporary, target);
  }

  async function init() {
    try {
      const parsed = JSON.parse(await readFile(target, "utf8"));
      if (!parsed || !Array.isArray(parsed.reservations)) throw new Error("Budget store has invalid format.");
      const valid = parsed.reservations.every((item) =>
        item && Number.isSafeInteger(item.amountCents) && item.amountCents > 0 &&
        typeof item.jobId === "string" && item.jobId.length > 0 &&
        (Number.isFinite(item.reservedAtMs) || Number.isFinite(Date.parse(item.reservedAt)))
      );
      if (!valid) throw new Error("Budget store contains an invalid reservation; refusing paid requests.");
      reservations = parsed.reservations;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      await persist();
    }
  }

  function serialize(operation) {
    const result = queue.then(operation);
    queue = result.then(() => undefined, () => undefined);
    return result;
  }

  function snapshot() {
    const currentTime = now();
    const reservedCents = reservations
      .filter((item) => {
        const timestamp = Number.isFinite(item.reservedAtMs) ? item.reservedAtMs : Date.parse(item.reservedAt);
        return Number.isFinite(timestamp) && timestamp > currentTime - WINDOW_MS;
      })
      .reduce((sum, item) => sum + item.amountCents, 0);
    return {
      window: "rolling-30-days",
      limitUsd: limitCents / 100,
      reservedUsd: reservedCents / 100,
      remainingUsd: Math.max(0, limitCents - reservedCents) / 100
    };
  }

  return {
    init,
    getUsage() {
      return snapshot();
    },
    reserve(jobId, amountUsd) {
      return serialize(async () => {
        if (typeof jobId !== "string" || !jobId) throw new Error("A job ID is required.");
        const amountCents = toCents(amountUsd);
        const existing = reservations.find((item) => item.jobId === jobId);
        if (existing) {
          if (existing.amountCents !== amountCents) {
            throw new Error("A budget reservation cannot be reused with a different amount.");
          }
          return { ok: true, ...snapshot(), duplicate: true };
        }

        const before = snapshot();
        if (amountCents > limitCents - Math.round(before.reservedUsd * 100)) {
          return { ok: false, ...before, requestedUsd: amountCents / 100 };
        }

        const timestamp = now();
        const reservation = { jobId, amountCents, reservedAt: new Date(timestamp).toISOString(), reservedAtMs: timestamp };
        reservations.push(reservation);
        try {
          await persist();
        } catch (error) {
          reservations = reservations.filter((item) => item !== reservation);
          throw error;
        }
        return { ok: true, ...snapshot(), duplicate: false };
      });
    }
  };
}
