/**
 * Holo family me-gold (2026-11-29): the Mega Evolution era's Mega Hyper Rares, the gold cards.
 *
 * Scope: every non-reverse face js/app.js files as `foil-gold` with the rarity "Mega Hyper Rare" and a Mega Evolution
 * id (me1-me6, me2pt5, and the Japanese jme* prints, which wear their English twin's TCG Live maps). 13 faces on
 * 2026-11-29: me1-187, me1-188, me2-130, me2pt5-294, me2pt5-295, me3-124, me4-122, me5-120, me6-141, jme1l-92,
 * jme1s-92, jme2-116, jme3-117. Every one has TCG Live's foil and etch map (data/<set>.json foilMap / etchMap).
 * Until this family they fell to the shared gold recipe at the end of css/holo/sv-fullart.css, which washed the lit
 * card pale lemon and lifted the scan's dark engraved line art (darks lifted 10-19 L* in holo_check).
 *
 * What it adds (css/holo/fam/me-gold.css scopes every rule to `fam-me-gold`; photos and recipe in
 * .claude/skills/card-textures/reference/fam-me-gold.md):
 *   fam-me-gold  every claimed face.
 *   mgd-photo    a Japanese print (`j` id): its scan is a photo of the foil card, so the band and the flash are lower.
 *   cure: true   the `.cure` span carries the diffraction band (hard-light, straight onto the card: a dodge cannot turn
 *                gold green or cyan, and the real band is green, cyan and pink over the gold).
 */

/** Mega Evolution set ids, English and Japanese (me1-, me2pt5-, jme1l-, jme3-); not the 30th Celebration (me55). */
const ME_ID = /^j?me\d(?:pt5)?[a-z]?-/;

/** Whether a card face is this family's. */
export function claims(card, base) {
  if (!card || card.reverse || card.pattern || !card.foilMap) return false;
  const id = String(card.id || "");
  if (!ME_ID.test(id) || /^j?me55/.test(id)) return false;
  return card.rarity === "Mega Hyper Rare";
}

export function famExtras(card, url, base) {
  if (!claims(card, base)) return null;
  const classes = ["fam-me-gold"];
  if (/^j/.test(String(card.id || ""))) classes.push("mgd-photo");
  return { classes: classes.join(" "), style: "", cure: true };
}
