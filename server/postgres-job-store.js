import { withUserDb } from "./db.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_STATUSES = new Set(["queued", "submitted", "processing", "succeeded", "failed", "canceled"]);

function requiredString(value, name, maximum = 20_000) {
  if (typeof value !== "string" || value.length === 0 || value.length > maximum) {
    throw new TypeError(`${name} must be a non-empty string of at most ${maximum} characters.`);
  }
  return value;
}

/**
 * PostgreSQL-backed generation-job repository.
 *
 * Every operation runs under transaction-local RLS identity. The userId must
 * come from a validated server-side session, never from request data.
 * This adapter is intentionally not wired into the HTTP server until the
 * complete DB runtime and live integration tests are enabled.
 */
export function createPostgresJobStore(pool) {
  if (!pool || typeof pool.connect !== "function") {
    throw new TypeError("A PostgreSQL pool with connect() is required.");
  }

  async function create(id, job) {
    requiredString(id, "Job ID", 36);
    if (!UUID_RE.test(id)) throw new TypeError("Job ID must be a UUID.");
    if (!job || typeof job !== "object") throw new TypeError("A generation job is required.");
    const userId = requiredString(job.userId, "User ID", 36);
    if (!UUID_RE.test(userId)) throw new TypeError("User ID must be a UUID.");
    const provider = requiredString(job.provider || "runway", "Provider", 32);
    const providerTaskId = requiredString(job.providerTaskId, "Provider task ID", 255);
    const model = requiredString(job.model, "Model", 64);
    const prompt = requiredString(job.prompt, "Prompt", 10_000);
    const aspectRatio = requiredString(job.aspect_ratio, "Aspect ratio", 8);
    const duration = Number(job.duration_seconds);
    const style = requiredString(job.style, "Style", 64);
    const quality = requiredString(job.quality, "Quality", 32);
    const estimatedCost = Number(job.estimatedCostUsd);
    const status = job.status || "submitted";

    if (!["16:9", "9:16", "1:1"].includes(aspectRatio)) throw new TypeError("Unsupported aspect ratio.");
    if (![5, 10].includes(duration)) throw new TypeError("Unsupported generation duration.");
    if (!Number.isFinite(estimatedCost) || estimatedCost < 0) throw new TypeError("Estimated cost must be a non-negative number.");
    if (!ALLOWED_STATUSES.has(status)) throw new TypeError("Unsupported generation status.");

    return withUserDb(pool, userId, async (client) => {
      const result = await client.query(
        `INSERT INTO public.generation_jobs
          (id, user_id, provider, provider_task_id, model, prompt, aspect_ratio,
           duration_seconds, style, quality, estimated_cost_usd, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING id, user_id, provider, provider_task_id, model, prompt,
                   aspect_ratio, duration_seconds, style, quality,
                   estimated_cost_usd, status, created_at`,
        [id, userId, provider, providerTaskId, model, prompt, aspectRatio,
          duration, style, quality, estimatedCost, status]
      );
      return mapJob(result.rows?.[0]);
    });
  }

  async function get(id, userId) {
    requiredString(id, "Job ID", 36);
    if (!UUID_RE.test(id)) throw new TypeError("Job ID must be a UUID.");
    return withUserDb(pool, userId, async (client) => {
      const result = await client.query(
        `SELECT id, user_id, provider, provider_task_id, model, prompt,
                aspect_ratio, duration_seconds, style, quality,
                estimated_cost_usd, status, created_at
         FROM public.generation_jobs WHERE id = $1 LIMIT 1`,
        [id]
      );
      return result.rows?.[0] ? mapJob(result.rows[0]) : undefined;
    });
  }

  async function listForUser(userId) {
    return withUserDb(pool, userId, async (client) => {
      const result = await client.query(
        `SELECT id, user_id, provider, provider_task_id, model, prompt,
                aspect_ratio, duration_seconds, style, quality,
                estimated_cost_usd, status, created_at
         FROM public.generation_jobs ORDER BY created_at DESC`
      );
      return (result.rows || []).map(mapJob);
    });
  }

  return { create, get, listForUser };
}

function mapJob(row) {
  if (!row) return undefined;
  return {
    id: row.id,
    userId: row.user_id,
    provider: row.provider,
    providerTaskId: row.provider_task_id,
    model: row.model,
    prompt: row.prompt,
    aspect_ratio: row.aspect_ratio,
    duration_seconds: row.duration_seconds,
    style: row.style,
    quality: row.quality,
    estimatedCostUsd: Number(row.estimated_cost_usd),
    status: row.status,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at
  };
}
