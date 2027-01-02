-- DLV-22. Legacy refund rows stay NULL until recorded with an explicit settlement choice.
ALTER TABLE shop_ledger ADD COLUMN IF NOT EXISTS settlement_method TEXT CHECK (settlement_method IS NULL OR settlement_method IN ('cash','account_credit'));
