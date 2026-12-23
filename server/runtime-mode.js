/**
 * The current JSON-backed repositories are development-only.
 * Refuse production startup rather than silently running with local,
 * single-process files that do not provide durable shared state or RLS.
 *
 * Remove this gate only when PostgreSQL repositories are wired into the
 * HTTP server and their live integration/security tests pass.
 */
export function assertSupportedRuntime(nodeEnv = process.env.NODE_ENV) {
  if (nodeEnv === "production") {
    throw new Error(
      "Production startup is disabled: PostgreSQL-backed auth, jobs, and transactional budget repositories are not wired yet."
    );
  }
}
