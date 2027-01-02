-- CON-07 / Ticket #42: idempotent subscription renewal requests per (user_id, request_id).
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS request_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS subscriptions_user_request
  ON subscriptions(user_id, request_id) WHERE request_id IS NOT NULL;
