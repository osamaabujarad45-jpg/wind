-- Migration 49: keep the staged PostgreSQL schema aligned with SQLite lookup and session-binding behavior.
ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS auth_session_hash TEXT;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'push_subscriptions'::regclass
      AND conname = 'push_subscriptions_auth_session_fk'
  ) THEN
    ALTER TABLE push_subscriptions
      ADD CONSTRAINT push_subscriptions_auth_session_fk
      FOREIGN KEY (auth_session_hash, user_id)
      REFERENCES sessions(token_hash, user_id) ON DELETE CASCADE;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS subscriptions_user_status ON subscriptions(user_id, status);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS security_events_action_id ON security_events(action, id);
