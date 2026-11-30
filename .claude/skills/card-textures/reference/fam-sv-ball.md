# Holo family sv-ball: the Poké Ball and Master Ball mirror sheets

Module `js/fam/sv-ball.js`, sheet `css/holo/fam/sv-ball.css`, assets `assets/foil/fam/sv-ball/`, generators
`scripts/fam/sv-ball/make_ball_tiles.py` (the two sheets) and `make_ball_maps.py` (a zone map per card). Built
2026-11-30 after Noah asked for "all the masterball and pokeball patterns to be sorted out properly".

## Which sets print ball mirrors (TCG Live export, 2026-11-30)
| Set | Print | Finish | Family |
|---|---|---|---|
| sv8pt5 Prismatic Evolutions | 100 Poké Ball, 67 Master Ball | one big ball on a shard mosaic (Etched RAINBOW) | sv-prismatic |
| jsv8a Terastal Festival ex | 131 + 114 | the same (photo: Umbreon 092/187) | sv-prismatic (`svpr-jp`, own maps) |
| zsv10pt5 / rsv10pt5 Black Bolt, White Flare | reverses, SVPokeBall / SVMasterBall | the ball sheet | sv-ball |
| jsv11b / jsv11w | 79-80 + 72 each | the ball sheet | sv-ball |
| jsv2a Pokémon Card 151 | 150 + 150 | the ball sheet | sv-ball |
No other set has them: English 151, Journey Together, Destined Rivals and every Mega set print none (their Trainer
reverses carry small Poké Balls in the cobblestone, which is sv-reverse / me-reverse).

## The sheet (photos in /mnt/project-files/ball-patterns/refs/, SOURCES.txt there)
- Square lattice, large ball 19% of the card's width, small 11.5%, alternating like a chessboard; columns 21.5% of
  the width apart, rows 14.4% of the height. Where it sits differs card to card (cut from a big sheet).
- Each ball is a stencil: dome, a band either side of the equator, a ring button, a crescent bowl. Master Ball: two
  ears and an M cut into the dome. The Master Ball sheet has Poké Balls mixed in (a whole row on Psyduck, one ball on
  Gyarados and Haunter).
- The sheet runs under the whole face: full on the body and name bar, on the border, ghosts over the picture.
- Flat light: balls paler than the ink. Lamp: each row one strong colour, blue to red down the card, with grain.

## Recipe
- `.foil` hard-light: ground = mid grey veil tile with the balls cut out, colour underneath (pale wash at rest, two
  spectra on a 300% tall layer lit, a grey pool closing over it away from the lamp). Only the balls paint.
- `.foil::before` a white pool on the balls nearest the lamp, `::after` a narrow band crossing them; both masked by
  the ball tile at the same size and place as the veil.
- Mask = scan alpha ∩ `--svb-map` (body 1, border 0.55, picture 0.14, black ink 0).
- `--svb-x/--svb-y` from a hash of the card number: a static offset, so no tile edge moves with the tilt.

## Checks (2026-11-30)
`foil_coverage.mjs` over the seven sets: clean. `rainbow_speed.py`: clean. Shine gate vs master: see the PR.

## Pitfalls met
- 151's Rare mirrors carried the holo Rare's `foilMap` in data although build_jp_set.py drops it: stale data, removed.
- English Master Ball reverses exist only as a pulled `reverseKind`; the census and holo_check draw the set's default
  (Poké Ball). Render them with `site_cards.mjs --ids <id>@masterball`.
- A hard-light colour lighter than about L 60% washes a light body to white: keep the lit spectrum near L 50-58%.
- Not done: no flat photo of an English Black Bolt ball print could be fetched; English is drawn as the Japanese sheet.

## Darkness types (2026-11-30, from the card-by-card review)

Three reviewers flagged every dark teal card: balls painted over the white name and attack lettering and the red
Ability name, a grey stencil at rest, and every lit row reading blue. Fixes, both by family:
- `make_ball_maps.py` `white_ink()`: where the body is dark (median luminance under 0.36) white lettering and the red
  Ability name are knocked out like black ink (49 maps).
- `svb-dark` (set in js/fam/sv-ball.js from `types`): a lit spectrum above mid grey, so hard light screens it onto the
  teal, and a resting wash just over mid grey. Much lighter than this and the shine gate's lit score drops below
  master's; `--svb-strength: 1.08` makes up the rest.
The shine gate's remaining flags are the 50 Japanese 151 Rare faces, which lose the holo wash their stale `foilMap`
put over the art; the real mirror has no holo picture.
