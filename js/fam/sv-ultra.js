/**
 * Holo family sv-ultra: the Scarlet & Violet full-art Ultra Rares, Pokémon ex and Supporters (holo accuracy overhaul,
 * 2026-10-22).
 *
 * Scope: every non-reverse face whose rarity (after foilLook(), so a promo's foilAs) is "Ultra Rare" in the Scarlet &
 * Violet sets (ids `sv<n>-`, `rsv10pt5-`, `zsv10pt5-` and the SV Black Star promos `svp-`, which carry no `era-sv`
 * class), drawn on a foil map: the app's `foil-ultra` pattern. Not the Tera ex (`foil-ultra foil-tera`, sv-tera), the
 * Shiny Ultra Rares (their own rarity, sv-shiny), the Scodix golds or the Hyper Rares (`foil-gold`). 225 faces on
 * 2026-10-22 (census: era sv, foil-ultra, not foil-tera, not foil-shiny).
 *
 * TCG Live prints them SUN_PILLAR / ETCHED: the whole face is foil under the ink (Live's map: frame ~0.96, figure
 * 0.4-0.9) with a fingerprint etch over all of it; every face here has Live's foil and etch maps in the data, which are
 * right, so this module adds no asset. It only adds the class `fam-sv-ultra`: the look is css/holo/fam/sv-ultra.css
 * (narrow parallel diagonal rainbow bands that show only toward grazing angles, the ink keeping its printed colour
 * between them, a fine glitter grain, the etch at rest), which overrides the era's recipe in css/holo/sv-fullart.css.
 * Research and photos: .claude/skills/card-textures/reference/fam-sv-ultra.md.
 */

/** Scarlet & Violet set and promo ids (sv1-, sv3pt5-, rsv10pt5-, zsv10pt5-, svp-; not sve- energies or me-). */
const SV_ID = /^(?:[zrj]?sv\d|svp-|j?me\d(?:pt5)?[a-z]?-)/;

/** Whether a card face is this family's. */
export function claims(card, base) {
  if (!card || card.reverse || card.pattern) return false;
  if (!SV_ID.test(String(card.id || ""))) return false;
  if (card.rarity !== "Ultra Rare" || card.finish === "scodix") return false;
  // Tera ex full arts are `foil-ultra foil-tera` (js/app.js isTeraFoil): sv-tera's
  if (card.foilMap && (card.subtypes || []).includes("Tera")) return false;
  // drawn on a foil map (the data's, or foilExtras()' white fallback): the map recipe, never the no-map one
  return Boolean(card.foilMap) || / has-foil-map /.test(` ${base?.classes || ""} `);
}

const DIR = "assets/foil/fam/sv-ultra";

export function famExtras(card, url, base) {
  if (!claims(card, base)) return null;
  // The engraved lines only (scripts/fam/sv-ultra/make_ur_ridges.py, from Live's native 733 px etch for the English
  // prints, Live's solid shapes and the black ink cut): the sheet lights the engraving through it instead of the etch
  // map, whose solid white over a trainer's face and clothes was a milky wash (2026-11-29).
  const id = String(card.id);
  const cut = id.indexOf("-");
  const base_ = `${DIR}/${id.slice(0, cut)}/${id.slice(cut + 1)}`;
  // A Japanese print lights its etch whole (its ridges are too soft to light), less Live's solid shapes: `--svu-flat`
  // (make_ur_ridges.py --flat), so a Supporter's face no longer takes the milky wash under the lamp.
  const style = card.etchMap
    ? [`--svu-ridge:url('${url(`${base_}-ridge-v1.webp`)}')`, /^j/.test(id) && `--svu-flat:url('${url(`${base_}-flat-v1.webp`)}')`].filter(Boolean).join(";")
    : "";
  // A Japanese scan (`j` id) is a photo of the foil print, its sparkle already in the picture (SKILL.md pitfall "A
  // photographed scan already carries its foil"): `svu-photo` turns the added glitter down (the "grey grain").
  // Lit through the ridges only where the ridge map was drawn from Live's native etch (an English print on Live's own
  // map); a Japanese print's map is the twin's 400 px one, whose soft ridges would dim the lit lines: rest only.
  const hd = !/^j/.test(id) && /\/[^/]+-etch(-live)?\.webp$/.test(String(card.etchMap || "")) && !card.etchDrawn;
  const classes = ["fam-sv-ultra", /^j/.test(id) && "svu-photo", style && hd && "svu-ridge-hd"].filter(Boolean).join(" ");
  return { classes, style, cure: false };
}
