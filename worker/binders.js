/* More than one binder, and master set binders.

   The first binder stays where it always was (profiles.binder, look in
   users.binder_look). Every other binder is a row in `binders`
   (worker/binder-lock.js BINDERS_DDL, migration 0044):
   - kind 'free': a binder the player names, dresses and fills, like the first.
   - kind 'set':  a locked master set. One pocket for every card of the set, in
     set order, written once by POST /api/binders/lock-set. Its pockets can't
     be edited; the whole set comes out together when the player unlocks it
     and types the set's name.
   A pocket in any binder holds one copy back from selling, staking and trading
   (worker/binder-lock.js counts them all), so the total pockets of a card can
   never pass the copies the player holds.

   GET    /api/binders is not needed: the save carries `binders`.
   POST   /api/binders                  { name? }            a new empty binder
   PUT    /api/binders/:id              { slots?, look? }    a free binder's pockets or look
   DELETE /api/binders/:id              { confirm? }         remove a binder (a set binder needs the set's name)
   POST   /api/binders/lock-set         { setId }            lock a finished set into its own binder */
import { PLAYABLE_SETS } from "../js/catalog.js";
import { normalizeBinderLook } from "../js/binder-looks.js";
import { dexId, homeSetId, isBoxPromoId } from "../js/card-home.js";
import { allPocketCounts } from "./binder-lock.js";

export const BINDER_PAGE = 9;
export const BINDER_MAX_SLOTS = BINDER_PAGE * 40;
/** Binders a player fills, the first one included. Master set binders are not counted. */
export const MAX_FREE_BINDERS = 12;

const noTable = (err) => { if (/no such table/i.test(String(err?.message || err))) return { results: [] }; throw err; };
const parse = (text, fallback) => { try { const v = JSON.parse(text); return v ?? fallback; } catch { return fallback; } };
const safeCardId = (id) => typeof id === "string" && /^[a-z0-9-]{3,48}$/i.test(id);

function normalizeSlots(raw) {
  const list = Array.isArray(raw) ? raw.slice(0, BINDER_MAX_SLOTS) : [];
  while (list.length < BINDER_PAGE * 2) list.push(null);
  while (list.length % BINDER_PAGE !== 0) list.push(null);
  return list.map((slot) => (!slot || typeof slot !== "object" || !safeCardId(slot.id) ? null : { id: String(slot.id), reverse: Boolean(slot.reverse) }));
}

const publicBinder = (row) => ({
  id: row.id,
  kind: row.kind === "set" ? "set" : "free",
  setId: row.set_id || "",
  look: normalizeBinderLook(parse(row.look, null)),
  slots: row.kind === "set" ? parse(row.slots, []).filter((slot) => slot && safeCardId(slot.id)) : normalizeSlots(parse(row.slots, [])),
  createdAt: Number(row.created_at) || 0,
});

/** A player's extra binders, oldest first, as the save carries them. */
export async function listBinders(env, userId) {
  const rows = (await env.DB.prepare("SELECT id, kind, set_id, look, slots, created_at FROM binders WHERE user_id = ? ORDER BY created_at, id").bind(userId).all().catch(noTable)).results || [];
  return rows.map(publicBinder);
}

/** Statements that remove every extra binder of an account (reset, delete). */
export const clearBindersStmts = (env, userId) => [env.DB.prepare("DELETE FROM binders WHERE user_id = ?").bind(userId)];

/**
 * The pockets of a finished set: one owned id for every card of the set, in the set's order.
 * `owned` is raw copies plus active slabs. Null when a card is missing.
 */
export function masterSetSlots(set, owned, catalog = []) {
  const groups = new Map(); // dexId -> an owned id that counts as it
  for (const [id, n] of Object.entries(owned || {})) {
    if (!(n > 0) || id.indexOf("-") <= 0 || isBoxPromoId(id) || homeSetId(id) !== set.id) continue;
    const key = dexId(id);
    if (!groups.has(key) || id === key) groups.set(key, id);
  }
  if (groups.size < (set.totalCount || Infinity)) return null;
  const order = new Map();
  catalog.forEach((card, i) => { const key = dexId(card.id); if (!order.has(key)) order.set(key, i); });
  const keys = [...groups.keys()].sort((a, b) => (order.get(a) ?? 1e9) - (order.get(b) ?? 1e9) || a.localeCompare(b, "en", { numeric: true }));
  return keys.map((key) => ({ id: groups.get(key), reverse: false }));
}

export async function handleBinders(path, method, request, env, deps) {
  const { json, requireUser, readJson, loadSave, loadSetCards, ownedWithSlabs, inventoryMap } = deps;
  const auth = await requireUser(request, env);
  if (auth.response) return auth.response;
  const userId = auth.user.id;
  const done = async (extra = {}) => json({ save: await loadSave(env, userId), ...extra });
  const owned = async () => ownedWithSlabs(env, userId, (await inventoryMap(env, userId)).collection);

  if (path === "/api/binders" && method === "POST") {
    const body = await readJson(request);
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM binders WHERE user_id = ? AND kind = 'free'").bind(userId).first("n");
    if (Number(count) + 1 >= MAX_FREE_BINDERS) return json({ error: `You can keep ${MAX_FREE_BINDERS} binders. Remove one to start another.` }, 400);
    const look = normalizeBinderLook({ name: typeof body?.name === "string" ? body.name : "" });
    const id = `bd_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    await env.DB.prepare("INSERT INTO binders (id, user_id, kind, set_id, look, slots, created_at) VALUES (?, ?, 'free', NULL, ?, ?, ?)")
      .bind(id, userId, JSON.stringify(look), JSON.stringify(normalizeSlots([])), Date.now()).run();
    return done({ binderId: id });
  }

  if (path === "/api/binders/lock-set" && method === "POST") {
    const body = await readJson(request);
    const set = PLAYABLE_SETS.find((row) => row.id === String(body?.setId || ""));
    if (!set || !(set.totalCount > 0)) return json({ error: "Unknown set." }, 400);
    const had = await env.DB.prepare("SELECT id FROM binders WHERE user_id = ? AND set_id = ?").bind(userId, set.id).first();
    if (had) return json({ error: `${set.name} is already locked in.` }, 409);
    const have = await owned();
    const slots = masterSetSlots(set, have, await loadSetCards(env, request, set).catch(() => []));
    if (!slots) return json({ error: `You need every ${set.name} card to lock it in.` }, 400);
    // Each card needs a copy no other binder is holding: the set binder takes one more of each.
    const held = await allPocketCounts(env, userId);
    const short = slots.filter((slot) => (held[slot.id] || 0) + 1 > (have[slot.id] || 0));
    if (short.length) {
      return json({ error: `${short.length === 1 ? "One card is" : `${short.length} cards are`} already in another binder and you have no spare copy. Take ${short.length === 1 ? "it" : "them"} out first.`, cards: short.slice(0, 40).map((slot) => slot.id) }, 409);
    }
    const id = `bs_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    try {
      await env.DB.prepare("INSERT INTO binders (id, user_id, kind, set_id, look, slots, created_at) VALUES (?, ?, 'set', ?, ?, ?, ?)")
        .bind(id, userId, set.id, JSON.stringify(normalizeBinderLook({ name: String(set.name || "").slice(0, 24), material: "matte", hardware: "black", page: "black" })), JSON.stringify(slots), Date.now()).run();
    } catch (err) {
      if (/UNIQUE/i.test(String(err?.message || err))) return json({ error: `${set.name} is already locked in.` }, 409);
      throw err;
    }
    // A sale that slipped in between the check and the write: the set is no longer whole, so it does not lock.
    const now = await owned();
    const all = await allPocketCounts(env, userId);
    if (slots.some((slot) => (all[slot.id] || 0) > (now[slot.id] || 0))) {
      await env.DB.prepare("DELETE FROM binders WHERE id = ? AND user_id = ?").bind(id, userId).run();
      return json({ error: `You need every ${set.name} card to lock it in.` }, 409);
    }
    return done({ binderId: id });
  }

  const match = /^\/api\/binders\/(b[ds]_[a-f0-9]{16})$/.exec(path);
  if (!match) return json({ error: "Not found." }, 404);
  const row = await env.DB.prepare("SELECT id, kind, set_id, look, slots, created_at FROM binders WHERE id = ? AND user_id = ?").bind(match[1], userId).first();
  if (!row) return json({ error: "That binder is gone." }, 404);

  if (method === "PUT") {
    const body = await readJson(request);
    let slots = null;
    if (Object.prototype.hasOwnProperty.call(body || {}, "slots")) {
      if (row.kind === "set") return json({ error: "A master set binder can't be rearranged. Unlock the set to take its cards out." }, 409);
      if (!Array.isArray(body.slots)) return json({ error: "Binder must be a list of pockets." }, 400);
      if (body.slots.length > BINDER_MAX_SLOTS) return json({ error: "Binder is too large." }, 400);
      slots = normalizeSlots(body.slots);
      const have = await owned();
      const held = await allPocketCounts(env, userId, row.id);
      for (const slot of slots) {
        if (!slot) continue;
        held[slot.id] = (held[slot.id] || 0) + 1;
        if (held[slot.id] > (have[slot.id] || 0)) return json({ error: "That pocket needs a card you own that isn't in another binder." }, 400);
      }
    }
    let look = null;
    if (Object.prototype.hasOwnProperty.call(body || {}, "look")) {
      look = normalizeBinderLook(body.look);
      if (row.kind === "set") look.name = normalizeBinderLook(parse(row.look, null)).name; // a set binder keeps its set's name
      if (look.edition && deps.ownedEditionIds && !(await deps.ownedEditionIds(env, userId)).includes(look.edition)) look.edition = "";
    }
    if (slots == null && look == null) return json({ error: "Nothing to change." }, 400);
    await env.DB.prepare("UPDATE binders SET slots = COALESCE(?, slots), look = COALESCE(?, look) WHERE id = ? AND user_id = ?")
      .bind(slots ? JSON.stringify(slots) : null, look ? JSON.stringify(look) : null, row.id, userId).run();
    return done();
  }

  if (method === "DELETE") {
    const body = await readJson(request).catch(() => ({}));
    if (row.kind === "set") {
      const set = PLAYABLE_SETS.find((item) => item.id === row.set_id);
      const want = String(set?.name || row.set_id || "").trim().toLowerCase();
      if (String(body?.confirm || "").trim().toLowerCase() !== want) return json({ error: "Type the set's name to unlock it." }, 400);
    }
    await env.DB.prepare("DELETE FROM binders WHERE id = ? AND user_id = ?").bind(row.id, userId).run();
    return done();
  }
  return json({ error: "Not found." }, 404);
}
