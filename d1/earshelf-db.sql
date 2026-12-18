-- earshelf-db — product tables (SQLite / D1)
-- Adapted from Supabase Postgres migrations. UUID → TEXT. jsonb → TEXT. timestamptz → TEXT (ISO).
-- No RLS (enforced in Worker). No vector/tsvector (search/embeddings later via Vectorize if needed).

PRAGMA foreign_keys = ON;

-- Profiles (linked to Better Auth user.id)
CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  display_name TEXT,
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

CREATE TABLE IF NOT EXISTS usage_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  product TEXT NOT NULL,
  metric TEXT NOT NULL,
  amount REAL NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Documents
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  author TEXT,
  source_type TEXT NOT NULL,
  language TEXT,
  doc_type TEXT,
  subject TEXT,
  difficulty TEXT,
  word_count INTEGER,
  page_count INTEGER,
  duration_min INTEGER,
  cover_path TEXT,
  content_path TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  reading_mode TEXT NOT NULL DEFAULT 'clean',
  tags TEXT NOT NULL DEFAULT '[]',
  last_played_at TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  sync_data TEXT
);
CREATE INDEX IF NOT EXISTS idx_documents_user ON documents(user_id);
CREATE INDEX IF NOT EXISTS idx_documents_user_status ON documents(user_id, status);

CREATE TABLE IF NOT EXISTS document_files (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  mime TEXT,
  bytes INTEGER,
  is_original INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS document_sections (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  title TEXT,
  level INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS document_blocks (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  section_id TEXT,
  user_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  type TEXT NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  level INTEGER,
  page INTEGER,
  data TEXT
);

CREATE TABLE IF NOT EXISTS document_chunks (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  block_ids TEXT NOT NULL DEFAULT '[]',
  content TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS document_metadata (
  document_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  cleanup_report TEXT,
  extra TEXT
);

CREATE TABLE IF NOT EXISTS document_pronunciations (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  word TEXT NOT NULL,
  ipa TEXT,
  respelling TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at TEXT,
  sync_data TEXT,
  UNIQUE(document_id, user_id, word)
);

-- Wells
CREATE TABLE IF NOT EXISTS wells (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  product TEXT NOT NULL DEFAULT 'earshelf',
  name TEXT NOT NULL,
  kind TEXT,
  smart_rule TEXT,
  voice_id TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  sync_data TEXT
);
CREATE INDEX IF NOT EXISTS idx_wells_user ON wells(user_id);

CREATE TABLE IF NOT EXISTS well_items (
  id TEXT PRIMARY KEY,
  well_id TEXT NOT NULL REFERENCES wells(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  item_type TEXT NOT NULL,
  item_id TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  sync_data TEXT
);

-- Playback & annotations
CREATE TABLE IF NOT EXISTS playback_progress (
  user_id TEXT NOT NULL,
  product TEXT NOT NULL,
  item_type TEXT NOT NULL,
  item_id TEXT NOT NULL,
  position_ms INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  sync_data TEXT,
  PRIMARY KEY (user_id, product, item_type, item_id)
);

CREATE TABLE IF NOT EXISTS bookmarks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  product TEXT NOT NULL DEFAULT 'earshelf',
  item_type TEXT NOT NULL,
  item_id TEXT NOT NULL,
  position_ms INTEGER,
  label TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  sync_data TEXT
);

CREATE TABLE IF NOT EXISTS highlights (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  product TEXT NOT NULL DEFAULT 'earshelf',
  item_type TEXT NOT NULL,
  item_id TEXT NOT NULL,
  start_offset INTEGER,
  end_offset INTEGER,
  color TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  sync_data TEXT
);

CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  product TEXT NOT NULL DEFAULT 'earshelf',
  item_type TEXT NOT NULL,
  item_id TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at TEXT,
  sync_data TEXT
);

CREATE TABLE IF NOT EXISTS review_cards (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  product TEXT NOT NULL DEFAULT 'earshelf',
  item_type TEXT NOT NULL,
  item_id TEXT NOT NULL,
  front TEXT,
  back TEXT,
  due_at TEXT,
  ease REAL,
  interval_days INTEGER,
  reps INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at TEXT,
  sync_data TEXT
);

-- Activity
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
  product TEXT NOT NULL DEFAULT 'earshelf',
  item_type TEXT,
  item_id TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  duration_ms INTEGER
);

CREATE TABLE IF NOT EXISTS weekly_targets (
  user_id TEXT NOT NULL,
  product TEXT NOT NULL,
  week_start TEXT NOT NULL,
  target_minutes REAL NOT NULL,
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

-- Vaults (shared concept)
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

-- Research workspace
CREATE TABLE IF NOT EXISTS research_projects (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  product TEXT NOT NULL DEFAULT 'earshelf',
  title TEXT NOT NULL,
  topic TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS research_jobs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  product TEXT NOT NULL DEFAULT 'earshelf',
  status TEXT NOT NULL DEFAULT 'queued',
  stage TEXT NOT NULL DEFAULT 'queued',
  progress INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  cancel_requested INTEGER NOT NULL DEFAULT 0,
  allow_gemini INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  provider TEXT,
  model TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS research_revisions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  product TEXT NOT NULL DEFAULT 'earshelf',
  version INTEGER NOT NULL,
  article TEXT NOT NULL,
  brief TEXT,
  provider TEXT,
  model TEXT,
  prompt_version TEXT NOT NULL,
  search_queries TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(project_id, version)
);

CREATE TABLE IF NOT EXISTS research_sources (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
  revision_id TEXT NOT NULL REFERENCES research_revisions(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  product TEXT NOT NULL DEFAULT 'earshelf',
  source_id TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  published_date TEXT,
  author TEXT,
  publisher TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL DEFAULT 'other',
  evidence_quality TEXT NOT NULL DEFAULT 'limited',
  relevance REAL NOT NULL DEFAULT 0.5,
  rationale TEXT NOT NULL DEFAULT '',
  excerpt TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS research_claims (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  revision_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  claim TEXT NOT NULL,
  support TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Podcast
CREATE TABLE IF NOT EXISTS podcast_feeds (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  title TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS podcast_episodes (
  id TEXT PRIMARY KEY,
  feed_id TEXT NOT NULL REFERENCES podcast_feeds(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  document_id TEXT,
  title TEXT NOT NULL,
  audio_path TEXT,
  duration_ms INTEGER,
  published_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Push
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

-- Offline sync indexes
CREATE INDEX IF NOT EXISTS idx_documents_sync ON documents(user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_wells_sync ON wells(user_id, product, updated_at);
CREATE INDEX IF NOT EXISTS idx_well_items_sync ON well_items(user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_playback_sync ON playback_progress(user_id, product, updated_at);
CREATE INDEX IF NOT EXISTS idx_bookmarks_sync ON bookmarks(user_id, product, updated_at);
CREATE INDEX IF NOT EXISTS idx_highlights_sync ON highlights(user_id, product, updated_at);
CREATE INDEX IF NOT EXISTS idx_notes_sync ON notes(user_id, product, updated_at);
CREATE INDEX IF NOT EXISTS idx_review_cards_sync ON review_cards(user_id, product, updated_at);
CREATE INDEX IF NOT EXISTS idx_pronunciations_sync ON document_pronunciations(user_id, updated_at);


-- Research execution reliability (keep aligned with d1/migrations/0004_research_execution_reliability.sql).
ALTER TABLE research_revisions ADD COLUMN execution TEXT NOT NULL DEFAULT '{}';
ALTER TABLE research_revisions ADD COLUMN source_evidence TEXT NOT NULL DEFAULT '[]';
ALTER TABLE research_sources ADD COLUMN search_provider TEXT;
ALTER TABLE research_claims ADD COLUMN claim_index INTEGER;
WITH ranked AS (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY revision_id ORDER BY created_at, id) - 1 AS idx
  FROM research_claims
)
UPDATE research_claims
SET claim_index = (SELECT idx FROM ranked WHERE ranked.id = research_claims.id)
WHERE claim_index IS NULL;
CREATE UNIQUE INDEX research_claims_revision_claim_idx ON research_claims(revision_id, claim_index);
CREATE TABLE IF NOT EXISTS ai_provider_usage (
  provider TEXT NOT NULL,
  usage_day TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0 CHECK (requests >= 0),
  reserved_usd REAL NOT NULL DEFAULT 0 CHECK (reserved_usd >= 0),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY(provider, usage_day)
);
