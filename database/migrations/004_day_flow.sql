CREATE TABLE IF NOT EXISTS time_entries (
  id TEXT PRIMARY KEY,
  entry_date TEXT NOT NULL,
  title TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual',
  ref_type TEXT NOT NULL DEFAULT '',
  ref_id TEXT NOT NULL DEFAULT '',
  started_at TEXT NOT NULL,
  ended_at TEXT,
  minutes INTEGER,
  crosses_midnight INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS day_summaries (
  id TEXT PRIMARY KEY,
  summary_date TEXT NOT NULL UNIQUE,
  payload TEXT NOT NULL DEFAULT '{}',
  segments INTEGER NOT NULL DEFAULT 0,
  minutes INTEGER NOT NULL DEFAULT 0,
  planned INTEGER NOT NULL DEFAULT 0,
  completed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_time_entries_date ON time_entries(entry_date, started_at) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_day_summaries_date ON day_summaries(summary_date) WHERE deleted_at IS NULL;
