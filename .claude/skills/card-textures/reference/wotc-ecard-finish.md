# Wizards of the Coast: the e-Card finishes (holo, reverse, Crystal)

Sheet: `css/holo/wotc-ecard.css`. Hook: `wotcMap()` in `js/wotc-foil.js` asks `ecardMap(card)` in
`js/wotc-ecard-maps.js` first. Photos and the claim list (2+ sources each): `/mnt/project-files/every-era/wotc/texture-refs/j2/SOURCES.txt`.
Contact sheets (photo | Chromium | WebKit, phone size, three tilts): `/mnt/project-files/every-era/wotc/finish-sheets/j2/`.

## What the photos show
- **e-Card holo** (Expedition, Aquapolis, Skyridge Rare Holo): cosmos, but only in the ART WINDOW. A scatter of small
  snowflake, plus and square clusters and single dots, each lit in one colour (cyan, blue, white, pink, orange), thick over dark sky and thin over
  pale ink. Frame, name bar, text box and the e-reader strip are flat print. The DP dot-matrix tile is NOT this: the e-Card cosmos has its own
  tile, `assets/foil/wotc-ecard/cosmos-v1.webp`.
- **e-Card reverse** (`wotc-rev-ecard`, class `wotc-rev wotc-rev-ecard`): one smooth mirror over everything except the art window and the
  bottom strip. It throws broad smooth bands (violet, blue, cyan, green, yellow, orange) that slide sideways. Ink stays dark, the picture stays
  matte. No pattern in the mirror.
- **Crystal** (`wotc-crystal`, ecard2 148-150, ecard3 145-150): the mirror on the body AND cosmos in the art-window BACKGROUND only. The Pokemon
  figure stays clear, which is the whole look.

## Masks (no TCG Live maps in this era; all drawn from the scans)
- `scripts/make_wotc_ecard_masks.py`: flood-fills the art window from the mean image of each layout (Pokemon, Trainer, Energy), walled by
  gradient edges, Pokemon rows above 0.1145H cut (the name bar leaks otherwise). Writes `win-*-v1.webp` and `body-*-v1.webp` (body = not window,
  dilated 1px, nothing below 0.925H where the strip is). The std-based threshold leaked into the text box; the mean-image gradient fill does not.
- `scripts/make_wotc_ecard_holo_maps.py` (rv-j2): per Rare Holo, `holo-<set>-<n>-v1.webp` (96 files): window x the scan's smoothed sparkle
  density with a 0.22 floor, so the added cosmos stays in the sky and the ground and the Pokemon's dark body stays clean (see the review).
  `ecardMap()` returns it for every `Rare Holo`; the shared `win-pokemon-v1` is now only the Crystal's base and the window the holo maps start from.
- `scripts/make_wotc_crystal_masks.py`: per card, window x a smoothed density of the scan's baked sparkle (white top-hat > 38, gaussian sigma 11).
  This is what keeps the Pokemon clear: the real print leaves it out of the cosmos.
- `scripts/make_wotc_ecard_cosmos.py`: seeded tileable 768px tile: 150 fused flakes, 620 singles, 110 dashes.

## Recipe notes
- Holo: `.foil` is a screen pointer pool plus colour wash cut to the window map; `::before` is the cosmos tile lit in the spectrum
  (multiply, brightness 1.25, saturate 1.2); `::after` is a white second pass at another scale gated by a moving band. No colour-dodge, so no
  closing `contrast(0.8)` is needed.
- Reverse and Crystal body: pointer ellipse, narrow band gradient (330% wide, moves x2.2), broad hue gradient (210% wide, moves x1.6), overlay,
  masked to `--art` intersect `--wotc-body` (Trainer and Energy override `--wotc-body`).
- Crystal cosmos lives on `.glare` (screen, masked to tile x per-card map x art); the engine hides the glare at rest, the scan's baked sparkle
  carries the rest state.

## Lessons
- A tile built with `r*SS` applied twice made dots four times too big; check dot radius at 1x before shipping.
- A regular grid of dots reads as a grating. Fuse dots into flakes, jitter, vary size.
- Do not draw a mask from the scan's std image: text-box texture leaks in.
- Chromium and WebKit agreed on every sheet; set `PLAYWRIGHT_BROWSERS_PATH` inline for WebKit only.

## Not settled
- Crystal body mirror rests on one tilt clip plus the scans; no continuous video (YouTube download blocked, thumbnails only).
- Reverse rest opacity (0.5) is untested against a photo at rest; no photo of a Trainer or Energy e-Card reverse exists in the refs.
- Skyridge Crystals also exist as reverse prints; not modelled separately.
- The strip is matte per the brief, but the real holo's slots and e logo do sparkle.

## Review (rv-j2, fresh-context, 2026-10-01)
Checked: renders of Expedition (Charizard 6, Butterfree 5, Mewtwo 20, Gengar 13, reverses of Wartortle 92 / Dugtrio 44 / Bill's
Maintenance 137), Aquapolis (Houndoom H11, Umbreon H29, Exeggutor H10, Suicune H25, the Special Energy reverses 144-147) and Skyridge
(Gengar H9, Umbreon H30, Raichu H25, Alakazam H1, Crystals Ho-oh 149, Charizard 146, Celebi 145, Kabutops 150), each in Chromium and
WebKit at 220 px x 3 and poses rest, 30:25, -30:-20, 50:78, beside the Pokemon Holo clips and the Collexy reverse scans; foil-minus-bare
per zone (the window gains +8 at rest, +37 at 30:25, +10 at the other two; frame, name bar, text box and strip gain exactly 0 on a holo);
`foil_coverage.mjs ecard1 ecard2 ecard3` clean, `sweep_finishes.py` for the three sets with no dark dots, the app at iPhone 13 size
(a pack of each set ripped in Chromium and WebKit, reveal grid and inspector at three tilts), the settings (strong, subtle, no-shine,
Classic, no-tilt, reduced motion) on a reverse in the inspector, two no-map cards (Scan-Tastic promos 51 / 52, a plain Rare), no colour-dodge
anywhere in the sheet (so no WebKit dodge blotch on dark ink: Gengar, Umbreon, Houndoom looked clean).
Found: (1) the shared window mask let the added cosmos flakes sit over the Pokemon: screened onto Gengar's near-black belly, Mewtwo's legs
and Umbreon's body they read as white blocks stuck on the drawing, where the clips show the dots in the sky and the ground and the Pokemon
nearly clear (Mewtwo 20, Butterfree 5, Nidoking H18, Blastoise 4). Fixed with per-card maps (above); the Crystal note's "Pokemon clear" is
therefore true of every e-Card holo, only more so for the Crystal. (2) The Special Energy and Trainer reverse masks are right (foil stops at
the art and the strip). A Basic Energy would not fit `body-energy` (its art runs to 0.92 H, the mask's window stops at 0.65) but the
e-Card sets deal no basic Energy reverse (reverseRarities excludes "Energy"), so nothing reaches it; draw a basic-Energy layout before
adding one.
Not done: the poke-holo.simey.me comparison (its host fails Chromium's certificate check through the proxy; not verified whether the demo carries e-Card
cards); the Crystal reverse prints (Skyridge Crystals as reverse) are not modelled; the reverse of an Expedition Rare Holo draws the
holo scan, so its window keeps the printed cosmos (one scan per number). Classic mode paints the old engine's grey marble reverse over the
text box of an e-Card reverse (css/app.css, outside this family).

## Holo retouch round (2026-12-01): one generated e-Card holo for ecard1 / ecard2 / ecard3

Why: Noah, on Skyridge Magneton H18: "doubled Pokemon and blotchy sparkle", never fixed. The cause was the whole look, not one card.
The three sets ran three recipes on one foil: Expedition screened a spectrum and a silver floor over the whole window (a milky cyan
wash, uniform white speckle); Aquapolis / Skyridge colour-dodged a flare that blew pale windows white (Magneton H16, Lanturn H15),
did nothing on black ones (Alakazam H1, Zapdos H32) and made H18's PRINTED ghost Magnemites (the plain Magneton 19 print shows them;
refs in /mnt/project-files/holo-retouch-1201/wotc-ecard/refs/) pop as a second Pokemon. The H18 scan is not a lit-foil photo:
measured against its twin (dl 26, fine-detail ratio near the set median) its magenta / green is ink over foil.
Now: `scripts/fam/wotc-ecard-holo/make_ecard_holo.py` draws per card `area` (foil, Pokemon out, falling off over pale ink) and
`dots` (the scan's own elements + a seeded sprinkle where it shows none, faded out over black ink) as new -v1 files, measures each
scan (ground lightness, white share, dl, baked) into `js/fam/wotc-ecard-tune.js`, and writes ONE recipe (`recipe.css.tmpl`) into
the three family sheets between GENERATED markers. Recipe: a colour-dodge lamp pool (grey x pale tint) over a black group, the
elements lit in a 7-hue ramp (about 1.2 spectra per full tilt) masked by `dots` and a wide pool, a screened band, a screened silver
core and the screened elements on `.glare`; rest = the elements faintly over a 24% grey. The art keeps its colours, darks stay dark
away from the lamp, the Pokemon stays matte. Re-run the script (not hand edits) to change any of it; bump ASSET suffix to -v2 if
the maps change after they ship. Known weak cuts (Expedition): Golem 14 (the dark shell partly foil), Weezing 32 (part of the
Koffing), Tyranitar 29 / Rapidash 26 edges. Aquapolis Magneton H16 gains little when lit (pale window, little foil: correct).
No better scans exist (pokemontcg.io = scrydex = TCGplayer = pkmncards, one 600 x 825 scan per card).
Shine gate (holo_check on origin/master vs this, 96 cards): 47 flagged, every one on the sheet with its reason
(/mnt/project-files/holo-retouch-1201/wotc-ecard/shine-gate-*.jpg): all 32 Expedition (the wash; median darks lifted 24 -> 9 L*),
10 Aquapolis and 5 Skyridge (mostly lit texture -15..-30%: the old flare blew the scan's grain white, "glitter over the art"
0.33 -> 0.19). The lamp pool size is the knob: a 70% x 50% pool passed texture but lifted dark skies 3-7 L* over the old
flare; 52% x 37% kept darks but read flat when lit; 60% x 43% with the elements twinkling at 40-50% outside the pool is
the balance shipped. Still lifted more than before when lit: Aquapolis Vileplume H31 (18 -> 23 L*), Togetic H27, Skyridge
Gengar H9 (+2-5). Crystals (wotc-crystal) still run the old full-window dodge (Crobat 147 blows white when lit, Celebi 145
saturates): same cause, not rebuilt this round.

### Round 2 (2026-12-02, the conductor's notes on round 1)

- Thumb low was dead (pointer 50:78 sits on the text box, every pool fell off before the window). Every pool and ellipse is
  now centred on the pointer CLAMPED into the art window (`clamp(14%, x, 90%) clamp(16%, y, 44%)`, inlined in each
  gradient: a custom property would freeze the value where it is declared), at a fixed size (the Gold Star pattern).
- Dark windows read quiet when lit (Skyridge Alakazam H1, Rhydon H27). A dodge cannot lift black ink, so instead of a
  wider pool the elements nearest the lamp flash (`.glare::before`: the ramp screened over grey, dots x a tight pool,
  `--ec-pop`, full on a dark ground). The seeded sprinkle is no longer faded out over black ink (DARK_FLOOR 0.8), so a
  black sky has elements to flash. A paler ground gets a whiter flash (`--ec-flash`) and keeps more of its far elements
  (`--ec-far`); the lit layers keep most gain on photo-like scans (PHOTO_LIT). Rhydon H27's rocks were matte in the
  shipped map but carry the holo's own dots (holo less twin: 0.022 against the sky's 0.095): kept-ink foil
  (`window_hints.json`, SAM cut of Rhydon, KEPT_ALPHA 0.85).
- Haze: the p25 rule (a dodge lifts dark-but-not-black ink most) cuts grey and silver by the ground's p25 over 0.15,
  in full where the mid share is over 0.65 (Vileplume H31 25 -> 22 L*, Togetic H27 19 -> 18, Gengar H9 26 -> 22: all now
  below master) and at 30% elsewhere up to lg 0.44 (Moltres H20, Dewgong H6, Electrode H7, Magneton H19 within 2 L*).
- Expedition cuts: Golem 14, Weezing 32, Tyranitar 29, Rapidash 26 get a SAM2 figure cut (sam2_hiera_small ONNX,
  `--sam`) prompted by points in `expedition_hints.json`; the Pokemon is matte (default when no photo decides).
- Sharpness: `scan_sharpness.py` measures every scan (text-box edges, art Laplacian / spectrum, and the content-free
  twin ratio: the holo's gradient over its matte Pokemon against its registered plain twin). Skyridge Magneton H18 is
  NOT soft (twin ratio 1.16 x the set median, text 1.05): its softness is the airbrushed painting (the plain Magneton 19
  print is softer still), H19 is line art. Mild soft outliers (twin ratio 0.69-0.79): Aquapolis H11, H10, Skyridge H29,
  H4, H2, H28, Expedition 2. No sharp real-card photo was found for any of them (eBay pages answer 403 here; price
  guides and shops serve the same catalogue scan), so no art window was rebuilt.
- Shine gate after round 2: Aquapolis 3 of 32 (Hypno H12, Lanturn H15, Magneton H16: the pale white-outs), Skyridge 0,
  Expedition 32 of 32 (the old whole-window wash, as in round 1).
- Crystals (wotc-crystal, 9 cards) run the same recipe since round 2: `make_ecard_holo.py --sets crystal` on the family's
  reviewed foil / fleck maps (the flecks already carry their halo: no second glow; no plain twin: dl and baked at
  neutral values; a density guard, DENS_REF, would dim elements denser than any of the 96). Sources for "the Crystal holo
  is the ordinary e-Card cosmos foil": SOURCES.txt claim 6 (Golem 148 holo beside its reverse, Nidoking 150 and Lugia 149
  PSA photos). Gate vs master: lit texture up on all 9 (1.6-2.3 -> 1.9-2.9); rest shine down on all 9 (the old recipe's
  constant resting sheen, rest haze 3-10 -> 1-2 L*), lit shine down on 8 (Lugia, Celebi, Crobat, Kabutops, Golem,
  Charizard, Nidoking, Ho-Oh: the old full-window dodge); darks lifted more when lit on the dark-sky cards (Lugia 15 -> 25,
  Celebi 5 -> 14, Kingdra 12 -> 17, Nidoking 4 -> 9, Kabutops 8 -> 12 L*: the lamp's silver pool, as on the other e-Card
  holos), less on Charizard and Ho-Oh.
