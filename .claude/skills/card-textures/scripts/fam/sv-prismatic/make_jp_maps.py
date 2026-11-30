#!/usr/bin/env python3
"""Foil maps and ink knockouts for Japan's Terastal Festival ex ball mirrors (jsv8a; holo family sv-prismatic).

The Japanese prints are the Prismatic Evolutions finish (one big ball behind the attacks on a shard mosaic: photo of
Umbreon 092/187 in /mnt/project-files/ball-patterns/refs/), but TCG Live has no Japanese maps and only 4 in 10 of the
set's cards are in Prismatic Evolutions at all. So each card's map is drawn from its frame at the strengths Live's
`-ball` maps use (name bar 1.0, body 0.8, border 0.54), and the picture is
  - the English twin's picture from its Live map, when the same card (name, HP, artist) is in sv8pt5: the background
    of the art is foil and the Pokémon is cut out, exactly as printed;
  - matte otherwise.
The ink knockout is the scan's own dark, low-chroma ink (as make_ink_masks.py), so Japanese text stays black.

Writes assets/foil/fam/sv-prismatic/jsv8a/<n>-map-v<N>.webp and <n>-ink-v<N>.webp, one pair per printed card.
  python3 .claude/skills/card-textures/scripts/fam/sv-prismatic/make_jp_maps.py [--version 1] [--force]
"""
import argparse, json, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "sv-ball"))
from make_ball_maps import WINDOW, layout, has_evo, ink  # the same frame geometry and ink rule

NAME_BAR, BODY, BORDER = 1.0, 0.8, 0.54


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--version", type=int, default=1)
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()
    root = os.getcwd()
    evo = Image.open(os.path.join(root, "assets/masks/win-evo.png")).split()[-1]
    en = json.load(open(os.path.join(root, "data/sv8pt5.json")))
    twins = {}
    for c in en:
        if c.get("pattern") and c.get("foilMap"):
            twins.setdefault((c["name"], c.get("hp"), c.get("artist")), c["foilMap"])
    out_dir = os.path.join(root, "assets/foil/fam/sv-prismatic/jsv8a")
    os.makedirs(out_dir, exist_ok=True)
    done, twinned = set(), 0
    for c in json.load(open(os.path.join(root, "data/jsv8a.json"))):
        if not c.get("pattern"):
            continue
        n = str(c["number"]).rsplit("-", 1)[0]
        if n in done:
            continue
        done.add(n)
        map_path = os.path.join(out_dir, f"{n}-map-v{args.version}.webp")
        ink_path = os.path.join(out_dir, f"{n}-ink-v{args.version}.webp")
        if os.path.exists(map_path) and not args.force:
            continue
        scan = Image.open(os.path.join(root, c["image"])).convert("RGB")
        if scan.size != (600, 838):
            scan = scan.resize((600, 838), Image.LANCZOS)
        w, h = scan.size
        z = Image.new("L", scan.size, int(BORDER * 255))
        d = ImageDraw.Draw(z)
        m = 0.034 * w
        d.rounded_rectangle((m, m, w - m, h - m), radius=0.018 * w, fill=int(BODY * 255))
        d.rectangle((m, m, w - m, 0.078 * h), fill=int(NAME_BAR * 255))
        kind = layout(c)
        t, r, b, l = WINDOW[kind]
        art = Image.new("L", scan.size, 0)
        ImageDraw.Draw(art).rectangle((l * w, t * h, w - r * w, h - b * h), fill=255)
        if kind == "pokemon" and has_evo(c):
            art = evo.resize(scan.size, Image.LANCZOS)
        twin = twins.get((c["name"], c.get("hp"), c.get("artist")))
        picture = Image.new("L", scan.size, 0)
        if twin:
            picture = Image.open(os.path.join(root, twin)).convert("RGBA").split()[-1].resize(scan.size, Image.LANCZOS)
            twinned += 1
        z = Image.composite(picture, z, art)
        rgba = Image.new("RGBA", scan.size, (255, 255, 255, 255))
        rgba.putalpha(z)
        rgba.save(map_path, quality=50, alpha_quality=88, method=6)
        k = Image.fromarray(((1 - ink(scan)) * 255).astype(np.uint8), "L")
        rgba = Image.new("RGBA", scan.size, (255, 255, 255, 255))
        rgba.putalpha(k)
        rgba.save(ink_path, lossless=True, method=6)
    print(len(done), "cards,", twinned, "with an English twin's picture")


if __name__ == "__main__":
    main()
