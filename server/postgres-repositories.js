import { withUserDb } from "./db.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function requireUuid(value, label) {
  if (typeof value !== "string" || !UUID_RE.test(value)) {
    throw new TypeError(label + " must be a valid UUID.");
  }
}

function requirePool(pool) {
  if (!pool || typeof pool.connect !== "function") {
    throw new TypeError("A PostgreSQL pool with connect() is required.");
  }
}

/**
 * PostgreSQL repositories for the first production persistence integration.
 * All user-owned generation reads/writes execute inside withUserDb so the
 * transaction-local identity is applied before RLS-protected SQL.
 *
 * The global spend ledger is deliberately handled in its own transaction
 * with a transaction-scoped advisory lock. Deploy this module only with a
 * dedicated runtime DB role that has the minimum required table privileges.
 */
export function createPostgresRepositories(pool, { monthlyLimitUsd = 10, now = () => new Date() } = {}) {
  requirePool(pool);
  if (!Number.isFinite(monthlyLimitUsd) || monthlyLimitUsd <= 0) {
    throw new TypeError("A positive monthly spending limit is required.");
  }
  const limitCents = Math.round(monthlyLimitUsd * 100);
  if (!Number.isSafeInteger(limitCents) || limitCents <= 0) {
    throw new TypeError("Monthly spending limit is outside the supported range.");
  }

  return {
    async createGeneration({ id, userId, providerTaskId, estimatedCostUsd }) {
      requireUuid(id, "Generation ID");
      requireUuid(userId, "User ID");
      if (typeof providerTaskId !== "string" || !providerTaskId.trim()) throw new TypeError("Provider task ID is required.");
      if (!Number.isFinite(estimatedCostUsd) || estimatedCostUsd <= 0) throw new TypeError("A positive estimated cost is required.");
      const cents = Math.round(estimatedCostUsd * 100);
      return withUserDb(pool, userId, async (client) => {
        const result = await client.query(
          `INSERT INTO generation_jobs
             (id, user_id, provider, provider_task_id, status, estimated_cost_cents)
           VALUES ($1, $2, 'runway', $3, 'submitted', $4)
           RETURNING id, user_id, provider, provider_task_id, status, estimated_cost_cents, created_at, updated_at`,
          [id, userId, providerTaskId, cents]
        );
        return result.rows[0];
      });
    },

    async listGenerations(userId) {
      requireUuid(userId, "User ID");
      return withUserDb(pool, userId, async (client) => {
        const result = await client.query(
          `SELECT id, provider, provider_task_id, status, estimated_cost_cents, created_at, updated_at
             FROM generation_jobs
            WHERE user_id = $1
            ORDER BY created_at DESC
            LIMIT 100`,
          [userId]
        );
        return result.rows;
      });
    },

    async getGeneration(userId, generationId) {
      requireUuid(userId, "User ID");
      requireUuid(generationId, "Generation ID");
      return withUserDb(pool, userId, async (client) => {
        const result = await client.query(
          `SELECT id, provider, provider_task_id, status, estimated_cost_cents, created_at, updated_at
             FROM generation_jobs
            WHERE id = $1 AND user_id = $2
            LIMIT 1`,
          [generationId, userId]
        );
        return result.rows[0] || null;
      });
    },

    async reserveMonthlySpend(jobId, amountUsd) {
      requireUuid(jobId, "Generation ID");
      if (!Number.isFinite(amountUsd) || amountUsd <= 0) throw new TypeError("A positive reservation amount is required.");
      const amountCents = Math.round(amountUsd * 100);
      if (!Number.isSafeInteger(amountCents) || amountCents <= 0) throw new TypeError("Reservation amount is outside the supported range.");

      const client = await pool.connect();
      let open = false;
      try {
        await client.query("BEGIN");
        open = true;
        // A single global lock serializes cap checks across all application instances.
        await client.query("SELECT pg_advisory_xact_lock($1)", [741902611]);
        const duplicate = await client.query(
          "SELECT amount_cents FROM spend_reservations WHERE job_id = $1",
          [jobId]
        );
        if (duplicate.rows.length) {
          if (Number(duplicate.rows[0].amount_cents) !== amountCents) {
            throw new Error("A budget reservation cannot be reused with a different amount.");
          }
          const usage = await client.query(
            "SELECT COALESCE(SUM(amount_cents), 0)::bigint AS reserved_cents FROM spend_reservations WHERE reserved_at > $1",
            [new Date(now().getTime() - 30 * 24 * 60 * 60 * 1000)]
          );
          await client.query("COMMIT");
          open = false;
          const reservedCents = Number(usage.rows[0].reserved_cents);
          return { ok: true, duplicate: true, limitUsd: limitCents / 100, reservedUsd: reservedCents / 100, remainingUsd: Math.max(0, limitCents - reservedCents) / 100 };
        }

        const usage = await client.query(
          "SELECT COALESCE(SUM(amount_cents), 0)::bigint AS reserved_cents FROM spend_reservations WHERE reserved_at > $1",
          [new Date(now().getTime() - 30 * 24 * 60 * 60 * 1000)]
        );
        const reservedCents = Number(usage.rows[0].reserved_cents);
        if (!Number.isSafeInteger(reservedCents) || reservedCents < 0) throw new Error("Spend ledger returned an invalid total.");
        if (amountCents > limitCents - reservedCents) {
          await client.query("COMMIT");
          open = false;
          return { ok: false, limitUsd: limitCents / 100, reservedUsd: reservedCents / 100, remainingUsd: Math.max(0, limitCents - reservedCents) / 100, requestedUsd: amountCents / 100 };
        }

        await client.query(
          "INSERT INTO spend_reservations (job_id, amount_cents, reserved_at) VALUES ($1, $2, $3)",
          [jobId, amountCents, now()]
        );
        await client.query("COMMIT");
        open = false;
        const total = reservedCents + amountCents;
        return { ok: true, duplicate: false, limitUsd: limitCents / 100, reservedUsd: total / 100, remainingUsd: Math.max(0, limitCents - total) / 100 };
      } catch (error) {
        if (open) {
          try { await client.query("ROLLBACK"); } catch (rollbackError) { error.rollbackError = rollbackError; }
        }
        throw error;
      } finally {
        client.release();
      }
    }
  };
}
