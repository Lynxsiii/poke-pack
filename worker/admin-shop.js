/* Pull rate editor and pack sales (admin panel drop 3c). Stored in admin_state as 'shop.odds' and 'shop.sales'; read once
   per isolate (20 seconds) and put on the shared set objects (js/engine.js applyOdds) and the shared sale list
   (js/catalog.js setShopSales), so every rip, box and battle and the page's odds tables and prices agree. The page gets
   the same two through GET /api/site.

     GET  /api/admin/odds?set=<id>        the set's slots: each table's base chances and the override, and today's return
     POST /api/admin/odds/preview         { set, tables: { slotIndex: [[pool, percent], ...] } }  return with those chances
     POST /api/admin/odds                 { set, tables }  save (chances are scaled to add up to 100%)
     POST /api/admin/odds/reset           { set }
     GET  /api/admin/sales
     POST /api/admin/sales                { set: id | '*', pct, from, until }  a pack sale
     POST /api/admin/sales/end            { id }

   Mystery tins are not touched here: their shelves and the 95% cap stay as they are. */
import { PLAYABLE_SETS, setShopSales } from '../js/catalog.js';
import { applyOdds, poolsFrom, ripPack, withRandom } from '../js/engine.js';
import { setBoosts } from '../js/boosts.js';
import { setCardEdits } from '../js/card-edits.js';

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const parse = (v, fallback) => { try { return v ? JSON.parse(v) : fallback; } catch { return fallback; } };

let cache = null;
let cacheAt = 0;
const TTL = 20_000;
export const forgetShop = () => { cache = null; cacheAt = 0; };

/** Loads the odds and sales and puts them in force. Cheap: one read per isolate every 20 seconds. */
export async function shopState(env) {
  const now = Date.now();
  if (cache && now - cacheAt < TTL) return cache;
  let rows = [];
  try {
    rows = (await env.DB.prepare("SELECT key, value FROM admin_state WHERE key IN ('shop.odds', 'shop.sales', 'boosts', 'cards.edits')").all()).results || [];
  } catch { rows = []; }
  const by = Object.fromEntries(rows.map((r) => [r.key, parse(r.value, null)]));
  const odds = by['shop.odds'] && typeof by['shop.odds'] === 'object' ? by['shop.odds'] : {};
  const sales = (Array.isArray(by['shop.sales']) ? by['shop.sales'] : []).filter((s) => !s.until || s.until > now);
  // Boosts (worker/admin-boosts.js) ride along: same table, same 20 seconds.
  const boosts = (Array.isArray(by.boosts) ? by.boosts : []).filter((b) => !b.until || b.until > now);
  applyOdds(PLAYABLE_SETS, odds);
  setShopSales(sales);
  setBoosts(boosts);
  // Card fixes (worker/admin-cards.js): applied to each set's cards as loadSetCards hands them out.
  const cards = by['cards.edits'] && typeof by['cards.edits'] === 'object' ? by['cards.edits'] : {};
  setCardEdits(cards);
  cache = { odds, sales, boosts, cards };
  cacheAt = now;
  return cache;
}

const putState = (env, key, value) => env.DB.prepare(`INSERT INTO admin_state (key, value, at) VALUES (?, ?, ?)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, at = excluded.at`).bind(key, JSON.stringify(value), Date.now()).run();

// ---- Pull rates --------------------------------------------------------------------------------------------------
function liveSet(id) {
  const set = PLAYABLE_SETS.find((s) => s.id === id);
  if (!set || !set.slots?.length) fail('Pick a set that has packs.');
  return set;
}

/* The return per pack as a share of its price, worked out rather than sampled: each table slot is the sum over its pulls of
   chance x the pool's average sell value (weighted like the engine's pick), so the figure doesn't jump about with one lucky
   gold card. Reverse-style pulls (their value depends on which reverse foil comes up) are sampled, 400 at a time. Plain
   slots are the same in both cases and are counted the same way. God packs (rare and set by set) are left out. */
const REVERSE_KEYS = new Set(['reverse', 'pokeball', 'masterball']);
const wOf = (c) => (Number(c.pullWeight) > 0 ? Number(c.pullWeight) : 1);
async function simulate(env, request, set, tables, deps) {
  const catalog = await deps.loadSetCards(env, request, set);
  const cost = await deps.packCost(env, request, set, { list: true });
  const pools = poolsFrom(catalog, set);
  const memo = new Map();
  const poolMean = (list) => {
    if (!list?.length) return 0;
    let w = 0; let v = 0;
    for (const c of list) { const k = wOf(c); w += k; v += k * (Number(deps.sellValue(c)) || 0); }
    return v / w;
  };
  const keyMean = (slot, i, key) => {
    const id = `${i}:${key}`;
    if (memo.has(id)) return memo.get(id);
    let m;
    if (REVERSE_KEYS.has(key) || (slot.pool === 'reverse' && !slot.table)) {
      const one = { ...set, slots: [{ ...slot, count: 1, table: slot.table ? [[key, 1]] : undefined }] };
      let total = 0;
      withRandom(Math.random, () => { for (let n = 0; n < 400; n += 1) total += Number(deps.sellValue(ripPack(one, catalog)[0] || {})) || 0; });
      m = total / 400;
    } else if (slot.pool === 'rare-slot') m = poolMean(pools[key]?.length ? pools[key] : pools.holo);
    else m = poolMean(pools[key]);
    memo.set(id, m);
    return m;
  };
  let avg = 0;
  set.slots.forEach((slot, i) => {
    const count = slot.count || 1;
    const table = tables && i in tables ? tables[i] || slot._table || slot.table : slot.table;
    if (!table) { avg += count * keyMean(slot, i, slot.pool); return; }
    for (const [key, p] of table) if (p > 0) avg += count * p * keyMean(slot, i, key);
  });
  return { cost, avg: Math.round(avg * 100) / 100, returnPct: cost > 0 ? Math.round((avg / cost) * 1000) / 10 : 0 };
}

function cleanTables(set, raw) {
  const out = {};
  for (const [k, rows] of Object.entries(raw || {})) {
    const i = Math.trunc(Number(k));
    const slot = set.slots[i];
    if (!slot?.table || !Array.isArray(rows)) continue;
    const base = slot._table || slot.table;
    const pools = new Set(base.map(([pool]) => pool));
    const list = [];
    for (const row of rows) {
      const pool = String(row?.[0] || '');
      const pct = Number(row?.[1]);
      if (!pools.has(pool)) fail(`Slot ${i + 1} has no "${pool}".`);
      if (!(pct >= 0 && pct <= 100)) fail('Each chance is 0 to 100%.');
      list.push([pool, pct]);
    }
    const sum = list.reduce((a, [, p]) => a + p, 0);
    if (!(sum > 0)) fail(`Slot ${i + 1} needs at least one chance above 0.`);
    const table = list.map(([pool, p]) => [pool, p / sum]);
    const same = table.length === base.length && table.every(([pool, p]) => Math.abs(p - (base.find(([k]) => k === pool)?.[1] ?? -1)) < 1e-5);
    out[i] = same ? null : table;
  }
  return out;
}

export async function oddsView(env, request, setId, deps) {
  await shopState(env);
  const sets = PLAYABLE_SETS.filter((s) => s.slots?.some((x) => x.table)).map((s) => ({ id: s.id, name: s.name, changed: Boolean(cache?.odds?.[s.id]) }));
  if (!setId) return { sets };
  const set = liveSet(setId);
  const slots = set.slots.map((slot, i) => (slot.table ? {
    i, pool: slot.pool, count: slot.count || 1,
    base: (slot._table || slot.table).map(([pool, p]) => [pool, Math.round(p * 1e6) / 1e4]),
    now: slot.table.map(([pool, p]) => [pool, Math.round(p * 1e6) / 1e4]),
    changed: Boolean(slot._table && slot.table !== slot._table),
  } : null)).filter(Boolean);
  const base = {};
  set.slots.forEach((slot, i) => { if (slot._table) base[i] = slot._table; });
  const changed = slots.some((sl) => sl.changed);
  const now = await simulate(env, request, set, null, deps);
  const original = changed ? await simulate(env, request, set, base, deps) : now;
  return { set: { id: set.id, name: set.name }, slots, now, original, sets };
}

export async function oddsPreview(env, request, body, deps) {
  await shopState(env);
  const set = liveSet(body.set);
  return simulate(env, request, set, cleanTables(set, body.tables), deps);
}

export async function saveOdds(env, request, body, deps) {
  const state = await shopState(env);
  const set = liveSet(body.set);
  const tables = cleanTables(set, body.tables);
  if (!Object.keys(tables).length) fail('Nothing to save.');
  const mine = { ...(state.odds[set.id] || {}), ...tables };
  for (const k of Object.keys(mine)) if (!mine[k]) delete mine[k];
  const odds = { ...state.odds };
  if (Object.keys(mine).length) odds[set.id] = mine; else delete odds[set.id];
  await putState(env, 'shop.odds', odds);
  forgetShop();
  await shopState(env);
  return { set: set.id, name: set.name, preview: await simulate(env, request, set, null, deps) };
}

export async function resetOdds(env, body) {
  const state = await shopState(env);
  const set = liveSet(body.set);
  const odds = { ...state.odds };
  delete odds[set.id];
  await putState(env, 'shop.odds', odds);
  forgetShop();
  await shopState(env);
  return { set: set.id, name: set.name };
}

// ---- Pack sales ----------------------------------------------------------------------------------------------------
export async function salesView(env) {
  const row = await env.DB.prepare("SELECT value FROM admin_state WHERE key = 'shop.sales'").first().catch(() => null);
  const now = Date.now();
  const all = parse(row?.value, []) || [];
  const name = (id) => (id === '*' ? 'Every set' : PLAYABLE_SETS.find((s) => s.id === id)?.name || id);
  return {
    sales: all.map((s) => ({ ...s, name: name(s.set), state: s.until && s.until <= now ? 'ended' : s.from && now < s.from ? 'scheduled' : 'on' })).reverse(),
    sets: PLAYABLE_SETS.filter((s) => s.wrappers?.length).map((s) => ({ id: s.id, name: s.name })),
  };
}

export async function addSale(env, body) {
  const set = body.set === '*' ? '*' : PLAYABLE_SETS.find((s) => s.id === body.set)?.id || fail('Pick a set, or every set.');
  const pct = Math.trunc(Number(body.pct));
  if (!(pct >= 5 && pct <= 90)) fail('A sale is 5% to 90% off.');
  const from = body.from ? Number(body.from) : null;
  const until = body.until ? Number(body.until) : null;
  if (!until) fail('Pick when the sale ends.');
  if (until <= Date.now()) fail('The end has to be in the future.');
  if (from && from >= until) fail('The end has to be after the start.');
  const row = await env.DB.prepare("SELECT value FROM admin_state WHERE key = 'shop.sales'").first().catch(() => null);
  const list = (parse(row?.value, []) || []).filter((s) => !s.until || s.until > Date.now() - 30 * 86_400_000).slice(-40);
  const sale = { id: Date.now().toString(36), set, what: 'packs', pct, from, until };
  list.push(sale);
  await putState(env, 'shop.sales', list);
  forgetShop();
  await shopState(env);
  return sale;
}

export async function endSale(env, body) {
  const row = await env.DB.prepare("SELECT value FROM admin_state WHERE key = 'shop.sales'").first().catch(() => null);
  const list = parse(row?.value, []) || [];
  const sale = list.find((s) => s.id === body.id) || fail('No such sale.', 404);
  sale.until = Math.min(sale.until || Infinity, Date.now());
  await putState(env, 'shop.sales', list);
  forgetShop();
  await shopState(env);
  return sale;
}
