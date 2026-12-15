-- Run against the shared-auth-db (D1) on Cloudflare.
-- Adds a column so you can tell which product a user signed up from when both apps share the same auth database.

ALTER TABLE user ADD COLUMN signup_source TEXT;

-- Optional index if you will filter by it often
-- CREATE INDEX IF NOT EXISTS idx_user_signup_source ON user(signup_source);

-- Example: after a sign-up you can set it from the app or from a Worker hook, e.g.
-- UPDATE user SET signup_source = 'earshelf' WHERE id = ?;
-- UPDATE user SET signup_source = 'tapestry' WHERE id = ?;

-- Query users by source:
-- SELECT id, email, name, createdAt, signup_source FROM user ORDER BY createdAt DESC;
-- SELECT signup_source, COUNT(*) AS users FROM user GROUP BY signup_source;
