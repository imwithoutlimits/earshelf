CREATE TABLE IF NOT EXISTS translation_verses (
  ref TEXT NOT NULL,
  translation_id TEXT NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (translation_id, ref)
);
CREATE INDEX IF NOT EXISTS idx_translation_verses_ref ON translation_verses(ref);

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
