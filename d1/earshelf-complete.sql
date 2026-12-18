-- Complete fresh D1 schema: all 74 table definitions from checked-in migrations plus current Worker sync-only columns.

-- No Supabase data is imported. Auth identities/sessions remain in shared-auth-db.

-- Cross-database auth.users foreign keys and PostgreSQL-only tsvector indexes are omitted.


CREATE TABLE "activity_days" (
  user_id TEXT not null,
  product text not null check (product in ('earshelf','tapestry')),
  day date not null,
  seconds int not null default 0,
  sessions int not null default 0, learning_active INTEGER not null default false, "minutes" REAL DEFAULT 0,
  primary key (user_id, product, day)
);

CREATE TABLE "admin_audit" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  actor text not null,
  action text not null,
  detail TEXT not null default '{}',
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE "admin_daily" (
  day date not null,
  product text not null check (product in ('earshelf', 'tapestry')),
  kind text not null check (kind in ('feature', 'active')),
  key text not null,
  n INTEGER not null default 0,
  primary key (day, product, kind, key)
);

CREATE TABLE "admin_offers" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  product text check (product in ('earshelf', 'tapestry')),
  code text not null,
  percent int check (percent between 1 and 100),
  note text,
  expires_on date,
  active INTEGER not null default true,
  created_by text,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE "admin_outreach" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  product text not null check (product in ('earshelf', 'tapestry')),
  user_id TEXT,
  email text not null,
  kind text not null,
  channel text not null check (channel in ('email', 'push')),
  subject text,
  offer_code text,
  status text not null check (status in ('sent', 'failed', 'skipped', 'not_configured')),
  error text,
  sent_by text not null,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE "admin_settings" (
  key text primary key,
  value TEXT not null,
  updated_by text,
  updated_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE "admin_user_seen" (
  user_id TEXT not null,
  product text not null check (product in ('earshelf', 'tapestry')),
  first_seen TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_seen TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  country text not null default '',
  country_source text not null default '' check (country_source in ('', 'network', 'timezone')),
  device text not null default '',
  os text not null default '',
  browser text not null default '', "last_seen_at" TEXT,
  primary key (user_id, product)
);

CREATE TABLE "admins" (
  email text primary key,
  role text not null check (role in ('super_admin', 'admin')),
  added_by text,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE "ai_generations" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT not null,
  product text not null,
  kind text not null,
  provider text,
  model text,
  prompt_version text,
  input_ref TEXT,
  output TEXT,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE "audio_assets" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT not null,
  product text not null,
  owner_type text not null,
  owner_id TEXT not null,
  storage_path text not null,
  provider text not null,
  model text,
  model_version text,
  voice_id text,
  duration_ms int,
  bytes INTEGER,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE "audio_segments" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  asset_id TEXT not null references audio_assets(id) on delete cascade,
  user_id TEXT not null,
  utterance_id text not null,
  start_ms int not null,
  end_ms int
);

CREATE TABLE "badge_awards" (
  user_id TEXT not null,
  product text not null,
  badge_id text not null,
  earned_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')), "id" TEXT, "awarded_at" TEXT,
  primary key (user_id, product, badge_id)
);

CREATE TABLE "bible_books" (
  n int primary key,
  code text not null unique,
  name text not null,
  testament text not null check (testament in ('OT','NT')),
  chapters int not null
);

CREATE TABLE "bible_chapters" (
  book int not null references bible_books(n),
  chapter int not null,
  verses int not null,
  primary key (book, chapter)
);

CREATE TABLE "bible_verses" (
  translation_id text not null references translations(id) on delete cascade,
  book int not null references bible_books(n),
  chapter int not null,
  verse int not null,
  text text not null,
  embedding TEXT,
  primary key (translation_id, book, chapter, verse)
);

CREATE TABLE "billing_events" (
  provider text not null,
  event_id text not null,
  event_type text not null,
  payload TEXT not null,
  processed_at TEXT,
  primary key (provider, event_id)
);

CREATE TABLE "bookmarks" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT not null,
  product text not null,
  item_type text not null,
  item_id TEXT not null,
  locator TEXT not null default '{}',
  label text,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at TEXT
, "position_ms" INTEGER, "sync_data" TEXT);

CREATE TABLE "cross_references" (
  from_ref text not null,
  to_ref text not null,
  votes integer not null,
  primary key (from_ref, to_ref)
);

CREATE TABLE "curated_well_items" (
  well_id text not null references curated_wells(id) on delete cascade,
  position int not null,
  ref text not null,
  link text not null check (link in ('direct','related','common')),
  note text,
  primary key (well_id, position)
);

CREATE TABLE "curated_wells" (
  id text primary key,
  name text not null,
  description text not null,
  intro text,
  tags TEXT not null default '{}',
  memorize_ref text,
  status text not null default 'draft' check (status in ('draft','reviewed')),
  position int not null default 0,
  updated_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE "document_blocks" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  document_id TEXT not null references documents(id) on delete cascade,
  section_id TEXT references document_sections(id) on delete cascade,
  user_id TEXT not null,
  position int not null,
  type text not null,
  text text not null default '',
  level int,
  page int,
  data TEXT
);

CREATE TABLE "document_chunks" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  document_id TEXT not null references documents(id) on delete cascade,
  user_id TEXT not null,
  block_ids TEXT not null default '{}',
  content text not null,
  embedding TEXT
, block_refs TEXT not null default '{}', section_ref text, section_title text, position int, doc_version INTEGER);

CREATE TABLE "document_figures" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  document_id TEXT not null references documents(id) on delete cascade,
  user_id TEXT not null,
  block_id TEXT references document_blocks(id) on delete cascade,
  caption text,
  storage_path text,
  page int
);

CREATE TABLE "document_files" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  document_id TEXT not null references documents(id) on delete cascade,
  user_id TEXT not null,
  storage_path text not null,
  mime text,
  bytes INTEGER,
  is_original INTEGER not null default true,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE "document_metadata" (
  document_id TEXT primary key references documents(id) on delete cascade,
  user_id TEXT not null,
  cleanup_report TEXT,
  extra TEXT
);

CREATE TABLE "document_pronunciations" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT not null,
  document_id TEXT references documents(id) on delete cascade,
  term text not null,
  say text not null, deleted_at TEXT, updated_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')), "word" TEXT, "ipa" TEXT, "respelling" TEXT, "created_at" TEXT, "sync_data" TEXT,
  unique (user_id, document_id, term)
);

CREATE TABLE "document_sections" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  document_id TEXT not null references documents(id) on delete cascade,
  user_id TEXT not null,
  position int not null,
  title text,
  level int not null default 1
);

CREATE TABLE "document_tables" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  document_id TEXT not null references documents(id) on delete cascade,
  user_id TEXT not null,
  block_id TEXT references document_blocks(id) on delete cascade,
  caption text,
  rows TEXT not null default '[]',
  page int
);

CREATE TABLE "documents" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT not null,
  title text not null,
  author text,
  source_type text not null,
  language text,
  doc_type text,
  subject text,
  difficulty text,
  word_count int,
  page_count int,
  duration_min int,
  cover_path text,
  status text not null default 'queued',
  reading_mode text not null default 'clean',
  tags TEXT not null default '{}',
  last_played_at TEXT,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
, content_path text, cleanup TEXT, report TEXT, source_name text, deleted_at TEXT, "sync_data" TEXT);

CREATE TABLE "downloads" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT not null,
  product text not null,
  item_type text not null,
  item_id TEXT not null,
  bytes INTEGER,
  device_id text,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE "entitlements" (
  user_id TEXT not null,
  product text not null check (product in ('earshelf','tapestry')),
  plan text not null default 'free' check (plan in ('free','plus','pro')),
  active INTEGER not null default false,
  source text,
  expires_at TEXT,
  updated_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  primary key (user_id, product)
);

CREATE TABLE "feature_flags" (
  key text primary key,
  enabled INTEGER not null default false,
  description text
);

CREATE TABLE "guided_path_items" (
  path_id text not null references guided_paths(id) on delete cascade,
  position int not null,
  ref text not null,
  prompt text,
  primary key (path_id, position)
);

CREATE TABLE "guided_paths" (
  id text primary key,
  name text not null,
  description text,
  estimated_minutes int,
  status text not null default 'draft' check (status in ('draft','reviewed'))
);

CREATE TABLE "highlights" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT not null,
  product text not null,
  item_type text not null,
  item_id TEXT not null,
  locator TEXT not null default '{}',
  text text not null,
  color text default 'amber',
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at TEXT
, "start_offset" INTEGER, "end_offset" INTEGER, "note" TEXT, "sync_data" TEXT);

CREATE TABLE "listening_sessions" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT not null,
  product text not null check (product in ('earshelf','tapestry')),
  day date not null,
  started_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  seconds int not null check (seconds between 1 and 14400),
  well_name text
, "item_type" TEXT, "item_id" TEXT, "ended_at" TEXT, "duration_ms" INTEGER);

CREATE TABLE "notes" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT not null,
  product text not null,
  item_type text not null,
  item_id TEXT not null,
  locator TEXT not null default '{}',
  body text not null,
  is_private INTEGER not null default true,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at TEXT
, "sync_data" TEXT);

CREATE TABLE "notifications" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT not null,
  product text not null,
  kind text not null,
  payload TEXT not null default '{}',
  read_at TEXT,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE "original_verses" (
  ref text primary key,
  lang text not null check (lang in ('he', 'gr')),
  words TEXT not null
);

CREATE TABLE "playback_progress" (
  user_id TEXT not null,
  product text not null,
  item_type text not null,
  item_id TEXT not null,
  utterance_index int not null default 0,
  position_ms int not null default 0,
  completed INTEGER not null default false,
  device_id text,
  updated_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')), total int not null default 0, "duration_ms" INTEGER, "sync_data" TEXT,
  primary key (user_id, product, item_type, item_id)
);

CREATE TABLE "playlist_items" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  playlist_id TEXT not null references playlists(id) on delete cascade,
  user_id TEXT not null,
  item_type text not null,
  item_id TEXT not null,
  position int not null default 0
);

CREATE TABLE "playlists" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT not null,
  product text not null,
  name text not null,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE "podcast_episodes" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT not null,
  product text not null default 'earshelf',
  job_id TEXT not null,
  title text not null,
  author text,
  storage_path text not null,
  ext text not null check (ext in ('mp3', 'm4b')),
  bytes INTEGER not null check (bytes > 0),
  duration_ms INTEGER,
  published_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at TEXT not null, "feed_id" TEXT, "document_id" TEXT, "audio_path" TEXT, "created_at" TEXT,
  unique (user_id, job_id)
);

CREATE TABLE "podcast_feeds" (
  user_id TEXT primary key,
  token text not null unique,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
, "id" TEXT, "title" TEXT);

CREATE TABLE "processing_jobs" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT not null,
  product text not null,
  kind text not null,
  subject_id TEXT,
  state text not null default 'queued' check (state in ('queued','uploading','uploaded','extracting','ocr_processing','structuring','indexing','ready','failed')),
  progress REAL,
  error text,
  attempts int not null default 0,
  provider text,
  model text,
  model_version text,
  history TEXT not null default '[]',
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
, result TEXT);

CREATE TABLE "profiles" (
  id TEXT primary key,
  display_name text,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
, timezone text not null default 'UTC');

CREATE TABLE "push_subscriptions" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT not null,
  product text not null,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  remind_at time,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE "recommendations" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT not null,
  product text not null,
  payload TEXT not null,
  reason text,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE "reflection_prompts" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  well_id text references curated_wells(id) on delete cascade,
  body text not null,
  source text not null default 'editorial' check (source in ('editorial','ai')),
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE "research_claims" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  project_id TEXT not null references research_projects(id) on delete cascade,
  revision_id TEXT not null references research_revisions(id) on delete cascade,
  user_id TEXT not null,
  product text not null default 'earshelf' check (product = 'earshelf'),
  claim_text text not null,
  source_ids TEXT not null default '[]',
  verification_status text not null default 'verified' check (verification_status in ('verified','qualified','rejected','unverified')),
  verification_note text,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
, supporting_evidence TEXT not null default '[]', "claim" TEXT, "support" TEXT);

CREATE TABLE "research_jobs" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  project_id TEXT not null references research_projects(id) on delete cascade,
  user_id TEXT not null,
  product text not null default 'earshelf' check (product = 'earshelf'),
  status text not null default 'queued' check (status in ('queued','running','completed','failed','cancelled')),
  stage text not null default 'queued',
  progress integer not null default 0 check (progress between 0 and 100),
  error text,
  cancel_requested INTEGER not null default false,
  allow_gemini INTEGER not null default false,
  attempts integer not null default 0,
  provider text,
  model text,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
, lease_owner text, lease_expires_at TEXT, heartbeat_at TEXT, max_attempts integer not null default 3, available_at TEXT);

CREATE TABLE "research_projects" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT not null,
  product text not null default 'earshelf' check (product = 'earshelf'),
  title text not null,
  prompt text not null,
  depth text not null check (depth in ('quick','detailed','comprehensive')),
  scope text not null default '',
  audience text not null default 'General reader',
  freshness text not null default 'As appropriate to the topic',
  instructions text not null default '',
  status text not null default 'queued' check (status in ('queued','running','completed','failed','cancelled')),
  stage text not null default 'queued',
  progress integer not null default 0 check (progress between 0 and 100),
  brief TEXT,
  article TEXT,
  active_revision integer not null default 0,
  error text,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  completed_at TEXT
, document_id TEXT references documents(id) on delete set null, "topic" TEXT);

CREATE TABLE "research_provider_usage" (
  provider text not null check (provider in ('tavily','brave')),
  usage_day date not null,
  units integer not null default 0 check (units >= 0),
  updated_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  primary key(provider, usage_day)
);

CREATE TABLE "research_revisions" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  project_id TEXT not null references research_projects(id) on delete cascade,
  user_id TEXT not null,
  product text not null default 'earshelf' check (product = 'earshelf'),
  version integer not null check (version > 0),
  article TEXT not null,
  brief TEXT,
  provider text,
  model text,
  prompt_version text not null,
  search_queries TEXT not null default '[]',
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  unique(project_id, version)
);

CREATE TABLE "research_sources" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  project_id TEXT not null references research_projects(id) on delete cascade,
  revision_id TEXT not null references research_revisions(id) on delete cascade,
  user_id TEXT not null,
  product text not null default 'earshelf' check (product = 'earshelf'),
  source_id text not null,
  title text not null,
  url text not null,
  published_date text,
  author text,
  publisher text not null default '',
  source_type text not null default 'other' check (source_type in ('peer_reviewed','government','official_statistics','news','expert_commentary','other')),
  evidence_quality text not null default 'limited' check (evidence_quality in ('high','moderate','limited')),
  relevance REAL not null default 0.5 check (relevance between 0 and 1),
  rationale text not null default '',
  excerpt text not null default '',
  content text not null default '',
  independent INTEGER not null default true,
  duplicate_of text,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')), canonical_url text, domain text, publication_date_valid INTEGER not null default false, authority_signals TEXT not null default '{}',
  unique(revision_id, source_id)
);

CREATE TABLE "review_cards" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT not null,
  document_id TEXT references documents(id) on delete set null,
  front text not null,
  back text not null,
  block_ref text,
  ease real not null default 2.5,
  interval_days real not null default 0,
  reps int not null default 0,
  lapses int not null default 0,
  due_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at TEXT
, product text not null default 'earshelf' check (product in ('earshelf','tapestry')), "item_type" TEXT, "item_id" TEXT, "sync_data" TEXT);

CREATE TABLE "scripture_topics" (
  id text primary key,
  name text not null,
  description text
);

CREATE TABLE "search_queries" (
  id INTEGER  primary key,
  user_id TEXT not null,
  product text not null,
  query text not null,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE "subscriptions" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT not null,
  provider text not null,
  provider_subscription_id text not null,
  variant_id text,
  status text not null,
  renews_at TEXT,
  ends_at TEXT,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')), customer_id text,
  unique (provider, provider_subscription_id)
);

CREATE TABLE "translations" (
  id text primary key,
  name text not null,
  abbreviation text not null,
  language text not null default 'en',
  copyright_notice text not null,
  license_name text not null,
  license_url text not null,
  source_url text not null,
  commercial_use_allowed INTEGER not null default false,
  enabled INTEGER not null default false,
  verse_count int not null default 0,
  imported_at TEXT,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE "trials" (
  user_id TEXT not null,
  product text not null check (product in ('earshelf','tapestry')),
  plan text not null default 'pro' check (plan in ('plus','pro')),
  started_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ends_at TEXT not null,
  primary key (user_id, product)
);

CREATE TABLE "usage_counters" (
  user_id TEXT not null,
  product text not null,
  metric text not null,
  period_start date not null,
  period_end date not null,
  used REAL not null default 0,
  "limit" REAL,
  primary key (user_id, product, metric, period_start)
);

CREATE TABLE "usage_events" (
  id INTEGER  primary key,
  user_id TEXT not null,
  product text not null,
  metric text not null,
  amount REAL not null default 1,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE "user_preferences" (
  user_id TEXT not null,
  product text not null check (product in ('earshelf','tapestry')),
  prefs TEXT not null default '{}',
  updated_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  primary key (user_id, product)
);

CREATE TABLE "vault_comments" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  vault_id TEXT not null references vaults(id) on delete cascade,
  item_id TEXT not null references vault_items(id) on delete cascade,
  user_id TEXT not null,
  product text not null check (product in ('earshelf', 'tapestry')),
  display_name text not null,
  body text not null check (length(body) between 1 and 280),
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE "vault_items" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  vault_id TEXT not null references vaults(id) on delete cascade,
  user_id TEXT not null,
  product text not null check (product in ('earshelf', 'tapestry')),
  kind text not null check (kind in ('well', 'link', 'note')),
  title text not null,
  payload TEXT not null default '{}',
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
, "item_type" TEXT, "item_id" TEXT);

CREATE TABLE "vault_members" (
  vault_id TEXT not null references vaults(id) on delete cascade,
  user_id TEXT not null,
  product text not null check (product in ('earshelf', 'tapestry')),
  role text not null check (role in ('owner', 'member')),
  display_name text not null,
  joined_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  primary key (vault_id, user_id)
);

CREATE TABLE "vaults" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT not null,
  product text not null check (product in ('earshelf', 'tapestry')),
  kind text not null check (kind in ('partner', 'family', 'group')),
  name text not null check (length(name) between 1 and 60),
  invite_code text not null unique,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
, "owner_id" TEXT, "join_code" TEXT, "updated_at" TEXT);

CREATE TABLE "verse_topics" (
  topic_id text not null references scripture_topics(id) on delete cascade,
  ref text not null,
  link text not null check (link in ('direct','related','common')),
  note text,
  primary key (topic_id, ref)
);

CREATE TABLE "weekly_insights" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT not null,
  product text not null,
  week_start date not null,
  facts TEXT not null,
  body text not null,
  source text not null check (source in ('computed','ai')),
  model text,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  unique (user_id, product, week_start)
);

CREATE TABLE "weekly_targets" (
  user_id TEXT not null,
  product text not null,
  target_days int not null default 5 check (target_days between 1 and 7), "week_start" TEXT, "target_minutes" REAL,
  primary key (user_id, product)
);

CREATE TABLE "well_items" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  well_id TEXT not null references wells(id) on delete cascade,
  user_id TEXT not null,
  item_type text not null,
  item_id TEXT not null,
  position int not null default 0,
  is_public INTEGER not null default false,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')), deleted_at TEXT, updated_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')), "sync_data" TEXT,
  unique (well_id, item_type, item_id)
);

CREATE TABLE "wells" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT not null,
  product text not null check (product in ('earshelf','tapestry')),
  name text not null,
  description text,
  kind text not null default 'custom' check (kind in ('default','custom','smart')),
  smart_rule TEXT,
  visibility text not null default 'private' check (visibility in ('private','shared','public')),
  voice_id text,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
, deleted_at TEXT, "sync_data" TEXT);

CREATE TABLE "xp_events" (
  id TEXT primary key default (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT not null,
  product text not null check (product in ('earshelf','tapestry')),
  kind text not null,
  amount int not null check (amount >= 0),
  ref text,
  day date not null,
  created_at TEXT not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX admin_audit_time_idx on admin_audit (created_at desc);

CREATE INDEX admin_outreach_time_idx on admin_outreach (created_at desc);

CREATE INDEX admin_outreach_user_idx on admin_outreach (user_id, kind, created_at desc);

CREATE INDEX admin_user_seen_last_idx on admin_user_seen (product, last_seen desc);

CREATE UNIQUE INDEX billing_events_event_id_key on billing_events (event_id);

CREATE INDEX blocks_doc_idx on document_blocks (document_id, position);

CREATE INDEX chunks_doc_position_idx on document_chunks (document_id, position);

CREATE INDEX cross_references_from on cross_references (from_ref, votes desc);

CREATE INDEX documents_user_idx on documents (user_id, updated_at desc);

CREATE INDEX listening_sessions_idx on listening_sessions (user_id, product, started_at desc);

CREATE INDEX podcast_episodes_expiry on podcast_episodes (expires_at);

CREATE INDEX podcast_episodes_user on podcast_episodes (user_id, published_at desc);

CREATE INDEX research_claims_revision on research_claims(revision_id);

CREATE INDEX research_jobs_lease_idx
  on research_jobs(status, lease_expires_at)
  where status = 'running';

CREATE UNIQUE INDEX research_jobs_one_active_per_project on research_jobs(project_id) where status in ('queued','running');

CREATE INDEX research_jobs_queue on research_jobs(status, created_at) where status = 'queued';

CREATE INDEX research_jobs_user_created on research_jobs(user_id, created_at desc);

CREATE INDEX research_projects_document_idx
  on research_projects(document_id)
  where document_id is not null;

CREATE INDEX research_projects_user_updated on research_projects(user_id, updated_at desc);

CREATE INDEX research_sources_project_revision on research_sources(project_id, revision_id);

CREATE INDEX review_cards_due_idx on review_cards (user_id, due_at) where deleted_at is null;

CREATE INDEX review_cards_product_idx on review_cards (user_id, product, updated_at);

CREATE INDEX review_cards_pull_idx on review_cards (user_id, updated_at);

CREATE INDEX vault_comments_item on vault_comments (item_id, created_at);

CREATE INDEX vault_items_vault on vault_items (vault_id, created_at desc);

CREATE INDEX vault_members_user on vault_members (user_id, product);

CREATE UNIQUE INDEX well_items_unique_live on well_items (well_id, item_type, item_id) where deleted_at is null;

CREATE INDEX xp_events_user_idx on xp_events (user_id, product, day);

CREATE UNIQUE INDEX xp_once_per_day on xp_events (user_id, product, kind, (coalesce(ref, '')), day);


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
