CREATE TABLE IF NOT EXISTS sandboxes (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  fail_mode INTEGER NOT NULL DEFAULT 0,
  office_changes INTEGER NOT NULL DEFAULT 0,
  last_ok INTEGER,
  last_state TEXT NOT NULL DEFAULT 'never',
  last_try INTEGER
);
CREATE TABLE IF NOT EXISTS jobs (
  sandbox_id TEXT NOT NULL,
  ext_id TEXT NOT NULL,
  date TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (sandbox_id, ext_id)
);
CREATE TABLE IF NOT EXISTS lines (
  sandbox_id TEXT NOT NULL,
  ext_id TEXT NOT NULL,
  line_no INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (sandbox_id, ext_id, line_no)
);
CREATE TABLE IF NOT EXISTS checkins (
  sandbox_id TEXT NOT NULL,
  ext_id TEXT NOT NULL,
  status TEXT NOT NULL,
  reason TEXT,
  note TEXT,
  at INTEGER NOT NULL,
  PRIMARY KEY (sandbox_id, ext_id)
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sandbox_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  level TEXT NOT NULL,
  msg TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_sb ON events (sandbox_id, id);
CREATE TABLE IF NOT EXISTS inbox (
  sandbox_id TEXT NOT NULL,
  key TEXT NOT NULL,
  at INTEGER NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (sandbox_id, key)
);
