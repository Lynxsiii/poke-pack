<!-- Family note for the holo family ex-reverse (older-era holo remaster, 2026-10-02). Research: /mnt/project-files/holo-remaster/ex-reverse/. -->
# ex-reverse: working notes (family agent, 2026-10-01)

Scope: every EX-era reverse holo face (ex1-ex16, np reverse promos 3/8/10). 1,493 reverse-eligible cards in ex1-ex16
(Common/Uncommon/Rare/Rare Holo + ex1's six basic Energy); census counts 1,885 faces (every EX card x reverse).

## What the real cards do (photos: refs/SOURCES.md)
- ex1-ex4 Mirror: the WHOLE card but the art picture is a bright prismatic rainbow foil (border, name bar, text box,
  footer, dot strip included); the art box is matte. Photos (E4 poll post, eBay) show saturated broad spectral bands.
- ex5-ex16: the card body is matte; the foil is in the ART BOX BACKGROUND with the set's pattern; the Pokémon (the main
  subject) is matte (white underlay). Delta exception (E4 zomus table): the foil is ON the Pokémon instead of the background
  for ex11/ex13 Holo Rare delta and for every delta card of ex14/ex15.
  - ex5 Energy symbols, big, equal size, columns of the same symbol; Rare/Holo Rare add a foil type symbol in the attack box.
  - ex6 Energy symbols of various sizes + an underlying cosmos sparkle; Rare/Holo Rare add a foil Poké Ball in the attack box.
  - ex7 small symbols + cosmos sparkle; set stamp (holo on commons, coloured on rares); rares gold name/HP.
  - ex8 Deoxys "wheel/pinwheel": a fine tessellation of triangular facets, strongly holographic.
  - ex9 front-facing Poké Balls, bubbles, fireworks starbursts.
  - ex10 3D Poké Balls in several perspectives, tiny pluses.
  - ex11, ex13-ex16 "plain": a smooth vivid RAINBOW foil on the background art (no pattern).
  - ex12 cosmos sparkle.

## The 18 unmapped reverses (holo round 2026-11-29, no change)
These ids stay `skip: true` in make_ex_reverse_hints.json and keep master's look, the set pattern over the whole window:
ex13-16, ex13-26, ex13-60, ex5-12, ex5-15, ex5-25, ex5-36, ex5-56, ex6-20, ex6-39, ex7-32, ex7-34, ex7-53, ex7-55,
ex7-56, ex7-76, ex8-74 and ex9-3.

Both automatic cutters were tried again and neither is reliable on these cards:
- make_ex_reverse_maps.py with isnet (`recompute`)
- SAM2 figure cuts (make_figure_masks.py)

Examples of what went wrong:
- isnet took the background instead of the Pokémon on Snorunt (ex5-25), Golbat (ex5-36) and Dragonair (ex7-32).
- It caught only the face on Grimer (ex7-56) and only part of the body on Milotic and Walrein.
- SAM got about 10 of 18 plausible. Its scores did not separate good cuts from bad ones.

Picking the good cuts by eye would be a hand-made id list, so nothing was shipped. ex13-16 is a delta Rare Holo: its
foil goes ON the Pokémon (the delta rule), so it needs the same cut inverted.
Photos: /mnt/project-files/holo-remaster/ex-reverse/refs/ (Hidden Legends reverses: the pattern sits only in the window
background, the Pokémon is matte).
