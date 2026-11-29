# Holo family sv-ultra: Scarlet & Violet full-art Ultra Rares

Module `js/fam/sv-ultra.js`, sheet `css/holo/fam/sv-ultra.css` (every rule scoped to `.fam-sv-ultra`), band generator
`scripts/fam/sv-ultra/bands.py`. Holo accuracy overhaul, 2026-10-22 (audit group `w2-sv-ur`).

## Scope

Every non-reverse face whose rarity after `foilLook()` is "Ultra Rare" in the Scarlet & Violet sets (`sv<n>-`,
`rsv10pt5-`, `zsv10pt5-`) and the SV Black Star promos (`svp-`, which carry no `era-sv` class), drawn on a foil map:
the app's plain `foil-ultra` pattern. Not the Tera ex (`foil-ultra foil-tera`, family sv-tera), the Shiny Ultra Rares
(sv-shiny), the Scodix golds or the Hyper Rares (`foil-gold`). 225 faces on 2026-10-22, exactly the census group (era
sv, `foil-ultra`, not `foil-tera`, not `foil-shiny`). Every face has TCG Live's foil and etch maps in the data; the
family ships no asset.

## The real card (photos: /home/user/holo-refs/w2-sv-ur, sources in its SOURCES.md)

TCG Live: SUN_PILLAR / ETCHED, the same stock for Pokémon ex and Supporter full arts in every SV set.

- Where: the whole face is foil under the ink; Live's map holds the frame at ~0.96 and the figure at 0.4-0.9 by ink
  density. The maps are right; do not redraw them.
- Colour, tilted: several narrow, parallel, diagonal rainbow bands at once (4-8 across the card), each a compact
  red-to-violet spectrum a few percent of the card wide, of uneven strength; between them the ink keeps its printed
  colour (Koraidon 231 in hand, Arven 235 tilted, Judge 228 same set as Clive). Strongest toward grazing angles.
- Colour, flat: no rainbow at all; saturated art, grey-silver frame, the etched relief (Latias 220 flat light,
  Glimmora 213 on a stand, Alakazam 188 video frame).
- Dark ink stays dark: a band over black or navy clothing is a thin, dim streak (Judge 228's shirt). Medium confidence.
- Texture: fine fingerprint etch over the whole face at every angle; a fine glitter grain on light inks (Nemona 229's
  skin, Miraidon 227's belly); a pebbled silver frame (Latias 220 macro).
- Frame: bright silver with a rainbow edge at an angle; away from the lamp duller silver, never dark grey.
- Photos of the sample cards themselves exist only for Glimmora 213 (and Judge 228 / Nemona 229 of Clive's set); the
  rest is cross-set photos of the same stock.

## What the site drew before (css/holo/sv-fullart.css, Ultra Rare section) and why it was wrong

A vertical sun-pillar ramp colour-blended over 128.5deg tinsel bars, colour-dodged at contrast(2.2), plus an exclusion
twin on `::after`: a broad pastel wash over the whole art (pink/lavender at 30:25, green/mint at 75:65). Pale art went
milky, dark ink neon (Clive's jacket, Larry's Skill), teal outlines glowed cyan, the frame went dark grey away from the
lamp (glare far end ~32-42%), no glitter, no relief at rest.

## The recipe (2026-10-22)

- `.foil` (colour-dodge onto the scan, masked by the art and Live's foil map): black, which the dodge leaves as it is,
  plus Live's etch seen through a black veil (16% lit, 14% at rest): the lines lift by up to a sixth, so the relief
  reads on light ink and the frame held flat. It is the only layer a resting card paints.
- `.foil::before`: the bands' light, screened onto the black. A repeating 120deg gradient on a tile twice the card;
  one period (26% of the tile's line, ~0.8 card widths) holds three bands of uneven width and strength (strong, weak,
  medium), black between; each band's brightest channel is at most 0.5, so the dodge gain is at most 2 and near-black
  ink stays near black. Opacity `clamp(0, (pointer-from-center - 0.12) * 1.8, 1)`: none held flat, 0.8-0.95 at the
  probe's lit poses; weighted by a soft pool round the pointer (full to 22%, 0.4 at the far corner).
- `.foil::after`: the sparse fine glitter tile (`assets/foil/glitter-fine.webp`, 45%), screened, 0.18 + 0.27 x
  from-center: the dodge lights it on pale ink only, under the bands.
- `.glare` (hard-light): 58% grey at the pointer, 50% by half the card, 47% at the far end: a soft lift near the
  lamp, silver away from it (the old far end at 32-42% darkened the frame).
- `.glare::before` (new layer): the same bands as tints multiplied onto the glare's grey (white between). Under the
  hard-light a tint takes the other channels down where the dodge lifted one, so a band reads as a saturated spectrum
  on the silver frame and on pale ink instead of a white streak. Same gate, pool and position as `::before`.
- `.glare::after`: Live's etch lit white over the whole card, as before, a little softer near the pointer (0.4 there,
  was 0.55: Live's etch is half line, and the brighter lines washed the art round the pointer).
- Motion: both band layers sit at `calc(100% - --background-x) --background-y` on the 200% tile, inside 0-100% (no
  seam). `rainbow_motion.py` on Durant 215: 0.91 spectra per sweep across, 0.94 down. (`rainbow_speed.py` reads one
  period of three bands as one cycle, 0.29; the true band rate is about three times that, still under 1.5.)

Checked in WebKit at 220 px x 3 against the photos (before/after sheets in /home/user/holo-work/fix-sv-ultra/ba-*.jpg):
Clive's jacket and Larry's Skill's suit stay dark, Durant's shell stays grey between bands, the teal outlines stay teal,
Whimsicott, Meloetta and Lisia keep their pastel print, Wo-Chien's Pokémon has no sheen, the frame stays silver at
75:65, the etch shows at rest. All 225 faces seen on Chromium contact sheets at 40:30
(/home/user/holo-work/fix-sv-ultra/contact/): no card without foil, no broken mask.

## Review 2026-11-23 (fresh eyes, no change)

Re-checked in WebKit at 220 px x 3 against refetched photos (Judge PAF 228, Glimmora OBF 213 on a stand, Latias SSP
220): Clive, Glimmora, Koraidon/Miraidon SVI 231/227 and Larry's Skill at rest, 30:25, 75:65, 50:78 and the
light-walk poses 20:30, 50:45, 80:60. Narrow diagonal bands over frame and art match the Judge streaks, dark suits stay
dark, art stays saturated, faint at 50:45 (near flat light, as the Latias photo). No seam, tiling or specks at native
pixels. Recipe kept as is. Sheets: /home/user/holo-work/ba/sv-ultra-{a,b}.jpg, /home/user/holo-work/fix2-sv-ultra/.

## Open

- sv7-svp165 Terapagos ex (promo, foilAs Ultra Rare): a Tera (Stellar) Pokémon printed with a rainbow border and
  crystal art, filed without the `Tera` subtype, so it falls in this family; its Live map leaves the border almost
  unfoiled (0.27). If the real card is on the Tera stock, add `"Tera"` to its subtypes in data/sv7.json and it moves to
  sv-tera. Not done here (data file outside this family's paths); no tilted photo of the real card found yet.

## Engraving through ridge maps, 2026-11-29 (overnight round, group svfa)

Faults from the card-by-card review of 2026-11-28: full-art Supporters wore a milky wash and dark skin turned pale;
the engraving barely read on Pokémon ex full arts; the Japanese twins wear English maps.

- **Cause.** `.glare::after` lit Live's etch white over the whole card, and the shared `.relief` lights the etch too;
  Live's etch is solid white over a trainer's face, hands and clothes, so both were a white fill there. And the shipped
  400 px etch resamples Live's 3.6 px lines into blotches, so the lines barely read anywhere.
- **Ridge maps.** `scripts/fam/sv-ultra/make_ur_ridges.py` (the sv-sir drawing, `make_sir_ridges.build`) writes
  `assets/foil/fam/sv-ultra/<set>/<n>-ridge-v1.webp` for all 628 faces (351 from Live's native 733 px etch: every
  English SV and ME face on Live's own map; the Japanese from their twin's cleaned 400 px map). 57 MB.
- **Recipe.** Master's layers kept, and: `.glare::after` masked by the ridge map instead of the etch on the native-etch
  faces (`svu-ridge-hd`), its white raised by half (0.6 / 0.33 / 0.21 / 0.15) since the ridges hold about half the
  etch's area; `--shine-etch` = the ridge map there (shared shine and relief light lines, not faces); at rest `.glare`
  overlays a soft white through the ridge map at 0.5 on every face (the engraving at rest, before only a 14% dodge).
  `svu-photo` marks the Japanese scans (no look of its own: turning their glitter down lost lit shine).
- **Japanese prints (`svu-photo`).** Their only etch is the English twin's 400 px map, whose ridges are too soft to
  light (lit through them the card lost 20-45% of its shine), so under the lamp they keep the whole etch less Live's
  solid shapes and their rims: `make_ur_ridges.py --flat` writes `<n>-flat-v1.webp` (277 faces, 13 MB), worn as
  `--svu-flat` for `--shine-etch` and the lit `.glare::after`. A trainer's face is no longer a white fill (Naveen
  jme3-106's skin kept its colour); 18 JP faces vs master: 0 lost shine.
- **Stamps.** The ridge maps cut set stamps (sv-sir's `stamp_cuts()`; Ethan's Ho-Oh 208-stamp).
- **Result** (80-card sample vs master, Chromium): 0 lost shine; English faces lit texture 1.06-1.22x, lit shine
  0.91-1.04x, rest shine 1.4-3.6x; Judge's and Nemona's skin keep their colour under the lamp.

Note: master's `.foil` paints `--fa-etch` as a background-image; WebKit with four full arts on one page still drew
every foil (2026-11-29), so it was left alone.
