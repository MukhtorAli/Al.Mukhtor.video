-- Transactional, project-wide Runway spend reservations.
-- Prepared migration only: apply after 0001 and 0002; not applied to a database.
-- The hard cap is intentionally fixed at USD 10.00 (1000 cents) here.
-- Change it only after renewed owner approval.

CREATE TABLE IF NOT EXISTS public.budget_reservations (
  job_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  reserved_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS budget_reservations_window_idx
  ON public.budget_reservations (reserved_at);

-- No direct table access: all reservations go through the atomic function below.
REVOKE ALL ON TABLE public.budget_reservations FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.reserve_generation_budget(
  p_job_id uuid,
  p_user_id uuid,
  p_amount_cents integer
)
RETURNS TABLE (
  accepted boolean,
  reserved_cents bigint,
  remaining_cents bigint,
  duplicate boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_context_user uuid;
  v_existing_user uuid;
  v_existing_amount integer;
  v_used_cents bigint;
BEGIN
  IF p_job_id IS NULL OR p_user_id IS NULL OR p_amount_cents IS NULL OR p_amount_cents <= 0 THEN
    RAISE EXCEPTION 'Invalid budget reservation arguments';
  END IF;

  v_context_user := NULLIF(current_setting('app.user_id', true), '')::uuid;
  IF v_context_user IS NULL OR v_context_user <> p_user_id THEN
    RAISE EXCEPTION 'Budget reservation user does not match authenticated database context'
      USING ERRCODE = '42501';
  END IF;

  -- Serialize all users and application instances against the same global cap.
  PERFORM pg_advisory_xact_lock(20261223, 1);

  SELECT br.user_id, br.amount_cents
    INTO v_existing_user, v_existing_amount
    FROM public.budget_reservations AS br
    WHERE br.job_id = p_job_id;

  IF FOUND THEN
    IF v_existing_user <> p_user_id OR v_existing_amount <> p_amount_cents THEN
      RAISE EXCEPTION 'Budget reservation idempotency conflict';
    END IF;
    SELECT COALESCE(SUM(br.amount_cents), 0)::bigint
      INTO v_used_cents
      FROM public.budget_reservations AS br
      WHERE br.reserved_at > now() - interval '30 days';
    RETURN QUERY SELECT TRUE, v_used_cents, GREATEST(0::bigint, 1000 - v_used_cents), TRUE;
    RETURN;
  END IF;

  SELECT COALESCE(SUM(br.amount_cents), 0)::bigint
    INTO v_used_cents
    FROM public.budget_reservations AS br
    WHERE br.reserved_at > now() - interval '30 days';

  IF v_used_cents + p_amount_cents > 1000 THEN
    RETURN QUERY SELECT FALSE, v_used_cents, GREATEST(0::bigint, 1000 - v_used_cents), FALSE;
    RETURN;
  END IF;

  INSERT INTO public.budget_reservations (job_id, user_id, amount_cents)
    VALUES (p_job_id, p_user_id, p_amount_cents);

  v_used_cents := v_used_cents + p_amount_cents;
  RETURN QUERY SELECT TRUE, v_used_cents, GREATEST(0::bigint, 1000 - v_used_cents), FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_generation_budget(uuid, uuid, integer) FROM PUBLIC;

-- After creating the least-privilege runtime role, grant only function execution:
-- GRANT EXECUTE ON FUNCTION public.reserve_generation_budget(uuid, uuid, integer) TO app_runtime;
-- Do not grant app_runtime direct SELECT/INSERT/UPDATE/DELETE on budget_reservations.
