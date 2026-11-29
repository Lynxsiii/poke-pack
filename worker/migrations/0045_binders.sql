-- More than one binder, and master set binders (worker/binders.js, worker/binder-lock.js applies the same on demand).
-- The lock now counts the pockets of every binder a player keeps, so the 0043 triggers are replaced.
CREATE TABLE IF NOT EXISTS binders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'free',
  set_id TEXT,
  look TEXT,
  slots TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS binders_user ON binders(user_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS binders_user_set ON binders(user_id, set_id) WHERE set_id IS NOT NULL;
CREATE TRIGGER IF NOT EXISTS binder_lock_cards_v2 BEFORE UPDATE OF qty ON cards
WHEN NEW.qty < OLD.qty
  AND NEW.qty + (SELECT COUNT(*) FROM graded_cards g WHERE g.user_id = OLD.user_id AND g.card_id = OLD.card_id AND g.status = 'slabbed' AND g.locked IS NULL)
    < ((SELECT COUNT(*) FROM profiles p, json_each(CASE WHEN json_valid(p.binder) THEN p.binder ELSE '[]' END) s
      WHERE p.user_id = OLD.user_id AND s.type = 'object' AND json_extract(s.value, '$.id') = OLD.card_id)
    + (SELECT COUNT(*) FROM binders b, json_each(CASE WHEN json_valid(b.slots) THEN b.slots ELSE '[]' END) s
      WHERE b.user_id = OLD.user_id AND s.type = 'object' AND json_extract(s.value, '$.id') = OLD.card_id))
BEGIN
  SELECT RAISE(ABORT, 'binder-locked');
END;
CREATE TRIGGER IF NOT EXISTS binder_lock_slabs_v2 BEFORE UPDATE ON graded_cards
WHEN OLD.status = 'slabbed' AND OLD.locked IS NULL
  AND (NEW.status NOT IN ('slabbed', 'cracked') OR NEW.locked IS NOT NULL OR NEW.user_id IS NOT OLD.user_id OR NEW.card_id IS NOT OLD.card_id)
  AND COALESCE((SELECT qty FROM cards c WHERE c.user_id = OLD.user_id AND c.card_id = OLD.card_id), 0)
    + (SELECT COUNT(*) FROM graded_cards g WHERE g.user_id = OLD.user_id AND g.card_id = OLD.card_id AND g.status = 'slabbed' AND g.locked IS NULL AND g.id != OLD.id)
    < ((SELECT COUNT(*) FROM profiles p, json_each(CASE WHEN json_valid(p.binder) THEN p.binder ELSE '[]' END) s
      WHERE p.user_id = OLD.user_id AND s.type = 'object' AND json_extract(s.value, '$.id') = OLD.card_id)
    + (SELECT COUNT(*) FROM binders b, json_each(CASE WHEN json_valid(b.slots) THEN b.slots ELSE '[]' END) s
      WHERE b.user_id = OLD.user_id AND s.type = 'object' AND json_extract(s.value, '$.id') = OLD.card_id))
BEGIN
  SELECT RAISE(ABORT, 'binder-locked');
END;
DROP TRIGGER IF EXISTS binder_lock_cards;
DROP TRIGGER IF EXISTS binder_lock_slabs;
