-- SHIP-01: parcel piece count is informational and never participates in pricing.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS piece_count INTEGER
  CHECK (piece_count IS NULL OR (piece_count BETWEEN 1 AND 9 AND service = 'parcel'));
