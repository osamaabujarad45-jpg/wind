-- Migration 70. The minimum an order was placed under. Older orders have none recorded and keep the shop's current one.
ALTER TABLE shop_orders ADD COLUMN IF NOT EXISTS min_order_agorot BIGINT CHECK (min_order_agorot >= 0);
