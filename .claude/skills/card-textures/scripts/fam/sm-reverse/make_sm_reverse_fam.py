#!/usr/bin/env python3
"""Holo family sm-reverse: the Sun & Moon reverses on a pale body (2026-11-29 holo round).

    python3 make_sm_reverse_fam.py            # tile + sheet
    python3 make_sm_reverse_fam.py --sheet    # css/holo/fam/sm-reverse.css only (no downloads)

Why a family. The era recipe (css/holo/sm.css, `rev-sm`) colour-dodges the type tile times a spectrum band onto the
print. On a saturated body (Grass, Fire, Water, Psychic, Fairy, Dragon, Darkness, Fighting) that reads as the real
card: a brighter, deeper mirror with the symbols catching the light. On a near-white body there is nothing to dodge:
the Colorless text box blew to flat white under the lamp with the star pattern gone, a Trainer's silver showed only a
faint ball or two, and Special Energy had no reverse finish at all (reverseFinish() gives every Energy ""), so it fell
to rarities.css's generic cosmos tile: white cracked blotches over the text box and the yellow border.

What the real cards do (photos: /mnt/project-files/sun-moon/texture-refs/f1-holo-reverse/ Trumbeak sm1-107,
/mnt/project-files/holo-round-1129/refs/revsm/ Field Blower sm2-125, Rainbow Energy sm1-137): the pale body is a
silver-grey metal, darker than the paper print, with the pattern's symbols lighter than the ground between them; a
broad pastel band (pink, yellow, green, cyan) sweeps across as the card turns, and a white hotspot sits at the lamp.
Black text reads plainly throughout. TCG Live's reverse maps give the Special Energy foil: the name bar and the text
box, a giant colourless star lower left and a field of star badges, nothing over the picture or the header.

The recipe (one for the three kinds, numbers per kind below):
  .foil   multiply: the tile's grey lifted by a cool veil (ground ~0.66, symbols ~0.95: the metal), times a pastel
          band that slides with the pointer, with a white pool SCREENED on top round the lamp (the metal turns
          mirror-bright there). At rest: the metal alone, fainter.
  .glare  overlay: a soft white pool at the pointer, masked by the tile's luminance so the symbols catch the light.
  mask    the scan x the tile's alpha, less the layout's art window (Special Energy: the tile's alpha alone).
The special-energy tile is the per-pixel median of TCG Live's reverse maps of every Sun & Moon Special Energy
(`<key>_en_<n>_ph.foil.png`), header strip cleared, stretched like scripts/make_sm_reverse.py's type tiles.
"""
from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[5]
CACHE = HERE.parents[2] / "lab" / "cache" / "sm-reverse"
OUT = ROOT / "assets" / "foil" / "fam" / "sm-reverse"
TILE = "special-energy-v1.webp"
SHEET = ROOT / "css" / "holo" / "fam" / "sm-reverse.css"
MAP = "https://cdn.malie.io/file/malie-io/tcgl/cards/png/en/{key}/{key}_en_{num:03d}_ph.foil.png"
KEY = {"sm1": "sm1", "sm2": "sm2", "sm3": "sm3", "sm35": "sm3-5", "sm4": "sm4", "sm5": "sm5", "sm6": "sm6",
       "sm7": "sm7", "sm75": "sm7-5", "sm8": "sm8", "sm9": "sm9", "sm10": "sm10", "sm11": "sm11",
       "sm115": "sm11-5", "sm12": "sm12"}
SIZE = (367, 512)
REPEAT = 8

# Per kind: veil (lit; higher = lighter metal), veil at rest, ink (the veil's hue), band alpha, lamp pool, glare.
KINDS = {
    "colorless": dict(veil=0.55, rest=0.72, ink="hsl(222, 30%, 97%)", band=0.8, pool=0.9, glare=0.6),
    "trainer": dict(veil=0.56, rest=0.74, ink="hsl(215, 22%, 97%)", band=0.75, pool=0.9, glare=0.55),
    "special": dict(veil=0.55, rest=0.72, ink="hsl(222, 25%, 97%)", band=0.8, pool=0.9, glare=0.6),
}


def curl(url: str, dest: Path) -> bool:
    dest.parent.mkdir(parents=True, exist_ok=True)
    res = subprocess.run(["curl", "-sfL", "-m", "30", url, "-o", str(dest)], capture_output=True)
    if res.returncode != 0:
        dest.unlink(missing_ok=True)
    return res.returncode == 0


def grey(path: Path) -> np.ndarray:
    im = Image.open(path).convert("RGBA")
    flat = Image.new("RGBA", im.size, (0, 0, 0, 255))
    flat.alpha_composite(im)
    return np.asarray(flat.convert("L").resize(SIZE, Image.LANCZOS), np.float32)


def special_energies():
    """(set, number) of every Sun & Moon main-line Special Energy the data holds."""
    out = []
    for s in KEY:
        f = ROOT / "data" / f"{s}.json"
        if not f.exists():
            continue
        data = json.loads(f.read_text(encoding="utf-8"))
        cards = data["cards"] if isinstance(data, dict) else data
        for c in cards:
            if c.get("supertype") == "Energy" and "Special" in (c.get("subtypes") or []) and str(c.get("number", "")).isdigit():
                out.append((s, int(c["number"])))
    return out


def make_tile() -> None:
    stack = []
    for s, num in special_energies():
        path = CACHE / f"{KEY[s]}_{num:03d}.ph.png"
        if path.exists() or curl(MAP.format(key=KEY[s], num=num), path):
            stack.append(grey(path))
    if len(stack) < 3:
        raise SystemExit(f"only {len(stack)} Special Energy reverse maps; not writing the tile")
    med = np.median(np.stack(stack), axis=0)
    h = med.shape[0]
    med[: int(h * 0.062), :] = 0  # the "ENERGY" header and the cost dots: lettering, not foil
    body = med > 40
    strays = [float(np.abs(m - med)[body].mean()) for m in stack]
    print(f"special energy: {len(stack)} maps, stray from median max {max(strays):.1f}")
    lo, hi = np.percentile(med[body], [2, 98])
    pattern = np.clip(np.where(body, (med - lo) / max(hi - lo, 1) * 215 + 40, med), 0, 255).astype(np.uint8)
    alpha = Image.fromarray(np.where(body, 255, 0).astype(np.uint8), "L").filter(ImageFilter.GaussianBlur(0.6))
    OUT.mkdir(parents=True, exist_ok=True)
    dest = OUT / TILE
    if dest.exists():
        raise SystemExit(f"{dest} exists: assets are cached for a year, write a new -vN name instead")
    Image.merge("RGBA", [Image.fromarray(pattern, "L")] * 3 + [alpha]).save(dest, quality=82, method=6)
    print(dest)


# One band about half the card wide (the photos: Trumbeak, Field Blower), feathered; wider, it is a pastel wash.
BAND = ("linear-gradient(-52deg, transparent 37%, hsla(330, 85%, 79%, var(--smr-band)) 42%, "
        "hsla(48, 92%, 74%, var(--smr-band)) 46%, hsla(140, 70%, 76%, var(--smr-band)) 50%, "
        "hsla(190, 88%, 77%, var(--smr-band)) 54%, hsla(262, 75%, 82%, var(--smr-band)) 58%, transparent 63%)")

MASK = """  -webkit-mask-image: var(--art), var(--rev-pattern){win};
  mask-image: var(--art), var(--rev-pattern){win};
  -webkit-mask-composite: source-in{wcomp};
  mask-composite: intersect{comp};
  mask-mode: alpha, {tile_mode}{wmode};
  -webkit-mask-size: contain, contain{wsize};
  mask-size: contain, contain{wsize};
  -webkit-mask-position: center, center{wpos};
  mask-position: center, center{wpos};
  -webkit-mask-repeat: no-repeat;
  mask-repeat: no-repeat;
  clip-path: none;"""


def mask(win: str | None, tile_mode: str = "alpha") -> str:
    if not win:
        return MASK.format(win="", wcomp="", comp="", tile_mode=tile_mode, wmode="", wsize="", wpos="")
    return MASK.format(win=f", var({win})", wcomp=", source-out", comp=", subtract", tile_mode=tile_mode,
                       wmode=", alpha", wsize=", contain", wpos=", center")


def sheet() -> str:
    S = "body.fx-holo.fx-holo.fx-holo .tcg.foil-reverse" + ".fam-sm-reverse" * REPEAT
    doc = __doc__.split("Why a family.")[1].split("The special-energy tile")[0].rstrip()
    out = ["/* Holo family sm-reverse (js/fam/sm-reverse.js): Sun & Moon reverses on a pale body (Colorless, Trainer,",
           " * Special Energy). " + doc.strip().replace("\n", "\n * "),
           " *",
           " * GENERATED by .claude/skills/card-textures/scripts/fam/sm-reverse/make_sm_reverse_fam.py: edit the script,",
           " * not this file. */"]
    for kind, k in KINDS.items():
        out.append(f"""{S}.smr-{kind} {{
  --smr-veil: {k['veil']};
  --smr-veil-rest: {k['rest']};
  --smr-ink: {k['ink']};
  --smr-band: {k['band']};
  --smr-pool: {k['pool']};
  --smr-glare: {k['glare']};
}}""")
    out.append(f"""/* .foil: the metal (tile under a cool veil), the band, and the lamp's mirror pool screened on top; multiplied. */
{S} .foil {{
  --foil-tex: none;
  background-color: transparent;
  background-image:
    radial-gradient(circle at var(--pointer-x) var(--pointer-y),
      hsla(0, 0%, 100%, var(--smr-pool)) 0%, hsla(0, 0%, 100%, calc(var(--smr-pool) * 0.55)) 18%, hsla(0, 0%, 100%, 0) 48%),
    {BAND},
    linear-gradient(color-mix(in srgb, var(--smr-ink) calc(var(--smr-veil) * 100%), transparent),
      color-mix(in srgb, var(--smr-ink) calc(var(--smr-veil) * 100%), transparent)),
    var(--rev-pattern);
  background-blend-mode: screen, multiply, normal, normal;
  background-size: 100% 100%, 190% 190%, 100% 100%, contain;
  background-position:
    center,
    calc(100% * var(--pointer-from-left)) calc(100% * var(--pointer-from-top)),
    center,
    center;
  background-repeat: no-repeat;
  filter: none;
  mix-blend-mode: multiply;
  opacity: var(--foil-strength, 1);
}}
/* At rest: the metal alone, a touch lighter (the pattern still reads, as on the real card in room light). */
{S}:not(.lit):not(.settling) .foil {{
  background-image:
    linear-gradient(color-mix(in srgb, var(--smr-ink) calc(var(--smr-veil-rest) * 100%), transparent),
      color-mix(in srgb, var(--smr-ink) calc(var(--smr-veil-rest) * 100%), transparent)),
    var(--rev-pattern);
  background-blend-mode: normal, normal;
  background-size: 100% 100%, contain;
  background-position: center, center;
  background-repeat: no-repeat;
  opacity: var(--foil-strength, 1);
}}
{S} .foil::before,
{S} .foil::after,
{S} .glare::after {{
  background-image: none;
  -webkit-mask-image: none;
  mask-image: none;
  filter: none;
  mix-blend-mode: normal;
  opacity: 0;
}}
/* .glare: the lamp on the metal, overlaid (black stays black), brighter on the symbols than on the ground. */
{S} .glare {{
  background-image: radial-gradient(circle at var(--pointer-x) var(--pointer-y),
    hsla(0, 0%, 100%, 0.9) 0%, hsla(0, 0%, 100%, 0.45) 22%, hsla(0, 0%, 100%, 0) 52%);
  background-size: 100% 100%;
  background-position: center;
  background-repeat: no-repeat;
  filter: none;
  mix-blend-mode: overlay;
  opacity: calc(var(--smr-glare) * var(--card-opacity));
}}
/* ---- Masks: the same area on both layers; the glare takes the tile's luminance ---- */""")
    for extra, win in ((":is(.smr-colorless, .smr-trainer)", "--win-holo"), (".foil-evo", "--win-evo"), (".foil-owner", "--win-owner, var(--win-holo)"),
                       (".foil-trainer", "--win-holo-trainer")):
        out.append(f"{S}{extra} .foil {{\n{mask(win)}\n}}")
        out.append(f"{S}{extra} .glare {{\n{mask(win, 'luminance')}\n}}")
    out.append(f"{S}.smr-special .foil {{\n{mask(None)}\n}}")
    out.append(f"{S}.smr-special .glare {{\n{mask(None, 'luminance')}\n}}")
    return "\n".join(out) + "\n"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--sheet", action="store_true", help="write the sheet only")
    args = ap.parse_args()
    if not args.sheet and not (OUT / TILE).exists():
        make_tile()
    SHEET.write_text(sheet(), encoding="utf-8")
    print(SHEET)


if __name__ == "__main__":
    main()
