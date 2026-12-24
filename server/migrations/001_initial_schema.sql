-- Initial PostgreSQL schema for the production persistence migration.
-- Apply with a privileged migration role. The runtime role must not own these tables
-- and must not have BYPASSRLS; otherwise FORCE ROW LEVEL SECURITY is ineffective.
BEGIN;

CREATE TABLE IF NOT EXISTS app_users (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE,
  password_salt text NOT NULL,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_users_email_length CHECK (char_length(email) BETWEEN 3 AND 254)
);

CREATE TABLE IF NOT EXISTS app_sessions (
  token_hash char(64) PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS app_sessions_user_id_idx ON app_sessions(user_id);
CREATE INDEX IF NOT EXISTS app_sessions_expiry_idx ON app_sessions(expires_at);

CREATE TABLE IF NOT EXISTS generation_jobs (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider = 'runway'),
  provider_task_id text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'submitted'
    CHECK (status IN ('submitted','processing','succeeded','failed','canceled')),
  estimated_cost_cents integer NOT NULL CHECK (estimated_cost_cents > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS generation_jobs_user_created_idx
  ON generation_jobs(user_id, created_at DESC);

-- Global spend reservations are deliberately separate from user-visible rows.
-- Access should be restricted to the trusted billing/worker role only.
CREATE TABLE IF NOT EXISTS spend_reservations (
  job_id uuid PRIMARY KEY,
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  reserved_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS spend_reservations_reserved_at_idx ON spend_reservations(reserved_at);

ALTER TABLE generation_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE generation_jobs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS generation_jobs_user_isolation ON generation_jobs;
CREATE POLICY generation_jobs_user_isolation ON generation_jobs
  USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (user_id = nullif(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE app_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_sessions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS app_sessions_user_isolation ON app_sessions;
CREATE POLICY app_sessions_user_isolation ON app_sessions
  USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
-- Session restoration starts with a bearer token, before the user ID is known.
-- The backend hashes the high-entropy cookie token and sets this transaction-local
-- value; the raw token is never sent to PostgreSQL or stored in the database.
DROP POLICY IF EXISTS app_sessions_token_lookup ON app_sessions;
CREATE POLICY app_sessions_token_lookup ON app_sessions
  FOR SELECT
  USING (token_hash = nullif(current_setting('app.session_token_hash', true), ''));
DROP POLICY IF EXISTS app_sessions_token_revoke ON app_sessions;
CREATE POLICY app_sessions_token_revoke ON app_sessions
  FOR DELETE
  USING (token_hash = nullif(current_setting('app.session_token_hash', true), ''));

COMMIT;
