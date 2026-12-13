-- Preserve the original agreement lazily, on the first applied correction.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS booked_pickup_lat DOUBLE PRECISION;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS booked_pickup_lng DOUBLE PRECISION;
CREATE TABLE IF NOT EXISTS pickup_changes (
  id TEXT PRIMARY KEY, order_id BIGINT NOT NULL REFERENCES orders(id), customer_id BIGINT NOT NULL REFERENCES users(id),
  driver_id BIGINT NOT NULL REFERENCES users(id), original TEXT NOT NULL,
  pickup_lat DOUBLE PRECISION NOT NULL, pickup_lng DOUBLE PRECISION NOT NULL, pickup_note TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending','accepted','declined','superseded')),
  created_at BIGINT NOT NULL, expires_at BIGINT NOT NULL, decided_at BIGINT);
CREATE UNIQUE INDEX IF NOT EXISTS pickup_changes_pending ON pickup_changes(order_id) WHERE state = 'pending';
