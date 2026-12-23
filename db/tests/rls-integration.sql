-- Live PostgreSQL RLS integration checks. Run after migrations 0001-0003
-- and provisioning app_runtime with the grants in this workflow.
\set ON_ERROR_STOP on

INSERT INTO public.users (id, email, email_normalized, password_salt, password_hash)
VALUES
 ('11111111-1111-4111-8111-111111111111', 'rls-a@example.test', 'rls-a@example.test', 'salt-a', repeat('a', 128)),
 ('22222222-2222-4222-8222-222222222222', 'rls-b@example.test', 'rls-b@example.test', 'salt-b', repeat('b', 128));

INSERT INTO public.sessions (id, user_id, token_hash, expires_at)
VALUES
 ('33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111', repeat('a', 64), now() + interval '1 day'),
 ('44444444-4444-4444-8444-444444444444', '22222222-2222-4222-8222-222222222222', repeat('b', 64), now() + interval '1 day');

INSERT INTO public.audit_events (id, actor_user_id, event_type, resource_type, resource_id)
VALUES
 ('55555555-5555-4555-8555-555555555555', '11111111-1111-4111-8111-111111111111', 'test.a', 'test', 'a'),
 ('66666666-6666-4666-8666-666666666666', '22222222-2222-4222-8222-222222222222', 'test.b', 'test', 'b');

INSERT INTO public.generation_jobs
 (id, user_id, provider, model, prompt, aspect_ratio, duration_seconds, style, quality, estimated_cost_usd, status)
VALUES
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', 'test', 'test-model', 'A private job', '16:9', 5, 'test', 'standard', 0, 'queued'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '22222222-2222-4222-8222-222222222222', 'test', 'test-model', 'B private job', '16:9', 5, 'test', 'standard', 0, 'queued');

SET ROLE app_runtime;

-- User A sees only A's row. The identity is transaction-local.
BEGIN;
SELECT set_config('app.user_id', '11111111-1111-4111-8111-111111111111', true);
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM public.generation_jobs;
  IF n <> 1 THEN RAISE EXCEPTION 'RLS leak: user A expected 1 job, saw %', n; END IF;
  SELECT count(*) INTO n FROM public.sessions;
  IF n <> 1 THEN RAISE EXCEPTION 'RLS leak: user A expected 1 session, saw %', n; END IF;
  SELECT count(*) INTO n FROM public.audit_events;
  IF n <> 1 THEN RAISE EXCEPTION 'RLS leak: user A expected 1 audit event, saw %', n; END IF;
  SELECT count(*) INTO n FROM public.sessions WHERE id = '44444444-4444-4444-8444-444444444444';
  IF n <> 0 THEN RAISE EXCEPTION 'RLS leak: user A can read user B session'; END IF;
  SELECT count(*) INTO n FROM public.audit_events WHERE id = '66666666-6666-4666-8666-666666666666';
  IF n <> 0 THEN RAISE EXCEPTION 'RLS leak: user A can read user B audit event'; END IF;
  SELECT count(*) INTO n FROM public.generation_jobs WHERE id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  IF n <> 0 THEN RAISE EXCEPTION 'RLS leak: user A can read user B job'; END IF;
  UPDATE public.generation_jobs SET prompt = 'tampered by A'
    WHERE id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'RLS leak: user A updated user B job'; END IF;
  DELETE FROM public.generation_jobs
    WHERE id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'RLS leak: user A deleted user B job'; END IF;
  UPDATE public.sessions SET revoked_at = now()
    WHERE id = '44444444-4444-4444-8444-444444444444';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'RLS leak: user A modified user B session'; END IF;
  DELETE FROM public.sessions WHERE id = '44444444-4444-4444-8444-444444444444';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'RLS leak: user A deleted user B session'; END IF;
END $$;
COMMIT;

-- Audit records are append-only for the runtime role, even for the actor's own rows.
BEGIN;
SELECT set_config('app.user_id', '11111111-1111-4111-8111-111111111111', true);
DO $$
BEGIN
  BEGIN
    UPDATE public.audit_events SET event_type = 'tampered'
      WHERE id = '55555555-5555-4555-8555-555555555555';
    RAISE EXCEPTION 'Audit immutability failure: runtime updated an audit event';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  BEGIN
    DELETE FROM public.audit_events
      WHERE id = '55555555-5555-4555-8555-555555555555';
    RAISE EXCEPTION 'Audit immutability failure: runtime deleted an audit event';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;
COMMIT;

-- A pooled connection must not retain A's identity after transaction end.
BEGIN;
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM public.generation_jobs;
  IF n <> 0 THEN RAISE EXCEPTION 'RLS context leaked between transactions'; END IF;
END $$;
COMMIT;

-- Missing context must reject cross-user inserts.
BEGIN;
DO $$
BEGIN
  BEGIN
    INSERT INTO public.generation_jobs
      (id, user_id, provider, model, prompt, aspect_ratio, duration_seconds, style, quality, estimated_cost_usd, status)
    VALUES
      ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', '22222222-2222-4222-8222-222222222222',
       'test', 'test-model', 'unauthorized', '16:9', 5, 'test', 'standard', 0, 'queued');
    RAISE EXCEPTION 'RLS failure: insert without identity unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;
COMMIT;

-- A cannot insert a row for B even while authenticated as A.
BEGIN;
SELECT set_config('app.user_id', '11111111-1111-4111-8111-111111111111', true);
DO $$
BEGIN
  BEGIN
    INSERT INTO public.generation_jobs
      (id, user_id, provider, model, prompt, aspect_ratio, duration_seconds, style, quality, estimated_cost_usd, status)
    VALUES
      ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', '22222222-2222-4222-8222-222222222222',
       'test', 'test-model', 'cross-tenant', '16:9', 5, 'test', 'standard', 0, 'queued');
    RAISE EXCEPTION 'RLS failure: user A inserted for user B';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;
COMMIT;

RESET ROLE;
SELECT 'PostgreSQL RLS integration checks passed' AS result;
