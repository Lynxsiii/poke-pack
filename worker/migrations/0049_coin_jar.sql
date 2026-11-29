-- The coin jar (js/bank.js): the collect streak. Also added on demand by
-- worker/index.js ensureJarSchema, since sessions can't run remote migrations.
ALTER TABLE profiles ADD COLUMN bank_streak INTEGER NOT NULL DEFAULT 0;
ALTER TABLE profiles ADD COLUMN bank_day INTEGER;
