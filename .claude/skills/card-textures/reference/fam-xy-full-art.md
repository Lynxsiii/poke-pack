# Family xy-full-art: XY full arts, secret rares and the black star full-art promos

Part of the older-era holo remaster (2026-10-01/02). Module `js/fam/xy-full-art.js`, sheet `css/holo/fam/xy-full-art.css`,
assets `assets/foil/fam/xy-full-art/` (Live etches and promo maps, 159 files, 24 MB, none over 400 KB), scripts
`scripts/fam/xy-full-art/ship_live_maps.py`, research, photos and sheets in
`/mnt/project-files/holo-remaster/xy-full-art/` (refs/SOURCES.md, sheets/, NOTES.md, REPORT.md).

## Scope (172 faces, `famcensus.mjs`)

Every `xy-fa` print outside the Radiant Collection and every `xy-secret`: full-art EX and Mega EX, full-art Supporters,
the gold Mega secrets, the shiny secrets of Ancient Origins, the gold Items, Dialga-EX 122/119 (silver), Generations'
Articuno 25 / Zapdos 29, and the black star full-art promos (g1 xyp110-126, xy8 xyp074-083, xy10 xyp103, xyp 150a / 177a /
198 / 198a / 200 / 200a). 129 prints carry a TCG Live etch map, 28 promos a Live foil map shipped as `<id>-map.webp`.

## What the real cards do

- **Full-art EX, Mega EX, Supporters** (photos: Lysandre 104, Lysandre's Trump Card 118, M Rayquaza 98; YouTube frames in
  `every-era/xy/texture-refs/f3/`): foil edge to edge, the frame and text box included; tall narrow vertical rainbow columns,
  several per card, that slide sideways with the tilt; the printed art keeps its colours; the surface is textured
  ("Textured Holofoil", Bulbapedia), TCG Live's etch map is the texture and is a contour/fingerprint field.
- **Gold secrets and gold Items** (M Charizard-EX 108, Dive Ball, Weakness Policy, Trainers' Mail photos): the same foil under gold
  ink. The rainbow shows as ONE bright band across the art and the white text box; the gold border and the lettering do not
  change hue.
- **Black star promos** (Mew XY110 photo): narrow sharp vertical rainbow bars over the background only; the Pokémon and the
  yellow border are matte (Live's promo map).
- **Dialga-EX 122/119**: silver, white line art; the foil must not wash the line art out.
Confidence: 2-3 photos per finish; none shows the micro texture (Live's maps do).

## What was built

- `.foil` (colour-dodge): vertical rainbow columns (4 spectral cycles across the card, sliding with the pointer) cut to the
  Live etch (lines full, 50% floor between) and to the card's own Live foil map (lettering matte). Every chain closes in
  `contrast(0.8)`; every layer the era sheets paint is reset first.
- `.foil::before` (etched prints): the ridges one step along the spectrum; `.glare::after`: the lamp on the ridges;
  `.glare` (overlay): the hot spot, far end clear.
- `xyf-cure` (gold Mega secrets with no Live etch, gold Items, every black star promo; module returns `cure: true`):
  the `.cure` layer paints a vertical rainbow stripe in `hard-light` (plus a fainter counter-stripe travelling the other
  way), masked to the art silhouette, the Live foil map and the scan's own luminance over a 55% floor (hard-light turns
  black ink coloured; the floor keeps near-black lettering readable). Colour-dodge cannot tint gold or white ink (a channel already near 1 stays
  there), hard-light can.
- `xyf-pale` (table `PALE` in the module, scans whose art luminance is >= 175: Wally, Shaymin-EX, Altaria-EX, Dive Ball,
  Weakness Policy, Mew xy110 ...): the dodge at half strength (it clipped pale ink to white) plus the stripe.
- `xyf-silver` (Dialga-EX 122/119): every rule of this sheet steps aside (`:not(.xyf-silver)`) except a `.cure` stripe, a
  pastel rainbow band MULTIPLIED on the silver (lightness 88%, floor about 80%); the era's multiplied-on silver recipe
  draws the rest. The dodge columns washed the line art to white, multiply cannot.
- The four "a" promos (xyp150a Yveltal-EX, 177a Karen, 198a M Camerupt-EX, 200a M Sharpedo-EX; the Premium Trainer's XY
  Collection reprints) draw smooth (the drawn etch the first pass planned was never made) and on a background-only foil map,
  never the all-white fallback (Review #1: it bleached the Pokémon and the lettering): xyp150a ships Live's xybsp 150 map
  (`assets/foil/fam/xy-full-art/xyp-xyp150a-map.webp`, `A_PRINT_MAP` in ship_live_maps.py), xyp198a / xyp200a point `--foil-map`
  at the shipped `assets/foil/maps/xyp/xyp198.webp` / `xyp200.webp` (`BORROWED_MAP`), and Karen
  with a map DRAWN from the scan (`xyp-xyp177a-map.webp`, `scripts/fam/xy-full-art/draw_karen_map.py`: HSV key of the red rose
  background, grabCut, frame and lettering zeroed; Live has no xybsp 177), so she is background-only foil like the others (+24 at 30:25).

## How to judge

`foil_probe.mjs --query "set=xy2&cards=108,104&proof=off&w=220&poses=rest,30:25,75:65,50:78" --browser webkit --scale 3`
(add `&fam=off` for the before). Promos need `site_cards.mjs --set g1 --ids g1-xyp110,...`. Look for: a vertical rainbow band
on gold and pale cards at 30:25, art tones kept (not milky), the lettering matte, Dialga's line art intact.

## What remains

- Dialga-EX is the era silver recipe plus a pastel stripe: striking only at the stripe, otherwise the era's look.
- The stripe is one wide pastel band; the real photos show a narrower, more saturated stripe.
- No macro photo of the real etch; the 4 "a" promos are smooth, the real ones are textured; Karen's map is drawn from the scan, not Live's.
- Rest state of gold prints is the scan (the stripe exists only while the card is held).

## Generations Radiant Collection full arts (2026-10-02)

RC28-RC32 (Flareon-EX, Pikachu, Gardevoir-EX, M Gardevoir-EX, Sylveon-EX) moved here from xy-generations, whose flat
grey mirror Noah found bland with no texture. Generations used the standard textured full-art holo for them
(codedyellow's Radiant Collection notes; Bleeding Cool's photo of Sylveon-EX RC32 under a lamp shows a fine grain
and the cyan-green sheen). TCG Live ships their foil map (xy9-5r, shipped by xy-generations as rc/<n>.webp, the
Pokemon matte) but no etch, so `RC_FULL_ART` in the module points each at an etch drawn from its scan by
scripts/fam/xy-full-art/draw_rc_etch.py (make_card_etch.etch_from: a fine fingerprint, not Live's XY contour lines;
it reads as the grain in the photo at phone size). Gardevoir-EX RC30 is the palest (mean luminance 173 on the
foil, under the PALE line of 175) and the quietest. A tool for Live-style XY contour etches was started and parked
(distance-transform contours read as a maze, oriented noise as a fingerprint).

## Lit, the columns overlay and the ridges gleam (2026-11-29)

**What was wrong.** After #544 (the ink mask) the lead's review still saw nine cards go to a milky pastel wash under the
light: Wally (whole card pale mint, a hard rainbow stripe down the middle, face and text flat), Machamp-EX 90/98 (grey body
bleached near white, orange background pale yellow), Tyranitar-EX 91/98 (body bleached), Professor Birch's Observations,
Maxie's Hidden Ball Trick, Battle Reporter, AZ, and the g1 promos Mewtwo-EX XY125 / Mew-EX XY126 (also on the shared hatch
tile). holo_check: "art hazed, darks lifted 14-21 L*".

**Cause.** The lit `.foil` group was a colour-dodge (`b / (1 - s)`): it adds light in proportion to the ink under it, so
mid-tone ink gains the most L*. The ink mask (scan luminance + 30%) protected black ink but gave mid and pale ink the
full dodge, and the lamp pool under the columns never fell below 46%, so the lift ran edge to edge. Bisected on Machamp-EX
at 35:35 (`site_cards.mjs --css`, one layer hidden at a time): `.foil` 9 of 17.5 L* (the dodged columns 7 of it), the
shared `.shine` (spectrum on the etch, `--shine-line: 1` lit since #544) 3, `.glare` 3, `.glare::after` 1.5.
It is not a pale-card fault: the baseline measured darks lifted over 9 L* on 104 of the 152 faces; the nine are just where
it shows most. No scan metric separates them (darkest-quartile lightness, mid-tone share and a simulated dodge lift rank
them anywhere from 1st to 120th, Tyranitar's p25 is 25 L*), so a generated "pale" class was not the fix; the blend was.

**Recipe now (every Live-etched face lit, and the two drawn-etch promos; rest unchanged).**
- `.foil` lit is an **overlay** group (masks as before: art x foil map x (luminance + 30%)). `::before` draws the columns
  (hues around mid grey, saturate 1.7) on the etch only, under a veil that closes to 50% grey away from the pointer
  (overlay's identity, so it is neutral, not dark); `::after` the second spectrum at 0.35. The group's own ground is 12%
  grey (`--xyf-ov-ground`), which in overlay deepens the ink a little between the ridges: the texture reads without
  lifting anything (at 22% Giratina-EX 93/98 and Yveltal-EX 144/146 lost 15% of their lit texture; 12% keeps every
  face at 0.89 or better and shows no dark grain on Umbreon, Giratina, Yveltal). The
  group ends in `blur(0.28px)` (`--xyf-soft`): unblurred, Live's 1-2 px lines in overlay read as grain (holo_check
  `speck` over 0.45 on 16 faces); Chromium ignores a blur under about 0.25 px, so smaller values do nothing.
- `.cure` (module class `xyf-gleam`, `cure: true`) is the light: a colour-dodge of a white pool at the pointer ending in
  black by 58%, on the etch squared, through the same ink mask. The ridges catch the lamp; the rest of the face keeps its
  ink. The pale etched faces lose the hard-light stripe this way (Wally's band); gold Items and Dialga keep theirs.
- `--shine-line: 0` lit (the family draws its own colour on the ridges; the shared spectrum doubled it and carried the
  pastel cast).
- g1-xyp125 / g1-xyp126 carry their own drawn etch (`make_card_etch.py --set g1 --cards xyp125,xyp126 --ship
  --write-data`; the module reads `card.etchMap` when `etchDrawn`) and take this recipe; at rest they stay the smooth
  promo (the etched rest mask skips `xyf-promo`). The other 26 black star promos are still on the hatch tile (not in this
  round's scope).

**Numbers** (holo_check, Chromium, 220 px x 3, all 152 faces, against origin/master): shine_gate "0 of 152 cards lost
shine"; mean lit haze 10.7 -> 5.0 L*; faces over the 9 L* floor 104 -> 15 (all of them faces this recipe does not touch:
the hatch-tile promos, RC29, RC32, or near the line: Korrina 12.2, Dragonite-EX 108/111 9.9, Misty's Determination 9.6,
Florges-EX 9.1); the nine 16-17 L* -> 0.5-8.2; lit shine median 1.00 (lowest Latios-EX 101/108 0.86, Charizard-EX 100/106
0.87), lit texture median 1.05 (lowest Giratina-EX 0.89); speck over 0.45 on 0 faces (5 on master); rest identical on
every face; 37 faces (RC28-32, the smooth promos, gold Items, Dialga) unchanged.

**Still open.** The columns are now saturated and edge to edge on the pale Supporters (Brock's Grit, Misty's
Determination, Pokémon Fan Club, Pokémon Ranger, AZ, Skyla): bold, the faces take the rainbow; judge beside a photo.
Maxie's Hidden Ball Trick, Teammates, Machamp-EX and Gyarados-EX 114/122 still go light at the lamp (the gleam pool),
much less than before. The other 26 black star promos are on the hatch tile (need `make_card_etch.py` like XY125/126).

**Second pass (same day, lead's review: the columns were more saturated than master).** Columns at 8 hue cycles per
card instead of 4 (`--xyf-ov-cols: 800%`), hues through `--xyf-ov-s` / `--xyf-ov-l` (88% / 57%, group saturate 1.5),
ground 8%, and the ridge gleam (`.cure`) in soft-light (`--xyf-gleam-blend`) with a brighter pool. Whole family: 0 of 152
lost shine, mean lit haze 10.7 -> 2.7 (11 faces over 9 L*, all untouched hatch-tile promos and RC29/RC32), lit texture
median 1.06. The rainbow is NOT back to master's level: the colour the light paints on (mean Lab ab shift lit vs plain)
is about 1.05x master's median on the typical faces, and it is spread in columns where master's was a warm cast.
Every variant that brought the colour down to master's level or below (pastel hues, a broad one-hue cast, grey light
bands, narrower pool) failed the shine gate on 7-14 of a 14-card sample (holo_check's shine is mean dE: with the lift
gone, colour is most of what is left). Deciding whether to accept lower lit shine for a calmer rainbow is the lead's call.

**Third pass (lead's checker: dark cards darker / blue-tinted under the light).** Cause found: in the lit overlay group
the 8% ground and the columns' low channels darken mid and light ink (overlay with a source under 50% grey multiplies),
and dark ink takes it through the 30% ink floor; the soft-light ridge gleam ended in black, which darkens every ridge
away from the lamp (the vignette on the edges). Measured on the full run: the lit face averages 0.7 L* below the plain
scan (master +9.9, all wash), the darkest quartile is still lifted on every face. A luminance-gated version (overlay
group on scan luminance only, a colour-dodge of the columns on `.glare` through 1 - luminance, gleam ending at 50%
grey) cleared the blue tint and the darkening, but failed the shine gate on 9-18 of a 20-card sample (texture and
shine came from that darkening) or brought the haze back (dark-ink dodge = darks lifted). Its CSS is not committed.
Committed: drawn-etch faces (`has-etch-drawn`, the g1 promos) take half the ridge gleam (`--xyf-gleam: 0.5`).

**Fourth pass (lead: dark art keeps master; a card under a lamp is never darker than at rest).** Split by a class
generated from the scans, never typed: `make_tone_classes.py` (scripts/fam/xy-full-art/) measures each Live-etched,
non-promo face's plain scan, mean CIE L* inside the border (x 5-95%, y 4-96%), and writes the faces under 47.0 to
js/fam/xy-full-art-tone.js (`DARK`, 15 of 113). The module gives them `xyf-dark` and no gleam; the sheet copies
master's lit rules for them rule for rule. They render byte-identical to origin/master (holo_check crops, plain, rest
and lit: max difference 0). The line sits in the widest gap below Tyranitar-EX 91/98 (48.7), the darkest of the nine
master washed out: last dark face Yveltal-EX 120/122 at 46.4, first light face Espeon-EX 117/122 at 47.6.
No scan measure tried (mean L*, p25, p50, share under 30/40/50 L*, share over 75 L*, chroma, mid-tone saturation, or a
two-measure line) separates the dark cards the lead named from the nine: Venusaur-EX 141/146 (57.0), Sceptile-EX 84/98
(61.9), Kyogre-EX 148/160 (59.6), M Mewtwo-EX 159/162 (53.3) and Groudon-EX 150/160 (51.9) are lighter than Tyranitar
and Maxie's Hidden Ball Trick (54.9), and Venusaur and Sceptile had master haze 15 (as washed as the nine). They stay on
the new recipe. On that side the ridge gleam's tail now ends at 66% grey instead of black (soft-light's identity is
50%): 100 of 137 faces measured darker lit than plain before, 4 after (all under 0.2 L*); a tail at 50% or 38% lost the
texture gate on 4 of 20, at 66% the ridges away from the lamp catch a little light and the texture holds.
Whole family: shine_gate 0 of 152, mean lit haze 10.7 -> 5.7, the nine 4.2-7.1 (promos 0.4 / 2.6).
