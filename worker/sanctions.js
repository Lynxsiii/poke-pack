/* Bans, mutes and trade freezes the owner puts on a player from the admin panel (worker/admin-players.js).

   One row per player per kind in user_sanctions; `until` is when it ends (NULL = until lifted). What each one does:
   - ban:   the player's sessions are deleted, signing in is refused with the reason and the end time, and any request
            that still carries a session reads as signed out (requireRealUser, worker/index.js);
   - mute:  global chat, the lounge, DMs and profile comments refuse to post;
   - trade: trades refuse every write (making, answering, cancelling an offer).
   The active rows are read once per isolate and kept for 20 seconds, so a normal request costs nothing extra; the
   isolate that sets a sanction forgets its copy at once. Tables are made at runtime and only added to. */

export const SANCTION_KINDS = ['ban', 'mute', 'trade'];
const DDL = [
  `CREATE TABLE IF NOT EXISTS user_sanctions (user_id TEXT NOT NULL, kind TEXT NOT NULL, until INTEGER, reason TEXT,
    by_id TEXT, at INTEGER NOT NULL, PRIMARY KEY (user_id, kind))`,
];
let ready = false;
let cache = null;
let cacheAt = 0;
const TTL = 20_000;
export const resetSanctionCache = () => { ready = false; cache = null; cacheAt = 0; };
export const forgetSanctions = () => { cache = null; cacheAt = 0; };

export async function ensureSanctionSchema(env) {
  if (ready) return;
  await env.DB.batch(DDL.map((sql) => env.DB.prepare(sql)));
  ready = true;
}

/** Map of user id -> { ban?, mute?, trade? } for the sanctions in force now. */
export async function activeSanctions(env) {
  const now = Date.now();
  if (cache && now - cacheAt < TTL) return cache;
  await ensureSanctionSchema(env);
  const read = () => env.DB.prepare('SELECT user_id, kind, until, reason FROM user_sanctions WHERE until IS NULL OR until > ?').bind(now).all();
  let res;
  try { res = await read(); } catch { ready = false; await ensureSanctionSchema(env); res = await read(); } // another database than the one checked
  const rows = res.results || [];
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.user_id)) map.set(r.user_id, {});
    map.get(r.user_id)[r.kind] = { until: r.until ?? null, reason: r.reason || '' };
  }
  cache = map;
  cacheAt = now;
  return map;
}

/** The sanction of `kind` on `userId` in force now, or null. Cheap: one cached read per isolate. */
export async function sanctionOf(env, userId, kind) {
  if (!userId) return null;
  const s = (await activeSanctions(env)).get(userId)?.[kind] || null;
  if (s && s.until != null && s.until <= Date.now()) return null;
  return s;
}

/** True when anyone at all is under `kind`, so a route can skip looking up who is asking. */
export async function anySanction(env, kind) {
  for (const s of (await activeSanctions(env)).values()) if (s[kind]) return true;
  return false;
}

const untilText = (until) => (until ? `until ${new Date(until).toUTCString().replace(/:\d\d GMT$/, ' UTC')}` : 'until further notice');
export function sanctionMessage(kind, s) {
  const why = s?.reason ? ` Reason: ${s.reason}` : '';
  if (kind === 'ban') return `This account is suspended ${untilText(s?.until)}.${why}`;
  if (kind === 'mute') return `You're muted ${untilText(s?.until)}, so you can't post right now.${why}`;
  return `Trading is frozen on your account ${untilText(s?.until)}.${why}`;
}

// Which writes each kind stops (ban stops everything, in requireRealUser).
const MUTED = /^\/api\/(chat|lounge|dms)(\/|$)|^\/api\/u\/[^/]+\/comments$/;
const FROZEN = /^\/api\/trades(\/|$)/;
export function sanctionKindFor(path, method) {
  if (method === 'GET' || method === 'HEAD') return null;
  if (MUTED.test(path)) return 'mute';
  if (FROZEN.test(path)) return 'trade';
  return null;
}
