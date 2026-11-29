# Holo family sv-sir: Scarlet & Violet Special Illustration Rares

Module `js/fam/sv-sir.js`, sheet `css/holo/fam/sv-sir.css` (every rule scoped to `.fam-sv-sir`), generators
`scripts/fam/sv-sir/make_sir_masks.py` (per-card masks) and `scripts/fam/sv-sir/make_specks.py` (the glitter tile),
assets `assets/foil/fam/sv-sir/`. Holo accuracy overhaul, 2026-10-22 (audit group `w2-sv-sir`).

## Scope

Every non-reverse face whose rarity after `foilLook()` is "Special Illustration Rare" in the Scarlet & Violet sets
(`sv<n>-`, `rsv10pt5-`, `zsv10pt5-`: the faces `foilExtras()` marks `era-sv`), drawn on a foil map: the app's
`foil-sir`. 172 faces on 2026-10-22, exactly the census group (era sv, `foil-sir`), including the 18 Future/Ancient
prints (`frame-paradox`, no effect on SIRs), the Prismatic Evolutions promos svp174-176 (`has-etch-angle`, ignored
here like everywhere else for SIRs) and Team Rocket's Moltres ex with its Destined Rivals stamp (sv10 229-stamp, whose
Live map already cuts the stamp out). Not the Mega Evolution or 30th Celebration SIRs: they keep the shared recipe in
`css/holo/celebration.css` (Noah liked the ME one, #147).

## The real card (photos: /home/user/holo-refs/w2-sv-sir, sources in its SOURCES.md)

TCG Live: SV_ULTRA / ETCHED for every SV SIR, so the group's photos carry over between cards.

- Where: the whole face is foil, frame and text box included; the Pokémon is matte ink over the foil with much less
  glitter. Live's maps agree (frame ~0.97, Pokémon 0.06-0.35, background 0.3-0.7): they are right.
  (Mew ex PAF 232 macro, Latias ex SSP 239 macro, Gardevoir ex SVI 245 text box macro.)
- Pattern: dense pinpoint glitter, each speck one saturated spectral colour, 0.1-0.2 mm (1-2 device px on a 220 px
  card at 3x), over fingerprint ridges about 0.15 mm apart that are sub-pixel at phone size: the ridges read as grain
  and a direction in the sheen, never as visible lines (Mew, Latias, Charizard ex PAF 234, Miraidon ex SVI 244).
- Colour: the painting keeps its saturation and its darks under normal light. The rainbow is the specks' sparkle
  plus one local spectral flare near the light (Charizard ex's Tera bar, Iono PAF 237's border). Only at a grazing
  angle does the whole card wash pale silver (Latias angle photo).
- Frame: mid to dark grey silver with a dense visible grain even in diffuse light (Iron Leaves ex 203 toploader photo,
  Durant ex 236 top edge, Volcanion ex 182 sleeved scan, the JP Garchomp SAR scan); a rainbow edge near the light.
- Ink: black text, HP numbers and line art stay black at every angle.
- Live's etch maps are 400 px stylised fields (a maze on Durant 236, contour rings on Garchomp 245) at about 0.6 mm
  pitch, four times coarser than the real ridges: drawn as lines at phone size they read as wallpaper.

## What the family draws (2026-10-22)

The old look (celebration.css `.foil-sir.has-foil-map.era-sv`) cut a colour-dodged 15deg rainbow to the Live etch with
a 12% floor, lit the etch white on `.glare::after` and laid a 62/47/34% grey hard-light glare over everything: the
etch showed as mazes, rings and line screens, the glare washed every painting milky and turned the black text grey,
the frame rested as a smooth light-grey gradient and no pinpoint glitter showed at all. Now, each layer in its own
blend so none of them can lift the ink:

- `--svsir-map` (`<set>/<n>-map-v1.webp`, the scan's size): Live's foil map times a keep-dark pass from the scan
  (dark and neutral pixels, value under 0.10-0.22 and chroma under 0.05-0.13, grown one pixel), so every layer leaves
  the black text, numbers and outlines alone. Navy and deep reds stay in (translucent inks the glitter shows through).
- `.foil`: colour-dodge, the speck tile (`specks-v1.webp`, 256 px at 38.8% of the card: one tile pixel per device
  pixel at 220 x 3) at 0.6, rest and lit alike: the sandy grain of the photos in diffuse light, strongest on the frame,
  faint on the Pokémon. `::after` (lit): the Live etch as a dim sheen around the pointer inside the dodge.
- `.cure` (the module asks for it): multiply, a 72% grey masked to the frame by the map to the sixth power: the
  silver frame's mid grey at rest and lit, lifting to bright silver around the pointer as the light fades in
  (`--card-opacity`, so touching the card does not pop the frame). It is shown at rest, and hidden with shine off, on
  unowned cards in the bulk grid and on a failed scan, like the foil. The 19 Stellar Tera prints whose frame is printed
  as a rainbow crystal (STELLAR_FRAME in the module: frame chroma over 0.4 in the scan; Pikachu ex SSP 238 in hand
  shows it bright) take `svsir-prism-frame`: dimmed to 90%, not greyed.
- `.glare` (lit): hard-light on a neutral 50% grey: two copies of the speck tile drifting against each other and
  turning hue with the tilt, a small light pool; masked by the art, a pool around the pointer (full within about a
  third of the card's width, 0.2 beyond) and the map over itself (2m - m^2). `::after`: one hard-edged spectral band,
  about a third of the card wide, near the pointer only (its own pool), masked once more by the map so it stays off
  the Pokémon.

Measured on Durant 236 (WebKit, 220 x 3, art box 0.1-0.35 x 0.35-0.5): saturation at 30:25 0.33 against 0.39 at rest
(the old look: 0.18 against 0.37), darkest 5% of the art 0.10 against 0.10 at rest (old: 0.24). dark_specks ok on all
sample sets; foil_coverage and rainbow_speed clean.

## Second pass, 2026-11-23 (fresh-eyes review against refetched photos)

Photos used: Latias ex SSP 239 under a lamp, Milotic ex SSP 237 in daylight, Pikachu ex SSP 238 in hand, Durant ex 236
top edge (URLs in /home/user/holo-refs/w2-sv-sir/SOURCES.md). The October look held up at rest (saturated art, black
ink, dark grainy frame like Milotic's in daylight) but was too quiet and wrong in two places under the light:

- The lit glitter was scattered dots (3% of the pixels). Under a lamp the Latias frame and sky are dense sparkle.
  `.glare` now draws `specks-v2.webp` (pitch 3.6, about 11%, most specks dim, a few bright); the pool is wider (full
  to 24% of the card's diagonal, 0.3 beyond) and the frame's lift to bright silver reaches further (26% / 70%). The
  resting grain on `.foil` is unchanged (specks-v1).
- The spectral band painted a rainbow blob on flat art (Durant's sand, Eiscue's sky) and shifted hue on foil-mapped
  parts of a Pokémon (Yanmega's red shell went orange). No photo shows a rainbow on the painting. The band is now at
  0.2 and masked by the map to the fourth power: frame and brightest foil only.
- Lesson: check 20:30, 50:45, 80:60 as well as the three old poses; the band only crossed the art at mid poses.

## Open

- Pikachu ex 238's white field glitters silver in hand; ours stays near plain white there (hard-light specks can only
  tint white a little). Small.

- The band is a guess at where the flare sits: the photos show one, near the light, but not how it moves.
- Okidogi 90 and other cards whose painting is mostly the Pokémon show little glitter: Live's map holds the Pokémon
  near 0, as the photos of other SIRs do; no photo of Okidogi itself under a lamp.

## Third pass, 2026-11-29: the engraving from Live's native etch (overnight round, group svfa)

Noah, 2026-11-28: "the sparkles or dots on the holo take away from the texture as i dont see the texture too much"
(earlier "a lot of cards lost their etched art"; when a quieter pass shipped, "where is the holo").

- **Cause.** Every layer that drew the engraving read the shipped etch maps, which are 400 x 559. Live's fingerprint
  lines are about 3.6 px apart at Live's own 733 x 1024, so at 400 px they are under 2 px apart and resample into
  grey blotches: nothing lit through them can read as lines, and the glitter was all a phone showed. Two attempts on
  2026-11-28 to swap glitter for "the etch" made the cards less holo for that reason. The native maps were never
  out of reach: `cdn.malie.io/.../png/en/<key>/<key>_en_<nnn>_std.etch.png` answers for every English SV SIR (the
  numbered sets' key is their own id, `sv3pt5` -> `sv3-5`; `fetch_foil_maps.py` now knows them).
- **Ridge maps.** `scripts/fam/sv-sir/make_sir_ridges.py` (after `scripts/fam/me-sir/make_sir_ridges.py`) draws each
  face's `<set>/<n>-ridge-v1.webp`: the native etch minus its own blur, Live's solid shapes (faces, hands, lettering)
  and their rims cut, the scan's black ink cut, gain set so the field averages 0.28. 171 English faces from the native
  file (Moltres 229-stamp, on a moved `-a1` map, and the 169 Japanese faces, on their twin's cleaned 400 px map, from
  the shipped map). WebP alpha_quality 30 (8 levels): ~120 KB a native map, 47 MB for the family.
- **Recipe, additive (the me-sir route, #545).** Master's look is kept layer for layer, and:
  - at rest `.glare` (hidden at rest elsewhere) overlays a soft white (0.9 to 0.6) through art x ridge map at 0.55:
    the fingerprint reads edge to edge, the Pokémon and a trainer's clothes included, black ink stays black. Where
    `.cure`'s multiplied grey sits (map to the sixth) the lines take 0.45 on `.glare::before` instead: at full they
    lifted that resting grey back toward the plain print (Chi-Yu ex sv2-259, rest shine -26%);
  - on the native-etch faces (`svsir-ridge-hd`, from the module: an English print on Live's own etch), under the lamp
    the shared `.shine` and `.relief` take the ridge map as `--shine-etch`, `--shine-line` 0.7 (was the shared 0.45),
    and the dodged sheen on `.foil::after` is masked by the ridge map (once; squared, Giovanni sv10-238 lost lit
    shine) instead of the 400 px etch cubed, under the lamp only (at rest that sheen keeps master's mask).
  - `svsir-photo` marks the Japanese photo scans (no look of its own yet).
- **What did not pass.** Veiling the glare's glitter (40%) or the shared flecks (`--shine-glit` 0.5-0.6) cost dark
  cards 15-25% of their lit shine (Penny 239, Giacomo, Munkidori, N's Zoroark): on a dark SIR the glitter is most of
  the holo. Lighting the soft 400 px ridges of the Japanese prints lit dimmed them 20-45%, hence rest only for them.
- **Stamps.** Live's etch runs straight under a stamp, so the ridge map has to cut it or the resting lines are drawn
  on the logo. `stamp_cuts()` in make_sir_ridges.py (also used by sv-ultra's) finds it as stamp_knockout.py did: the
  hole in the print's `<n>-stamp.webp` against `<n>.webp`; where the stamp sits on unfoiled art there is no hole
  (Moltres 229-stamp), so the set's other stamps (208-stamp, 31-stamp) are matched on the scan, two weak matches that
  agree on the place counting as a find.
- **Measuring rest.** A resting holo_check render of a set's page is not stable on master: the same master card scored
  rest shine 1.3 alone and 5.8-6.2 among other sv10 cards (Cynthia's Garchomp sv10-232, Giovanni sv10-238). Check a
  rest flag by rendering the card alone on both sides before believing it.
- **Gate.** Sample of 80 (40 SIR, 40 UR), Chromium, vs master: 0 lost; the native-etch SIRs gained lit texture 1.1-1.65x
  and rest shine 1.2-15x (pale cards most). `speck` rises with the engraving (the lines are fine detail); judge it by eye.

Open: the glitter still leads on dark SIRs under the lamp (Penny 239, Munkidori): the next step is a lit ridge layer
strong enough on dark ink to let the glitter step back without losing shine. The Japanese prints need their own
native etch (no Live map exists; the twin's carries English text).
