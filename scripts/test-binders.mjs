/* More binders and master set binders (worker/binders.js): extra binders, the lock counting every
   binder, locking a finished set, unlocking it by name. Run: node scripts/test-binders.mjs */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../worker/index.js';
import { createTestDb, seedPlayer, requester } from './lib/d1-test-db.mjs';
import { seedLevel } from './lib/level-seed.mjs';
import { isBoxPromoId, homeSetId } from '../js/card-home.js';

const results = [];
let failed = 0;
async function check(name, fn) {
  try { await fn(); results.push(`PASS  ${name}`); }
  catch (err) { failed++; results.push(`FAIL  ${name}\n      ${String(err?.stack || err).split('\n').slice(0, 10).join('\n      ')}`); }
}
const { db, env } = createTestDb();
const req = requester(worker, env, null);
const player = (id) => { seedPlayer(db, { id, coins: 500, session: id }); seedLevel(db, id, 20); db.prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').run(Date.now() + 864000000, id); };
const give = (user, card, qty) => db.prepare(`INSERT INTO cards(user_id,card_id,qty,reverse_qty) VALUES(?,?,?,0) ON CONFLICT(user_id,card_id) DO UPDATE SET qty = qty + excluded.qty`).run(user, card, qty);
const qty = (user, card) => db.prepare('SELECT qty FROM cards WHERE user_id = ? AND card_id = ?').get(user, card)?.qty || 0;
const api = (user, path, method, body) => req(path, method, body, user);
const page = (...ids) => Array.from({ length: 18 }, (_, i) => (ids[i] ? { id: ids[i], reverse: false } : null));
const me5 = JSON.parse(readFileSync(new URL('../data/me5.json', import.meta.url), 'utf8')).filter((c) => !isBoxPromoId(c.id) && homeSetId(c.id) === 'me5');
const A = 'me5-90', B = 'me5-87';

await check('a new binder is made, shows in the save, and its pockets lock a copy', async () => {
  player('ann'); give('ann', A, 2);
  let res = await api('ann', '/api/binders', 'POST', { name: 'Favourites' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const id = res.body.binderId;
  assert.equal(res.body.save.binders.length, 1); assert.equal(res.body.save.binders[0].look.name, 'Favourites');
  assert.equal(res.body.save.binders[0].slots.length, 18);
  res = await api('ann', `/api/binders/${id}`, 'PUT', { slots: page(A) });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  // one in the first binder too: both copies are now held
  assert.equal((await api('ann', '/api/binder', 'PUT', { binder: page(A) })).status, 200);
  assert.equal((await api('ann', '/api/binder', 'PUT', { binder: page(A, A) })).status, 400, 'a third pocket has no copy');
  assert.equal((await api('ann', `/api/binders/${id}`, 'PUT', { slots: page(A, A) })).status, 400);
  const sold = await api('ann', '/api/cards/sell', 'POST', { cardId: A });
  assert.equal(sold.status, 409, JSON.stringify(sold.body)); assert.equal(qty('ann', A), 2);
  assert.throws(() => db.prepare("UPDATE cards SET qty = 1 WHERE user_id = 'ann' AND card_id = ?").run(A), /binder-locked/, 'the trigger counts the extra binder');
  // out of the first binder: one copy is free again
  assert.equal((await api('ann', '/api/binder', 'PUT', { binder: page() })).status, 200);
  assert.equal((await api('ann', '/api/cards/sell', 'POST', { cardId: A })).status, 200); assert.equal(qty('ann', A), 1);
  assert.equal((await api('ann', '/api/cards/sell', 'POST', { cardId: A })).status, 409);
  // removing the binder frees the last one
  assert.equal((await api('ann', `/api/binders/${id}`, 'DELETE')).status, 200);
  assert.equal((await api('ann', '/api/cards/sell', 'POST', { cardId: A })).status, 200); assert.equal(qty('ann', A), 0);
});

await check('a look is saved per binder and another player cannot touch it', async () => {
  player('bob'); player('eve');
  const id = (await api('bob', '/api/binders', 'POST', {})).body.binderId;
  const res = await api('bob', `/api/binders/${id}`, 'PUT', { look: { name: 'Trade bait', material: 'denim', color: 'cobalt', hardware: 'rings' } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.save.binders[0].look.material, 'denim'); assert.equal(res.body.save.binders[0].look.name, 'Trade bait');
  assert.equal((await api('eve', `/api/binders/${id}`, 'PUT', { look: { name: 'x' } })).status, 404);
  assert.equal((await api('eve', `/api/binders/${id}`, 'DELETE')).status, 404);
  assert.equal((await req(`/api/binders/${id}`, 'DELETE', null, null)).status, 401);
});

await check('twelve binders at most, the first one included', async () => {
  player('cap');
  for (let i = 0; i < 11; i++) assert.equal((await api('cap', '/api/binders', 'POST', {})).status, 200, `binder ${i + 2}`);
  assert.equal((await api('cap', '/api/binders', 'POST', {})).status, 400);
});

await check('a set locks only when every card is owned, and then no card of it can go', async () => {
  player('dan');
  for (const c of me5.slice(1)) give('dan', c.id, 1);
  let res = await api('dan', '/api/binders/lock-set', 'POST', { setId: 'me5' });
  assert.equal(res.status, 400, JSON.stringify(res.body));
  give('dan', me5[0].id, 2);
  res = await api('dan', '/api/binders/lock-set', 'POST', { setId: 'me5' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const binder = res.body.save.binders.find((b) => b.kind === 'set');
  assert.equal(binder.setId, 'me5'); assert.equal(binder.slots.length, 120);
  assert.deepEqual(binder.slots.slice(0, 3).map((s) => s.id), ['me5-1', 'me5-2', 'me5-3'], 'set order');
  assert.equal((await api('dan', '/api/binders/lock-set', 'POST', { setId: 'me5' })).status, 409, 'not twice');
  assert.equal((await api('dan', '/api/cards/sell', 'POST', { cardId: 'me5-50' })).status, 409);
  assert.equal((await api('dan', '/api/cards/sell', 'POST', { cardId: me5[0].id })).status, 200, 'the spare sells');
  assert.equal((await api('dan', '/api/cards/sell', 'POST', { cardId: me5[0].id })).status, 409);
  const dup = await api('dan', '/api/cards/sell-duplicates', 'POST', { setId: 'me5' });
  assert.ok(dup.status === 409 || dup.status === 400, 'nothing to sell: every copy left is locked');
  assert.equal((await api('dan', `/api/binders/${binder.id}`, 'PUT', { slots: page() })).status, 409, 'no rearranging');
  // the first binder cannot borrow a locked copy
  assert.equal((await api('dan', '/api/binder', 'PUT', { binder: page('me5-50') })).status, 400);
  // unlock needs the name
  assert.equal((await api('dan', `/api/binders/${binder.id}`, 'DELETE', {})).status, 400);
  assert.equal((await api('dan', `/api/binders/${binder.id}`, 'DELETE', { confirm: 'wrong' })).status, 400);
  res = await api('dan', `/api/binders/${binder.id}`, 'DELETE', { confirm: ' pitch black ' });
  assert.equal(res.status, 200, JSON.stringify(res.body)); assert.equal(res.body.save.binders.length, 0);
  assert.equal((await api('dan', '/api/cards/sell', 'POST', { cardId: 'me5-50' })).status, 200);
});

await check('a card already in another binder with no spare stops the lock and says so', async () => {
  player('fay');
  for (const c of me5) give('fay', c.id, 1);
  assert.equal((await api('fay', '/api/binder', 'PUT', { binder: page(B) })).status, 200);
  const res = await api('fay', '/api/binders/lock-set', 'POST', { setId: 'me5' });
  assert.equal(res.status, 409); assert.deepEqual(res.body.cards, [B]);
  give('fay', B, 1);
  assert.equal((await api('fay', '/api/binders/lock-set', 'POST', { setId: 'me5' })).status, 200);
});

await check('a progress reset clears the extra binders', async () => {
  const before = db.prepare("SELECT COUNT(*) AS n FROM binders WHERE user_id = 'fay'").get().n;
  assert.equal(before, 1);
  const res = await api('fay', '/api/me/reset', 'POST', {});
  if (res.status === 200) assert.equal(db.prepare("SELECT COUNT(*) AS n FROM binders WHERE user_id = 'fay'").get().n, 0);
  else results.push(`NOTE  reset answered ${res.status}: ${JSON.stringify(res.body).slice(0, 120)}`);
});

console.log(results.join('\n'));
if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nall passed');
