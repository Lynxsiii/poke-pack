/* Price checker and price lock, and rollbacks (admin panel drop 3b). Called from worker/admin.js after the owner check;
   admin.js audits every write.

     GET  /api/admin/price?id=<card>            the card's price now, its last 30 recorded days, the lock if any
     POST /api/admin/price/lock                 { id, coins, reason }  pin the card's price (coins each)
     POST /api/admin/price/unlock               { id }
     GET  /api/admin/locks                      every locked price
     GET  /api/admin/rollback/trade?id=<trade>  what undoing it moves, and whether both players still have it all
     POST /api/admin/rollback/trade             { id, reason }
     GET  /api/admin/rollback/pack?id=<pack log id>
     POST /api/admin/rollback/pack              { id, reason }   take the pack's cards back and refund what it cost

   A rollback is one batch: a guard row (admin_guard, CHECK ok = 1) goes in first and fails the whole batch unless, at
   that instant, everybody still has everything that moves back; then the moves; then the guard row comes out. Each
   trade or pack can be rolled back once (admin_rollbacks primary key). A card locked in a binder refuses, as anywhere. */
import { ALL_SETS, COINS_PER_USD, sellValue } from '../js/catalog.js';
import { PRICE_LOCKS_DDL, forgetLatestPrices } from './prices.js';
import { isBinderLocked, LOCKED_MESSAGE } from './binder-lock.js';

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const DDL = [
  PRICE_LOCKS_DDL,
  `CREATE TABLE IF NOT EXISTS admin_guard (ok INTEGER NOT NULL CHECK (ok = 1))`,
  `CREATE TABLE IF NOT EXISTS admin_rollbacks (kind TEXT NOT NULL, ref TEXT NOT NULL, at INTEGER NOT NULL, by_id TEXT, reason TEXT, PRIMARY KEY (kind, ref))`,
];
let ready = false;
export const resetToolsSchema = () => { ready = false; };
async function ensureToolsSchema(env) {
  if (ready) return;
  await env.DB.batch(DDL.map((sql) => env.DB.prepare(sql)));
  ready = true;
}
const setOfCard = (id) => ALL_SETS.find((s) => id.startsWith(`${s.id}-`))?.id || id.split('-')[0];
const parse = (v, fallback) => { try { return v ? JSON.parse(v) : fallback; } catch { return fallback; } };
const reasonOf = (body) => {
  const r = String(body.reason || '').trim().slice(0, 200);
  if (r.length < 3) fail('Say why (a few words), so the log makes sense later.');
  return r;
};

// ---- Prices ------------------------------------------------------------------------------------------------------
export async function priceCheck(env, request, id, deps) {
  await ensureToolsSchema(env);
  const cardId = String(id || '').trim().toLowerCase();
  const card = cardId ? await deps.findCatalogCard(env, request, cardId).catch(() => null) : null;
  if (!card) fail('No card with that id.', 404);
  const setId = setOfCard(card.id);
  const path = `$.cards."${card.id.replace(/"/g, '')}"`;
  const history = ((await env.DB.prepare(`SELECT day, json_extract(prices, ?) AS market FROM price_days WHERE set_id = ? ORDER BY day DESC LIMIT 30`)
    .bind(path, setId).all().catch(() => null))?.results || []).filter((r) => r.market > 0).map((r) => ({ day: r.day, market: r.market }));
  const lock = await env.DB.prepare('SELECT market, reason, at FROM price_locks WHERE card_id = ?').bind(card.id).first();
  return {
    card: { id: card.id, name: card.name, rarity: card.rarity, number: card.number, set: setId, image: card.image || card.small || '' },
    market: card.market ?? null, sell: sellValue(card), history,
    lock: lock ? { coins: Math.round(lock.market * COINS_PER_USD * 100) / 100, reason: lock.reason || '', at: lock.at } : null,
  };
}

export async function lockPrice(env, request, owner, body, deps) {
  await ensureToolsSchema(env);
  const card = await deps.findCatalogCard(env, request, String(body.id || '').trim().toLowerCase()).catch(() => null);
  if (!card) fail('No card with that id.', 404);
  const coins = Math.round(Number(body.coins) * 100) / 100;
  if (!(coins >= 0.01 && coins <= 1_000_000)) fail('A price is 0.01 to 1,000,000 coins.');
  const reason = reasonOf(body);
  const before = card.market ?? null;
  await env.DB.prepare(`INSERT INTO price_locks (card_id, set_id, market, reason, by_id, at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(card_id) DO UPDATE SET market = excluded.market, reason = excluded.reason, by_id = excluded.by_id, at = excluded.at`)
    .bind(card.id, setOfCard(card.id), coins / COINS_PER_USD, reason, owner.id, Date.now()).run();
  forgetLatestPrices();
  return { id: card.id, name: card.name, coins, before, reason };
}

export async function unlockPrice(env, body) {
  await ensureToolsSchema(env);
  const id = String(body.id || '').trim().toLowerCase();
  const r = await env.DB.prepare('DELETE FROM price_locks WHERE card_id = ?').bind(id).run();
  if (!r?.meta?.changes) fail("That card's price isn't locked.", 404);
  forgetLatestPrices();
  return { id };
}

export async function listLocks(env, request, deps) {
  await ensureToolsSchema(env);
  const rows = (await env.DB.prepare('SELECT card_id, market, reason, at FROM price_locks ORDER BY at DESC LIMIT 200').all()).results || [];
  const out = [];
  for (const r of rows) {
    const card = await deps.findCatalogCard(env, request, r.card_id).catch(() => null);
    out.push({ id: r.card_id, name: card?.name || r.card_id, coins: Math.round(r.market * COINS_PER_USD * 100) / 100, reason: r.reason || '', at: r.at });
  }
  return out;
}

// ---- Rollbacks ---------------------------------------------------------------------------------------------------
/** SQL that is true when `owner` (a bound ?) still has every card in the JSON list (a bound ?), reverses included. */
const hasCards = `NOT EXISTS (SELECT 1 FROM json_each(?) s LEFT JOIN cards c ON c.user_id = ? AND c.card_id = json_extract(s.value, '$.id')
  WHERE c.qty IS NULL OR c.qty < json_extract(s.value, '$.qty') OR c.reverse_qty < json_extract(s.value, '$.rev')
    OR c.qty - c.reverse_qty < json_extract(s.value, '$.qty') - json_extract(s.value, '$.rev'))`;
const hasSlabs = `(SELECT COUNT(*) FROM json_each(?) s JOIN graded_cards g ON g.id = json_extract(s.value, '$.id') AND g.user_id = ?
  AND g.status = 'slabbed' AND g.locked IS NULL) = json_array_length(?)`;
const takeCards = (env, list, owner) => env.DB.prepare(`UPDATE cards SET
    qty = qty - (SELECT json_extract(s.value, '$.qty') FROM json_each(?1) s WHERE json_extract(s.value, '$.id') = cards.card_id),
    reverse_qty = reverse_qty - (SELECT json_extract(s.value, '$.rev') FROM json_each(?1) s WHERE json_extract(s.value, '$.id') = cards.card_id)
  WHERE user_id = ?2 AND card_id IN (SELECT json_extract(value, '$.id') FROM json_each(?1))`).bind(list, owner);
const putCards = (env, list, owner) => env.DB.prepare(`INSERT INTO cards (user_id, card_id, qty, reverse_qty)
  SELECT ?2, json_extract(value, '$.id'), json_extract(value, '$.qty'), json_extract(value, '$.rev') FROM json_each(?1) WHERE true
  ON CONFLICT(user_id, card_id) DO UPDATE SET qty = cards.qty + excluded.qty, reverse_qty = cards.reverse_qty + excluded.reverse_qty`).bind(list, owner);
const dropEmpty = (env, list, owner) => env.DB.prepare(`DELETE FROM cards WHERE user_id = ?2 AND qty <= 0
  AND card_id IN (SELECT json_extract(value, '$.id') FROM json_each(?1))`).bind(list, owner);
const cardList = (raw) => JSON.stringify(parse(raw, []).map((c) => ({ id: String(c.id), qty: Math.trunc(c.qty) || 0, rev: Math.trunc(c.rev ?? (c.reverse ? 1 : 0)) || 0 })).filter((c) => c.qty > 0));
const slabList = (raw) => JSON.stringify(parse(raw, []).map((s) => ({ id: Math.trunc(s.id) })).filter((s) => s.id > 0));

async function runGuarded(env, guardSql, guardBinds, moves, kind, ref, owner, reason) {
  const stmts = [
    env.DB.prepare('INSERT INTO admin_rollbacks (kind, ref, at, by_id, reason) VALUES (?, ?, ?, ?, ?)').bind(kind, ref, Date.now(), owner.id, reason),
    env.DB.prepare(`INSERT INTO admin_guard (ok) SELECT CASE WHEN ${guardSql} THEN 1 ELSE 0 END`).bind(...guardBinds),
    ...moves,
    env.DB.prepare('DELETE FROM admin_guard'),
  ];
  try {
    await env.DB.batch(stmts);
  } catch (err) {
    const msg = String(err?.message || err);
    if (isBinderLocked(err)) fail(`${LOCKED_MESSAGE} It has to come out of the binder first.`, 409);
    if (/UNIQUE|PRIMARY KEY/i.test(msg)) fail('That was already rolled back.', 409);
    if (/CHECK/i.test(msg)) fail("Can't roll it back: something that would move back has been sold, traded, staked or spent since.", 409);
    throw err;
  }
}

async function tradeRow(env, id) {
  const t = await env.DB.prepare(`SELECT t.*, f.handle AS from_handle, o.handle AS to_handle FROM trades t
    LEFT JOIN users f ON f.id = t.from_id LEFT JOIN users o ON o.id = t.to_id WHERE t.id = ?`).bind(String(id || '')).first().catch(() => null);
  if (!t) fail('No trade with that id.', 404);
  if (t.status !== 'accepted') fail('Only an accepted trade can be rolled back.');
  return t;
}

function tradeParts(t) {
  return { giveCards: cardList(t.give_cards), takeCards: cardList(t.take_cards), giveSlabs: slabList(t.give_slabs), takeSlabs: slabList(t.take_slabs) };
}
const tradeGuard = `${hasCards} AND ${hasCards} AND ${hasSlabs} AND ${hasSlabs}
  AND (SELECT ROUND(coins * 100) FROM profiles WHERE user_id = ?) >= ? AND (SELECT ROUND(coins * 100) FROM profiles WHERE user_id = ?) >= ?`;
const tradeGuardBinds = (t, p) => [p.giveCards, t.to_id, p.takeCards, t.from_id, p.giveSlabs, t.to_id, p.giveSlabs, p.takeSlabs, t.from_id, p.takeSlabs,
  t.to_id, Math.max(0, t.give_coins - t.take_coins), t.from_id, Math.max(0, t.take_coins - t.give_coins)];

export async function tradePreview(env, id) {
  await ensureToolsSchema(env);
  const t = await tradeRow(env, id);
  const p = tradeParts(t);
  const done = await env.DB.prepare("SELECT at FROM admin_rollbacks WHERE kind = 'trade' AND ref = ?").bind(t.id).first();
  const ok = await env.DB.prepare(`SELECT CASE WHEN ${tradeGuard} THEN 1 ELSE 0 END AS ok`).bind(...tradeGuardBinds(t, p)).first();
  const names = (raw) => parse(raw, []).map((c) => `${c.qty > 1 ? `${c.qty} x ` : ''}${c.name || c.id}${c.rev ? ' (reverse)' : ''}`);
  const slabNames = (raw) => parse(raw, []).map((s) => `${s.name || s.cardId} PSA ${s.grade}`);
  return {
    id: t.id, from: t.from_handle, to: t.to_handle, at: t.closed_at || t.created_at,
    back: { toFrom: [...names(t.give_cards), ...slabNames(t.give_slabs), ...(t.give_coins ? [`${(t.give_coins / 100).toLocaleString('en-US')} coins`] : [])],
      toTo: [...names(t.take_cards), ...slabNames(t.take_slabs), ...(t.take_coins ? [`${(t.take_coins / 100).toLocaleString('en-US')} coins`] : [])] },
    rolledBack: done?.at || null, possible: !done && ok?.ok === 1,
  };
}

export async function rollbackTrade(env, owner, body) {
  await ensureToolsSchema(env);
  const reason = reasonOf(body);
  const t = await tradeRow(env, body.id);
  const p = tradeParts(t);
  const moves = [
    takeCards(env, p.giveCards, t.to_id), takeCards(env, p.takeCards, t.from_id),
    putCards(env, p.giveCards, t.from_id), putCards(env, p.takeCards, t.to_id),
    dropEmpty(env, p.giveCards, t.to_id), dropEmpty(env, p.takeCards, t.from_id),
    env.DB.prepare(`UPDATE graded_cards SET user_id = CASE WHEN user_id = ?1 THEN ?2 ELSE ?1 END, shown = 0
      WHERE status = 'slabbed' AND locked IS NULL AND ((user_id = ?1 AND id IN (SELECT json_extract(value, '$.id') FROM json_each(?3)))
        OR (user_id = ?2 AND id IN (SELECT json_extract(value, '$.id') FROM json_each(?4))))`).bind(t.to_id, t.from_id, p.giveSlabs, p.takeSlabs),
  ];
  if (t.give_coins || t.take_coins) {
    moves.push(
      env.DB.prepare('UPDATE profiles SET coins = ROUND(coins * 100 + ? - ?) / 100.0 WHERE user_id = ?').bind(t.give_coins, t.take_coins, t.from_id),
      env.DB.prepare('UPDATE profiles SET coins = ROUND(coins * 100 + ? - ?) / 100.0 WHERE user_id = ?').bind(t.take_coins, t.give_coins, t.to_id),
    );
  }
  await runGuarded(env, tradeGuard, tradeGuardBinds(t, p), moves, 'trade', t.id, owner, reason);
  return { id: t.id, from: t.from_handle, to: t.to_handle, reason };
}

async function packRow(env, id) {
  const n = Math.trunc(Number(id));
  if (!(n > 0)) fail('A pack id is a number (from the player page).');
  const row = await env.DB.prepare('SELECT p.*, u.handle FROM pack_log p LEFT JOIN users u ON u.id = p.user_id WHERE p.id = ?').bind(n).first();
  if (!row) fail('No pack with that id.', 404);
  const by = new Map();
  for (const c of parse(row.cards, [])) {
    const e = by.get(c.id) || { id: c.id, qty: 0, rev: 0 };
    e.qty += 1;
    if (c.reverse) e.rev += 1;
    by.set(c.id, e);
  }
  return { row, list: JSON.stringify([...by.values()]), cards: parse(row.cards, []) };
}

export async function packPreview(env, id) {
  await ensureToolsSchema(env);
  const { row, list, cards } = await packRow(env, id);
  const done = await env.DB.prepare("SELECT at FROM admin_rollbacks WHERE kind = 'pack' AND ref = ?").bind(String(row.id)).first();
  const ok = await env.DB.prepare(`SELECT CASE WHEN ${hasCards} THEN 1 ELSE 0 END AS ok`).bind(list, row.user_id).first();
  return { id: row.id, handle: row.handle, set: row.set_id, cost: row.cost, at: row.at, cards: cards.map((c) => c.id), rolledBack: done?.at || null, possible: !done && ok?.ok === 1 };
}

export async function rollbackPack(env, owner, body) {
  await ensureToolsSchema(env);
  const reason = reasonOf(body);
  const { row, list } = await packRow(env, body.id);
  const moves = [
    takeCards(env, list, row.user_id),
    dropEmpty(env, list, row.user_id),
    env.DB.prepare('UPDATE profiles SET coins = ROUND(coins + ?, 2) WHERE user_id = ?').bind(row.cost, row.user_id),
  ];
  await runGuarded(env, hasCards, [list, row.user_id], moves, 'pack', String(row.id), owner, reason);
  return { id: row.id, handle: row.handle, set: row.set_id, refund: row.cost, reason };
}
