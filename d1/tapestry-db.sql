-- tapestry-db — product tables (SQLite / D1)
-- Shared concepts (preferences, entitlements, vaults, activity) + Tapestry-specific content.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  display_name TEXT,
  timezone TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id TEXT NOT NULL,
  product TEXT NOT NULL CHECK (product IN ('earshelf','tapestry')),
  prefs TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, product)
);

CREATE TABLE IF NOT EXISTS trials (
  user_id TEXT NOT NULL,
  product TEXT NOT NULL CHECK (product IN ('earshelf', 'tapestry')),
  plan TEXT NOT NULL DEFAULT 'pro' CHECK (plan IN ('plus', 'pro')),
  started_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  PRIMARY KEY (user_id, product)
);

CREATE TABLE IF NOT EXISTS entitlements (
  user_id TEXT NOT NULL,
  product TEXT NOT NULL CHECK (product IN ('earshelf','tapestry')),
  plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free','plus','pro')),
  active INTEGER NOT NULL DEFAULT 0,
  source TEXT,
  expires_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, product)
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  provider_subscription_id TEXT NOT NULL,
  variant_id TEXT,
  status TEXT NOT NULL,
  renews_at TEXT,
  ends_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (provider, provider_subscription_id)
);

CREATE TABLE IF NOT EXISTS usage_counters (
  user_id TEXT NOT NULL,
  product TEXT NOT NULL,
  metric TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  used REAL NOT NULL DEFAULT 0,
  "limit" REAL,
  PRIMARY KEY (user_id, product, metric, period_start)
);

-- Scripture content (loaded by scripts)
CREATE TABLE IF NOT EXISTS translations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  language TEXT,
  license TEXT
);

CREATE TABLE IF NOT EXISTS bible_verses (
  translation_id TEXT NOT NULL,
  book INTEGER NOT NULL,
  chapter INTEGER NOT NULL,
  verse INTEGER NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (translation_id, book, chapter, verse)
);
CREATE INDEX IF NOT EXISTS idx_bible_verses_ref ON bible_verses(translation_id, book, chapter);

CREATE TABLE IF NOT EXISTS cross_references (
  from_book INTEGER NOT NULL,
  from_chapter INTEGER NOT NULL,
  from_verse INTEGER NOT NULL,
  to_book INTEGER NOT NULL,
  to_chapter INTEGER NOT NULL,
  to_verse INTEGER NOT NULL,
  votes INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS original_verses (
  ref TEXT PRIMARY KEY,
  lang TEXT NOT NULL CHECK (lang IN ('he', 'gr')),
  words TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS original_languages (
  book INTEGER NOT NULL,
  chapter INTEGER NOT NULL,
  verse INTEGER NOT NULL,
  word_index INTEGER NOT NULL,
  strongs TEXT,
  lemma TEXT,
  gloss TEXT,
  PRIMARY KEY (book, chapter, verse, word_index)
);

-- User wells (Tapestry collections)
CREATE TABLE IF NOT EXISTS wells (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  product TEXT NOT NULL DEFAULT 'tapestry',
  name TEXT NOT NULL,
  kind TEXT,
  smart_rule TEXT,
  voice_id TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS well_items (
  id TEXT PRIMARY KEY,
  well_id TEXT NOT NULL REFERENCES wells(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  item_type TEXT NOT NULL,
  item_id TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS playback_progress (
  user_id TEXT NOT NULL,
  product TEXT NOT NULL,
  item_type TEXT NOT NULL,
  item_id TEXT NOT NULL,
  position_ms INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, product, item_type, item_id)
);

CREATE TABLE IF NOT EXISTS bookmarks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  product TEXT NOT NULL DEFAULT 'tapestry',
  item_type TEXT NOT NULL,
  item_id TEXT NOT NULL,
  position_ms INTEGER,
  label TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS highlights (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  product TEXT NOT NULL DEFAULT 'tapestry',
  item_type TEXT NOT NULL,
  item_id TEXT NOT NULL,
  start_offset INTEGER,
  end_offset INTEGER,
  color TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  product TEXT NOT NULL DEFAULT 'tapestry',
  item_type TEXT NOT NULL,
  item_id TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS activity_days (
  user_id TEXT NOT NULL,
  product TEXT NOT NULL,
  day TEXT NOT NULL,
  minutes REAL NOT NULL DEFAULT 0,
  sessions INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, product, day)
);

CREATE TABLE IF NOT EXISTS listening_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  product TEXT NOT NULL DEFAULT 'tapestry',
  item_type TEXT,
  item_id TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  duration_ms INTEGER,
  well_name TEXT
);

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

CREATE TABLE IF NOT EXISTS weekly_targets (
  user_id TEXT NOT NULL,
  product TEXT NOT NULL,
  week_start TEXT NOT NULL,
  target_minutes REAL NOT NULL DEFAULT 0,
  target_days INTEGER NOT NULL DEFAULT 5,
  PRIMARY KEY (user_id, product, week_start)
);

CREATE TABLE IF NOT EXISTS badge_awards (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  product TEXT NOT NULL,
  badge_id TEXT NOT NULL,
  awarded_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, product, badge_id)
);

CREATE TABLE IF NOT EXISTS vaults (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  product TEXT NOT NULL,
  name TEXT NOT NULL,
  join_code TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS vault_members (
  vault_id TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (vault_id, user_id)
);

CREATE TABLE IF NOT EXISTS vault_items (
  id TEXT PRIMARY KEY,
  vault_id TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  item_type TEXT NOT NULL,
  item_id TEXT NOT NULL,
  title TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS vault_comments (
  id TEXT PRIMARY KEY,
  vault_id TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  product TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  p256dh TEXT,
  auth TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, product, endpoint)
);

CREATE TABLE IF NOT EXISTS admin_user_seen (
  user_id TEXT NOT NULL,
  product TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (user_id, product)
);
