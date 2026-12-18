-- Refund ledger for idempotent usage refunds (PR #55). Lives in SHARED_DB
-- alongside usage_counters. Apply to the shared D1 database before/with the
-- bridge Worker deploy; the bridge keeps a CREATE TABLE IF NOT EXISTS fallback
-- so refunds still work if code lands before this migration runs.
CREATE TABLE IF NOT EXISTS usage_refunds (
  refund_key TEXT PRIMARY KEY,
  user_id TEXT,
  product TEXT,
  metric TEXT,
  amount REAL,
  period_start TEXT,
  applied INTEGER NOT NULL DEFAULT 0,
  claim_token TEXT,
  created_at TEXT
);
