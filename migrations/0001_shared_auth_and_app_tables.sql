-- ============================================================================
-- MIGRATION: 0001_shared_auth_and_app_tables.sql
-- Target: Cloudflare D1 (shared-auth-db / earshelf-db / tapestry-db)
-- Purpose: Complete Better Auth tables + signup_source tracking + Profiles + Scripture + TTS Audio Cache
-- ============================================================================

-- 1. Better Auth Core User Table (with app origin / signup_source tracking)
CREATE TABLE IF NOT EXISTS user (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    emailVerified INTEGER NOT NULL DEFAULT 0,
    image TEXT,
    signup_source TEXT DEFAULT 'tapestry', -- 'earshelf' | 'tapestry'
    createdAt INTEGER NOT NULL DEFAULT (unixepoch()),
    updatedAt INTEGER NOT NULL DEFAULT (unixepoch())
);

-- 2. Better Auth Session Table
CREATE TABLE IF NOT EXISTS session (
    id TEXT PRIMARY KEY NOT NULL,
    expiresAt INTEGER NOT NULL,
    token TEXT NOT NULL UNIQUE,
    createdAt INTEGER NOT NULL DEFAULT (unixepoch()),
    updatedAt INTEGER NOT NULL DEFAULT (unixepoch()),
    ipAddress TEXT,
    userAgent TEXT,
    userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE
);

-- 3. Better Auth Account Table (OAuth + Email/Password credentials)
CREATE TABLE IF NOT EXISTS account (
    id TEXT PRIMARY KEY NOT NULL,
    accountId TEXT NOT NULL,
    providerId TEXT NOT NULL,
    userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
    accessToken TEXT,
    refreshToken TEXT,
    idToken TEXT,
    accessTokenExpiresAt INTEGER,
    refreshTokenExpiresAt INTEGER,
    scope TEXT,
    password TEXT,
    createdAt INTEGER NOT NULL DEFAULT (unixepoch()),
    updatedAt INTEGER NOT NULL DEFAULT (unixepoch())
);

-- 4. Better Auth Verification Table
CREATE TABLE IF NOT EXISTS verification (
    id TEXT PRIMARY KEY NOT NULL,
    identifier TEXT NOT NULL,
    value TEXT NOT NULL,
    expiresAt INTEGER NOT NULL,
    createdAt INTEGER DEFAULT (unixepoch()),
    updatedAt INTEGER DEFAULT (unixepoch())
);

-- 5. User Profiles & Preferences (Ported from Supabase `profiles`)
CREATE TABLE IF NOT EXISTS profiles (
    id TEXT PRIMARY KEY NOT NULL REFERENCES user(id) ON DELETE CASCADE,
    email TEXT,
    display_name TEXT,
    avatar_url TEXT,
    preferred_voice TEXT DEFAULT 'af_bella',
    narration_speed REAL DEFAULT 1.0,
    bible_translation TEXT DEFAULT 'WEB',
    subscription_tier TEXT DEFAULT 'free',
    creem_customer_id TEXT,
    creem_subscription_id TEXT,
    app_context TEXT DEFAULT 'tapestry',
    preferences_json TEXT DEFAULT '{}',
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- 6. Tapestry Scripture Highlights, Notes & Reading Progress (Ported from Supabase)
CREATE TABLE IF NOT EXISTS scripture_entries (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
    book TEXT NOT NULL,
    chapter INTEGER NOT NULL,
    verse_start INTEGER NOT NULL,
    verse_end INTEGER,
    translation TEXT NOT NULL DEFAULT 'WEB',
    verse_text TEXT NOT NULL,
    note TEXT,
    highlight_color TEXT DEFAULT '#fef08a',
    tags_json TEXT DEFAULT '[]',
    audio_r2_key TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- 7. Tapestry Bookmarks & Saved Articles (Ported from Supabase)
CREATE TABLE IF NOT EXISTS bookmarks (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    title TEXT NOT NULL,
    excerpt TEXT,
    content_html TEXT,
    content_text TEXT,
    site_name TEXT,
    author TEXT,
    cover_image_url TEXT,
    reading_time_minutes INTEGER DEFAULT 1,
    is_archived INTEGER DEFAULT 0,
    is_favorite INTEGER DEFAULT 0,
    tags_json TEXT DEFAULT '[]',
    audio_r2_key TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- 8. Earshelf Audio Episodes & Private Podcast Feeds (Ported from Supabase)
CREATE TABLE IF NOT EXISTS audio_items (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
    source_type TEXT NOT NULL DEFAULT 'article', -- 'article' | 'scripture' | 'upload' | 'note'
    source_id TEXT,
    title TEXT NOT NULL,
    subtitle TEXT,
    voice_id TEXT NOT NULL DEFAULT 'af_bella',
    r2_key TEXT NOT NULL,
    public_audio_url TEXT,
    duration_seconds REAL DEFAULT 0,
    file_size_bytes INTEGER DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'ready', -- 'processing' | 'ready' | 'failed'
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Indexes for fast per-user lookups
CREATE INDEX IF NOT EXISTS idx_session_userId ON session(userId);
CREATE INDEX IF NOT EXISTS idx_session_token ON session(token);
CREATE INDEX IF NOT EXISTS idx_account_userId ON account(userId);
CREATE INDEX IF NOT EXISTS idx_scripture_user_book ON scripture_entries(user_id, book, chapter);
CREATE INDEX IF NOT EXISTS idx_bookmarks_user_created ON bookmarks(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audio_items_user_created ON audio_items(user_id, created_at DESC);
