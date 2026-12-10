-- Ticket 01: bind each customer-visible driver offer to one opaque write revision.
ALTER TABLE order_offers ADD COLUMN IF NOT EXISTS revision TEXT;
-- An older build, or a snapshot import that predates the column, inserts without it: the default still issues one.
ALTER TABLE order_offers ALTER COLUMN revision SET DEFAULT gen_random_uuid()::text;
UPDATE order_offers SET revision = gen_random_uuid()::text WHERE revision IS NULL;
