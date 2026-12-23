-- Narrow PostgreSQL authentication bootstrap.
-- Prepared migration only: NOT applied to a live database.
--
-- Provision these roles before applying this migration (DBA/migration owner):
--   CREATE ROLE app_auth_bootstrap NOLOGIN BYPASSRLS;
--   CREATE ROLE app_runtime LOGIN NOBYPASSRLS;
--   GRANT app_auth_bootstrap TO <migration_owner>;
--
-- app_auth_bootstrap is deliberately NOLOGIN and is used only as the owner of
-- the two fixed SECURITY DEFINER functions below. It receives SELECT on only
-- the columns those functions need. app_runtime receives EXECUTE only and
-- must never be a member of app_auth_bootstrap.

DO $$
DECLARE
  v_bootstrap record;
  v_runtime record;
BEGIN
  SELECT rolcanlogin, rolbypassrls INTO v_bootstrap
    FROM pg_roles WHERE rolname = 'app_auth_bootstrap';
  IF NOT FOUND OR v_bootstrap.rolcanlogin OR NOT v_bootstrap.rolbypassrls THEN
    RAISE EXCEPTION 'app_auth_bootstrap must exist, be NOLOGIN, and have BYPASSRLS';
  END IF;

  SELECT rolsuper, rolbypassrls INTO v_runtime
    FROM pg_roles WHERE rolname = 'app_runtime';
  IF NOT FOUND OR v_runtime.rolsuper OR v_runtime.rolbypassrls THEN
    RAISE EXCEPTION 'app_runtime must exist and must not be SUPERUSER or BYPASSRLS';
  END IF;

  IF pg_has_role('app_runtime', 'app_auth_bootstrap', 'MEMBER') THEN
    RAISE EXCEPTION 'app_runtime must not be a member of app_auth_bootstrap';
  END IF;
END;
$$;

GRANT USAGE ON SCHEMA public TO app_auth_bootstrap;

-- The non-login function owner can read only the four columns returned by
-- account lookup and the four columns needed to validate a session token.
GRANT SELECT (id, email, email_normalized, password_salt, password_hash)
  ON public.users TO app_auth_bootstrap;
GRANT SELECT (user_id, token_hash, expires_at, revoked_at)
  ON public.sessions TO app_auth_bootstrap;

CREATE OR REPLACE FUNCTION public.auth_lookup_user(p_email_normalized text)
RETURNS TABLE (
  user_id uuid,
  email text,
  password_salt text,
  password_hash text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_email_normalized IS NULL
     OR char_length(p_email_normalized) NOT BETWEEN 3 AND 254
     OR p_email_normalized <> lower(btrim(p_email_normalized)) THEN
    RETURN;
  END IF;

  RETURN QUERY
    SELECT u.id, u.email, u.password_salt, u.password_hash
      FROM public.users AS u
      WHERE u.email_normalized = p_email_normalized
      LIMIT 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.auth_resolve_session(p_token_hash text)
RETURNS TABLE (user_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  -- The caller must hash the opaque cookie token with SHA-256 before calling.
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN;
  END IF;

  RETURN QUERY
    SELECT s.user_id
      FROM public.sessions AS s
      WHERE s.token_hash = p_token_hash
        AND s.revoked_at IS NULL
        AND s.expires_at > statement_timestamp()
      LIMIT 1;
END;
$$;

-- Transfer ownership only after the narrow column grants exist.
ALTER FUNCTION public.auth_lookup_user(text) OWNER TO app_auth_bootstrap;
ALTER FUNCTION public.auth_resolve_session(text) OWNER TO app_auth_bootstrap;

REVOKE ALL ON FUNCTION public.auth_lookup_user(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.auth_resolve_session(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.auth_lookup_user(text) TO app_runtime;
GRANT EXECUTE ON FUNCTION public.auth_resolve_session(text) TO app_runtime;

-- app_runtime gets no direct SELECT on users/sessions from this migration.
-- After auth_resolve_session returns a user_id, the application must use
-- withUserDb(pool, user_id, ...) for ordinary RLS-protected user/session reads.
-- Registration/session writes remain ordinary RLS-scoped operations.
