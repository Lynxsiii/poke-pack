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

// ---- Tall Grass (taken down 2026-11-28) -----------------------------------------
/* Kept so a patch left open can be paid out (worker/beta.js settleRetired) and past rolls still replay on the Fairness page. */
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
  { id: "budget", name: "Trainer", odds: "Slim odds", back: 0.75, line: "Every print of the theme, bulk and all. Hits are in there, just not often." },
  { id: "mid", name: "Ace", odds: "Fair odds", back: 0.85, line: "No bulk under 2 coins. A decent pull turns up every few tins." },
  { id: "high", name: "Elite", odds: "Strong odds", back: 0.9, line: "Hits only. Every card is worth 25 coins or more." },
  { id: "roller", name: "Champion", odds: "Best odds", back: 0.94, line: "Nothing inside is worth under 100 coins." },
];
export const tinTier = (id) => TIN_TIERS.find((t) => t.id === id) || TIN_TIERS[1];
const words = (list) => new RegExp(`\\b(${list})\\b`, "i");
const either = (...res) => new RegExp(res.map((re) => re.source).join("|"), "i");
/** One Pokémon's line, by name. */
const P = {
  charizard: words("charizard"), pikachu: words("pichu|pikachu|raichu"), eevee: words("eevee"), umbreon: words("umbreon"), espeon: words("espeon"), sylveon: words("sylveon"),
  mewtwo: words("mewtwo"), mew: words("mew"), rayquaza: words("rayquaza"), gengar: words("gastly|haunter|gengar"), dragonite: words("dratini|dragonair|dragonite"),
  gardevoir: words("ralts|kirlia|gardevoir|gallade"), gyarados: words("magikarp|gyarados"), snorlax: words("munchlax|snorlax"), blastoise: words("squirtle|wartortle|blastoise"),
  darkrai: words("darkrai"), tyranitar: words("larvitar|pupitar|tyranitar"), ninetales: words("vulpix|ninetales"), ampharos: words("mareep|flaaffy|ampharos"), ditto: words("ditto"),
  deoxys: words("deoxys"), lucario: words("riolu|lucario"), celebi: words("celebi"), giratina: words("giratina"), garchomp: words("gible|gabite|garchomp"),
  alakazam: words("abra|kadabra|alakazam"), houndoom: words("houndour|houndoom"), crobat: words("zubat|golbat|crobat"), psyduck: words("psyduck|golduck"), absol: words("absol"),
  milotic: words("feebas|milotic"), unown: words("unown"), zoroark: words("zorua|zoroark"), clefairy: words("cleffa|clefairy|clefable"), jirachi: words("jirachi"),
};
/** Themes: groups any fan would name the same way. */
const G = {
  kanto: words("bulbasaur|ivysaur|venusaur|charmander|charmeleon|charizard|squirtle|wartortle|blastoise"),
  johto: words("chikorita|bayleef|meganium|cyndaquil|quilava|typhlosion|totodile|croconaw|feraligatr"),
  hoenn: words("treecko|grovyle|sceptile|torchic|combusken|blaziken|mudkip|marshtomp|swampert"),
  sinnoh: words("turtwig|grotle|torterra|chimchar|monferno|infernape|piplup|prinplup|empoleon"),
  unova: words("snivy|servine|serperior|tepig|pignite|emboar|oshawott|dewott|samurott"),
  kalos: words("chespin|quilladin|chesnaught|fennekin|braixen|delphox|froakie|frogadier|greninja"),
  alola: words("rowlet|dartrix|decidueye|litten|torracat|incineroar|popplio|brionne|primarina"),
  paldea: words("sprigatito|floragato|meowscarada|fuecoco|crocalor|skeledirge|quaxly|quaxwell|quaquaval"),
  eevees: words("eevee|vaporeon|jolteon|flareon|espeon|umbreon|leafeon|glaceon|sylveon"),
  birds: words("articuno|zapdos|moltres"), beasts: words("raikou|entei|suicune"), towers: words("lugia|ho-oh"), mews: words("mew|mewtwo"),
  weather: words("groudon|kyogre"), eon: words("latias|latios"), regis: words("regirock|regice|registeel|regigigas|regieleki|regidrago"),
  creation: words("dialga|palkia|giratina|arceus"), lake: words("uxie|mesprit|azelf"), tao: words("reshiram|zekrom|kyurem"),
  swords: words("cobalion|terrakion|virizion|keldeo"), genies: words("tornadus|thundurus|landorus|enamorus"), aura: words("xerneas|yveltal|zygarde"),
  alolaLegends: words("solgaleo|lunala|necrozma|cosmog|cosmoem|tapu (koko|lele|bulu|fini)"),
  beastsUltra: words("nihilego|buzzwole|pheromosa|xurkitree|celesteela|kartana|guzzlord|poipole|naganadel|stakataka|blacephalon"),
  galarLegends: words("zacian|zamazenta|eternatus|calyrex|glastrier|spectrier|urshifu|kubfu"),
  paldeaLegends: words("koraidon|miraidon|ogerpon|terapagos|pecharunt|okidogi|munkidori|fezandipiti|chi-yu|chien-pao|ting-lu|wo-chien"),
  paradox: words("roaring moon|great tusk|scream tail|brute bonnet|flutter mane|slither wing|sandy shocks|walking wake|raging bolt|gouging fire|iron (valiant|hands|bundle|treads|moth|thorns|jugulis|leaves|boulder|crown)"),
  mythical: words("mew|celebi|jirachi|deoxys|manaphy|phione|darkrai|shaymin|arceus|victini|keldeo|meloetta|genesect|diancie|hoopa|volcanion|magearna|marshadow|zeraora|meltan|melmetal|zarude|pecharunt"),
  pseudo: words("dratini|dragonair|dragonite|larvitar|pupitar|tyranitar|bagon|shelgon|salamence|beldum|metang|metagross|gible|gabite|garchomp|deino|zweilous|hydreigon|goomy|sliggoo|goodra|jangmo-o|hakamo-o|kommo-o|dreepy|drakloak|dragapult|frigibax|arctibax|baxcalibur"),
  fossils: words("kabuto|kabutops|omanyte|omastar|aerodactyl|cranidos|rampardos|shieldon|bastiodon|lileep|cradily|anorith|armaldo|tyrunt|tyrantrum|amaura|aurorus|archen|archeops|tirtouga|carracosta|dracozolt|arctozolt|dracovish|arctovish"),
  babies: words("pichu|cleffa|igglybuff|togepi|tyrogue|smoochum|elekid|magby|azurill|wynaut|budew|chingling|bonsly|mime jr\\.?|happiny|munchlax|riolu|mantyke|toxel"),
  ghosts: words("gastly|haunter|gengar|misdreavus|mismagius|shuppet|banette|duskull|dusclops|dusknoir|sableye|drifloon|drifblim|spiritomb|litwick|lampent|chandelure|yamask|cofagrigus|golett|golurk|phantump|trevenant|pumpkaboo|gourgeist|honedge|doublade|aegislash|mimikyu|sandygast|palossand|dhelmise|sinistea|polteageist|dreepy|drakloak|dragapult|greavard|houndstone|gimmighoul|gholdengo|flutter mane|froslass"),
  cats: words("meowth|persian|skitty|delcatty|glameow|purugly|purrloin|liepard|litten|torracat|incineroar|shinx|luxio|luxray|espurr|meowstic|sprigatito|floragato|meowscarada|perrserker"),
  dogs: words("growlithe|arcanine|houndour|houndoom|snubbull|granbull|poochyena|mightyena|electrike|manectric|lillipup|herdier|stoutland|rockruff|lycanroc|yamper|boltund|fidough|dachsbun|greavard|houndstone|riolu|lucario|furfrou"),
  mice: words("plusle|minun|pachirisu|emolga|dedenne|togedemaru|morpeko|pawmi|pawmo|pawmot"),
  pikaClan: words("pichu|pikachu|raichu|plusle|minun|pachirisu|emolga|dedenne|togedemaru|morpeko|pawmi|pawmo|pawmot"),
  bugs: words("caterpie|metapod|butterfree|weedle|kakuna|beedrill|paras|parasect|venonat|venomoth|scyther|scizor|kleavor|pinsir|ledyba|ledian|spinarak|ariados|yanma|yanmega|heracross|wurmple|beautifly|dustox|volbeat|illumise|kricketot|kricketune|combee|vespiquen|sewaddle|leavanny|venipede|scolipede|larvesta|volcarona|scatterbug|vivillon|grubbin|vikavolt|cutiefly|ribombee|blipbug|orbeetle|nymble|lokix"),
  sea: words("magikarp|gyarados|lapras|horsea|seadra|kingdra|staryu|starmie|tentacool|tentacruel|wailmer|wailord|carvanha|sharpedo|feebas|milotic|chinchou|lanturn|remoraid|octillery|mantine|corsola|luvdisc|relicanth|finneon|lumineon|wishiwashi|dondozo|tatsugiri|finizen|palafin"),
  flyers: words("pidgey|pidgeotto|pidgeot|spearow|fearow|farfetch'd|doduo|dodrio|hoothoot|noctowl|taillow|swellow|wingull|pelipper|swablu|altaria|starly|staravia|staraptor|pidove|tranquill|unfezant|fletchling|fletchinder|talonflame|rookidee|corvisquire|corviknight|wattrel|kilowattrel|murkrow|honchkrow|skarmory|natu|xatu"),
  fighters: words("machop|machoke|machamp|hitmonlee|hitmonchan|hitmontop|tyrogue|makuhita|hariyama|mankey|primeape|annihilape|timburr|gurdurr|conkeldurr|hawlucha"),
  regional: words("alolan|galarian|hisuian|paldean"),
  megas: /^(mega |m )/i,
  rocket: /^(dark |rocket's |team rocket's )/i,
  gym: /^(brock|misty|lt\. surge|erika|koga|sabrina|blaine|giovanni)'s /i,
  owners: /^[A-Z][A-Za-z. ]*'s /,
};
/** Two Pokémon on one card: those live in the Tag Team tins and nowhere else. */
const PAIR = /&/;
/** The paint on a tin (art only): the type's colour for a type tin, otherwise one from the rack, picked by the tin's id. */
const TYPE_PAINT = { Fire: "#e2532f", Water: "#3a8fd6", Grass: "#58a83c", Lightning: "#edc22a", Psychic: "#9a5fc0", Fighting: "#c0703a", Darkness: "#3b4257", Metal: "#8794a3", Dragon: "#6a58b8", Colorless: "#a8a39a", Fairy: "#d9577a" };
const RACK = ["#a8321a", "#c98a4b", "#d8a90e", "#58a83c", "#2f8a5e", "#3aa6a0", "#2d6fc4", "#31508f", "#566a9c", "#6b4fb3", "#9a5fc0", "#c44a8a", "#d9577a", "#b5683a", "#7f8fa6", "#2b3046"];
const paint = (id, rule) => {
  if (rule.types) return TYPE_PAINT[rule.types[0]];
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return RACK[h % RACK.length];
};
const JA = { ja: true };
const TINS_LIST = [];
/** `solo: true` marks a tin about one Pokémon. Noah: he likes those, "just not too many to where its all of them". */
const tin = (tier, price, id, name, line, rule) => TINS_LIST.push({ id, name: `${name} tin`, line, color: paint(id, rule), tier, price, ...rule });
const named = (names, more) => ({ names, not: PAIR, ...more });
const type = (t, more) => ({ types: [t], not: PAIR, ...more });
const solo = (names, more) => ({ names, not: PAIR, solo: true, ...more });

// Rookie: bulk, or one of the big ones. Nothing in between.
const bust = (id, name, hit, high, rule) => tin("bargain", 1, id, name, `Bulk, or ${hit} worth ${high} coins or more.`, { gap: [1, high], ...rule });
bust("bugs", "Bug catcher", "a bug", 50, named(G.bugs));
bust("fossils", "Fossil", "a fossil Pokémon", 100, named(G.fossils));
bust("flyers", "Bird keeper", "a bird", 50, named(G.flyers));
bust("cats", "Cat", "a cat", 50, named(G.cats));
bust("fighters", "Dojo", "a Machamp, a Hitmon or another brawler", 100, named(G.fighters));
bust("johto", "Johto starters", "a Meganium, Typhlosion or Feraligatr", 100, named(G.johto));
bust("hoenn", "Hoenn starters", "a Sceptile, Blaziken or Swampert", 100, named(G.hoenn));
bust("unova", "Unova starters", "a Serperior, Emboar or Samurott", 25, named(G.unova));
bust("alola", "Alola starters", "a Decidueye, Incineroar or Primarina", 25, named(G.alola));
bust("regional", "Regional forms", "an Alolan, Galarian, Hisuian or Paldean Pokémon", 25, named(G.regional));
bust("regis", "Regi", "a Regi", 100, named(G.regis));
bust("mice", "Electric mice", "a Plusle, Minun, Dedenne or another of Pikachu's cousins", 25, named(G.mice));
bust("grass", "Grass type", "a Grass Pokémon", 100, type("Grass"));
bust("metal", "Metal type", "a Metal Pokémon", 100, type("Metal"));
bust("gardevoir", "Gardevoir", "a Gardevoir", 100, solo(P.gardevoir));
bust("tyranitar", "Tyranitar", "a Tyranitar", 100, solo(P.tyranitar));
bust("ninetales", "Ninetales", "a Ninetales", 100, solo(P.ninetales));
bust("ampharos", "Ampharos", "an Ampharos", 100, solo(P.ampharos));
bust("crobat", "Crobat", "a Crobat", 100, solo(P.crobat));
bust("houndoom", "Houndoom", "a Houndoom", 100, solo(P.houndoom));
bust("j-rocket", "Japanese Team Rocket", "one of Team Rocket's Pokémon", 25, named(/^team rocket's /i, JA));
bust("j-paldea", "Japanese Paldea starters", "a Meowscarada, Skeledirge or Quaquaval", 25, named(G.paldea, JA));
bust("j-paradox", "Japanese Paradox", "an Ancient or Future Pokémon", 25, named(G.paradox, JA));
bust("j-fossils", "Japanese Fossil", "a fossil Pokémon", 10, named(G.fossils, JA));
bust("j-flyers", "Japanese Bird keeper", "a bird", 10, named(G.flyers, JA));
bust("j-fighting", "Japanese Fighting type", "a Fighting Pokémon", 25, type("Fighting", JA));
bust("j-metal", "Japanese Metal type", "a Metal Pokémon", 10, type("Metal", JA));
bust("j-garchomp", "Japanese Garchomp", "a Garchomp", 25, solo(P.garchomp, JA));
bust("j-eevee", "Japanese Eevee", "an Eevee", 25, solo(P.eevee, JA));
bust("j-zoroark", "Japanese Zoroark", "a Zoroark", 10, solo(P.zoroark, JA));

// Trainer: every print of a theme, bulk and all.
const line = (price, id, name, text, rule) => tin("budget", price, id, name, text, rule);
line(5, "galar-legends", "Galar legends", "Zacian, Zamazenta, Eternatus, Calyrex and Urshifu.", named(G.galarLegends));
line(5, "alola-legends", "Alola legends", "Solgaleo, Lunala, Necrozma and the four Tapu.", named(G.alolaLegends));
line(5, "ultra-beasts", "Ultra Beast", "Visitors from Ultra Space.", named(G.beastsUltra));
line(5, "paldea-legends", "Paldea legends", "Koraidon, Miraidon, Ogerpon, Terapagos and the Treasures of Ruin.", named(G.paldeaLegends));
line(5, "paldea", "Paldea starters", "Sprigatito, Fuecoco and Quaxly lines.", named(G.paldea));
line(5, "kalos", "Kalos starters", "Chespin, Fennekin and Froakie lines.", named(G.kalos));
line(5, "paradox", "Paradox", "Ancient and Future Pokémon.", named(G.paradox));
line(5, "swords", "Swords of Justice", "Cobalion, Terrakion, Virizion and Keldeo.", named(G.swords));
line(5, "genies", "Forces of Nature", "Tornadus, Thundurus, Landorus and Enamorus.", named(G.genies));
line(5, "aura", "Kalos legends", "Xerneas, Yveltal and Zygarde.", named(G.aura));
line(5, "lake", "Lake guardians", "Uxie, Mesprit and Azelf.", named(G.lake));
line(5, "shiny", "Shiny", "Shiny Pokémon in their other colours.", { rarity: /^(shiny rare|rare shiny|shiny ultra rare|rare shiny gx)$/i });
line(5, "fairy", "Fairy type", "Fairy Pokémon, from the years the type had its own cards.", type("Fairy"));
line(5, "pikachu", "Pikachu", "Pichu, Pikachu and Raichu.", solo(P.pikachu));
line(5, "eevee", "Eevee", "Eevee, every print.", solo(P.eevee));
line(5, "dragonite", "Dragonite", "Dratini, Dragonair and Dragonite.", solo(P.dragonite));
line(5, "snorlax", "Snorlax", "Munchlax and Snorlax.", solo(P.snorlax));
line(5, "ditto", "Ditto", "Ditto, every print.", solo(P.ditto));
line(5, "psyduck", "Psyduck", "Psyduck and Golduck.", solo(P.psyduck));
line(5, "unown", "Unown", "Every letter of the alphabet.", solo(P.unown));
line(4, "j-galar-legends", "Japanese Galar legends", "Zacian, Zamazenta, Calyrex and Urshifu, in Japanese.", named(G.galarLegends, JA));
line(4, "j-paldea-legends", "Japanese Paldea legends", "Koraidon, Miraidon, Ogerpon and Terapagos, in Japanese.", named(G.paldeaLegends, JA));
line(5, "j-birds", "Japanese legendary birds", "Articuno, Zapdos and Moltres, in Japanese.", named(G.birds, JA));
line(5, "j-eon", "Japanese Latias and Latios", "The Eon twins, in Japanese.", named(G.eon, JA));
line(3, "j-shiny", "Japanese shiny", "Shiny Pokémon from Japan.", { rarity: /shiny/i, ...JA });
line(4, "j-cats", "Japanese cat", "Meowth, Sprigatito, Litten, Shinx and the other cats.", named(G.cats, JA));
line(5, "j-unova", "Japanese Unova starters", "Snivy, Tepig and Oshawott lines, in Japanese.", named(G.unova, JA));
line(5, "j-ditto", "Japanese Ditto", "Ditto, every Japanese print.", solo(P.ditto, JA));
line(5, "j-psyduck", "Japanese Psyduck", "Psyduck and Golduck, in Japanese.", solo(P.psyduck, JA));
line(5, "j-clefairy", "Japanese Clefairy", "Cleffa, Clefairy and Clefable, in Japanese.", solo(P.clefairy, JA));

// Ace: nothing under 2 coins.
const mid = (price, id, name, text, rule) => tin("mid", price, id, name, text, { min: 2, ...rule });
mid(25, "sinnoh", "Sinnoh starters", "Turtwig, Chimchar and Piplup lines.", named(G.sinnoh));
mid(30, "rocket", "Team Rocket", "Dark Pokémon and Rocket's own.", named(G.rocket));
mid(25, "gym", "Gym Leaders' Pokémon", "Brock's, Misty's, Sabrina's, Blaine's and Giovanni's teams.", named(G.gym, { pokemon: true }));
mid(30, "delta", "Delta Species", "Pokémon printed in the wrong type.", { names: /δ/ });
mid(20, "babies", "Baby Pokémon", "Pichu, Togepi, Cleffa, Riolu and the other babies.", named(G.babies));
mid(25, "dogs", "Dog", "Arcanine, Houndoom, Lucario, Lycanroc and the other dogs.", named(G.dogs));
mid(30, "sea", "Deep sea", "Gyarados, Lapras, Kingdra, Milotic, Wailord and more.", named(G.sea));
mid(25, "pseudo", "Powerhouse", "Dragonite, Tyranitar, Salamence, Metagross, Garchomp and the other pseudo-legendaries.", named(G.pseudo));
mid(30, "megas", "Mega Evolution", "Only Mega Pokémon.", named(G.megas));
mid(30, "mythical", "Mythical", "Mew, Celebi, Jirachi, Deoxys, Darkrai and more.", named(G.mythical));
mid(20, "vstar", "VSTAR", "Only Pokémon VSTAR.", named(/ VSTAR$/));
mid(12, "break", "BREAK", "Only Pokémon BREAK.", named(/ BREAK$/));
mid(20, "lapras", "Lapras", "Lapras, every print over 2 coins.", solo(words("lapras")));
mid(30, "lightning", "Lightning type", "Lightning Pokémon.", type("Lightning"));
mid(30, "gengar", "Gengar", "Gastly, Haunter and Gengar.", solo(P.gengar));
mid(25, "scizor", "Scizor", "Scyther and Scizor.", solo(words("scyther|scizor")));
mid(30, "alakazam", "Alakazam", "Abra, Kadabra and Alakazam.", solo(P.alakazam));
mid(25, "absol", "Absol", "Absol, every print over 2 coins.", solo(P.absol));
mid(25, "milotic", "Milotic", "Feebas and Milotic.", solo(P.milotic));
mid(25, "jirachi", "Jirachi", "Jirachi, every print over 2 coins.", solo(P.jirachi));
mid(25, "j-trainers", "Japanese Trainer's Pokémon", "Cynthia's Garchomp, Lillie's Clefairy, N's Zoroark and more.", named(G.owners, { pokemon: true, ...JA }));
mid(30, "j-tao", "Japanese Unova dragons", "Reshiram, Zekrom and Kyurem, in Japanese.", named(G.tao, JA));
mid(15, "j-sea", "Japanese Deep sea", "Magikarp, Lapras, Milotic, Wailord and more, in Japanese.", named(G.sea, JA));
mid(20, "j-dogs", "Japanese dog", "Arcanine, Lucario, Dachsbun and the other dogs.", named(G.dogs, JA));
mid(25, "j-creation", "Japanese Sinnoh legends", "Dialga, Palkia, Giratina and Arceus, in Japanese.", named(G.creation, JA));
mid(20, "j-pseudo", "Japanese Powerhouse", "Dragonite, Garchomp, Dragapult and the other pseudo-legendaries.", named(G.pseudo, JA));
mid(12, "j-grass", "Japanese Grass type", "Grass Pokémon from Japan.", type("Grass", JA));
mid(30, "j-sylveon", "Japanese Sylveon", "Sylveon, in Japanese.", solo(P.sylveon, JA));
mid(20, "j-gardevoir", "Japanese Gardevoir", "Ralts, Kirlia and Gardevoir, in Japanese.", solo(P.gardevoir, JA));
mid(30, "j-pikachu", "Japanese Pikachu", "Pikachu and Raichu, in Japanese.", solo(P.pikachu, JA));

// Elite: hits only.
const high = (price, id, name, text, rule) => tin("high", price, id, name, text, { min: 25, ...rule });
high(150, "towers", "Lugia and Ho-Oh", "The two tower guardians.", named(G.towers));
high(100, "birds", "Legendary birds", "Articuno, Zapdos and Moltres.", named(G.birds));
high(150, "beasts", "Legendary beasts", "Raikou, Entei and Suicune.", named(G.beasts));
high(150, "weather", "Groudon and Kyogre", "Land and sea.", named(G.weather));
high(150, "tao", "Unova dragons", "Reshiram, Zekrom and Kyurem.", named(G.tao));
high(150, "ghosts", "Ghost", "Gengar, Mismagius, Dusknoir, Chandelure and more.", named(G.ghosts));
high(125, "lvx", "LV.X", "Only LV.X cards.", { rarity: /lv\.x/i });
high(75, "prime", "Prime", "Only Pokémon Prime.", { rarity: /prime/i });
high(150, "tagteam", "Tag Team", "Two Pokémon on one card.", { kind: "tagteam" });
high(150, "fire", "Fire type", "Fire Pokémon.", type("Fire"));
high(100, "water", "Water type", "Water Pokémon.", type("Water"));
high(75, "gx", "GX", "Only Pokémon-GX.", named(/-GX$/));
high(125, "dragon", "Dragon type", "Dragon Pokémon.", type("Dragon"));
high(150, "slab-starters", "Graded Kanto starters", "A Venusaur, Blastoise or Charizard in a slab: RIP 9 or 10.", named(words("venusaur|blastoise|charizard"), { min: 10, slab: [9, 10], slabMin: 25 }));
high(150, "mewtwo", "Mewtwo", "Only Mewtwo, 25 coins and up.", solo(P.mewtwo));
high(100, "espeon", "Espeon", "Only Espeon, 25 coins and up.", solo(P.espeon));
high(100, "darkrai", "Darkrai", "Only Darkrai, 25 coins and up.", solo(P.darkrai));
high(125, "deoxys", "Deoxys", "Every forme of Deoxys.", solo(P.deoxys));
high(100, "celebi", "Celebi", "Only Celebi, 25 coins and up.", solo(P.celebi));
high(125, "giratina", "Giratina", "Only Giratina, 25 coins and up.", solo(P.giratina));
high(150, "j-kanto", "Japanese Kanto starters", "Venusaur, Charizard and Blastoise lines, in Japanese.", named(G.kanto, JA));
high(100, "j-mews", "Japanese Mew and Mewtwo", "The two psychic legends, in Japanese.", named(G.mews, JA));
high(75, "j-mythical", "Japanese Mythical", "Mew, Jirachi, Arceus, Darkrai and more, in Japanese.", named(G.mythical, JA));
high(75, "j-pika-clan", "Japanese Pikachu and cousins", "Pikachu, Raichu, Dedenne, Morpeko and Pawmot, in Japanese.", named(G.pikaClan, JA));
high(75, "j-masterball", "Japanese Master Ball", "Only Master Ball foils.", { rarity: /^master ball$/i, ...JA });
high(50, "j-water", "Japanese Water type", "Water Pokémon from Japan.", type("Water", JA));
high(75, "j-lightning", "Japanese Lightning type", "Lightning Pokémon from Japan.", type("Lightning", JA));
high(50, "j-colorless", "Japanese Colorless type", "Colorless Pokémon from Japan.", type("Colorless", JA));
high(75, "j-dragon", "Japanese Dragon type", "Dragon Pokémon from Japan.", type("Dragon", JA));
high(150, "j-dark", "Japanese Darkness type", "Darkness Pokémon from Japan.", type("Darkness", JA));

// Champion: nothing inside under 100 coins.
const top = (price, id, name, text, rule) => tin("roller", price, id, name, text, { min: 100, ...rule });
top(1000, "goldstar", "Gold Star", "Only Gold Star Pokémon.", { rarity: /holo star/i });
top(400, "shining", "Shining", "Only Shining Pokémon.", { rarity: /^rare (shining|shiny legendary)$/i });
top(650, "crystal", "Crystal", "Only Crystal Pokémon.", { rarity: /crystal/i });
top(300, "classic-ex", "Classic ex", "Pokémon-ex from 2003 to 2007.", { rarity: /^rare holo ex$/i, from: /^ex\d/ });
top(275, "oldholo", "Old school holo", "Holos from 1999 to 2003.", { rarity: /^rare holo$/i, from: /^(base\d|gym|neo|ecard|si1)/ });
top(350, "eevees", "Eeveelution", "Eevee and all eight evolutions.", named(G.eevees));
top(350, "kanto", "Kanto starters", "Venusaur, Charizard and Blastoise lines.", named(G.kanto));
top(300, "creation", "Sinnoh legends", "Dialga, Palkia, Giratina and Arceus.", named(G.creation));
top(275, "trainers", "Trainer's Pokémon", "Rocket's, Team Aqua's, Team Magma's and the Gym Leaders' own.", named(G.owners, { pokemon: true }));
top(200, "supporter", "Supporter", "Only Supporters.", { kind: "supporter" });
top(225, "fighting", "Fighting type", "Fighting Pokémon.", type("Fighting"));
top(450, "slab-zard", "Gem mint Charizard", "Every slab is a RIP 10 Charizard.", named(P.charizard, { min: 65, slab: [10] }));
top(450, "slab-eevee", "Gem mint Eeveelution", "Every slab is a RIP 10 Eeveelution.", named(G.eevees, { min: 65, slab: [10] }));
top(300, "slab-pika", "Gem mint Pikachu", "Every slab is a RIP 10 Pikachu.", named(P.pikachu, { min: 65, slab: [10] }));
top(450, "charizard", "Charizard", "Only Charizard.", solo(P.charizard));
top(500, "umbreon", "Umbreon", "Only Umbreon.", solo(P.umbreon));
top(500, "mew", "Mew", "Only Mew.", solo(P.mew));
top(450, "rayquaza", "Rayquaza", "Only Rayquaza.", solo(P.rayquaza));
top(375, "eon", "Latias and Latios", "The Eon twins.", named(G.eon));
top(225, "blastoise", "Blastoise", "Only Blastoise.", solo(P.blastoise));
top(500, "j-eevees", "Japanese Eeveelution", "Eevee and all eight evolutions, in Japanese.", named(G.eevees, JA));
top(350, "j-supporter", "Japanese Supporter", "Only Supporters, in Japanese.", { kind: "supporter", ...JA });
top(200, "j-tagteam", "Japanese Tag Team", "Two Pokémon on one card, in Japanese.", { kind: "tagteam", ...JA });
top(250, "j-psychic", "Japanese Psychic type", "Psychic Pokémon from Japan.", type("Psychic", JA));
top(200, "j-slab-masterball", "Japanese gem mint Master Ball", "Every slab is a RIP 10 Master Ball foil.", { rarity: /^master ball$/i, min: 25, slab: [10], slabMin: 100, ...JA });
top(300, "j-charizard", "Japanese Charizard", "Only Charizard, in Japanese.", solo(P.charizard, JA));
top(250, "j-slab-eevees", "Japanese gem mint Eeveelution", "Every slab is a RIP 10 Eeveelution from Japan.", named(G.eevees, { min: 25, slab: [10], slabMin: 100, ...JA }));
top(250, "j-slab-tagteam", "Japanese gem mint Tag Team", "Every slab is a RIP 10 Tag Team from Japan.", { kind: "tagteam", min: 25, slab: [10], slabMin: 100, ...JA });
top(250, "j-slab-supporter", "Japanese gem mint Supporter", "Every slab is a RIP 10 Supporter from Japan.", { kind: "supporter", min: 25, slab: [10], slabMin: 100, ...JA });
top(250, "j-slab-kanto", "Japanese gem mint Kanto starters", "Every slab is a RIP 10 Venusaur, Charizard or Blastoise line card from Japan.", named(G.kanto, { min: 25, slab: [10], slabMin: 100, ...JA }));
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
