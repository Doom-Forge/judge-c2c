CREATE TABLE team_review_owners (
  team_id TEXT PRIMARY KEY REFERENCES teams(id),
  judge_id TEXT NOT NULL REFERENCES judges(id),
  claimed_at INTEGER NOT NULL
);
CREATE INDEX team_review_owners_judge ON team_review_owners(judge_id);

-- Prefer a judge with completed reviews, then someone actively reviewing.
-- Preserve all existing marks when old task locks or reviews were split.
WITH candidates AS (
  SELECT team_id, judge_id, submitted AS completed, 0 AS active, unixepoch(updated_at) * 1000 AS at FROM pr_marks
  UNION ALL
  SELECT team_id, judge_id, submitted, 0, unixepoch(updated_at) * 1000 FROM doc_marks
  UNION ALL
  SELECT team_id, judge_id, 0, 1, locked_at FROM review_locks
), ranked AS (
  SELECT c.team_id, c.judge_id, MIN(c.at) AS claimed_at,
    ROW_NUMBER() OVER (
      PARTITION BY c.team_id ORDER BY SUM(c.completed) DESC, SUM(c.active) DESC, MIN(c.at), c.judge_id
    ) AS position
  FROM candidates c JOIN judges j ON j.id = c.judge_id AND j.revoked = 0
  GROUP BY c.team_id, c.judge_id
)
INSERT INTO team_review_owners (team_id, judge_id, claimed_at)
SELECT team_id, judge_id, COALESCE(claimed_at, unixepoch() * 1000) FROM ranked WHERE position = 1;

DELETE FROM review_locks
WHERE NOT EXISTS (
  SELECT 1 FROM team_review_owners o
  WHERE o.team_id = review_locks.team_id AND o.judge_id = review_locks.judge_id
);
