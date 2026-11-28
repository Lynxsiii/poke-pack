/* The owner's test mode (worker/test-mode.js): only @polar can switch it on, it plays on a separate test account, the
   forced results work, and nothing it does reaches the real account, the seeds, other players or the public lists.
   Runs the real Worker against in-memory SQLite (Node 22+): node scripts/test-test-mode.mjs */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../worker/index.js';
import { seedLevel } from './lib/level-seed.mjs';
import { rigGrassBoard, blockedReason } from '../worker/test-mode.js';

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); checks++; };

// ---- Pure rules ---------------------------------------------------------------------------
eq(rigGrassBoard('fair', [1, 2], [], 1, 25), [1, 2], 'normal odds never move a Voltorb');
ok(!rigGrassBoard('win', [1, 2], [0], 1, 25).includes(1), 'win moves the Voltorb off the tapped tile');
eq(rigGrassBoard('win', [1, 2], [0], 1, 25).length, 2, 'win keeps the Voltorb count');
ok(rigGrassBoard('lose', [1, 2], [], 7, 25).includes(7), 'lose puts a Voltorb under the tap');
eq(blockedReason('/api/trades', 'GET'), null, 'reads stay open');
ok(blockedReason('/api/trades', 'POST'), 'trades are refused');
eq(blockedReason('/api/casino/coinflips/bot', 'POST'), null, 'a flip against the bot is allowed');

// ---- The Worker -----------------------------------------------------------------------------
const db = new DatabaseSync(':memory:');
for (const file of readdirSync(new URL('../worker/migrations/', import.meta.url)).sort()) db.exec(readFileSync(new URL('../worker/migrations/' + file, import.meta.url), 'utf8'));
let lock = Promise.resolve();
const DB = {
  exec: async (sql) => { db.exec(sql); return {}; },
  prepare(sql) { let params = []; const st = {
    bind(...v) { params = v; return st; },
    async all() { return { results: db.prepare(sql).all(...params) }; },
    async first(c) { const r = db.prepare(sql).get(...params); return c ? r?.[c] : r || null; },
    async run() { const r = db.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes) } }; },
  }; return st; },
  batch(sts) { const run = lock.then(async () => { db.exec('BEGIN'); try { const out = []; for (const s of sts) out.push(await s.run()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } }); lock = run.catch(() => {}); return run; },
};
const env = { DB, SITE_ORIGIN: 'https://poke-pack.rip', ASSETS: { fetch: async (request) => {
  const path = new URL(request.url).pathname;
  try { return new Response(readFileSync(new URL('..' + path, import.meta.url)), { headers: { 'content-type': 'application/json' } }); } catch { return new Response('', { status: 404 }); }
} } };
async function call(path, method = 'GET', body, sid) {
  const res = await worker.fetch(new Request('https://poke-pack.rip' + path, { method, headers: { 'content-type': 'application/json', origin: 'https://poke-pack.rip', ...(sid ? { cookie: 'pp_sid=' + sid } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }), env);
  return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie') || '' };
}
async function signup(handle) {
  const r = await call('/api/auth/signup', 'POST', { password: 'hunter22', color: 'gold', birthYear: 1995, birthMonth: 5, agree: true, name: handle, handle });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const sid = /pp_sid=([^;]+)/.exec(r.cookie)[1];
  const id = db.prepare('SELECT id FROM users WHERE handle = ?').get(handle).id;
  seedLevel(db, id, 20);
  db.prepare('UPDATE profiles SET coins = 1000 WHERE user_id = ?').run(id);
  return { sid, id };
}
const give = (user, card, qty) => db.prepare(`INSERT INTO cards(user_id,card_id,qty,reverse_qty) VALUES(?,?,?,0)
  ON CONFLICT(user_id,card_id) DO UPDATE SET qty = qty + excluded.qty`).run(user, card, qty);
const coinsOf = (id) => db.prepare('SELECT coins FROM profiles WHERE user_id = ?').get(id)?.coins;
let n = 0;
const rid = () => `req-${Date.now()}-${++n}`;

const owner = await signup('polar');
const other = await signup('someone');
give(owner.id, 'me5-87', 3);
give(other.id, 'me5-87', 1);

// Nobody else sees it, and it's off until switched on.
eq((await call('/api/test-mode', 'GET', null, other.sid)).status, 404, 'only the owner has test mode');
eq((await call('/api/test-mode', 'POST', { enabled: true }, other.sid)).status, 404, 'nobody else can switch it on');
eq((await call('/api/test-mode')).status, 401);
let tm = (await call('/api/test-mode', 'GET', null, owner.sid)).body;
eq(tm.enabled, false); eq(tm.coins, null, 'no test account yet');
eq((await call('/api/test-mode', 'POST', { enabled: true, casino: 'rigged' }, owner.sid)).status, 400, 'modes are checked');

await call('/api/fair', 'GET', null, owner.sid); // the real seed pair exists before test mode

// Switch it on: a test account that copies the real one, with test coins.
tm = (await call('/api/test-mode', 'POST', { enabled: true, casino: 'win', packs: 'huge' }, owner.sid)).body;
eq([tm.enabled, tm.casino, tm.packs, tm.coins], [true, 'win', 'huge', 1_000_000]);
const shadow = db.prepare('SELECT shadow_id FROM test_mode WHERE owner_id = ?').get(owner.id).shadow_id;
const shadowUser = db.prepare('SELECT * FROM users WHERE id = ?').get(shadow);
ok(shadow.startsWith('tm_') && shadowUser.tester === 1, 'the test account is a tester');
eq(db.prepare('SELECT qty FROM cards WHERE user_id = ? AND card_id = ?').get(shadow, 'me5-87')?.qty, 3, 'it starts with the real cards');
eq(coinsOf(owner.id), 1000, 'the real coins are untouched');
const me = (await call('/api/me', 'GET', null, owner.sid)).body;
eq(me.user.handle, 'polar', 'the owner sees their own handle');
eq(me.save.coins, 1_000_000, 'and the test coins');
const realNonce = () => db.prepare('SELECT nonce FROM fair_seeds WHERE user_id = ?').get(owner.id)?.nonce ?? 0;
const nonceBefore = realNonce();

// Always win: every flip against the bot goes to the player.
for (let i = 0; i < 12; i++) {
  const r = await call('/api/casino/coinflips/bot', 'POST', { requestId: rid(), cards: [{ id: 'me5-87', qty: 1 }] }, owner.sid);
  eq(r.status, 200, JSON.stringify(r.body));
  eq(r.body.flip.winner, 'host', `flip ${i} is a win`);
}
// Always lose, then back to win.
await call('/api/test-mode', 'POST', { casino: 'lose' }, owner.sid);
give(shadow, 'me5-87', 6);
for (let i = 0; i < 6; i++) {
  const r = await call('/api/casino/coinflips/bot', 'POST', { requestId: rid(), cards: [{ id: 'me5-87', qty: 1 }] }, owner.sid);
  eq(r.body.flip.winner, 'guest', `flip ${i} is a loss`);
}
await call('/api/test-mode', 'POST', { casino: 'win' }, owner.sid);
eq(db.prepare('SELECT COUNT(*) n FROM coinflips WHERE host_id = ?').get(owner.id).n, 0, 'no flips on the real account');

// Tall Grass: on win the field can be cleared tile by tile.
const g = await call('/api/casino/beta/grass/start', 'POST', { stake: 5, mines: 10, requestId: rid() }, owner.sid);
eq(g.status, 200, JSON.stringify(g.body));
let run = g.body.run;
for (let t = 0; t < 25 && run.state === 'open'; t++) run = (await call('/api/casino/beta/grass/tap', 'POST', { id: run.id, tile: t }, owner.sid)).body.run;
eq(run.state, 'cashed', 'always win clears the whole field');
await call('/api/test-mode', 'POST', { casino: 'lose' }, owner.sid);
const g2 = (await call('/api/casino/beta/grass/start', 'POST', { stake: 5, mines: 1, requestId: rid() }, owner.sid)).body.run;
eq((await call('/api/casino/beta/grass/tap', 'POST', { id: g2.id, tile: 0 }, owner.sid)).body.run.state, 'lost', 'always lose: the first tap finds a Voltorb');
await call('/api/test-mode', 'POST', { casino: 'win' }, owner.sid);

// Mystery Tins on win: the best card the tin holds.
const tins = (await call('/api/casino/beta/tins', 'GET', null, owner.sid)).body.tins;
if (tins?.length) {
  const cheap = [...tins].sort((a, b) => a.price - b.price)[0];
  const t = await call('/api/casino/beta/tins/open', 'POST', { tin: cheap.id, count: 1, requestId: rid() }, owner.sid);
  eq(t.status, 200, JSON.stringify(t.body));
  eq(db.prepare("SELECT rig FROM test_rolls WHERE user_id = ? AND game = 'tins'").get(shadow)?.rig, 'win', 'the tin was forced');
}

// Packs on huge: a pack rips on the test account, from throwaway seeds.
const rip = await call('/api/packs/rip', 'POST', { setId: 'me5' }, owner.sid);
eq(rip.status, 200, JSON.stringify(rip.body));
eq(db.prepare('SELECT COUNT(*) n FROM pack_log WHERE user_id = ?').get(owner.id).n, 0, 'no pack on the real account');
eq(db.prepare('SELECT COUNT(*) n FROM pack_log WHERE user_id = ?').get(shadow).n, 1, 'the pack is on the test account');

// None of it touched a seed pair, and all of it is flagged.
eq(realNonce(), nonceBefore, 'the real seed pair is untouched');
eq(db.prepare('SELECT COUNT(*) n FROM fair_rolls WHERE user_id IN (?, ?)').get(owner.id, shadow).n, 0, 'nothing in the provably fair log');
eq(db.prepare("SELECT COUNT(*) n FROM fair_seeds WHERE user_id = ?").get(shadow).n, 0, 'the test account has no seed pair');
const flagged = db.prepare('SELECT game, rig, owner_id FROM test_rolls WHERE user_id = ?').all(shadow);
ok(flagged.some((r) => r.game === 'coinflip' && r.rig === 'win') && flagged.some((r) => r.game === 'packs' && r.rig === 'huge'), 'test rolls are logged with their rig');
ok(flagged.every((r) => r.owner_id === owner.id), 'each test roll names the owner');
eq((await call('/api/fair', 'GET', null, owner.sid)).body.rolls.length, 0, 'the fairness page shows no test rolls');

// Anything that reaches another player is refused.
for (const [path, body] of [
  ['/api/trades', { to: 'someone', give: [], get: [] }],
  ['/api/casino/coinflips', { requestId: rid(), cards: [{ id: 'me5-87', qty: 1 }] }],
  ['/api/casino/jackpots', { cards: [{ id: 'me5-87', qty: 1 }] }],
  ['/api/battles', { setId: 'me5' }],
  ['/api/friends/request', { handle: 'someone' }],
  ['/api/u/someone/comments', { text: 'hi' }],
]) {
  const r = await call(path, 'POST', body, owner.sid);
  eq(r.status, 403, `${path} is off in test mode`);
  ok(r.body.testMode, `${path} says why`);
}

// Other players see nothing of it.
const lobby = (await call('/api/casino/coinflips', 'GET', null, other.sid)).body;
ok(!lobby.done.some((f) => f.host?.userId === shadow), 'test flips never show in recent flips');
eq((await call(`/api/u/${shadowUser.handle}`, 'GET', null, other.sid)).status, 404, 'the test account has no public page');
const live = (await call('/api/rips/live', 'GET')).body;
ok(!(live.rips || []).some((r) => r.handle === shadowUser.handle), 'no test pulls in Live rips');
eq(db.prepare("SELECT COUNT(*) n FROM discord_feed f JOIN users u ON u.id = f.user_id WHERE f.user_id = ? AND COALESCE(u.tester,0) = 0").get(shadow)?.n ?? 0, 0, 'nothing for the Discord feed');
eq(db.prepare('SELECT qty FROM cards WHERE user_id = ? AND card_id = ?').get(other.id, 'me5-87').qty, 1, 'the other player is untouched');

// Security stays on the real account.
const sec = await call('/api/me/security', 'GET', null, owner.sid);
ok(sec.status === 200 || sec.status === 404, 'security answers');

// Off again: back on the real account, as it was.
tm = (await call('/api/test-mode', 'POST', { enabled: false }, owner.sid)).body;
eq(tm.enabled, false);
const back = (await call('/api/me', 'GET', null, owner.sid)).body;
eq(back.save.coins, 1000, 'the real coins are back');
eq(db.prepare('SELECT qty FROM cards WHERE user_id = ? AND card_id = ?').get(owner.id, 'me5-87').qty, 3, 'the real cards are as they were');

// Start over: a new test account, the old one gone.
tm = (await call('/api/test-mode/reset', 'POST', { coins: 5000 }, owner.sid)).body;
eq(tm.coins, 5000);
const fresh = db.prepare('SELECT shadow_id FROM test_mode WHERE owner_id = ?').get(owner.id).shadow_id;
ok(fresh !== shadow && fresh.startsWith('tm_'), 'a fresh test account');
eq(db.prepare('SELECT COUNT(*) n FROM users WHERE id = ?').get(shadow).n, 0, 'the old test account is gone');
eq(db.prepare('SELECT COUNT(*) n FROM pack_log WHERE user_id = ?').get(shadow).n, 0, 'with its packs');

// Pinned: if @polar becomes somebody else, they get nothing.
db.prepare("UPDATE users SET handle = 'noah' WHERE id = ?").run(owner.id);
const impostor = await signup('polar');
eq((await call('/api/test-mode', 'GET', null, impostor.sid)).status, 404, 'a new @polar is not the owner');
eq((await call('/api/test-mode', 'GET', null, owner.sid)).status, 200, 'the pinned owner still is');

console.log(`test mode ok (${checks} checks)`);
