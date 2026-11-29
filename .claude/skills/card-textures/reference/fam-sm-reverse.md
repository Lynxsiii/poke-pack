# Holo family sm-reverse: Sun & Moon reverses on a pale body

Module `js/fam/sm-reverse.js`, sheet `css/holo/fam/sm-reverse.css`, tile `assets/foil/fam/sm-reverse/special-energy-v1.webp`,
generator `scripts/fam/sm-reverse/make_sm_reverse_fam.py` (writes the sheet and the tile; `--sheet` for the sheet only).
Era context: `css/holo/sm.css` (`rev-sm`), `reference/sun-moon-holo-reverse.md`.

## Scope (2026-11-29 holo round)

Of the 2,015 Sun & Moon reverse faces (sm1-sm12, sm35, sm75, sm115, Tag All Stars jsm12a), the family claims 542:
Colorless Pokémon (`rev-sm rev-colorless`, 195), Trainers (`rev-sm rev-trainer`, 331) and every Special Energy (16;
the era gives Energy no reverse finish, so they had no classes at all). The saturated types (Grass, Fire, Water,
Lightning, Psychic, Fighting, Darkness, Metal, Fairy, Dragon: 1,473 faces) stay on the era recipe.

## Diagnosis (44-card sample from master, judged against photos)

Photos: `/mnt/project-files/sun-moon/texture-refs/f1-holo-reverse/` (Crabominable, Trumbeak, Pangoro, Blaziken flat)
and `/mnt/project-files/holo-round-1129/refs/revsm/` (Field Blower = Trainer, Rainbow Energy = Special Energy,
Alolan Golem; SOURCES.txt).

- Saturated types, 21 of 21 clearly holo: pattern visible, brighter mirror lit, art window matte. Fighting glares
  yellow behind the text but the pattern reads; Pikachu sm4-30 (Lightning) changes little under the lamp (borderline,
  left alone: its lit shine scores 10.4, more than any pale face).
- Colorless, 3 of 3 bad: the colour-dodge has nothing to lift on the near-white body, so under the lamp the text box
  went flat white and the star pattern vanished (Tornadus sm11-178, Castform sm2-105, Swablu sm4-79).
- Special Energy, 16 of 16 bad: no reverse finish, so rarities.css's generic cosmos tile: white cracked blotches over
  the text box AND the yellow border, the text half eaten.
- Trainers, 4 of 4 weak: overlay on silver, a faint ball or two, no band (the Field Blower photo shows the ball rings
  plainly and a broad rainbow streak).

## The real cards

The pale body is a silver-grey metal, darker than the paper print, the pattern's symbols lighter than the ground; one
broad pastel band (pink, yellow, green, cyan) sweeps across as the card turns; a white hotspot at the lamp; black text
reads throughout. TCG Live's reverse map for a Special Energy (`<key>_en_<n>_ph.foil.png`, the same for every SM
Special Energy: 14 maps, stray from median at most 16 levels) is foil on the name bar and the text box only: a giant
colourless star lower left and a field of star badges; nothing over the picture or the header.

## The recipe

- `.foil` (multiply): the type tile (`--rev-pattern`; for Special Energy the new median tile) under a cool veil
  (`color-mix(ink, veil%)`, so ground ~0.66 and symbols ~0.95), times one pastel band (-52deg, 37-63% of a 190% layer,
  so about half the card wide; at 28-68% it was a pastel wash over the whole box), with a white pool screened on top
  at the pointer (the metal turns mirror-bright at the lamp). Rest: the metal alone under a lighter veil.
- `.glare` (overlay): a soft white pool at the pointer, masked by the tile's luminance so the symbols catch the light.
- Mask: scan x tile alpha, less the layout window (`--win-holo`, `-evo`, `-owner`, `-holo-trainer`); Special Energy
  the tile alpha alone. `.foil::before/::after` and `.glare::after` are switched off.

## Result

Sample shine gate vs master: 0 of 44 lost shine (claimed faces: lit shine 5-8 -> 8-13, texture 2-3 -> 11-13; art box
haze 9-10 L* -> 0, the old dodge was lifting the frame round the window). Full gate, all 2,015 SM reverse faces in
Chromium: `0 of 2015 cards lost shine`; the 542 claimed faces' median lit shine 5.3 -> 11.3, lit texture 3.0 -> 11.6,
rest unchanged; the 1,473 unclaimed faces identical. Every claimed face's plain | rest | lit crop was looked at: all
clearly holo, art windows matte, text readable, no white-out. Before/after sheets:
`/mnt/project-files/holo-round-1129/sm-reverse-before-after-{chromium,webkit,desktop}.jpg`.

## Open

- The saturated types were judged fine and left alone; Fighting's orange glares yellow behind the text when lit (the
  pattern still reads) and Lightning's Pikachu sm4-30 changes little under the lamp. A later round could move them.
- Headless Chromium crashed ('Target crashed') partway through two long renders on this busy machine; reruns resumed
  and completed, but a long `--sets` run may need two passes.

## Lessons

- holo_check renders in the lab (`.claude/skills/card-textures/lab/index.html`): a new family sheet must be linked
  there too, or every score comes back identical to the baseline.
- The resting "art box" shine of a reverse depends on how the faces are batched into renders (the same card scored 3.5
  in one batch and 0.1 in another on master). Compare runs batched the same way (`--sets` against `--sets`).
- `sweep_finishes.py --check-only` counts the same selector twice even when the two rules set different properties;
  scope the default mask with `:is(...)` instead of repeating the bare selector.
