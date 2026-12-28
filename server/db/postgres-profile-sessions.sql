-- Migration 68: the profile-switching columns SQLite adds in initializeSqliteModeSwitching (account-profiles.ts), so a
-- snapshot of the live database imports. Profile switching itself still runs on SQLite only.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS captain_online_at BIGINT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_activity_at BIGINT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS captain_offline_reason TEXT
  CHECK (captain_offline_reason IN ('idle','ride_due','launch'));
ALTER TABLE captain_profiles ADD COLUMN IF NOT EXISTS application_id TEXT;
