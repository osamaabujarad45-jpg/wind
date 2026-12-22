-- Migration 66: additive shop kinds, media ownership and idempotent catalogue batches.
ALTER TABLE merchants ADD COLUMN IF NOT EXISTS kind TEXT;
ALTER TABLE merchants ADD COLUMN IF NOT EXISTS cover TEXT;
ALTER TABLE merchant_items ADD COLUMN IF NOT EXISTS photo TEXT;
CREATE TABLE IF NOT EXISTS merchant_media (
  merchant_id BIGINT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  sha256 TEXT NOT NULL, extension TEXT NOT NULL CHECK (extension IN ('jpg','webp')),
  byte_length BIGINT NOT NULL CHECK (byte_length > 0), created_at BIGINT NOT NULL,
  PRIMARY KEY (merchant_id, sha256));
CREATE INDEX IF NOT EXISTS merchant_media_hash ON merchant_media(sha256);
CREATE TABLE IF NOT EXISTS merchant_item_batches (
  merchant_id BIGINT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL, result JSONB NOT NULL, created_at BIGINT NOT NULL,
  PRIMARY KEY (merchant_id, request_id));
