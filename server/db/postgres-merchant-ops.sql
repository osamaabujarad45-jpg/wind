ALTER TABLE merchant_items ADD COLUMN IF NOT EXISTS deleted_at BIGINT;
ALTER TABLE merchant_items ADD COLUMN IF NOT EXISTS unavailable_until BIGINT;

ALTER TABLE merchants ADD COLUMN IF NOT EXISTS rejected_at BIGINT;
ALTER TABLE merchants ADD COLUMN IF NOT EXISTS reject_reason TEXT;
ALTER TABLE merchants ADD COLUMN IF NOT EXISTS auto_publish INTEGER NOT NULL DEFAULT 1;
UPDATE merchants SET auto_publish = 0 WHERE status <> 'pending' AND auto_publish = 1;

ALTER TABLE shop_orders ADD COLUMN IF NOT EXISTS cancel_requested_at BIGINT;
ALTER TABLE shop_orders ADD COLUMN IF NOT EXISTS cancel_request_reason TEXT;

CREATE TABLE IF NOT EXISTS shop_towns (
  city TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  updated_by INTEGER REFERENCES users(id),
  updated_at BIGINT NOT NULL
);
