-- Authentication bootstrap functions for the selected app_users/app_sessions schema.
-- Run after 001_initial_schema.sql using the privileged migration role.
BEGIN;

CREATE OR REPLACE FUNCTION public.auth_lookup_user(p_email text)
RETURNS TABLE(user_id uuid, email text, password_salt text, password_hash text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT u.id, u.email, u.password_salt, u.password_hash
  FROM public.app_users AS u
  WHERE u.email = lower(btrim(p_email))
  LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.auth_resolve_session(p_token_hash text)
RETURNS TABLE(user_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT s.user_id
  FROM public.app_sessions AS s
  WHERE s.token_hash = p_token_hash
    AND s.expires_at > statement_timestamp()
  LIMIT 1
$$;

REVOKE ALL ON FUNCTION public.auth_lookup_user(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.auth_resolve_session(text) FROM PUBLIC;

-- Grant only to the explicitly named least-privilege runtime role, if it exists.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT EXECUTE ON FUNCTION public.auth_lookup_user(text) TO app_runtime;
    GRANT EXECUTE ON FUNCTION public.auth_resolve_session(text) TO app_runtime;
  END IF;
END
$$;

COMMIT;
