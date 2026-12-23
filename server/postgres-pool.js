const DEFAULT_POOL_MAX = 10;
const DEFAULT_IDLE_TIMEOUT_MS = 30_000;
const DEFAULT_CONNECTION_TIMEOUT_MS = 5_000;

function positiveInteger(value, fallback, name, maximum) {
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new Error(`${name} must be an integer between 1 and ${maximum}.`);
  }
  return parsed;
}

/**
 * Validate PostgreSQL connection settings without opening a connection.
 * The caller supplies the pg Pool constructor; this keeps configuration
 * testable and prevents accidental credential access during module import.
 */
export function getPostgresPoolConfig(env = process.env) {
  const connectionString = typeof env.DATABASE_URL === "string" ? env.DATABASE_URL.trim() : "";
  if (!connectionString) {
    throw new Error("DATABASE_URL is required before PostgreSQL can be enabled.");
  }

  let parsed;
  try {
    parsed = new URL(connectionString);
  } catch {
    throw new Error("DATABASE_URL must be a valid PostgreSQL connection URL.");
  }
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("DATABASE_URL must use the postgres:// or postgresql:// scheme.");
  }
  if (!parsed.hostname || !parsed.username || !parsed.pathname || parsed.pathname === "/") {
    throw new Error("DATABASE_URL must include a host, username, and database name.");
  }

  const production = env.NODE_ENV === "production";
  const sslMode = String(env.DATABASE_SSL || (production ? "require" : "disable")).toLowerCase();
  if (!["disable", "require", "verify-full"].includes(sslMode)) {
    throw new Error("DATABASE_SSL must be disable, require, or verify-full.");
  }
  if (production && sslMode === "disable") {
    throw new Error("PostgreSQL SSL cannot be disabled in production.");
  }

  const config = {
    connectionString,
    max: positiveInteger(env.PG_POOL_MAX, DEFAULT_POOL_MAX, "PG_POOL_MAX", 50),
    idleTimeoutMillis: positiveInteger(env.PG_IDLE_TIMEOUT_MS, DEFAULT_IDLE_TIMEOUT_MS, "PG_IDLE_TIMEOUT_MS", 300_000),
    connectionTimeoutMillis: positiveInteger(env.PG_CONNECTION_TIMEOUT_MS, DEFAULT_CONNECTION_TIMEOUT_MS, "PG_CONNECTION_TIMEOUT_MS", 60_000),
    application_name: "ai-video-generator"
  };
  if (sslMode !== "disable") config.ssl = { rejectUnauthorized: true };
  return config;
}

export function createPostgresPool(Pool, env = process.env) {
  if (typeof Pool !== "function") {
    throw new TypeError("The PostgreSQL Pool constructor from the pg package is required.");
  }
  return new Pool(getPostgresPoolConfig(env));
}
