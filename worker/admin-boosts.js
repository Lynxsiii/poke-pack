/* Boost scheduler (admin panel drop 4b): windows of time when the coin jar fills faster or grading costs less
   (js/boosts.js has the kinds and the rules). Stored in admin_state 'boosts', loaded with the shop state
   (worker/admin-shop.js shopState) and sent to the page in GET /api/site. The weekly events are a separate thing and stay
   off: nothing here touches js/events-rules.js.

     GET  /api/admin/boosts
     POST /api/admin/boosts       { kind, value, from, until, note }
     POST /api/admin/boosts/end   { id } */
import { BOOST_KINDS } from '../js/boosts.js';
import { forgetShop, shopState } from './admin-shop.js';

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const parse = (v) => { try { return JSON.parse(v || '[]') || []; } catch { return []; } };
const read = async (env) => parse((await env.DB.prepare("SELECT value FROM admin_state WHERE key = 'boosts'").first().catch(() => null))?.value);
const write = (env, list) => env.DB.prepare(`INSERT INTO admin_state (key, value, at) VALUES ('boosts', ?, ?)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, at = excluded.at`).bind(JSON.stringify(list), Date.now()).run();

export async function boostsView(env) {
  const now = Date.now();
  const list = await read(env);
  return {
    boosts: list.map((b) => ({ ...b, state: b.until && b.until <= now ? 'ended' : b.from && now < b.from ? 'scheduled' : 'on' })).reverse(),
    kinds: Object.fromEntries(Object.entries(BOOST_KINDS).map(([k, v]) => [k, { name: v.name, min: v.min, max: v.max, unit: v.unit }])),
  };
}

export async function addBoost(env, body) {
  const kind = String(body.kind || '');
  const spec = BOOST_KINDS[kind] || fail('Pick what the boost does.');
  const value = Math.round(Number(body.value) * 100) / 100;
  if (!(value >= spec.min && value <= spec.max)) fail(`${spec.name}: ${spec.min}${spec.unit} to ${spec.max}${spec.unit}.`);
  const from = body.from ? Number(body.from) : null;
  const until = body.until ? Number(body.until) : null;
  if (!until) fail('Pick when the boost ends.');
  if (until <= Date.now()) fail('The end has to be in the future.');
  if (from && from >= until) fail('The end has to be after the start.');
  if (until - (from || Date.now()) > 31 * 86_400_000) fail('A boost runs a month at most.');
  const note = String(body.note || '').trim().slice(0, 140);
  const list = (await read(env)).filter((b) => !b.until || b.until > Date.now() - 30 * 86_400_000).slice(-40);
  const boost = { id: Date.now().toString(36), kind, value, from, until, note: note || spec.word(value) };
  list.push(boost);
  await write(env, list);
  forgetShop();
  await shopState(env);
  return boost;
}

export async function endBoost(env, body) {
  const list = await read(env);
  const boost = list.find((b) => b.id === body.id) || fail('No such boost.', 404);
  boost.until = Math.min(boost.until || Infinity, Date.now());
  await write(env, list);
  forgetShop();
  await shopState(env);
  return boost;
}
