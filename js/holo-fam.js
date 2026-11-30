/**
 * Holo families: the older-era holo remaster of 2026-10-01 (XY back to Base Set). Every finish family (a Wizards of the
 * Coast set, Gold Star, LV.X, BREAK, the McDonald's promos, ...) has one module in js/fam/ and one sheet in
 * css/holo/fam/. A module exports `famExtras(card, url, base)`: null when the face is not the family's, else
 * { classes, style, cure } that foilExtras() in js/foil-maps.js adds to its own result. The first family in FAMILIES
 * that claims a face wins, so the cross-era and set-specific families come first.
 *
 * The modules load with Promise.allSettled, so a family that fails to load is skipped and the rest of the site still
 * draws (the era sheets then paint those cards as before). `?fam=off` in the page URL skips every family: the lab's
 * before and after. `?famskip=a,b` skips only the named families, so a remake can be judged against the look the
 * site draws today (the next family that claims the card, or the era).
 */
export const FAMILIES = [
  ["mcd-promos", 8],
  ["xy-evolutions", 5],
  ["xy-generations", 3],
  ["wotc-crystal", 3],
  ["wotc-shining", 3],
  ["wotc-base-set", 2],
  ["wotc-jungle", 2],
  ["wotc-fossil", 2],
  ["wotc-base-set-2", 2],
  ["wotc-team-rocket", 3],
  ["wotc-gym", 2],
  ["wotc-neo-genesis", 5],
  ["wotc-neo-discovery", 4],
  ["wotc-neo-revelation", 4],
  ["wotc-neo-destiny", 4],
  ["wotc-legendary-collection", 3],
  ["wotc-expedition", 3],
  ["wotc-aquapolis", 4],
  ["wotc-skyridge", 4],
  ["wotc-promos", 4],
  ["ex-gold-star", 10],
  ["ex-delta-holon", 5],
  ["ex-pokemon-ex", 5],
  ["ex-cosmos-holo", 9],
  ["ex-reverse", 5],
  ["dp-lvx", 5],
  ["dp-prime", 2],
  ["dp-legend", 4],
  ["dp-special-rares", 10],
  ["dp-sp", 6],
  ["dp-cosmos-holo", 7],
  ["dp-reverse", 4],
  ["bw-full-art", 6],
  ["bw-secret", 4],
  ["bw-ex-ace", 4],
  ["bw-radiant-collection", 5],
  ["bw-tinsel-holo", 5],
  ["bw-reverse", 4],
  ["xy-break", 2],
  ["xy-secret-silver", 2],
  ["xy-secret-gold", 3],
  ["xy-secret-shiny", 1],
  ["xy-full-art", 8],
  ["xy-ex-mega", 4],
  ["xy-sheen-holo", 8],
  ["xy-reverse", 2],
  ["me-ir", 6],
  ["sv-sir", 5],
  ["sv-ultra", 8],
  ["me55", 4],
  ["me-holo", 6],
  ["swsh-holo", 4],
  ["sm-holo", 2],
  ["me-sir", 6],
  ["swsh-fullart", 4],
  ["me-reverse", 4],
  ["sv-reverse", 3],
  ["swsh-reverse", 2],
  ["sm-reverse", 1],
  ["swsh-gold", 2],
  ["sm-fullart", 4],
  ["sm-shiny", 2],
  ["sv-ir", 3],
  ["swsh-v", 4],
  ["swsh-vmax", 4],
  ["sv-double-rare", 3],
  ["sv-holo", 3],
  ["sm-gx", 2],
  ["sm-gold", 2],
  ["sv-tera", 3],
  ["swsh-rainbow", 3],
  ["swsh-gallery", 4],
  ["sv-gold", 3],
  ["me-gold", 1],
  ["sv-shiny", 5],
  ["sv-acespec", 3],
  ["sm-prism", 2],
  ["sm-rainbow", 4],
  ["sv-prismatic", 3],
  ["sv-ball", 1],
  ["sv-promo", 5],
  ["swsh-sf-shiny", 4],
  ["swsh-special", 2],
];

const search = typeof location !== "undefined" ? location.search : "";
const off = /[?&]fam=off\b/.test(search);
const skip = new Set(decodeURIComponent(/[?&]famskip=([^&#]*)/.exec(search)?.[1] || "").split(",").filter(Boolean));
const active = off ? [] : FAMILIES.filter(([name]) => !skip.has(name));
const loaded = await Promise.allSettled(active.map(([name, v]) => import(`./fam/${name}.js?v=${v}`)));
const modules = [];
loaded.forEach((result, i) => {
  if (result.status === "fulfilled") modules.push(result.value);
  else console.warn(`holo family ${active[i][0]} did not load`, result.reason);
});

/** The first family's additions for a card face, or null. A family that throws is skipped for that face. */
export function famExtras(card, url, base) {
  for (const family of modules) {
    let extra = null;
    try {
      extra = family.famExtras?.(card, url, base) || null;
    } catch (error) {
      console.warn("holo family failed on", card?.id, error);
    }
    if (extra) return extra;
  }
  return null;
}
