/**
 * Holo family ex-gold-star: Gold Star (EX era).
 *
 * Scope: every Pokémon ★ print with the cosmos holo (`ex-star`), and the three refractor stars (`ex-refractor`: Gyarados ex13-102,
 * Charizard ex15-100 and Mew ex15-101, all delta) under their own class `fam-ex-gold-star-refractor`: on those the Pokémon
 * itself is the foil, so each has a Pokémon silhouette map (`<id>-refractor-v<VR>.webp`, make_refractor_star_maps.py) that replaces
 * the era's `--foil-map` and the sheet's refractor recipe (the cosmos stars' rules are scoped to `fam-ex-gold-star` and never touch them).
 *
 * Part of the older-era holo remaster (2026-10-01; js/holo-fam.js lists every family, first claim wins). This module
 * decides which card faces are this family's and returns what to add to the face foilExtras() built: the class
 * `fam-ex-gold-star` (every rule in css/holo/fam/ex-gold-star.css is scoped to it), any finer classes, the family's own
 * custom properties (per-card maps as `url('...')` through `url()`, which makes a repo path absolute) and `cure: true` to
 * get the extra `.cure` layer. `base` is foilExtras()'s own result ({ classes, style, cure }) for the same face, so a
 * family can read what the era module decided; a custom property set here comes after the era's in the style
 * attribute, so it wins (`--foil-map` included). `card` has been through foilLook(), so a promo's rarity is its foilAs.
 * Never import js/foil-maps.js from here (it waits on this module).
 *
 * What it adds: every claimed face has its own map, drawn by
 * .claude/skills/card-textures/scripts/fam/ex-gold-star/make_ex_gold_star_maps.py from the card's own image (since 2026-12-01 the
 * image's art window is a photo of the real card, make_star_art.py; data/<set>.json points at `<n>-star-v1.webp`) into
 * assets/foil/fam/ex-gold-star/<card id>-v10.webp (RGBA, the art window's box): alpha is the foil ground, the window's background
 * ending on the Pokémon's outline (the Pokémon is plain ink), lowered on regions the print already shows light; RGB is the print's
 * own cosmos stars. The map goes in as `--foil-map-xg`, its stars alone (opaque) as `--foil-map-xg-dots`, and the face gets its
 * measured tone class (`xg-dark` / `xg-mid` / `xg-pale`) and lamp desaturation (`--xg-desat`), both from ex-gold-star-tone.js;
 * `cure: true` adds the `.cure` layer that lights the stars. A face with no map keeps the era's recipe. Reference:
 * .claude/skills/card-textures/reference/fam-ex-gold-star.md.
 */
import { isEx, exPattern } from "../ex-foil.js?v=10";
import { TONE, DESAT } from "./ex-gold-star-tone.js?v=2";

const has = (pattern, cls) => ` ${pattern || ""} `.includes(` ${cls} `);

/** Every face with a map, by set: "<set>:<numbers>" (an id is `<set>-<number>`). */
const MAPPED = new Set(
  [
    "ex7:107 108 109",
    "ex8:105 106 107",
    "ex10:113 114 115",
    "ex11:111 112 113",
    "ex12:90 91 92",
    "ex13:103 104",
    "ex14:100 99",
    "ex16:100 101 102",
  ].flatMap((row) => {
    const [s, nums] = row.split(":");
    return nums.split(" ").map((n) => `${s}-${n}`);
  }),
);
/** The maps' version: a map redrawn after it shipped lives under a new name (assets are cached as immutable). v3 (2026-10-22
 * audit): the scan's own printed dots, a hard Pokémon cut on the outline, the audit's mask fixes. v4 (review r1): cropped to the
 * art window at 456 x 279 (WebKit decodes it synchronously), the BASIC notch filled, Raikou's and Pikachu's masks fixed, and a
 * second, opaque file of the dots alone (`<id>-dots-v4.webp`) for the .cure layer. */
const V5 = new Set(["ex7-107", "ex7-109", "ex8-107", "ex10-113", "ex13-103", "ex14-99", "ex14-100"]);
/** v5 (review r2): the masks that still let foil onto the Pokémon or cut out its sky, redrawn: Rayquaza's arm and coil cut and its
 * central sky in the ground, Entei's white paws and the fur under its chest, Mudkip's left gill and foot, Treecko's pupils, Celebi's
 * eye, Mewtwo's mouth and the arm by its tail loop, Alakazam's right spoon. */
/** v6 (review r3): Entei's pale smoke (the top-centre and top-right banks, the right-edge column, two strands at the lower right), two
 * mane-spike tips and the fur fringe under its armour out of the ground (matte ink on the real card). */
const V6 = new Set(["ex10-113"]);
/** v8 (2026-11-29, every card): the Pokémon cut traced on a sharp photo of the real card instead of the 600 px scan
 * (make_figure_cuts.py, then make_ex_gold_star_maps.py). The scan's cut was a blob that left thin parts in the foil ground:
 * Rayquaza's horns, jaw spike and arm lit as silver, Raikou's tail star, Latios's chest mark, Metagross's claw tips. V5 and V6
 * stay as the record of the earlier maps (still on disk for cached pages). */
const V8 = MAPPED;
/** v9 (2026-12-01 retouch, every card): the maps drawn again from the card's new image (make_star_art.py: the art window is a
 * sharp photo of the real card, data/<set>.json points at `<n>-star-v1.webp`), so the dots file holds the print's own
 * white-silver stars, not the scanner's cyan and gold flare blobs. Same Pokémon cut as v8. */
const V9 = MAPPED;
/** v10 (retouch round 2, every card): on a pale ground (Suicune, Torchic, Flareon) the light regions keep more of the lamp, so a
 * card whose foil is mostly under light ink still reads as holo. V9 stays as the record (never shipped). */
const V10 = MAPPED;
const mapVersion = (card) =>
  V10.has(card.id) ? 10 : V9.has(card.id) ? 9 : V8.has(card.id) ? 8 : V6.has(card.id) ? 6 : V5.has(card.id) ? 5 : 4;

/**
 * Per-card data, all measured, never typed: TONE and DESAT in ex-gold-star-tone.js, generated by
 * scripts/fam/ex-gold-star/make_tone_classes.py from each card's foil ground. The tone class (`xg-dark`, `xg-mid`, `xg-pale`,
 * the ground's median lightness) sets how hard the lamp dodges the ground (a pale ground clips to white under the grey a dark one
 * needs); `--xg-desat` (the ground's median chroma) how much of the print's colour the lit sheet loses near the lamp, so it
 * reads white-silver, or pale gold under warm ink, never more saturated than the print.
 */
const toneClass = (id) => ` xg-${TONE[id] || "mid"}`;

/** Fetch and decode a map as the face mounts, so the first lit frame has it (WebKit painted no dots, or a flat sheet, on a
 * first light while the image was still decoding). Browser only; the census runs this module in Node. */
const decoded = new Set();
function preload(src) {
  if (typeof Image === "undefined" || decoded.has(src)) return;
  decoded.add(src);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = src;
    if (img.decode) img.decode().catch(() => {});
  } catch {
    /* a preload is only a hint */
  }
}

/** Whether a card face is this family's. */
export function claims(card) {
  return Boolean(card) && !card.reverse && isEx(card) && has(exPattern(card), "ex-star") && !has(exPattern(card), "ex-refractor");
}

/** The refractor stars with a silhouette map (the Pokémon is the foil). */
const REFRACTOR = new Set(["ex13-102", "ex15-100", "ex15-101"]);
/** The silhouette maps' versions: v3 (review r1) for all three; v4 (review r2) for Gyarados (two alpha levels: the pale fins, crest
 * and head at 1, the red body and gold belly at 0.3, so the rainbow tints the body instead of recolouring it) and Charizard (its
 * flame breath runs out of the window over the frame, as printed); v5 (review r3) for Charizard: the black sky right of the torso
 * below the arm, right of the neck and under the jaw cut back to the printed outline (it lit as blue blocks), and Gyarados: the light
 * pink head behind the crest drops to 0.35 (it went an even magenta with the fins; the JP photo keeps it salmon-red). */
const VR = { "ex13-102": 5, "ex15-100": 5, "ex15-101": 3 };
/** Charizard's flames outside its body (white), for the warm term that lights them red-orange (make_refractor_star_maps.py). */
const FLAME = { "ex15-100": "assets/foil/fam/ex-gold-star/ex15-100-flame-v1.webp" };
/** Pale prints take the refractor spectrum by overlay (screen washes Mew's mint ink to white). */
const PALE = new Set(["ex13-102", "ex15-101"]);
/** The dark print (Charizard) takes a cool spectrum, darker and weaker: screened yellow turned its body a flat cream cut-out
 * and washed its ink out (review r1); the tilted photo shows green, cyan, blue and violet with the ink still reading. */
const DARK = new Set(["ex15-100"]);
/** Gyarados takes a pastel cycle on its two-level map: the saturated one recoloured the red body (review r2). */
const PASTEL = new Set(["ex13-102"]);

export function famExtras(card, url, base) {
  if (Boolean(card) && !card.reverse && REFRACTOR.has(card.id) && isEx(card) && has(exPattern(card), "ex-refractor")) {
    return {
      classes: `fam-ex-gold-star-refractor${PALE.has(card.id) ? " gsr-pale" : ""}${DARK.has(card.id) ? " gsr-dark" : ""}${PASTEL.has(card.id) ? " gsr-pastel" : ""}`,
      style: `--foil-map:url('${url(`assets/foil/fam/ex-gold-star/${card.id}-refractor-v${VR[card.id]}.webp`)}')${
        FLAME[card.id] ? `;--gsr-flame:url('${url(FLAME[card.id])}')` : ""
      }`,
      cure: false,
    };
  }
  if (!claims(card) || !MAPPED.has(card.id)) return null;
  const src = url(`assets/foil/fam/ex-gold-star/${card.id}-v${mapVersion(card)}.webp`);
  const dots = url(`assets/foil/fam/ex-gold-star/${card.id}-dots-v${mapVersion(card)}.webp`);
  preload(src);
  preload(dots);
  return {
    classes: `fam-ex-gold-star${toneClass(card.id)}`,
    style: `--foil-map-xg:url('${src}');--foil-map-xg-dots:url('${dots}');--xg-desat:${DESAT[card.id] ?? 0.6}`,
    cure: true,
  };
}
