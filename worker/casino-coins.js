import { JACKPOT_COINS_DDL, UPGRADER_COINS_COLUMNS, UPGRADER_COINS_DDL } from './casino-ddl.js';
import { money } from '../js/catalog.js';

/* Coins as a stake (coins-v1, migrations 0047 and 0048): a Jackpot entry or an Upgrader stake may hold coins beside, or
   instead of, cards and slabs. Coins count at face value (whole cents) in the same value the odds already use, so a
   coin seat in a pot has exactly the share its coins buy, and an upgrade's odds are the usual formula. The triggers move
   the coins (profiles.coins) in the same transaction as the row; this file adds the columns and triggers lazily (nobody
   can run remote migrations) and reads the request's coins. Upgrader rule (Noah): coins can cover at most a quarter of the
   target's worth (UPGRADER_RULES.maxCoinShare). */

const error = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

export async function addCoinColumns(env, columns) {
  const have = new Map();
  for (const [table, column, sql] of columns) {
    if (!have.has(table)) {
      const info = await env.DB.prepare(`PRAGMA table_info(${table})`).all();
      have.set(table, new Set((info.results || []).map(row => row.name)));
    }
    if (have.get(table).has(column)) continue;
    try { await env.DB.prepare(sql).run(); }
    catch (err) { if (!/duplicate column/i.test(String(err?.message || err))) throw err; } // another isolate got there first
  }
}

const COIN_CODE = /\.coins\b|SUM\(coins\)/; // real SQL, never a comment
const triggerNames = ddl => ddl.map(sql => sql.match(/^CREATE TRIGGER (?:IF NOT EXISTS )?(\w+)/)?.[1]).filter(Boolean);
async function triggersCurrent(env, ddl) {
  const names = triggerNames(ddl);
  const rows = (await env.DB.prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND name IN (${names.map(() => '?').join(',')})`)
    .bind(...names).all()).results || [];
  return names.every(name => COIN_CODE.test(String(rows.find(row => row.name === name)?.sql || '')));
}

/** Bring a table to coins-v1: the column when missing, then the triggers in one atomic batch while any lacks its coin code. */
async function ensure(env, columns, ddl) {
  await addCoinColumns(env, columns);
  if (!await triggersCurrent(env, ddl)) await env.DB.batch(ddl.map(sql => env.DB.prepare(sql)));
}
/** The jackpot's coin triggers are all in (worker/casino-slabs.js runs JACKPOT_COINS_DDL in the same atomic batch as any slab
    upgrade, because every slab version replaces jackpot_entry_check without coins, or alone when only coins are missing). */
export const jackpotCoinsCurrent = env => triggersCurrent(env, JACKPOT_COINS_DDL);
/** Run after upgrader-v2 (same reason, for upgrade_check). */
export const ensureUpgraderCoins = env => ensure(env, UPGRADER_COINS_COLUMNS, UPGRADER_COINS_DDL);

/** The request's `coins` (a number of coins, up to two decimals) as whole cents; 0 when absent. */
export function coinCentsOf(raw) {
  if (raw == null || raw === 0 || raw === '') return 0;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) error('Choose a valid number of coins.');
  const c = Math.round(n * 100);
  if (Math.abs(c - n * 100) > 1e-6 || !Number.isSafeInteger(c)) error('Coins go to two decimal places.');
  return c;
}

/** Refuse (409) before any roll when the player does not hold `cents` coins; the triggers check again in the batch. */
export async function checkCoins(env, userId, cents) {
  if (!cents) return;
  const row = await env.DB.prepare('SELECT coins FROM profiles WHERE user_id = ?').bind(userId).first();
  const have = Math.round((Number(row?.coins) || 0) * 100);
  if (have < cents) error(`You only have ${(have / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })} coins.`, 409);
}

/**
 * The whole stake: cards and slabs through the game's own `buildStake` (skipped when the stake is coins only), plus coins.
 * { stake, slabs, value (cents, coins included), coins (cents), collection }. `collection` is null for a coins-only stake
 * (no card leaves, so no binder statement is needed).
 */
export async function buildCoinStake(env, request, helpers, shared, userId, body, rules, noun, { wallet = true } = {}) {
  const coins = coinCentsOf(body.coins);
  const cardList = body.cards == null ? [] : body.cards; const slabList = body.slabs == null ? [] : body.slabs;
  const onlyCoins = coins > 0 && Array.isArray(cardList) && !cardList.length && Array.isArray(slabList) && !slabList.length;
  const built = onlyCoins
    ? { stake: [], slabs: [], value: 0, collection: null }
    : await shared.buildStake(env, request, helpers, userId, body.cards, coins ? { ...rules, minCents: 0 } : rules, noun, body.slabs);
  const value = built.value + coins;
  if (coins && value < rules.minCents) error(`${/^[aeiou]/i.test(noun) ? 'An' : 'A'} ${noun} needs at least ${money(rules.minCents / 100)} coins.`);
  if (wallet) await checkCoins(env, userId, coins); // else the caller checks once it has refused what it must refuse first
  return { ...built, value, coins };
}
