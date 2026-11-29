/* Card editor (admin panel drop 4b): fix a card's name or rarity, change how often it turns up in its pool, or take it
   out of packs, without a deploy. Stored in admin_state 'cards.edits' as { cardId: { name, rarity, pullWeight, noPack,
   reason, at } }, loaded with the shop state (worker/admin-shop.js) and laid on the cards wherever they are loaded, here
   and on the page (js/card-edits.js). Prices have their own lock (worker/admin-tools.js).

     GET  /api/admin/card?id=<cardId>   the card as it is now, its own values, the set's rarities
     POST /api/admin/card               { id, name, rarity, pullWeight, noPack, reason }  empty field = the card's own
     POST /api/admin/card/reset         { id }
     GET  /api/admin/cards              every fixed card */
import { ALL_SETS } from '../js/catalog.js';
import { EDIT_FIELDS } from '../js/card-edits.js';
import { forgetShop, shopState } from './admin-shop.js';

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const read = async (env) => {
  const row = await env.DB.prepare("SELECT value FROM admin_state WHERE key = 'cards.edits'").first().catch(() => null);
  try { return JSON.parse(row?.value || '{}') || {}; } catch { return {}; }
};
const write = (env, edits) => env.DB.prepare(`INSERT INTO admin_state (key, value, at) VALUES ('cards.edits', ?, ?)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, at = excluded.at`).bind(JSON.stringify(edits), Date.now()).run();

async function cardAndSet(env, request, id, deps) {
  const cardId = String(id || '');
  const set = ALL_SETS.find((s) => cardId.startsWith(`${s.id}-`));
  if (!set) fail('No such card.', 404);
  const cards = await deps.loadSetCards(env, request, set);
  const card = cards.find((c) => c.id === cardId) || fail('No such card.', 404);
  return { card, cards, set };
}

export async function cardView(env, request, id, deps) {
  await shopState(env);
  const { card, cards, set } = await cardAndSet(env, request, id, deps);
  const own = card._orig || Object.fromEntries(EDIT_FIELDS.map((f) => [f, card[f]]));
  const edits = await read(env);
  return {
    card: { id: card.id, name: card.name, number: card.number, rarity: card.rarity, pullWeight: card.pullWeight ?? null, noPack: Boolean(card.noPack),
      image: card.imageSmall || card.image || '', set: set.name },
    own: { name: own.name, rarity: own.rarity, pullWeight: own.pullWeight ?? null, noPack: Boolean(own.noPack) },
    edit: edits[card.id] || null,
    rarities: [...new Set(cards.filter((c) => c.id.startsWith(`${set.id}-`)).map((c) => c._orig?.rarity ?? c.rarity).filter(Boolean))].sort(),
  };
}

export async function saveCard(env, request, body, deps) {
  const { card, cards, set } = await cardAndSet(env, request, body.id, deps);
  const reason = String(body.reason || '').trim();
  if (reason.length < 3) fail('Say why (it goes in the log).');
  const own = card._orig || card;
  const edit = {};
  const name = String(body.name ?? '').trim();
  if (name && name !== own.name) {
    if (name.length > 80) fail('A name is 80 characters at most.');
    edit.name = name;
  }
  const rarity = String(body.rarity ?? '').trim();
  if (rarity && rarity !== own.rarity) {
    const known = new Set(cards.filter((c) => c.id.startsWith(`${set.id}-`)).map((c) => c._orig?.rarity ?? c.rarity));
    if (!known.has(rarity)) fail(`Pick a rarity ${set.name} has.`);
    edit.rarity = rarity;
  }
  if (body.pullWeight !== '' && body.pullWeight != null) {
    const w = Math.round(Number(body.pullWeight) * 100) / 100;
    if (!(w >= 0.05 && w <= 20)) fail('How often: 0.05 to 20 (1 is the same as the rest of its pool).');
    if (w !== (Number(own.pullWeight) || 1)) edit.pullWeight = w;
  }
  if (Boolean(body.noPack) !== Boolean(own.noPack)) edit.noPack = Boolean(body.noPack);
  if (!Object.keys(edit).length) fail('Nothing changed from the card as it is.');
  const edits = await read(env);
  const before = edits[card.id] || null;
  edits[card.id] = { ...edit, reason: reason.slice(0, 200), at: Date.now() };
  await write(env, edits);
  forgetShop();
  await shopState(env);
  return { id: card.id, name: own.name, edit, before };
}

export async function resetCard(env, body) {
  const edits = await read(env);
  const id = String(body.id || '');
  if (!edits[id]) fail('That card has no fix.', 404);
  const before = edits[id];
  delete edits[id];
  await write(env, edits);
  forgetShop();
  await shopState(env);
  return { id, before };
}

export async function cardsList(env) {
  const edits = await read(env);
  return Object.entries(edits).map(([id, e]) => ({ id, ...e })).sort((a, b) => b.at - a.at);
}
