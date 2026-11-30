/**
 * Holo family sv-ball (2026-11-30): the Poké Ball and Master Ball mirror prints whose foil is a sheet of balls.
 *
 * Scope: Japanese Pokémon Card 151 (jsv2a), Japanese Black Bolt and White Flare (jsv11b, jsv11w), which file the prints
 * as cards of their own (`pattern`), and English Black Bolt and White Flare (zsv10pt5, rsv10pt5), which deal them as
 * reverses (`reverseKind`, or the sets' own reverse, a Poké Ball print; the Victini promo's `foilAs: "Poke Ball"`).
 * Not Prismatic Evolutions or Japan's Terastal Festival: their prints carry one big ball behind the attacks on a
 * shard mosaic (js/fam/sv-prismatic.js).
 *
 * Until this family these faces drew finishes.css's thin outlined tile: nothing at rest, hairline rings lit, the two
 * balls indistinguishable. The real sheet (photos: /mnt/project-files/ball-patterns/refs/) is solid foil balls in two
 * sizes on a square lattice, pale at rest and a rainbow by row under a light, over the whole face.
 *
 *   svb-pokeball / svb-masterball   which sheet (assets/foil/fam/sv-ball/<ball>-v1.webp and <ball>-veil-v1.webp, drawn by
 *                                   .claude/skills/card-textures/scripts/fam/sv-ball/make_ball_tiles.py)
 *   svb-dark                        a Darkness type's dark teal body: lighter spectrum, quieter rest (sv-ball.css)
 *   --svb-map                       the card's foil zones and ink knockout (assets/foil/fam/sv-ball/<set>/<n>-v1.webp,
 *                                   make_ball_maps.py): body 1, border 0.55, picture 0.14, black ink 0
 *   --svb-x, --svb-y                where the sheet sits on this card. Real cards are cut from a big sheet, so no two
 *                                   cards share a registration; it is fixed per card number here.
 * Research and tuning: .claude/skills/card-textures/reference/fam-sv-ball.md.
 */
const MAP_VERSION = 1;
const PATTERN_SETS = /^(jsv2a|jsv11b|jsv11w)-/;
const REVERSE_SETS = /^(zsv10pt5|rsv10pt5)-/;
// English Black Bolt and White Flare: the rarities dealt as ball prints (make_ball_maps.py draws maps for these).
const REVERSE_RARITIES = new Set(["Common", "Uncommon", "Rare"]);

/** "pokeball", "masterball" or "" for a face. */
export function ball(card) {
  const id = String(card?.id || "");
  if (card?.pattern) return PATTERN_SETS.test(id) && /^(pokeball|masterball)$/.test(card.pattern) ? card.pattern : "";
  if (!REVERSE_SETS.test(id)) return "";
  if (card.foilAs === "Poke Ball") return "pokeball";
  if (!card.reverse || card.foilAs || !REVERSE_RARITIES.has(card.rarity)) return "";
  const kind = card.reverseKind || "pokeball"; // the sets' own reverse is the Poké Ball print (reverseFoil)
  return kind === "pokeball" || kind === "masterball" ? kind : "";
}

/** The printed card a face belongs to: "jsv2a-12" for jsv2a-12-pb and -mb. A promo keeps its whole number. */
function printed(card) {
  const [set, ...rest] = String(card.id).split("-");
  const number = rest.join("-");
  return { set, n: card.pattern ? number.replace(/-(pb|mb)$/, "") : number };
}

/** A stable 0..1 pair from a string (FNV-1a), for the sheet's place on the card. */
function place(key) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i += 1) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  h >>>= 0;
  return [(h & 0xffff) / 0xffff, (h >>> 16) / 0xffff];
}

export function claims(card) {
  return Boolean(ball(card));
}

export function famExtras(card, url) {
  const kind = ball(card);
  if (!kind) return null;
  const { set, n } = printed(card);
  const [px, py] = place(`${set}-${n}`);
  // The sheet tile is 86% x 86.6% of the card, so a background-position of 0..614% (0..646%) walks one whole period.
  const style = [
    `--svb-map:url('${url(`assets/foil/fam/sv-ball/${set}/${n}-v${MAP_VERSION}.webp`)}')`,
    `--svb-x:${Math.round(px * 614)}%`,
    `--svb-y:${Math.round(py * 646)}%`,
  ].join(";");
  // Darkness types print on a dark teal body: the same sheet needs a lighter spectrum to read as colour there.
  const dark = (card.types || []).includes("Darkness") ? " svb-dark" : "";
  return { classes: `fam-sv-ball svb-${kind}${dark}`, style, cure: false };
}
