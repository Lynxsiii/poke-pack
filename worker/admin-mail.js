/* Messages from the owner, giveaways, player reports, the alt finder and posting to Discord (admin panel drop 3).

   Players:
     GET  /api/mail                 { mail: [...], unread }  messages to me and to everyone
     POST /api/mail/read            { id } or { all: true }
     POST /api/mail/claim           { id }  pays the message's gift (worker/promos.js redeemCode, kind 'mail')
     POST /api/report               { handle, reason, note, where }  report a player (5 a day)
   Owner (called from worker/admin.js after the owner check; admin.js audits):
     GET  /api/admin/mail                 what was sent, who read it, who claimed the gift
     POST /api/admin/mail                 { to: handle | 'everyone', subject, body, rewards?, days? }
     GET  /api/admin/giveaways            past giveaways
     POST /api/admin/giveaways            { name, winners, activeDays, subject, body, rewards, announce }
     GET  /api/admin/reports?status=open|done
     POST /api/admin/reports/<id>         { status: 'done' | 'open', outcome }
     GET  /api/admin/alts                 accounts that look like the same person
     GET  /api/admin/discord              which channels are set up
     POST /api/admin/discord              { channel: 'notes' | 'pulls', text }

   A gift is a hidden promo (kind 'mail') with one random code: one claim per account, the same engine as /redeem, and
   test mode works the same (the test account claims, no use spent). Tables are made at runtime and only added to. */
import { isShadowId } from './test-mode.js';
import { createPromo, redeemCode, rewardSummary, ensurePromoSchema } from './promos.js';
import { activeSanctions } from './sanctions.js';

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const DAY = 86_400_000;
const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
const cleanHandle = (raw) => String(raw || '').toLowerCase().replace(/^@/, '').replace(/[^a-z0-9_]/g, '').slice(0, 16);
const parse = (v, fallback = null) => { try { return v ? JSON.parse(v) : fallback; } catch { return fallback; } };

const DDL = [
  `CREATE TABLE IF NOT EXISTS site_mail (id TEXT PRIMARY KEY, to_id TEXT, subject TEXT NOT NULL, body TEXT NOT NULL, promo_id TEXT,
    giveaway_id TEXT, created_by TEXT, created_at INTEGER NOT NULL, ends_at INTEGER)`,
  `CREATE INDEX IF NOT EXISTS site_mail_to ON site_mail (to_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS mail_reads (user_id TEXT NOT NULL, mail_id TEXT NOT NULL, read_at INTEGER NOT NULL, PRIMARY KEY (user_id, mail_id))`,
  `CREATE TABLE IF NOT EXISTS giveaways (id TEXT PRIMARY KEY, name TEXT NOT NULL, promo_id TEXT, winners TEXT NOT NULL, rules TEXT,
    created_by TEXT, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS player_reports (id TEXT PRIMARY KEY, reporter_id TEXT NOT NULL, target_id TEXT NOT NULL, reason TEXT NOT NULL,
    note TEXT, place TEXT, at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'open', outcome TEXT, handled_at INTEGER)`,
  `CREATE INDEX IF NOT EXISTS player_reports_status ON player_reports (status, at)`,
];
let ready = false;
export const resetMailSchema = () => { ready = false; };
export async function ensureMailSchema(env) {
  if (ready) return;
  await env.DB.batch(DDL.map((sql) => env.DB.prepare(sql)));
  ready = true;
}

export const REPORT_REASONS = { cheating: 'Cheating or exploiting', scam: 'Scam or unfair trade', abuse: 'Rude, hateful or harassing', name: 'Bad name or picture', spam: 'Spam', other: 'Something else' };
const REPORTS_A_DAY = 5;

// ---- Players -------------------------------------------------------------------------------------------------------
/** The messages `realId` can see: their own, and the ones to everyone sent after they joined (or in the last 30 days). */
async function inbox(env, realId, joinedAt, claimAs) {
  await ensureMailSchema(env);
  await ensurePromoSchema(env);
  const now = Date.now();
  const rows = (await env.DB.prepare(`SELECT m.*, r.read_at FROM site_mail m LEFT JOIN mail_reads r ON r.mail_id = m.id AND r.user_id = ?1
    WHERE (m.to_id = ?1 OR (m.to_id IS NULL AND m.created_at >= ?2)) AND (m.ends_at IS NULL OR m.ends_at > ?3)
    ORDER BY m.created_at DESC LIMIT 50`).bind(realId, Math.min(joinedAt || 0, now - 30 * DAY), now).all()).results || [];
  const promoIds = [...new Set(rows.map((r) => r.promo_id).filter(Boolean))];
  const promos = new Map();
  const claimed = new Set();
  if (promoIds.length) {
    const marks = promoIds.map(() => '?').join(',');
    for (const p of (await env.DB.prepare(`SELECT id, rewards, enabled FROM promos WHERE id IN (${marks})`).bind(...promoIds).all()).results || []) promos.set(p.id, p);
    for (const c of (await env.DB.prepare(`SELECT promo_id FROM promo_redemptions WHERE user_id = ? AND promo_id IN (${marks})`).bind(claimAs, ...promoIds).all()).results || []) claimed.add(c.promo_id);
  }
  const mail = rows.map((m) => {
    const p = m.promo_id ? promos.get(m.promo_id) : null;
    return { id: m.id, subject: m.subject, body: m.body, at: m.created_at, read: Boolean(m.read_at), everyone: m.to_id == null,
      gift: p ? { summary: rewardSummary(parse(p.rewards, {})), claimed: claimed.has(m.promo_id), off: !p.enabled } : null };
  });
  return { mail, unread: mail.filter((m) => !m.read || (m.gift && !m.gift.claimed && !m.gift.off)).length };
}

/** deps: { json, requireUser, requireRealUser, readJson, ...redeem deps } */
export async function handleMail(path, method, request, env, deps) {
  const { json } = deps;
  try {
    if (path === '/api/mail' && method === 'GET') {
      const auth = await deps.requireUser(request, env);
      if (auth.response) return auth.response;
      const u = auth.user;
      const realId = isShadowId(u.id) ? u.testOf : u.id;
      const real = realId === u.id ? u : await env.DB.prepare('SELECT created_at FROM users WHERE id = ?').bind(realId).first();
      return json(await inbox(env, realId, real?.created_at, u.id));
    }
    if (method !== 'POST') return json({ error: 'Not found.' }, 404);
    const origin = request.headers.get('origin');
    if (origin && origin !== new URL(request.url).origin) return json({ error: 'Use poke-pack.rip.' }, 403);
    const auth = await deps.requireUser(request, env);
    if (auth.response) return auth.response;
    const u = auth.user;
    const realId = isShadowId(u.id) ? u.testOf : u.id;
    const body = (await deps.readJson(request)) || {};
    await ensureMailSchema(env);
    const mine = async (id) => {
      const m = await env.DB.prepare('SELECT * FROM site_mail WHERE id = ? AND (to_id = ? OR to_id IS NULL) AND (ends_at IS NULL OR ends_at > ?)')
        .bind(String(id || ''), realId, Date.now()).first();
      if (!m) fail('That message is gone.', 404);
      return m;
    };
    if (path === '/api/mail/read') {
      if (body.all) {
        await env.DB.prepare(`INSERT OR IGNORE INTO mail_reads (user_id, mail_id, read_at) SELECT ?1, id, ?2 FROM site_mail
          WHERE (to_id = ?1 OR to_id IS NULL) AND created_at >= ?3`).bind(realId, Date.now(), Date.now() - 365 * DAY).run();
      } else {
        const m = await mine(body.id);
        await env.DB.prepare('INSERT OR IGNORE INTO mail_reads (user_id, mail_id, read_at) VALUES (?, ?, ?)').bind(realId, m.id, Date.now()).run();
      }
      return json({ ok: true });
    }
    if (path === '/api/mail/claim') {
      const m = await mine(body.id);
      if (!m.promo_id) fail('There is no gift on that message.');
      const code = await env.DB.prepare('SELECT code FROM promo_codes WHERE promo_id = ? LIMIT 1').bind(m.promo_id).first();
      if (!code) fail('That gift is gone.', 410);
      await env.DB.prepare('INSERT OR IGNORE INTO mail_reads (user_id, mail_id, read_at) VALUES (?, ?, ?)').bind(realId, m.id, Date.now()).run();
      return redeemCode(request, env, deps, u, code.code, {
        mail: true,
        miss: async (message, status = 400) => json({ error: /doesn't work|isn't on|expired|isn't live/.test(message) ? 'That gift is no longer available.' : message }, status),
      });
    }
    if (path === '/api/report') {
      if (isShadowId(u.id)) fail("Reports are off while test mode is on.");
      const target = await env.DB.prepare('SELECT id, handle FROM users WHERE handle = ?').bind(cleanHandle(body.handle)).first();
      if (!target || isShadowId(target.id)) fail('No player with that handle.', 404);
      if (target.id === realId) fail("You can't report yourself.");
      const reason = REPORT_REASONS[body.reason] ? body.reason : fail('Pick a reason.');
      const note = String(body.note || '').trim().slice(0, 500);
      const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM player_reports WHERE reporter_id = ? AND at > ?').bind(realId, Date.now() - DAY).first();
      if ((recent?.n || 0) >= REPORTS_A_DAY) fail("You've sent a lot of reports today. Try again tomorrow.", 429);
      const dupe = await env.DB.prepare("SELECT 1 FROM player_reports WHERE reporter_id = ? AND target_id = ? AND status = 'open'").bind(realId, target.id).first();
      if (dupe) return json({ ok: true, already: true });
      await env.DB.prepare('INSERT INTO player_reports (id, reporter_id, target_id, reason, note, place, at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(hex(9), realId, target.id, reason, note, String(body.where || '').slice(0, 40), Date.now()).run();
      return json({ ok: true });
    }
    return json({ error: 'Not found.' }, 404);
  } catch (err) {
    if (err?.status) return json({ error: err.message }, err.status);
    console.error('mail', err);
    return json({ error: 'Something went wrong.' }, 500);
  }
}

// ---- Owner: mail -------------------------------------------------------------------------------------------------
const cleanText = (v, max, label, min = 1) => {
  const t = String(v || '').replace(/\r/g, '').trim().slice(0, max);
  if (t.length < min) fail(`Write the ${label}.`);
  return t;
};
const hasRewards = (r) => r && (Number(r.coins) > 0 || Number(r.xp) > 0 || ['cards', 'packs', 'sealed', 'gear', 'editions'].some((k) => r[k]?.length) || r.beta);

export async function sentMail(env) {
  await ensureMailSchema(env);
  await ensurePromoSchema(env);
  const rows = (await env.DB.prepare(`SELECT m.*, u.handle AS to_handle, p.rewards, p.uses,
      (SELECT COUNT(*) FROM mail_reads r WHERE r.mail_id = m.id) AS reads
    FROM site_mail m LEFT JOIN users u ON u.id = m.to_id LEFT JOIN promos p ON p.id = m.promo_id
    WHERE m.giveaway_id IS NULL ORDER BY m.created_at DESC LIMIT 100`).all()).results || [];
  const players = (await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE id NOT LIKE 'tm\\_%' ESCAPE '\\'").first())?.n || 0;
  return rows.map((m) => ({ id: m.id, to: m.to_handle || null, everyone: m.to_id == null, subject: m.subject, body: m.body, at: m.created_at,
    endsAt: m.ends_at ?? null, reads: m.reads, claims: m.promo_id ? m.uses : null, gift: m.rewards ? rewardSummary(parse(m.rewards, {})) : null,
    of: m.to_id == null ? players : 1 }));
}

export async function sendMail(env, request, owner, body, deps) {
  await ensureMailSchema(env);
  const subject = cleanText(body.subject, 80, 'subject', 2);
  const text = cleanText(body.body, 2000, 'message', 2);
  let toId = null;
  let toHandle = null;
  if (body.to !== 'everyone') {
    const who = await env.DB.prepare('SELECT id, handle FROM users WHERE handle = ?').bind(cleanHandle(body.to)).first();
    if (!who || isShadowId(who.id)) fail('No player with that handle.', 404);
    toId = who.id;
    toHandle = who.handle;
  }
  const days = body.days == null || body.days === '' ? null : Number(body.days);
  if (days != null && !(days >= 1 && days <= 365)) fail('Keep it up for 1 to 365 days, or leave it empty for always.');
  const endsAt = days ? Date.now() + days * DAY : null;
  let promo = null;
  if (hasRewards(body.rewards)) {
    promo = await createPromo(env, request, owner, { name: `Gift: ${subject}`.slice(0, 60), rewards: body.rewards, endsAt }, deps, { mail: true });
  }
  const id = hex(9);
  await env.DB.prepare('INSERT INTO site_mail (id, to_id, subject, body, promo_id, created_by, created_at, ends_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, toId, subject, text, promo?.id || null, owner.id, Date.now(), endsAt).run();
  return { id, to: toHandle, everyone: toId == null, subject, gift: promo?.summary || null };
}

// ---- Owner: giveaways --------------------------------------------------------------------------------------------
export async function listGiveaways(env) {
  await ensureMailSchema(env);
  const rows = (await env.DB.prepare(`SELECT g.*, p.rewards, p.uses FROM giveaways g LEFT JOIN promos p ON p.id = g.promo_id ORDER BY g.created_at DESC LIMIT 50`).all()).results || [];
  return rows.map((g) => ({ id: g.id, name: g.name, at: g.created_at, winners: parse(g.winners, []), rules: parse(g.rules, {}),
    prize: g.rewards ? rewardSummary(parse(g.rewards, {})) : '', claimed: g.uses ?? 0 }));
}

/** Picks the winners at random from players who played in the last `activeDays`, never the owner, a bot, a test account or a banned player. */
export async function runGiveaway(env, request, owner, body, deps) {
  await ensureMailSchema(env);
  const name = cleanText(body.name, 60, 'giveaway name', 2);
  const count = Math.trunc(Number(body.winners));
  if (!(count >= 1 && count <= 100)) fail('Pick 1 to 100 winners.');
  const activeDays = Math.trunc(Number(body.activeDays) || 7);
  if (!(activeDays >= 1 && activeDays <= 365)) fail('Played in the last 1 to 365 days.');
  if (!hasRewards(body.rewards)) fail('Add a prize.');
  const subject = cleanText(body.subject || `You won the ${name} giveaway`, 80, 'subject', 2);
  const text = cleanText(body.body || `Congrats! You were picked in the ${name} giveaway. Your prize is below.`, 2000, 'message', 2);
  const sanctions = await activeSanctions(env);
  const pool = ((await env.DB.prepare(`SELECT id, handle, COALESCE(bot, 0) AS bot, COALESCE(tester, 0) AS tester FROM users
    WHERE last_played >= ? AND id != ? AND id NOT LIKE 'tm\\_%' ESCAPE '\\'`).bind(Date.now() - activeDays * DAY, owner.id).all().catch(async () =>
    env.DB.prepare(`SELECT id, handle, 0 AS bot, 0 AS tester FROM users WHERE last_played >= ? AND id != ? AND id NOT LIKE 'tm\\_%' ESCAPE '\\'`)
      .bind(Date.now() - activeDays * DAY, owner.id).all())).results || [])
    .filter((u) => !Number(u.bot) && !Number(u.tester) && !sanctions.get(u.id)?.ban);
  if (!pool.length) fail('Nobody played in that window.');
  // Fair pick: a partial Fisher-Yates shuffle on crypto randomness.
  const picks = pool.slice();
  const n = Math.min(count, picks.length);
  for (let i = 0; i < n; i += 1) {
    const r = crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
    const j = i + Math.floor(r * (picks.length - i));
    [picks[i], picks[j]] = [picks[j], picks[i]];
  }
  const winners = picks.slice(0, n);
  const promo = await createPromo(env, request, owner, { name: `Giveaway: ${name}`.slice(0, 60), rewards: body.rewards }, deps, { mail: true });
  const gid = hex(9);
  const now = Date.now();
  const stmts = [env.DB.prepare('INSERT INTO giveaways (id, name, promo_id, winners, rules, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(gid, name, promo.id, JSON.stringify(winners.map((w) => w.handle)), JSON.stringify({ count, activeDays, pool: pool.length }), owner.id, now)];
  for (const w of winners) {
    stmts.push(env.DB.prepare('INSERT INTO site_mail (id, to_id, subject, body, promo_id, giveaway_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(hex(9), w.id, subject, text, promo.id, gid, owner.id, now));
  }
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
  let announced = null;
  if (body.announce) {
    announced = await discordPost(env, { channel: body.announce === 'notes' ? 'notes' : 'pulls',
      text: `🎉 **${name}** giveaway winners: ${winners.map((w) => `@${w.handle}`).join(', ')}. Prize: ${promo.summary}. Check your mail on poke-pack.rip!` }).catch((e) => ({ error: e.message }));
  }
  return { id: gid, name, winners: winners.map((w) => w.handle), pool: pool.length, prize: promo.summary, announced };
}

// ---- Owner: reports ----------------------------------------------------------------------------------------------
export async function listReports(env, status = 'open') {
  await ensureMailSchema(env);
  const rows = (await env.DB.prepare(`SELECT r.*, a.handle AS reporter, t.handle AS target,
      (SELECT COUNT(*) FROM player_reports x WHERE x.target_id = r.target_id) AS against
    FROM player_reports r LEFT JOIN users a ON a.id = r.reporter_id LEFT JOIN users t ON t.id = r.target_id
    WHERE r.status = ? ORDER BY r.at DESC LIMIT 200`).bind(status === 'done' ? 'done' : 'open').all()).results || [];
  return rows.map((r) => ({ id: r.id, reporter: r.reporter, target: r.target, reason: r.reason, reasonText: REPORT_REASONS[r.reason] || r.reason,
    note: r.note || '', where: r.place || '', at: r.at, status: r.status, outcome: r.outcome || '', handledAt: r.handled_at, against: r.against }));
}

export async function setReport(env, id, body) {
  await ensureMailSchema(env);
  const status = body.status === 'open' ? 'open' : 'done';
  const outcome = String(body.outcome || '').trim().slice(0, 200);
  const r = await env.DB.prepare('UPDATE player_reports SET status = ?, outcome = ?, handled_at = ? WHERE id = ?')
    .bind(status, outcome, status === 'done' ? Date.now() : null, id).run();
  if (!r?.meta?.changes) fail('No such report.', 404);
  const row = await env.DB.prepare('SELECT t.handle FROM player_reports r LEFT JOIN users t ON t.id = r.target_id WHERE r.id = ?').bind(id).first();
  return { id, status, outcome, target: row?.handle || '' };
}

export async function openReportCount(env) {
  try { return (await env.DB.prepare("SELECT COUNT(*) AS n FROM player_reports WHERE status = 'open'").first())?.n || 0; } catch { return 0; }
}

// ---- Owner: alts -------------------------------------------------------------------------------------------------
/**
 * Accounts that look like one person. The site keeps no IP addresses (see /privacy), so the signs are: the same device
 * and place on sessions, accounts made close together on that same device and place, and value running one way
 * between two accounts (trade gifts and coinflips against each other). Each pair gets a score and the reasons.
 */
export async function findAlts(env) {
  const since = Date.now() - 60 * DAY;
  const rows = async (sql, ...a) => ((await env.DB.prepare(sql).bind(...a).all().catch(() => null))?.results) || [];
  const shared = await rows(`SELECT a.user_id AS a, b.user_id AS b, a.device, a.place, COUNT(*) AS n
    FROM sessions a JOIN sessions b ON a.device = b.device AND a.place = b.place AND a.user_id < b.user_id
    WHERE a.device IS NOT NULL AND a.device != '' AND a.place IS NOT NULL AND a.place != '' AND a.created_at >= ?1 AND b.created_at >= ?1
      AND ABS(a.created_at - b.created_at) < ${7 * DAY}
    GROUP BY a.user_id, b.user_id LIMIT 400`, since);
  const gifts = await rows(`SELECT MIN(from_id, to_id) AS a, MAX(from_id, to_id) AS b, COUNT(*) AS n,
      SUM(CASE WHEN from_id < to_id THEN give_value - take_value ELSE take_value - give_value END) AS toB
    FROM trades WHERE status = 'accepted' AND created_at >= ? GROUP BY MIN(from_id, to_id), MAX(from_id, to_id)
    HAVING ABS(toB) >= 20000 OR COUNT(*) >= 4 LIMIT 400`, since);
  const flips = await rows(`SELECT MIN(host_id, guest_id) AS a, MAX(host_id, guest_id) AS b, COUNT(*) AS n
    FROM coinflips WHERE status = 'done' AND bot = 0 AND flipped_at >= ? GROUP BY MIN(host_id, guest_id), MAX(host_id, guest_id) HAVING COUNT(*) >= 4 LIMIT 400`, since);
  const pairs = new Map();
  const add = (a, b, score, why) => {
    if (!a || !b || a === b || isShadowId(a) || isShadowId(b)) return;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    const p = pairs.get(key) || { a: a < b ? a : b, b: a < b ? b : a, score: 0, why: [] };
    p.score += score;
    p.why.push(why);
    pairs.set(key, p);
  };
  for (const s of shared) add(s.a, s.b, 2 + Math.min(3, s.n - 1), `Same device and place (${s.device}, ${s.place})`);
  for (const g of gifts) add(g.a, g.b, Math.abs(g.toB) >= 20000 ? 3 : 1, `${g.n} trades, ${Math.round(Math.abs(g.toB) / 100).toLocaleString('en-US')} coins of value one way`);
  for (const f of flips) add(f.a, f.b, f.n >= 6 ? 3 : 2, `${f.n} coinflips against each other`);
  const list = [...pairs.values()].filter((p) => p.score >= 3).sort((x, y) => y.score - x.score).slice(0, 60);
  if (!list.length) return [];
  const ids = [...new Set(list.flatMap((p) => [p.a, p.b]))];
  const users = new Map(((await env.DB.prepare(`SELECT id, handle, created_at FROM users WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all()).results || []).map((u) => [u.id, u]));
  return list.filter((p) => users.get(p.a) && users.get(p.b)).map((p) => ({
    a: users.get(p.a).handle, b: users.get(p.b).handle, aJoined: users.get(p.a).created_at, bJoined: users.get(p.b).created_at,
    score: p.score, why: p.why, strong: p.score >= 5,
  }));
}

// ---- Owner: Discord ----------------------------------------------------------------------------------------------
export function discordChannels(env) {
  return [
    { key: 'notes', name: 'Patch notes channel', ready: Boolean(env.DISCORD_NOTES_WEBHOOK) },
    { key: 'pulls', name: 'Pulls feed channel', ready: Boolean(env.DISCORD_PULLS_WEBHOOK) },
  ];
}

/** One message to a channel webhook. Nobody is pinged: mentions are turned off. */
export async function discordPost(env, body, fetcher = fetch) {
  const channel = body.channel === 'notes' ? 'notes' : 'pulls';
  const hook = channel === 'notes' ? env.DISCORD_NOTES_WEBHOOK : env.DISCORD_PULLS_WEBHOOK;
  if (!hook) fail("That channel isn't set up on the site.");
  const text = cleanText(body.text, 1900, 'message', 2);
  const res = await fetcher(hook, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'poke-pack.rip', avatar_url: 'https://poke-pack.rip/assets/avatar-round-v3.png', allowed_mentions: { parse: [] }, content: text }),
  });
  if (!res.ok) fail(`Discord said no (${res.status}). Try again in a minute.`, 502);
  return { channel, text };
}
