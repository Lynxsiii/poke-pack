/* The BETA TESTING casino games: the numbers the page and the Worker share (worker/beta.js settles everything).

   Every game is solo against the house, stakes play coins only,
   and pays at most 95% of the stake back on average (Mystery Tins 65% to 94% by shelf). Amounts in the Worker are cents. */

export const BETA_RULES = {
  minStake: 1, // coins
  maxStake: 1000, // coins per round
  maxWin: 50000, // coins: the most one round can pay
  edge: 0.95, // what a game returns on average
  tinEdge: 0.9, // tinPrice's payback when none is given; a tin's own comes from its shelf (TIN_TIERS), never above tinMaxEdge
  tinMaxEdge: 0.95,
};

/** Accounts that make invite codes (handles, lower case). */
export const BETA_ADMINS = ["polar"];

export const BETA_GAMES = [
  { key: "grass", href: "/casino/grass", title: "Tall Grass", line: "Clear the patch, dodge the Voltorb." },
  { key: "tins", href: "/casino/tins", title: "Mystery Tins", line: "Crack a themed tin of cards." },
];

/** A stake in coins (two decimals) as whole cents, or null when it is outside the limits. */
export function stakeCents(raw) {
  const n = typeof raw === "string" ? Number(raw) : raw;
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  const cents = Math.round(n * 100);
  if (Math.abs(cents - n * 100) > 1e-6) return null;
  if (cents < BETA_RULES.minStake * 100 || cents > BETA_RULES.maxStake * 100) return null;
  return cents;
}

/** What a stake pays at a multiplier, in cents: floored, and never above the round cap. */
export function payoutCents(stake, mult) {
  return Math.min(BETA_RULES.maxWin * 100, Math.floor(stake * mult + 1e-9));
}

// ---- Tall Grass ---------------------------------------------------------------
export const GRASS = { tiles: 25, minMines: 1, maxMines: 20 };
const choose = (n, k) => {
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
};
/** The cash-out multiplier after `safe` clear tiles with `mines` Voltorb: 95% of the fair odds, to two decimals (floored). */
export function grassMultiplier(mines, safe) {
  if (safe <= 0) return 1;
  const fair = choose(GRASS.tiles, safe) / choose(GRASS.tiles - mines, safe);
  return Math.floor(BETA_RULES.edge * fair * 100 + 1e-9) / 100;
}

// ---- Mystery Tins -------------------------------------------------------------
/* A tin is never about a set (anyone can just open that set). It is a Pokémon, an evolution line, a type or a kind
   of card, drawn from every English set or every Japanese one.

   Tins sit on five shelves (TIN_TIERS), cheapest first, 30 tins a shelf, 10 of them Japanese. A shelf sets what its
   tins cost and how much of the price comes back on average: the first is a coin a go and nearly always bulk, the
   last costs hundreds and every card inside is a hit.

   Noah, 2026-11-28: "use different cards, use japenese, I want though 30 tins in each section". So no two tins are
   the same cut of the same cards: a Pokémon has one English tin (two for the few everyone asks for) and at most one
   Japanese one, a Tag Team card lives only in the Tag Team tins, and no card is the best card of more than two tins
   (scripts/test-beta.mjs holds the line-up to that).

   Each tin: id, name, line, tier, price (coins), and which cards count:
     ja       true: Japanese sets only. Otherwise English sets only.
     from     only sets whose id matches (an era, never one set)
     names    a pattern the card's name must match
     not      a pattern the card's name must not match
     types    Pokémon of any of these types
     kind     "supporter" (Supporter cards), "tagteam" (TAG TEAM cards)
     rarity   a pattern the card's rarity must match
     pokemon  true leaves out Trainers
     min      only cards worth at least this many coins
     gap      [low, high] leaves out every card worth between the two: bulk or a big hit, nothing in the middle
     slab     [grades]: the tin holds graded slabs, not raw cards. Every card comes in each of these grades, each
              worth what that slab sells for (js/grading-rules.js), and the one you land on is minted into your case.
     slabMin  only slabs worth at least this many coins
     back     the share of the price that comes back on average, when it differs from the shelf's (never over
              BETA_RULES.tinMaxEdge)

   Which cards a tin can hold is worked out ahead of time (scripts/build_tin_pool.mjs writes data/tin-pool.json), so
   the Worker reads one file and not two hundred sets. Run that script after adding a set or changing a tin.

   The price is fixed. The odds are what move: cheap cards come up more often than dear ones (tinWeight), and the
   lean is solved each time prices update (tinLean) so that the tin returns its share and no more. If the cheapest
   cards alone would return more than that, the price goes up instead (tinPrice). Every tin's page shows its real
   figure and every card's real odds. */
/** The shelves, cheapest first. `back` is the share of a tin's price that comes back on average. */
export const TIN_TIERS = [
  { id: "bargain", name: "Rookie", odds: "Long shot", back: 0.65, line: "Bulk nearly every time, with a tiny shot at one big card." },
  { id: "budget", name: "Trainer", odds: "Slim odds", back: 0.75, line: "Every print of one Pokémon, bulk and all. Hits are in there, just not often." },
  { id: "mid", name: "Ace", odds: "Fair odds", back: 0.85, line: "No bulk under 2 coins. A decent pull turns up every few tins." },
  { id: "high", name: "Elite", odds: "Strong odds", back: 0.9, line: "Hits only. Every card is worth 25 coins or more." },
  { id: "roller", name: "Champion", odds: "Best odds", back: 0.94, line: "Nothing inside is worth under 100 coins." },
];
export const tinTier = (id) => TIN_TIERS.find((t) => t.id === id) || TIN_TIERS[1];
const words = (list) => new RegExp(`\\b(${list})\\b`, "i");
const either = (...res) => new RegExp(res.map((re) => re.source).join("|"), "i");
/** Evolution lines and groups, by name. */
const P = {
  charizard: words("charizard"), pikachu: words("pichu|pikachu|raichu"), eevee: words("eevee"), umbreon: words("umbreon"), espeon: words("espeon"),
  sylveon: words("sylveon"), glaceon: words("glaceon"), leafeon: words("leafeon"), flareon: words("flareon"), vaporeon: words("vaporeon"),
  mewtwo: words("mewtwo"), mew: words("mew"), rayquaza: words("rayquaza"), gengar: words("gastly|haunter|gengar"), dragonite: words("dratini|dragonair|dragonite"),
  gardevoir: words("ralts|kirlia|gardevoir|gallade"), gyarados: words("magikarp|gyarados"), snorlax: words("munchlax|snorlax"), blastoise: words("squirtle|wartortle|blastoise"),
  venusaur: words("bulbasaur|ivysaur|venusaur"), darkrai: words("darkrai"), tyranitar: words("larvitar|pupitar|tyranitar"), ninetales: words("vulpix|ninetales"),
  ampharos: words("mareep|flaaffy|ampharos"), ditto: words("ditto"), deoxys: words("deoxys"), lucario: words("riolu|lucario"), celebi: words("celebi"), giratina: words("giratina"),
  garchomp: words("gible|gabite|garchomp"), blaziken: words("torchic|combusken|blaziken"), sceptile: words("treecko|grovyle|sceptile"), alakazam: words("abra|kadabra|alakazam"),
  lati: words("latias|latios"), houndoom: words("houndour|houndoom"), machamp: words("machop|machoke|machamp"), typhlosion: words("cyndaquil|quilava|typhlosion"),
  feraligatr: words("totodile|croconaw|feraligatr"), salamence: words("bagon|shelgon|salamence"), mimikyu: words("mimikyu"), scizor: words("scyther|scizor|kleavor"),
  crobat: words("zubat|golbat|crobat"), psyduck: words("psyduck|golduck"), arcanine: words("growlithe|arcanine"), metagross: words("beldum|metang|metagross"),
  vileplume: words("oddish|gloom|vileplume|bellossom"), steelix: words("onix|steelix"), magnezone: words("magnemite|magneton|magnezone"),
  fossils: words("kabuto|kabutops|omanyte|omastar|aerodactyl|cranidos|rampardos|shieldon|bastiodon|lileep|cradily|anorith|armaldo|tyrunt|tyrantrum|amaura|aurorus|archen|archeops|tirtouga|carracosta"),
  nido: words("nidoran|nidorino|nidorina|nidoking|nidoqueen"), slowpoke: words("slowpoke|slowbro|slowking"), lapras: words("lapras"), absol: words("absol"),
  pidgeot: words("pidgey|pidgeotto|pidgeot"), kingdra: words("horsea|seadra|kingdra"), milotic: words("feebas|milotic"), unown: words("unown"), togekiss: words("togepi|togetic|togekiss"),
  zoroark: words("zorua|zoroark|deino|zweilous|hydreigon"), starmie: words("staryu|starmie"), clefairy: words("cleffa|clefairy|clefable"), blissey: words("happiny|chansey|blissey"),
  jigglypuff: words("igglybuff|jigglypuff|wigglytuff"), meowth: words("meowth|persian|perrserker"), poliwrath: words("poliwag|poliwhirl|poliwrath|politoed"), jirachi: words("jirachi"),
  bugs: words("caterpie|metapod|butterfree|weedle|kakuna|beedrill|scatterbug|vivillon|heracross|pinsir|volcarona|larvesta"),
  mice: words("plusle|minun|pachirisu|emolga|dedenne|togedemaru|morpeko|pawmi|pawmo|pawmot"),
  sinnoh: words("chimchar|monferno|infernape|piplup|prinplup|empoleon|turtwig|grotle|torterra"),
  paldea: words("sprigatito|floragato|meowscarada|fuecoco|crocalor|skeledirge|quaxly|quaxwell|quaquaval"),
  pals: words("tinkatink|tinkatuff|tinkaton|gimmighoul|gholdengo|tandemaus|maushold|fidough|dachsbun|tadbulb|bellibolt"),
  ogerpon: words("ogerpon|terapagos|pecharunt|okidogi|munkidori|fezandipiti"),
  paradox: words("roaring moon|great tusk|scream tail|brute bonnet|flutter mane|slither wing|sandy shocks|walking wake|raging bolt|gouging fire|koraidon|iron (valiant|hands|bundle|treads|moth|thorns|jugulis|leaves|boulder|crown)|miraidon"),
  babies: words("pichu|cleffa|igglybuff|togepi|tyrogue|smoochum|elekid|magby|azurill|wynaut|budew|chingling|bonsly|mime jr\\.?|happiny|munchlax|riolu|mantyke|toxel"),
  birds: words("articuno|zapdos|moltres"), beasts: words("raikou|entei|suicune"), towers: words("lugia|ho-oh"), weather: words("groudon|kyogre"),
  spacetime: words("dialga|palkia"), tao: words("reshiram|zekrom|kyurem"), eevees: words("eevee|vaporeon|jolteon|flareon|espeon|umbreon|leafeon|glaceon|sylveon"),
};
/** Two Pokémon on one card: those live in the Tag Team tins and nowhere else. */
const PAIR = /&/;
/** The paint on a tin (art only): the type's colour for a type tin, otherwise one from the rack, picked by the tin's id. */
const TYPE_PAINT = { Fire: "#e2532f", Water: "#3a8fd6", Grass: "#58a83c", Lightning: "#edc22a", Psychic: "#9a5fc0", Fighting: "#c0703a", Darkness: "#3b4257", Metal: "#8794a3", Dragon: "#6a58b8", Colorless: "#a8a39a" };
const RACK = ["#a8321a", "#c98a4b", "#d8a90e", "#58a83c", "#2f8a5e", "#3aa6a0", "#2d6fc4", "#31508f", "#566a9c", "#6b4fb3", "#9a5fc0", "#c44a8a", "#d9577a", "#b5683a", "#7f8fa6", "#2b3046"];
const paint = (id, rule) => {
  if (rule.types) return TYPE_PAINT[rule.types[0]];
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return RACK[h % RACK.length];
};
const JA = { ja: true };
const TINS_LIST = [];
const tin = (tier, price, id, name, line, rule) => TINS_LIST.push({ id, name: `${name} tin`, line, color: paint(id, rule), tier, price, ...rule });

// Rookie: bulk, or one of the big ones. Nothing in between.
const bust = (price, id, name, hit, names, high, more) => tin("bargain", price, id, name, `Bulk, or ${hit} worth ${high} coins or more.`, { names, not: PAIR, gap: [1, high], ...more });
bust(1, "charmander", "Charmander", "a Charmander or Charmeleon", words("charmander|charmeleon"), 50);
bust(1, "gardevoir", "Gardevoir", "a Gardevoir", P.gardevoir, 100);
bust(1, "tyranitar", "Tyranitar", "a Tyranitar", P.tyranitar, 100);
bust(1, "ninetales", "Ninetales", "a Ninetales", P.ninetales, 100);
bust(1, "ampharos", "Ampharos", "an Ampharos", P.ampharos, 100);
bust(1, "houndoom", "Houndoom", "a Houndoom", P.houndoom, 100);
bust(1, "scizor", "Scizor", "a Scyther or Scizor", P.scizor, 100);
bust(1, "crobat", "Crobat", "a Crobat", P.crobat, 100);
bust(1, "arcanine", "Arcanine", "an Arcanine", P.arcanine, 100);
bust(1, "steelix", "Steelix", "a Steelix", P.steelix, 100);
bust(1, "fossils", "Fossil", "a fossil Pokémon", P.fossils, 100);
bust(1, "nido", "Nidoking and Nidoqueen", "a Nidoking or Nidoqueen", P.nido, 100);
bust(1, "kingdra", "Kingdra", "a Kingdra", P.kingdra, 100);
bust(1, "feraligatr", "Feraligatr", "a Feraligatr", P.feraligatr, 100);
bust(1, "typhlosion", "Typhlosion", "a Typhlosion", P.typhlosion, 100);
bust(1, "machamp", "Machamp", "a Machamp", P.machamp, 100);
bust(1, "magnezone", "Magnezone", "a Magneton or Magnezone", P.magnezone, 50);
bust(1, "bugs", "Bug catcher", "a bug", P.bugs, 50);
bust(1, "blaziken", "Blaziken", "a Torchic or Blaziken", P.blaziken, 100);
bust(1, "sceptile", "Sceptile", "a Treecko or Sceptile", P.sceptile, 100);
bust(1, "j-rocket", "Japanese Team Rocket", "one of Team Rocket's Pokémon", /^team rocket's /i, 25, JA);
bust(1, "j-kanto", "Japanese Kanto starters", "a Venusaur or Blastoise", either(P.venusaur, P.blastoise), 25, JA);
bust(1, "j-garchomp", "Japanese Garchomp", "a Garchomp", P.garchomp, 25, JA);
bust(1, "j-paldea", "Japanese Paldea starters", "a Meowscarada, Skeledirge or Quaquaval", P.paldea, 25, JA);
bust(1, "j-pals", "Japanese Paldea pals", "a Tinkaton, Gholdengo, Maushold, Dachsbun or Bellibolt", P.pals, 25, JA);
bust(1, "j-dopey", "Japanese Slowpoke and Psyduck", "a Slowpoke or Psyduck", either(P.slowpoke, P.psyduck), 25, JA);
bust(1, "j-eevee", "Japanese Eevee", "an Eevee", P.eevee, 25, JA);
bust(1, "j-zoroark", "Japanese Zoroark and Hydreigon", "a Zoroark or Hydreigon", P.zoroark, 25, JA);
bust(1, "j-ogerpon", "Japanese Ogerpon and Terapagos", "an Ogerpon, Terapagos or one of the Loyal Three", P.ogerpon, 10, JA);
bust(1, "j-mice", "Japanese electric mice", "a Dedenne, Plusle, Minun, Morpeko or Pawmot", P.mice, 10, JA);

// Trainer: one Pokémon or one line, every print of it.
const line = (price, id, name, text, names, more) => tin("budget", price, id, name, text, { names, not: PAIR, ...more });
line(5, "pikachu", "Pikachu", "Pichu, Pikachu and Raichu.", P.pikachu);
line(5, "eevee", "Eevee", "Eevee, every print.", P.eevee);
line(5, "dragonite", "Dragonite", "Dratini, Dragonair and Dragonite.", P.dragonite);
line(5, "leafeon", "Leafeon", "Leafeon, every print.", P.leafeon);
line(5, "snorlax", "Snorlax", "Munchlax and Snorlax.", P.snorlax);
line(5, "ditto", "Ditto", "Ditto, every print.", P.ditto);
line(5, "unown", "Unown", "Every letter of the alphabet.", P.unown);
line(5, "slowpoke", "Slowpoke", "Slowpoke, Slowbro and Slowking.", P.slowpoke);
line(5, "lapras", "Lapras", "Lapras, every print.", P.lapras);
line(5, "psyduck", "Psyduck", "Psyduck and Golduck.", P.psyduck);
line(4, "jigglypuff", "Jigglypuff", "Igglybuff, Jigglypuff and Wigglytuff.", P.jigglypuff);
line(4, "meowth", "Meowth", "Meowth and Persian.", P.meowth);
line(5, "clefairy", "Clefairy", "Cleffa, Clefairy and Clefable.", P.clefairy);
line(5, "togekiss", "Togepi", "Togepi, Togetic and Togekiss.", P.togekiss);
line(5, "blissey", "Chansey", "Happiny, Chansey and Blissey.", P.blissey);
line(5, "mimikyu", "Mimikyu", "Mimikyu, every print.", P.mimikyu);
line(5, "poliwrath", "Poliwag", "Poliwag, Poliwhirl, Poliwrath and Politoed.", P.poliwrath);
line(4, "pidgeot", "Pidgeot", "Pidgey, Pidgeotto and Pidgeot.", P.pidgeot);
line(5, "vileplume", "Oddish", "Oddish, Gloom, Vileplume and Bellossom.", P.vileplume);
line(5, "starmie", "Starmie", "Staryu and Starmie.", P.starmie);
line(5, "j-trio", "Japanese Jolteon, Flareon and Vaporeon", "The first three Eeveelutions, in Japanese.", words("jolteon|flareon|vaporeon"), JA);
line(5, "j-mew", "Japanese Mew", "Mew, every Japanese print.", P.mew, JA);
line(5, "j-birds", "Japanese legendary birds", "Articuno, Zapdos and Moltres, in Japanese.", P.birds, JA);
line(5, "j-lucario", "Japanese Lucario", "Riolu and Lucario, in Japanese.", P.lucario, JA);
line(5, "j-lati", "Japanese Latias and Latios", "The Eon twins, in Japanese.", P.lati, JA);
line(4, "j-snorlax", "Japanese Snorlax", "Munchlax and Snorlax, in Japanese.", P.snorlax, JA);
line(5, "j-clefairy", "Japanese Clefairy", "Cleffa, Clefairy and Clefable, in Japanese.", P.clefairy, JA);
line(4, "j-alakazam", "Japanese Alakazam", "Abra, Kadabra and Alakazam, in Japanese.", P.alakazam, JA);
line(4, "j-meowth", "Japanese Meowth", "Meowth and Persian, in Japanese.", P.meowth, JA);
tin("budget", 5, "j-art", "Japanese art rare", "Illustration Rares from Japan, every one.", { rarity: /^illustration rare$/i, ...JA });

// Ace: nothing under 2 coins.
const mid = (price, id, name, text, rule) => tin("mid", price, id, name, text, { min: 2, ...rule });
const midLine = (price, id, name, text, names, more) => mid(price, id, name, text, { names, not: PAIR, ...more });
midLine(30, "gengar", "Gengar", "Gastly, Haunter and Gengar.", P.gengar);
midLine(25, "gyarados", "Gyarados", "Magikarp and Gyarados.", P.gyarados);
midLine(25, "sylveon", "Sylveon", "Sylveon, every print over 2 coins.", P.sylveon);
midLine(25, "glaceon", "Glaceon", "Glaceon, every print over 2 coins.", P.glaceon);
midLine(25, "flareon", "Flareon", "Flareon, every print over 2 coins.", P.flareon);
midLine(25, "blastoise", "Blastoise", "Squirtle, Wartortle and Blastoise.", P.blastoise);
midLine(20, "venusaur", "Venusaur", "Bulbasaur, Ivysaur and Venusaur.", P.venusaur);
midLine(25, "absol", "Absol", "Absol, every print over 2 coins.", P.absol);
midLine(25, "milotic", "Milotic", "Feebas and Milotic.", P.milotic);
midLine(30, "alakazam", "Alakazam", "Abra, Kadabra and Alakazam.", P.alakazam);
midLine(25, "salamence", "Salamence", "Bagon, Shelgon and Salamence.", P.salamence);
midLine(15, "metagross", "Metagross", "Beldum, Metang and Metagross.", P.metagross);
midLine(15, "sinnoh", "Sinnoh starters", "Infernape, Empoleon and Torterra lines.", P.sinnoh);
midLine(25, "jirachi", "Jirachi", "Jirachi, every print over 2 coins.", P.jirachi);
midLine(20, "babies", "Baby Pokémon", "Pichu, Togepi, Cleffa, Riolu and the other babies.", P.babies);
mid(25, "dark", "Dark Pokémon", "Team Rocket's Dark Charizard, Dark Raichu and the rest of the gang.", { names: /^dark /i });
mid(25, "gym", "Gym Leaders' Pokémon", "Brock's, Misty's, Sabrina's, Blaine's and Giovanni's teams.", { names: /^(brock|misty|lt\. surge|erika|koga|sabrina|blaine|giovanni)'s /i, pokemon: true });
mid(25, "delta", "Delta Species", "Pokémon printed in the wrong type.", { names: /δ/ });
mid(15, "shiny", "Shiny", "Shiny Pokémon in their other colours.", { rarity: /^(shiny rare|rare shiny|shiny ultra rare|rare shiny gx)$/i });
mid(30, "slab-eevee", "Graded Eevee", "An Eevee in a slab: RIP 8, 9 or 10.", { names: P.eevee, not: PAIR, min: 3, slab: [8, 9, 10], slabMin: 2 });
midLine(30, "j-umbreon", "Japanese Umbreon", "Umbreon, in Japanese.", P.umbreon, JA);
midLine(20, "j-gardevoir", "Japanese Gardevoir", "Ralts, Kirlia and Gardevoir, in Japanese.", P.gardevoir, JA);
midLine(30, "j-tao", "Japanese Reshiram and Zekrom", "The two Unova dragons, in Japanese.", words("reshiram|zekrom"), JA);
midLine(12, "j-paradox", "Japanese Paradox", "Ancient and Future Pokémon from Japan.", P.paradox, JA);
mid(25, "j-trainers", "Japanese Trainer's Pokémon", "Cynthia's Garchomp, Lillie's Clefairy, N's Zoroark and more.", { names: /'s /, pokemon: true, ...JA });
mid(12, "j-chr", "Japanese character rare", "A Pokémon drawn with its Trainer, from Japan.", { rarity: /trainer gallery/i, ...JA });
mid(25, "j-dragon", "Japanese Dragon type", "Dragon Pokémon from Japan.", { types: ["Dragon"], not: PAIR, ...JA });
mid(12, "j-fighting", "Japanese Fighting type", "Fighting Pokémon from Japan.", { types: ["Fighting"], not: PAIR, ...JA });
mid(12, "j-grass", "Japanese Grass type", "Grass Pokémon from Japan.", { types: ["Grass"], not: PAIR, ...JA });
mid(12, "j-dark", "Japanese Darkness type", "Darkness Pokémon from Japan. Umbreon has its own tin.", { types: ["Darkness"], not: /umbreon|&/i, ...JA });

// Elite: hits only.
const high = (price, id, name, text, rule) => tin("high", price, id, name, text, { min: 25, ...rule });
const highLine = (price, id, name, text, names, more) => high(price, id, name, text, { names, not: PAIR, ...more });
highLine(150, "mewtwo", "Mewtwo", "Only Mewtwo, 25 coins and up.", P.mewtwo);
highLine(150, "towers", "Lugia and Ho-Oh", "The two tower guardians.", P.towers);
highLine(100, "espeon", "Espeon", "Only Espeon, 25 coins and up.", P.espeon);
highLine(125, "vaporeon", "Vaporeon", "Only Vaporeon, 25 coins and up.", P.vaporeon);
highLine(100, "darkrai", "Darkrai", "Only Darkrai, 25 coins and up.", P.darkrai);
highLine(125, "deoxys", "Deoxys", "Every forme of Deoxys.", P.deoxys);
highLine(100, "spacetime", "Dialga and Palkia", "Time and space.", P.spacetime);
highLine(100, "celebi", "Celebi", "Only Celebi, 25 coins and up.", P.celebi);
highLine(125, "giratina", "Giratina", "Only Giratina, 25 coins and up.", P.giratina);
highLine(150, "lati", "Latias and Latios", "The Eon twins.", P.lati);
highLine(100, "birds", "Legendary birds", "Articuno, Zapdos and Moltres.", P.birds);
highLine(150, "beasts", "Legendary beasts", "Raikou, Entei and Suicune.", P.beasts);
highLine(150, "weather", "Groudon and Kyogre", "Land and sea.", P.weather);
highLine(150, "tao", "Unova dragons", "Reshiram, Zekrom and Kyurem.", P.tao);
high(125, "lvx", "LV.X", "Only LV.X cards.", { rarity: /lv\.x/i });
high(75, "prime", "Prime", "Only Pokémon Prime.", { rarity: /prime/i });
high(75, "rainbow", "Rainbow rare", "Only rainbow foils.", { rarity: /^rare rainbow$/i });
high(50, "art", "Art rare", "Only Illustration Rares.", { rarity: /^illustration rare$/i });
high(150, "tagteam", "Tag Team", "Two Pokémon on one card.", { kind: "tagteam" });
high(150, "slab-starters", "Graded Kanto starters", "A Venusaur, Blastoise or Charizard in a slab: RIP 9 or 10.", { names: words("venusaur|blastoise|charizard"), not: PAIR, min: 10, slab: [9, 10], slabMin: 25 });
highLine(100, "j-pikachu", "Japanese Pikachu", "Pikachu and Raichu from Japan.", P.pikachu, JA);
highLine(100, "j-eevees", "Japanese Eeveelutions", "Sylveon, Glaceon, Leafeon and Espeon from Japan.", words("sylveon|glaceon|leafeon|espeon"), JA);
highLine(75, "j-mewtwo", "Japanese Mew and Mewtwo", "The two psychic legends, in Japanese.", words("mew|mewtwo"), JA);
high(50, "j-water", "Japanese Water type", "Water Pokémon from Japan.", { types: ["Water"], not: PAIR, ...JA });
high(75, "j-lightning", "Japanese Lightning type", "Lightning Pokémon from Japan.", { types: ["Lightning"], not: PAIR, ...JA });
high(50, "j-colorless", "Japanese Colorless type", "Colorless Pokémon from Japan.", { types: ["Colorless"], not: PAIR, ...JA });
high(75, "j-dragons", "Japanese Dragon hits", "Only the big Dragon Pokémon from Japan.", { types: ["Dragon"], not: PAIR, ...JA });
high(100, "j-supporter", "Japanese Supporter", "Trainers of every region, in Japanese.", { kind: "supporter", ...JA });
high(75, "j-masterball", "Japanese Master Ball", "Only Master Ball foils.", { rarity: /^master ball$/i, ...JA });
high(75, "j-sir", "Japanese special art", "Only Special Illustration Rares from Japan.", { rarity: /^special illustration rare$/i, ...JA });

// Champion: nothing inside under 100 coins.
const top = (price, id, name, text, rule) => tin("roller", price, id, name, text, { min: 100, ...rule });
const topLine = (price, id, name, text, names, more) => top(price, id, name, text, { names, not: PAIR, ...more });
topLine(450, "charizard", "Charizard", "Only Charizard.", P.charizard);
topLine(500, "umbreon", "Umbreon", "Only Umbreon.", P.umbreon);
topLine(500, "mew", "Mew", "Only Mew.", P.mew);
topLine(450, "rayquaza", "Rayquaza", "Only Rayquaza.", P.rayquaza);
topLine(250, "pikachu-top", "Pikachu high roller", "Only Pikachu and Raichu.", P.pikachu);
top(1000, "goldstar", "Gold Star", "Only Gold Star Pokémon.", { rarity: /holo star/i });
top(400, "shining", "Shining", "Only Shining Pokémon.", { rarity: /^rare (shining|shiny legendary)$/i });
top(650, "crystal", "Crystal", "Only Crystal Pokémon.", { rarity: /crystal/i });
top(300, "classic-ex", "Classic ex", "Pokémon-ex from 2003 to 2007.", { rarity: /^rare holo ex$/i, from: /^ex\d/ });
top(250, "full-art-ex", "Full art EX", "Full art cards from 2011 to 2016.", { rarity: /^rare ultra$/i, from: /^(bw|xy|g1|dc1|dv1)/ });
top(300, "gold", "Gold card", "Secret rares and gold cards.", { rarity: /^(rare secret|hyper rare|mega hyper rare)$/i });
top(250, "sir", "Special art", "Only Special Illustration Rares.", { rarity: /^special illustration rare$/i });
top(275, "oldholo", "Old school holo", "Holos from 1999 to 2003.", { rarity: /^rare holo$/i, from: /^(base\d|gym|neo|ecard|si1)/ });
top(200, "supporter", "Supporter", "Only Supporters.", { kind: "supporter" });
top(250, "water", "Water type", "Water Pokémon.", { types: ["Water"], not: PAIR });
top(250, "lightning", "Lightning type", "Lightning Pokémon. Pikachu has its own tin.", { types: ["Lightning"], not: /&|pikachu|raichu/i });
top(200, "grass", "Grass type", "Grass Pokémon.", { types: ["Grass"], not: PAIR });
top(350, "dragon", "Dragon type", "Dragon Pokémon.", { types: ["Dragon"], not: PAIR });
top(650, "vault", "Vault", "Every card inside is worth 500 coins or more.", { min: 500 });
top(800, "gems", "Gem mint vault", "Every slab is a RIP 10 of a card worth 300 coins or more.", { min: 300, slab: [10] });
topLine(300, "j-charizard", "Japanese Charizard", "Only Charizard, in Japanese.", P.charizard, JA);
topLine(225, "j-eevee-top", "Japanese Eeveelution high roller", "Eevee and its evolutions from Japan. Umbreon has its own tin.", words("eevee|vaporeon|jolteon|flareon|espeon|leafeon|glaceon|sylveon"), JA);
top(250, "j-psychic", "Japanese Psychic type", "Psychic Pokémon from Japan.", { types: ["Psychic"], not: PAIR, ...JA });
top(350, "j-supporter-top", "Japanese Supporter high roller", "Only Supporters, in Japanese.", { kind: "supporter", ...JA });
top(200, "j-tagteam", "Japanese Tag Team", "Two Pokémon on one card, in Japanese.", { kind: "tagteam", ...JA });
top(300, "j-gold", "Japanese gold and rainbow", "Secret rares from Japan.", { rarity: /^(rare secret|rare rainbow|mega hyper rare|black white rare|hyper rare)$/i, ...JA });
top(200, "j-full-art", "Japanese full art Pokémon", "Full art Pokémon from Japan.", { rarity: /^rare ultra$/i, pokemon: true, ...JA });
top(300, "j-gems", "Japanese gem mint", "Every slab is a RIP 10 from Japan.", { min: 45, slab: [10], slabMin: 100, ...JA });
top(175, "j-slab-pika", "Japanese gem mint Pikachu", "Every slab is a RIP 10 Pikachu from Japan.", { names: P.pikachu, not: PAIR, min: 25, slab: [10], slabMin: 100, ...JA });
top(300, "j-slab-eevee", "Japanese gem mint Eeveelution", "Every slab is a RIP 10 Eeveelution from Japan.", { names: P.eevees, not: PAIR, min: 25, slab: [10], slabMin: 100, ...JA });
export const TINS = TINS_LIST;

/** A card that is only one piece of a bigger one: a V-UNION quarter, a LEGEND half. Noah, 2026-11-26: never in a tin. */
export const isPieceCard = (card) => /\bV-UNION\b|\bLEGEND$/.test(card?.name || "") || (card?.subtypes || []).some((x) => /^(v-union|legend)$/i.test(x));
/** Whether a tin draws from this set: Japanese tins from Japanese sets, the rest from English ones, an era if it names one. */
export const tinTakesSet = (tin, set) => !set.viewOf && Boolean(tin.ja) === (set.lang === "ja") && (!tin.from || tin.from.test(set.id));
/** Whether a card is this tin's kind of card, whatever it is worth (the worker applies min, gap and slabMin to today's prices). */
export function tinTakesCard(tin, card) {
  if (card.energy || card.supertype === "Energy" || String(card.id).startsWith("energy-")) return false;
  if (isPieceCard(card)) return false;
  const name = card.name || "";
  if (tin.names && !tin.names.test(name)) return false;
  if (tin.not && tin.not.test(name)) return false;
  if (tin.types && !(card.supertype === "Pokémon" && tin.types.some((t) => card.types?.includes(t)))) return false;
  if (tin.pokemon && card.supertype !== "Pokémon") return false;
  if (tin.kind === "supporter" && !(card.supertype === "Trainer" && card.subtypes?.includes("Supporter"))) return false;
  if (tin.kind === "tagteam" && !card.subtypes?.some((x) => /tag team/i.test(x))) return false;
  if (tin.rarity && !tin.rarity.test(card.rarity || "")) return false;
  return true;
}
/** Whether a card worth `cents` passes a tin's price rules. */
export const tinTakesPrice = (tin, cents) => !(tin.min && cents < tin.min * 100) && !(tin.gap && cents > tin.gap[0] * 100 && cents < tin.gap[1] * 100);
/** How many tins one tap may open. */
export const TIN_MAX_OPEN = 5;
/** A card's weight in a tin: cheaper cards come up more often, but a big hit is never out of reach. `pow` is the lean. */
export const tinWeight = (cents, pow = 0.7) => 1 / Math.pow(Math.max(1, cents), pow);
/** What a list of card values (cents) returns on average at a lean. */
export function tinReturn(values, pow) {
  let total = 0;
  let sum = 0;
  for (const v of values) { const w = tinWeight(v, pow); total += w; sum += w * v; }
  return total ? sum / total : 0;
}
/** The hardest the odds may lean to the cheap cards. */
export const TIN_MAX_LEAN = 4;
/** The lean at which these card values return `target` cents on average, or just under: 0 when even odds already
    return no more than that, null when the cheapest cards alone return more (the tin is then priced up). */
export function tinLean(values, target) {
  if (tinReturn(values, 0) <= target) return 0;
  if (tinReturn(values, TIN_MAX_LEAN) > target) return null;
  let lo = 0;
  let hi = TIN_MAX_LEAN;
  for (let i = 0; i < 48; i++) { const mid = (lo + hi) / 2; if (tinReturn(values, mid) > target) lo = mid; else hi = mid; }
  return hi;
}
/** A tin's price in cents for an average return: rounded up to a tidy figure, so the real payback is never above `back`. */
export function tinPrice(evCents, back = BETA_RULES.tinEdge) {
  const raw = evCents / Math.min(BETA_RULES.tinMaxEdge, back);
  const step = raw < 500 ? 10 : raw < 1000 ? 25 : raw < 5000 ? 100 : raw < 25000 ? 500 : 2500;
  return Math.max(100, Math.ceil(raw / step - 1e-9) * step);
}
