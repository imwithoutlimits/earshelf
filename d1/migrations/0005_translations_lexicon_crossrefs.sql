CREATE TABLE IF NOT EXISTS lexicon_entries (
  strongs TEXT PRIMARY KEY,
  lang TEXT NOT NULL CHECK (lang IN ('he','gr')),
  gloss TEXT NOT NULL,
  definition TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cross_references (
  from_ref TEXT NOT NULL,
  to_ref TEXT NOT NULL,
  votes INTEGER NOT NULL CHECK (votes >= 5),
  PRIMARY KEY (from_ref, to_ref)
);
CREATE INDEX IF NOT EXISTS idx_cross_references_from ON cross_references(from_ref, votes DESC);
