#!/usr/bin/env python3
"""
New card images for the cosmos Gold Stars: the shipped scan with its art window replaced by a sharp photo of the real card
(2026-12-01 holo retouch).

Why: the shipped scans (scrydex / pokemontcg.io, the same 600 px file) are soft, low in contrast and carry the flatbed
scanner's flare: a green / teal haze over the whole foil window, pale cyan and gold blobs where the foil dots caught the
scanner's lamp, and no deep blacks (Rayquaza's black body reads olive grey). A flat scan of a mirror foil is a picture of the
foil lit head-on, so it can never look like the card at rest. A photo of the real card (a grading-slab listing photo,
2,600-3,400 px wide) shows the window as a person sees it in room light: dark ground, white-silver pixel stars, the
Pokémon's ink at full contrast. make_figure_cuts.py has already registered one photo per card to the scan (SIFT + RANSAC
homography, saved as <refs>/<id>.jpg: the art window's neighbourhood WIN in scan space x 3), so the window can be swapped
without moving a pixel of the card's geometry: every map drawn for the scan still fits.

Per card:
  1. the registered photo is low-passed (a 1.1 px Gaussian at x 3 takes out the print's halftone rosette, which would beat
     into moire at 600 px) and area-resized to scan pixels;
  2. its colour is fitted to the scan on the matte print ROUND the window (the yellow border and frame, inside WIN but
     outside the window): one gain and offset per channel, least squares on smooth pixels, clamped. This takes out the photo's
     white balance and exposure so the window meets the frame without a seam; the foil inside keeps the photo's own look;
  3. the photo replaces the scan inside the era's window mask (win-A-basic with the BASIC notch filled, as the maps use),
     shrunk by 1 px and feathered 1.2 px, so the printed window line stays the scan's;
  4. written as assets/cards/<set>/<n>-star-v<V>.webp (600 x 838, RGBA, the scan's own rounded-corner alpha, quality 82) and
     <n>-star-v<V>-sm.webp (320 px, quality 75), names that never existed (assets are cached as immutable).
  --write-data points data/<set>.json's image / imageSmall at them (imageRemote stays the scrydex source).

A card is skipped (keeps its scan) when its photo is missing or listed in SKIP with the reason. Check every card on the
debug sheet (--debug-dir: scan | new | photo per card) for slab glare, plastic reflections and seams before shipping.

Usage (repo root):
  node .claude/skills/card-textures/scripts/fam/ex-gold-star/list_cards.mjs > /tmp/gs.json
  python3 .claude/skills/card-textures/scripts/fam/ex-gold-star/make_star_art.py --cards /tmp/gs.json \
      --refs /mnt/project-files/gold-star-holos/refs/ [--only id,id] [--debug-dir d] [--write] [--write-data]
Without --write nothing under assets/ or data/ changes. Needs numpy, scipy, opencv, Pillow.
"""
import argparse
import json
import os
import re

import cv2
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, *[".."] * 6))
W, H = 600, 838
WIN = (30, 64, 570, 400)  # the registered photo's box in scan pixels (make_figure_cuts.py WIN), stored at x 3
SCALE = 3
ART_VERSION = 1
SKIP = {}  # id -> reason (a photo with glare or a reflection over the art)
FIT_CLAMP = (0.8, 1.25)  # per-channel gain range of the colour fit
RING = 9  # px of matte print round the window used for the colour fit


def window_mask():
    a = np.asarray(Image.open(os.path.join(ROOT, "assets/foil/ex-ex/win-A-basic.webp")).convert("RGBA"))[..., 3] / 255.0
    a = a.astype(np.float32).copy()
    a[373:389, :140] = a[372, :140]  # the BASIC notch filled, as make_ex_gold_star_maps.window_mask()
    return a


def art_name(card):
    n = card["id"].split("-", 1)[1]
    return f"assets/cards/{card['set']}/{n}-star-v{ART_VERSION}.webp", f"assets/cards/{card['set']}/{n}-star-v{ART_VERSION}-sm.webp"


def scan_path(card):
    """The card's original mirrored scan (never a previous -star file, so a rerun starts from the same pixels)."""
    n = card["id"].split("-", 1)[1]
    return os.path.join(ROOT, f"assets/cards/{card['set']}/{n}.webp")


def photo_window(path):
    ph = cv2.cvtColor(cv2.imread(path), cv2.COLOR_BGR2RGB).astype(np.float32)
    ph = cv2.GaussianBlur(ph, (0, 0), 1.1)
    x0, y0, x1, y1 = WIN
    return cv2.resize(ph, (x1 - x0, y1 - y0), interpolation=cv2.INTER_AREA)


def fit_colour(photo, scan, ring):
    """Per-channel gain taking the photo to the scan's white balance and exposure, from the ring's smooth, light pixels (the
    yellow border and silver frame). Gain only, no offset: the scan's blacks are lifted by its haze, and an offset fitted to
    them would put that haze back over the whole window."""
    g = cv2.Laplacian(cv2.cvtColor(scan.astype(np.uint8), cv2.COLOR_RGB2GRAY), cv2.CV_32F, ksize=3)
    sel = ring & (np.abs(g) < 12) & (photo.mean(-1) > 110) & (scan.mean(-1) > 110)
    gains = [float(np.clip(np.median(scan[..., c][sel] / np.maximum(photo[..., c][sel], 1)), *FIT_CLAMP)) for c in range(3)]
    return np.array(gains, np.float32), np.zeros(3, np.float32), int(sel.sum())


def build(card, refs, win):
    cid = card["id"]
    scan = np.asarray(Image.open(scan_path(card)).convert("RGBA")).astype(np.float32)
    assert scan.shape[:2] == (H, W), (cid, scan.shape)
    x0, y0, x1, y1 = WIN
    pw = photo_window(os.path.join(refs, f"{cid}.jpg"))
    sw = scan[y0:y1, x0:x1, :3]
    wm = win[y0:y1, x0:x1]
    inside = ndi.binary_erosion(wm > 0.5, iterations=1)
    outside = ~ndi.binary_dilation(wm > 0.5, iterations=2)
    ring = outside & ndi.binary_dilation(wm > 0.5, iterations=RING) & (scan[y0:y1, x0:x1, 3] > 250)
    gain, off, n = fit_colour(pw, sw, ring)
    pw = np.clip(pw * gain + off, 0, 255)
    alpha = np.clip(ndi.gaussian_filter(inside.astype(np.float32), 1.2) * 1.15 - 0.15, 0, 1)  # feathered inner edge
    out = scan.copy()
    out[y0:y1, x0:x1, :3] = sw * (1 - alpha[..., None]) + pw * alpha[..., None]
    return out, dict(gain=gain.round(3).tolist(), off=off.round(1).tolist(), ring_px=n), (sw, pw, alpha)


def save(img, path, width, quality):
    im = Image.fromarray(np.clip(img, 0, 255).round().astype(np.uint8), "RGBA")
    if width != W:
        im = im.resize((width, round(H * width / W)), Image.LANCZOS)
    im.save(path, "WEBP", quality=quality, method=6, exact=True)


def write_data(updates):
    """Point data/<set>.json's image / imageSmall at the new files, editing only those two values in place."""
    by_set = {}
    for card, (big, small) in updates:
        by_set.setdefault(card["set"], []).append((card["id"], big, small))
    for set_id, rows in by_set.items():
        path = os.path.join(ROOT, "data", f"{set_id}.json")
        text = open(path, encoding="utf-8").read()
        for cid, big, small in rows:
            m = re.search(r'"id":\s*"%s"' % re.escape(cid), text)
            assert m, cid
            end = text.find('"id":', m.end())
            end = len(text) if end < 0 else end
            seg = text[m.start():end]
            seg2 = re.sub(r'("image":\s*")[^"]*(")', lambda mm: mm.group(1) + big + mm.group(2), seg, count=1)
            seg2 = re.sub(r'("imageSmall":\s*")[^"]*(")', lambda mm: mm.group(1) + small + mm.group(2), seg2, count=1)
            assert seg2 != seg or (f'"{big}"' in seg), cid
            text = text[:m.start()] + seg2 + text[end:]
        open(path, "w", encoding="utf-8").write(text)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cards", required=True)
    ap.add_argument("--refs", required=True)
    ap.add_argument("--only")
    ap.add_argument("--debug-dir")
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--write-data", action="store_true")
    a = ap.parse_args()
    cards = [c for c in json.load(open(a.cards)) if not c.get("refractor")]
    if a.only:
        keep = set(a.only.split(","))
        cards = [c for c in cards if c["id"] in keep]
    win = window_mask()
    updates = []
    if a.debug_dir:
        os.makedirs(a.debug_dir, exist_ok=True)
    for card in cards:
        cid = card["id"]
        if cid in SKIP or not os.path.exists(os.path.join(a.refs, f"{cid}.jpg")):
            print(f"{cid}: skipped ({SKIP.get(cid, 'no photo')})")
            continue
        img, info, (sw, pw, alpha) = build(card, a.refs, win)
        print(cid, json.dumps(info))
        big, small = art_name(card)
        if a.write:
            for rel, width, q in ((big, 600, 82), (small, 320, 75)):
                p = os.path.join(ROOT, rel)
                assert not os.path.exists(p), f"{rel} exists: bump ART_VERSION, never overwrite an asset"
                save(img, p, width, q)
            updates.append((card, (big, small)))
        if a.debug_dir:
            x0, y0, x1, y1 = WIN
            new = img[y0:y1, x0:x1, :3]
            sheet = np.concatenate([sw, new, pw], 1)
            Image.fromarray(np.clip(sheet, 0, 255).astype(np.uint8)).save(os.path.join(a.debug_dir, f"{cid}.jpg"), quality=88)
    if a.write_data and updates:
        write_data(updates)
        print(f"data: {len(updates)} cards repointed")


if __name__ == "__main__":
    main()
