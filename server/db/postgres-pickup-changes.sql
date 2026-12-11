-- G-U-03: pickup-pin corrections. A proposal binds the whole agreement (original) and the pin the order was
-- BOOKED with (booked_lat/lng), so a later correction is measured from the booking, never from an earlier one.
-- The fare never moves with the pin.
CREATE TABLE IF NOT EXISTS pickup_changes (
  id UUID PRIMARY KEY, order_id BIGINT NOT NULL REFERENCES orders(id), customer_id BIGINT NOT NULL REFERENCES users(id),
  driver_id BIGINT REFERENCES users(id), original TEXT NOT NULL, booked_lat DOUBLE PRECISION, booked_lng DOUBLE PRECISION,
  pickup_city TEXT NOT NULL, pickup_lat DOUBLE PRECISION, pickup_lng DOUBLE PRECISION,
  state TEXT NOT NULL CHECK (state IN ('pending','accepted','declined','withdrawn','replaced','applied')),
  created_at BIGINT NOT NULL, expires_at BIGINT NOT NULL, decided_at BIGINT);
CREATE INDEX IF NOT EXISTS pickup_changes_order ON pickup_changes(order_id, state, created_at);
