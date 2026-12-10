-- Ticket 01: bind each customer-visible driver offer to one opaque write revision.
ALTER TABLE order_offers ADD COLUMN IF NOT EXISTS revision TEXT;
UPDATE order_offers SET revision = gen_random_uuid()::text WHERE revision IS NULL;
