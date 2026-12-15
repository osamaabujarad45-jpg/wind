-- SHIP-02: recipients a sender removed from their own suggestions, for good. Only the owner's rows are ever read.
CREATE TABLE IF NOT EXISTS hidden_recipients (
  user_id BIGINT NOT NULL REFERENCES users(id) DEFERRABLE INITIALLY DEFERRED CHECK (user_id BETWEEN -9007199254740991 AND 9007199254740991),
  phone TEXT NOT NULL CHECK (length(phone) BETWEEN 1 AND 40),
  hidden_at BIGINT NOT NULL CHECK (hidden_at BETWEEN -9007199254740991 AND 9007199254740991),
  PRIMARY KEY (user_id, phone)
);
