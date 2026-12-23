-- Enforce per-user isolation in PostgreSQL.
-- Apply after 0001_initial_schema.sql using a migration/owner role.
-- The application MUST set app.user_id transaction-locally after authenticating
-- the session, and MUST use the same transaction for the protected query.
-- The runtime database role must not have SUPERUSER or BYPASSRLS privileges.

CREATE POLICY users_select_self ON users
  FOR SELECT
  USING (id = NULLIF(current_setting('app.user_id', true), '')::uuid);

CREATE POLICY users_update_self ON users
  FOR UPDATE
  USING (id = NULLIF(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (id = NULLIF(current_setting('app.user_id', true), '')::uuid);

CREATE POLICY users_insert_self ON users
  FOR INSERT
  WITH CHECK (id = NULLIF(current_setting('app.user_id', true), '')::uuid);

CREATE POLICY sessions_select_self ON sessions
  FOR SELECT
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

CREATE POLICY sessions_insert_self ON sessions
  FOR INSERT
  WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

CREATE POLICY sessions_update_self ON sessions
  FOR UPDATE
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

CREATE POLICY sessions_delete_self ON sessions
  FOR DELETE
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

CREATE POLICY generation_jobs_select_self ON generation_jobs
  FOR SELECT
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

CREATE POLICY generation_jobs_insert_self ON generation_jobs
  FOR INSERT
  WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

CREATE POLICY generation_jobs_update_self ON generation_jobs
  FOR UPDATE
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

CREATE POLICY generation_jobs_delete_self ON generation_jobs
  FOR DELETE
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

CREATE POLICY audit_events_select_self ON audit_events
  FOR SELECT
  USING (actor_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

CREATE POLICY audit_events_insert_self ON audit_events
  FOR INSERT
  WITH CHECK (actor_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions FORCE ROW LEVEL SECURITY;
ALTER TABLE generation_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE generation_jobs FORCE ROW LEVEL SECURITY;
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;
