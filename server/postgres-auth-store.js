import {
  createHash,
  randomBytes,
  randomUUID,
  scrypt as scryptCallback,
  timingSafeEqual
} from "node:crypto";
import { promisify } from "node:util";
import { withUserDb, withSessionTokenDb } from "./db.js";
import {
  lookupPostgresUser,
  resolvePostgresSessionUserId
} from "./postgres-auth-bootstrap.js";

const scrypt = promisify(scryptCallback);
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function normalizeEmail(value) {
  if (typeof value !== "string") return "";
  return value.trim().toLowerCase();
}

async function derivePasswordHash(password, salt) {
  return (await scrypt(password, salt, 64)).toString("hex");
}

/**
 * PostgreSQL-backed auth repository.
 *
 * The pool must use the least-privilege app_runtime role described in the production database runbook. This adapter targets server/migrations, not the separate db/migrations schema.
 * This adapter is intentionally not wired into the HTTP server until live DB
 * integration tests and deployment configuration are available.
 */
export function createPostgresAuthStore(pool, { now = () => Date.now() } = {}) {
  if (!pool || typeof pool.query !== "function" || typeof pool.connect !== "function") {
    throw new TypeError("A PostgreSQL pool with query() and connect() is required.");
  }

  async function register(emailInput, password) {
    const email = normalizeEmail(emailInput);
    if (!EMAIL_RE.test(email) || email.length > 254) {
      return { error: "Enter a valid email address." };
    }
    if (typeof password !== "string" || password.length < 12 || password.length > 128) {
      return { error: "Password must contain 12–128 characters." };
    }

    const existing = await lookupPostgresUser(pool, email);
    if (existing) return { error: "An account with this email already exists." };

    const id = randomUUID();
    const salt = randomBytes(16).toString("hex");
    const passwordHash = await derivePasswordHash(password, salt);
    try {
      await withUserDb(pool, id, async (client) => {
        await client.query(
          "INSERT INTO public.app_users (id, email, password_salt, password_hash) VALUES ($1, $2, $3, $4)",
          [id, email, salt, passwordHash]
        );
      });
    } catch (error) {
      // The pre-check is for a friendly response; the unique constraint is the
      // authority when two registrations race for the same normalized email.
      if (error?.code === "23505" && error?.constraint === "app_users_email_key") {
        return { error: "An account with this email already exists." };
      }
      throw error;
    }
    return { user: { id, email } };
  }

  async function login(emailInput, password) {
    const email = normalizeEmail(emailInput);
    // Match registration limits before doing database or scrypt work. This
    // bounds attacker-controlled password input and avoids needless lookups.
    if (!EMAIL_RE.test(email) || email.length > 254 ||
        typeof password !== "string" || password.length < 12 || password.length > 128) {
      return { error: "Email or password is incorrect." };
    }
    const user = await lookupPostgresUser(pool, email);
    if (!user) return { error: "Email or password is incorrect." };

    const actual = Buffer.from(await derivePasswordHash(password, user.salt), "hex");
    const expected = Buffer.from(user.passwordHash, "hex");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      return { error: "Email or password is incorrect." };
    }
    return { user: { id: user.id, email: user.email } };
  }

  async function createSession(userId) {
    const token = randomBytes(32).toString("base64url");
    const tokenHash = digest(token);
    const sessionId = randomUUID();
    const expiresAt = new Date(now() + SESSION_TTL_MS).toISOString();
    await withUserDb(pool, userId, async (client) => {
      await client.query(
        "INSERT INTO public.app_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)",
        [tokenHash, userId, expiresAt]
      );
    });
    return token;
  }

  async function getUserForToken(token) {
    const userId = await resolvePostgresSessionUserId(pool, token);
    if (!userId) return null;
    return withUserDb(pool, userId, async (client) => {
      const result = await client.query(
        "SELECT id, email FROM public.app_users WHERE id = $1 LIMIT 1",
        [userId]
      );
      const row = result.rows?.[0];
      return row && row.id === userId && typeof row.email === "string"
        ? { id: row.id, email: row.email }
        : null;
    });
  }

  async function revokeSession(token) {
    const userId = await resolvePostgresSessionUserId(pool, token);
    if (!userId) return;
    const tokenHash = digest(token);
    await withSessionTokenDb(pool, tokenHash, async (client) => {
      await client.query(
        "DELETE FROM public.app_sessions WHERE user_id = $1 AND token_hash = $2",
        [userId, tokenHash]
      );
    });
  }

  return { register, login, createSession, getUserForToken, revokeSession };
}
