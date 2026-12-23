import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { createJobStore } from "./job-store.js";
import { validateGeneration } from "./validation.js";
import { submitGeneration, getGenerationStatus, isProviderConfigured, estimateGenerationCost } from "./provider.js";

// Persistent local metadata store. Use a managed database for multi-instance production.
const generationJobs = createJobStore();
await generationJobs.init();

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1";
const MAX_BODY_BYTES = 16 * 1024;
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || "";

function sendJson(response, status, payload) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  response.end(JSON.stringify(payload));
}

async function readJson(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) {
      const error = new Error("Request body is too large.");
      error.status = 413;
      throw error;
    }
  }
  try {
    return JSON.parse(body || "{}");
  } catch {
    const error = new Error("Request body must be valid JSON.");
    error.status = 400;
    throw error;
  }
}

const server = createServer(async (request, response) => {
  const origin = request.headers.origin;
  if (origin && ALLOWED_ORIGIN && origin === ALLOWED_ORIGIN) {
    response.setHeader("access-control-allow-origin", ALLOWED_ORIGIN);
    response.setHeader("vary", "Origin");
  }
  if (request.method === "OPTIONS") {
    response.writeHead(204, {
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "content-type"
    });
    response.end();
    return;
  }

  const url = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);

  if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
    try {
      const html = await readFile(new URL("../index.html", import.meta.url));
      response.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff"
      });
      response.end(html);
    } catch {
      sendJson(response, 500, { error: "Frontend file could not be loaded." });
    }
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/health") {
    sendJson(response, 200, {
      ok: true,
      service: "ai-video-generator-api",
      providerConfigured: isProviderConfigured(),
      provider: "runway",
      mode: isProviderConfigured() ? "provider-ready" : "awaiting-api-key"
    });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/estimate") {
    try {
      const body = await readJson(request);
      const validation = validateGeneration(body);
      if (!validation.ok) {
        sendJson(response, 400, { error: validation.error });
        return;
      }
      sendJson(response, 200, {
        provider: "runway",
        model: process.env.RUNWAY_MODEL || "gen4.5",
        estimatedCostUsd: estimateGenerationCost(validation.value),
        configured: isProviderConfigured(),
        paidRequestWillBeMade: false
      });
    } catch (error) {
      sendJson(response, error.status || 500, { error: error.message || "Could not estimate generation cost." });
    }
    return;
  }

  const statusMatch = url.pathname.match(/^\/api\/generations\/([0-9a-f-]{36})$/i);
  if (request.method === "GET" && statusMatch) {
    const job = generationJobs.get(statusMatch[1]);
    if (!job) {
      sendJson(response, 404, { error: "Generation not found." });
      return;
    }
    try {
      const providerStatus = await getGenerationStatus(job.providerTaskId);
      sendJson(response, 200, {
        id: statusMatch[1],
        provider: "runway",
        status: providerStatus.status,
        createdAt: providerStatus.createdAt,
        outputAvailable: providerStatus.outputAvailable,
        failure: providerStatus.failure
      });
    } catch (error) {
      sendJson(response, error.status || 502, {
        error: error.status === 404 ? "Provider task was not found or is no longer available." : "Could not retrieve generation status.",
        code: error.code || "VIDEO_PROVIDER_STATUS_ERROR"
      });
    }
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/generations") {
    try {
      const body = await readJson(request);
      const validation = validateGeneration(body);
      if (!validation.ok) {
        sendJson(response, 400, { error: validation.error });
        return;
      }

      // A paid request is submitted only when the server has a provider key.
      const result = await submitGeneration(validation.value);
      const id = randomUUID();
      await generationJobs.create(id, { providerTaskId: result.providerTaskId, createdAt: new Date().toISOString() });
      sendJson(response, 202, {
        id,
        provider: result.provider,
        estimatedCostUsd: result.estimatedCostUsd,
        status: result.status,
        statusUrl: `/api/generations/${id}`
      });
    } catch (error) {
      if (error.code === "VIDEO_PROVIDER_NOT_CONFIGURED") {
        sendJson(response, 503, {
          error: "Video generation provider is not configured yet.",
          code: error.code
        });
        return;
      }
      sendJson(response, error.status || 500, {
        error: error.status ? error.message : "Internal server error."
      });
    }
    return;
  }

  sendJson(response, 404, { error: "Not found." });
});

server.listen(PORT, HOST, () => {
  console.log(`AI Video Generator API listening on http://${HOST}:${PORT}`);
});
