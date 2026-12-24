const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function isValidOrigin(value) {
  if (typeof value !== "string" || value.length === 0 || value === "null") return false;
  try {
    const parsed = new URL(value);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      parsed.origin === value &&
      parsed.username === "" &&
      parsed.password === "";
  } catch {
    return false;
  }
}

export function isRequestOriginAllowed({
  method,
  origin,
  allowedOrigin,
  production = false
} = {}) {
  const requestMethod = typeof method === "string" ? method.toUpperCase() : "";
  const hasConfiguredOrigin = typeof allowedOrigin === "string" && allowedOrigin.length > 0;

  // Reject opaque/malformed browser origins rather than treating them as absent.
  if (origin !== undefined && origin !== null && !isValidOrigin(origin)) return false;
  if (hasConfiguredOrigin && !isValidOrigin(allowedOrigin)) return false;

  // If an Origin header is present, it must match the configured trusted origin.
  if (origin && hasConfiguredOrigin && origin !== allowedOrigin) return false;

  // In production, every state-changing browser request must carry the exact
  // configured origin. An unset allowlist therefore fails closed for writes.
  if (production && !SAFE_METHODS.has(requestMethod)) {
    return hasConfiguredOrigin && origin === allowedOrigin;
  }

  return true;
}
