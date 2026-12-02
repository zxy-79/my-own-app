CREATE TABLE IF NOT EXISTS applications (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  company TEXT NOT NULL DEFAULT '',
  position TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  job_duties TEXT NOT NULL DEFAULT '',
  requirements TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'applied',
  applied_date TEXT,
  channel TEXT NOT NULL DEFAULT '',
  interview_at TEXT,
  interview_round TEXT NOT NULL DEFAULT '',
  interview_mode TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS study_logs (
  id TEXT PRIMARY KEY,
  subject TEXT NOT NULL,
  log_date TEXT NOT NULL,
  minutes INTEGER,
  summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS study_points (
  id TEXT PRIMARY KEY,
  log_id TEXT NOT NULL REFERENCES study_logs(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  mastery TEXT NOT NULL DEFAULT 'need',
  kind TEXT NOT NULL DEFAULT 'theory',
  scenario TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_applications_status ON applications(status, interview_at) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_study_logs_date ON study_logs(log_date) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_study_points_log ON study_points(log_id, sort_order) WHERE deleted_at IS NULL;
