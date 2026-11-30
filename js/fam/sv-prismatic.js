/**
 * Holo family sv-prismatic (holo accuracy overhaul, 2026-10-22; built 2026-11-23 from the audit w2-sv-prismatic):
 * Prismatic Evolutions' Poké Ball and Master Ball pattern prints.
 *
 * Scope: exactly the faces js/app.js paints `foil-reverse foil-rev-<ball> foil-prism` (a card with `pattern`) that
 * carry a TCG Live foil map, in sv8pt5: 167 faces in the census of 2026-11-23 (100 Poké Ball, 67 Master Ball). The
 * regular sv8pt5 reverses stay with sv-reverse.
 *
 * The recipe stays css/holo/prismatic.css; css/holo/fam/sv-prismatic.css retunes it (neutral silver base, a pastel
 * ball gradient that spans the ball, a darker Master Ball) and this module adds the ink knockout:
 *   --prism-ink  assets/foil/fam/sv-prismatic/<n>-ink.webp, alpha 0 on the card's black ink (most `-ball` maps do
 *                not cut the text out, so the hard-lit foil recoloured it). Drawn by
 *                .claude/skills/card-textures/scripts/fam/sv-prismatic/make_ink_masks.py, one per card number.
 * Research and what changed: .claude/skills/card-textures/reference/fam-sv-prismatic.md.
 */

/** Japan's Terastal Festival ex (jsv8a) is the same finish (2026-11-30): until then its 245 ball mirrors drew the
 *  classic outlined ball tile. TCG Live has no Japanese maps, so the family brings its own foil map and ink knockout
 *  per card, drawn by .claude/skills/card-textures/scripts/fam/sv-prismatic/make_jp_maps.py. */
const JP = /^jsv8a-/;
const JP_VERSION = 1;

/** Whether a card face is this family's. */
export function claims(card) {
  if (!card || card.reverse || !card.pattern) return false;
  const id = String(card.id || "");
  return JP.test(id) || (Boolean(card.foilMap) && /^sv8pt5-/.test(id));
}

export function famExtras(card, url, base) {
  if (!claims(card, base)) return null;
  const n = String(card.number || "").split("-")[0];
  if (JP.test(String(card.id))) {
    const dir = "assets/foil/fam/sv-prismatic/jsv8a";
    const style = `--foil-map:url('${url(`${dir}/${n}-map-v${JP_VERSION}.webp`)}');--prism-ink:url('${url(`${dir}/${n}-ink-v${JP_VERSION}.webp`)}')`;
    // has-foil-map: prismatic.css keys its whole recipe on it (data carries no map for these faces).
    return { classes: "has-foil-map fam-sv-prismatic svpr-ink svpr-jp", style, cure: false };
  }
  const style = n ? `--prism-ink:url('${url(`assets/foil/fam/sv-prismatic/${n}-ink.webp`)}')` : "";
  return { classes: n ? "fam-sv-prismatic svpr-ink" : "fam-sv-prismatic", style, cure: false };
}
