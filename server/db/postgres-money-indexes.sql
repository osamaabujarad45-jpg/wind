-- The read indexes SQLite makes at start (sqlite-schema.ts): totals of money and dashboard counts never read the order rows,
-- and a session that ends does not read every phone's push address.
CREATE INDEX IF NOT EXISTS shop_ledger_order ON shop_ledger(order_id);
CREATE INDEX IF NOT EXISTS push_subscriptions_session ON push_subscriptions(auth_session_hash);
CREATE INDEX IF NOT EXISTS native_push_tokens_session ON native_push_tokens(auth_session_hash);
CREATE INDEX IF NOT EXISTS orders_driver_money ON orders(driver_id, status, completed_at, price, commission, discount, collected_cents);
CREATE INDEX IF NOT EXISTS orders_status_money ON orders(status, service, price, commission, discount);
CREATE INDEX IF NOT EXISTS orders_settled ON orders(status, (COALESCE(completed_at, updated_at)));
