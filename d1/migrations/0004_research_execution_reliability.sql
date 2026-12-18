-- Research execution provenance, idempotent claim persistence and durable AI budgets.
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

CREATE UNIQUE INDEX research_claims_revision_claim_idx
  ON research_claims(revision_id, claim_index);

CREATE TABLE IF NOT EXISTS ai_provider_usage (
  provider TEXT NOT NULL,
  usage_day TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0 CHECK (requests >= 0),
  reserved_usd REAL NOT NULL DEFAULT 0 CHECK (reserved_usd >= 0),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY(provider, usage_day)
);
