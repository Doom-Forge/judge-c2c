-- Track hand-offs to the scorer so a missed or stuck evaluation is re-sent automatically.
ALTER TABLE evaluations ADD COLUMN dispatched_at INTEGER;
ALTER TABLE evaluations ADD COLUMN dispatch_count INTEGER NOT NULL DEFAULT 0;
CREATE INDEX evaluations_pending ON evaluations(status, dispatched_at);
