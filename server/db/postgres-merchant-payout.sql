-- MER-07/08. Existing shops have no verified instructions until staff record them.
ALTER TABLE merchants
  ADD COLUMN IF NOT EXISTS payout_channel TEXT CHECK (payout_channel IS NULL OR payout_channel IN ('bank_transfer','office_cash')),
  ADD COLUMN IF NOT EXISTS payout_frequency TEXT CHECK (payout_frequency IS NULL OR payout_frequency IN ('weekly','biweekly','monthly')),
  ADD COLUMN IF NOT EXISTS payout_min_agorot INTEGER CHECK (payout_min_agorot IS NULL OR payout_min_agorot >= 100),
  ADD COLUMN IF NOT EXISTS payout_account_ref TEXT,
  ADD COLUMN IF NOT EXISTS payout_terms_verified_at BIGINT,
  ADD COLUMN IF NOT EXISTS payout_terms_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shop_ledger ADD COLUMN IF NOT EXISTS payout_channel TEXT;
