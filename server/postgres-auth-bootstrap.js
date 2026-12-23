import { createHash } from "node:crypto";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SESSION_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

function requirePool(pool) {
  if (!pool || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool with query() is required.");
  }
}

function normalizeEmail(email) {
  if (typeof email !== "string") return null;
  const normalized = email.trim().toLowerCase();
  if (normalized.length > 254 || !EMAIL_RE.test(normalized)) return null;
  return normalized;
}

/**
 * Pre-login account lookup. The SQL function is the only permitted
 * cross-user lookup path; its DB role must be configured as documented.
 * Password verification remains the responsibility of the auth service.
 */
export async function lookupPostgresUser(pool, emailInput) {
  requirePool(pool);
  const email = normalizeEmail(emailInput);
  if (!email) return null;

  const result = await pool.query(
    "SELECT user_id, email, password_salt, password_hash FROM public.auth_lookup_user($1)",
    [email]
  );
  const row = result?.rows?.[0];
  if (!row || !UUID_RE.test(row.user_id) ||
      typeof row.email !== "string" ||
      typeof row.password_salt !== "string" ||
      typeof row.password_hash !== "string") return null;

  return {
    id: row.user_id,
    email: row.email,
    salt: row.password_salt,
    passwordHash: row.password_hash
  };
}

/**
 * Resolve an opaque browser session token without exposing it to SQL.
 * Only its SHA-256 digest is passed to the narrow bootstrap function.
 */
export async function resolvePostgresSessionUserId(pool, token) {
  requirePool(pool);
  if (typeof token !== "string" || !SESSION_TOKEN_RE.test(token)) return null;

  const tokenHash = createHash("sha256").update(token).digest("hex");
  const result = await pool.query(
    "SELECT user_id FROM public.auth_resolve_session($1)",
    [tokenHash]
  );
  const userId = result?.rows?.[0]?.user_id;
  return typeof userId === "string" && UUID_RE.test(userId) ? userId : null;
}
