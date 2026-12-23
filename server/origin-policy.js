const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function isRequestOriginAllowed({
  method,
  origin,
  allowedOrigin,
  production = false
} = {}) {
  const requestMethod = typeof method === "string" ? method.toUpperCase() : "";
  const hasConfiguredOrigin = typeof allowedOrigin === "string" && allowedOrigin.length > 0;

  // If an Origin header is present, it must match the configured trusted origin.
  if (origin && hasConfiguredOrigin && origin !== allowedOrigin) return false;

  // In production, every state-changing browser request must carry the exact
  // configured origin. An unset allowlist therefore fails closed for writes.
  if (production && !SAFE_METHODS.has(requestMethod)) {
    return hasConfiguredOrigin && origin === allowedOrigin;
  }

  return true;
}
