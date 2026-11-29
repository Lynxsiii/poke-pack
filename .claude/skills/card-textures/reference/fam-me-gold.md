# Family me-gold: Mega Evolution Mega Hyper Rares (the gold cards)

Built 2026-11-29 (overnight holo round). Module `js/fam/me-gold.js`, sheet `css/holo/fam/me-gold.css`. No assets, no
generator: every face already ships TCG Live's foil and etch map (the Japanese prints wear their English twin's, `-t1`
text-cleaned), and every rule is driven by the scan, those two maps and the pointer.

## Scope (13 faces)

`foil-gold`, rarity `Mega Hyper Rare`, an `me<digit>` / `me2pt5` / `jme*` id, not me55: me1-187 Gardevoir, me1-188
Lucario, me2-130 Charizard X, me2pt5-294 Charizard Y, me2pt5-295 Dragonite, me3-124 Zygarde, me4-122 Greninja, me5-120
Darkrai, me6-141 Rayquaza, jme1l-92, jme1s-92, jme2-116, jme3-117. A new ME set's gold joins by itself (id + rarity).
`mgd-photo` on the `j` ids (their scans are photos of the foil card): the band at 0.75 of the English strength.

## Why a family and not sv-gold

sv-gold draws the Scarlet & Violet golds well, so widening its id regex was tried first (render of me1-187, me2-130,
me5-120, jme3-117 with `SV_ID` and the rarity widened): the lit card went flat lemon, the line art faded further
(darks lifted 15-26 L*, tint 10-13), a glitter sand covered the card at rest and no band showed. The ME gold is a
different card: a saturated mirror with dark engraved line art in the scan and one hard spectral band; the SV gold is a
glitter sand with a soft warm flare. So it is its own family.

## The real card (photos)

`/mnt/project-files/mega-hyper-rare/texture-refs/` (25 seller photos of six cards, SOURCES.txt; every one looked at):

- Saturated yellow mirror gold edge to edge; pale lemon at the lamp, deep olive gold away from it (Gardevoir BigHoss,
  Dragonite Roxamir tilted); flat light is plain gold (Charizard X MoBros, Dragonite Roxamir flat).
- The scan's dark engraved line art (outlines, rings) stays dark at every angle; text and symbols matte black.
- ONE broad spectral band, mostly green / cyan / yellow with a pink-red edge, fairly hard-edged, a third of the card
  wide or so, sliding with the tilt (Charizard X collectinggrails and PlayUnplugged, Lucario BigHoss arc, Zygarde
  DrewMillz13 edge, Charizard Y pokemarttcgvault); gone at some angles (Dragonite Roxamir no-rainbow).
- Thin rainbow fringes along the engraved ridges, the ridges flashing brighter (Dragonite Urameshi macro, Gardevoir
  HungryDragon macro); a fine pin-point grain noticed second.

## What was wrong (master, 2026-11-29)

No family claimed them; they fell to the shared gold recipe at the end of `sv-fullart.css`: a warm pool colour-dodged
over the whole map plus a hard-light pale glare and white light on the etch (`.glare::after`). The scan's line art is
dark olive, not black, so the dodge and the hard-light lifted it with the gold: lit, the card read cream / pale lemon
with the Pokémon washed out (holo_check haze 10-19 L*, every face flagged) and a pastel rainbow wash.

## Recipe (the cause fixed: every light gated by the scan's luminance)

The scan itself, used as a luminance mask (`mask-mode: luminance`), lets the gold take the light and the dark lines
almost none. No map or scan is ever a `background-image` (WebKit drops the foil).

**WebKit rule (found here):** WebKit draws NOTHING for an element whose mask stack holds a luminance layer next to any
other layer (two luminance layers intersected, or luminance with an alpha map); Chromium draws it fine, so only a WebKit
render shows it (the band was simply missing). A single-layer luminance mask works, and nested elements multiply: so
each luminance mask is the only layer on its element, a child with its own luminance mask makes L squared, and Live's
foil map gates the children by alpha.

- `.foil` colour-dodge, mask L(scan): black, and resting a flat rgb(8,6,3) warmth (plain gold). `::after` the warm pool
  at the lamp, mask L again (L squared): the mirror flash, gold to lemon, the lines kept. `::before` the ridges, etch
  map squared x Live map (alpha), screened warm into the dodge.
- `.glare` hard-light, mask L: neutral grey near the lamp falling to olive rgb(86,74,44) away from it (opacity 0.75),
  so the card deepens like a mirror turned from the light. That darkening is what makes the ridges and the grain
  readable: on a pale gold scan every lightening blend saturates. Inside it, screened onto the ramp: `::after` the
  ridges (etch squared x map, across the card), `::before` the fleck tiles round the lamp x map (`--mgd-glit`).
- `.cure` (cure: true) hard-light, mask L; `::before` the band, mask L (L squared): one 112deg spectrum, 10% of a 300%
  layer (about a third of the card), k = 1, alpha `--mgd-band-a` 0.8 (0.65 and glitter 0.45 on `mgd-photo`). Hard-light
  straight onto the card, since a dodge cannot make gold green or cyan.
- Shared layers: `--shine-line: 0.55` (the rainbow fringe on the ridges), `--shine-glit: 0` (the grain is the family's,
  luminance-gated), `--relief: 0.35`.

## Gates (2026-11-29)

holo_check on the 13 faces against a wt-base render: shine_gate "0 of 13 cards lost shine". Lit shine up on all 13
(10.2-16.3 to 16.8-21.5), lit texture up on all 13, rest shine within -3% to +190% (me2-130 1.59 to 1.54; me6-141
0.62 to 1.78), haze down on all 13 (9.8-18.5 to 1.8-14.9). Charizard X / Y, Dragonite and Greninja keep 13-15 L* of lift
(from 17-18.5): their line art is mid olive, so the band still lands on it a little. jme3-117 speck 0.48 (its photo
scan's own grain under the ridges). WebKit and Chromium at 220 px x 3 and Chromium at 420 px x 1 rendered for all 13 and
match. rainbow_speed silent; sweep `--check-only` lists nothing here; foil_coverage on the eleven sets silent;
foil_assets / check_asset_overwrites add nothing (no assets).

## Open

- The band is the strongest part under the light on every card (green-led, with orange/red); the photos show it as
  strong at an angle, but `--mgd-band-a` is the knob if Noah finds it loud.
- me1 scans are paler: their ridges read less than the others' (texture 3.8-3.9).
