/**
 * A card's share of its pool. Every card is 1 unless the set data marks a
 * short print with `pullWeight` (Stellar Crown's Dachsbun ex turns up about
 * 0.6 times as often as the other Double Rares in TCGplayer's study).
 */
function weightOf(card) {
  const weight = Number(card.pullWeight);
  return weight > 0 ? weight : 1;
}

/* Every draw the engine makes goes through rand(). It is Math.random unless a caller wraps the work in withRandom, which
   the Worker does with a provably fair seed stream (js/fair.js), so a pack's pulls can be replayed from its seeds. */
let rand = Math.random;

/** Run `fn` (synchronously) with every engine draw taken from `unit` (a function returning [0, 1)). */
export function withRandom(unit, fn) {
  const before = rand;
  rand = unit || Math.random;
  try {
    return fn();
  } finally {
    rand = before;
  }
}

function pick(list, used) {
  const available = list.filter((card) => !used.has(card.id));
  const source = available.length ? available : list;
  let card = source[Math.floor(rand() * source.length)];
  if (source.some((c) => c.pullWeight)) {
    let roll = rand() * source.reduce((sum, c) => sum + weightOf(c), 0);
    card = source.find((c) => (roll -= weightOf(c)) < 0) || source[source.length - 1];
  }
  used.add(card.id);
  return { ...card };
}

function rollTable(table) {
  const roll = rand();
  let acc = 0;
  for (const [key, weight] of table) {
    acc += weight;
    if (roll < acc) return key;
  }
  return table[table.length - 1][0];
}

export const HIT_RARITIES = new Set([
  "Double Rare",
  "Ultra Rare",
  "Illustration Rare",
  "Special Illustration Rare",
  "Mega Hyper Rare",
  "Hyper Rare",
  "ACE SPEC Rare",
  "Mega Attack Rare",
  "Black White Rare",
  "Futuristic Rare",
  "Classic Collection",
  "RGB Rare",
  "Shiny Rare",
  "Shiny Ultra Rare",
  // Sword & Shield: everything from a Pokémon V up. The holo Rare is the
  // era's ordinary rare-slot card, not a hit.
  "Rare Holo V",
  "Rare Holo VMAX",
  "Rare Holo VSTAR",
  "Rare Ultra",
  "Rare Rainbow",
  "Rare Secret",
  "Amazing Rare",
  "Radiant Rare",
  "Trainer Gallery Rare Holo",
  "Rare Shiny",
  // Sun & Moon: a GX (Tag Team included), a Prism Star and Hidden Fates'
  // shiny GX. The holo Rare is the rare slot's ordinary card; Rare Ultra,
  // Rainbow and Secret are listed above.
  "Rare Holo GX",
  "Rare Prism Star",
  "Rare Shiny GX",
  // Shining Legends' Shining Pokémon.
  "Rare Shining",
  // XY: a Pokémon-EX (Mega EX included) and a BREAK. The holo Rare is the rare
  // slot's ordinary card; Rare Ultra (full art) and Rare Secret are listed above.
  "Rare Holo EX",
  "Rare BREAK",
  // Black & White's Ace Spec (it takes the reverse slot, bwSlots).
  "Rare ACE",
  // Diamond & Pearl to Call of Legends (dpSlots): the Level-Up and the LEGEND halves take the rare slot, the Prime, the
  // Shining Pokémon ("Rare Shining", listed above), Rotom, Arceus AR and Shiny Legendary the reverse slot. The holo Rare is
  // the rare slot's ordinary card, as in Sword & Shield.
  "Rare Holo LV.X",
  "Rare Prime",
  "LEGEND",
  "Rare Rotom",
  "Rare Arceus",
  "Rare Shiny Legendary",
  // EX (exSlots in js/catalog.js): the Gold Star takes the rare slot, the Unown Collection the reverse slot (Pokémon-ex are
  // "Rare Holo EX", listed above). The holo Rare is the rare slot's ordinary card.
  "Rare Holo Star",
  "Rare Unown",
  // Wizards of the Coast (wotcSlots): the Shining Pokémon ("Rare Shining", listed above) and the e-Card Crystal Pokémon take the
  // rare slot (Neo Revelation, Neo Destiny) or the holo slot that replaces a common (Aquapolis, Skyridge). The holo Rare is a
  // hit there too (WOTC_CARD below).
  "Rare Crystal",
  // Prismatic Evolutions' Master Ball prints: 1 in 20 packs, and they sell
  // for many times their base card.
  "Master Ball",
]);

/**
 * Cards of the Wizards of the Coast sets (Base Set to Skyridge, Southern Islands, the Wizards promos). A WotC booster held one
 * rare, a holofoil about one pack in three, and nothing rarer bar the odd Shining or Crystal Pokémon, so there the holo Rare is
 * the pack's hit (Noah, 2026-10-01: Base Set said "no hits" over two holos). From EX on the holo Rare is the rare slot's
 * ordinary card again and the hits are the rarities above it.
 */
const WOTC_CARD = /^(?:base\d|gym\d|neo\d|ecard\d|si1|basep|bp)-/;

/** Hits are rarity-slot cards (and Master Ball prints), and a Wizards of the Coast holo Rare. A reverse never is. */
export function isHit(card) {
  if (!card || card.reverse) return false;
  if (HIT_RARITIES.has(card.rarity)) return true;
  return card.rarity === "Rare Holo" && WOTC_CARD.test(String(card.id || ""));
}

/**
 * Whether a pack of `set` can hand over `card` as a reverse holo: the set deals reverses at all (Base Set to Neo and the
 * promo sets do not) and the card is one its packs hold. A shared pull link reads this, so a made-up or stale `?r=1`
 * never shows a reverse the set does not print. A card that is always a reverse (`reverse: true`) says yes.
 */
export function canPullReverse(set, card) {
  if (!set || !card) return false;
  if (card.reverse) return true;
  if (card.promo || card.noPack || card.boxTopper) return false;
  return (set.slots || []).some(
    (slot) => slot.pool === "reverse" || (slot.table || []).some(([key]) => key === "reverse" || key === "pokeball" || key === "masterball")
  );
}

/**
 * Rarity tallies (titles, achievements) also count the hits among the cards they tally under this key, because a WotC holo
 * Rare is a hit and a later holo Rare is not: the rarity alone cannot tell them apart.
 */
export const HIT_TALLY = "hits";

/** Add one owned card to a rarity tally: its rarity, and HIT_TALLY when it is a hit. */
export function tallyRarity(counts, card) {
  if (!card?.rarity) return counts;
  counts[card.rarity] = (counts[card.rarity] || 0) + 1;
  if (isHit(card)) counts[HIT_TALLY] = (counts[HIT_TALLY] || 0) + 1;
  return counts;
}

function isExCard(card) {
  return (
    card?.subtypes?.some((s) => String(s).toLowerCase() === "ex") ||
    /(^|\s)ex$/i.test(card?.name || "")
  );
}

/** A Mega EX: subtype "MEGA" or a name that starts "M " (M Venusaur-EX). */
function isMegaCard(card) {
  return (
    card?.subtypes?.some((s) => String(s).toUpperCase() === "MEGA") || /^M\s/.test(card?.name || "")
  );
}

export function poolsFrom(cards, set) {
  // Promo cards come in collection boxes (data/products.json), never in packs.
  // EX box toppers (a set file's `boxTopper: true`, one extra card per booster box, never in packs) are kept out the same way.
  // `noPack: true` marks a card the set holds but its booster packs never do (Base Set's Machamp 8, which ships only in the 2-Player
  // Starter Set and Trainer Deck A): it stays out of every pool.
  const everyCard = cards.filter((c) => c.rarity !== "Energy" && !c.energy && !c.promo && !c.noPack && !c.boxTopper);
  // A Sword & Shield sub-gallery (Trainer Gallery, Shiny Vault, Galarian
  // Gallery, Classic Collection) has its own slot, so its cards keep out of
  // the main pools even where they share a rarity name (a TG Pokémon V).
  // Generations' Radiant Collection (`rc: true`) is dealt from its own pool too.
  const pokemonOrTrainer = everyCard.filter((c) => !c.gallery && !c.rc);
  const gallery = (tag) => everyCard.filter((c) => c.gallery === tag);
  const reverseRarities = set?.reverseRarities || ["Common", "Uncommon", "Rare"];
  const pokeballRarities = set?.pokeballRarities || reverseRarities;
  // EX (js/ex-foil.js): a set file's `reverseTwice` lists the card numbers (or ids) that sit twice on the reverse sheet (EF's
  // 110-cell sheets repeat some commons), and `reverseOwnEnergy: true` puts the set's own basic Energy on the reverse list
  // (ex1's six, the reverse prints of 104-109). Both are off by default, so every other era is unchanged.
  const twice = new Set((set?.reverseTwice || []).map(String));
  const reverseOwnEnergy = set?.reverseOwnEnergy
    ? cards.filter((c) => c.rarity === "Energy" && !c.holoEnergy && !c.reverse && !String(c.id).startsWith("energy-"))
    : [];
  const reversePool = [...pokemonOrTrainer.filter((c) => reverseRarities.includes(c.rarity)), ...reverseOwnEnergy].flatMap(
    (c) => (twice.has(String(c.number)) || twice.has(String(c.id)) ? [c, c] : [c])
  );
  // A set that files its pattern prints as cards of their own (Prismatic
  // Evolutions, scripts/build_patterns.py) deals those. Otherwise the ball
  // is a reverse finish on a pool card.
  const printed = (kind) => pokemonOrTrainer.filter((c) => c.pattern === kind);
  const pokeballPool = printed("pokeball").length
    ? printed("pokeball")
    : pokemonOrTrainer.filter((c) => pokeballRarities.includes(c.rarity));
  // Master Ball finishes are C/U/R Pokémon only — not trainers, not ex.
  const masterballPool = printed("masterball").length
    ? printed("masterball")
    : pokemonOrTrainer.filter(
      (c) =>
        ["Common", "Uncommon", "Rare"].includes(c.rarity) &&
        c.supertype !== "Trainer" &&
        !isExCard(c)
    );
  // Basic Energy comes in runs (BASIC_ENERGY in js/catalog.js); a set's slot
  // keeps to its own. Energy from the set's own data always qualifies.
  const energyPrint = set?.energyPrint || "";
  return {
    energy: cards.filter(
      (c) =>
        (c.rarity === "Energy" || c.energy) &&
        !c.reverse &&
        !c.foilAs &&
        !c.holoEnergy &&
        (!String(c.id).startsWith("energy-") || (c.energyPrint || "") === energyPrint)
    ),
    // Shrouded Fable's reverse holo basic Energy: set cards that are always
    // reverse, rolled in the Energy slot's own table.
    reverseEnergy: cards.filter((c) => (c.rarity === "Energy" || c.energy) && c.reverse),
    // A set's own foil printings of the basic Energies (151's Cosmos holos)
    // are a separate roll, never mixed into the plain ones.
    foilEnergy: cards.filter((c) => (c.rarity === "Energy" || c.energy) && !c.reverse && c.foilAs),
    common: pokemonOrTrainer.filter((c) => c.rarity === "Common"),
    uncommon: pokemonOrTrainer.filter((c) => c.rarity === "Uncommon"),
    rare: pokemonOrTrainer.filter((c) => c.rarity === "Rare"),
    // Sword & Shield (swshSlots in js/catalog.js).
    holo: pokemonOrTrainer.filter((c) => c.rarity === "Rare Holo" && !c.deltaSheet),
    v: pokemonOrTrainer.filter((c) => c.rarity === "Rare Holo V"),
    vmax: pokemonOrTrainer.filter((c) => c.rarity === "Rare Holo VMAX"),
    vstar: pokemonOrTrainer.filter((c) => c.rarity === "Rare Holo VSTAR"),
    rareUltra: pokemonOrTrainer.filter((c) => c.rarity === "Rare Ultra"),
    rainbow: pokemonOrTrainer.filter((c) => c.rarity === "Rare Rainbow"),
    secret: pokemonOrTrainer.filter((c) => c.rarity === "Rare Secret" && !c.character && !c.alph),
    character: pokemonOrTrainer.filter((c) => c.character),
    // Japan's Art Rares in a Sword & Shield set (VSTAR Universe): the Trainer Gallery finish, numbered in the set itself.
    galleryHolo: pokemonOrTrainer.filter((c) => c.rarity === "Trainer Gallery Rare Holo"),
    amazing: pokemonOrTrainer.filter((c) => c.rarity === "Amazing Rare"),
    radiant: pokemonOrTrainer.filter((c) => c.rarity === "Radiant Rare"),
    trainerGallery: gallery("tg"),
    galarianGallery: gallery("gg"),
    shinyVault: gallery("sv"),
    // Shining Fates' Shiny Vault by tier (swshSlots rolls each at its own rate).
    shinyBaby: gallery("sv").filter((c) => c.rarity === "Rare Shiny"),
    shinyV: gallery("sv").filter((c) => c.rarity === "Rare Holo V"),
    shinyVMAX: gallery("sv").filter((c) => c.rarity === "Rare Holo VMAX"),
    shinyGold: gallery("sv").filter((c) => c.rarity === "Rare Secret"),
    // Sun & Moon (smSlots in js/catalog.js): a GX, a Prism Star, and Hidden
    // Fates' Shiny Vault tiers (shiny GX, the full-art shiny Ultra).
    gx: pokemonOrTrainer.filter((c) => c.rarity === "Rare Holo GX"),
    prismStar: pokemonOrTrainer.filter((c) => c.rarity === "Rare Prism Star"),
    // Shining Legends' Shining Pokémon fill its rare slot (smSlots `shining`).
    shining: pokemonOrTrainer.filter((c) => c.rarity === "Rare Shining"),
    shinyGX: gallery("sv").filter((c) => c.rarity === "Rare Shiny GX"),
    // XY (xySlots in js/catalog.js): a Pokémon-EX, a Mega EX (subtype "MEGA" or a
    // name starting "M "), the two together, a BREAK, and Generations' Radiant
    // Collection (cards flagged `rc: true`; `radiant` is Sword & Shield's Radiant Rare).
    ex: pokemonOrTrainer.filter((c) => c.rarity === "Rare Holo EX" && !isMegaCard(c)),
    megaEx: pokemonOrTrainer.filter((c) => c.rarity === "Rare Holo EX" && isMegaCard(c)),
    exAll: pokemonOrTrainer.filter((c) => c.rarity === "Rare Holo EX"),
    break: pokemonOrTrainer.filter((c) => c.rarity === "Rare BREAK"),
    radiantCollection: everyCard.filter((c) => c.rc),
    // Generations' pack deals two Radiant cards: a common, then an uncommon or an ultra (EX or full art).
    rcCommon: everyCard.filter((c) => c.rc && c.rarity === "Common"),
    rcUncommon: everyCard.filter((c) => c.rc && c.rarity === "Uncommon"),
    rcUltra: everyCard.filter((c) => c.rc && (c.rarity === "Rare Ultra" || c.rarity === "Rare Holo EX")),
    // Black & White (bwSlots in js/catalog.js): the Ace Spec ("Rare ACE", not SV's "ACE SPEC Rare"), and
    // Dragon Vault's five-holo pack (`vault`: every card; `scarce`: the flagged ones, Kyurem). Legendary
    // Treasures deals the same rcCommon / rcUncommon / rcUltra pools as Generations, but its RC11 (the
    // regular-art Meloetta-EX) is "Rare" on pkmn.gg: the set config's `rarityOverrides` makes it "Rare Holo EX".
    aceSpec: pokemonOrTrainer.filter((c) => c.rarity === "Rare ACE"),
    vault: pokemonOrTrainer.filter((c) => !c.scarce),
    scarce: pokemonOrTrainer.filter((c) => c.scarce),
    // Diamond & Pearl generation (dpSlots in js/catalog.js): the Level-Up and the LEGEND halves (rare slot); the Prime, the
    // Rotom and Arceus subsets and the Shiny Legendaries (reverse slot; the Shining Pokémon reuse the `shining` pool above,
    // rarity "Rare Shining"); the Alph Lithograph, a "Rare Secret" flagged `alph: true` that the `secret` pool leaves out.
    // pkmn.gg files the subsets as plain "Rare" / "Rare Holo": the set config's `rarityOverrides` gives them these rarities.
    lvx: pokemonOrTrainer.filter((c) => c.rarity === "Rare Holo LV.X"),
    prime: pokemonOrTrainer.filter((c) => c.rarity === "Rare Prime"),
    legend: pokemonOrTrainer.filter((c) => c.rarity === "LEGEND"),
    rotom: pokemonOrTrainer.filter((c) => c.rarity === "Rare Rotom"),
    ar: pokemonOrTrainer.filter((c) => c.rarity === "Rare Arceus"),
    shinyLegend: pokemonOrTrainer.filter((c) => c.rarity === "Rare Shiny Legendary"),
    alph: pokemonOrTrainer.filter((c) => c.alph),
    // EX (exSlots in js/catalog.js): the Gold Star ("Rare Holo Star"); Unseen Forces' Unown Collection ("Rare Unown", reverse
    // slot); the holo basic Energy of Emerald, Holon Phantoms and Power Keepers (`holoEnergy: true`, reverse slot); the
    // Pokémon-ex without the cracked-ice ones (`crackedIce: true`, Hidden Legends' three Regi ex, their own rate) and without
    // Crystal Guardians' separate sheet (`deltaSheet: true`: its three Delta holos and Sceptile ex delta, EF post 58).
    goldStar: pokemonOrTrainer.filter((c) => c.rarity === "Rare Holo Star"),
    unown: pokemonOrTrainer.filter((c) => c.rarity === "Rare Unown"),
    holoEnergy: cards.filter((c) => c.holoEnergy),
    exPlain: pokemonOrTrainer.filter((c) => c.rarity === "Rare Holo EX" && !c.crackedIce && !c.deltaSheet),
    crackedIce: pokemonOrTrainer.filter((c) => c.rarity === "Rare Holo EX" && c.crackedIce),
    deltaHolo: pokemonOrTrainer.filter((c) => c.rarity === "Rare Holo" && c.deltaSheet),
    deltaEx: pokemonOrTrainer.filter((c) => c.rarity === "Rare Holo EX" && c.deltaSheet),
    // Wizards of the Coast (wotcSlots): the e-Card Crystal Pokémon (pkmn.gg's "Rare Secret" 148-150 / 145-150, moved to "Rare Crystal"
    // by the set config's rarityOverrides). The Shining Pokémon of Neo Revelation and Neo Destiny reuse the `shining` pool above and
    // Team Rocket's Dark Raichu the `secret` pool.
    crystal: pokemonOrTrainer.filter((c) => c.rarity === "Rare Crystal"),
    classicCollection: gallery("cc"),
    double: pokemonOrTrainer.filter((c) => c.rarity === "Double Rare"),
    ultra: pokemonOrTrainer.filter((c) => c.rarity === "Ultra Rare"),
    ir: pokemonOrTrainer.filter((c) => c.rarity === "Illustration Rare"),
    sir: pokemonOrTrainer.filter((c) => c.rarity === "Special Illustration Rare"),
    hyper: pokemonOrTrainer.filter(
      (c) => c.rarity === "Mega Hyper Rare" || c.rarity === "Hyper Rare"
    ),
    ace: pokemonOrTrainer.filter((c) => c.rarity === "ACE SPEC Rare"),
    // Ascended Heroes only: Mega Attack Rares share the Ultra Rare slot, which
    // is why that set's UR rate drops from ~1/12 to 1/21.
    megaAttack: pokemonOrTrainer.filter((c) => c.rarity === "Mega Attack Rare"),
    bwr: pokemonOrTrainer.filter((c) => c.rarity === "Black White Rare"),
    // 30th Celebration: a Pikachu in every pack, gold-bordered reprints, the
    // chrome Futuristic Rares, and the three RGB Mews.
    pikachu: pokemonOrTrainer.filter((c) => c.rarity === "Pikachu Rare"),
    classic: everyCard.filter((c) => c.rarity === "Classic Collection"),
    futuristic: pokemonOrTrainer.filter((c) => c.rarity === "Futuristic Rare"),
    rgb: pokemonOrTrainer.filter((c) => c.rarity === "RGB Rare"),
    // Paldean Fates' Shiny Vault: baby shinies and shiny ex share the first
    // reverse holo slot.
    shiny: pokemonOrTrainer.filter((c) => c.rarity === "Shiny Rare"),
    shinyUltra: [
      ...gallery("sv").filter((c) => c.rarity === "Rare Ultra"),
      ...pokemonOrTrainer.filter((c) => c.rarity === "Shiny Ultra Rare"),
    ],
    // Trick or Trade and McDonald's packs are filled by print, not rarity:
    // a set number of holo cards, the rest non-holo (data/sets/<set>.json).
    printedHolo: pokemonOrTrainer.filter((c) => c.holo),
    plain: pokemonOrTrainer.filter((c) => !c.holo),
    reversePool,
    pokeballPool,
    masterballPool,
  };
}

function reversePoolFor(pools, kind) {
  if (kind === "masterball" && pools.masterballPool.length) return pools.masterballPool;
  if (kind === "pokeball" && pools.pokeballPool.length) return pools.pokeballPool;
  return pools.reversePool;
}

function asReverse(card, kind) {
  return { ...card, reverse: true, reverseKind: kind || "cosmos" };
}

function reverseKind(slot) {
  return slot.kinds ? rollTable(slot.kinds) : "cosmos";
}

function pullReverse(pools, used, kind) {
  const card = pick(reversePoolFor(pools, kind), used);
  // A pattern print is a card of its own, not a reverse of one.
  return card.pattern ? card : asReverse(card, kind);
}

/** The slots a god pack fills, in the order its cards go into them. */
const GOD_SLOTS = new Set(["reverse", "rare-slot", "art-slot"]);

/**
 * A god pack (`set.godPack`) is a rare pack whose foil slots hold one fixed
 * run of cards instead of rolling: 151's English "demigod" packs are a
 * starter's whole evolution line in Illustration and Special Illustration
 * art. Returns that run, or null for an ordinary pack.
 */
function rollGodPack(set, cards) {
  const god = set.godPack;
  if (!god || !(rand() < god.rate)) return null;
  const line = god.lines[Math.floor(rand() * god.lines.length)];
  const picked = line.map((id) => cards.find((card) => card.id === id));
  return picked.every(Boolean) ? picked.map((card) => ({ ...card })) : null;
}

/**
 * Pull rates the owner set in the admin panel (worker/admin-shop.js), put on the set objects themselves so every rip,
 * box, battle and the odds tables use them: `overrides` is { setId: { slotIndex: [[pool, chance], ...] } }. A slot's own
 * table is kept (slot._table) and goes back on when its override is removed. Same code on the server and the page.
 */
export function applyOdds(sets, overrides = {}) {
  for (const set of sets || []) {
    const mine = overrides?.[set.id] || null;
    (set.slots || []).forEach((slot, i) => {
      if (!slot.table) return;
      if (!Object.prototype.hasOwnProperty.call(slot, "_table")) Object.defineProperty(slot, "_table", { value: slot.table, enumerable: false });
      const table = mine?.[i];
      slot.table = Array.isArray(table) && table.length ? table : slot._table;
    });
  }
}

/** 4C + 3U + reverse + rare slot + art slot + energy. No pity. */

export function ripPack(set, cards) {
  const pools = poolsFrom(cards, set);
  const used = new Set();
  const pulls = [];
  const god = rollGodPack(set, cards);

  for (const slot of set.slots) {
    for (let i = 0; i < slot.count; i += 1) {
      if (god?.length && GOD_SLOTS.has(slot.pool)) {
        pulls.push(god.shift());
      } else if (slot.pool === "rare-slot") {
        // A set with none of the rolled print (Champion's Path prints no plain Rare) deals its holo.
        const rolled = pools[rollTable(slot.table)];
        pulls.push(pick(rolled?.length ? rolled : pools.holo, used));
      } else if (slot.pool === "art-slot") {
        const key = rollTable(slot.table);
        if (key === "reverse" || key === "pokeball" || key === "masterball") {
          const kind = key === "reverse" ? reverseKind(slot) : key;
          pulls.push(pullReverse(pools, used, kind));
        } else {
          pulls.push(pick(pools[key], used));
        }
      } else if (slot.pool === "reverse") {
        const key = slot.table ? rollTable(slot.table) : "reverse";
        if (key === "reverse" || key === "pokeball" || key === "masterball") {
          const kind = key === "reverse" ? reverseKind(slot) : key;
          pulls.push(pullReverse(pools, used, kind));
        } else {
          pulls.push(pick(pools[key], used));
        }
      } else {
        pulls.push(pick(pools[slot.table ? rollTable(slot.table) : slot.pool], used));
      }
    }
  }

  return pulls;
}

/**
 * The promo ids one box of `offer` holds: all of them, or `pick` at random.
 * With `groupOf`, the promos come in fixed runs of that many and a box holds
 * one run: a First Partner Illustration Collection's promo pack is one
 * region's three starters.
 */
export function drawPromos(offer) {
  const promos = [...(offer?.promos || [])];
  if (!offer?.pick) return promos;
  const size = Math.floor(Number(offer.groupOf) || 0);
  if (size > 1 && size === offer.pick && promos.length % size === 0) {
    const start = Math.floor(rand() * (promos.length / size)) * size;
    return promos.slice(start, start + size);
  }
  for (let i = promos.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [promos[i], promos[j]] = [promos[j], promos[i]];
  }
  return promos.slice(0, offer.pick);
}
