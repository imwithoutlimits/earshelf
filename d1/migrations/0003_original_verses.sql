-- Store STEPBible Hebrew and Greek word data by Bible verse (STEPBible-Data, CC BY 4.0).
-- Safe to apply to an existing Tapestry D1 database.
CREATE TABLE IF NOT EXISTS original_verses (
  ref TEXT PRIMARY KEY,
  lang TEXT NOT NULL CHECK (lang IN ('he', 'gr')),
  words TEXT NOT NULL
);
