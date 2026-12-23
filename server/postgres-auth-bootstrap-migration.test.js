import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migrationUrl = new URL("../db/migrations/0004_auth_bootstrap_functions.sql", import.meta.url);

test("auth bootstrap uses a non-login, narrowly privileged function owner", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.match(sql, /app_auth_bootstrap NOLOGIN BYPASSRLS/i);
  assert.match(sql, /rolcanlogin OR NOT v_bootstrap\.rolbypassrls/i);
  assert.match(sql, /rolsuper OR v_runtime\.rolbypassrls/i);
  assert.match(sql, /pg_has_role\('app_runtime', 'app_auth_bootstrap', 'MEMBER'\)/i);
  assert.match(sql, /GRANT SELECT \(id, email, email_normalized, password_salt, password_hash\)/i);
  assert.match(sql, /GRANT SELECT \(user_id, token_hash, expires_at, revoked_at\)/i);
  assert.match(sql, /ALTER FUNCTION public\.auth_lookup_user\(text\) OWNER TO app_auth_bootstrap/i);
  assert.match(sql, /ALTER FUNCTION public\.auth_resolve_session\(text\) OWNER TO app_auth_bootstrap/i);
});

test("auth bootstrap exposes only fixed lookup and session-resolution functions", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.match(sql, /RETURNS TABLE \(\s*user_id uuid,\s*email text,\s*password_salt text,\s*password_hash text\s*\)/i);
  assert.match(sql, /WHERE u\.email_normalized = p_email_normalized/i);
  assert.match(sql, /p_token_hash !~ '\^\[0-9a-f\]\{64\}\$'/i);
  assert.match(sql, /s\.revoked_at IS NULL/i);
  assert.match(sql, /s\.expires_at > statement_timestamp\(\)/i);
  assert.match(sql, /SET search_path = pg_catalog, public/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.auth_lookup_user\(text\) FROM PUBLIC/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.auth_resolve_session\(text\) FROM PUBLIC/i);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.auth_lookup_user\(text\) TO app_runtime/i);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.auth_resolve_session\(text\) TO app_runtime/i);
});
