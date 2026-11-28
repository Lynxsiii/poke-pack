-- Bulk auto-regrade (worker/grading-auto.js, Bulk section). The Worker runs the
-- same statements on demand (ensureAutoSchema), so a deploy never needs this
-- applied by hand. Purely additive: no existing table or row changes.
--
-- One row is one bulk: `slabs` is the JSON list of slab ids picked, regraded
-- one after another. Item i is the ordinary auto-regrade run whose request_id
-- is 'bulk:<id>:<i>' (same fees, same odds, same statements per try); `pos` is
-- the item being worked on, `spent_cents` what finished items spent, and
-- `skips` the items that never started, with why ({"3":"locked"}).

CREATE TABLE IF NOT EXISTS grade_bulks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    request_id TEXT NOT NULL,
    target INTEGER NOT NULL CHECK(target BETWEEN 2 AND 11),
    slabs TEXT NOT NULL,
    max_tries_each INTEGER NOT NULL CHECK(max_tries_each > 0),
    max_spend_cents INTEGER CHECK(max_spend_cents IS NULL OR max_spend_cents > 0),
    pos INTEGER NOT NULL DEFAULT 0 CHECK(pos >= 0),
    spent_cents INTEGER NOT NULL DEFAULT 0 CHECK(spent_cents >= 0),
    skips TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'running' CHECK(status IN ('running','done','stopped')),
    reason TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(user_id, request_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_grade_bulks_running ON grade_bulks(user_id) WHERE status = 'running';
CREATE INDEX IF NOT EXISTS idx_grade_bulks_user ON grade_bulks(user_id, id DESC);
