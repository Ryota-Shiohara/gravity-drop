CREATE TABLE runs (
  id TEXT PRIMARY KEY,
  seed INTEGER NOT NULL,
  started_at INTEGER NOT NULL,
  name TEXT,
  floors INTEGER,
  ticks INTEGER
);
--> statement-breakpoint
CREATE INDEX ranked_runs ON runs (floors DESC, ticks ASC, started_at ASC) WHERE floors IS NOT NULL;
--> statement-breakpoint
CREATE INDEX pending_runs ON runs (started_at) WHERE floors IS NULL;
