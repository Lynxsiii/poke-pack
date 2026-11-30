#!/usr/bin/env python3
"""The ball sheets of the Poké Ball and Master Ball mirror prints (holo family sv-ball).

The real sheet (Japanese 151, Black Bolt and White Flare in both languages; photos in
/mnt/project-files/ball-patterns/refs/) is a square lattice of solid foil balls, a large one (19% of the card's width)
and a small one (11.5%) alternating like a chessboard, columns 21.5% of the width apart and rows 14.4% of the height.
Each ball is a stencil: a dome, two bands either side of the equator, a ring for the button and a crescent for the
bowl. The Master Ball sheet cuts two ears and an M into the dome, and mixes a few Poké Balls in (a whole row now and
then, a single ball elsewhere).

Writes, per sheet, two super tiles of 4 columns by 6 rows (86% of the card's width by 86.6% of its height; the sheet
sets background-size to that), seeded:
  assets/foil/fam/sv-ball/<ball>-v<N>.webp       white balls, alpha = foil: the mask of the lit layers
  assets/foil/fam/sv-ball/<ball>-veil-v<N>.webp  mid grey with the balls cut out: laid over the colour on `.foil`, whose
                                                 hard-light blend leaves mid grey alone, so only the balls paint

  python3 .claude/skills/card-textures/scripts/fam/sv-ball/make_ball_tiles.py [--version 1] [--preview out.png]
"""
import argparse, os
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

COLS, ROWS = 4, 6
CELL_W, CELL_H = 192, 180          # 21.5% of the width by 14.43% of the height, at a card 893 px wide
CARD_W = CELL_W / 0.215
LARGE, SMALL = 0.19 * CARD_W / 2, 0.115 * CARD_W / 2   # radii
SS = 4                              # supersampling
# Master Ball sheet: the cells that hold a Poké Ball (row, column).
POKE_IN_MASTER = {(0, 0), (0, 1), (0, 2), (0, 3), (3, 0)}


def m_glyph(size):
    """The dome's M as a boolean array (a heavy italic sans M, drawn from strokes so no font is needed)."""
    s = int(size)
    im = Image.new("L", (s, s), 0)
    d = ImageDraw.Draw(im)
    w = max(2, int(s * 0.2))
    pts = [(s * 0.10, s * 0.95), (s * 0.24, s * 0.05), (s * 0.5, s * 0.62), (s * 0.76, s * 0.05), (s * 0.90, s * 0.95)]
    d.line(pts, fill=255, width=w, joint="curve")
    return np.asarray(im) > 127


def ball(radius, master):
    """One ball as a float alpha array (2r+2 square), 1 = foil."""
    r = radius * SS
    n = int(2 * r + 2 * SS)
    yy, xx = np.mgrid[0:n, 0:n].astype(np.float32)
    x = (xx - n / 2 + 0.5) / r
    y = (yy - n / 2 + 0.5) / r
    rad = np.hypot(x, y)
    inside = rad <= 1
    eq = -0.02                                     # the equator sits a touch above the centre
    button = np.hypot(x, y - eq)
    foil = np.zeros_like(x, bool)
    # dome
    dome = inside & (y < eq - 0.31)
    if master:
        for sx in (-1, 1):
            ex, ey = (x - sx * 0.50) , (y + 0.60)
            c, s = np.cos(sx * 0.62), np.sin(sx * 0.62)
            u, v = ex * c + ey * s, -ex * s + ey * c
            ear = (u / 0.27) ** 2 + (v / 0.185) ** 2 <= 1
            dome &= ~(ear & (rad <= 0.90))
        # the M's panel: wider at the top, following the dome, with a rounded foot
        half = 0.17 + 0.10 * np.clip((eq - 0.42 - y) / 0.44, 0, 1)
        panel = (np.abs(x) < half) & (rad <= 0.90) & (y < eq - 0.42)
        dome &= ~panel
        g = m_glyph(0.34 * r)
        gh, gw = g.shape
        top, left = int(n / 2 + (-0.85) * r), int(n / 2 - gw / 2)
        m = np.zeros_like(foil)
        m[top:top + gh, left:left + gw] = g
        dome |= m & inside
    foil |= dome
    # the two bands, bent round the button
    band = inside & (((y > eq - 0.25) & (y < eq - 0.065)) | ((y > eq + 0.045) & (y < eq + 0.23)))
    foil |= band & (button > 0.36)
    # the button: a ring round a dark centre
    foil |= (button > 0.14) & (button < 0.27)
    # the bowl's crescent
    bowl = inside & (y > eq + 0.23)
    hollow = (x / 0.86) ** 2 + ((y - (eq + 0.23)) / 0.585) ** 2 <= 1
    foil |= bowl & ~hollow
    im = Image.fromarray((foil * 255).astype(np.uint8), "L").resize((n // SS, n // SS), Image.LANCZOS)
    return np.asarray(im).astype(np.float32) / 255


def sheet(master, seed):
    rng = np.random.default_rng(seed)
    w, h = COLS * CELL_W, ROWS * CELL_H
    out = np.zeros((h, w), np.float32)
    for row in range(ROWS):
        for col in range(COLS):
            big = (row + col) % 2 == 0
            is_master = master and (row, col) not in POKE_IN_MASTER
            b = ball(LARGE if big else SMALL, is_master)
            n = b.shape[0]
            cx, cy = int((col + 0.5) * CELL_W), int((row + 0.5) * CELL_H)
            y0, x0 = cy - n // 2, cx - n // 2
            out[y0:y0 + n, x0:x0 + n] = np.maximum(out[y0:y0 + n, x0:x0 + n], b)
    # the foil's own grain: the balls read as fine glitter in every photo, never as a flat fill
    grain = rng.random((h, w)).astype(np.float32)
    grain = np.asarray(Image.fromarray((grain * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.7))).astype(np.float32) / 255
    grain = (grain - grain.mean()) / (grain.std() + 1e-6)
    out *= np.clip(0.9 + 0.09 * grain, 0.66, 1.0)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--version", type=int, default=1)
    ap.add_argument("--preview", default="")
    args = ap.parse_args()
    out_dir = os.path.join(os.getcwd(), "assets/foil/fam/sv-ball")
    os.makedirs(out_dir, exist_ok=True)
    prev = []
    for name, master, seed in (("pokeball", False, 151), ("masterball", True, 2023)):
        a = sheet(master, seed)
        path = os.path.join(out_dir, f"{name}-v{args.version}.webp")
        if os.path.exists(path):
            raise SystemExit(f"{path} exists: assets are cached for a year, pass a new --version")
        rgba = np.dstack([np.full_like(a, 255)] * 3 + [a * 255]).astype(np.uint8)
        # lossy colour is free (all white); the alpha keeps the grain at quality 82, a third of the lossless size
        Image.fromarray(rgba, "RGBA").save(path, quality=60, alpha_quality=82, method=6)
        print(path, os.path.getsize(path))
        veil = np.dstack([np.full_like(a, 128)] * 3 + [(1 - a) * 255]).astype(np.uint8)
        vpath = os.path.join(out_dir, f"{name}-veil-v{args.version}.webp")
        Image.fromarray(veil, "RGBA").save(vpath, quality=60, alpha_quality=82, method=6)
        print(vpath, os.path.getsize(vpath))
        prev.append(Image.fromarray((a * 255).astype(np.uint8)))
    if args.preview:
        sh = Image.new("L", (prev[0].width * 2 + 20, prev[0].height), 60)
        sh.paste(prev[0], (0, 0)); sh.paste(prev[1], (prev[0].width + 20, 0))
        sh.save(args.preview)


if __name__ == "__main__":
    main()
