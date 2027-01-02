-- Migration 71. Privacy-safe traffic report metadata (level, direction, source, role weight) and 1-tap confirmations.
ALTER TABLE checkpoint_reports ADD COLUMN IF NOT EXISTS level TEXT NOT NULL DEFAULT '' CHECK (level IN ('','light','heavy'));
ALTER TABLE checkpoint_reports ADD COLUMN IF NOT EXISTS direction TEXT NOT NULL DEFAULT 'both' CHECK (direction IN ('both','inbound','outbound'));
ALTER TABLE checkpoint_reports ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'app' CHECK (source IN ('app','admin'));
ALTER TABLE checkpoint_reports ADD COLUMN IF NOT EXISTS reporter_role TEXT NOT NULL DEFAULT 'driver' CHECK (reporter_role IN ('customer','driver','admin'));
ALTER TABLE checkpoint_reports ADD COLUMN IF NOT EXISTS weight_bp INTEGER NOT NULL DEFAULT 10000 CHECK (weight_bp BETWEEN 1000 AND 50000);
CREATE TABLE IF NOT EXISTS checkpoint_confirmations (
  report_id BIGINT NOT NULL REFERENCES checkpoint_reports(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  still INTEGER NOT NULL CHECK (still IN (0,1)),
  created_at BIGINT NOT NULL,
  PRIMARY KEY (report_id, user_id)
);
CREATE INDEX IF NOT EXISTS checkpoint_confirmations_user ON checkpoint_confirmations(user_id);
