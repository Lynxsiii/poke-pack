#!/usr/bin/env python3
"""Draw the me-sir family's ridge maps: TCG Live's etch with only its engraved lines left.

Live's etch map is two things at once: a field of fine lines (the engraving) and solid white shapes where the card is
smooth and raised with no lines at all: a trainer's face and hands, the lettering, the name plate. A layer that lights
"the etch" lights both, and a white pool overlaid through a solid shape is a bleach: Jacinthe's dark skin went pink,
Rosa's face white, the black attack text brown (the per-card check of 2026-11-28). The real card's smooth areas only
gloss; it is the ridges that catch the lamp.

The ridge map is the etch minus its own blur (a high-pass: a line stands above its neighbourhood, the inside of a
solid shape does not), scaled so a ridge peaks near full, with the rims of the solid shapes taken out and the scan's
black ink cut (the same keep-dark pass as make_sir_masks.py). The module hands it to the sheet and to the shared
shine and relief layers as --shine-etch.

    python3 .claude/skills/card-textures/scripts/fam/me-sir/make_sir_ridges.py            # every claimed face
    python3 .claude/skills/card-textures/scripts/fam/me-sir/make_sir_ridges.py --preview /tmp/x --ids me1-178

Writes assets/foil/fam/me-sir/<set>/<n>-ridge-v3.webp (v2: a fixed gain) (white, alpha = the ridges, the etch map's size). Never
overwrites a file (a redraw needs a new --suffix and the module's ridge suffix).
"""
import argparse
import json
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, maximum_filter

ROOT = Path(__file__).resolve().parents[6]
OUT = ROOT / "assets" / "foil" / "fam" / "me-sir"
ME_ID = re.compile(r"^j?me(\d(pt5)?[a-z]?|55)-")
V_LO, V_HI, C_LO, C_HI = 0.10, 0.22, 0.05, 0.13  # black ink, as make_sir_masks.py
RIDGE_MEAN = 0.28


def faces():
    for f in sorted((ROOT / "data").glob("*.json")):
        try:
            d = json.loads(f.read_text(encoding="utf-8"))
        except Exception:
            continue
        for c in d if isinstance(d, list) else d.get("cards", []) if isinstance(d, dict) else []:
            if not isinstance(c, dict) or not ME_ID.match(str(c.get("id", ""))):
                continue
            if (c.get("foilAs") or c.get("rarity")) != "Special Illustration Rare" or not c.get("etchMap"):
                continue
            yield c["id"], ROOT / c["image"], ROOT / c["etchMap"]


def build(scan_path: Path, etch_path: Path, gain: float = 2.4) -> Image.Image:
    etch = Image.open(etch_path).convert("RGBA").split()[3]
    w, h = etch.size
    a = np.asarray(etch, dtype=np.float32) / 255
    k = w / 400
    hp = a - gaussian_filter(a, 2.5 * k)
    # A soft etch (a Japanese print's Live map moved onto its own scan, `-a1-`, is resampled, so its lines are
    # blurred) has a high-pass half as strong as a sharp one: at the fixed gain its ridge map averaged 0.09 to 0.16
    # where the English twin's reach 0.24 to 0.28, and the lamp drew next to nothing (2026-11-28 port: jme1l 89,
    # jme2 110 and 113 lit as the plain print). The gain rises until the ridge field (before the solid shapes and the
    # ink are cut) averages RIDGE_MEAN, as a sharp etch does at the fixed gain; a sharp etch keeps the fixed gain.
    m0 = float(np.clip(hp * gain, 0, 1).mean())
    if 1e-4 < m0 < RIDGE_MEAN:
        gain = gain * min(RIDGE_MEAN / m0, 3.0)
    ridge = np.clip(hp * gain, 0, 1)
    # An etch with no drawing in it (the MEP promos' stand-in maps: an even worm texture over the whole face, so its
    # line density never changes; structure under 0.1 where every drawn etch is 0.17 or more) is sand once it is lit
    # line by line: those get a soft, low ridge, a sheen under the lamp with no grain (Espeon, Umbreon MEP 108/110).
    lf = gaussian_filter(np.abs(hp), 8 * k)
    if lf.std() / max(lf.mean(), 1e-6) < 0.1:
        ridge = gaussian_filter(ridge, 1.5 * k) * 0.45
    # a solid shape: the etch stays high over a neighbourhood wider than any line; its rim goes too
    solid = maximum_filter((gaussian_filter(a, 3 * k) > 0.8).astype(np.float32), size=int(round(7 * k)) | 1)
    ridge *= 1 - gaussian_filter(solid, 1.2 * k)
    s = np.asarray(Image.open(scan_path).convert("RGB").resize((w, h), Image.LANCZOS), dtype=np.float32) / 255
    v = s.max(axis=2)
    c = v - s.min(axis=2)
    ink = np.clip((V_HI - v) / (V_HI - V_LO), 0, 1) * np.clip((C_HI - c) / (C_HI - C_LO), 0, 1)
    ridge *= 1 - gaussian_filter(maximum_filter(ink, size=3), 0.5)
    out = (np.clip(ridge, 0, 1) * 255).round().astype(np.uint8)
    white = np.full_like(out, 255)
    return Image.fromarray(np.dstack([white, white, white, out]), "RGBA")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--ids", default="")
    ap.add_argument("--suffix", default="-ridge-v3")
    # v1 (2.4) left a ridge map averaging 0.07 to 0.12: the lamp on it did not read at phone size (Noah, 2026-11-28)
    ap.add_argument("--gain", type=float, default=4.5)
    ap.add_argument("--preview", default="", help="write a PNG of each map here instead of shipping")
    a = ap.parse_args()
    wanted = {s.strip() for s in a.ids.split(",") if s.strip()}
    made = kept = 0
    for cid, scan, etch in faces():
        if wanted and cid not in wanted:
            continue
        cut = cid.index("-")
        if a.preview:
            Path(a.preview).mkdir(parents=True, exist_ok=True)
            build(scan, etch, a.gain).split()[3].save(Path(a.preview) / f"{cid}.png")
            made += 1
            continue
        out = OUT / cid[:cut] / f"{cid[cut + 1:]}{a.suffix}.webp"
        if out.exists():
            kept += 1
            continue
        out.parent.mkdir(parents=True, exist_ok=True)
        build(scan, etch, a.gain).save(out, "WEBP", quality=88, alpha_quality=88, method=6)
        made += 1
    print(f"made {made}, kept {kept} existing", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
