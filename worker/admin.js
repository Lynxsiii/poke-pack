/* The owner's admin panel (/admin), server side: every /api/admin route answers only the site owner.

   Who the owner is: the account worker/test-mode.js isTestAdmin pins (handle @polar, then pinned by id the first time
   test mode was used, so a later @polar who is somebody else gets nothing). The check runs on the account that signed
   in (requireRealUser), never on the test account, so the panel works the same with test mode on. Anyone else gets a
   plain 404, the same answer as a route that doesn't exist. A POST from another origin is refused.

   Everything the panel changes is written to admin_audit (who, what, which, the details), read back at
   GET /api/admin/audit. Tables are made at runtime and only added to.

   Routes:
     GET  /api/admin                         { owner: true, stats }
     GET  /api/admin/stats                   live numbers
     GET  /api/admin/audit                   the last 200 actions
     GET  /api/admin/beta                    invite codes and who joined
     POST /api/admin/beta/codes              { count, uses, note } make codes
     POST /api/admin/beta/codes/off          { code } turn one off
     POST /api/admin/beta/members/remove     { handle } take the beta away
     GET  /api/admin/promos                  every promo
     POST /api/admin/promos                  make one (worker/promos.js createPromo)
     GET  /api/admin/promos/<id>             codes, log, stats
     POST /api/admin/promos/<id>             { enabled, name, startsAt, endsAt, maxUses }
     POST /api/admin/promos/codes/off        { code, off }
     GET  /api/admin/redemptions             the last 100 redemptions
     GET  /api/admin/catalog?set=<id>        a set's sealed products, the sleeves and coins, the binder editions (for the prize picker)
     GET  /api/admin/card?id=<id>            one card's name, for the prize picker
   Players, site switches and casino watch: worker/admin-players.js (routes listed there).
   Mail, giveaways, reports, alts, Discord: worker/admin-mail.js (routes listed there).
   Price checker and lock, rollbacks: worker/admin-tools.js (routes listed there). */
import { PLAYABLE_SETS, sealedOffers, promoOffers } from '../js/catalog.js';
import { BINDER_EDITIONS } from '../js/binder-looks.js';
import { isTestAdmin } from './test-mode.js';
import { sentMail, sendMail, listGiveaways, runGiveaway, listReports, setReport, openReportCount, findAlts, discordChannels, discordPost } from './admin-mail.js';
import { backupView, backupPage } from './admin-backups.js';
import { cardView, saveCard, resetCard, cardsList } from './admin-cards.js';
import { boostsView, addBoost, endBoost } from './admin-boosts.js';
import { economyView, topPlayers, errorsView, clearErrors, recordEconomy } from './admin-insights.js';
import { oddsView, oddsPreview, saveOdds, resetOdds, salesView, addSale, endSale } from './admin-shop.js';
import { priceCheck, lockPrice, unlockPrice, listLocks, tradePreview, rollbackTrade, packPreview, rollbackPack } from './admin-tools.js';
import { searchPlayers, playerDetail, adjustPlayer, setSanction, liftSanction, siteView, setBanner, setMaintenance, setPaused, casinoWatch } from './admin-players.js';
import { ensureBetaSchema, cleanCode, randInt } from './beta.js';
import { loadGearCatalog } from './gear.js';
import {
  ensurePromoSchema, listPromos, createPromo, updatePromo, promoDetail, setCodeDisabled, recentRedemptions, rewardSummary,
} from './promos.js';

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const DAY = 86_400_000;

const DDL = [
  `CREATE TABLE IF NOT EXISTS admin_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, actor_id TEXT NOT NULL,
    actor TEXT, action TEXT NOT NULL, target TEXT, detail TEXT)`,
  'CREATE INDEX IF NOT EXISTS admin_audit_at ON admin_audit (at)',
  'CREATE TABLE IF NOT EXISTS admin_state (key TEXT PRIMARY KEY, value TEXT, at INTEGER NOT NULL)',
];
let ready = false;
export const resetAdminSchemaCache = () => { ready = false; };
export async function ensureAdminSchema(env) {
  if (ready) return;
  await env.DB.batch(DDL.map((sql) => env.DB.prepare(sql)));
  ready = true;
}

/** True for the site owner's real account (see the top of this file). */
export async function isOwner(env, user) {
  if (!user?.id) return false;
  return isTestAdmin(env, user);
}

export function auditStmt(env, user, action, target = null, detail = null) {
  return env.DB.prepare('INSERT INTO admin_audit (at, actor_id, actor, action, target, detail) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(Date.now(), user?.id || 'system', user?.handle || 'system', action, target == null ? null : String(target).slice(0, 200),
      detail == null ? null : JSON.stringify(detail).slice(0, 4000));
}

// ---- Beta codes ---------------------------------------------------------------------------------------------------
/* Noah, 2026-11-29 05:35 UTC: the beta codes he had out went to a friend, so every code made before then is turned off
   once, and a fresh set is made for him. Players who already joined keep the beta (users.beta); he can take it away
   per player in the panel. Runs from the cron, the join route and the panel, whichever comes first; the marker row makes
   the new codes and the audit line happen once. */
export const BETA_RESET_KEY = 'beta-reset-2026-11-29';
export const BETA_RESET_CUTOFF = Date.parse('2026-11-29T05:35:34Z');
const BETA_FRESH = 5;
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const makeBetaCode = () => `BETA-${Array.from({ length: 6 }, () => CODE_CHARS[randInt(CODE_CHARS.length)]).join('')}`;

let betaResetDone = false;
export async function retireOldBetaCodes(env) {
  if (betaResetDone) return;
  await ensureBetaSchema(env);
  await ensureAdminSchema(env);
  // Idempotent: anything older than the cutoff is off, however many times this runs.
  await env.DB.prepare('UPDATE beta_codes SET revoked = 1 WHERE created_at < ? AND revoked = 0').bind(BETA_RESET_CUTOFF).run();
  const mark = await env.DB.prepare('INSERT OR IGNORE INTO admin_state (key, value, at) VALUES (?, ?, ?)').bind(BETA_RESET_KEY, 'done', Date.now()).run();
  if (mark?.meta?.changes) {
    const old = (await env.DB.prepare('SELECT code, uses, max_uses FROM beta_codes WHERE created_at < ?').bind(BETA_RESET_CUTOFF).all()).results || [];
    const now = Date.now();
    const owner = (await env.DB.prepare("SELECT owner_id FROM test_mode LIMIT 1").first().catch(() => null))?.owner_id || 'owner';
    const made = [];
    for (let i = 0; i < BETA_FRESH; i += 1) {
      const code = makeBetaCode();
      const r = await env.DB.prepare('INSERT OR IGNORE INTO beta_codes (code, max_uses, note, created_by, created_at) VALUES (?, 1, ?, ?, ?)')
        .bind(code, 'New set, 29 Nov', owner, now).run();
      if (r?.meta?.changes) made.push(code);
    }
    await auditStmt(env, { id: 'system', handle: 'system' }, 'beta.reset', null,
      { turnedOff: old.map((c) => `${c.code} (${c.uses}/${c.max_uses} used)`), made: made.length }).run();
  }
  betaResetDone = true;
}
export const resetBetaResetCache = () => { betaResetDone = false; };

async function betaView(env) {
  await retireOldBetaCodes(env);
  const codes = (await env.DB.prepare('SELECT code, max_uses, uses, note, created_at, revoked FROM beta_codes ORDER BY created_at DESC LIMIT 300').all()).results || [];
  const members = (await env.DB.prepare(`SELECT m.code, m.joined_at, u.handle, u.beta FROM beta_members m LEFT JOIN users u ON u.id = m.user_id
    ORDER BY m.joined_at DESC LIMIT 300`).all()).results || [];
  return {
    codes: codes.map((r) => ({ code: r.code, maxUses: r.max_uses, uses: r.uses, note: r.note || '', createdAt: r.created_at, off: Boolean(r.revoked) })),
    members: members.filter((m) => m.handle).map((m) => ({ handle: m.handle, code: m.code, joinedAt: m.joined_at, active: Number(m.beta) === 1 })),
  };
}

// ---- Stats -------------------------------------------------------------------------------------------------------------
/** The first pack_log id at or after `at`, by halving on the primary key (pack_log has no index on `at`). */
async function firstPackIdSince(env, at) {
  const top = (await env.DB.prepare('SELECT MAX(id) AS id FROM pack_log').first())?.id || 0;
  let lo = 1; let hi = top + 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const row = await env.DB.prepare('SELECT at FROM pack_log WHERE id >= ? ORDER BY id LIMIT 1').bind(mid).first();
    if (!row || row.at >= at) hi = mid; else lo = mid + 1;
  }
  return lo;
}

export async function liveStats(env) {
  const now = Date.now();
  const real = "COALESCE(tester, 0) = 0 AND id NOT LIKE 'tm\\_%' ESCAPE '\\'";
  const one = (sql, ...args) => env.DB.prepare(sql).bind(...args).first().catch(() => null);
  const since = await firstPackIdSince(env, now - DAY).catch(() => null);
  const [players, joined1, joined7, active1h, active24, active7, online, coins, packs, redeemed, beta, reports] = await Promise.all([
    one(`SELECT COUNT(*) AS n FROM users WHERE ${real}`),
    one(`SELECT COUNT(*) AS n FROM users WHERE ${real} AND created_at >= ?`, now - DAY),
    one(`SELECT COUNT(*) AS n FROM users WHERE ${real} AND created_at >= ?`, now - 7 * DAY),
    one(`SELECT COUNT(*) AS n FROM users WHERE ${real} AND last_played >= ?`, now - 3_600_000),
    one(`SELECT COUNT(*) AS n FROM users WHERE ${real} AND last_played >= ?`, now - DAY),
    one(`SELECT COUNT(*) AS n FROM users WHERE ${real} AND last_played >= ?`, now - 7 * DAY),
    one('SELECT COUNT(*) AS n FROM presence p JOIN users u ON u.id = p.user_id WHERE p.seen_at >= ? AND COALESCE(u.tester, 0) = 0', now - 90_000),
    one(`SELECT ROUND(SUM(p.coins), 2) AS n, ROUND(AVG(p.coins), 2) AS avg FROM profiles p JOIN users u ON u.id = p.user_id
      WHERE COALESCE(u.tester, 0) = 0 AND u.id NOT LIKE 'tm\\_%' ESCAPE '\\'`),
    since == null ? null : one(`SELECT COUNT(*) AS n, ROUND(SUM(cost), 2) AS spent, COUNT(DISTINCT user_id) AS rippers FROM pack_log
      WHERE id >= ? AND user_id NOT LIKE 'tm\\_%' ESCAPE '\\'`, since),
    one('SELECT COUNT(*) AS n FROM promo_redemptions WHERE at >= ? AND test = 0', now - DAY),
    one('SELECT COUNT(*) AS n FROM users WHERE beta = 1'),
    one("SELECT COUNT(*) AS n FROM player_reports WHERE status = 'open'"),
  ]);
  const n = (row, key = 'n') => Number(row?.[key] || 0);
  return {
    at: now,
    players: n(players), joinedToday: n(joined1), joinedWeek: n(joined7),
    activeHour: n(active1h), activeDay: n(active24), activeWeek: n(active7), online: n(online),
    coins: n(coins), avgCoins: n(coins, 'avg'),
    packsDay: n(packs), packCoinsDay: n(packs, 'spent'), rippersDay: n(packs, 'rippers'), openReports: n(reports),
    redeemedDay: n(redeemed), betaMembers: n(beta),
  };
}

// ---- Router ------------------------------------------------------------------------------------------------------------
/** deps: { json, requireRealUser, readJson, findCatalogCard, loadSealed, loadProducts, loadSetCards } */
export async function handleAdmin(path, method, request, env, deps) {
  const { json } = deps;
  const notFound = () => json({ error: 'Not found.' }, 404);
  const auth = await deps.requireRealUser(request, env);
  if (auth.response) return notFound();
  const user = auth.user;
  if (!(await isOwner(env, user))) return notFound();
  try {
    await ensureAdminSchema(env);
    let body = {};
    if (method === 'POST') {
      const origin = request.headers.get('origin');
      if (!origin || origin !== new URL(request.url).origin) fail('Use the admin panel on this site.', 403);
      body = (await deps.readJson(request)) || {};
    } else if (method !== 'GET') return notFound();
    const audit = (action, target, detail) => auditStmt(env, user, action, target, detail).run();
    const url = new URL(request.url);
    const sub = path.replace(/^\/api\/admin\/?/, '');

    if (sub === '' && method === 'GET') return json({ owner: true, handle: user.handle, stats: await liveStats(env) });
    if (sub === 'stats' && method === 'GET') return json({ stats: await liveStats(env) });
    if (sub === 'audit' && method === 'GET') {
      const rows = (await env.DB.prepare('SELECT id, at, actor, action, target, detail FROM admin_audit ORDER BY id DESC LIMIT 200').all()).results || [];
      return json({ log: rows.map((r) => ({ ...r, detail: r.detail ? JSON.parse(r.detail) : null })) });
    }

    // Beta
    if (sub === 'beta' && method === 'GET') return json(await betaView(env));
    if (sub === 'beta/codes' && method === 'POST') {
      await retireOldBetaCodes(env);
      const count = Math.trunc(Number(body.count ?? 1));
      const uses = Math.trunc(Number(body.uses ?? 1));
      if (!(count >= 1 && count <= 50)) fail('Make 1 to 50 codes at a time.');
      if (!(uses >= 1 && uses <= 500)) fail('Each code works 1 to 500 times.');
      const note = String(body.note || '').trim().slice(0, 60);
      const now = Date.now();
      const made = [];
      for (let i = 0; i < count; i += 1) {
        const code = makeBetaCode();
        const r = await env.DB.prepare('INSERT OR IGNORE INTO beta_codes (code, max_uses, note, created_by, created_at) VALUES (?, ?, ?, ?, ?)')
          .bind(code, uses, note, user.id, now).run();
        if (r?.meta?.changes) made.push(code);
      }
      await audit('beta.codes.make', null, { made, uses, note });
      return json({ made, ...(await betaView(env)) });
    }
    if (sub === 'beta/codes/off' && method === 'POST') {
      const code = cleanCode(body.code);
      const r = await env.DB.prepare('UPDATE beta_codes SET revoked = 1 WHERE code = ? AND revoked = 0').bind(code).run();
      if (!r?.meta?.changes) fail('No such code, or it was already off.', 404);
      await audit('beta.codes.off', code);
      return json(await betaView(env));
    }
    if (sub === 'beta/members/remove' && method === 'POST') {
      const handle = String(body.handle || '').toLowerCase().replace(/^@/, '');
      const who = await env.DB.prepare('SELECT id FROM users WHERE handle = ?').bind(handle).first();
      if (!who) fail('No player with that handle.', 404);
      if (who.id === user.id) fail("You're the owner; you always have the beta.");
      await env.DB.batch([
        env.DB.prepare('UPDATE users SET beta = 0 WHERE id = ?').bind(who.id),
        env.DB.prepare('DELETE FROM beta_members WHERE user_id = ?').bind(who.id),
      ]);
      await audit('beta.member.remove', `@${handle}`);
      return json(await betaView(env));
    }

    // Promo codes
    if (sub === 'promos' && method === 'GET') return json({ promos: await listPromos(env) });
    if (sub === 'promos' && method === 'POST') {
      const made = await createPromo(env, request, user, body, deps);
      await audit('promo.create', made.name, { id: made.id, kind: body.kind === 'unique' ? 'unique' : 'shared', codes: made.codes.length,
        first: made.codes[0], rewards: made.summary, startsAt: body.startsAt || null, endsAt: body.endsAt || null, maxUses: body.maxUses ?? null });
      return json({ made, promos: await listPromos(env) });
    }
    if (sub === 'promos/codes/off' && method === 'POST') {
      await setCodeDisabled(env, body.code, body.off !== false);
      await audit(body.off === false ? 'promo.code.on' : 'promo.code.off', String(body.code || ''));
      return json({ ok: true });
    }
    const one = sub.match(/^promos\/([a-f0-9]{18})$/);
    if (one && method === 'GET') return json(await promoDetail(env, one[1]));
    if (one && method === 'POST') {
      const { before, after } = await updatePromo(env, one[1], body);
      await audit('promo.update', before.name, { id: one[1], enabled: [before.enabled, Boolean(after.enabled)], startsAt: after.starts_at,
        endsAt: after.ends_at, maxUses: after.max_uses });
      return json(await promoDetail(env, one[1]));
    }
    if (sub === 'redemptions' && method === 'GET') return json({ log: await recentRedemptions(env, 100) });

    // Players
    if (sub === 'players' && method === 'GET') return json({ players: await searchPlayers(env, url.searchParams.get('q') || '') });
    const pl = sub.match(/^players\/([a-z0-9_]{1,16})(?:\/(adjust|sanction|lift))?$/);
    if (pl && !pl[2] && method === 'GET') return json(await playerDetail(env, pl[1]));
    if (pl && pl[2] === 'adjust' && method === 'POST') {
      const done = await adjustPlayer(env, pl[1], body, { ...deps, request });
      await audit('player.adjust', `@${done.handle}`, { reason: done.reason, coins: done.coins, cards: done.cards, coinsBefore: done.coinsBefore, coinsAfter: done.coinsAfter });
      return json({ done, ...(await playerDetail(env, done.handle)) });
    }
    if (pl && pl[2] === 'sanction' && method === 'POST') {
      const done = await setSanction(env, user, pl[1], body);
      await audit(`player.${done.kind}`, `@${done.handle}`, { until: done.until, reason: done.reason });
      return json(await playerDetail(env, done.handle));
    }
    if (pl && pl[2] === 'lift' && method === 'POST') {
      const done = await liftSanction(env, pl[1], body);
      await audit(`player.${done.kind}.lift`, `@${done.handle}`);
      return json(await playerDetail(env, done.handle));
    }

    // Site switches
    if (sub === 'site' && method === 'GET') return json(await siteView(env));
    if (sub === 'site/banner' && method === 'POST') {
      const done = await setBanner(env, body);
      await audit(done.cleared ? 'site.banner.clear' : 'site.banner', null, done.cleared ? null : { text: done.text, tone: done.tone, link: done.link, until: done.until });
      return json(await siteView(env));
    }
    if (sub === 'site/maintenance' && method === 'POST') {
      const done = await setMaintenance(env, body);
      await audit(done.on ? 'site.maintenance.on' : 'site.maintenance.off', null, done.on ? { message: done.message } : null);
      return json(await siteView(env));
    }
    if (sub === 'site/paused' && method === 'POST') {
      const done = await setPaused(env, body);
      await audit(done.paused ? 'site.pause' : 'site.unpause', done.key);
      return json(await siteView(env));
    }

    // Mail, giveaways, reports, alts, Discord (worker/admin-mail.js)
    if (sub === 'mail' && method === 'GET') return json({ mail: await sentMail(env) });
    if (sub === 'mail' && method === 'POST') {
      const done = await sendMail(env, request, user, body, deps);
      await audit('mail.send', done.everyone ? 'everyone' : `@${done.to}`, { subject: done.subject, gift: done.gift });
      return json({ done, mail: await sentMail(env) });
    }
    if (sub === 'giveaways' && method === 'GET') return json({ giveaways: await listGiveaways(env) });
    if (sub === 'giveaways' && method === 'POST') {
      const done = await runGiveaway(env, request, user, body, deps);
      await audit('giveaway.run', done.name, { winners: done.winners, prize: done.prize, pool: done.pool });
      return json({ done, giveaways: await listGiveaways(env) });
    }
    if (sub === 'reports' && method === 'GET') return json({ reports: await listReports(env, url.searchParams.get('status') || 'open'), open: await openReportCount(env) });
    const rep = sub.match(/^reports\/([a-f0-9]{18})$/);
    if (rep && method === 'POST') {
      const done = await setReport(env, rep[1], body);
      await audit(done.status === 'done' ? 'report.done' : 'report.reopen', `@${done.target}`, { outcome: done.outcome });
      return json({ ok: true });
    }
    if (sub === 'alts' && method === 'GET') return json({ alts: await findAlts(env) });
    if (sub === 'discord' && method === 'GET') return json({ channels: discordChannels(env) });
    if (sub === 'discord' && method === 'POST') {
      const done = await discordPost(env, body);
      await audit('discord.post', done.channel, { text: done.text.slice(0, 300) });
      return json({ ok: true, channels: discordChannels(env) });
    }

    // Prices and rollbacks (worker/admin-tools.js)
    if (sub === 'price' && method === 'GET') return json(await priceCheck(env, request, url.searchParams.get('id'), deps));
    if (sub === 'price/lock' && method === 'POST') {
      const done = await lockPrice(env, request, user, body, deps);
      await audit('price.lock', done.id, { name: done.name, coins: done.coins, before: done.before, reason: done.reason });
      return json(await priceCheck(env, request, done.id, deps));
    }
    if (sub === 'price/unlock' && method === 'POST') {
      const done = await unlockPrice(env, body);
      await audit('price.unlock', done.id);
      return json(await priceCheck(env, request, done.id, deps));
    }
    if (sub === 'locks' && method === 'GET') return json({ locks: await listLocks(env, request, deps) });
    if (sub === 'rollback/trade' && method === 'GET') return json(await tradePreview(env, url.searchParams.get('id')));
    if (sub === 'rollback/trade' && method === 'POST') {
      const done = await rollbackTrade(env, user, body);
      await audit('rollback.trade', done.id, { from: done.from, to: done.to, reason: done.reason });
      return json(await tradePreview(env, done.id));
    }
    if (sub === 'rollback/pack' && method === 'GET') return json(await packPreview(env, url.searchParams.get('id')));
    if (sub === 'rollback/pack' && method === 'POST') {
      const done = await rollbackPack(env, user, body);
      await audit('rollback.pack', `@${done.handle}`, { pack: done.id, set: done.set, refund: done.refund, reason: done.reason });
      return json(await packPreview(env, done.id));
    }

    // Economy, whales and newbies, errors (worker/admin-insights.js)
    if (sub === 'economy' && method === 'GET') {
      // The cron fills this in every 10 minutes; the first look after a deploy fills it in now.
      const view = await economyView(env, url.searchParams.get('days'));
      if (!view.rows.length) { await recordEconomy(env, Date.now(), { backfill: 14 }); return json(await economyView(env, url.searchParams.get('days'))); }
      return json(view);
    }
    if (sub === 'players-top' && method === 'GET') return json(await topPlayers(env));
    if (sub === 'errors' && method === 'GET') return json(await errorsView(env));
    if (sub === 'errors/clear' && method === 'POST') {
      await clearErrors(env, body.key || null);
      await audit('errors.clear', body.key || 'all');
      return json(await errorsView(env));
    }

    // Backups (worker/admin-backups.js): reading only; each table download goes in the log once (its first page).
    if (sub === 'backup' && method === 'GET') return json(await backupView(env));
    const bk = sub.match(/^backup\/([a-z_]{1,40})$/);
    if (bk && method === 'GET') {
      const after = Number(url.searchParams.get('after')) || 0;
      const page = await backupPage(env, bk[1], after);
      if (!after) await audit('backup.download', bk[1]);
      return json(page);
    }

    // Card editor (worker/admin-cards.js)
    if (sub === 'card' && method === 'GET') return json(await cardView(env, request, url.searchParams.get('id'), deps));
    if (sub === 'card' && method === 'POST') {
      const done = await saveCard(env, request, body, deps);
      await audit('card.edit', done.id, { name: done.name, edit: done.edit, before: done.before, reason: body.reason });
      return json(await cardView(env, request, done.id, deps));
    }
    if (sub === 'card/reset' && method === 'POST') {
      const done = await resetCard(env, body);
      await audit('card.reset', done.id, { before: done.before });
      return json(await cardView(env, request, done.id, deps));
    }
    if (sub === 'cards' && method === 'GET') return json({ cards: await cardsList(env) });

    // Boosts (worker/admin-boosts.js)
    if (sub === 'boosts' && method === 'GET') return json(await boostsView(env));
    if (sub === 'boosts' && method === 'POST') {
      const b = await addBoost(env, body);
      await audit('boost.add', b.kind, { value: b.value, from: b.from, until: b.until, note: b.note });
      return json(await boostsView(env));
    }
    if (sub === 'boosts/end' && method === 'POST') {
      const b = await endBoost(env, body);
      await audit('boost.end', b.kind, { id: b.id, value: b.value });
      return json(await boostsView(env));
    }

    // Pull rates and pack sales (worker/admin-shop.js)
    if (sub === 'odds' && method === 'GET') return json(await oddsView(env, request, url.searchParams.get('set'), deps));
    if (sub === 'odds/preview' && method === 'POST') return json(await oddsPreview(env, request, body, deps));
    if (sub === 'odds' && method === 'POST') {
      const done = await saveOdds(env, request, body, deps);
      await audit('odds.set', done.set, { name: done.name, tables: body.tables, returnPct: done.preview.returnPct });
      return json(await oddsView(env, request, done.set, deps));
    }
    if (sub === 'odds/reset' && method === 'POST') {
      const done = await resetOdds(env, body);
      await audit('odds.reset', done.set, { name: done.name });
      return json(await oddsView(env, request, done.set, deps));
    }
    if (sub === 'sales' && method === 'GET') return json(await salesView(env));
    if (sub === 'sales' && method === 'POST') {
      const sale = await addSale(env, body);
      await audit('sale.add', sale.set, { pct: sale.pct, from: sale.from, until: sale.until });
      return json(await salesView(env));
    }
    if (sub === 'sales/end' && method === 'POST') {
      const sale = await endSale(env, body);
      await audit('sale.end', sale.set, { id: sale.id, pct: sale.pct });
      return json(await salesView(env));
    }

    // Casino watch
    if (sub === 'casino' && method === 'GET') return json(await casinoWatch(env, Number(url.searchParams.get('days')) || 1));

    // Prize picker lookups
    if (sub === 'catalog' && method === 'GET') {
      const setId = url.searchParams.get('set') || '';
      const live = PLAYABLE_SETS.find((s) => s.id === setId);
      let products = [];
      if (live) {
        const [prices, list] = await Promise.all([deps.loadSealed(env, request), deps.loadProducts(env, request)]);
        products = [...sealedOffers(prices?.[live.id], list?.[live.id]), ...promoOffers(list?.[live.id])]
          .map((o) => ({ id: o.id, name: o.name, price: o.price, packs: o.packs || 0 }));
      }
      const gear = await loadGearCatalog(env, request);
      return json({
        sets: PLAYABLE_SETS.map((s) => ({ id: s.id, name: s.name })),
        products,
        sleeves: Object.values(gear.sleeves || {}).map((g) => ({ id: g.id, name: g.name })),
        coins: Object.values(gear.coins || {}).map((g) => ({ id: g.id, name: g.name })),
        editions: BINDER_EDITIONS.map((e) => ({ id: e.id, name: e.name })),
      });
    }
    if (sub === 'card' && method === 'GET') {
      const id = String(url.searchParams.get('id') || '').toLowerCase();
      const card = id ? await deps.findCatalogCard(env, request, id).catch(() => null) : null;
      if (!card) fail('No card with that id.', 404);
      return json({ card: { id: card.id, name: card.name, rarity: card.rarity } });
    }
    return notFound();
  } catch (err) {
    if (err?.status) return json({ error: err.message }, err.status);
    console.error('admin', err);
    return json({ error: 'Something went wrong.' }, 500);
  }
}

export { ensurePromoSchema, rewardSummary };
