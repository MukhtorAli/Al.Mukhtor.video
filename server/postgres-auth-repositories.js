import { withUserDb, withSessionTokenDb } from "./db.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH_RE = /^[0-9a-f]{64}$/i;

function requirePool(pool) {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL pool with connect() and query() is required.");
  }
}

function requireHash(value, label) {
  if (typeof value !== "string" || !HASH_RE.test(value)) throw new TypeError(label + " must be a SHA-256 hex digest.");
}

/**
 * PostgreSQL authentication persistence. Password derivation and raw cookie
 * token generation remain in the application layer; only password hashes and
 * SHA-256 session-token digests are persisted.
 */
export function createPostgresAuthRepositories(pool) {
  requirePool(pool);

  return {
    async createUser({ id, email, salt, passwordHash }) {
      if (typeof id !== "string" || !UUID_RE.test(id)) throw new TypeError("User ID must be a valid UUID.");
      if (typeof email !== "string" || !email.trim() || email.length > 254) throw new TypeError("A valid email is required.");
      if (typeof salt !== "string" || !salt || typeof passwordHash !== "string" || !/^[0-9a-f]{128}$/i.test(passwordHash)) {
        throw new TypeError("A valid password salt and scrypt hash are required.");
      }
      const normalizedEmail = email.trim().toLowerCase();
      const result = await pool.query(
        `INSERT INTO app_users (id, email, password_salt, password_hash)
         VALUES ($1, $2, $3, $4)
         RETURNING id, email, password_salt, password_hash, created_at`,
        [id, normalizedEmail, salt, passwordHash]
      );
      return result.rows[0];
    },

    async getUserByEmail(email) {
      if (typeof email !== "string" || !email.trim()) return null;
      const result = await pool.query(
        "SELECT id, email, password_salt, password_hash, created_at FROM app_users WHERE email = $1 LIMIT 1",
        [email.trim().toLowerCase()]
      );
      return result.rows[0] || null;
    },

    async createSession({ tokenHash, userId, expiresAt }) {
      requireHash(tokenHash, "Session token hash");
      if (typeof userId !== "string" || !UUID_RE.test(userId)) throw new TypeError("User ID must be a valid UUID.");
      const expiry = expiresAt instanceof Date ? expiresAt : new Date(expiresAt);
      if (!Number.isFinite(expiry.getTime()) || expiry <= new Date()) throw new TypeError("Session expiry must be in the future.");
      return withUserDb(pool, userId, async (client) => {
        const result = await client.query(
          `INSERT INTO app_sessions (token_hash, user_id, expires_at)
           VALUES ($1, $2, $3)
           RETURNING token_hash, user_id, expires_at, created_at`,
          [tokenHash, userId, expiry]
        );
        return result.rows[0];
      });
    },

    async getUserForTokenHash(tokenHash) {
      requireHash(tokenHash, "Session token hash");
      return withSessionTokenDb(pool, tokenHash, async (client) => {
        const result = await client.query(
          `SELECT u.id, u.email
             FROM app_sessions AS s
             JOIN app_users AS u ON u.id = s.user_id
            WHERE s.token_hash = $1 AND s.expires_at > now()
            LIMIT 1`,
          [tokenHash]
        );
        return result.rows[0] || null;
      });
    },

    async revokeSession(tokenHash) {
      requireHash(tokenHash, "Session token hash");
      return withSessionTokenDb(pool, tokenHash, async (client) => {
        const result = await client.query(
          "DELETE FROM app_sessions WHERE token_hash = $1 RETURNING token_hash",
          [tokenHash]
        );
        return result.rowCount > 0;
      });
    }
  };
}
