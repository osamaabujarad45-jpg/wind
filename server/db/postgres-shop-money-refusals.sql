-- Migration 74. A lost refusal must survive a new balance or fault decision.
-- Preserve the original spelling for installed clients while enforcing one
-- payout per UUID. Existing ambiguous ledger rows must never be auto-merged.
CREATE UNIQUE INDEX IF NOT EXISTS shop_payout_request ON shop_ledger(LOWER(business_ref)) WHERE kind = 'payout';

CREATE TABLE IF NOT EXISTS shop_money_refusals (
  actor_id BIGINT NOT NULL REFERENCES users(id), kind TEXT NOT NULL CHECK (kind IN ('payout','refund')),
  target_id BIGINT NOT NULL, request_id TEXT NOT NULL, payload_hash TEXT NOT NULL, error TEXT NOT NULL, created_at BIGINT NOT NULL,
  PRIMARY KEY (actor_id, kind, target_id, request_id));

-- A previous server can still try the insert after a lost refusal. It must
-- roll back before it posts commission, emits an alert or returns success.
CREATE FUNCTION guard_shop_money_refusal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM shop_money_refusals r
    WHERE r.actor_id = NEW.actor_id AND r.kind = NEW.kind
      AND r.target_id = CASE NEW.kind WHEN 'payout' THEN NEW.merchant_id ELSE NEW.order_id END
      AND r.request_id = LOWER(right(NEW.business_ref, 36))
      AND LOWER(NEW.business_ref) = CASE NEW.kind
        WHEN 'payout' THEN 'shop-payout-' || r.request_id
        ELSE 'shop-refund-' || NEW.order_id || '-' || r.request_id END) THEN
    RAISE EXCEPTION 'refused shop money command' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER shop_ledger_refused BEFORE INSERT ON shop_ledger
  FOR EACH ROW WHEN (NEW.kind IN ('payout','refund')) EXECUTE FUNCTION guard_shop_money_refusal();
