const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Run one protected operation with a transaction-local RLS identity.
 * The pool is injected so this module does not create or own credentials.
 * The caller must pass a user ID obtained from a validated server-side session.
 */
export async function withUserDb(pool, userId, operation) {
  if (!pool || typeof pool.connect !== "function") {
    throw new TypeError("A PostgreSQL pool with connect() is required.");
  }
  if (typeof userId !== "string" || !UUID_RE.test(userId)) {
    throw new TypeError("A valid authenticated user UUID is required.");
  }
  if (typeof operation !== "function") {
    throw new TypeError("A database operation callback is required.");
  }

  const client = await pool.connect();
  let transactionOpen = false;
  try {
    await client.query("BEGIN");
    transactionOpen = true;
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const result = await operation(client);
    await client.query("COMMIT");
    transactionOpen = false;
    return result;
  } catch (error) {
    if (transactionOpen) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        error.rollbackError = rollbackError;
      }
    }
    throw error;
  } finally {
    client.release();
  }
}


const TOKEN_HASH_RE = /^[0-9a-f]{64}$/;

/**
 * Run the narrow pre-authentication session operation using only a SHA-256
 * token digest derived by the backend from the HttpOnly cookie.
 */
export async function withSessionTokenDb(pool, tokenHash, operation) {
  if (!pool || typeof pool.connect !== "function") {
    throw new TypeError("A PostgreSQL pool with connect() is required.");
  }
  if (typeof tokenHash !== "string" || !TOKEN_HASH_RE.test(tokenHash)) {
    throw new TypeError("A valid session token hash is required.");
  }
  if (typeof operation !== "function") {
    throw new TypeError("A database operation callback is required.");
  }

  const client = await pool.connect();
  let transactionOpen = false;
  try {
    await client.query("BEGIN");
    transactionOpen = true;
    await client.query("SELECT set_config('app.session_token_hash', $1, true)", [tokenHash]);
    const result = await operation(client);
    await client.query("COMMIT");
    transactionOpen = false;
    return result;
  } catch (error) {
    if (transactionOpen) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        error.rollbackError = rollbackError;
      }
    }
    throw error;
  } finally {
    client.release();
  }
}
