#!/usr/bin/env python3
"""The Mega Evolution reverse holo's foil area, one mask per card layout (holo family me-reverse).

    python3 make_masks.py [--cache DIR] [--per 9] [--preview out.png]
        -> assets/foil/fam/me-reverse/<layout>-v1.webp (the foil) and <layout>-gloss-v1.webp (the varnish: the foil plus
           the art window at 0.3, for the lamp's overlay)

TCG Live ships a reverse map beside every reverse print (`<key>_en_<nnn>_ph.foil.png`, reference/sv-reverse.md). For
the Mega Evolution era it is a plain mirror: no pebbles, no symbols, one flat grey over the card body, black over the
art window, the silver outer border, the energy-cost dots, the Trainer header and the footer marks; the text box is a
touch darker than the frame. The layout decides where the window is (a Stage card's evolves-from badge, a Trainer's
taller picture and rule pill), so the per-card maps of one layout differ only by their cost dots and footer text. This
takes the per-pixel median of up to --per maps of each layout, round-robin over me1-me6 and me2pt5, which drops those
per-card marks, and stores it as alpha (white = foil) at Live's 367 x 512.

Layouts (js/fam/me-reverse.js picks the same from the card's data):
  basic     a Basic Pokemon
  stage     a Stage 1 or Stage 2 Pokemon (the evolves-from badge cuts the window's top-left corner)
  trainer   an Item or Supporter (the rule pill at the foot)
  stadium   a Stadium or Pokemon Tool
  energy    a Special Energy
"""
import argparse, glob, json, os, subprocess, sys
import numpy as np
from scipy import ndimage as ndi
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, *[".."] * 6))
SETS = ["me1", "me2", "me2pt5", "me3", "me4", "me5", "me6"]
LIVE = "https://cdn.malie.io/file/malie-io/tcgl/cards/png/en/{k}/{k}_en_{n:03d}_ph.foil.png"
REV = {"Common", "Uncommon", "Rare"}


GLOSS = 0.3


def save(alpha, path):
    img = Image.new("LA", alpha.shape[::-1])
    img.putdata([(255, int(round(v * 255))) for v in alpha.ravel()])
    img.convert("RGBA").save(path, "WEBP", lossless=True)


def layout(c):
    sub = c.get("subtypes") or []
    if c.get("supertype") == "Energy":
        return "energy"
    if c.get("supertype") == "Trainer":
        return "stadium" if any(s in ("Stadium", "Pokémon Tool", "Tool") for s in sub) else "trainer"
    return "stage" if any(s in ("Stage 1", "Stage 2") for s in sub) else "basic"


def fetch(key, n, cache):
    p = os.path.join(cache, f"{key}_{n:03d}.png")
    if not os.path.exists(p):
        r = subprocess.run(["curl", "-sf", "--max-time", "30", "-o", p, LIVE.format(k=key, n=n)])
        if r.returncode:
            if os.path.exists(p):
                os.remove(p)
            return None
    try:
        return np.asarray(Image.open(p).convert("RGBA").convert("L").resize((367, 512), Image.BILINEAR), np.float32) / 255
    except OSError:
        return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", default=os.path.join(ROOT, "lab/cache/me-reverse"))
    ap.add_argument("--per", type=int, default=9)
    ap.add_argument("--preview")
    a = ap.parse_args()
    os.makedirs(a.cache, exist_ok=True)
    groups = {}
    for s in SETS:
        for c in json.load(open(os.path.join(ROOT, f"data/{s}.json"))):
            if c.get("rarity") in REV and not c.get("foilAs"):
                groups.setdefault(layout(c), {}).setdefault(s, []).append(c)
    out_dir = os.path.join(ROOT, "assets/foil/fam/me-reverse")
    os.makedirs(out_dir, exist_ok=True)
    previews = []
    for lay, per_set in sorted(groups.items()):
        maps, used, i = [], [], 0
        queues = {s: list(v) for s, v in per_set.items()}
        while len(maps) < a.per and any(queues.values()):
            for s in SETS:
                if len(maps) >= a.per or not queues.get(s):
                    continue
                c = queues[s].pop(0 if i % 2 == 0 else len(queues[s]) // 2)
                m = fetch(s, int(str(c["number"]).lstrip("0") or 0), a.cache)
                if m is not None:
                    maps.append(m); used.append(c["id"])
            i += 1
        if not maps:
            print(lay, "no Live maps", file=sys.stderr)
            continue
        med = np.median(np.stack(maps), 0)
        spread = float(np.mean(np.abs(np.stack(maps) - med) > 0.25))
        hi = np.percentile(med[med > 0.3], 90) if (med > 0.3).any() else 1
        alpha = np.clip(med / hi, 0, 1)
        alpha = np.clip((alpha - 0.2) / 0.8, 0, 1)  # Live's "not foil" is about 33/255, not 0
        # Cost dots and small marks sit at different places on each card, so the median leaves soft half-foil discs
        # where one card has a dot and this one has none: fill every small hole with the text box's foil.
        lab, n = ndi.label(alpha < 0.6)
        sizes = ndi.sum(np.ones_like(alpha), lab, range(1, n + 1))
        for k, sz in enumerate(sizes, 1):
            if sz < 500:
                alpha[lab == k] = np.maximum(alpha[lab == k], 0.9)
        save(alpha, os.path.join(out_dir, f"{lay}-v1.webp"))
        # The gloss: the varnish over the whole printed face answers the lamp too, the matte art window included, at
        # GLOSS of the mirror's strength; the silver outer border (the not-foil area touching the card's edge) stays out.
        lab, n = ndi.label(alpha < 0.05)
        edge = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))) - {0}
        gloss = alpha.copy()
        for k in range(1, n + 1):
            if k not in edge:
                gloss[lab == k] = np.maximum(gloss[lab == k], GLOSS)
        save(gloss, os.path.join(out_dir, f"{lay}-gloss-v1.webp"))
        path = os.path.join(out_dir, f"{lay}-v1.webp")
        print(f"{path}  from {len(maps)} maps ({', '.join(used)}); {spread:.1%} of pixels off the median by > 0.25")
        previews.append(Image.fromarray((alpha * 255).astype(np.uint8)))
    if a.preview and previews:
        o = Image.new("L", (377 * len(previews), 512), 128)
        for k, p in enumerate(previews):
            o.paste(p, (k * 377, 0))
        o.save(a.preview)


if __name__ == "__main__":
    main()
