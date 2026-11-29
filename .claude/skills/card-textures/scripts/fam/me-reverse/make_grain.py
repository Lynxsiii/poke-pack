#!/usr/bin/env python3
"""The Mega Evolution reverse mirror's fine grain (holo family me-reverse, css/holo/fam/me-reverse.css).

    python3 make_grain.py      # assets/foil/fam/me-reverse/grain-v1.webp

The real sheet is a smooth mirror with a fine sand grain that shows only inside the lamp's pool (the Ralts and Nacli
photos in /mnt/project-files/holo-round-1129/refs/revme/). White noise, band-passed to grains of about 3 device pixels
on a phone-sized card (so they read as grains, not dither) and with no blotches (no low band), no period (no line
screen), stretched over the card once (no tile seam). Stored as grey round 0.78: the sheet multiplies it into the lamp's
colour-dodged pool, so it can only vary how much light a grain adds, never darken the print.
"""
import argparse
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="assets/foil/fam/me-reverse/grain-v1.webp")
    ap.add_argument("--seed", type=int, default=1129)
    ap.add_argument("--mid", type=float, default=0.78)
    ap.add_argument("--amp", type=float, default=0.22)
    a = ap.parse_args()
    w, h = 440, 614
    n = np.random.default_rng(a.seed).standard_normal((h, w))
    g = gaussian_filter(n, 0.9) - gaussian_filter(n, 4.0)
    g /= g.std()
    v = np.clip(a.mid + a.amp * np.clip(g, -2.2, 2.2) / 2.2, 0, 1)
    Image.fromarray(np.round(v * 255).astype(np.uint8), "L").convert("RGB").save(a.out, "WEBP", quality=82)
    print(a.out, v.min().round(2), v.max().round(2))


if __name__ == "__main__":
    main()
