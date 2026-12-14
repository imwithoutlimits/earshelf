-- Apply once to an existing tapestry-db before deploying the D1 activity routes.
-- The canonical fresh-install schema is d1/tapestry-db.sql.
ALTER TABLE profiles ADD COLUMN timezone TEXT;
ALTER TABLE listening_sessions ADD COLUMN well_name TEXT;
ALTER TABLE weekly_targets ADD COLUMN target_days INTEGER NOT NULL DEFAULT 5;

CREATE TABLE IF NOT EXISTS xp_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  product TEXT NOT NULL DEFAULT 'tapestry',
  kind TEXT NOT NULL,
  ref TEXT NOT NULL DEFAULT '',
  amount INTEGER NOT NULL DEFAULT 0,
  day TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, product, kind, ref, day)
);
CREATE INDEX IF NOT EXISTS idx_xp_events_user_day ON xp_events(user_id, product, day);
