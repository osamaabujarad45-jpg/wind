-- Migration 65: Store Marketplace Item Variants / Modifier Groups on merchant_items.
-- Nullable JSON column preserving backwards compatibility for existing plain catalogue items.
ALTER TABLE merchant_items ADD COLUMN IF NOT EXISTS variant_groups TEXT;
