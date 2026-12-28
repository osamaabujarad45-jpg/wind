-- Migration 69. Older orders have no known placement rate and retain the legacy settlement rule.
ALTER TABLE shop_orders ADD COLUMN IF NOT EXISTS commission_bps BIGINT CHECK (commission_bps BETWEEN 0 AND 5000);
