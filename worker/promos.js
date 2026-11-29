/* Promo codes: the owner makes a code, a player types it at poke-pack.rip/redeem and gets what it holds.

   A promo is one prize (coins, XP, cards, packs, sealed products, sleeves and coins, binder editions, the beta) with its
   own switch, start and end, and one or many codes:
   - shared:  one code anyone can type (typed by the owner or random), optionally capped at max_uses in total
              ("one time" is a shared code capped at 1);
   - unique:  many random codes made at once, each good for one redemption (for handing out one by one).
   Every account gets a promo once, whichever of its codes it types, so a pile of unique codes can't be farmed by one player.

   Redeeming (POST /api/redeem { code }) is one D1 batch: the redemption row lands only while the promo is on, inside its
   window, the code has uses left and this account hasn't had it; the use count and every grant are chained on that row
   existing, so a double tap, a retry or two tabs pay once. Packs are opened after the batch (worker/index.js openPacks at
   cost 0, so they never count toward events) from the player's own roll, the same way a bought pack is.

   Test mode (worker/test-mode.js): the owner's test account redeems for real on itself, but never spends a use, so a
   test never eats a one-time code. Its rows are flagged `test` in the log.

   Wrong guesses are limited: 8 failed codes per account and 30 per address in 15 minutes (auth_throttle, worker/security.js).
   Only the owner reaches the /api/admin/promos routes (worker/admin.js). Tables are made at runtime and only added to. */
import { PLAYABLE_SETS } from '../js/catalog.js';
import { editionById } from '../js/binder-looks.js';
import { gearItem, GEAR_KINDS } from '../js/gear.js';
import { blocked, hit, sha256 } from './security.js';
import { ensureGearSchema, loadGearCatalog } from './gear.js';
import { ensureOrdersSchema } from './orders.js';
import { ensureBinderLookSchema } from './binder-look.js';
import { ensureQuestSchema } from './stats.js';
import { ensureBetaSchema } from './beta.js';
import { resolveSealedOffer } from './sealed-roll.js';
import { takeRoll } from './fair.js';
import { isShadowId, pullsValue } from './test-mode.js';

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const whole = (v) => Math.max(0, Math.floor(Number(v) || 0));

export const PROMO_LIMITS = {
  coins: 10_000_000, xp: 1_000_000, cardQty: 100, cardKinds: 30, packs: 36, packKinds: 6,
  sealedQty: 20, sealedKinds: 10, gearQty: 10, gearKinds: 10, bulk: 500, maxUses: 1_000_000,
};
const FAILS_USER = [8, 15 * 60 * 1000];
const FAILS_IP = [30, 15 * 60 * 1000];

const DDL = [
  `CREATE TABLE IF NOT EXISTS promos (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, rewards TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1, starts_at INTEGER, ends_at INTEGER, max_uses INTEGER, uses INTEGER NOT NULL DEFAULT 0,
    created_by TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS promo_codes (code TEXT PRIMARY KEY, promo_id TEXT NOT NULL, uses INTEGER NOT NULL DEFAULT 0,
    max_uses INTEGER, disabled INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS promo_codes_promo ON promo_codes (promo_id)',
  `CREATE TABLE IF NOT EXISTS promo_redemptions (id TEXT PRIMARY KEY, promo_id TEXT NOT NULL, code TEXT NOT NULL, user_id TEXT NOT NULL,
    at INTEGER NOT NULL, test INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'done', result TEXT, UNIQUE (promo_id, user_id))`,
  'CREATE INDEX IF NOT EXISTS promo_redemptions_at ON promo_redemptions (at)',
  'CREATE INDEX IF NOT EXISTS promo_redemptions_user ON promo_redemptions (user_id)',
];
let ready = false;
export const resetPromoSchemaCache = () => { ready = false; };
export async function ensurePromoSchema(env) {
  if (ready) return;
  await env.DB.batch(DDL.map((sql) => env.DB.prepare(sql)));
  ready = true;
}

// ---- Codes ---------------------------------------------------------------------------------------------------------
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const cleanPromoCode = (raw) => String(raw || '').toUpperCase().replace(/[\s_]+/g, '-').replace(/[^A-Z0-9-]/g, '').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 32);
function randomCode(prefix = '', length = 8) {
  const draw = new Uint32Array(length);
  crypto.getRandomValues(draw);
  const body = [...draw].map((n) => CODE_CHARS[n % CODE_CHARS.length]).join('');
  return prefix ? `${prefix}-${body}` : body;
}
const newId = () => [...crypto.getRandomValues(new Uint8Array(9))].map((b) => b.toString(16).padStart(2, '0')).join('');

// ---- Rewards -------------------------------------------------------------------------------------------------------
/**
 * The owner's prize, checked against the catalogue: unknown cards, sets, products, gear or editions are refused, so a
 * typo can't make a code that pays nothing (or something that doesn't exist). Returns the clean prize with names.
 */
export async function cleanRewards(env, request, raw, deps) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  const coins = Math.round((Number(r.coins) || 0) * 100) / 100;
  if (coins < 0 || coins > PROMO_LIMITS.coins) fail(`Coins are 0 to ${PROMO_LIMITS.coins.toLocaleString('en-US')}.`);
  if (coins) out.coins = coins;
  const xp = whole(r.xp);
  if (xp > PROMO_LIMITS.xp) fail(`XP is 0 to ${PROMO_LIMITS.xp.toLocaleString('en-US')}.`);
  if (xp) out.xp = xp;

  const cards = Array.isArray(r.cards) ? r.cards : [];
  if (cards.length > PROMO_LIMITS.cardKinds) fail(`Up to ${PROMO_LIMITS.cardKinds} different cards.`);
  for (const c of cards) {
    const id = String(c?.id || '').trim().toLowerCase();
    const qty = whole(c?.qty ?? 1);
    if (!id) continue;
    if (qty < 1 || qty > PROMO_LIMITS.cardQty) fail(`1 to ${PROMO_LIMITS.cardQty} of each card.`);
    const card = await deps.findCatalogCard(env, request, id).catch(() => null);
    if (!card) fail(`No card with the id ${id}.`);
    (out.cards ||= []).push({ id: card.id, qty, reverse: Boolean(c.reverse), name: card.name, rarity: card.rarity });
  }

  const packs = Array.isArray(r.packs) ? r.packs : [];
  if (packs.length > PROMO_LIMITS.packKinds) fail(`Up to ${PROMO_LIMITS.packKinds} kinds of pack.`);
  for (const p of packs) {
    const set = PLAYABLE_SETS.find((s) => s.id === String(p?.set || ''));
    const qty = whole(p?.qty ?? 1);
    if (!p?.set) continue;
    if (!set) fail(`No live set with the id ${p.set}.`);
    if (qty < 1 || qty > PROMO_LIMITS.packs) fail(`1 to ${PROMO_LIMITS.packs} packs of a set.`);
    (out.packs ||= []).push({ set: set.id, qty, name: set.name });
  }

  const sealed = Array.isArray(r.sealed) ? r.sealed : [];
  if (sealed.length > PROMO_LIMITS.sealedKinds) fail(`Up to ${PROMO_LIMITS.sealedKinds} sealed products.`);
  for (const s of sealed) {
    if (!s?.set || !s?.product) continue;
    const qty = whole(s.qty ?? 1);
    if (qty < 1 || qty > PROMO_LIMITS.sealedQty) fail(`1 to ${PROMO_LIMITS.sealedQty} of each product.`);
    let found;
    try { found = await resolveSealedOffer(env, request, s.set, s.product, deps); } catch (err) { fail(`${s.set} ${s.product}: ${err.message}`); }
    (out.sealed ||= []).push({ set: found.live.id, product: found.offer.id, qty, name: `${found.live.name} ${found.offer.name}` });
  }

  const gear = Array.isArray(r.gear) ? r.gear : [];
  if (gear.length > PROMO_LIMITS.gearKinds) fail(`Up to ${PROMO_LIMITS.gearKinds} sleeves and coins.`);
  if (gear.length) {
    const catalog = await loadGearCatalog(env, request);
    for (const g of gear) {
      if (!g?.id) continue;
      const kind = GEAR_KINDS.includes(g.kind) ? g.kind : fail('Gear is a sleeve or a coin.');
      const item = gearItem(catalog, kind, g.id);
      if (!item || item.house) fail(`No ${kind} with the id ${g.id}.`);
      const qty = whole(g.qty ?? 1);
      if (qty < 1 || qty > PROMO_LIMITS.gearQty) fail(`1 to ${PROMO_LIMITS.gearQty} of each sleeve or coin.`);
      (out.gear ||= []).push({ kind, id: item.id, qty, name: item.name });
    }
  }

  const editions = Array.isArray(r.editions) ? r.editions : [];
  for (const e of editions) {
    const ed = editionById(e?.id ?? e);
    if (!ed) fail(`No binder edition ${e?.id ?? e}.`);
    if (!(out.editions ||= []).some((x) => x.id === ed.id)) out.editions.push({ id: ed.id, name: ed.name });
  }
  if (r.beta) out.beta = true;
  if (!Object.keys(out).length) fail('Give the code something.');
  return out;
}

/** One line of what a prize holds, for lists. */
export function rewardSummary(rw = {}) {
  const parts = [];
  if (rw.coins) parts.push(`${Number(rw.coins).toLocaleString('en-US')} coins`);
  if (rw.xp) parts.push(`${Number(rw.xp).toLocaleString('en-US')} XP`);
  for (const p of rw.packs || []) parts.push(`${p.qty} ${p.name} pack${p.qty === 1 ? '' : 's'}`);
  for (const s of rw.sealed || []) parts.push(`${s.qty > 1 ? `${s.qty} x ` : ''}${s.name}`);
  for (const c of rw.cards || []) parts.push(`${c.qty > 1 ? `${c.qty} x ` : ''}${c.name}${c.reverse ? ' (reverse)' : ''}`);
  for (const g of rw.gear || []) parts.push(`${g.qty > 1 ? `${g.qty} x ` : ''}${g.name}`);
  for (const e of rw.editions || []) parts.push(`${e.name} binder edition`);
  if (rw.beta) parts.push('beta access');
  return parts.join(', ');
}

// ---- Owner side (called from worker/admin.js, which has already checked the owner) -----------------------------------
const promoView = (row, extra = {}) => ({
  id: row.id, name: row.name, kind: row.kind, rewards: JSON.parse(row.rewards || '{}'), enabled: Boolean(row.enabled),
  startsAt: row.starts_at ?? null, endsAt: row.ends_at ?? null, maxUses: row.max_uses ?? null, uses: row.uses,
  createdAt: row.created_at, updatedAt: row.updated_at, ...extra,
});
function promoState(p, now = Date.now()) {
  if (!p.enabled) return 'off';
  if (p.startsAt && now < p.startsAt) return 'scheduled';
  if (p.endsAt && now >= p.endsAt) return 'ended';
  if (p.kind === 'shared' && p.maxUses != null && p.uses >= p.maxUses) return 'used up';
  return 'live';
}

export async function listPromos(env) {
  await ensurePromoSchema(env);
  const rows = (await env.DB.prepare("SELECT * FROM promos WHERE kind != 'mail' ORDER BY created_at DESC LIMIT 300").all()).results || [];
  const codes = (await env.DB.prepare(`SELECT promo_id, COUNT(*) AS n, SUM(CASE WHEN uses >= COALESCE(max_uses, 1e18) THEN 1 ELSE 0 END) AS spent,
    MIN(code) AS first FROM promo_codes GROUP BY promo_id`).all()).results || [];
  const byPromo = new Map(codes.map((c) => [c.promo_id, c]));
  return rows.map((row) => {
    const c = byPromo.get(row.id) || {};
    const p = promoView(row, { codes: c.n || 0, spentCodes: c.spent || 0, code: row.kind === 'shared' ? c.first || null : null });
    return { ...p, state: promoState(p), summary: rewardSummary(p.rewards) };
  });
}

const readTime = (v, label) => {
  if (v == null || v === '') return null;
  const t = typeof v === 'number' ? v : Date.parse(v);
  if (!Number.isFinite(t) || t < 0) fail(`${label} isn't a date.`);
  return Math.round(t);
};

export async function createPromo(env, request, user, body, deps, { mail = false } = {}) {
  await ensurePromoSchema(env);
  const name = String(body.name || '').trim().slice(0, 60);
  if (name.length < 2) fail('Name the promo (who or where it is for).');
  const kind = body.kind === 'unique' ? 'unique' : 'shared';
  if (mail) body = { ...body, code: '', prefix: 'GIFT', maxUses: null };
  const rewards = await cleanRewards(env, request, body.rewards, deps);
  const startsAt = readTime(body.startsAt, 'Start');
  const endsAt = readTime(body.endsAt, 'End');
  if (startsAt && endsAt && endsAt <= startsAt) fail('The end has to be after the start.');
  const now = Date.now();
  const id = newId();
  let maxUses = null;
  let codes = [];
  if (kind === 'shared') {
    if (body.maxUses != null && body.maxUses !== '') {
      maxUses = whole(body.maxUses);
      if (maxUses < 1 || maxUses > PROMO_LIMITS.maxUses) fail('Max uses is 1 or more (leave it empty for no limit).');
    }
    const typed = cleanPromoCode(body.code);
    if (body.code && typed.length < 3) fail('A typed code needs 3 to 32 letters or numbers.');
    codes = [typed || randomCode(cleanPromoCode(body.prefix).slice(0, 10), 8)];
  } else {
    const count = whole(body.count);
    if (count < 1 || count > PROMO_LIMITS.bulk) fail(`Make 1 to ${PROMO_LIMITS.bulk} codes at once.`);
    const prefix = cleanPromoCode(body.prefix).slice(0, 10);
    const seen = new Set();
    while (seen.size < count) seen.add(randomCode(prefix, 10));
    codes = [...seen];
  }
  if (kind === 'shared') {
    const taken = await env.DB.prepare('SELECT 1 FROM promo_codes WHERE code = ?').bind(codes[0]).first();
    if (taken) fail('That code is already in use. Pick another.', 409);
  }
  const stmts = [
    env.DB.prepare(`INSERT INTO promos (id, name, kind, rewards, enabled, starts_at, ends_at, max_uses, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, name, mail ? 'mail' : kind, JSON.stringify(rewards), body.enabled === false ? 0 : 1,
      startsAt, endsAt, maxUses, user.id, now, now),
  ];
  for (const code of codes) {
    stmts.push(env.DB.prepare('INSERT OR IGNORE INTO promo_codes (code, promo_id, max_uses, created_at) VALUES (?, ?, ?, ?)')
      .bind(code, id, kind === 'unique' ? 1 : maxUses, now));
  }
  for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));
  const made = ((await env.DB.prepare('SELECT code FROM promo_codes WHERE promo_id = ? ORDER BY code').bind(id).all()).results || []).map((r) => r.code);
  return { id, name, kind, rewards, codes: made, summary: rewardSummary(rewards) };
}

export async function updatePromo(env, id, body) {
  await ensurePromoSchema(env);
  const row = await env.DB.prepare('SELECT * FROM promos WHERE id = ?').bind(id).first();
  if (!row) fail('No such promo.', 404);
  const next = {
    name: body.name != null ? String(body.name).trim().slice(0, 60) || row.name : row.name,
    enabled: body.enabled != null ? (body.enabled ? 1 : 0) : row.enabled,
    starts_at: 'startsAt' in body ? readTime(body.startsAt, 'Start') : row.starts_at,
    ends_at: 'endsAt' in body ? readTime(body.endsAt, 'End') : row.ends_at,
    max_uses: row.max_uses,
  };
  if ('maxUses' in body && row.kind === 'shared') {
    next.max_uses = body.maxUses == null || body.maxUses === '' ? null : whole(body.maxUses);
    if (next.max_uses != null && next.max_uses < 1) fail('Max uses is 1 or more (leave it empty for no limit).');
  }
  if (next.starts_at && next.ends_at && next.ends_at <= next.starts_at) fail('The end has to be after the start.');
  await env.DB.batch([
    env.DB.prepare('UPDATE promos SET name = ?, enabled = ?, starts_at = ?, ends_at = ?, max_uses = ?, updated_at = ? WHERE id = ?')
      .bind(next.name, next.enabled, next.starts_at, next.ends_at, next.max_uses, Date.now(), id),
    ...(row.kind === 'shared' ? [env.DB.prepare('UPDATE promo_codes SET max_uses = ? WHERE promo_id = ?').bind(next.max_uses, id)] : []),
  ]);
  return { before: promoView(row), after: { ...next } };
}

export async function setCodeDisabled(env, code, off) {
  await ensurePromoSchema(env);
  const r = await env.DB.prepare('UPDATE promo_codes SET disabled = ? WHERE code = ?').bind(off ? 1 : 0, cleanPromoCode(code)).run();
  if (!r?.meta?.changes) fail('No such code.', 404);
}

/** One promo with its codes, its redemption log and how its players stuck around. */
export async function promoDetail(env, id) {
  await ensurePromoSchema(env);
  const row = await env.DB.prepare('SELECT * FROM promos WHERE id = ?').bind(id).first();
  if (!row) fail('No such promo.', 404);
  const codes = (await env.DB.prepare('SELECT code, uses, max_uses, disabled FROM promo_codes WHERE promo_id = ? ORDER BY code LIMIT 1000').bind(id).all()).results || [];
  const log = (await env.DB.prepare(`SELECT r.id, r.code, r.at, r.test, r.status, u.handle, u.created_at AS joined, u.last_played
    FROM promo_redemptions r LEFT JOIN users u ON u.id = r.user_id WHERE r.promo_id = ? ORDER BY r.at DESC LIMIT 500`).bind(id).all()).results || [];
  const real = log.filter((r) => !r.test);
  const DAY = 86400000;
  const stats = {
    redeemed: real.length,
    newPlayers: real.filter((r) => r.joined && r.at - r.joined < DAY).length,
    cameBack: real.filter((r) => r.last_played && r.last_played - r.at >= DAY).length,
    activeWeek: real.filter((r) => r.last_played && Date.now() - r.last_played < 7 * DAY).length,
  };
  const p = promoView(row);
  return {
    promo: { ...p, state: promoState(p), summary: rewardSummary(p.rewards) },
    codes: codes.map((c) => ({ code: c.code, uses: c.uses, maxUses: c.max_uses, off: Boolean(c.disabled) })),
    log: log.map((r) => ({ id: r.id, code: r.code, at: r.at, test: Boolean(r.test), status: r.status, handle: r.handle || null })),
    stats,
  };
}

export async function recentRedemptions(env, limit = 100) {
  await ensurePromoSchema(env);
  const rows = (await env.DB.prepare(`SELECT r.code, r.at, r.test, r.status, u.handle, p.name FROM promo_redemptions r
    LEFT JOIN users u ON u.id = r.user_id LEFT JOIN promos p ON p.id = r.promo_id ORDER BY r.at DESC LIMIT ?`).bind(limit).all()).results || [];
  return rows.map((r) => ({ code: r.code, at: r.at, test: Boolean(r.test), status: r.status, handle: r.handle || null, promo: r.name || '' }));
}

// ---- Player side -----------------------------------------------------------------------------------------------------
async function ipKey(request) {
  const ip = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() || 'local';
  return `promo:ip:${(await sha256(`promo|${ip}`)).slice(0, 24)}`;
}

/**
 * POST /api/redeem { code }. deps: { json, requireUser, readJson, openPacks, loadSetCards, findCatalogCard,
 * loadSealed, loadProducts, loadSave, ripPack, withRandom, sellValue, ensureSecuritySchema }.
 */
export async function handleRedeem(request, env, deps) {
  const { json } = deps;
  if (request.method !== 'POST') return json({ error: 'Not found.' }, 404);
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return json({ error: 'Redeem codes on poke-pack.rip.' }, 403);
  const auth = await deps.requireUser(request, env);
  if (auth.response) return auth.response;
  const user = auth.user;
  const body = (await deps.readJson(request)) || {};
  await ensurePromoSchema(env);
  await deps.ensureSecuritySchema(env);
  const test = isShadowId(user.id);
  const userKey = `promo:u:${test ? user.testOf || user.id : user.id}`;
  const addrKey = await ipKey(request);
  if ((await blocked(env, userKey, ...FAILS_USER)) || (await blocked(env, addrKey, ...FAILS_IP))) {
    return json({ error: 'Too many wrong codes. Try again in 15 minutes.' }, 429);
  }
  const miss = async (message, status = 400) => {
    await hit(env, userKey, ...FAILS_USER);
    await hit(env, addrKey, ...FAILS_IP);
    return json({ error: message }, status);
  };
  const code = cleanPromoCode(body.code);
  if (code.length < 3) return json({ error: 'Type the code.' }, 400);
  return redeemCode(request, env, deps, user, code, { miss });
}

/**
 * Pays a code to `user` (the test account while test mode is on). The engine behind /api/redeem and the gift on a
 * message from the owner (worker/admin-mail.js, `mail: true`): a gift's code is kind 'mail', never typed, so the
 * redeem page refuses it and a message only pays its own gift.
 */
export async function redeemCode(request, env, deps, user, code, { miss = null, mail = false } = {}) {
  const { json } = deps;
  await ensurePromoSchema(env);
  const test = isShadowId(user.id);
  miss ||= async (message, status = 400) => json({ error: message }, status);
  const row = await env.DB.prepare(`SELECT c.code, c.uses AS code_uses, c.max_uses AS code_max, c.disabled, p.* FROM promo_codes c
    JOIN promos p ON p.id = c.promo_id WHERE c.code = ?`).bind(code).first();
  if (!row || row.disabled || (row.kind === 'mail') !== mail) return miss("That code doesn't work.");
  const now = Date.now();
  if (!row.enabled) return miss("That code isn't on right now.");
  if (row.starts_at && now < row.starts_at) return miss("That code isn't live yet.");
  if (row.ends_at && now >= row.ends_at) return miss('That code has expired.');
  const had = await env.DB.prepare('SELECT 1 FROM promo_redemptions WHERE promo_id = ? AND user_id = ?').bind(row.id, user.id).first();
  if (had) return json({ error: "You've already redeemed this one." }, 409);
  if (!test && row.code_max != null && row.code_uses >= row.code_max) return json({ error: 'That code has been used up.' }, 410);

  const rewards = JSON.parse(row.rewards || '{}');
  const rid = newId();
  const mine = `EXISTS (SELECT 1 FROM promo_redemptions WHERE id = '${rid}')`; // rid is hex from newId(): safe inline
  const stmts = [
    env.DB.prepare(`INSERT OR IGNORE INTO promo_redemptions (id, promo_id, code, user_id, at, test, status)
      SELECT ?1, ?2, ?3, ?4, ?5, ?6, 'done' WHERE EXISTS (SELECT 1 FROM promo_codes c JOIN promos p ON p.id = c.promo_id
        WHERE c.code = ?3 AND c.disabled = 0 AND p.enabled = 1 AND (p.starts_at IS NULL OR p.starts_at <= ?5)
        AND (p.ends_at IS NULL OR p.ends_at > ?5) AND (?6 = 1 OR c.max_uses IS NULL OR c.uses < c.max_uses))`)
      .bind(rid, row.id, code, user.id, now, test ? 1 : 0),
  ];
  if (!test) {
    stmts.push(
      env.DB.prepare(`UPDATE promo_codes SET uses = uses + 1 WHERE code = ? AND ${mine}`).bind(code),
      env.DB.prepare(`UPDATE promos SET uses = uses + 1 WHERE id = ? AND ${mine}`).bind(row.id),
    );
  }
  if (rewards.coins) {
    stmts.push(env.DB.prepare(`UPDATE profiles SET coins = ROUND(coins + ?1, 2), granted = granted + ?1 WHERE user_id = ?2 AND ${mine}`)
      .bind(Number(rewards.coins), user.id));
  }
  if (rewards.xp) {
    await ensureQuestSchema(env);
    stmts.push(env.DB.prepare(`INSERT INTO player_stats (user_id, key, value) SELECT ?, 'xpGift', ? WHERE ${mine}
      ON CONFLICT(user_id, key) DO UPDATE SET value = value + excluded.value`).bind(user.id, whole(rewards.xp)));
  }
  for (const c of rewards.cards || []) {
    const n = whole(c.qty) || 1;
    stmts.push(env.DB.prepare(`INSERT INTO cards (user_id, card_id, qty, reverse_qty) SELECT ?, ?, ?, ? WHERE ${mine}
      ON CONFLICT(user_id, card_id) DO UPDATE SET qty = cards.qty + excluded.qty, reverse_qty = cards.reverse_qty + excluded.reverse_qty`)
      .bind(user.id, c.id, n, c.reverse ? n : 0));
  }
  if (rewards.sealed?.length) {
    await ensureOrdersSchema(env);
    for (const s of rewards.sealed) {
      stmts.push(env.DB.prepare(`INSERT INTO sealed_vault (user_id, set_id, product_id, qty, first_at, last_at) SELECT ?, ?, ?, ?, ?, ? WHERE ${mine}
        ON CONFLICT(user_id, set_id, product_id) DO UPDATE SET qty = sealed_vault.qty + excluded.qty, last_at = excluded.last_at`)
        .bind(user.id, s.set, s.product, whole(s.qty) || 1, now, now));
    }
  }
  if (rewards.gear?.length) {
    await ensureGearSchema(env);
    for (const g of rewards.gear) {
      stmts.push(env.DB.prepare(`INSERT INTO user_gear (user_id, kind, item_id, qty, first_at, last_at) SELECT ?, ?, ?, ?, ?, ? WHERE ${mine}
        ON CONFLICT(user_id, kind, item_id) DO UPDATE SET qty = user_gear.qty + excluded.qty, last_at = excluded.last_at`)
        .bind(user.id, g.kind, g.id, whole(g.qty) || 1, now, now));
    }
  }
  if (rewards.editions?.length) {
    await ensureBinderLookSchema(env);
    for (const e of rewards.editions) {
      stmts.push(env.DB.prepare(`INSERT OR IGNORE INTO binder_editions (user_id, edition_id, created_at) SELECT ?, ?, ? WHERE ${mine}`).bind(user.id, e.id, now));
    }
  }
  if (rewards.beta) {
    await ensureBetaSchema(env);
    stmts.push(
      env.DB.prepare(`INSERT OR IGNORE INTO beta_members (user_id, code, joined_at) SELECT ?, ?, ? WHERE ${mine}`).bind(user.id, `PROMO:${code}`, now),
      env.DB.prepare(`UPDATE users SET beta = 1 WHERE id = ? AND ${mine}`).bind(user.id),
    );
  }
  const res = await env.DB.batch(stmts);
  if (!res[0]?.meta?.changes) {
    const again = await env.DB.prepare('SELECT 1 FROM promo_redemptions WHERE promo_id = ? AND user_id = ?').bind(row.id, user.id).first();
    if (again) return json({ error: "You've already redeemed this one." }, 409);
    return json({ error: 'That code has been used up.' }, 410);
  }

  // Packs: opened now from the player's own roll, free, so they land like any rip (pack log, quests, history).
  const opened = [];
  let packsFailed = false;
  for (const group of rewards.packs || []) {
    try {
      const live = PLAYABLE_SETS.find((s) => s.id === group.set);
      if (!live || !live.wrappers?.length) throw new Error('set gone');
      const catalog = await deps.loadSetCards(env, request, live);
      const packs = [];
      const logs = [];
      for (let i = 0; i < (whole(group.qty) || 1); i += 1) {
        const fair = await takeRoll(env, user.id);
        const wrapper = live.wrappers[Math.floor(Math.random() * live.wrappers.length)] || live.wrappers[0]; // the art only
        const pulls = await fair.choose((s) => deps.withRandom(s.unit, () => deps.ripPack(live, catalog)), (cards) => pullsValue(cards, deps.sellValue), { kind: 'packs' });
        logs.push(fair.log('packs', null, { setId: live.id, product: 'promo' }, { draws: fair.stream.used(), cards: pulls.map((c) => c.id) }));
        packs.push({ wrapper, pulls });
      }
      const done = await deps.openPacks(env, user.id, live, packs, 0, [], [], { extraStmts: logs });
      if (done.response) throw new Error('open failed');
      for (const pack of done.packs) opened.push({ setId: live.id, wrapperId: pack.wrapper.id, cards: pack.cards });
    } catch (err) {
      console.error('promo packs', err);
      packsFailed = true;
    }
  }
  if (packsFailed) await env.DB.prepare("UPDATE promo_redemptions SET status = 'packs_failed' WHERE id = ?").bind(rid).run();
  await env.DB.prepare('UPDATE promo_redemptions SET result = ? WHERE id = ?')
    .bind(JSON.stringify({ packs: opened.map((p) => ({ setId: p.setId, cards: p.cards.map((c) => c.id) })) }), rid).run();
  const save = await deps.loadSave(env, user.id);
  return json({ ok: true, promo: row.name, rewards, summary: rewardSummary(rewards), packs: opened, packsFailed, save });
}
