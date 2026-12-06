-- Judging is split into two independent tasks that any judge can pick up:
--   "pr"  : PR evaluation, 50 marks from a 5-part rubric
--   "doc" : analysis document, 10 marks
-- The old single-form tables (judge_marks, judge_locks) are left untouched and no longer used.

CREATE TABLE pr_marks (
  judge_id TEXT NOT NULL REFERENCES judges(id),
  team_id TEXT NOT NULL REFERENCES teams(id),
  new_features REAL CHECK (new_features BETWEEN 0 AND 25),
  relevance REAL CHECK (relevance BETWEEN 0 AND 5),        -- relevance of features to the problem statement, and scalability
  ui_ux REAL CHECK (ui_ux BETWEEN 0 AND 10),
  security REAL CHECK (security BETWEEN 0 AND 5),
  presentation REAL CHECK (presentation BETWEEN 0 AND 5),
  remarks TEXT NOT NULL DEFAULT '',
  submitted INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (judge_id, team_id)
);

CREATE TABLE doc_marks (
  judge_id TEXT NOT NULL REFERENCES judges(id),
  team_id TEXT NOT NULL REFERENCES teams(id),
  score REAL CHECK (score BETWEEN 0 AND 10),
  remarks TEXT NOT NULL DEFAULT '',
  submitted INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (judge_id, team_id)
);

-- One lock per team per task; a judge holds at most one lock per task at a time.
CREATE TABLE review_locks (
  team_id TEXT NOT NULL REFERENCES teams(id),
  task TEXT NOT NULL CHECK (task IN ('pr', 'doc')),
  judge_id TEXT NOT NULL REFERENCES judges(id),
  locked_at INTEGER NOT NULL,
  PRIMARY KEY (team_id, task)
);
CREATE UNIQUE INDEX review_locks_judge_task ON review_locks(judge_id, task);
