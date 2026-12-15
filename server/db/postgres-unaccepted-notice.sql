-- RIDE-12: remember the one scheduled-ride warning sent before pickup.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS unaccepted_notified_at BIGINT
  CHECK (unaccepted_notified_at BETWEEN -9007199254740991 AND 9007199254740991);
