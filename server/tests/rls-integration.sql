-- RLS integration checks for the selected server/migrations schema.
-- Run after server/migrations/001_initial_schema.sql with a superuser setup role.
\set ON_ERROR_STOP on

INSERT INTO public.app_users (id, email, password_salt, password_hash)
VALUES
 ('11111111-1111-4111-8111-111111111111', 'rls-a@example.test', 'salt-a', repeat('a', 128)),
 ('22222222-2222-4222-8222-222222222222', 'rls-b@example.test', 'salt-b', repeat('b', 128));

INSERT INTO public.app_sessions (token_hash, user_id, expires_at)
VALUES
 (repeat('a', 64), '11111111-1111-4111-8111-111111111111', now() + interval '1 day'),
 (repeat('b', 64), '22222222-2222-4222-8222-222222222222', now() + interval '1 day');

INSERT INTO public.generation_jobs
 (id, user_id, provider, provider_task_id, status, estimated_cost_cents)
VALUES
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', 'runway', 'task-a', 'submitted', 60),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '22222222-2222-4222-8222-222222222222', 'runway', 'task-b', 'submitted', 60);

CREATE ROLE app_runtime_server LOGIN NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO app_runtime_server;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.app_sessions, public.generation_jobs TO app_runtime_server;

SET ROLE app_runtime_server;

BEGIN;
SELECT set_config('app.user_id', '11111111-1111-4111-8111-111111111111', true);
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM public.generation_jobs;
  IF n <> 1 THEN RAISE EXCEPTION 'RLS leak: expected one job for user A, saw %', n; END IF;
  SELECT count(*) INTO n FROM public.app_sessions;
  IF n <> 1 THEN RAISE EXCEPTION 'RLS leak: expected one session for user A, saw %', n; END IF;
  SELECT count(*) INTO n FROM public.generation_jobs WHERE id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  IF n <> 0 THEN RAISE EXCEPTION 'RLS leak: user A can read user B job'; END IF;
  UPDATE public.generation_jobs SET status = 'processing'
   WHERE id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'RLS leak: user A updated user B job'; END IF;
  DELETE FROM public.app_sessions
   WHERE token_hash = repeat('b', 64);
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'RLS leak: user A deleted user B session'; END IF;
END $$;
COMMIT;

-- Session lookup/revocation is permitted only for the exact token hash supplied
-- by the backend after hashing the HttpOnly cookie. This is needed before user_id
-- is known; unrelated sessions remain invisible.
BEGIN;
SELECT set_config('app.session_token_hash', repeat('b', 64), true);
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM public.app_sessions;
  IF n <> 1 THEN RAISE EXCEPTION 'Session token lookup returned % rows instead of one', n; END IF;
  DELETE FROM public.app_sessions WHERE token_hash = repeat('b', 64);
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION 'Exact-token session revocation failed'; END IF;
END $$;
COMMIT;

-- Transaction-local identity must not survive a pooled connection transaction.
BEGIN;
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM public.generation_jobs;
  IF n <> 0 THEN RAISE EXCEPTION 'RLS context leaked after transaction'; END IF;
END $$;
COMMIT;

RESET ROLE;

-- Remove test grants before dropping the temporary runtime role. PostgreSQL
-- refuses DROP ROLE while schema/table privileges still reference that role.
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM app_runtime_server;
REVOKE ALL PRIVILEGES ON SCHEMA public FROM app_runtime_server;
DROP ROLE app_runtime_server;

SELECT 'Selected server schema RLS checks passed' AS result;
