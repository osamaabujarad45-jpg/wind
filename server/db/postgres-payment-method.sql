-- Horizon 2 Pillar 4: the payment rail an order was booked with. Every existing and omitted order reads as cash,
-- so Palestine cash-only behaviour and older builds (which never write the column) are unchanged.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'cash'
  CHECK (payment_method IN ('cash', 'card', 'apple_pay', 'google_pay', 'mada'));
