#!/usr/bin/env python3
"""Which Mega Evolution era Stadiums print sideways, measured from the scans (holo family me-reverse).

A Stadium prints in one of two layouts:
- upright: the Trainer frame, an art window over a pale grey text box (the `foil-trainer` window fits);
- sideways: the whole card is a picture turned 90 degrees (Legendary Pyroduct, me6-94), which no layout mask fits.

The measure is the text box: the band at 62-80% of the height and 12-88% of the width. On an upright print most of it
is pale, unsaturated paper; on a sideways one it is picture. A Stadium is sideways when under 40% of that band is pale
(L above 0.70, saturation under 0.18). The Stadiums the site deals as reverses (the regular numbers) measure 0.88 or
more when upright and 0.11 or less for the sideways Legendary Stadiums of me6; the full-art secret prints fall in between
(0.26-0.53) and are never dealt as reverses, so where they land does not matter.

    python3 .claude/skills/card-textures/scripts/fam/me-reverse/stadium_layout.py          # the table
    python3 .claude/skills/card-textures/scripts/fam/me-reverse/stadium_layout.py --js     # the SIDEWAYS block

Paste the --js output over the SIDEWAYS set in js/fam/me-reverse.js when a set is added.
"""
import glob
import json
import os
import sys

import numpy as np
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), *[".."] * 6))
SETS = ("me", "jme")
PALE = 0.40


def stadiums():
    for path in sorted(glob.glob(os.path.join(ROOT, "data", "*.json"))):
        name = os.path.basename(path)[:-5]
        if not any(name.startswith(p) and name[len(p):len(p) + 1].isdigit() for p in SETS):
            continue
        data = json.load(open(path))
        for card in data["cards"] if isinstance(data, dict) else data:
            if card.get("supertype") == "Trainer" and "Stadium" in (card.get("subtypes") or []) and card.get("image"):
                yield card


def pale_share(image_path):
    im = Image.open(image_path).convert("RGB")
    a = np.asarray(im).astype(float) / 255
    h, w = a.shape[:2]
    band = a[int(h * 0.62):int(h * 0.80), int(w * 0.12):int(w * 0.88)]
    mx, mn = band.max(axis=2), band.min(axis=2)
    light = (mx + mn) / 2
    sat = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-6), 0)
    return float(((light > 0.70) & (sat < 0.18)).mean())


def main():
    rows = []
    for card in stadiums():
        path = os.path.join(ROOT, card["image"])
        if not os.path.exists(path):
            print(f"missing scan: {card['id']}", file=sys.stderr)
            continue
        share = pale_share(path)
        rows.append((card["id"], card["name"], share, share < PALE))
    if "--js" in sys.argv:
        ids = [r[0] for r in rows if r[3]]
        print("const SIDEWAYS = new Set([" + ", ".join(f'"{i}"' for i in ids) + "]);")
        return
    for cid, name, share, side in rows:
        print(f"{cid:14} {share:5.2f}  {'sideways' if side else 'upright '}  {name}")


if __name__ == "__main__":
    main()
