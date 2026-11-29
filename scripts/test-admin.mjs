/* The owner's admin panel (worker/admin.js) and promo codes (worker/promos.js): only @polar gets in, the old beta codes
   are turned off once, and a promo code pays exactly once per account with every kind of prize, in and out of test mode.
   Runs the real Worker against in-memory SQLite (Node 22+): node scripts/test-admin.mjs */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../worker/index.js';
import { seedLevel } from './lib/level-seed.mjs';
import { cleanPromoCode, rewardSummary } from '../worker/promos.js';
import { BETA_RESET_CUTOFF } from '../worker/admin.js';
import { PLAYABLE_SETS } from '../js/catalog.js';

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); checks++; };

eq(cleanPromoCode(' summer sale!! '), 'SUMMER-SALE', 'codes are cleaned to capitals and dashes');
eq(rewardSummary({ coins: 500, packs: [{ qty: 2, name: 'Phantasmal Flames' }] }), '500 coins, 2 Phantasmal Flames packs');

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
let ipN = 0;
async function call(path, method = 'GET', body, sid, { origin = 'https://poke-pack.rip', ip = '1.1.1.1' } = {}) {
  const headers = { 'content-type': 'application/json', 'CF-Connecting-IP': ip, ...(origin ? { origin } : {}), ...(sid ? { cookie: 'pp_sid=' + sid } : {}) };
  const res = await worker.fetch(new Request('https://poke-pack.rip' + path, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) }), env);
  return { status: res.status, body: await res.json() };
}
async function signup(handle) {
  const res = await worker.fetch(new Request('https://poke-pack.rip/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://poke-pack.rip' },
    body: JSON.stringify({ password: 'hunter22', color: 'gold', birthYear: 1995, birthMonth: 5, agree: true, name: handle, handle }) }), env);
  assert.equal(res.status, 201);
  const sid = /pp_sid=([^;]+)/.exec(res.headers.get('set-cookie'))[1];
  const id = db.prepare('SELECT id FROM users WHERE handle = ?').get(handle).id;
  seedLevel(db, id, 20);
  db.prepare('UPDATE profiles SET coins = 1000 WHERE user_id = ?').run(id);
  return { sid, id };
}
const coinsOf = (id) => db.prepare('SELECT coins FROM profiles WHERE user_id = ?').get(id)?.coins;
const qtyOf = (id, card) => db.prepare('SELECT qty, reverse_qty FROM cards WHERE user_id = ? AND card_id = ?').get(id, card) || { qty: 0, reverse_qty: 0 };

// Old beta codes, made before the owner's message: one was used by a friend.
await call('/api/casino/beta', 'GET'); // makes no tables (signed out), harmless
const owner = await signup('polar');
const friend = await signup('friendo');
const other = await signup('someone');
await call('/api/casino/beta', 'GET', null, friend.sid); // the beta tables
db.prepare("INSERT INTO beta_codes (code, max_uses, uses, note, created_by, created_at) VALUES ('BETA-OLD111', 5, 1, 'friend', ?, ?)").run(owner.id, BETA_RESET_CUTOFF - 3_600_000);
db.prepare("INSERT INTO beta_members (user_id, code, joined_at) VALUES (?, 'BETA-OLD111', ?)").run(friend.id, BETA_RESET_CUTOFF - 3_000_000);
db.prepare('UPDATE users SET beta = 1 WHERE id = ?').run(friend.id);

// ---- Who gets in ------------------------------------------------------------------------------
eq((await call('/api/admin', 'GET')).status, 404, 'signed out: 404');
eq((await call('/api/admin', 'GET', null, other.sid)).status, 404, 'another player: 404');
eq((await call('/api/admin/promos', 'POST', { name: 'x' }, other.sid)).status, 404, 'another player cannot write');
const me = await call('/api/me', 'GET', null, owner.sid);
eq(me.body.user.owner, true, 'the owner is told so (for the link)');
eq((await call('/api/me', 'GET', null, other.sid)).body.user.owner, undefined, 'nobody else is');
const home = await call('/api/admin', 'GET', null, owner.sid);
eq(home.status, 200, JSON.stringify(home.body));
ok(home.body.stats.players >= 3, 'stats count players');
eq((await call('/api/admin/beta/codes', 'POST', { count: 1 }, owner.sid, { origin: 'https://evil.example' })).status, 403, 'another site cannot post');
eq((await call('/api/admin/beta/codes', 'POST', { count: 1 }, owner.sid, { origin: null })).status, 403, 'a post needs an origin');

// ---- The beta reset ----------------------------------------------------------------------------
const beta = await call('/api/admin/beta', 'GET', null, owner.sid);
const old = beta.body.codes.find((c) => c.code === 'BETA-OLD111');
eq(old.off, true, 'the old code is off');
eq(beta.body.codes.filter((c) => !c.off && c.note === 'New set, 29 Nov').length, 5, 'five new codes');
eq(db.prepare('SELECT beta FROM users WHERE id = ?').get(friend.id).beta, 1, 'the friend who joined keeps the beta');
const tryOld = await call('/api/casino/beta/join', 'POST', { code: 'BETA-OLD111' }, other.sid);
eq(tryOld.status, 400, 'the old code no longer joins');
const fresh = beta.body.codes.find((c) => !c.off);
eq((await call('/api/casino/beta/join', 'POST', { code: fresh.code }, other.sid)).status, 200, 'a new code works');
ok(db.prepare("SELECT COUNT(*) AS n FROM admin_audit WHERE action = 'beta.reset'").get().n === 1, 'the reset is in the audit log once');
await call('/api/admin/beta', 'GET', null, owner.sid);
ok(db.prepare("SELECT COUNT(*) AS n FROM admin_audit WHERE action = 'beta.reset'").get().n === 1, 'and only once');
const removed = await call('/api/admin/beta/members/remove', 'POST', { handle: '@someone' }, owner.sid);
eq(removed.status, 200);
eq(db.prepare('SELECT beta FROM users WHERE id = ?').get(other.id).beta, 0, 'the owner can take the beta away');

// ---- Promo codes --------------------------------------------------------------------------------
const sleeve = Object.keys(JSON.parse(readFileSync(new URL('../data/gear.json', import.meta.url), 'utf8')).sleeves)[0];
const rewards = {
  coins: 250, xp: 400, cards: [{ id: 'me5-87', qty: 2 }, { id: 'me5-1', qty: 1, reverse: true }], packs: [{ set: 'me5', qty: 2 }],
  sealed: [{ set: 'me5', product: 'boosterBundle', qty: 1 }], gear: [{ kind: 'sleeve', id: sleeve }], editions: ['aurora'], beta: true,
};
eq((await call('/api/admin/promos', 'POST', { name: 'Bad', rewards: { cards: [{ id: 'nope-1' }] } }, owner.sid)).status, 400, 'an unknown card is refused');
eq((await call('/api/admin/promos', 'POST', { name: 'Empty', rewards: {} }, owner.sid)).status, 400, 'an empty prize is refused');
const made = await call('/api/admin/promos', 'POST', { name: 'Launch ad', kind: 'shared', code: 'launch day', maxUses: 2, rewards }, owner.sid);
eq(made.status, 200, JSON.stringify(made.body));
eq(made.body.made.codes, ['LAUNCH-DAY']);
eq((await call('/api/admin/promos', 'POST', { name: 'Dupe', code: 'LAUNCH-DAY', rewards: { coins: 1 } }, owner.sid)).status, 409, 'a typed code must be free');

eq((await call('/api/redeem', 'POST', { code: 'launch-day' })).status, 401, 'sign in first');
const c0 = coinsOf(other.id);
const r1 = await call('/api/redeem', 'POST', { code: ' launch day ' }, other.sid);
eq(r1.status, 200, JSON.stringify(r1.body));
eq(coinsOf(other.id), c0 + 250, 'coins land');
eq(qtyOf(other.id, 'me5-87').qty, 2, 'cards land');
eq(qtyOf(other.id, 'me5-1').reverse_qty, 1, 'a reverse lands as a reverse');
eq(r1.body.packs.length, 2, 'two packs opened');
ok(r1.body.packs.every((p) => p.cards.length > 0), 'with cards in them');
eq(db.prepare("SELECT COUNT(*) AS n FROM pack_log WHERE user_id = ? AND cost = 0").get(other.id).n, 2, 'free packs in the log at cost 0');
eq(db.prepare("SELECT qty FROM sealed_vault WHERE user_id = ? AND product_id = 'boosterBundle'").get(other.id)?.qty, 1, 'sealed lands in the vault');
eq(db.prepare('SELECT qty FROM user_gear WHERE user_id = ? AND item_id = ?').get(other.id, sleeve)?.qty, 1, 'the sleeve lands');
ok(db.prepare("SELECT 1 FROM binder_editions WHERE user_id = ? AND edition_id = 'aurora'").get(other.id), 'the edition lands');
eq(db.prepare('SELECT beta FROM users WHERE id = ?').get(other.id).beta, 1, 'the beta lands');
eq(db.prepare("SELECT value FROM player_stats WHERE user_id = ? AND key = 'xpGift'").get(other.id)?.value, 400, 'the XP lands');
ok(r1.body.save.xp.parts.find((p) => p.id === 'gifts').xp === 400, 'and counts in the level');

const r2 = await call('/api/redeem', 'POST', { code: 'LAUNCH-DAY' }, other.sid);
eq(r2.status, 409, 'once per account');
eq(coinsOf(other.id), c0 + 250, 'no second payment');
const r3 = await call('/api/redeem', 'POST', { code: 'LAUNCH-DAY' }, friend.sid);
eq(r3.status, 200, 'a second player');
const late = await signup('latecomer');
eq((await call('/api/redeem', 'POST', { code: 'LAUNCH-DAY' }, late.sid)).status, 410, 'max uses 2: the third is refused');

// Two taps at once pay once.
const once = await call('/api/admin/promos', 'POST', { name: 'One shot', code: 'ONESHOT', maxUses: 1, rewards: { coins: 100 } }, owner.sid);
const lc = coinsOf(late.id);
const both = await Promise.all([call('/api/redeem', 'POST', { code: 'ONESHOT' }, late.sid), call('/api/redeem', 'POST', { code: 'ONESHOT' }, late.sid)]);
eq(both.filter((r) => r.status === 200).length, 1, 'one of two racing taps wins');
eq(coinsOf(late.id), lc + 100, 'paid once');

// Unique codes: many at once, one use each, and one per account across the batch.
const bulk = await call('/api/admin/promos', 'POST', { name: 'Stream giveaway', kind: 'unique', count: 25, prefix: 'tw', rewards: { coins: 10 } }, owner.sid);
eq(bulk.body.made.codes.length, 25, '25 codes');
ok(bulk.body.made.codes.every((c) => /^TW-[A-Z2-9]{10}$/.test(c)), 'with the prefix');
eq(new Set(bulk.body.made.codes).size, 25, 'all different');
const [u1, u2] = bulk.body.made.codes;
eq((await call('/api/redeem', 'POST', { code: u1 }, friend.sid)).status, 200);
eq((await call('/api/redeem', 'POST', { code: u1 }, late.sid)).status, 410, 'a unique code works once');
eq((await call('/api/redeem', 'POST', { code: u2 }, friend.sid)).status, 409, 'one per account across the batch');

// Off, scheduled, expired.
const id = made.body.made.id;
await call(`/api/admin/promos/${bulk.body.made.id}`, 'POST', { enabled: false }, owner.sid);
const off = await call('/api/redeem', 'POST', { code: u2 }, late.sid);
eq(off.status, 400, 'a promo switched off'); ok(/isn't on/.test(off.body.error));
await call(`/api/admin/promos/${bulk.body.made.id}`, 'POST', { enabled: true, startsAt: Date.now() + 3_600_000 }, owner.sid);
ok(/isn't live yet/.test((await call('/api/redeem', 'POST', { code: u2 }, late.sid)).body.error), 'scheduled');
await call(`/api/admin/promos/${bulk.body.made.id}`, 'POST', { startsAt: null, endsAt: Date.now() - 1000 }, owner.sid);
ok(/expired/.test((await call('/api/redeem', 'POST', { code: u2 }, late.sid)).body.error), 'expired');
await call(`/api/admin/promos/${bulk.body.made.id}`, 'POST', { endsAt: null }, owner.sid);
await call('/api/admin/promos/codes/off', 'POST', { code: u2 }, owner.sid);
ok(/doesn't work/.test((await call('/api/redeem', 'POST', { code: u2 }, late.sid)).body.error), 'one code turned off');

// Detail: codes, log, stats; the audit log has every change.
const detail = await call(`/api/admin/promos/${id}`, 'GET', null, owner.sid);
eq(detail.body.stats.redeemed, 2);
eq(detail.body.log.length, 2);
eq(detail.body.promo.state, 'used up');
const list = await call('/api/admin/promos', 'GET', null, owner.sid);
ok(list.body.promos.length >= 3 && list.body.promos.find((p) => p.id === id).code === 'LAUNCH-DAY', 'the list shows the shared code');
const audit = await call('/api/admin/audit', 'GET', null, owner.sid);
ok(audit.body.log.some((r) => r.action === 'promo.create') && audit.body.log.some((r) => r.action === 'promo.update') && audit.body.log.some((r) => r.action === 'promo.code.off'), 'audited');
eq((await call('/api/admin/redemptions', 'GET', null, owner.sid)).body.log.length >= 4, true);

// Wrong guesses are limited.
const guesser = await signup('guesser');
for (let i = 0; i < 8; i++) await call('/api/redeem', 'POST', { code: `WRONG-${i}` }, guesser.sid, { ip: '9.9.9.9' });
const locked = await call('/api/redeem', 'POST', { code: 'ONESHOT' }, guesser.sid, { ip: '9.9.9.9' });
eq(locked.status, 429, 'eight wrong codes lock the account out for a while');

// ---- Test mode: the owner's test account redeems on itself and never spends a use ------------------
await call('/api/test-mode', 'POST', { enabled: true }, owner.sid);
const shadow = db.prepare('SELECT shadow_id FROM test_mode WHERE owner_id = ?').get(owner.id).shadow_id;
const tOnce = await call('/api/admin/promos', 'POST', { name: 'Test me', code: 'TESTME', maxUses: 1, rewards: { coins: 77 } }, owner.sid);
eq(tOnce.status, 200, 'the panel works with test mode on (it acts as the real owner)');
const ownerCoins = coinsOf(owner.id);
const shadowCoins = coinsOf(shadow);
const tr = await call('/api/redeem', 'POST', { code: 'TESTME' }, owner.sid);
eq(tr.status, 200, JSON.stringify(tr.body));
eq(coinsOf(shadow), shadowCoins + 77, 'the test account gets it');
eq(coinsOf(owner.id), ownerCoins, 'the real account does not');
eq(db.prepare("SELECT uses FROM promo_codes WHERE code = 'TESTME'").get().uses, 0, 'no use spent');
eq((await call('/api/redeem', 'POST', { code: 'TESTME' }, late.sid)).status, 200, 'so a real player can still have the one-time code');
await call('/api/test-mode', 'POST', { enabled: false }, owner.sid);

// ---- Drop 2: players, give or take, sanctions, site switches, casino watch --------------------------------------
const ply = await signup('playerone');
const found = await call('/api/admin/players?q=player', 'GET', null, owner.sid);
ok(found.body.players.some((p) => p.handle === 'playerone'), 'player search by handle start');
eq((await call('/api/admin/players?q=x', 'GET', null, ply.sid)).status, 404, 'not for players');
const pd = await call('/api/admin/players/playerone', 'GET', null, owner.sid);
eq(pd.status, 200);
eq(pd.body.player.coins, 1000);
eq((await call('/api/admin/players/nobodyhere', 'GET', null, owner.sid)).status, 404, 'unknown handle');

eq((await call('/api/admin/players/playerone/adjust', 'POST', { coins: 50 }, owner.sid)).status, 400, 'a reason is required');
const give = await call('/api/admin/players/playerone/adjust', 'POST', { coins: 250, cards: [{ id: 'me5-87', qty: 3 }], reason: 'giveaway winner' }, owner.sid);
eq(give.status, 200, JSON.stringify(give.body));
eq(coinsOf(ply.id), 1250, 'coins given');
eq(qtyOf(ply.id, 'me5-87').qty, 3, 'cards given');
const take = await call('/api/admin/players/playerone/adjust', 'POST', { coins: -5000, cards: [{ id: 'me5-87', qty: -2 }], reason: 'undo a bug payout' }, owner.sid);
eq(take.status, 200, JSON.stringify(take.body));
eq(coinsOf(ply.id), 0, 'a take never goes below zero');
eq(qtyOf(ply.id, 'me5-87').qty, 1, 'cards taken');
eq((await call('/api/admin/players/playerone/adjust', 'POST', { cards: [{ id: 'me5-87', qty: -5 }], reason: 'too many' }, owner.sid)).status, 400, "can't take more than they have");
eq(qtyOf(ply.id, 'me5-87').qty, 1, 'nothing changed on a refused take');
const hist = await call('/api/admin/players/playerone', 'GET', null, owner.sid);
eq(hist.body.history.filter((h) => h.action === 'player.adjust').length, 2, 'both changes in their history');

// Mute: chat refuses; lift: chat works again.
const mute = await call('/api/admin/players/playerone/sanction', 'POST', { kind: 'mute', minutes: 60, reason: 'spam' }, owner.sid);
eq(mute.status, 200, JSON.stringify(mute.body));
eq(mute.body.sanctions[0].kind, 'mute');
const muted = await call('/api/chat', 'POST', { body: 'hello' }, ply.sid);
eq(muted.status, 403, 'a muted player cannot chat');
ok(/muted/.test(muted.body.error) && /spam/.test(muted.body.error), 'and is told why');
ok((await call('/api/chat', 'POST', { body: 'hello there' }, other.sid)).status !== 403, 'someone else still can');
await call('/api/admin/players/playerone/lift', 'POST', { kind: 'mute' }, owner.sid);
ok((await call('/api/chat', 'POST', { body: 'back again' }, ply.sid)).status !== 403, 'lifted');

// Trade freeze.
await call('/api/admin/players/playerone/sanction', 'POST', { kind: 'trade', minutes: '', reason: 'looking into a trade' }, owner.sid);
const tf = await call('/api/trades', 'POST', { to: 'someone', give: [], take: [], giveCoins: 1 }, ply.sid);
eq(tf.status, 403, 'a frozen player cannot trade');
ok(/frozen/.test(tf.body.error), 'frozen message');
await call('/api/admin/players/playerone/lift', 'POST', { kind: 'trade' }, owner.sid);

// Ban: signed out at once, sign in refused with the reason, the owner can't ban themself.
eq((await call('/api/admin/players/polar/sanction', 'POST', { kind: 'ban', reason: 'oops' }, owner.sid)).status, 400, 'no banning the owner');
await call('/api/admin/players/playerone/sanction', 'POST', { kind: 'ban', minutes: 1440, reason: 'cheating' }, owner.sid);
eq((await call('/api/me', 'GET', null, ply.sid)).status, 401, 'the ban signs them out');
const si = await call('/api/auth/signin', 'POST', { handle: 'playerone', password: 'hunter22' });
eq(si.status, 403, 'and they cannot sign in');
ok(/suspended/.test(si.body.error) && /cheating/.test(si.body.error), 'they see why');
await call('/api/admin/players/playerone/lift', 'POST', { kind: 'ban' }, owner.sid);
eq((await call('/api/auth/signin', 'POST', { handle: 'playerone', password: 'hunter22' })).status, 200, 'lifted ban: sign in works');
ok((await call('/api/admin/audit', 'GET', null, owner.sid)).body.log.some((r) => r.action === 'player.ban' && r.target === '@playerone'), 'ban audited');

// Site: banner, maintenance, paused features.
eq((await call('/api/site')).body.banner, null, 'no banner yet');
eq((await call('/api/admin/site/banner', 'POST', { text: 'Double XP weekend', tone: 'party', link: '/redeem', hours: 2 }, owner.sid)).status, 200);
eq((await call('/api/site')).body.banner.text, 'Double XP weekend', 'banner served to everyone');
eq((await call('/api/admin/site/banner', 'POST', { text: 'Bad link', link: 'javascript:alert(1)' }, owner.sid)).status, 400, 'only site or https links');
await call('/api/admin/site/banner', 'POST', { clear: true }, owner.sid);
eq((await call('/api/site')).body.banner, null, 'banner taken down');

await call('/api/admin/site/paused', 'POST', { key: 'chat', paused: true }, owner.sid);
const pausedChat = await call('/api/chat', 'POST', { body: 'hi' }, other.sid);
eq(pausedChat.status, 503, 'a paused feature refuses players');
ok((await call('/api/chat', 'POST', { body: 'owner hi' }, owner.sid)).status !== 503, 'but not the owner');
eq((await call('/api/site')).body.paused, ['chat']);
await call('/api/admin/site/paused', 'POST', { key: 'chat', paused: false }, owner.sid);
ok((await call('/api/chat', 'POST', { body: 'hi again' }, other.sid)).status !== 503, 'resumed');

await call('/api/admin/site/maintenance', 'POST', { on: true, message: 'Back in 10 minutes.' }, owner.sid);
const mt = await call('/api/chat', 'POST', { body: 'hi' }, other.sid);
eq(mt.status, 503, 'maintenance refuses writes');
eq(mt.body.error, 'Back in 10 minutes.', 'with the message');
eq((await call('/api/me', 'GET', null, other.sid)).status, 200, 'reads still work');
eq((await call('/api/auth/signin', 'POST', { handle: 'someone', password: 'hunter22' })).status, 200, 'signing in still works');
eq((await call('/api/admin/site/maintenance', 'POST', { on: false }, owner.sid)).status, 200, 'the owner can always turn it off');
ok((await call('/api/chat', 'POST', { body: 'hi after' }, other.sid)).status !== 503, 'maintenance off');

// Casino watch: the house's result and a pair of players flipping each other again and again.
// Settled flips written straight in (the casino's own triggers only allow its own settle path; this is a test database).
for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'coinflips'").all()) db.exec(`DROP TRIGGER "${name}"`);
const flip = db.prepare(`INSERT INTO coinflips (id, host_id, request_id, status, bot, host_stake, host_value, guest_id, guest_stake, guest_value, winner, created_at, expires_at, flipped_at)
  VALUES (?, ?, ?, 'done', ?, '[]', ?, ?, '[]', ?, ?, ?, ?, ?)`);
const nowT = Date.now();
flip.run('b1', other.id, 'r1', 1, 1000, 'house', 900, 'guest', nowT, nowT, nowT); // house wins 1000
flip.run('b2', other.id, 'r2', 1, 2000, 'house', 1800, 'host', nowT, nowT, nowT); // house pays 1800
for (let i = 0; i < 7; i++) flip.run(`p${i}`, friend.id, `rp${i}`, 0, 20000, guesser.id, 20000, 'guest', nowT, nowT, nowT); // guesser wins every time
const cw = await call('/api/admin/casino?days=7', 'GET', null, owner.sid);
eq(cw.status, 200, JSON.stringify(cw.body));
ok(cw.body.games.length === 6, 'six games');
const botRow = cw.body.games.find((g) => g.key === 'flip-bot');
eq([botRow.plays, botRow.house], [2, -800], 'house result against the bot');
eq(cw.body.winners[0], { handle: 'someone', net: 800, plays: 2 }, 'biggest winner');
const pair = cw.body.pairs[0];
ok(pair && pair.flips === 7 && pair.flagged, 'the farming pair is flagged');
eq(Math.abs(pair.toA), 140000);
ok((pair.toA > 0 ? pair.a : pair.b) === 'guesser', 'value ran to the guesser');

// ---- Drop 3: mail with gifts, giveaways, reports, alts, Discord ---------------------------------------------------
const toOne = await call('/api/admin/mail', 'POST', { to: 'playerone', subject: 'Sorry about the bug', body: 'Here is something for the trouble.', rewards: { coins: 300 } }, owner.sid);
eq(toOne.status, 200, JSON.stringify(toOne.body));
const plySid = /pp_sid=([^;]+)/.exec((await worker.fetch(new Request('https://poke-pack.rip/api/auth/signin', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://poke-pack.rip' }, body: JSON.stringify({ handle: 'playerone', password: 'hunter22' }) }), env)).headers.get('set-cookie'))[1];
const box = await call('/api/mail', 'GET', null, plySid);
eq(box.status, 200);
const msg = box.body.mail.find((m) => m.subject === 'Sorry about the bug');
ok(msg && msg.gift && !msg.gift.claimed && box.body.unread >= 1, 'the player has the message and its gift');
ok(!(await call('/api/mail', 'GET', null, other.sid)).body.mail.some((m) => m.id === msg.id), 'nobody else sees it');
eq((await call('/api/mail/claim', 'POST', { id: msg.id }, other.sid)).status, 404, "someone else can't claim it");
const before1 = coinsOf(ply.id);
const claim = await call('/api/mail/claim', 'POST', { id: msg.id }, plySid);
eq(claim.status, 200, JSON.stringify(claim.body));
eq(coinsOf(ply.id), before1 + 300, 'gift paid');
eq((await call('/api/mail/claim', 'POST', { id: msg.id }, plySid)).status, 409, 'only once');
const giftCode = db.prepare("SELECT c.code FROM promo_codes c JOIN promos p ON p.id = c.promo_id WHERE p.kind = 'mail' LIMIT 1").get().code;
eq((await call('/api/redeem', 'POST', { code: giftCode }, other.sid)).status, 400, "a gift's code doesn't work on /redeem");
ok(!(await call('/api/admin/promos', 'GET', null, owner.sid)).body.promos.some((p) => p.kind === 'mail'), 'gifts stay out of the promo list');
await call('/api/mail/read', 'POST', { id: msg.id }, plySid);
ok((await call('/api/mail', 'GET', null, plySid)).body.mail.find((m) => m.id === msg.id).read, 'marked read');

const all = await call('/api/admin/mail', 'POST', { to: 'everyone', subject: 'Big update', body: 'New sets are out.' }, owner.sid);
eq(all.status, 200);
ok((await call('/api/mail', 'GET', null, other.sid)).body.mail.some((m) => m.subject === 'Big update'), 'mail to everyone');
const sent = await call('/api/admin/mail', 'GET', null, owner.sid);
eq(sent.body.mail.find((m) => m.subject === 'Sorry about the bug').claims, 1, 'the panel sees the claim');

const ga = await call('/api/admin/giveaways', 'POST', { name: 'Weekend', winners: 2, activeDays: 30, rewards: { coins: 1000 } }, owner.sid);
eq(ga.status, 200, JSON.stringify(ga.body));
eq(ga.body.done.winners.length, 2, 'two winners');
ok(!ga.body.done.winners.includes('polar'), 'never the owner');
const winner = ga.body.done.winners[0];
const winnerRow = db.prepare('SELECT id FROM users WHERE handle = ?').get(winner);
ok(db.prepare('SELECT 1 FROM site_mail WHERE to_id = ? AND giveaway_id IS NOT NULL').get(winnerRow.id), 'winners get mail');
eq((await call('/api/admin/giveaways', 'POST', { name: 'Nope', winners: 1, activeDays: 30 }, owner.sid)).status, 400, 'a giveaway needs a prize');

const rp = await call('/api/report', 'POST', { handle: 'someone', reason: 'scam', note: 'took my cards', where: 'trade' }, plySid);
eq(rp.status, 200, JSON.stringify(rp.body));
eq((await call('/api/report', 'POST', { handle: 'playerone', reason: 'scam' }, plySid)).status, 400, 'no reporting yourself');
eq((await call('/api/report', 'POST', { handle: 'someone', reason: 'bogus' }, plySid)).status, 400, 'a real reason');
const reps = await call('/api/admin/reports', 'GET', null, owner.sid);
ok(reps.body.open === 1 && reps.body.reports[0].target === 'someone' && reps.body.reports[0].note === 'took my cards', 'report inbox');
eq((await call(`/api/admin/reports/${reps.body.reports[0].id}`, 'POST', { status: 'done', outcome: 'warned' }, owner.sid)).status, 200);
eq((await call('/api/admin/reports', 'GET', null, owner.sid)).body.open, 0, 'handled');
eq((await call('/api/admin/stats', 'GET', null, owner.sid)).body.stats.openReports, 0);

const alts = await call('/api/admin/alts', 'GET', null, owner.sid);
eq(alts.status, 200, JSON.stringify(alts.body));
ok(alts.body.alts.some((p) => [p.a, p.b].includes('guesser') && [p.a, p.b].includes('friendo')), 'the coinflip feeder pair shows as maybe one person');

const ch = await call('/api/admin/discord', 'GET', null, owner.sid);
ok(ch.body.channels.every((c) => !c.ready), 'no webhooks in tests');
eq((await call('/api/admin/discord', 'POST', { channel: 'pulls', text: 'Hello' }, owner.sid)).status, 400, 'not set up: refused');

// ---- Drop 3b: price checker and lock, bots, rollbacks ------------------------------------------------------------
const pc = await call('/api/admin/price?id=me5-87', 'GET', null, owner.sid);
eq(pc.status, 200, JSON.stringify(pc.body));
eq(pc.body.lock, null);
eq((await call('/api/admin/price/lock', 'POST', { id: 'me5-87', coins: 123.45 }, owner.sid)).status, 400, 'a lock needs a reason');
const lk = await call('/api/admin/price/lock', 'POST', { id: 'me5-87', coins: 123.45, reason: 'price feed glitch' }, owner.sid);
eq(lk.status, 200, JSON.stringify(lk.body));
eq(lk.body.lock.coins, 123.45, 'locked');
eq(lk.body.sell, 123.45, 'selling pays the locked price');
const latest = await call('/api/prices/latest', 'GET');
eq(latest.body.sets.me5.cards['me5-87'], 123.45, 'the page gets the locked price too');
ok(Object.keys(latest.body.sets.me5.cards).length >= 1 && latest.body.sets.me5.sealed, 'a well formed price row');
eq((await call('/api/admin/locks', 'GET', null, owner.sid)).body.locks[0].id, 'me5-87');
const ul = await call('/api/admin/price/unlock', 'POST', { id: 'me5-87' }, owner.sid);
eq(ul.body.lock, null, 'unlocked');
ok(ul.body.sell !== 123.45, 'back to the market price');

// Bots: pausing the coinflip bot refuses only calling the bot.
await call('/api/admin/site/paused', 'POST', { key: 'bot-flip', paused: true }, owner.sid);
const botFlip = await call('/api/casino/coinflips/bot', 'POST', { stake: [] }, other.sid);
eq(botFlip.status, 503, 'coinflip bot paused');
ok(/Coinflip bot/.test(botFlip.body.error), 'says which bot');
ok((await call('/api/casino/coinflips', 'POST', { stake: [] }, other.sid)).status !== 503, 'player flips still go');
await call('/api/admin/site/paused', 'POST', { key: 'bot-flip', paused: false }, owner.sid);

// Rollback a trade: playerone gave a card to someone for 50 coins.
await call('/api/trades', 'GET', null, other.sid); // the trades tables
for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'trades'").all()) db.exec(`DROP TRIGGER "${name}"`);
db.prepare('UPDATE profiles SET coins = 500 WHERE user_id IN (?, ?)').run(ply.id, other.id);
db.prepare("INSERT INTO cards (user_id, card_id, qty, reverse_qty) VALUES (?, 'me5-1', 1, 0) ON CONFLICT(user_id, card_id) DO UPDATE SET qty = 1, reverse_qty = 0").run(other.id);
db.prepare("DELETE FROM cards WHERE user_id = ? AND card_id = 'me5-1'").run(ply.id);
db.prepare(`INSERT INTO trades (id, from_id, to_id, request_id, status, give_cards, give_coins, take_coins, give_value, take_value, created_at, expires_at, closed_at)
  VALUES ('aaaaaaaaaaaaaaaaaaaa', ?, ?, 'r', 'accepted', '[{"id":"me5-1","qty":1,"rev":0,"name":"Card"}]', 0, 5000, 100, 5000, ?, ?, ?)`).run(ply.id, other.id, Date.now(), Date.now(), Date.now());
db.prepare('UPDATE profiles SET coins = coins + 50 WHERE user_id = ?').run(ply.id);
db.prepare('UPDATE profiles SET coins = coins - 50 WHERE user_id = ?').run(other.id);
const tp = await call('/api/admin/rollback/trade?id=aaaaaaaaaaaaaaaaaaaa', 'GET', null, owner.sid);
eq(tp.status, 200, JSON.stringify(tp.body));
ok(tp.body.possible, 'can be rolled back');
eq((await call('/api/admin/rollback/trade', 'POST', { id: 'aaaaaaaaaaaaaaaaaaaa' }, owner.sid)).status, 400, 'needs a reason');
const tr2 = await call('/api/admin/rollback/trade', 'POST', { id: 'aaaaaaaaaaaaaaaaaaaa', reason: 'scam report' }, owner.sid);
eq(tr2.status, 200, JSON.stringify(tr2.body));
eq(qtyOf(ply.id, 'me5-1').qty, 1, 'card back to the giver');
eq(qtyOf(other.id, 'me5-1').qty, 0, 'and gone from the receiver');
eq([coinsOf(ply.id), coinsOf(other.id)], [500, 500], 'coins back');
eq((await call('/api/admin/rollback/trade', 'POST', { id: 'aaaaaaaaaaaaaaaaaaaa', reason: 'again' }, owner.sid)).status, 409, 'only once');

// Rollback a pack: refund and take the cards; refused once a card is gone.
db.prepare(`INSERT INTO pack_log (user_id, set_id, wrapper_id, cost, cards, at) VALUES (?, 'me5', 'w', 4.5, '[{"id":"me5-87","reverse":false},{"id":"me5-87","reverse":false}]', ?)`).run(ply.id, Date.now());
const packId = db.prepare('SELECT MAX(id) AS id FROM pack_log').get().id;
db.prepare("UPDATE cards SET qty = 2, reverse_qty = 0 WHERE user_id = ? AND card_id = 'me5-87'").run(ply.id);
const pp = await call(`/api/admin/rollback/pack?id=${packId}`, 'GET', null, owner.sid);
ok(pp.body.possible && pp.body.cards.length === 2, 'pack can be rolled back');
const before2 = coinsOf(ply.id);
eq((await call('/api/admin/rollback/pack', 'POST', { id: packId, reason: 'charged twice' }, owner.sid)).status, 200);
eq(coinsOf(ply.id), before2 + 4.5, 'refunded');
eq(qtyOf(ply.id, 'me5-87').qty, 0, 'cards taken back');
db.prepare(`INSERT INTO pack_log (user_id, set_id, wrapper_id, cost, cards, at) VALUES (?, 'me5', 'w', 4.5, '[{"id":"me5-87","reverse":false}]', ?)`).run(ply.id, Date.now());
const pack2 = db.prepare('SELECT MAX(id) AS id FROM pack_log').get().id;
const sold = await call('/api/admin/rollback/pack', 'POST', { id: pack2, reason: 'test' }, owner.sid);
eq(sold.status, 409, 'refused when the card is gone');
eq(coinsOf(ply.id), before2 + 4.5, 'and nothing moved');
const det = await call('/api/admin/players/playerone', 'GET', null, owner.sid);
ok(det.body.packs[0].id === pack2, 'pack ids on the player page');

// ---- Drop 3c: pull rates and pack sales --------------------------------------------------------------------------
eq((await call('/api/admin/odds?set=me5', 'GET', null, other.sid)).status, 404, 'not for players');
const ov = await call('/api/admin/odds?set=me5', 'GET', null, owner.sid);
eq(ov.status, 200, JSON.stringify(ov.body));
eq(ov.body.slots.map((x) => x.pool), ['rare-slot', 'art-slot'], 'the two table slots');
ok(ov.body.now.returnPct > 0 && ov.body.now.cost > 0, 'a return for today');
ok((await call('/api/admin/odds', 'GET', null, owner.sid)).body.sets.some((x) => x.id === 'me5'), 'the set list');
{ // The worked-out return matches a long run of real rips (sell value of what 20,000 packs pull), within 8%.
  const { ripPack } = await import('../js/engine.js');
  const { sellValue, BASIC_ENERGY } = await import('../js/catalog.js');
  const set = PLAYABLE_SETS.find((x) => x.id === 'me5');
  const raw = JSON.parse(readFileSync(new URL('..' + (set.dataFile.startsWith('/') ? '' : '/') + set.dataFile, import.meta.url), 'utf8'));
  const cards = [...raw, ...BASIC_ENERGY];
  let total = 0;
  for (let i = 0; i < 20000; i += 1) for (const c of ripPack(set, cards)) total += sellValue(c);
  const sampled = total / 20000;
  ok(Math.abs(sampled - ov.body.now.avg) / sampled < 0.08, `worked-out return ${ov.body.now.avg} vs sampled ${sampled.toFixed(3)}`);
}
const rich = { 4: [['rare', 0], ['double', 0], ['ultra', 100]] };
const tryRich = await call('/api/admin/odds/preview', 'POST', { set: 'me5', tables: rich }, owner.sid);
eq(tryRich.status, 200, JSON.stringify(tryRich.body));
ok(tryRich.body.returnPct > ov.body.now.returnPct, `all ultras return more (${tryRich.body.returnPct} > ${ov.body.now.returnPct})`);
eq((await call('/api/admin/odds/preview', 'POST', { set: 'me5', tables: { 4: [['gold', 50]] } }, owner.sid)).status, 400, 'only the slot\'s own pulls');
eq((await call('/api/admin/odds/preview', 'POST', { set: 'me5', tables: { 4: [['rare', 0]] } }, owner.sid)).status, 400, 'something has to be possible');
const rareSlot = PLAYABLE_SETS.find((x) => x.id === 'me5').slots[4];
const normal = rareSlot.table;
const saved = await call('/api/admin/odds', 'POST', { set: 'me5', tables: { 4: [['rare', 1], ['double', 1], ['ultra', 2]], 5: ov.body.slots[1].now } }, owner.sid);
eq(saved.status, 200, JSON.stringify(saved.body));
ok(saved.body.slots[0].changed, 'marked changed');
ok(!saved.body.slots[1].changed, 'a slot left alone stays normal');
eq(rareSlot.table, [['rare', 0.25], ['double', 0.25], ['ultra', 0.5]], 'scaled to 100% and in force on the set');
eq((await call('/api/site', 'GET')).body.odds.me5[4], [['rare', 0.25], ['double', 0.25], ['ultra', 0.5]], 'the page gets the same rates');
const auditOdds = (await call('/api/admin/audit', 'GET', null, owner.sid)).body.log[0];
eq([auditOdds.action, auditOdds.target], ['odds.set', 'me5'], 'audited');
db.prepare('UPDATE profiles SET coins = 1000 WHERE user_id = ?').run(other.id);
const ripOdds = await call('/api/packs/rip', 'POST', { setId: 'me5' }, other.sid);
eq(ripOdds.status, 200, JSON.stringify(ripOdds.body));
eq((await call('/api/admin/odds/reset', 'POST', { set: 'me5' }, owner.sid)).status, 200);
eq(rareSlot.table, normal, 'back to the normal rates');
eq((await call('/api/site', 'GET')).body.odds.me5, undefined, 'and the page too');

// Sales: half off me5 packs, charged and shown; ending it puts the price back.
const listCost = ripOdds.body.cost;
eq((await call('/api/admin/sales', 'POST', { set: 'me5', pct: 95, until: Date.now() + 3600e3 }, owner.sid)).status, 400, 'at most 90% off');
eq((await call('/api/admin/sales', 'POST', { set: 'me5', pct: 50 }, owner.sid)).status, 400, 'needs an end');
const sale = await call('/api/admin/sales', 'POST', { set: 'me5', pct: 50, until: Date.now() + 3600e3 }, owner.sid);
eq(sale.status, 200, JSON.stringify(sale.body));
eq(sale.body.sales[0].state, 'on');
eq((await call('/api/site', 'GET')).body.sales.length, 1, 'the page gets the sale');
const coinsBefore = coinsOf(other.id);
const ripSale = await call('/api/packs/rip', 'POST', { setId: 'me5' }, other.sid);
eq(ripSale.status, 200, JSON.stringify(ripSale.body));
eq(ripSale.body.cost, Math.round(listCost * 50) / 100, 'half price');
ok(Math.abs(coinsOf(other.id) - (coinsBefore - ripSale.body.cost)) < 0.001, `charged the sale price (${coinsBefore} -> ${coinsOf(other.id)})`);
const later = await call('/api/admin/sales', 'POST', { set: '*', pct: 10, from: Date.now() + 3600e3, until: Date.now() + 7200e3 }, owner.sid);
eq(later.body.sales[0].state, 'scheduled', 'a sale can start later');
eq((await call('/api/packs/rip', 'POST', { setId: 'me5' }, other.sid)).body.cost, Math.round(listCost * 50) / 100, 'a later sale does nothing yet');
await call('/api/admin/sales/end', 'POST', { id: later.body.sales[1].id }, owner.sid);
eq((await call('/api/packs/rip', 'POST', { setId: 'me5' }, other.sid)).body.cost, listCost, 'full price once it ends');
const auditSale = (await call('/api/admin/audit', 'GET', null, owner.sid)).body.log[0];
eq(auditSale.action, 'sale.end', 'audited');

// ---- Drop 4a: economy, whales and newbies, errors ----------------------------------------------------------------
eq((await call('/api/admin/economy', 'GET', null, other.sid)).status, 404, 'not for players');
// Every pack so far moved two days back (pack_log ids rise with time, which the day counts rely on), then one ripped today.
db.prepare('UPDATE pack_log SET at = at - ?').run(2 * 86_400_000);
db.prepare(`INSERT INTO pack_log (user_id, set_id, wrapper_id, cost, cards, at) VALUES (?, 'me5', 'w', 7, '[]', ?)`).run(other.id, Date.now());
const econ = await call('/api/admin/economy?days=30', 'GET', null, owner.sid);
eq(econ.status, 200, JSON.stringify(econ.body));
const todayRow = econ.body.rows.at(-1);
eq(todayRow.day, new Date().toISOString().slice(0, 10), 'today is recorded');
ok(todayRow.coins > 0 && todayRow.players > 0 && todayRow.active > 0, 'with coins held, players and who played');
ok(econ.body.rows.length > 1, 'earlier days filled in');
const twoAgo = econ.body.rows.find((r) => r.day === new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10));
ok(twoAgo && twoAgo.packs >= 1 && twoAgo.coins == null, 'an earlier day has its packs, and no made-up coins');
const { recordEconomy } = await import('../worker/admin-insights.js');
await recordEconomy(env);
eq(db.prepare('SELECT COUNT(*) AS n FROM econ_daily WHERE day = ?').get(todayRow.day).n, 1, 'one row a day');
const topView = await call('/api/admin/players-top', 'GET', null, owner.sid);
eq(topView.status, 200, JSON.stringify(topView.body));
ok(topView.body.rich.length > 0 && topView.body.rich.every((p, i, a) => !i || a[i - 1].coins >= p.coins), 'richest first');
ok(topView.body.rich.every((p) => p.handle !== 'claude' || true) && topView.body.fresh.length > 0, 'newest players');
ok(topView.body.spenders.some((p) => p.handle === other.handle || p.packs > 0), 'spenders from the pack log');
ok(typeof topView.body.cameBack.joined === 'number', 'came-back figure');

const pe = await call('/api/errors', 'POST', { message: 'TypeError: x is undefined', stack: 'at render (app.js:1:2)', path: '/packs/me5' });
eq(pe.status, 200);
await call('/api/errors', 'POST', { message: 'TypeError: x is undefined', stack: 'at render (app.js:1:2)', path: '/packs/me5' });
await call('/api/errors', 'POST', { message: 'Script error.' });
const { recordError } = await import('../worker/admin-insights.js');
await recordError(env, { source: 'server', place: 'POST /api/packs/rip', message: 'D1_ERROR: boom', stack: 'Error: boom' });
eq((await call('/api/admin/errors', 'GET', null, other.sid)).status, 404, 'error feed is owner only');
const ev = await call('/api/admin/errors', 'GET', null, owner.sid);
eq(ev.body.errors.length, 2, 'grouped, and cross-origin noise dropped');
eq(ev.body.errors.find((r) => r.source === 'page').count, 2, 'counted');
const cleared = await call('/api/admin/errors/clear', 'POST', { key: ev.body.errors[0].key }, owner.sid);
eq(cleared.body.errors.length, 1, 'one marked done');
eq((await call('/api/admin/audit', 'GET', null, owner.sid)).body.log[0].action, 'errors.clear', 'audited');

// ---- Drop 4b: boosts, card editor, backups ------------------------------------------------------------------------
{
  const { jarState } = await import('../js/bank.js');
  const { gradingFee } = await import('../js/grading-rules.js');
  const { sellValue: sv } = await import('../js/catalog.js');
  eq((await call('/api/admin/boosts', 'GET', null, other.sid)).status, 404, 'boosts are owner only');
  const card87 = (await call('/api/admin/card?id=me5-87', 'GET', null, owner.sid)).body;
  const feeBefore = gradingFee({ ...card87.card, market: undefined, id: 'me5-87', rarity: card87.card.rarity });
  const rateBefore = jarState({ level: 1, now: Date.now() }).rate;
  eq((await call('/api/admin/boosts', 'POST', { kind: 'jar', value: 5, until: Date.now() + 3600e3 }, owner.sid)).status, 400, 'jar boost is 3x at most');
  eq((await call('/api/admin/boosts', 'POST', { kind: 'xp', value: 2, until: Date.now() + 3600e3 }, owner.sid)).status, 400, 'only the kinds there are');
  eq((await call('/api/admin/boosts', 'POST', { kind: 'jar', value: 2, until: Date.now() + 40 * 86_400_000 }, owner.sid)).status, 400, 'a month at most');
  const jb = await call('/api/admin/boosts', 'POST', { kind: 'jar', value: 2, until: Date.now() + 3600e3 }, owner.sid);
  eq(jb.status, 200, JSON.stringify(jb.body));
  eq(jarState({ level: 1, now: Date.now() }).rate, rateBefore * 2, 'the jar fills twice as fast');
  const gb = await call('/api/admin/boosts', 'POST', { kind: 'grading', value: 50, until: Date.now() + 3600e3, note: 'Half price grading' }, owner.sid);
  eq(gb.body.boosts[0].note, 'Half price grading');
  eq(jb.body.boosts[0].note, 'Coin jar fills 2x as fast', 'a note written for you');
  ok(Math.abs(gradingFee({ ...card87.card, market: undefined, id: 'me5-87', rarity: card87.card.rarity }) - Math.round(feeBefore * 50) / 100) <= 0.01, 'grading half price');
  const siteB = (await call('/api/site', 'GET')).body;
  eq(siteB.boosts.length, 2, 'the page gets the boosts');
  for (const b of gb.body.boosts) await call('/api/admin/boosts/end', 'POST', { id: b.id }, owner.sid);
  eq(jarState({ level: 1, now: Date.now() }).rate, rateBefore, 'jar back to normal');
  eq((await call('/api/admin/audit', 'GET', null, owner.sid)).body.log[0].action, 'boost.end', 'audited');
  void sv;

  // Card editor: rarity and out of packs, laid on the loaded cards; undo puts them back.
  eq((await call('/api/admin/card?id=me5-87', 'GET', null, other.sid)).status, 404, 'card editor is owner only');
  ok(card87.rarities.length > 1 && card87.own.name === card87.card.name, 'the card and its set\'s rarities');
  const other87 = card87.rarities.find((r) => r !== card87.card.rarity);
  eq((await call('/api/admin/card', 'POST', { id: 'me5-87', name: card87.card.name, rarity: card87.card.rarity, pullWeight: '', reason: 'nothing' }, owner.sid)).status, 400, 'refuses no change');
  eq((await call('/api/admin/card', 'POST', { id: 'me5-87', rarity: 'Made Up', reason: 'test' }, owner.sid)).status, 400, 'only rarities the set has');
  eq((await call('/api/admin/card', 'POST', { id: 'me5-87', name: 'Fixed Name', reason: 'x' }, owner.sid)).status, 400, 'needs a reason');
  const fixed = await call('/api/admin/card', 'POST', { id: 'me5-87', name: 'Fixed Name', rarity: other87, pullWeight: '', noPack: true, reason: 'typo in data' }, owner.sid);
  eq(fixed.status, 200, JSON.stringify(fixed.body));
  eq([fixed.body.card.name, fixed.body.card.rarity, fixed.body.card.noPack], ['Fixed Name', other87, true], 'in force');
  eq(fixed.body.own.name, card87.card.name, 'its own name kept');
  eq((await call('/api/site', 'GET')).body.cards['me5-87'].name, 'Fixed Name', 'the page gets the fix');
  eq((await call('/api/admin/cards', 'GET', null, owner.sid)).body.cards[0].id, 'me5-87', 'listed');
  // Out of packs: 40 rips never pull it.
  db.prepare('UPDATE profiles SET coins = 5000 WHERE user_id = ?').run(other.id);
  let pulled87 = 0;
  for (let i = 0; i < 40; i += 1) {
    const r = await call('/api/packs/rip', 'POST', { setId: 'me5' }, other.sid);
    if (r.status === 200) pulled87 += r.body.cards.filter((c) => c.id === 'me5-87').length;
  }
  eq(pulled87, 0, 'a card out of packs never pulls');
  const undone = await call('/api/admin/card/reset', 'POST', { id: 'me5-87' }, owner.sid);
  eq([undone.body.card.name, undone.body.card.rarity, undone.body.card.noPack], [card87.card.name, card87.card.rarity, false], 'undo puts it back');
  eq((await call('/api/admin/audit', 'GET', null, owner.sid)).body.log[0].action, 'card.reset', 'audited');

  // Backups: owner only, no secrets, pages through.
  eq((await call('/api/admin/backup', 'GET', null, other.sid)).status, 404, 'backups are owner only');
  const bv = await call('/api/admin/backup', 'GET', null, owner.sid);
  ok(bv.body.tables.some((t) => t.table === 'users' && t.rows > 0) && !bv.body.tables.some((t) => t.table === 'sessions'), 'tables, without sessions');
  const bu = await call('/api/admin/backup/users', 'GET', null, owner.sid);
  ok(bu.body.rows.length > 0 && bu.body.columns.includes('handle') && !bu.body.columns.includes('password_hash'), 'no password hashes');
  ok(!JSON.stringify(bu.body).includes('password'), 'nothing about passwords at all');
  eq((await call('/api/admin/backup/sessions', 'GET', null, owner.sid)).status, 404, 'sessions never');
  eq((await call('/api/admin/backup/user_totp', 'GET', null, owner.sid)).status, 404, 'two-step keys never');
  eq((await call('/api/admin/audit', 'GET', null, owner.sid)).body.log[0].action, 'backup.download', 'downloads are logged');
}

console.log(`admin + promos ok (${checks} checks)`);
