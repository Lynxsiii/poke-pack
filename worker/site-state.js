/* Site-wide switches the owner sets in the admin panel: the banner across every page, maintenance mode and the
   feature pauses. Stored as JSON rows in admin_state (worker/admin.js) under 'site.banner', 'site.maintenance' and
   'site.paused'. Read once per isolate and kept for 20 seconds; GET /api/site hands them to the page.

   Maintenance mode: every write from anyone but the owner is refused with the owner's message (reads keep working,
   so the site still shows). Signing in, the panel and test mode stay open so the owner can always get back in.
   A paused feature refuses its writes the same way, with "<name> is paused for a bit". */

export const FEATURES = [
  { key: 'packs', name: 'Opening packs and sealed', re: /^\/api\/(packs\/rip|sealed\/open|vault\/open|cart\/checkout)$/ },
  { key: 'coinflip', name: 'Coinflip', re: /^\/api\/casino\/coinflips(\/|$)/ },
  { key: 'jackpot', name: 'Jackpot', re: /^\/api\/casino\/jackpots(\/|$)/ },
  { key: 'upgrader', name: 'Upgrader', re: /^\/api\/casino\/upgrades?(\/|$)/ },
  { key: 'tins', name: 'Mystery tins', re: /^\/api\/casino\/beta\/tins(\/|$)/ },
  { key: 'battles', name: 'Pack battles', re: /^\/api\/battles(\/|$)/ },
  { key: 'trades', name: 'Trades', re: /^\/api\/trades(\/|$)/ },
  { key: 'grading', name: 'Grading', re: /^\/api\/grading(\/|$)/ },
  { key: 'selling', name: 'Selling cards', re: /^\/api\/cards\/sell/ },
  { key: 'chat', name: 'Chat, DMs and comments', re: /^\/api\/(chat|lounge|dms)(\/|$)|^\/api\/u\/[^/]+\/comments$/ },
  { key: 'redeem', name: 'Promo codes', re: /^\/api\/redeem$/ },
  { key: 'signup', name: 'New sign-ups', re: /^\/api\/auth\/signup$/ },
  // Bots: players can still play each other; only bringing a bot in is refused.
  { key: 'bot-flip', bot: true, name: 'Coinflip bot', re: /^\/api\/casino\/coinflips\/bot$|^\/api\/casino\/coinflips\/[^/]+\/bot$/ },
  { key: 'bot-jackpot', bot: true, name: 'Jackpot bots', re: /^\/api\/casino\/jackpots\/[^/]+\/bot$/ },
  { key: 'bot-battle', bot: true, name: 'Pack battle bots', re: /^\/api\/battles\/[^/]+\/bot$/ },
  { key: 'bot-tcg', bot: true, name: 'Card game bots', re: /^\/api\/tcg\/bot\/start$/ },
];
const OPEN_IN_MAINTENANCE = /^\/api\/(auth\/(signin|signout|signin\/code)|admin(\/|$)|test-mode(\/|$)|site$)/;

let cache = null;
let cacheAt = 0;
const TTL = 20_000;
export const forgetSiteState = () => { cache = null; cacheAt = 0; };

const parse = (v, fallback) => { try { return v ? JSON.parse(v) : fallback; } catch { return fallback; } };

export async function siteState(env) {
  const now = Date.now();
  if (cache && now - cacheAt < TTL) return cache;
  let rows = [];
  try {
    rows = (await env.DB.prepare("SELECT key, value FROM admin_state WHERE key IN ('site.banner', 'site.maintenance', 'site.paused')").all()).results || [];
  } catch { rows = []; } // no admin_state yet: nothing is set
  const by = Object.fromEntries(rows.map((r) => [r.key, parse(r.value, null)]));
  let banner = by['site.banner'];
  if (!banner?.text || (banner.until && banner.until <= now)) banner = null;
  const maintenance = by['site.maintenance']?.on ? { on: true, message: by['site.maintenance'].message || 'The site is down for a quick fix. Back soon.' } : { on: false };
  const paused = by['site.paused'] && typeof by['site.paused'] === 'object' ? by['site.paused'] : {};
  cache = { banner, maintenance, paused };
  cacheAt = now;
  return cache;
}

/** What the page needs: GET /api/site. */
export async function publicSite(env) {
  const s = await siteState(env);
  return {
    banner: s.banner ? { id: s.banner.id, text: s.banner.text, tone: s.banner.tone || 'info', link: s.banner.link || '', linkLabel: s.banner.linkLabel || '' } : null,
    maintenance: s.maintenance,
    paused: FEATURES.filter((f) => s.paused[f.key]).map((f) => f.key),
  };
}

/**
 * Before a write: null when it may go ahead, else { status, error }. `isOwnerRequest()` is only called when something is
 * switched on, so a normal request never looks up who is asking.
 */
export async function siteGate(env, path, method, isOwnerRequest) {
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return null;
  const s = await siteState(env);
  const feature = FEATURES.find((f) => s.paused[f.key] && f.re.test(path));
  if (!s.maintenance.on && !feature) return null;
  if (s.maintenance.on && OPEN_IN_MAINTENANCE.test(path)) return null;
  if (await isOwnerRequest()) return null;
  if (s.maintenance.on) return { status: 503, error: s.maintenance.message, maintenance: true };
  return { status: 503, error: `${feature.name}: paused for a bit. Try again soon.`, paused: feature.key };
}
