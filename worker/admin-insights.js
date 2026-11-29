/* Admin panel drop 4a: the economy over time, the biggest and newest players, and an error feed.

     econ_daily     one row per UTC day: players, joined, active, coins held, packs ripped and their coins. The cron keeps
                    today's row up to date (recordEconomy); joined and packs for earlier days are filled in from users and
                    pack_log a few days per run, so the graph has history from the start. Coins held can't be rebuilt, so
                    that line starts on the day this shipped.
     site_errors    server 500s (index.js fetch catch) and page errors (POST /api/errors from js/app.js), grouped by where +
                    message, with a count, first and last time. Kept to the newest 300 groups.

   Read by the owner only through /api/admin/economy, /api/admin/players-top and /api/admin/errors (worker/admin.js). */
const DAY = 86_400_000;
const REAL = "COALESCE(u.tester, 0) = 0 AND u.id NOT LIKE 'tm\\_%' ESCAPE '\\'";
const dayOf = (t) => new Date(t).toISOString().slice(0, 10);
const startOf = (day) => Date.parse(`${day}T00:00:00Z`);

const DDL = [
  `CREATE TABLE IF NOT EXISTS econ_daily (day TEXT PRIMARY KEY, players INTEGER, joined INTEGER, active INTEGER, coins REAL,
    packs INTEGER, pack_coins REAL, at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS site_errors (key TEXT PRIMARY KEY, source TEXT NOT NULL, place TEXT NOT NULL, message TEXT NOT NULL,
    stack TEXT, count INTEGER NOT NULL DEFAULT 1, first_at INTEGER NOT NULL, last_at INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS idx_site_errors_last ON site_errors(last_at DESC)',
];
let ready = false;
export async function ensureInsightsSchema(env) {
  if (ready) return;
  await env.DB.batch(DDL.map((sql) => env.DB.prepare(sql)));
  ready = true;
}

// pack_log has no index on `at`, but its ids rise with time: find the first id at or after a moment by halving.
async function firstPackId(env, at) {
  const top = (await env.DB.prepare('SELECT MAX(id) AS id FROM pack_log').first())?.id || 0;
  let lo = 1; let hi = top + 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const row = await env.DB.prepare('SELECT at FROM pack_log WHERE id >= ? ORDER BY id LIMIT 1').bind(mid).first();
    if (!row || row.at >= at) hi = mid; else lo = mid + 1;
  }
  return lo;
}
async function packsBetween(env, from, to) {
  const [a, b] = await Promise.all([firstPackId(env, from), firstPackId(env, to)]);
  return env.DB.prepare(`SELECT COUNT(*) AS n, ROUND(COALESCE(SUM(cost), 0), 2) AS coins FROM pack_log
    WHERE id >= ? AND id < ? AND user_id NOT LIKE 'tm\\_%' ESCAPE '\\'`).bind(a, b).first();
}

/** From the cron: today's row, and up to `backfill` earlier days that have no row yet (the last 90 days). */
export async function recordEconomy(env, now = Date.now(), { backfill = 4 } = {}) {
  await ensureInsightsSchema(env);
  const today = dayOf(now);
  const from = startOf(today);
  const one = (sql, ...args) => env.DB.prepare(sql).bind(...args).first();
  const [players, joined, active, coins, packs] = await Promise.all([
    one(`SELECT COUNT(*) AS n FROM users u WHERE ${REAL}`),
    one(`SELECT COUNT(*) AS n FROM users u WHERE ${REAL} AND u.created_at >= ?`, from),
    one(`SELECT COUNT(*) AS n FROM users u WHERE ${REAL} AND u.last_played >= ?`, from),
    one(`SELECT ROUND(COALESCE(SUM(p.coins), 0), 2) AS n FROM profiles p JOIN users u ON u.id = p.user_id WHERE ${REAL}`),
    packsBetween(env, from, now + 1),
  ]);
  await env.DB.prepare(`INSERT INTO econ_daily (day, players, joined, active, coins, packs, pack_coins, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(day) DO UPDATE SET players = excluded.players, joined = excluded.joined, active = excluded.active, coins = excluded.coins,
      packs = excluded.packs, pack_coins = excluded.pack_coins, at = excluded.at`)
    .bind(today, players?.n || 0, joined?.n || 0, active?.n || 0, coins?.n || 0, packs?.n || 0, packs?.coins || 0, now).run();

  // Earlier days: joined and packs can be rebuilt; players is everyone who had joined by the end of that day.
  const have = new Set(((await env.DB.prepare('SELECT day FROM econ_daily WHERE day >= ?').bind(dayOf(now - 90 * DAY)).all()).results || []).map((r) => r.day));
  let done = 0;
  for (let i = 1; i <= 90 && done < backfill; i += 1) {
    const day = dayOf(now - i * DAY);
    if (have.has(day)) continue;
    const a = startOf(day);
    const b = a + DAY;
    const [p, j, pk] = await Promise.all([
      one(`SELECT COUNT(*) AS n FROM users u WHERE ${REAL} AND u.created_at < ?`, b),
      one(`SELECT COUNT(*) AS n FROM users u WHERE ${REAL} AND u.created_at >= ? AND u.created_at < ?`, a, b),
      packsBetween(env, a, b),
    ]);
    await env.DB.prepare('INSERT OR IGNORE INTO econ_daily (day, players, joined, active, coins, packs, pack_coins, at) VALUES (?, ?, ?, NULL, NULL, ?, ?, ?)')
      .bind(day, p?.n || 0, j?.n || 0, pk?.n || 0, pk?.coins || 0, now).run();
    done += 1;
  }
  return { today, backfilled: done };
}

export async function economyView(env, days = 60) {
  await ensureInsightsSchema(env);
  const n = Math.min(365, Math.max(7, Math.trunc(Number(days)) || 60));
  const rows = (await env.DB.prepare('SELECT day, players, joined, active, coins, packs, pack_coins AS packCoins FROM econ_daily WHERE day >= ? ORDER BY day')
    .bind(dayOf(Date.now() - (n - 1) * DAY)).all()).results || [];
  return { days: n, rows };
}

// ---- Whales and newbies ------------------------------------------------------------------------------------------------
export async function topPlayers(env, now = Date.now()) {
  const all = (sql, ...args) => env.DB.prepare(sql).bind(...args).all().then((r) => r.results || []);
  const since30 = await firstPackId(env, now - 30 * DAY);
  const [rich, spenders, fresh, cohort] = await Promise.all([
    all(`SELECT u.handle, u.created_at AS joined, u.last_played AS seen, p.coins FROM profiles p JOIN users u ON u.id = p.user_id
      WHERE ${REAL} ORDER BY p.coins DESC LIMIT 25`),
    all(`SELECT u.handle, u.last_played AS seen, COUNT(*) AS packs, ROUND(SUM(l.cost), 2) AS spent FROM pack_log l JOIN users u ON u.id = l.user_id
      WHERE l.id >= ? AND ${REAL} GROUP BY l.user_id ORDER BY spent DESC LIMIT 25`, since30),
    all(`SELECT u.handle, u.created_at AS joined, u.last_played AS seen, p.coins,
        (SELECT COUNT(*) FROM pack_log l WHERE l.user_id = u.id) AS packs
      FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE ${REAL} AND u.created_at >= ? ORDER BY u.created_at DESC LIMIT 60`, now - 7 * DAY),
    // Who came back: of the players who joined 1 to 8 days ago, how many played again a day or more after joining.
    all(`SELECT COUNT(*) AS joined, SUM(CASE WHEN u.last_played >= u.created_at + ? THEN 1 ELSE 0 END) AS back
      FROM users u WHERE ${REAL} AND u.created_at >= ? AND u.created_at < ?`, DAY, now - 8 * DAY, now - DAY),
  ]);
  const c = cohort[0] || {};
  return { rich, spenders, fresh, cameBack: { joined: Number(c.joined || 0), back: Number(c.back || 0) } };
}

// ---- Error feed ------------------------------------------------------------------------------------------------------
const clip = (s, n) => String(s ?? '').replace(/\s+$/g, '').slice(0, n);
async function hashKey(text) {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].slice(0, 10).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Records one error. Never throws: an error while recording an error is dropped. */
export async function recordError(env, { source = 'server', place = '', message = '', stack = '' } = {}) {
  try {
    await ensureInsightsSchema(env);
    const msg = clip(message || 'Error', 300);
    // Numbers and ids in a path or message would split one bug into many rows.
    const where = clip(place, 160).replace(/\/[a-f0-9]{12,}|\/\d+/gi, '/:id');
    const key = await hashKey(`${source}|${where}|${msg.replace(/\d+/g, '#')}`);
    const now = Date.now();
    await env.DB.prepare(`INSERT INTO site_errors (key, source, place, message, stack, count, first_at, last_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)
      ON CONFLICT(key) DO UPDATE SET count = count + 1, last_at = excluded.last_at, stack = COALESCE(excluded.stack, stack)`)
      .bind(key, source, where, msg, clip(stack, 1500) || null, now, now).run();
    if (Math.random() < 0.05) {
      await env.DB.prepare('DELETE FROM site_errors WHERE key NOT IN (SELECT key FROM site_errors ORDER BY last_at DESC LIMIT 300)').run();
    }
  } catch { /* nothing */ }
}

// Page errors: anyone can send them, so each isolate takes at most 30 a minute and drops the rest.
let pageWindow = 0;
let pageCount = 0;
export async function handlePageError(request, env, json) {
  const now = Date.now();
  if (now - pageWindow > 60_000) { pageWindow = now; pageCount = 0; }
  if (++pageCount > 30) return json({ ok: true });
  let body = null;
  try { body = JSON.parse((await request.text()).slice(0, 4000)); } catch { body = null; }
  const message = clip(body?.message, 300);
  if (!message || /^Script error\.?$/i.test(message) || /extension:\/\//.test(String(body?.stack || ''))) return json({ ok: true });
  await recordError(env, { source: 'page', place: clip(body?.path, 160) || '/', message, stack: body?.stack });
  return json({ ok: true });
}

export async function errorsView(env) {
  await ensureInsightsSchema(env);
  const rows = (await env.DB.prepare('SELECT key, source, place, message, stack, count, first_at AS firstAt, last_at AS lastAt FROM site_errors ORDER BY last_at DESC LIMIT 100').all()).results || [];
  const day = Date.now() - DAY;
  return { errors: rows, lastDay: rows.filter((r) => r.lastAt >= day).length };
}

export async function clearErrors(env, key) {
  await ensureInsightsSchema(env);
  if (key) await env.DB.prepare('DELETE FROM site_errors WHERE key = ?').bind(String(key)).run();
  else await env.DB.prepare('DELETE FROM site_errors').run();
}
