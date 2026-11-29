/* Bulk grading (POST /api/grading/submit/bulk): many raw cards at once, each an ordinary submit.
   Runs the real Worker against in-memory SQLite (Node 22+): node scripts/test-grading-bulk-send.mjs */
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { seedLevel } from './lib/level-seed.mjs';
import worker from '../worker/index.js';
import { BULK_SEND_MAX, BULK_SEND_STEP } from '../worker/grading.js';
import { gradingFee } from '../js/grading-rules.js';
import { money } from '../js/catalog.js';

const results = [];
let failed = 0;
async function check(name, fn) {
  try { await fn(); results.push(`PASS  ${name}`); }
  catch (err) { failed++; results.push(`FAIL  ${name}\n      ${String(err?.stack || err).split('\n').slice(0, 14).join('\n      ')}`); }
}

const migrationDir = new URL('../worker/migrations/', import.meta.url);
const migrationSql = (file) => readFileSync(new URL(file, migrationDir), 'utf8');
const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON');
for (const file of readdirSync(migrationDir).sort()) db.exec(migrationSql(file));
const DB = {
  exec: async (sql) => { db.exec(sql); return {}; },
  prepare(sql) {
    let params = [];
    const s = {
      bind(...values) { params = values; return s; },
      async all() { return { results: db.prepare(sql).all(...params) }; },
      async first(column) { const row = db.prepare(sql).get(...params); return column ? row?.[column] : row || null; },
      execute() { const r = db.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes) } }; },
      async run() { return s.execute(); },
    }; return s;
  },
  async batch(statements) {
    db.exec('BEGIN');
    try { const out = statements.map((s) => s.execute()); db.exec('COMMIT'); return out; }
    catch (err) { db.exec('ROLLBACK'); throw err; }
  },
};
const now = Date.now();
const addUser = (id, coins = 1000) => {
  db.prepare('INSERT INTO users(id,name,handle,password_hash,color,created_at,last_played) VALUES(?,?,?,?,?,?,?)').run(id, id, id, 'unused', 'gold', now, now);
  db.prepare('INSERT INTO profiles(user_id,coins,granted,created_at,binder) VALUES(?,?,?,?,?)').run(id, coins, coins, now, '[]');
  db.prepare('INSERT INTO sessions(id,user_id,created_at,expires_at) VALUES(?,?,?,?)').run(id, id, now, now + 864000000); seedLevel(db, id);
};
['host', 'poor', 'spender'].forEach((id) => addUser(id));
db.prepare('UPDATE profiles SET coins = 12 WHERE user_id = ?').run('poor');
const give = (user, card, qty, rev = 0) => db.prepare(`INSERT INTO cards(user_id,card_id,qty,reverse_qty) VALUES(?,?,?,?)
  ON CONFLICT(user_id,card_id) DO UPDATE SET qty = qty + excluded.qty, reverse_qty = reverse_qty + excluded.reverse_qty`).run(user, card, qty, rev);
const plain = (row) => (row ? { ...row } : null);
const cardsRow = (user, card) => plain(db.prepare('SELECT qty, reverse_qty FROM cards WHERE user_id = ? AND card_id = ?').get(user, card));
const coinsOf = (user) => money(db.prepare('SELECT coins FROM profiles WHERE user_id = ?').get(user).coins);
const slabCount = (user) => db.prepare("SELECT COUNT(*) n FROM graded_cards WHERE user_id = ? AND status = 'slabbed'").get(user).n;
const ASSETS = { fetch: async (request) => {
  try { return new Response(readFileSync(new URL('..' + new URL(request.url).pathname, import.meta.url)), { headers: { 'content-type': 'application/json' } }); }
  catch { return new Response('', { status: 404 }); }
} };
const env = { DB, ASSETS };
async function api(path, method = 'GET', body, user = 'host', headers = {}) {
  const res = await worker.fetch(new Request('https://poke-pack.rip' + path, { method,
    headers: { 'content-type': 'application/json', origin: 'https://poke-pack.rip', ...(user ? { cookie: `pp_sid=${user}` } : {}), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), env);
  return { status: res.status, ...(await res.json()) };
}
const bulk = (body, user = 'host') => api('/api/grading/submit/bulk', 'POST', body, user);
const me5 = JSON.parse(readFileSync(new URL('../data/me5.json', import.meta.url), 'utf8'));
const fee = (id) => gradingFee(me5.find((c) => c.id === id));

give('host', 'me5-87', 3, 1); give('host', 'me5-90', 1); give('host', 'me5-1', 2);

await check('checks: auth, origin, request id, list size', async () => {
  assert.equal((await bulk({ items: [{ cardId: 'me5-1' }], requestId: 'bulk-aaaa-0001' }, null)).status, 401);
  assert.equal((await api('/api/grading/submit/bulk', 'POST', { items: [{ cardId: 'me5-1' }], requestId: 'bulk-aaaa-0001' }, 'host', { origin: 'https://foreign.example' })).status, 403);
  assert.equal((await bulk({ items: [{ cardId: 'me5-1' }], requestId: 'x' })).status, 400);
  assert.equal((await bulk({ items: [], requestId: 'bulk-aaaa-0001' })).status, 400);
  const many = Array.from({ length: BULK_SEND_STEP + 1 }, () => ({ cardId: 'me5-1' }));
  assert.equal((await bulk({ items: many, requestId: 'bulk-aaaa-0001' })).status, 400);
  assert.equal((await bulk({ items: [{ cardId: 'me5-1' }], requestId: 'bulk-aaaa-0001', from: BULK_SEND_MAX })).status, 400);
  assert.equal(slabCount('host'), 0, 'nothing graded');
});

await check('grades each card for its own fee, plain and reverse copies, skips what is not there', async () => {
  const before = coinsOf('host');
  const items = [
    { cardId: 'me5-87', reverse: false }, { cardId: 'me5-87', reverse: true }, { cardId: 'me5-87', reverse: true },
    { cardId: 'me5-90' }, { cardId: 'me5-99' }, { cardId: 'nope-1' }, { cardId: 'me5-1' }, { cardId: 'me5-1' },
  ];
  const r = await bulk({ items, requestId: 'bulk-host-0001' });
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.deepEqual(r.results.map((x) => x.slab ? 'slab' : x.skip), ['slab', 'slab', 'gone', 'slab', 'gone', 'card', 'slab', 'slab']);
  assert.deepEqual(r.results.map((x) => x.i), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(r.results[1].slab.reverse, true);
  const paid = money(fee('me5-87') * 2 + fee('me5-90') + fee('me5-1') * 2);
  assert.equal(coinsOf('host'), money(before - paid));
  assert.deepEqual(cardsRow('host', 'me5-87'), { qty: 1, reverse_qty: 0 });
  assert.equal(cardsRow('host', 'me5-90'), null);
  assert.equal(cardsRow('host', 'me5-1'), null);
  assert.equal(slabCount('host'), 5);
  assert.equal(r.save.graded.length, 5, 'the save carries the new slabs');
  for (const x of r.results.filter((y) => y.slab)) assert.ok(x.slab.grade >= 1 && x.slab.grade <= 10 && x.slab.cert);
});

await check('a retried chunk returns the same slabs and charges nothing more', async () => {
  const coins = coinsOf('host');
  const items = [
    { cardId: 'me5-87', reverse: false }, { cardId: 'me5-87', reverse: true }, { cardId: 'me5-87', reverse: true },
    { cardId: 'me5-90' }, { cardId: 'me5-99' }, { cardId: 'nope-1' }, { cardId: 'me5-1' }, { cardId: 'me5-1' },
  ];
  const r = await bulk({ items, requestId: 'bulk-host-0001' });
  assert.equal(r.status, 200);
  assert.equal(coinsOf('host'), coins);
  assert.equal(slabCount('host'), 5);
  assert.equal(r.results.filter((x) => x.slab).length, 5);
});

await check('the spending limit skips a card it cannot cover and grades cheaper ones after it', async () => {
  give('spender', 'me5-90', 1); give('spender', 'me5-1', 2);
  const limit = money(fee('me5-1') * 2 + 0.3); // two cheap cards, but not the dear one plus another
  // 10.32 limit: me5-1 (5.01) goes, me5-90 (5.64) would pass the limit so it's skipped, the second me5-1 still fits.
  const r = await bulk({ items: [{ cardId: 'me5-1' }, { cardId: 'me5-90' }, { cardId: 'me5-1' }], requestId: 'bulk-spnd-0001', maxSpend: limit }, 'spender');
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.deepEqual(r.results.map((x) => x.slab ? 'slab' : x.skip), ['slab', 'spend', 'slab']);
  assert.equal(coinsOf('spender'), money(1000 - fee('me5-1') * 2));
  assert.deepEqual(cardsRow('spender', 'me5-90'), { qty: 1, reverse_qty: 0 }, 'the skipped card stays raw');
  const again = await bulk({ items: [{ cardId: 'me5-90' }], requestId: 'bulk-spnd-0002', maxSpend: 0 }, 'spender');
  assert.equal(again.results[0].skip, 'spend', 'nothing left of the limit');
});

await check('running out of coins ends the bulk; the rest are skipped, nothing goes negative', async () => {
  give('poor', 'me5-1', 4);
  const f = fee('me5-1');
  const r = await bulk({ items: [{ cardId: 'me5-1' }, { cardId: 'me5-1' }, { cardId: 'me5-1' }, { cardId: 'me5-1' }], requestId: 'bulk-poor-0001' }, 'poor');
  assert.equal(r.status, 200, JSON.stringify(r));
  const can = Math.floor(12 / f);
  assert.equal(r.results.filter((x) => x.slab).length, can);
  assert.equal(r.stop, 'coins');
  assert.ok(r.results.slice(can).every((x) => x.skip === 'coins'));
  assert.ok(coinsOf('poor') >= 0);
  assert.equal(coinsOf('poor'), money(12 - f * can));
});

await check('a card held in a binder pocket can still be graded, as with one card', async () => {
  give('spender', 'me5-87', 1);
  db.prepare('UPDATE profiles SET binder = ? WHERE user_id = ?').run(JSON.stringify(['me5-87']), 'spender');
  const r = await bulk({ items: [{ cardId: 'me5-87' }], requestId: 'bulk-bndr-0001' }, 'spender');
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.ok(r.results[0].slab, JSON.stringify(r.results[0]));
});

console.log(results.join('\n'));
const passed = results.length - failed;
console.log(`\n${failed ? 'FAIL' : 'PASS'}: ${passed}/${results.length} bulk grading checks passed${failed ? `, ${failed} failed` : ''}.`);
process.exit(failed ? 1 : 0);
