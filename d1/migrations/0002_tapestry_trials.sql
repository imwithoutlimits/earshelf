CREATE TABLE IF NOT EXISTS trials (
  user_id TEXT NOT NULL,
  product TEXT NOT NULL CHECK (product IN ('earshelf', 'tapestry')),
  plan TEXT NOT NULL DEFAULT 'pro' CHECK (plan IN ('plus', 'pro')),
  started_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  PRIMARY KEY (user_id, product)
);
