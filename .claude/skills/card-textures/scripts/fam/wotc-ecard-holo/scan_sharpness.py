#!/usr/bin/env python3
"""How sharp is each e-Card holo scan? (holo retouch round, 2026-12-01; the conductor on Skyridge Magneton H18: "soft and
smeary next to H19").

For every Rare Holo of Expedition (ecard1 1-32), Aquapolis and Skyridge (H1-H32), on the shipped scan at 600 x 838:
  text    edge energy of the printed text box (attack text, black on a pale ground: the same print on every card, so the
          scanner's focus and resampling are all that differ): the mean gradient magnitude of the dark strokes' edges,
          as a share of the stroke contrast (a soft scan spreads each edge over more pixels)
  art     the same on the art window: the 90th percentile of the Laplacian magnitude (the drawing's lines and the foil's dots)
  hf      the share of the art window's spectral energy above half the Nyquist frequency
  twin    the one content-free measure: the Pokemon (the matte part of the window, from the card's area map) is the same
          drawing in the same ink on the holo and on its plain twin, so the holo's mean gradient there against the
          registered twin's says how soft the holo's scan is (the twin's scan is the yardstick, the drawing cancels)
Each is divided by its set's median; a card under SOFT (0.8) on text or twin is listed as soft (art and hf follow the
painting as much as the scan: shown, not judged).

    python3 scan_sharpness.py [--json out.json] [--sheet out.jpg]
"""
import argparse
import json
import os

import cv2
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "..", "..", "..", "..", ".."))
W, H = 600, 838
SOFT = 0.8
WIN = (70, 100, 560, 400)    # art window box (x0, y0, x1, y1), inside the frame on every e-Card holo
TEXT = (60, 470, 560, 700)   # the attack text, below the Poke-Power / Poke-Body bar
SETS = {"ecard1": [str(i) for i in range(1, 33)], "ecard2": [f"H{i}" for i in range(1, 33)], "ecard3": [f"H{i}" for i in range(1, 33)]}


def load(set_id, n):
    im = Image.open(os.path.join(ROOT, "assets", "cards", set_id, f"{n}.webp")).convert("RGB").resize((W, H), Image.LANCZOS)
    return np.asarray(im)


def edge_sharpness(gray, box):
    x0, y0, x1, y1 = box
    g = gray[y0:y1, x0:x1].astype(np.float32)
    gx, gy = cv2.Sobel(g, cv2.CV_32F, 1, 0, ksize=3), cv2.Sobel(g, cv2.CV_32F, 0, 1, ksize=3)
    mag = np.hypot(gx, gy)
    dark = g < np.percentile(g, 8)
    edge = (cv2.dilate(dark.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0) & ~dark
    contrast = max(1.0, float(np.percentile(g, 70) - np.percentile(g, 5)))
    return float(np.mean(mag[edge]) / contrast) if edge.any() else 0.0


def art_sharpness(gray, box):
    x0, y0, x1, y1 = box
    g = gray[y0:y1, x0:x1].astype(np.float32)
    lap = np.abs(cv2.Laplacian(g, cv2.CV_32F, ksize=3))
    f = np.abs(np.fft.fftshift(np.fft.fft2(g - g.mean()))) ** 2
    h, w = f.shape
    yy, xx = np.mgrid[0:h, 0:w]
    r = np.hypot((yy - h / 2) / (h / 2), (xx - w / 2) / (w / 2))
    return float(np.percentile(lap, 90)), float(f[r > 0.5].sum() / max(1e-9, f[r > 0.05].sum()))


def twin_ratio(eh, aq, set_id, n, holo):
    """Mean gradient of the holo over its matte Pokemon / the same of its registered plain twin."""
    twin, _ = aq.register(holo, aq.load(aq.PAIR[eh.aq_name(set_id, n)]))
    pa, _ = eh.asset_paths(set_id, n)
    area = np.asarray(Image.open(pa).convert("RGBA"))[..., 3].astype(np.float32) / 255
    x0, y0, x1, y1 = WIN
    box = np.zeros((H, W), bool)
    box[y0:y1, x0:x1] = True
    matte = box & (cv2.erode((area < 0.15).astype(np.uint8), np.ones((7, 7), np.uint8)) > 0)
    if matte.sum() < 2000:
        return None

    def grad(img):
        g = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY).astype(np.float32)
        return np.hypot(cv2.Sobel(g, cv2.CV_32F, 1, 0, ksize=3), cv2.Sobel(g, cv2.CV_32F, 0, 1, ksize=3))
    return float(grad(holo)[matte].mean() / max(1e-3, grad(twin)[matte].mean()))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", default="")
    args = ap.parse_args()
    import importlib.util
    spec = importlib.util.spec_from_file_location("eh", os.path.join(HERE, "make_ecard_holo.py"))
    eh = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(eh)
    aq = eh.load_aq()
    rows = []
    for set_id, names in SETS.items():
        eh.configure(aq, set_id)
        for n in names:
            rgb = load(set_id, n)
            gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
            art, hf = art_sharpness(gray, WIN)
            holo = aq.load(eh.aq_name(set_id, n)) if False else np.asarray(Image.open(os.path.join(ROOT, "assets", "cards", set_id, f"{n}.webp")).convert("RGB").resize((W, H), Image.LANCZOS))
            rows.append(dict(id=f"{set_id}-{n}", set=set_id, text=edge_sharpness(gray, TEXT), art=art, hf=hf,
                             twin=twin_ratio(eh, aq, set_id, n, holo) or 1.0))
    for set_id in SETS:
        sub = [r for r in rows if r["set"] == set_id]
        for k in ("text", "art", "hf", "twin"):
            med = float(np.median([r[k] for r in sub]))
            for r in sub:
                r[k + "_rel"] = round(r[k] / med, 3)
    for r in rows:
        r["soft"] = r["text_rel"] < SOFT or r["twin_rel"] < SOFT
    for r in sorted(rows, key=lambda r: min(r["text_rel"], r["twin_rel"])):
        flag = "SOFT" if r["soft"] else ""
        print(f'{r["id"]:12s} twin {r["twin_rel"]:.2f} ({r["twin"]:.2f})  text {r["text_rel"]:.2f}  art {r["art_rel"]:.2f}  hf {r["hf_rel"]:.2f}  {flag}', flush=True)
    if args.json:
        json.dump(rows, open(args.json, "w"), indent=1)


if __name__ == "__main__":
    main()
