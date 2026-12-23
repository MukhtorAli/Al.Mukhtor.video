import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { createJobStore } from "./job-store.js";
import { createAuthStore } from "./auth-store.js";
import { createAuthRateLimiter } from "./auth-rate-limit.js";
import { createMonthlyBudget } from "./monthly-budget.js";
import { validateGeneration } from "./validation.js";
import { submitGeneration, getGenerationStatus, isProviderConfigured, estimateGenerationCost, MODEL } from "./provider.js";
import { isRequestOriginAllowed } from "./origin-policy.js";
import { assertSupportedRuntime } from "./runtime-mode.js";

// Refuse production until persistent PostgreSQL repositories replace the development JSON stores.
assertSupportedRuntime(process.env.NODE_ENV);

// Persistent local metadata store. Development only; not suitable for public production.
const generationJobs = createJobStore();
await generationJobs.init();
const authStore = createAuthStore();
await authStore.init();
const authRateLimiter = createAuthRateLimiter();
// Owner-approved hard cap: never raise above USD 10 per rolling 30-day window without renewed approval.
const monthlyBudget = createMonthlyBudget({ limitUsd: 10 });
await monthlyBudget.init();

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1";
const MAX_BODY_BYTES = 16 * 1024;
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || "";
// Paid generation is disabled unless an owner-configured per-job ceiling is set.
const MAX_GENERATION_COST_USD = Number(process.env.MAX_GENERATION_COST_USD ?? 0);

function sendJson(response, status, payload, extraHeaders = {}) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...extraHeaders
  });
  response.end(JSON.stringify(payload));
}


function readCookie(request, name) {
  const header = request.headers.cookie || "";
  const pair = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return pair ? pair.slice(name.length + 1) : "";
}

function sessionCookie(token, maxAge = 7 * 24 * 60 * 60) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `av_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure}`;
}

function currentUser(request) {
  return authStore.getUserForToken(readCookie(request, "av_session"));
}

function authRateLimited(request) {
  const key = request.socket.remoteAddress || "unknown";
  return authRateLimiter.isLimited(key);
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
  if (!isRequestOriginAllowed({
    method: request.method,
    origin,
    allowedOrigin: ALLOWED_ORIGIN,
    production: process.env.NODE_ENV === "production"
  })) {
    sendJson(response, 403, { error: "Request origin is not allowed.", code: "ORIGIN_NOT_ALLOWED" });
    return;
  }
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
      spendingLimitConfigured: Number.isFinite(MAX_GENERATION_COST_USD) && MAX_GENERATION_COST_USD > 0,
      provider: "runway",
      mode: !isProviderConfigured() ? "awaiting-api-key" : !Number.isFinite(MAX_GENERATION_COST_USD) || MAX_GENERATION_COST_USD <= 0 ? "awaiting-per-job-spending-limit" : "paid-generation-enabled"
    });
    return;
  }


  if (request.method === "GET" && url.pathname === "/api/me") {
    const user = currentUser(request);
    if (!user) { sendJson(response, 401, { error: "Authentication required." }); return; }
    sendJson(response, 200, { user });
    return;
  }

  if (request.method === "POST" && (url.pathname === "/api/auth/register" || url.pathname === "/api/auth/login")) {
    if (authRateLimited(request)) { sendJson(response, 429, { error: "Too many authentication attempts. Try again later." }); return; }
    try {
      const body = await readJson(request);
      const result = url.pathname.endsWith("/register")
        ? await authStore.register(body.email, body.password)
        : await authStore.login(body.email, body.password);
      if (result.error) { sendJson(response, 400, { error: result.error }); return; }
      const token = await authStore.createSession(result.user.id);
      sendJson(response, 200, { user: result.user }, { "set-cookie": sessionCookie(token) });
    } catch (error) {
      sendJson(response, error.status || 500, { error: error.status ? error.message : "Authentication failed." });
    }
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/auth/logout") {
    await authStore.revokeSession(readCookie(request, "av_session"));
    sendJson(response, 200, { ok: true }, { "set-cookie": sessionCookie("", 0) });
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
        model: MODEL,
        estimatedCostUsd: estimateGenerationCost(validation.value),
        configured: isProviderConfigured(),
        spendingLimitConfigured: Number.isFinite(MAX_GENERATION_COST_USD) && MAX_GENERATION_COST_USD > 0,
        paidRequestWillBeMade: false
      });
    } catch (error) {
      sendJson(response, error.status || 500, { error: error.message || "Could not estimate generation cost." });
    }
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/generations") {
    const user = currentUser(request);
    if (!user) { sendJson(response, 401, { error: "Authentication required." }); return; }
    sendJson(response, 200, { generations: generationJobs.listForUser(user.id) });
    return;
  }

  const statusMatch = url.pathname.match(/^\/api\/generations\/([0-9a-f-]{36})$/i);
  if (request.method === "GET" && statusMatch) {
    const user = currentUser(request);
    if (!user) { sendJson(response, 401, { error: "Authentication required." }); return; }
    const job = generationJobs.get(statusMatch[1]);
    if (!job || job.userId !== user.id) {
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
    const user = currentUser(request);
    if (!user) { sendJson(response, 401, { error: "Authentication required." }); return; }
    try {
      const body = await readJson(request);
      const validation = validateGeneration(body);
      if (!validation.ok) {
        sendJson(response, 400, { error: validation.error });
        return;
      }

      // Fail closed: a provider key alone must never authorize uncapped spending.
      if (!Number.isFinite(MAX_GENERATION_COST_USD) || MAX_GENERATION_COST_USD <= 0) {
        sendJson(response, 503, {
          error: "Paid generation is disabled until a positive per-job spending ceiling is configured.",
          code: "VIDEO_SPENDING_LIMIT_NOT_CONFIGURED"
        });
        return;
      }
      const estimatedCostUsd = estimateGenerationCost(validation.value);
      if (estimatedCostUsd > MAX_GENERATION_COST_USD) {
        sendJson(response, 400, {
          error: "This generation exceeds the per-video spending ceiling.",
          code: "VIDEO_SPENDING_LIMIT_EXCEEDED",
          estimatedCostUsd,
          maximumCostUsd: MAX_GENERATION_COST_USD
        });
        return;
      }
      if (!isProviderConfigured()) {
        sendJson(response, 503, {
          error: "Video generation provider is not configured yet.",
          code: "VIDEO_PROVIDER_NOT_CONFIGURED"
        });
        return;
      }

      // Reserve the estimated maximum before contacting Runway. Reservations are
      // intentionally conservative and remain counted for 30 days.
      const id = randomUUID();
      const reservation = await monthlyBudget.reserve(id, estimatedCostUsd);
      if (!reservation.ok) {
        sendJson(response, 429, {
          error: "The approved monthly generation budget has been reached.",
          code: "VIDEO_MONTHLY_BUDGET_EXCEEDED",
          monthlyLimitUsd: reservation.limitUsd,
          reservedUsd: reservation.reservedUsd,
          remainingUsd: reservation.remainingUsd,
          requestedUsd: reservation.requestedUsd
        });
        return;
      }

      // A paid request is submitted only after authentication, validation and both budget guards.
      const result = await submitGeneration(validation.value);
      await generationJobs.create(id, { providerTaskId: result.providerTaskId, userId: user.id, createdAt: new Date().toISOString() });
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
