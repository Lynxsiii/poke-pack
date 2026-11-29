/* The admin panel's player tools, site switches and casino watch (drop 2). Called from worker/admin.js handleAdmin
   after the owner check; every write is audited there through `audit`.

     GET  /api/admin/players?q=<handle start>         up to 25 players
     GET  /api/admin/players/<handle>                 everything about one player
     POST /api/admin/players/<handle>/adjust          { coins, cards: [{ id, qty (+/-), reverse }], reason }  reason required
     POST /api/admin/players/<handle>/sanction        { kind: ban|mute|trade, minutes (empty = until lifted), reason }
     POST /api/admin/players/<handle>/lift            { kind }
     GET  /api/admin/site                             banner, maintenance, paused features
     POST /api/admin/site/banner                      { text, tone, link, linkLabel, hours } or { clear: true }
     POST /api/admin/site/maintenance                 { on, message }
     POST /api/admin/site/paused                      { key, paused }
     GET  /api/admin/casino?days=1|7|30               house result per game, biggest winners, coinflip pairs to look at */
import { isShadowId } from './test-mode.js';
import { isBinderLocked, LOCKED_MESSAGE } from './binder-lock.js';
import { ensureSanctionSchema, forgetSanctions, SANCTION_KINDS, activeSanctions } from './sanctions.js';
import { FEATURES, forgetSiteState, siteState } from './site-state.js';

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const DAY = 86_400_000;
const cleanHandle = (raw) => String(raw || '').toLowerCase().replace(/^@/, '').replace(/[^a-z0-9_]/g, '').slice(0, 16);
const safe = (p) => p.catch(() => null);
const rowsOf = async (p) => ((await safe(p))?.results) || [];

async function findPlayer(env, handle) {
  const row = await env.DB.prepare('SELECT * FROM users WHERE handle = ?').bind(cleanHandle(handle)).first();
  if (!row || isShadowId(row.id)) fail('No player with that handle.', 404);
  return row;
}

export async function searchPlayers(env, q) {
  const h = cleanHandle(q);
  const rows = (await env.DB.prepare(`SELECT u.*, p.coins AS coins
    FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id NOT LIKE 'tm\\_%' ESCAPE '\\' ${h ? "AND u.handle LIKE ? ESCAPE '\\'" : ''}
    ORDER BY u.last_played DESC LIMIT 25`).bind(...(h ? [`${h.replace(/_/g, '\\_')}%`] : [])).all()).results || [];
  const sanctions = await activeSanctions(env);
  return rows.map((r) => ({ handle: r.handle, name: r.name, coins: r.coins ?? 0, joined: r.created_at, lastPlayed: r.last_played, tester: Number(r.tester) === 1,
    beta: Number(r.beta) === 1, flags: Object.keys(sanctions.get(r.id) || {}) }));
}

export async function playerDetail(env, handle) {
  const u = await findPlayer(env, handle);
  const id = u.id;
  const now = Date.now();
  const [profile, cards, slabs, packs, packs7, trades, sessions, events, promos, sanctionRows, audit, flips] = await Promise.all([
    safe(env.DB.prepare('SELECT coins, granted, packs_opened, pulls, created_at FROM profiles WHERE user_id = ?').bind(id).first()),
    safe(env.DB.prepare('SELECT COUNT(*) AS kinds, COALESCE(SUM(qty), 0) AS total FROM cards WHERE user_id = ? AND qty > 0').bind(id).first()),
    safe(env.DB.prepare("SELECT COUNT(*) AS n FROM graded_cards WHERE user_id = ? AND status = 'slabbed'").bind(id).first()),
    rowsOf(env.DB.prepare('SELECT id, set_id, cost, at FROM pack_log WHERE user_id = ? ORDER BY id DESC LIMIT 12').bind(id).all()),
    safe(env.DB.prepare('SELECT COUNT(*) AS n, ROUND(SUM(cost), 2) AS spent FROM pack_log WHERE user_id = ? AND at >= ?').bind(id, now - 7 * DAY).first()),
    rowsOf(env.DB.prepare(`SELECT t.id, t.status, t.give_value, t.take_value, t.give_coins, t.take_coins, t.from_id, t.to_id, t.gift_cents, t.created_at,
      f.handle AS from_handle, o.handle AS to_handle FROM trades t LEFT JOIN users f ON f.id = t.from_id LEFT JOIN users o ON o.id = t.to_id
      WHERE t.from_id = ?1 OR t.to_id = ?1 ORDER BY t.created_at DESC LIMIT 12`).bind(id).all()),
    rowsOf(env.DB.prepare('SELECT device, place, created_at, last_seen, expires_at FROM sessions WHERE user_id = ? ORDER BY COALESCE(last_seen, created_at) DESC LIMIT 10').bind(id).all()),
    rowsOf(env.DB.prepare('SELECT at, kind, device, place FROM security_events WHERE user_id = ? ORDER BY at DESC LIMIT 12').bind(id).all()),
    rowsOf(env.DB.prepare('SELECT r.at, r.code, p.name FROM promo_redemptions r LEFT JOIN promos p ON p.id = r.promo_id WHERE r.user_id = ? ORDER BY r.at DESC LIMIT 12').bind(id).all()),
    rowsOf(env.DB.prepare('SELECT kind, until, reason, at FROM user_sanctions WHERE user_id = ?').bind(id).all()),
    rowsOf(env.DB.prepare('SELECT at, actor, action, detail FROM admin_audit WHERE target = ? ORDER BY id DESC LIMIT 20').bind(`@${u.handle}`).all()),
    rowsOf(env.DB.prepare(`SELECT c.bot, c.winner, c.host_id, c.host_value, c.guest_value, c.flipped_at, h.handle AS host, g.handle AS guest FROM coinflips c
      LEFT JOIN users h ON h.id = c.host_id LEFT JOIN users g ON g.id = c.guest_id
      WHERE (c.host_id = ?1 OR c.guest_id = ?1) AND c.status = 'done' ORDER BY c.flipped_at DESC LIMIT 12`).bind(id).all()),
  ]);
  const parse = (v) => { try { return v ? JSON.parse(v) : null; } catch { return null; } };
  return {
    player: {
      handle: u.handle, name: u.name, joined: u.created_at, lastPlayed: u.last_played, tester: Number(u.tester) === 1, beta: Number(u.beta) === 1,
      title: u.title, coins: profile?.coins ?? 0, granted: profile?.granted ?? 0, packsOpened: profile?.packs_opened ?? 0, pulls: profile?.pulls ?? 0,
      cardKinds: cards?.kinds ?? 0, cardTotal: cards?.total ?? 0, slabs: slabs?.n ?? 0, packsWeek: packs7?.n ?? 0, spentWeek: packs7?.spent ?? 0,
    },
    packs: packs.map((p) => ({ id: p.id, set: p.set_id, cost: p.cost, at: p.at })),
    trades: trades.map((t) => ({ id: t.id, status: t.status, from: t.from_handle, to: t.to_handle, give: t.give_value, take: t.take_value, giveCoins: t.give_coins,
      takeCoins: t.take_coins, gift: t.gift_cents, at: t.created_at })),
    flips: flips.map((f) => {
      const mine = f.host === u.handle ? 'host' : 'guest';
      const won = f.winner === mine;
      const cents = won ? (mine === 'host' ? f.guest_value : f.host_value) : -(mine === 'host' ? f.host_value : f.guest_value);
      return { against: f.bot ? 'bot' : mine === 'host' ? f.guest : f.host, won, cents: cents || 0, at: f.flipped_at };
    }),
    sessions: sessions.map((s) => ({ device: s.device || '', place: s.place || '', since: s.created_at, lastSeen: s.last_seen, live: s.expires_at > now })),
    events: events.map((e) => ({ at: e.at, kind: e.kind, device: e.device || '', place: e.place || '' })),
    promos: promos.map((p) => ({ at: p.at, code: p.code, promo: p.name || '' })),
    sanctions: sanctionRows.filter((s) => s.until == null || s.until > now).map((s) => ({ kind: s.kind, until: s.until ?? null, reason: s.reason || '', at: s.at })),
    history: audit.map((a) => ({ at: a.at, actor: a.actor, action: a.action, detail: parse(a.detail) })),
  };
}

export async function adjustPlayer(env, handle, body, deps) {
  const u = await findPlayer(env, handle);
  const reason = String(body.reason || '').trim().slice(0, 200);
  if (reason.length < 3) fail('Say why (a few words), so the log makes sense later.');
  const coins = Math.round((Number(body.coins) || 0) * 100) / 100;
  if (Math.abs(coins) > 100_000_000) fail('That is too many coins at once.');
  const cards = [];
  for (const c of Array.isArray(body.cards) ? body.cards.slice(0, 30) : []) {
    const id = String(c?.id || '').trim().toLowerCase();
    const qty = Math.trunc(Number(c?.qty) || 0);
    if (!id || !qty) continue;
    if (Math.abs(qty) > 1000) fail('Up to 1,000 of a card at once.');
    const card = await deps.findCatalogCard(env, deps.request, id).catch(() => null);
    if (!card) fail(`No card with the id ${id}.`);
    cards.push({ id: card.id, name: card.name, qty, reverse: Boolean(c.reverse) });
  }
  if (!coins && !cards.length) fail('Nothing to change.');
  const before = await env.DB.prepare('SELECT coins FROM profiles WHERE user_id = ?').bind(u.id).first();
  const stmts = [];
  if (coins) {
    // A take never goes below zero; a give counts as granted coins, like a gift.
    stmts.push(coins > 0
      ? env.DB.prepare('UPDATE profiles SET coins = ROUND(coins + ?1, 2), granted = granted + ?1 WHERE user_id = ?2').bind(coins, u.id)
      : env.DB.prepare('UPDATE profiles SET coins = ROUND(MAX(0, coins + ?1), 2) WHERE user_id = ?2').bind(coins, u.id));
  }
  const short = [];
  for (const c of cards) {
    if (c.qty > 0) {
      stmts.push(env.DB.prepare(`INSERT INTO cards (user_id, card_id, qty, reverse_qty) VALUES (?, ?, ?, ?)
        ON CONFLICT(user_id, card_id) DO UPDATE SET qty = cards.qty + excluded.qty, reverse_qty = cards.reverse_qty + excluded.reverse_qty`)
        .bind(u.id, c.id, c.qty, c.reverse ? c.qty : 0));
    } else {
      const n = -c.qty;
      const have = await env.DB.prepare('SELECT qty, reverse_qty FROM cards WHERE user_id = ? AND card_id = ?').bind(u.id, c.id).first();
      const ok = c.reverse ? (have?.reverse_qty || 0) >= n : (have?.qty || 0) - (have?.reverse_qty || 0) >= n;
      if (!ok) { short.push(c.name); continue; }
      stmts.push(c.reverse
        ? env.DB.prepare('UPDATE cards SET qty = qty - ?1, reverse_qty = reverse_qty - ?1 WHERE user_id = ?2 AND card_id = ?3 AND reverse_qty >= ?1').bind(n, u.id, c.id)
        : env.DB.prepare('UPDATE cards SET qty = qty - ?1 WHERE user_id = ?2 AND card_id = ?3 AND qty - reverse_qty >= ?1').bind(n, u.id, c.id));
    }
  }
  if (short.length) fail(`They don't have that many: ${short.join(', ')}.`);
  try {
    await env.DB.batch(stmts);
  } catch (err) {
    if (isBinderLocked(err)) fail(`${LOCKED_MESSAGE} Take it out of their binder lock first.`, 409);
    throw err;
  }
  const after = await env.DB.prepare('SELECT coins FROM profiles WHERE user_id = ?').bind(u.id).first();
  return { handle: u.handle, reason, coins, cards, coinsBefore: before?.coins ?? 0, coinsAfter: after?.coins ?? 0 };
}

export async function setSanction(env, owner, handle, body) {
  const u = await findPlayer(env, handle);
  if (u.id === owner.id) fail("You can't do that to your own account.");
  const kind = SANCTION_KINDS.includes(body.kind) ? body.kind : fail('Pick ban, mute or trade freeze.');
  const reason = String(body.reason || '').trim().slice(0, 200);
  if (reason.length < 3) fail('Say why (a few words). A banned player sees it when they try to sign in.');
  const minutes = body.minutes == null || body.minutes === '' ? null : Math.trunc(Number(body.minutes));
  if (minutes != null && !(minutes >= 1 && minutes <= 60 * 24 * 3650)) fail('Pick a length, or leave it empty for until you lift it.');
  const until = minutes == null ? null : Date.now() + minutes * 60_000;
  await ensureSanctionSchema(env);
  const stmts = [env.DB.prepare(`INSERT INTO user_sanctions (user_id, kind, until, reason, by_id, at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, kind) DO UPDATE SET until = excluded.until, reason = excluded.reason, by_id = excluded.by_id, at = excluded.at`)
    .bind(u.id, kind, until, reason, owner.id, Date.now())];
  // A ban signs them out everywhere at once.
  if (kind === 'ban') stmts.push(env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(u.id));
  await env.DB.batch(stmts);
  forgetSanctions();
  return { handle: u.handle, kind, until, reason };
}

export async function liftSanction(env, handle, body) {
  const u = await findPlayer(env, handle);
  const kind = SANCTION_KINDS.includes(body.kind) ? body.kind : fail('Pick ban, mute or trade freeze.');
  await ensureSanctionSchema(env);
  // Ended rather than deleted, so the row (and the log) keeps what happened.
  await env.DB.prepare('UPDATE user_sanctions SET until = ? WHERE user_id = ? AND kind = ? AND (until IS NULL OR until > ?)').bind(Date.now() - 1, u.id, kind, Date.now()).run();
  forgetSanctions();
  return { handle: u.handle, kind };
}

// ---- Site switches -------------------------------------------------------------------------------------------------
const putState = (env, key, value) => env.DB.prepare(`INSERT INTO admin_state (key, value, at) VALUES (?, ?, ?)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, at = excluded.at`).bind(key, JSON.stringify(value), Date.now()).run();

export async function siteView(env) {
  forgetSiteState();
  const s = await siteState(env);
  return { banner: s.banner, maintenance: s.maintenance, features: FEATURES.map((f) => ({ key: f.key, name: f.name, bot: Boolean(f.bot), paused: Boolean(s.paused[f.key]) })) };
}

export async function setBanner(env, body) {
  if (body.clear) { await putState(env, 'site.banner', null); return { cleared: true }; }
  const text = String(body.text || '').trim().slice(0, 200);
  if (text.length < 3) fail('Write the banner (3 to 200 characters).');
  const tone = ['info', 'warn', 'party'].includes(body.tone) ? body.tone : 'info';
  const link = String(body.link || '').trim();
  if (link && !/^\/[A-Za-z0-9/_\-?=&#.]*$/.test(link) && !/^https:\/\/[^\s"'<>]+$/.test(link)) fail('A link is a page on the site (/packs) or an https:// address.');
  const hours = body.hours == null || body.hours === '' ? null : Number(body.hours);
  if (hours != null && !(hours > 0 && hours <= 24 * 90)) fail('Hours are 1 to 2,160, or empty for until you take it down.');
  const banner = { id: Date.now().toString(36), text, tone, link, linkLabel: String(body.linkLabel || '').trim().slice(0, 30) || (link ? 'Take a look' : ''), until: hours ? Date.now() + hours * 3_600_000 : null };
  await putState(env, 'site.banner', banner);
  forgetSiteState();
  return banner;
}

export async function setMaintenance(env, body) {
  const value = { on: Boolean(body.on), message: String(body.message || '').trim().slice(0, 200) };
  await putState(env, 'site.maintenance', value);
  forgetSiteState();
  return value;
}

export async function setPaused(env, body) {
  const f = FEATURES.find((x) => x.key === body.key) || fail('No such feature.');
  const row = await env.DB.prepare("SELECT value FROM admin_state WHERE key = 'site.paused'").first();
  let paused = {};
  try { paused = JSON.parse(row?.value || '{}') || {}; } catch { paused = {}; }
  if (body.paused) paused[f.key] = true; else delete paused[f.key];
  await putState(env, 'site.paused', paused);
  forgetSiteState();
  return { key: f.key, name: f.name, paused: Boolean(body.paused) };
}

// ---- Casino watch --------------------------------------------------------------------------------------------------
/** The house's result per game (cents, + means the house is up), the biggest winners and coinflip pairs worth a look. */
export async function casinoWatch(env, days = 1) {
  const since = Date.now() - Math.max(1, Math.min(30, days)) * DAY;
  const notTest = (col) => `COALESCE(${col}, '') NOT LIKE 'tm\\_%' ESCAPE '\\'`;
  const one = (sql, ...a) => safe(env.DB.prepare(sql).bind(...a).first());
  const [botFlips, pvpFlips, upgrades, tins, jackpots, battles] = await Promise.all([
    one(`SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN winner = 'guest' THEN host_value ELSE -guest_value END), 0) AS house, COALESCE(SUM(host_value), 0) AS volume
      FROM coinflips WHERE status = 'done' AND bot = 1 AND flipped_at >= ? AND ${notTest('host_id')}`, since),
    one(`SELECT COUNT(*) AS n, COALESCE(SUM(host_value + COALESCE(guest_value, 0)), 0) AS volume FROM coinflips WHERE status = 'done' AND bot = 0 AND flipped_at >= ?`, since),
    one(`SELECT COUNT(*) AS n, COALESCE(SUM(stake_value), 0) AS volume, COALESCE(SUM(stake_value) - SUM(won * target_value), 0) AS house, COALESCE(SUM(won), 0) AS wins
      FROM upgrades WHERE created_at >= ? AND ${notTest('user_id')}`, since),
    one(`SELECT COUNT(*) AS n, COALESCE(SUM(stake), 0) AS volume, COALESCE(SUM(stake) - SUM(payout), 0) AS house FROM beta_runs
      WHERE game = 'tins' AND created_at >= ? AND ${notTest('user_id')}`, since),
    one(`SELECT COUNT(*) AS n FROM jackpots WHERE status = 'done' AND drawn_at >= ?`, since),
    one(`SELECT COUNT(*) AS n, COALESCE(SUM(entry_cost), 0) AS volume FROM battles WHERE status = 'finished' AND created_at >= ?`, since),
  ]);
  const winners = await rowsOf(env.DB.prepare(`SELECT u.handle, SUM(net) AS net, SUM(n) AS plays FROM (
      SELECT host_id AS uid, CASE WHEN winner = 'host' THEN guest_value ELSE -host_value END AS net, 1 AS n FROM coinflips WHERE status = 'done' AND bot = 1 AND flipped_at >= ?1
      UNION ALL SELECT user_id, won * target_value - stake_value, 1 FROM upgrades WHERE created_at >= ?1
      UNION ALL SELECT user_id, payout - stake, 1 FROM beta_runs WHERE game = 'tins' AND created_at >= ?1
    ) x JOIN users u ON u.id = x.uid WHERE ${notTest('u.id')} GROUP BY x.uid ORDER BY net DESC LIMIT 10`).bind(since).all());
  // Coin flip farming: the same two players flipping each other again and again, with the value running one way.
  const pairs = await rowsOf(env.DB.prepare(`SELECT a.handle AS a, b.handle AS b, COUNT(*) AS flips,
      SUM(CASE WHEN (c.winner = 'host' AND c.host_id < c.guest_id) OR (c.winner = 'guest' AND c.guest_id < c.host_id) THEN
        (CASE WHEN c.winner = 'host' THEN c.guest_value ELSE c.host_value END) ELSE -(CASE WHEN c.winner = 'host' THEN c.guest_value ELSE c.host_value END) END) AS toA
    FROM coinflips c JOIN users a ON a.id = MIN(c.host_id, c.guest_id) JOIN users b ON b.id = MAX(c.host_id, c.guest_id)
    WHERE c.status = 'done' AND c.bot = 0 AND c.flipped_at >= ? GROUP BY MIN(c.host_id, c.guest_id), MAX(c.host_id, c.guest_id)
    HAVING COUNT(*) >= 4 ORDER BY ABS(toA) DESC LIMIT 15`).bind(since).all());
  const game = (key, name, r, extra = {}) => ({ key, name, plays: r?.n || 0, volume: r?.volume || 0, house: r?.house ?? 0, ...extra });
  return {
    days, since,
    games: [
      game('flip-bot', 'Coinflip against the bot', botFlips),
      game('flip-pvp', 'Coinflip between players', pvpFlips, { house: null }),
      game('upgrader', 'Upgrader', upgrades, { wins: upgrades?.wins || 0 }),
      game('tins', 'Mystery tins', tins),
      game('jackpot', 'Jackpot pots drawn', jackpots, { house: null }),
      game('battles', 'Pack battles finished', battles, { house: null, volume: Math.round((battles?.volume || 0) * 100) }),
    ],
    winners: winners.map((w) => ({ handle: w.handle, net: w.net, plays: w.plays })),
    pairs: pairs.map((p) => ({ a: p.a, b: p.b, flips: p.flips, toA: p.toA, flagged: p.flips >= 6 && Math.abs(p.toA) >= 50_000 })),
  };
}
