/**
 * Help with building a deck out of the cards a player owns (docs/tcg-plan.md):
 *
 *   leadsOf      the Pokémon worth building around
 *   buildAround  a legal deck around one of them
 *   tipsFor      what the deck in the editor is missing, one step at a time
 *   finishDeck   fill what is left
 *   showOff      the same deck in the priciest prints owned (or the plainest)
 *   upgradesFor  swaps from the collection that make a deck stronger
 *
 * Pure rules like js/tcg/decks.js: a `pool` is [{ def, owned }] of every card the
 * player owns (js/tcg-page.js ownedPool), a deck's `cards` is { catalogId: copies }.
 * Nothing here adds a card the player doesn't own, except basic Energy, which is free.
 */

import { FREE_ENERGY, isFreeEnergy } from "./cards.js";
import { trainerAim } from "./trainers.js";
import { notLegal, rulesOf } from "./decks.js";

const nameOf = (def) => def.deckName || def.name;
const isBasicEnergy = (def) => def?.kind === "energy" && def.basic;
const needsOf = (def) => new Set((def.attacks || []).flatMap((a) => a.cost).filter((c) => c !== "Colorless"));
const fits = (def, types) => [...needsOf(def)].every((t) => types.includes(t));

/** How good a Pokémon is at simply hitting: its best damage for its cost, and its HP. */
function worth(def) {
  const hit = Math.max(0, ...(def.attacks || []).map((a) => a.damage / (a.cost.length + 1)));
  return hit * 2 + def.hp / 10;
}

/** What an Ability adds to a deck from the Bench: cards, searches, Energy. */
function helps(def) {
  const use = def.ability?.use;
  if (!use) return 0;
  return { draw: 6, search: 6, energize: 8, heal: 3, recover: 2 }[trainerAim(use.steps)] || 0;
}

/**
 * Two prints are the same card when they play the same: one name, and for a Pokémon the same HP,
 * attacks and Ability (Surging Sparks has two different Exeggcute; its three Pikachu ex are one card).
 */
export function sameAs(def) {
  if (!def) return "";
  if (def.kind !== "pokemon") return `${def.kind}:${nameOf(def)}`;
  return `p:${def.name}:${def.hp}:${def.attacks.map((a) => `${a.name}/${a.cost.join("")}/${a.damage}`).join(",")}:${def.abilityName || ""}`;
}

export const jobOf = (def) => (def.kind !== "trainer" ? "" : def.sub === "tool" ? "tool" : def.sub === "stadium" ? "stadium" : trainerAim(def.fx || []));

/** What a card is in a deck for, in a few words, under a suggested card. */
export function roleOf(def) {
  if (def.kind === "pokemon") {
    if (helps(def)) return { draw: "Draws from the Bench", search: "Searches from the Bench", energize: "Powers up your Pokémon", heal: "Heals from the Bench", recover: "Gets cards back" }[trainerAim(def.ability.use.steps)];
    const type = [...needsOf(def)][0];
    return def.stage === "basic" ? (type ? `Hits for ${type}` : "Hits with any Energy") : `Evolves from ${def.evolvesFrom}`;
  }
  if (def.kind === "energy") return "Special Energy";
  return (
    {
      draw: "Draws cards",
      refresh: "A new hand",
      search: "Finds cards in your deck",
      switch: "Switches your Active",
      gust: "Pulls up one of theirs",
      energize: "Speeds up Energy",
      heal: "Heals",
      tool: "Pokémon Tool",
      stadium: "Stadium",
      trade: "Trades cards for cards",
      recover: "Gets cards back",
      hammer: "Removes their Energy",
      cure: "Cures conditions",
      evolve: "Skips a Stage",
    }[jobOf(def)] || "Trainer"
  );
}

/** How strong a Trainer is inside its job: a Supporter that draws more, a search that finds Pokémon over Energy. */
function pickFirst(def) {
  const steps = def.fx || [];
  const draw = steps.find((st) => st.op === "draw" || st.op === "drawTo");
  const search = steps.find((st) => st.op === "search");
  return (draw?.n || 0) + (search ? (/energy/i.test(String(search.what)) ? 0 : 3) + (search.n || 1) : 0);
}

// Trainers by job, the way a list is written (the house bot's deck uses the same counts, js/tcg/decks.js).
const QUOTA = [["draw", 6], ["refresh", 4], ["search", 7], ["switch", 3], ["gust", 2], ["evolve", 2], ["energize", 3], ["tool", 3], ["stadium", 2], ["recover", 2], ["heal", 2], ["trade", 2], ["hammer", 2], ["cure", 1]];
// What a player's own deck is filled with: the jobs every list wants. Healing, hammers and cures are left to taste.
const BUILD_QUOTA = [["draw", 6], ["refresh", 3], ["search", 7], ["switch", 3], ["gust", 2], ["evolve", 2], ["energize", 2], ["recover", 2], ["tool", 2], ["stadium", 1]];
const WEAK_JOBS = ["cure", "hammer", "heal", "counters", "move", "tools", "stash", "form"];

/**
 * The working table for one deck: the pool grouped into cards (prints together), what the deck
 * holds, and `put`, which adds copies without ever breaking a deck rule or taking a card not owned.
 */
function tableFor(pool, format, cards = {}) {
  const rules = rulesOf(format);
  const groups = new Map();
  const byId = new Map();
  for (const p of pool) {
    if (!p.def || !(p.owned > 0)) continue;
    byId.set(p.def.id, p.def);
    if (!p.def.playable || notLegal(p.def, format) || isBasicEnergy(p.def)) continue;
    const key = sameAs(p.def);
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, def: p.def, prints: [], owned: 0 }));
    g.prints.push({ id: p.def.id, owned: p.owned });
    g.owned += p.owned;
  }
  const t = { rules, groups, byId, cards: { ...cards }, format };
  t.all = [...groups.values()];
  t.mons = t.all.filter((g) => g.def.kind === "pokemon");
  t.trainers = t.all.filter((g) => g.def.kind === "trainer");
  t.specials = t.all.filter((g) => g.def.kind === "energy");
  t.defOf = (id) => byId.get(id) || FREE_ENERGY_DEFS.get(id) || null;
  t.size = () => Object.values(t.cards).reduce((a, n) => a + n, 0);
  t.inDeck = (g) => g.prints.reduce((a, p) => a + (t.cards[p.id] || 0), 0);
  t.named = (name) => Object.entries(t.cards).reduce((a, [id, n]) => a + (t.defOf(id) && !isBasicEnergy(t.defOf(id)) && nameOf(t.defOf(id)) === name ? n : 0), 0);
  t.club = (club) => Object.entries(t.cards).some(([id]) => t.defOf(id)?.club === club);
  /** How many more copies of this card the deck may take. */
  t.room = (g) => {
    const def = g.def;
    const byName = def.any ? Infinity : (def.cap || rules.copies) - t.named(nameOf(def));
    const club = def.club ? (t.club(def.club) ? 0 : 1) : Infinity;
    return Math.max(0, Math.min(rules.deckSize - t.size(), byName, club, g.owned - t.inDeck(g)));
  };
  t.put = (g, n) => {
    let left = Math.min(n, t.room(g));
    const took = left;
    for (const p of g.prints) {
      if (left <= 0) break;
      const k = Math.min(left, p.owned - (t.cards[p.id] || 0));
      if (k <= 0) continue;
      t.cards[p.id] = (t.cards[p.id] || 0) + k;
      left -= k;
    }
    return took - left;
  };
  t.take = (g, n) => {
    let left = n;
    for (const p of [...g.prints].reverse()) {
      const k = Math.min(left, t.cards[p.id] || 0);
      if (!k) continue;
      t.cards[p.id] -= k;
      if (!t.cards[p.id]) delete t.cards[p.id];
      left -= k;
    }
    return n - left;
  };
  t.groupOf = (id) => groups.get(sameAs(t.defOf(id))) || null;
  t.count = (test) => Object.entries(t.cards).reduce((a, [id, n]) => a + (t.defOf(id) && test(t.defOf(id)) ? n : 0), 0);
  /** The Pokémon in the deck, as groups with their copies. */
  t.held = (kind) => t.all.filter((g) => g.def.kind === kind && t.inDeck(g) > 0);
  /** The Energy types the deck's attackers ask for, most asked first. */
  t.types = () => {
    const asks = {};
    for (const g of t.held("pokemon")) for (const type of needsOf(g.def)) asks[type] = (asks[type] || 0) + t.inDeck(g);
    return Object.keys(asks).sort((a, b) => asks[b] - asks[a]);
  };
  t.asks = () => {
    const asks = {};
    for (const g of t.held("pokemon")) for (const type of needsOf(g.def)) asks[type] = (asks[type] || 0) + t.inDeck(g);
    return asks;
  };
  /** The best owned card a Pokémon evolves from, and so on down to a Basic: [basic, ..., g]. */
  t.lineTo = (g) => {
    const line = [g];
    for (let cur = g; cur.def.stage !== "basic" && cur.def.evolvesFrom && line.length < 3; ) {
      const below = t.mons.filter((m) => m.def.name === cur.def.evolvesFrom).sort((a, b) => t.inDeck(b) - t.inDeck(a) || b.owned - a.owned || worth(b.def) - worth(a.def))[0];
      if (!below) return null;
      line.unshift(below);
      cur = below;
    }
    return line[0].def.stage === "basic" ? line : null;
  };
  /** Every evolution line the pool can make, top card last. */
  t.lines = () => t.mons.map((g) => t.lineTo(g)).filter(Boolean);
  return t;
}

const FREE_ENERGY_DEFS = new Map(FREE_ENERGY.map((e) => [e.id, { id: e.id, kind: "energy", basic: true, name: `${e.type} Energy`, provides: [e.type], playable: true }]));
const energyId = (type) => FREE_ENERGY.find((e) => e.type === type)?.id;

/** A line's worth as the heart of a deck: what its top hits for, a little for each Stage, and how much of it is owned. */
function lineScore(line) {
  const top = line[line.length - 1];
  const owned = Math.min(...line.map((g) => Math.min(g.owned, 4))) / (top.def.stage === "basic" ? 4 : 3);
  return (worth(top.def) * (1 + 0.12 * (line.length - 1)) + line.reduce((a, g) => a + helps(g.def), 0)) * (0.55 + 0.45 * Math.min(1, owned)) * (top.def.rule ? 1.3 : 1) * (needsOf(top.def).size > 2 ? 0.85 : 1);
}

/**
 * The Pokémon worth building around, best first: [{ id, name, types, line: [ids], full }].
 * `full` says the player owns enough of every Stage for a real line.
 */
export function leadsOf(pool, format = "standard", max = 6) {
  const t = tableFor(pool, format);
  const seen = new Set();
  const out = [];
  for (const line of t.lines().sort((a, b) => lineScore(b) - lineScore(a))) {
    const top = line[line.length - 1];
    if (!lineScore(line) || seen.has(top.def.name) || !top.def.attacks.some((a) => a.damage > 0)) continue;
    seen.add(top.def.name);
    const best = [...top.prints].sort((a, b) => b.owned - a.owned)[0];
    out.push({ id: best.id, name: top.def.name, types: [...needsOf(top.def)], owned: top.owned, stages: line.length, full: line.every((g, i) => g.owned >= (i === 0 ? 3 : 2)) });
    if (out.length >= max) break;
  }
  return out;
}

const SIZES = { main: [[4], [4, 3], [4, 3, 3]], partner: [[3], [3, 2], [3, 2, 2]], support: [[2], [2, 2], [2, 1, 1]] };

function putLine(t, line, counts) {
  // Never more of a Stage than of the one under it.
  let below = Infinity;
  let got = 0;
  line.forEach((g, i) => {
    const want = Math.min(counts[i], below);
    const has = t.inDeck(g);
    if (has < want) got += t.put(g, want - has);
    below = Math.max(1, t.inDeck(g));
  });
  return got;
}

/** Fill a deck that has its Pokémon chosen (or not): partners, Trainers by job, Energy. */
function fill(t, { mons = true, types: given = null } = {}) {
  const rules = t.rules;
  const left = () => rules.deckSize - t.size();
  const monCount = () => t.count((d) => d.kind === "pokemon");
  const basicCount = () => t.count((d) => d.kind === "pokemon" && d.stage === "basic");
  let types = given?.length ? given : t.types().slice(0, 2);
  const inLine = (line) => line.some((g) => t.inDeck(g));
  const suits = (g) => fits(g.def, types);

  // Stages with nothing under them first: a Stage 1 with no Basic never comes out.
  for (const g of t.held("pokemon")) {
    if (g.def.stage === "basic") continue;
    const line = t.lineTo(g);
    if (line) putLine(t, line, line.map(() => t.inDeck(g)));
  }
  if (mons) {
    if (!types.length) {
      const lead = t.lines().sort((a, b) => lineScore(b) - lineScore(a))[0];
      if (lead) putLine(t, lead, SIZES.main[lead.length - 1]);
      types = t.types().slice(0, 2);
    }
    const ranked = t.lines().filter((l) => lineScore(l) > 0 && suits(l[l.length - 1]) && l.every(suits)).sort((a, b) => lineScore(b) - lineScore(a));
    // A line is new while its top card isn't in: Magnezone still goes on a Magneton line already there.
    const fresh = (line) => !t.inDeck(line[line.length - 1]);
    const TARGET = Math.round(rules.deckSize * 0.3);
    const support = ranked.filter((l) => fresh(l) && helps(l[l.length - 1].def)).sort((a, b) => helps(b[b.length - 1].def) - helps(a[a.length - 1].def) || a.length - b.length)[0];
    if (support && monCount() < TARGET) putLine(t, support, SIZES.support[support.length - 1]);
    for (const line of ranked) {
      if (monCount() >= TARGET - 2) break;
      if (fresh(line)) putLine(t, line, SIZES.partner[line.length - 1]);
    }
    // Enough Basic Pokémon to open with: the sturdiest that fit, then more copies of what is in.
    const basics = t.mons.filter((g) => g.def.stage === "basic" && suits(g)).sort((a, b) => worth(b.def) - worth(a.def));
    for (const g of basics) if (basicCount() < 9 && left() > 0 && !t.inDeck(g)) t.put(g, 2);
    for (const g of t.held("pokemon").filter((h) => h.def.stage === "basic")) if (basicCount() < 9) t.put(g, 4 - t.inDeck(g));
  }

  // Trainers by job. About a dozen Energy is kept back for the attackers.
  const energyWant = Math.round(rules.deckSize * (types.length > 1 ? 0.25 : 0.21));
  const room = () => left() - energyWant;
  const supporters = () => t.count((d) => d.sub === "supporter");
  const putTrainer = (g, k) => {
    const cap = g.def.sub === "supporter" ? Math.max(0, 10 - supporters()) : Infinity;
    return t.put(g, Math.max(0, Math.min(k, room(), cap)));
  };
  const needsCandy = t.held("pokemon").some((g) => g.def.line === 2);
  for (const [job, want] of BUILD_QUOTA) {
    if (job === "evolve" && !needsCandy) continue;
    let more = want - t.count((d) => jobOf(d) === job);
    for (const g of t.trainers.filter((x) => jobOf(x.def) === job).sort((a, b) => pickFirst(b.def) - pickFirst(a.def))) {
      if (more <= 0) break;
      more -= putTrainer(g, Math.min(more, g.def.sub === "tool" || g.def.sub === "stadium" ? 2 : 4));
    }
  }
  // Still room: the useful Trainers up to a full playset, then a Special Energy that suits, then more Pokémon.
  for (const job of ["draw", "search", "refresh", "switch", "energize", "gust"]) for (const g of t.trainers.filter((x) => jobOf(x.def) === job && t.inDeck(x)).sort((a, b) => pickFirst(b.def) - pickFirst(a.def))) putTrainer(g, 4);
  for (const g of t.specials) {
    const gives = g.def.provides || [];
    const only = g.def.special?.only?.types;
    if (only && !only.some((x) => types.includes(x))) continue;
    if (!gives.some((x) => types.includes(x)) || gives.some((x) => !types.includes(x) && x !== "Colorless")) continue;
    t.put(g, Math.max(0, Math.min(2, room())));
  }
  if (mons) {
    // Few Trainers owned leaves room: more Pokémon, up to about a third of the deck, before it all turns into Energy.
    const cap = () => Math.min(room(), Math.round(rules.deckSize * 0.37) - monCount());
    for (const g of t.held("pokemon").filter((h) => h.def.stage === "basic").sort((a, b) => worth(b.def) - worth(a.def))) if (cap() > 0) t.put(g, Math.min(cap(), 4 - t.inDeck(g)));
    for (const line of t.lines().filter((l) => !inLine(l) && l.every(suits)).sort((a, b) => lineScore(b) - lineScore(a))) {
      const counts = SIZES.partner[line.length - 1];
      if (cap() < counts.reduce((a, n) => a + n, 0)) continue;
      putLine(t, line, counts);
    }
    for (const g of t.mons.filter((x) => x.def.stage === "basic" && !needsOf(x.def).size && !t.inDeck(x)).sort((a, b) => worth(b.def) - worth(a.def))) if (cap() > 0) t.put(g, Math.min(2, cap()));
  }

  // Energy: what is left, shared by what the attacks ask for.
  const asks = t.asks();
  const typed = Object.keys(asks).filter((type) => energyId(type));
  if (!typed.length) typed.push((format0(t) === "standard" ? FREE_ENERGY.filter((e) => e.type !== "Fairy") : FREE_ENERGY)[0].type);
  const total = typed.reduce((a, type) => a + (asks[type] || 1), 0);
  let energy = left();
  typed.sort((a, b) => (asks[b] || 1) - (asks[a] || 1));
  typed.forEach((type, i) => {
    const n = i === typed.length - 1 ? energy : Math.min(energy, Math.round((left() * (asks[type] || 1)) / total));
    if (n > 0) t.cards[energyId(type)] = (t.cards[energyId(type)] || 0) + n;
    energy -= n;
  });
  return t;
}
const format0 = (t) => t.format;

/**
 * A legal deck around one Pokémon the player owns: its whole line, partners on the same Energy,
 * Trainers by job, Energy. Returns { cards, types, lead } or null when the lead can't be played.
 */
export function buildAround(pool, format, leadId) {
  const t = tableFor(pool, format);
  const lead = t.groupOf(leadId);
  const line = lead && lead.def.kind === "pokemon" ? t.lineTo(lead) : null;
  if (!line) return null;
  putLine(t, line, SIZES.main[line.length - 1]);
  // The lead's own Energy decides the deck's: partners must attack with it.
  const own = [...new Set(line.flatMap((g) => [...needsOf(g.def)]))];
  fill(t, { types: own.length ? own : null });
  return { cards: t.cards, types: t.types().slice(0, Math.max(2, own.length)), lead: lead.def.name };
}

/** Everything `finishDeck` would add to this deck: { cards, added: [{ id, n }] }. */
export function finishDeck(deck, pool) {
  const t = tableFor(pool, deck.format, deck.cards);
  const before = { ...t.cards };
  if (t.size() < t.rules.deckSize) fill(t, { mons: t.count((d) => d.kind === "pokemon") < Math.round(t.rules.deckSize * 0.2) });
  const added = Object.entries(t.cards)
    .map(([id, n]) => ({ id, n: n - (before[id] || 0) }))
    .filter((x) => x.n > 0);
  return { cards: t.cards, added };
}

/**
 * What the deck is missing, most pressing first: [{ key, id, n, act: "add" | "cut", title, why }].
 * `key` names the tip so the editor can skip it. An "add" names a card the player owns and has room for.
 */
export function tipsFor(deck, pool) {
  const t = tableFor(pool, deck.format, deck.cards);
  const tips = [];
  const size = t.size();
  const full = size >= t.rules.deckSize;
  const room = t.rules.deckSize - size;
  const add = (key, g, n, title, why) => {
    const k = Math.min(n, t.room(g));
    if (k <= 0) return false;
    // Which prints the copies come from: the ones already in the deck first.
    const adds = [];
    let left = k;
    for (const p of [...g.prints].sort((x, y) => (t.cards[y.id] || 0) - (t.cards[x.id] || 0))) {
      const take = Math.min(left, p.owned - (t.cards[p.id] || 0));
      if (take > 0) adds.push({ id: p.id, n: take });
      left -= Math.max(0, take);
    }
    tips.push({ key, id: adds[0].id, n: k, adds, act: "add", title, why });
    return true;
  };
  const mons = t.held("pokemon");
  const basics = t.count((d) => d.kind === "pokemon" && d.stage === "basic");
  const types = t.types().slice(0, 2);

  if (!mons.length) {
    const lead = t.lines().sort((a, b) => lineScore(b) - lineScore(a))[0];
    if (lead) add("start", lead[0], Math.min(4, room), `Start with ${lead[0].def.name}`, lead.length > 1 ? `You own the line up to ${lead[lead.length - 1].def.name}.` : "Your hardest hitter that needs no evolving.");
    return tips;
  }
  // A Stage with nothing to evolve from, or more of it than of the card under it.
  for (const g of mons) {
    if (g.def.stage === "basic") continue;
    const under = t.named(g.def.evolvesFrom);
    const below = t.mons.filter((m) => m.def.name === g.def.evolvesFrom).sort((a, b) => t.inDeck(b) - t.inDeck(a) || worth(b.def) - worth(a.def))[0];
    const have = t.inDeck(g);
    if (!under) {
      if (!below || !add(`under:${g.key}`, below, Math.min(4, have + 1), `${g.def.name} has nothing to evolve from`, `It needs ${g.def.evolvesFrom} in play first. You own ${below.owned}.`)) tips.push({ key: `orphan:${g.key}`, id: g.prints.find((p) => t.cards[p.id]).id, n: have, act: "cut", title: `${g.def.name} can't come out`, why: `You don't own a ${g.def.evolvesFrom} it can evolve from in this format.` });
    } else if (under < have && below) add(`under:${g.key}`, below, have - under + 1, `More ${g.def.evolvesFrom} than ${g.def.name}`, `${have} ${g.def.name} sit on ${under} ${g.def.evolvesFrom}. You own ${below.owned}.`);
    else if (under === have && have < 3 && below && t.room(below)) add(`room:${g.key}`, below, 1, `One more ${g.def.evolvesFrom}`, `A spare under ${g.def.name} means a Knock Out early doesn't end the line.`);
  }
  if (basics < 8) {
    const g = t.mons.filter((m) => m.def.stage === "basic" && fits(m.def, types) && t.room(m)).sort((a, b) => (t.inDeck(b) ? 1 : 0) - (t.inDeck(a) ? 1 : 0) || worth(b.def) - worth(a.def))[0];
    if (g) add("basics", g, Math.min(2, 8 - basics), `Only ${basics} Basic Pokémon`, "With fewer than 8 you'll often open with none and have to draw again.");
  }
  // Trainers by what they do.
  const jobs = (list) => t.count((d) => list.includes(jobOf(d)));
  const best = (list) => t.trainers.filter((g) => list.includes(jobOf(g.def)) && t.room(g)).sort((a, b) => pickFirst(b.def) - pickFirst(a.def))[0];
  const want = [
    [["draw", "refresh"], 6, "draw", "Not much here draws cards", (g) => `${g.def.name} keeps your hand full. You own ${g.owned}.`],
    [["search"], 4, "search", "Nothing finds your Pokémon", (g) => `${g.def.name} gets the card you need out of the deck. You own ${g.owned}.`],
    [["switch"], 2, "switch", "Nothing here can switch your Active", (g) => `${g.def.name} gets a stuck Pokémon out of the way. You own ${g.owned}.`],
    [["gust"], 1, "gust", "Nothing picks what you attack", (g) => `${g.def.name} pulls one of their Benched Pokémon up. You own ${g.owned}.`],
  ];
  for (const [list, n, key, title, why] of want) {
    const have = jobs(list);
    if (have >= n) continue;
    const g = best(list);
    if (g) add(`job:${key}`, g, Math.min(n - have, key === "draw" ? 4 : 2), have && key === "draw" ? `Only ${have} cards that draw` : title, why(g));
  }
  if (t.held("pokemon").some((g) => g.def.line === 2) && !jobs(["evolve"])) {
    const g = best(["evolve"]);
    if (g) add("job:evolve", g, 2, "A Stage 2 with no shortcut", `${g.def.name} skips the Stage 1. You own ${g.owned}.`);
  }
  // Energy the attacks ask for.
  const asks = t.asks();
  for (const type of Object.keys(asks)) {
    const id = energyId(type);
    if (!id || t.count((d) => d.kind === "energy" && (d.provides || []).includes(type))) continue;
    if (room > 0) tips.push({ key: `energy:${type}`, id, n: Math.min(room, Math.max(4, Math.round(12 / Object.keys(asks).length))), adds: [{ id, n: Math.min(room, Math.max(4, Math.round(12 / Object.keys(asks).length))) }], act: "add", title: `No ${type} Energy`, why: `${plural(asks[type], "Pokémon")} here ${asks[type] === 1 ? "needs" : "need"} it to attack. Basic Energy is free.` });
  }
  const energy = t.count((d) => d.kind === "energy");
  if (full && energy > 18) {
    const id = Object.keys(t.cards).filter((x) => isFreeEnergy(x)).sort((a, b) => t.cards[b] - t.cards[a])[0];
    if (id) tips.push({ key: "energy:many", id, n: energy - 15, act: "cut", title: `${energy} Energy is a lot`, why: "About 12 to 15 is plenty. The room is better spent on Trainers that draw and search." });
  }
  return full ? tips.filter((x) => x.act === "cut") : tips;
}
const plural = (n, word) => `${n} ${word}${n === 1 || word === "Pokémon" ? "" : "s"}`;

/** Cards the player owns that go with this deck and aren't at their limit, best first: [{ id, why }]. */
export function fitsFor(deck, pool, max = 12) {
  const t = tableFor(pool, deck.format, deck.cards);
  const types = t.types().slice(0, 2);
  const out = [];
  const push = (g) => g && t.room(g) && !out.some((x) => x.key === g.key) && out.push({ key: g.key, id: g.prints.find((p) => p.owned > (t.cards[p.id] || 0)).id, why: roleOf(g.def) });
  for (const tip of tipsFor(deck, pool)) if (tip.act === "add" && !isFreeEnergy(tip.id)) push(t.groupOf(tip.id));
  for (const g of t.held("pokemon")) for (const up of t.mons.filter((m) => m.def.evolvesFrom === g.def.name && fits(m.def, types))) push(up);
  for (const [job] of QUOTA) for (const g of t.trainers.filter((x) => jobOf(x.def) === job).sort((a, b) => pickFirst(b.def) - pickFirst(a.def)).slice(0, 2)) push(g);
  for (const line of t.lines().filter((l) => l.every((g) => fits(g.def, types))).sort((a, b) => lineScore(b) - lineScore(a))) for (const g of line) push(g);
  return out.slice(0, max);
}

/** Does this card go with the deck's Energy? Used to sort the collection: fitting cards first. */
export function fitsDeck(def, deck, pool) {
  if (def.kind !== "pokemon") return true;
  const types = tableFor(pool, deck.format, deck.cards).types().slice(0, 2);
  return !types.length || fits(def, types);
}

/** The prints of a card the player owns, priciest first: [{ id, owned, inDeck, price }]. */
export function printsOf(id, deck, pool, priceOf) {
  const t = tableFor(pool, deck.format, deck.cards);
  const g = t.groupOf(id);
  if (!g) return [];
  return g.prints.map((p) => ({ id: p.id, owned: p.owned, inDeck: t.cards[p.id] || 0, price: priceOf(p.id) || 0 })).sort((a, b) => b.price - a.price || a.id.localeCompare(b.id));
}

/** What the deck's cards are worth at market. Basic Energy from the free pile counts for nothing. */
export function deckValue(cards, priceOf) {
  return Object.entries(cards).reduce((a, [id, n]) => a + (isFreeEnergy(id) ? 0 : (priceOf(id) || 0) * n), 0);
}

/**
 * The same deck in other prints: the priciest the player owns of each card (`showy`), or the
 * plainest. A print only stands in for a card that plays the same, so the deck doesn't change.
 */
export function showOff(deck, pool, priceOf, showy = true) {
  const t = tableFor(pool, deck.format, deck.cards);
  const cards = {};
  const done = new Set();
  for (const [id, n] of Object.entries(deck.cards)) {
    const g = t.groupOf(id);
    if (!g) {
      cards[id] = n;
      continue;
    }
    if (done.has(g.key)) continue;
    done.add(g.key);
    let left = t.inDeck(g);
    const prints = [...g.prints].sort((a, b) => ((priceOf(b.id) || 0) - (priceOf(a.id) || 0)) * (showy ? 1 : -1) || a.id.localeCompare(b.id));
    for (const p of prints) {
      const k = Math.min(left, p.owned);
      if (k > 0) cards[p.id] = k;
      left -= k;
    }
    // Copies the player no longer owns stay where they were; the deck check says so.
    if (left > 0) cards[id] = (cards[id] || 0) + left;
  }
  return cards;
}

/**
 * Swaps from the collection that make a deck stronger: [{ out: { id, n }, in: { id, n }, title, why, print }].
 * More of the main attacker's line, the Trainers a list wants, in place of spare Energy, off-type
 * Pokémon and the weakest Trainers. `print` swaps change only how a card looks.
 */
export function upgradesFor(deck, pool, priceOf, max = 8) {
  // `deck.lead` is the card the deck was built around or is sold for: its line is the one to strengthen.
  const t = tableFor(pool, deck.format, deck.cards);
  const types = t.types().slice(0, 2);
  const mons = t.held("pokemon");
  if (!mons.length) return [];
  const name = (id) => t.defOf(id)?.name || "";
  // What could come in.
  const ins = [];
  const want = (g, n, why) => {
    const k = Math.min(n, g.owned - t.inDeck(g), (g.def.cap || t.rules.copies) - t.named(nameOf(g.def)), g.def.club && t.club(g.def.club) ? 0 : Infinity);
    if (k > 0 && !ins.some((x) => x.g === g)) ins.push({ g, n: k, why });
  };
  const lines = mons.map((g) => t.lineTo(g)).filter(Boolean).sort((a, b) => lineScore(b) - lineScore(a));
  const led = deck.lead && t.groupOf(deck.lead);
  const main = (led && t.inDeck(led) && t.lineTo(led)) || lines[0];
  if (main) {
    const top = main[main.length - 1];
    const target = SIZES.main[main.length - 1];
    main.forEach((g, i) => want(g, target[i] - t.inDeck(g), g === top ? `More of your main attacker` : `${top.def.name} comes out more often`));
    for (const up of t.mons.filter((m) => m.def.evolvesFrom === top.def.name && fits(m.def, types) && !t.inDeck(m)).sort((a, b) => worth(b.def) - worth(a.def)).slice(0, 1)) want(up, 2, `${top.def.name} can evolve into it`);
  }
  // Trainers by what they do: more copies of what the deck already runs first, then the best owned.
  const jobs = (list) => t.count((d) => list.includes(jobOf(d)));
  for (const [list, quota] of [[["draw", "refresh"], 7], [["search"], 6], [["gust"], 3], [["switch"], 3]]) {
    let short = quota - jobs(list);
    const cands = t.trainers.filter((x) => list.includes(jobOf(x.def))).sort((a, b) => (t.inDeck(b) ? 1 : 0) - (t.inDeck(a) ? 1 : 0) || pickFirst(b.def) - pickFirst(a.def));
    for (const g of cands) {
      if (short <= 0) break;
      const k = Math.min(short, 2, g.owned - t.inDeck(g));
      if (k > 0) {
        want(g, k, t.inDeck(g) ? `${roleOf(g.def)}. The deck runs ${t.inDeck(g)}, you own ${g.owned}` : `${roleOf(g.def)}, and this deck is short on that`);
        short -= k;
      }
    }
  }
  // What could go out, worst first.
  const outs = [];
  const energy = t.count((d) => d.kind === "energy");
  const spare = energy - Math.round(t.rules.deckSize * (types.length > 1 ? 0.25 : 0.22));
  if (spare > 0) {
    let left = spare;
    for (const id of Object.keys(t.cards).filter((x) => isBasicEnergy(t.defOf(x))).sort((a, b) => t.cards[b] - t.cards[a])) {
      const k = Math.min(left, t.cards[id] - 4);
      if (k > 0) outs.push({ id, n: k, why: `${energy} Energy is more than this deck needs` });
      left -= Math.max(0, k);
    }
  }
  const mainSet = new Set(main || []);
  for (const g of mons.filter((m) => !fits(m.def, types) && !mainSet.has(m))) outs.push({ g, n: t.inDeck(g), why: `${g.def.name} needs Energy the rest of the deck doesn't run` });
  for (const g of t.held("trainer").filter((x) => WEAK_JOBS.includes(jobOf(x.def)))) outs.push({ g, n: t.inDeck(g), why: "" });
  const loners = mons.filter((m) => m.def.stage === "basic" && !m.def.rule && !mainSet.has(m) && fits(m.def, types) && !helps(m.def) && !t.held("pokemon").some((u) => u.def.evolvesFrom === m.def.name)).sort((a, b) => worth(a.def) - worth(b.def));
  for (const g of loners.slice(0, 2)) outs.push({ g, n: Math.min(2, t.inDeck(g)), why: "" });

  const swaps = [];
  const basicsNow = () => t.count((d) => d.kind === "pokemon" && d.stage === "basic");
  for (const come of ins) {
    let need = come.n;
    while (need > 0 && outs.length && swaps.length < max) {
      const go = outs[0];
      const goId = go.id || go.g.prints.filter((p) => t.cards[p.id]).pop()?.id;
      const goDef = t.defOf(goId);
      // Never trade the deck down to too few Basic Pokémon.
      if (goDef?.kind === "pokemon" && goDef.stage === "basic" && come.g.def.stage !== "basic" && basicsNow() - Math.min(need, go.n) < 8) {
        outs.shift();
        continue;
      }
      const k = Math.min(need, go.n, go.id ? t.cards[goId] : t.inDeck(go.g));
      if (k <= 0) {
        outs.shift();
        continue;
      }
      const inId = come.g.prints.find((p) => p.owned > (t.cards[p.id] || 0))?.id;
      if (!inId) break;
      // Apply it to the table so later swaps see the deck as it will be.
      if (go.id) t.cards[goId] -= k;
      else t.take(go.g, k);
      t.put(come.g, k);
      swaps.push({ out: { id: goId, n: k }, in: { id: inId, n: k }, title: `${k} ${name(goId)} out, ${k} ${come.g.def.name} in`, why: come.why, print: false });
      need -= k;
      go.n -= k;
      if (go.n <= 0) outs.shift();
    }
  }
  // The same cards in showier prints.
  const showy = showOff({ format: deck.format, cards: deck.cards }, pool, priceOf, true);
  for (const [id, n] of Object.entries(showy)) {
    const more = n - (deck.cards[id] || 0);
    if (more <= 0) continue;
    const g = t.groupOf(id);
    const from = g?.prints.filter((p) => (deck.cards[p.id] || 0) > (showy[p.id] || 0)).sort((a, b) => (priceOf(a.id) || 0) - (priceOf(b.id) || 0))[0];
    if (!from || (priceOf(id) || 0) <= (priceOf(from.id) || 0)) continue;
    const k = Math.min(more, deck.cards[from.id] - (showy[from.id] || 0));
    swaps.push({ out: { id: from.id, n: k }, in: { id, n: k }, title: `${g.def.name}, your showier print`, why: "Same card, plays the same", print: true });
  }
  return swaps;
}

/** A deck's cards after the chosen swaps. A swap that no longer fits is left out. */
export function applySwaps(cards, swaps) {
  const next = { ...cards };
  for (const s of swaps) {
    if ((next[s.out.id] || 0) < s.out.n) continue;
    next[s.out.id] -= s.out.n;
    if (!next[s.out.id]) delete next[s.out.id];
    next[s.in.id] = (next[s.in.id] || 0) + s.in.n;
  }
  return next;
}
