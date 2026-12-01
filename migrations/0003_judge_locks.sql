-- Judges pick the team they review. While a judge is reviewing, the team is locked
-- to that judge until they submit final marks (or the super admin releases it).
-- One lock per team and at most one active lock per judge.
CREATE TABLE judge_locks (
  team_id TEXT PRIMARY KEY REFERENCES teams(id),
  judge_id TEXT NOT NULL REFERENCES judges(id),
  locked_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX judge_locks_judge ON judge_locks(judge_id);
