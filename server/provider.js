/**
 * Runway Dev video provider adapter.
 *
 * Configure RUNWAYML_API_SECRET on the server only. Never expose it to the
 * browser or commit it to source control. The adapter submits a real paid task
 * only when a key is present; otherwise it fails closed.
 */
const API_BASE = "https://api.dev.runwayml.com/v1";
const API_VERSION = "2024-11-06";
// Fixed server-side model and price schedule. Do not let public request data or
// deployment environment silently select a more expensive model/rate.
export const MODEL = "gen4.5";
export const PRICE_PER_SECOND_USD = 0.12;

const RATIOS = {
  "16:9": "1280:720",
  "9:16": "720:1280",
  "1:1": "960:960"
};

export function isProviderConfigured() {
  return Boolean(process.env.RUNWAYML_API_SECRET);
}

export function estimateGenerationCost(request) {
  if (!request || ![5, 10].includes(request.duration_seconds)) {
    throw new Error("Only 5- or 10-second Gen-4.5 requests can be priced.");
  }
  return Number((request.duration_seconds * PRICE_PER_SECOND_USD).toFixed(2));
}

export async function getGenerationStatus(providerTaskId) {
  const apiKey = process.env.RUNWAYML_API_SECRET;
  if (!apiKey) {
    const error = new Error("VIDEO_PROVIDER_NOT_CONFIGURED");
    error.code = "VIDEO_PROVIDER_NOT_CONFIGURED";
    throw error;
  }

  const response = await fetch(`${API_BASE}/tasks/${encodeURIComponent(providerTaskId)}`, {
    method: "GET",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "X-Runway-Version": API_VERSION
    },
    signal: AbortSignal.timeout(15_000)
  });

  if (!response.ok) {
    const error = new Error("Video provider could not retrieve this task.");
    error.code = response.status === 404 ? "VIDEO_TASK_NOT_FOUND" : "VIDEO_PROVIDER_STATUS_ERROR";
    error.status = response.status === 404 ? 404 : response.status === 429 ? 429 : 502;
    throw error;
  }

  const task = await response.json();
  if (!task || typeof task.status !== "string") {
    const error = new Error("Video provider returned an invalid task status.");
    error.code = "VIDEO_PROVIDER_INVALID_RESPONSE";
    error.status = 502;
    throw error;
  }

  // Runway output URLs expire; keep them server-side until durable private storage exists.
  return {
    status: task.status,
    createdAt: task.createdAt || null,
    failure: task.failure || task.failureCode || null,
    outputAvailable: task.status === "SUCCEEDED" && Array.isArray(task.output) && task.output.length > 0
  };
}

export async function submitGeneration(request) {
  const apiKey = process.env.RUNWAYML_API_SECRET;
  if (!apiKey) {
    const error = new Error("VIDEO_PROVIDER_NOT_CONFIGURED");
    error.code = "VIDEO_PROVIDER_NOT_CONFIGURED";
    throw error;
  }

  const promptText = `${request.style} style. ${request.prompt}`;
  const response = await fetch(`${API_BASE}/text_to_video`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
      "X-Runway-Version": API_VERSION
    },
    body: JSON.stringify({
      model: MODEL,
      promptText,
      ratio: RATIOS[request.aspect_ratio],
      duration: request.duration_seconds
    }),
    signal: AbortSignal.timeout(30_000)
  });

  if (!response.ok) {
    const error = new Error("Video provider rejected the generation request.");
    error.code = response.status === 429 ? "VIDEO_PROVIDER_RATE_LIMITED" : "VIDEO_PROVIDER_ERROR";
    error.status = response.status === 429 ? 429 : 502;
    throw error;
  }

  const task = await response.json();
  if (!task || typeof task.id !== "string" || !task.id) {
    const error = new Error("Video provider returned an invalid task response.");
    error.code = "VIDEO_PROVIDER_INVALID_RESPONSE";
    error.status = 502;
    throw error;
  }

  return {
    provider: "runway",
    providerTaskId: task.id,
    estimatedCostUsd: estimateGenerationCost(request),
    status: "submitted"
  };
}
