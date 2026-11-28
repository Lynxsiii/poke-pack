/* Test mode: the site owner's way to play with forced results, for testing and demos, without touching real play.

   Turning it on moves the owner's requests onto a separate test account (a "shadow": users.id starting with tm_, a
   tester, worker/testers.js). It starts as a copy of the owner's profile, cards and level with a pile of test coins, so
   the site looks the same, but everything done there stays there:
   - the owner's real coins, cards, rankings, events and seeds are never touched;
   - as a tester it never shows in rankings, events, the online list, chat, the Discord feed or Live rips;
   - its profile page, its bot flips and its upgrades never show to anyone else;
   - anything that reaches another player (trades, flips and pots against players, pack battles, Rocket, the card game
     against players, friends, DMs, comments) is refused, so forced wins never cost a real player anything;
   - its rolls never use a provably fair seed pair: they come from throwaway seeds and are logged in test_rolls, flagged.

   Only the owner can switch it on: a handle in TEST_MODE_ADMINS (or the Worker var TEST_MODE_ADMINS), and once it has
   been switched on the account is pinned by id, so a later @polar who is somebody else gets nothing.

   Tables are made at runtime (no migration) and only ever added to. */
import { fairStream, newServerSeed } from '../js/fair.js';

export const TEST_MODE_ADMINS = ['polar'];
export const SHADOW_PREFIX = 'tm_';
export const TEST_COINS = 1_000_000;
export const CASINO_MODES = ['fair', 'win', 'lose'];
export const PACK_MODES = ['fair', 'lucky', 'huge'];

/** True for a test account's id. Cheap: no database. */
export const isShadowId = (id) => typeof id === 'string' && id.startsWith(SHADOW_PREFIX);

/** SQL that keeps test accounts out, for a column holding a user id. */
export const notShadow = (column) => ` AND COALESCE(${column}, '') NOT LIKE 'tm\\_%' ESCAPE '\\'`;

const DDL = [
  `CREATE TABLE IF NOT EXISTS test_mode (owner_id TEXT PRIMARY KEY, shadow_id TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0,
    casino TEXT NOT NULL DEFAULT 'fair', packs TEXT NOT NULL DEFAULT 'fair', updated_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS test_rolls (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, owner_id TEXT, game TEXT NOT NULL,
    ref TEXT, rig TEXT NOT NULL, params TEXT, result TEXT, created_at INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS test_rolls_user ON test_rolls (user_id, id)',
];

let ready = false;
export const resetTestModeCache = () => { ready = false; owners = null; };
export async function ensureTestModeSchema(env) {
  if (ready) return;
  await env.DB.batch(DDL.map((sql) => env.DB.prepare(sql)));
  ready = true;
}

// The pinned owners' ids, read once per isolate, so nobody else pays a query per request.
let owners = null;
async function ownerIds(env) {
  if (owners) return owners;
  await ensureTestModeSchema(env);
  const rows = (await env.DB.prepare('SELECT owner_id FROM test_mode').all()).results || [];
  owners = new Set(rows.map((r) => r.owner_id));
  return owners;
}

const adminHandles = (env) => [...TEST_MODE_ADMINS, ...String(env?.TEST_MODE_ADMINS || '').toLowerCase().split(/[\s,]+/).filter(Boolean)];

/** True when this (real) user may use test mode. */
export async function isTestAdmin(env, user) {
  if (!user?.id || isShadowId(user.id) || Number(user.tester) === 1) return false;
  const pinned = await ownerIds(env);
  if (pinned.has(user.id)) return true;
  // A handle on the list, until an account has been pinned: after that only the pinned account gets in.
  return adminHandles(env).includes(String(user.handle || '').toLowerCase()) && !pinned.size;
}

const modeRow = (env, ownerId) => env.DB.prepare('SELECT * FROM test_mode WHERE owner_id = ?').bind(ownerId).first();
const shadowRow = async (env, shadowId) => {
  await ensureTestModeSchema(env);
  return env.DB.prepare('SELECT * FROM test_mode WHERE shadow_id = ?').bind(shadowId).first();
};

// ---- Which requests stay on the real account, and what a test account can't do -------------------------------------
// The switch itself, sign-in, security and recovery always act on the real account.
const REAL_PATHS = /^\/api\/(test-mode(\/|$)|auth\/|me\/security|me\/recovery|me\/terms$)/;

// Anything that reaches another player. Reads stay open; these writes are refused.
const BLOCKED = [
  [/^\/api\/trades(\/|$)/, 'Trades'],
  [/^\/api\/casino\/jackpots(\/|$)/, 'Jackpot'],
  [/^\/api\/battles(\/|$)/, 'Pack battles'],
  [/^\/api\/casino\/beta\/rocket(\/|$)/, 'Rocket'],
  [/^\/api\/casino\/coinflips\/?$/, 'Flips against players'],
  [/^\/api\/casino\/coinflips\/[a-zA-Z0-9-]+\/join$/, 'Flips against players'],
  [/^\/api\/tcg\/(queue|challenge|matches)(\/|$)/, 'Card game matches against players'],
  [/^\/api\/(friends|dms|chat|lounge)(\/|$)/, 'Friends, DMs and chat'],
  [/^\/api\/u\/[^/]+\/comments$/, 'Profile comments'],
];

export function blockedReason(path, method) {
  if (method === 'GET' || method === 'HEAD') return null;
  const hit = BLOCKED.find(([re]) => re.test(path));
  return hit ? `${hit[1]} reach other players, so they're off in test mode.` : null;
}

/**
 * Called by requireUser with the signed-in (real) user. Returns `{ user }`: the test account while test mode is on
 * (with `testOf`, `realHandle` and `testMode` on it), else the real user; or `{ response }` for a refused write.
 */
export async function applyTestMode(env, request, user, json) {
  if (!user?.id || isShadowId(user.id)) return { user };
  const listed = adminHandles(env).includes(String(user.handle || '').toLowerCase());
  if (!listed && !(await ownerIds(env)).has(user.id)) return { user };
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (REAL_PATHS.test(path)) return { user };
  const row = await modeRow(env, user.id).catch(() => null);
  if (!row || !Number(row.enabled)) return { user };
  if (!(await isTestAdmin(env, user))) return { user };
  const shadow = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(row.shadow_id).first();
  if (!shadow) return { user };
  const reason = blockedReason(path, request.method.toUpperCase());
  if (reason) return { response: json({ error: reason, testMode: true }, 403) };
  return { user: { ...shadow, testOf: user.id, realHandle: user.handle, testMode: { casino: row.casino, packs: row.packs } } };
}

// ---- Rolls -----------------------------------------------------------------------------------------------------------
const freshStream = () => fairStream(newServerSeed(), 'test-mode', 0);
const TRIES = { win: 4000, lose: 4000, lucky: 25, huge: 250 };

/**
 * A test account's roll, shaped like worker/fair.js takeRoll: `stream`, `log(...)` (into test_rolls, never fair_rolls),
 * and `choose(compute, score, opts)`. `choose` runs `compute(stream)` once in fair mode; in a forced mode it tries fresh
 * throwaway streams and keeps the best one by `score` (highest for win/lucky/huge, lowest for lose), stopping early at
 * `opts.enough` (win) or `opts.worst` (lose). The chosen stream becomes `stream`, so `stream.used()` still reads right.
 */
export async function testRoll(env, userId) {
  const mode = await shadowRow(env, userId);
  const roll = {
    stream: freshStream(), serverHash: 'test-mode', clientSeed: 'test-mode', nonce: 0, testMode: true, rig: 'fair',
    casinoMode: CASINO_MODES.includes(mode?.casino) ? mode.casino : 'fair',
    packMode: PACK_MODES.includes(mode?.packs) ? mode.packs : 'fair',
  };
  roll.choose = async (compute, score, opts = {}) => {
    const want = opts.kind === 'packs' ? roll.packMode : roll.casinoMode;
    roll.rig = want;
    if (want === 'fair' || typeof score !== 'function') return compute(roll.stream);
    const tries = Math.max(1, Math.round((opts.tries?.[want] ?? TRIES[want]) / Math.max(1, opts.weight || 1)));
    const low = want === 'lose';
    let best = null; let bestScore = 0; let bestStream = null;
    for (let i = 0; i < tries; i += 1) {
      const s = i === 0 ? roll.stream : freshStream();
      const out = await compute(s);
      const v = Number(score(out)) || 0;
      if (best === null || (low ? v < bestScore : v > bestScore)) { best = out; bestScore = v; bestStream = s; }
      if (!low && opts.enough != null && v >= opts.enough) break;
      if (low && opts.worst != null && v <= opts.worst) break;
    }
    roll.stream = bestStream;
    return best;
  };
  roll.log = (game, ref, params, result, now = Date.now(), guard = null) =>
    env.DB.prepare(`INSERT INTO test_rolls (user_id, owner_id, game, ref, rig, params, result, created_at)
      SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ${guard ? `(${guard.sql})` : '1'}`).bind(userId, mode?.owner_id || null, game, ref == null ? null : String(ref),
      roll.rig, params == null ? null : JSON.stringify(params), result == null ? null : JSON.stringify(result), now, ...(guard?.args || []));
  return roll;
}

/** The casino mode of a test account ('fair' for anyone else), for games forced outside one roll (Tall Grass taps). */
export async function casinoModeOf(env, userId) {
  if (!isShadowId(userId)) return 'fair';
  const row = await shadowRow(env, userId).catch(() => null);
  return CASINO_MODES.includes(row?.casino) ? row.casino : 'fair';
}

/** Tall Grass in a forced mode: on win a Voltorb under the tapped tile moves to a tile nobody has opened; on lose the
    first tap finds one. Returns the board to use (the same array when nothing moves). */
export function rigGrassBoard(mode, board, open, tile, tiles) {
  if (mode === 'win' && board.includes(tile)) {
    const free = [];
    for (let t = 0; t < tiles; t += 1) if (t !== tile && !board.includes(t) && !open.includes(t)) free.push(t);
    if (!free.length) return board;
    const to = free[Math.floor(Math.random() * free.length)];
    return board.map((t) => (t === tile ? to : t)).sort((a, b) => a - b);
  }
  if (mode === 'lose' && !board.includes(tile)) {
    const from = board.find((t) => !open.includes(t));
    if (from == null) return board;
    return board.map((t) => (t === from ? tile : t)).sort((a, b) => a - b);
  }
  return board;
}

/** What the cards in a roll are worth, for picking the best pack. */
export const pullsValue = (cards, value) => (cards || []).reduce((sum, c) => sum + (Number(value(c)) || 0), 0);

// ---- The test account -----------------------------------------------------------------------------------------------
// What the test account copies from the real one so it looks the same: how it looks, its age and terms, the beta.
const USER_COPY = ['name', 'color', 'bio', 'title', 'created_at', 'last_played', 'avatar', 'avatar_style', 'banner', 'showcase', 'shown_stats',
  'binder_pages', 'frame', 'binder_look', 'profile_look', 'beta', 'born', 'terms_version', 'terms_at', 'feed_share'];

async function columns(env, table) {
  try {
    return ((await env.DB.prepare(`PRAGMA table_info(${table})`).all()).results || []).map((c) => c.name);
  } catch {
    return [];
  }
}

async function shadowHandle(env, real) {
  const base = `${SHADOW_PREFIX}${String(real.handle || '').slice(0, 13)}`;
  const taken = await env.DB.prepare('SELECT 1 FROM users WHERE handle = ?').bind(base).first();
  if (!taken) return base;
  return `${SHADOW_PREFIX}${Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => (b % 36).toString(36)).join('')}`;
}

/** Make a fresh test account for `real`: a copy of its look, profile, cards and level, with `coins` test coins. */
async function makeShadow(env, real, coins) {
  const id = `${SHADOW_PREFIX}${Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
  const handle = await shadowHandle(env, real);
  const have = new Set(await columns(env, 'users'));
  const copy = USER_COPY.filter((c) => have.has(c));
  const sts = [
    env.DB.prepare(`INSERT INTO users (id, handle, password_hash${have.has('tester') ? ', tester' : ''}${copy.map((c) => `, ${c}`).join('')})
      SELECT ?, ?, '!'${have.has('tester') ? ', 1' : ''}${copy.map((c) => `, ${c}`).join('')} FROM users WHERE id = ?`).bind(id, handle, real.id),
  ];
  const profileCols = (await columns(env, 'profiles')).filter((c) => !['user_id', 'coins', 'granted'].includes(c));
  sts.push(env.DB.prepare(`INSERT INTO profiles (user_id, coins, granted${profileCols.map((c) => `, ${c}`).join('')})
    SELECT ?, ?, ?${profileCols.map((c) => `, ${c}`).join('')} FROM profiles WHERE user_id = ?`).bind(id, coins, coins, real.id));
  for (const table of ['cards', 'player_xp']) {
    const cols = (await columns(env, table)).filter((c) => c !== 'user_id');
    if (!cols.length) continue;
    sts.push(env.DB.prepare(`INSERT INTO ${table} (user_id${cols.map((c) => `, ${c}`).join('')}) SELECT ?${cols.map((c) => `, ${c}`).join('')} FROM ${table} WHERE user_id = ?`)
      .bind(id, real.id));
  }
  // The owner always has the beta (worker/beta.js), so the test account does too.
  if (have.has('beta')) sts.push(env.DB.prepare('UPDATE users SET beta = 1 WHERE id = ?').bind(id));
  await env.DB.batch(sts);
  return id;
}

// ---- The API: GET /api/test-mode, POST /api/test-mode { enabled?, casino?, packs? }, POST /api/test-mode/reset { coins? } --
export async function handleTestMode(path, method, request, env, helpers) {
  const { json, requireRealUser, readJson, wipeAccount } = helpers;
  await ensureTestModeSchema(env);
  const auth = await requireRealUser(request, env);
  if (auth.response) return auth.response;
  const real = auth.user;
  if (!(await isTestAdmin(env, real))) return json({ error: 'Not found.' }, 404);
  const view = async () => {
    const row = await modeRow(env, real.id);
    const coins = row ? (await env.DB.prepare('SELECT coins FROM profiles WHERE user_id = ?').bind(row.shadow_id).first())?.coins : null;
    return { enabled: Boolean(row && Number(row.enabled)), casino: row?.casino || 'fair', packs: row?.packs || 'fair', coins: coins ?? null,
      modes: { casino: CASINO_MODES, packs: PACK_MODES }, defaultCoins: TEST_COINS };
  };
  if (path === '/api/test-mode' && method === 'GET') return json(await view());
  if (method !== 'POST') return json({ error: 'Not found.' }, 404);
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return json({ error: 'Use this site.' }, 403);
  const body = (await readJson(request)) || {};
  const now = Date.now();
  let row = await modeRow(env, real.id);
  const wantCoins = body.coins == null ? TEST_COINS : Math.floor(Number(body.coins));
  if (!Number.isFinite(wantCoins) || wantCoins < 0 || wantCoins > 1_000_000_000) return json({ error: 'Test coins are 0 to 1,000,000,000.' }, 400);
  if (path === '/api/test-mode/reset') {
    // A new test account each time: the old one's rows go, and nothing it left can come back.
    const fresh = await makeShadow(env, real, wantCoins);
    if (row) {
      await env.DB.prepare('UPDATE test_mode SET shadow_id = ?, updated_at = ? WHERE owner_id = ?').bind(fresh, now, real.id).run();
      await wipeAccount(env, row.shadow_id).catch((err) => console.error('test mode wipe', err));
    } else {
      await env.DB.prepare('INSERT INTO test_mode (owner_id, shadow_id, enabled, updated_at) VALUES (?, ?, 0, ?)').bind(real.id, fresh, now).run();
      owners = null;
    }
    return json(await view());
  }
  if (path !== '/api/test-mode') return json({ error: 'Not found.' }, 404);
  if (body.casino != null && !CASINO_MODES.includes(body.casino)) return json({ error: `Casino is one of ${CASINO_MODES.join(', ')}.` }, 400);
  if (body.packs != null && !PACK_MODES.includes(body.packs)) return json({ error: `Packs is one of ${PACK_MODES.join(', ')}.` }, 400);
  if (!row) {
    const shadow = await makeShadow(env, real, wantCoins);
    await env.DB.prepare('INSERT INTO test_mode (owner_id, shadow_id, enabled, updated_at) VALUES (?, ?, 0, ?)').bind(real.id, shadow, now).run();
    owners = null;
    row = await modeRow(env, real.id);
  }
  await env.DB.prepare(`UPDATE test_mode SET enabled = ?, casino = ?, packs = ?, updated_at = ? WHERE owner_id = ?`)
    .bind(body.enabled == null ? Number(row.enabled) : body.enabled ? 1 : 0, body.casino ?? row.casino, body.packs ?? row.packs, now, real.id).run();
  return json(await view());
}

/** What a rolled sealed product (worker/sealed-roll.js) is worth: every pack's pulls, its promos and box cards. */
export const rolledValue = (rolled, value) =>
  pullsValue([...(rolled?.packs || []).flatMap((p) => p.pulls || []), ...(rolled?.promos || []), ...(rolled?.boxCards || [])], value);
