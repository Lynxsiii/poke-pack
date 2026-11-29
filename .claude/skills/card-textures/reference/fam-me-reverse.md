<!-- Family note for the holo family me-reverse (overnight holo round, 2026-11-29). Photos: /mnt/project-files/holo-round-1129/refs/revme/. -->
# me-reverse: the Mega Evolution era reverse holos

## Step 1 (commit 3f1e042e2): the Japanese faces get the English mirror
- **Bug:** the Japanese reverse faces of the era (jme1l, jme1s, jme2, jme3, 260 faces) had no finish. reverseFinish() in
  js/foil-maps.js tests the set with `^me\d`, so `jme…` fell through to rarities.css's cosmos reverse tile: white cracked
  blotches over the body under light.
- **Fix:** js/fam/me-reverse.js claims those faces (same conditions as reverseFinish(): no foilAs, no pattern, no reverse
  map, no reverse kind other than cosmos, no finish already) and adds `rev-mirror`. They then draw exactly like the
  English faces on master (css/holo/sv-reverse.css). There is no sheet of its own and the classifier is not edited.
- **English faces:** unchanged. Their class lists are identical to master's, and pixel diffs against master are at the
  level of master against itself.
- **Gate:** see the round report. Lit shine and rest shine rise, art haze is unchanged. Lit texture falls on every face
  because the cosmos crackle is gone (the blotches).

## Step 2: master's mirror, its faults fixed (css/holo/fam/me-reverse.css)
Every English and Japanese plain ME reverse except Stadiums gets `fam-me-reverse`. Some Stadiums print sideways across
the whole card (Legendary Pyroduct, me6-94), which no layout mask fits, so every Stadium keeps the plain mirror (step 3
gives the upright ones the family).

- **At rest:** nothing changes. Master's dodge at 0.4 stays, and rest shine is identical to master.
- **Lit, master's dodge stays as the base.** Only its faults are changed:
  - (a) **White-out:** `.cure` paints the scan back over the dodge. It is gated by the scan's own luminance twice:
    `.cure` (mask L) holds `::before` (the scan, mask L), so the result is L squared. Near-white ink gets the print back
    and dark or coloured ink keeps its lift. Each luminance mask is the only layer on its element (the WebKit rule from
    me-gold.css). The inverse gate cannot be a mask, so this restore layer is how it is done.
  - (b) **Falloff:** the dodge falls off to 45% (master: 30%).
  - (c)+(d) **Glare:** an overlay pastel band (peach, lavender, blue, gold, with no green or cyan, so yellow never goes
    lime) plus a white core. It is masked to the foil (card minus window), so the art window is matte; master's glare
    lit the art.
  - **White and silver frames** (`mer-silver`: Trainers, Energy, Colorless, Metal): the band is multiplied in, because
    overlay light cannot show on white. `mer-metal` gets a deeper band.
  - **Grain:** bright grains screened into the dodge round the lamp (grain-v2.webp as a luminance mask on `.foil::before`).
- **Lab artifact:** holo_check's lab has no owner-window logic, so on the owner-portrait cards (Team Rocket's, Erika's
  and others, about 119 faces) it paints the foil and band over the art. The real site uses `foil-owner` and keeps the
  art matte (checked with site_cards on me2pt5-100 and me2pt5-1).
- **Baseline noise:** holo_check's rest value depends on which cards share a render page (me3-86: 3.15 in the batched
  baseline, 0.35 rendered alone on master). Gate against a baseline rendered with the same card list.

## Step 3: coloured bodies, upright Stadiums, the outer border
A separate commit on top of step 2, so it can be dropped on its own.
- **Coloured bodies** (every face that is not `mer-silver`): master's grey dodge lifts every channel, so a gold body
  (255, 202, 75) clips green and turns lemon, and the white core finished the job. Now:
  - `.cure` multiplies the scan back in (ink over a mirror: ink times light), gated by the scan's luminance (`.cure`
    alpha mask = card less the window, `::before` luminance mask = the scan), at `--mer-ink` 0.5, or 0.75 on Grass and
    Lightning bodies (`mer-bright`: lime and yellow, the first to clip; Fighting gold at 0.75 fails the gate). Bright ink, which the
    dodge clips, gets the most back; dark ink keeps its lift; white stays white.
  - The dodge pool is wider (90% at 40%, 72% at the far corner) to keep the gate's lit shine.
  - The glare is the band alone (`--mer-band-ink`, overlay), no white core.
  - Limits: the gate scores a whole-body change in CIE76, and a hue-true gold scores about 60% of the lemon (15 against
    25 per pixel). At `--mer-ink` 0.9 the bodies were clearly gold, orange and pink (the `t4` renders) but lost 20-40%
    lit shine. 0.5 is the strongest that passes. On a body already at red 255 and green 200 an overlay band can only
    move blue, so the band barely shows on gold and yellow; it shows on blue, pink and orange.
- **Stadiums:** an upright Stadium is a Trainer frame and now gets the family (`mer-silver`). The sideways ones keep the
  plain mirror. They are measured from the scans by `scripts/fam/me-reverse/stadium_layout.py` (the text-box band is
  pale paper upright and picture sideways), which prints the `SIDEWAYS` set in js/fam/me-reverse.js.
- **Outer border:** the glare is masked to the card inside the silver outer border too (`--mer-inner`, 22 px in on
  630 x 880, as TCG Live's maps). On Tinkaton (me1-98) and Tinkatuff (me1-97) the lavender part of the metal band had
  run over the border at the top right. The band on the name bar is the foil and stays.

## v1 (dropped): a new look for every ME reverse
Everything below describes commit e04b993b8's recipe, which the lead refused: the English cards read as a darker grey
metal and LESS holo than master. Its generators and masks (scripts/fam/me-reverse/, assets/foil/fam/me-reverse/) are
still in the tree; the sheet was removed.

v1 status: a candidate that failed. It did not pass the shine gate (see "Gate"). The lead and Noah decide; dropping the
commit that adds it brings back master's look.

## Scope
- me1-me6 and me2pt5: 706 reverse faces, which the era marks `rev-mirror` (sv-reverse.css).
- jme1l, jme1s, jme2, jme3: about 260 reverse faces with no finish, which fell to rarities.css's cosmos tile.
- Not claimed:
  - me55 (30th Celebration). The real set prints no reverses, and canPullReverse() in js/engine.js never deals them.
  - Trick or Trade and the POP Series. Noah chose "ship neither" on 2026-11-28. The id pattern
    `^(me\d(pt5)?|jme\d[a-z]?)-` cannot match them.
  - A promo's `foilAs`, a face with a reverse map, a pattern or a reverse kind of its own, and basic Energy.

## The real card
Photos: Ralts, Hitmonchan and Nacli in refs/revme, sources in SOURCES.txt.
- A plain mirror with no pattern, over the frame, the name bar and the text box.
- Not foil: the art window, the silver outer border, the cost dots and the Trainer header. TCG Live's reverse maps show
  this, as a flat 1.0 on the frame, about 0.9 on the text box and black (~33/255) elsewhere.
- Away from the lamp the foil reads as a darker, cooler metal than paper.
- At the lamp there is one bright pool with a fine grain and a soft pastel shift; the ink keeps its own hue.

## What master does wrong
- The English faces get sv-reverse.css's colour dodge of a flat 72% grey over the whole body, with no falloff.
  - A pale text box blows out to flat white.
  - Coloured bodies take an even wash: orange goes lemon, teal goes pale.
  - The glare is masked to the art window, so the lamp lifts the matte picture.
- The Japanese faces wear the cosmos tile: white cracked blotches.

## Recipe
Files:
- js/fam/me-reverse.js and css/holo/fam/me-reverse.css
- Masks and grain from scripts/fam/me-reverse/make_masks.py and make_grain.py

Assets in assets/foil/fam/me-reverse/:
- `<layout>-v1.webp`: the median of up to 9 Live maps per layout (basic, stage, trainer, stadium, energy). The floor
  is rescaled, and holes under 500 px (ghost cost dots) are filled.
- `<layout>-gloss-v1.webp`: the same, plus the art window at 0.3. This is the varnish: the window answers the lamp
  faintly, the silver outer border does not.
- `grain-v1.webp`: band-passed noise.

The layers:
1. `.foil`, multiply, every pose. At rest a flat grey (hsl 218 14% 90%). Lit, a cool grey metal (58%, or 54% on silver
   frames) that opens in a 75% x 60% ellipse round the pointer onto a pastel spectrum. Masked to the foil.
2. `.glare`, overlay, lit only. A pool from white to 50% grey (overlay's neutral) in the same ellipse, plus a soft
   streak. Masked by the gloss.
3. `.cure`, colour dodge, lit only. A hot spot times the spectrum, with brightness(0.92). Masked by the foil and the grain.

`mer-silver` (Colorless, Metal, every Trainer and Special Energy) gets a deeper floor and a more saturated spectrum.

## Gate (holo_check at 35:35 against master)
Mean CIE76 dE over the whole card, lit against plain. Quick sample of 10:

| card | master | new |
| --- | --- | --- |
| Spearow | 10.0 | 12.3 |
| Charmander (JP) | 16.5 | 13.5 |
| Vulpix | 19.7 | 14.2 |
| Abra | 18.3 | 12.2 |
| Mantine | 17.6 | 10.0 |
| Crawdaunt | 12.6 | 6.3 |
| Gastly | 12.5 | 8.2 |
| Diglett | 23.4 | 13.2 |
| Acerola | 11.1 | 8.6 |
| Growing Grass Energy | 8.4 | 6.3 |

- Rest shine on the art box falls from about 0.5 to 0 on every card. That 0.5 was master's foil spilling onto the matte
  picture.
- Texture added rises from about 2.5 to 4-10.
- Art haze falls below master's.

Why the gate fails: master scores by changing the WHOLE body (the wash). A pool with darker metal round it changes less
of the card, even when it reads as more metallic. Things tried that did not close the gap without bringing the wash
back:
- A wider overlay pool. This brings back the lemon or white wash, and lifts the art window (art haze up to 18).
- A deeper metal.
- A window gloss of 0.5 (art haze 16).
- A hotter dodge core.

Dark-ink bodies (Gastly and Crawdaunt's teal, Mantine's blue) are weaker than master's lift. They are not only a wash
removed.

## Ideas for a next pass
- Light dark ink harder in its own hue, without whitening pale ink: a per-layout lift keyed to the scan's own
  luminance, generated from the scan.
- A reverse-specific shine metric limited to the foil area, so a pool is not scored against a whole-body wash.

## The 34-card sample (2026-11-29)
- shine_gate: "29 of 34 cards lost shine". Lit shine is at 49-83% of master on 28 cards; 6 cards are at or above master
  (the JP Trainers and Energy, Spearow, Jigglypuff).
- By eye, about 26 of 34 are clearly holo, with no white-out and no blotches.
- Not right:
  - Gastly (me2-54) is weak.
  - Yellow bodies go lime under light: Magnemite me1-45, Nosepass me3-37, Goomy me4-66, Dratini me2pt5-150,
    Diglett me2pt5-100 and Electabuzz me6-30. The spectrum's green band is multiplied into yellow ink.
  - Legendary Pyroduct (me6-94) is a sideways full-art Stadium. The stadium mask does not fit it, so it has almost no foil.
