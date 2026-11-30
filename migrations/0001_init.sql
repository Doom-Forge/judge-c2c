-- DoomForge Arena v2 schema

-- Teams come from the super-admin CSV import (Unstop shortlist).
CREATE TABLE teams (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  lead_name TEXT NOT NULL,
  lead_email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  repo TEXT,                         -- chosen once by the lead; one of the 4 challenge repos
  member_password_hash TEXT,         -- set by the lead; members log in with lead_email + this
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE otp_codes (
  email TEXT PRIMARY KEY COLLATE NOCASE,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_sent_at INTEGER NOT NULL
);

-- Session for participants (lead/member), judges and super admin.
CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('lead','member','judge','admin')),
  team_id TEXT REFERENCES teams(id),
  judge_id TEXT,
  github_id INTEGER,                 -- set after GitHub OAuth
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- Every person who connected GitHub for a team.
CREATE TABLE github_members (
  github_id INTEGER PRIMARY KEY,
  login TEXT NOT NULL,
  team_id TEXT NOT NULL REFERENCES teams(id),
  role TEXT NOT NULL CHECK (role IN ('lead','member')),
  linked_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Mirror of PRs in the 4 repos, kept fresh by webhooks.
CREATE TABLE pull_requests (
  repo TEXT NOT NULL,
  number INTEGER NOT NULL,
  team_id TEXT REFERENCES teams(id),
  author_login TEXT NOT NULL,
  author_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  state TEXT NOT NULL,               -- open | closed | merged
  head_sha TEXT NOT NULL,
  form_ok INTEGER NOT NULL DEFAULT 0,
  form_errors TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (repo, number)
);
CREATE INDEX pull_requests_team ON pull_requests(team_id);

-- Activity log of every webhook action by a team member (tracking).
CREATE TABLE activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  team_id TEXT,
  repo TEXT NOT NULL,
  actor_login TEXT NOT NULL,
  event TEXT NOT NULL,
  summary TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX activity_team ON activity(team_id, at);

-- Exactly one locked final PR per team.
CREATE TABLE final_submissions (
  team_id TEXT PRIMARY KEY REFERENCES teams(id),
  repo TEXT NOT NULL,
  pr_number INTEGER NOT NULL,
  head_sha TEXT NOT NULL,
  submitted_by TEXT NOT NULL,
  submitted_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Container runs. Only the latest attempt counts; reruns are admin-only.
CREATE TABLE evaluations (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES teams(id),
  repo TEXT NOT NULL,
  head_sha TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','running','scored','error')),
  score REAL,                        -- out of 40
  breakdown TEXT,                    -- private JSON; never sent to participants
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT
);
CREATE INDEX evaluations_team ON evaluations(team_id, attempt);

CREATE TABLE documents (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES teams(id),
  version INTEGER NOT NULL,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  r2_key TEXT NOT NULL,
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (team_id, version)
);

CREATE TABLE judges (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE judge_assignments (
  judge_id TEXT NOT NULL REFERENCES judges(id),
  team_id TEXT NOT NULL REFERENCES teams(id),
  PRIMARY KEY (judge_id, team_id)
);

-- One row per judge per team. Judge marks = 50, document = 10.
CREATE TABLE judge_marks (
  judge_id TEXT NOT NULL REFERENCES judges(id),
  team_id TEXT NOT NULL REFERENCES teams(id),
  judge_score REAL CHECK (judge_score BETWEEN 0 AND 50),
  document_score REAL CHECK (document_score BETWEEN 0 AND 10),
  remarks TEXT NOT NULL DEFAULT '',
  submitted INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (judge_id, team_id)
);

-- Super-admin overrides; the latest per (team, part) wins.
CREATE TABLE overrides (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  team_id TEXT NOT NULL REFERENCES teams(id),
  part TEXT NOT NULL CHECK (part IN ('automated','document','judge')),
  value REAL NOT NULL,
  reason TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT INTO settings VALUES ('submissions_open', 'true'), ('results_published', 'false');

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
