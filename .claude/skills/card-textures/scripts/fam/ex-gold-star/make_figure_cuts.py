#!/usr/bin/env python3
"""
The Pokémon's cut-out for each cosmos Gold Star, traced from a sharp photo of the real card (2026-11-29).

Why: make_ex_gold_star_maps.py cut the Pokémon with GrabCut on the shipped 600 px scan plus hand dabs. That gives a blob: thin
parts (Rayquaza's horns, its arm and tail strands; whiskers, claws, ribbons) stayed in the foil ground and lit up as silver,
and the edge wandered off the printed outline (Noah, 2026-11-29: "there is still holo overlapping on the rayquaza"). SAM2 on the
blurry scan is no better (IoU 0.89 against the sharp cut, ragged). On a sharp photo of the real card it follows the outline.

How, per card:
  register  a photo of the real card (a grading-slab photo or a scan, 1,500 px wide or more) is matched to the shipped scan
            (SIFT + RANSAC homography) and its art window is saved in scan space x 3 as <refs>/<id>.jpg (1620 x 1008). The
            reference photos live in the project's shared folder (gold-star-holos/refs/, SOURCES.txt), not in the repo.
  cut       SAM2 (hiera small, ONNX) is prompted on a 40-row grid of points over that picture; every candidate mask gets a label:
            a mask at least 80 % inside the prior cut (the generator's own GrabCut) is Pokémon, one at most 20 % inside is
            ground, the rest abstain. Each pixel takes the label of the smallest labelled mask over it, so the prior only decides
            WHICH segments are Pokémon and SAM decides where their edges are. Hand hints in figure_cut_hints.json flip what the
            prior had wrong: "fg" / "bg" points claim every small segment they sit in (under HINT_CAP of the window; failing
            that a dab at the point) for the
            Pokémon / the ground; "fgp" / "bgp" polygons are painted last; inside a "prior" polygon the first cut stands. The result is tidied (islands and pin holes
            dropped, a 2 px smoothing) and written to cuts/<id>.png (1-bit, the window at scan x 3; white = Pokémon).
make_ex_gold_star_maps.py reads cuts/<id>.png when it exists in place of its GrabCut.

Usage (repo root; SAM models as for make_figure_masks.py):
  python3 .../make_figure_cuts.py register --id ex8-107 --photo slab.jpg --refs /mnt/project-files/gold-star-holos/refs/
  python3 .../make_figure_cuts.py cut --cards /tmp/gs.json --refs <dir> --sam /tmp/sam2 [--only id,id] [--debug-dir d] [--cache d]
Coordinates in the hints are pixels of the 1620 x 1008 reference picture (the debug overlay has the same size).
"""
import argparse
import importlib.util
import json
import os
import sys

import cv2
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, *[".."] * 6))
CUT_DIR = os.path.join(HERE, "cuts")
HINTS_FILE = os.path.join(HERE, "figure_cut_hints.json")
WIN = (30, 64, 570, 400)  # the art window's neighbourhood in scan pixels (x0, y0, x1, y1)
SCALE = 3
RW, RH = (WIN[2] - WIN[0]) * SCALE, (WIN[3] - WIN[1]) * SCALE  # 1620 x 1008
MW, MH = RW // 2, RH // 2  # masks are kept at half that
GRID = 30
HINT_CAP = 0.03


def register(card_id, photo, refs):
    set_id, num = card_id.split("-")
    base = cv2.imread(os.path.join(ROOT, f"assets/cards/{set_id}/{num}.webp"))
    ref = cv2.imread(photo)
    if ref is None:
        return 0
    f = 1600 / max(ref.shape[:2])
    small = cv2.resize(ref, None, fx=f, fy=f, interpolation=cv2.INTER_AREA) if f < 1 else ref
    f = min(f, 1.0)
    b2 = cv2.resize(base, None, fx=2, fy=2, interpolation=cv2.INTER_CUBIC)
    sift = cv2.SIFT_create(8000)
    k1, d1 = sift.detectAndCompute(cv2.cvtColor(small, cv2.COLOR_BGR2GRAY), None)
    k2, d2 = sift.detectAndCompute(cv2.cvtColor(b2, cv2.COLOR_BGR2GRAY), None)
    good = [a for a, b in cv2.BFMatcher().knnMatch(d1, d2, k=2) if a.distance < 0.75 * b.distance]
    if len(good) < 30:
        return 0
    src = np.float32([k1[g.queryIdx].pt for g in good]) / f
    dst = np.float32([k2[g.trainIdx].pt for g in good]) / 2 * SCALE
    hm, inl = cv2.findHomography(src, dst, cv2.RANSAC, 4.0)
    if hm is None or int(inl.sum()) < 25:
        return 0
    warped = cv2.warpPerspective(ref, hm, (600 * SCALE, 838 * SCALE), flags=cv2.INTER_AREA)
    x0, y0, x1, y1 = (v * SCALE for v in WIN)
    os.makedirs(refs, exist_ok=True)
    cv2.imwrite(os.path.join(refs, f"{card_id}.jpg"), warped[y0:y1, x0:x1], [cv2.IMWRITE_JPEG_QUALITY, 92])
    return int(inl.sum())


def auto_masks(sam, img):
    """Every SAM2 candidate for a grid of single-point prompts: (area, predicted IoU, packed mask at MW x MH)."""
    state = sam.encode(np.ascontiguousarray(img))
    out = []
    cols = int(GRID * RW / RH)
    for gy in range(GRID):
        for gx in range(cols):
            x, y = (gx + 0.5) * RW / cols, (gy + 0.5) * RH / GRID
            for m, iou in sam.decode(state, [[x, y]], [1]):
                if iou < 0.55 or not m[int(y), int(x)]:
                    continue
                s = cv2.resize(m.astype(np.uint8), (MW, MH), interpolation=cv2.INTER_AREA) > 0
                a = int(s.sum())
                if 40 <= a <= 0.5 * MW * MH:
                    out.append((a, float(iou), np.packbits(s)))
    return out


def unpack(p):
    return np.unpackbits(p)[: MW * MH].reshape(MH, MW).astype(bool)


def vote(masks, prior, hints):
    """The smallest segment that has an opinion wins each pixel: masks are painted largest first, +1 (at least 80 % inside
    the prior cut) or -1 (at most 20 %); the ones in between abstain. Summing the votes instead let a big mask that was 80 %
    Pokémon carry a patch of sky with it (Entei's blue sky under the smoke). Hint points then paint the segments they claim."""
    label = np.zeros((MH, MW), np.int8)
    info = sorted(((a, iou, unpack(p)) for a, iou, p in masks), key=lambda t: -t[0])
    for a, iou, m in info:
        f = float(prior[m].mean())
        if f > 0.8:
            label[m] = 1
        elif f < 0.2:
            label[m] = -1
    claims = []
    for key, sign in (("fg", 1), ("bg", -1)):
        for x, y in hints.get(key, []):
            px, py = min(int(x / 2), MW - 1), min(int(y / 2), MH - 1)
            inside = sorted((t for t in info if t[2][py, px]), key=lambda t: t[0])
            small = [(a, sign, m) for a, iou, m in inside if a <= HINT_CAP * MW * MH]
            if not small:  # no segment small enough to trust: a dab at the point itself
                dab = np.zeros((MH, MW), np.uint8)
                cv2.circle(dab, (px, py), 8, 1, -1)
                small = [(int(dab.sum()), sign, dab > 0)]
            claims += small
    for a, sign, m in sorted(claims, key=lambda t: -t[0]):
        label[m] = sign
    out = np.where(label == 0, prior, label > 0)
    # "prior" polygons: inside them the generator's first cut stands (where the photo's segments merged sky into the Pokémon)
    for poly in hints.get("prior", []):
        area = np.zeros((MH, MW), np.uint8)
        cv2.fillPoly(area, [(np.array(poly, np.float32) / 2).astype(np.int32)], 1)
        out = np.where(area > 0, prior, out)
    return out


def tidy(fg, hints):
    lab, n = ndi.label(fg)
    if n:
        a = ndi.sum(fg, lab, range(1, n + 1))
        fg = np.isin(lab, 1 + np.flatnonzero(a >= 300))
    lab, n = ndi.label(~fg)
    if n:
        a = ndi.sum(~fg, lab, range(1, n + 1))
        fg = fg | np.isin(lab, 1 + np.flatnonzero(a < 300))
    big = cv2.resize(fg.astype(np.float32), (RW, RH), interpolation=cv2.INTER_LINEAR)
    big = ndi.gaussian_filter(big, 2.0) > 0.5
    canvas = big.astype(np.uint8)
    for poly in hints.get("fgp", []):
        cv2.fillPoly(canvas, [np.array(poly, np.int32)], 1)
    for poly in hints.get("bgp", []):
        cv2.fillPoly(canvas, [np.array(poly, np.int32)], 0)
    for line, width in hints.get("fgl", []):
        cv2.polylines(canvas, [np.array(line, np.int32)], False, 1, int(width))
    for line, width in hints.get("bgl", []):
        cv2.polylines(canvas, [np.array(line, np.int32)], False, 0, int(width))
    return canvas > 0


def prior_cut(card, gen, win):
    rgb, calpha = gen.exmaps.load(card)
    z = np.clip(win * calpha, 0, 1)
    shard = gen.shards(rgb, z)
    fg = gen.segment(rgb, z, np.zeros_like(shard) if card["id"] in gen.NO_SHARD_SEED else shard, card["id"])
    x0, y0, x1, y1 = WIN
    return cv2.resize(fg[y0:y1, x0:x1].astype(np.uint8), (MW, MH), interpolation=cv2.INTER_NEAREST) > 0


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("register")
    r.add_argument("--id", required=True)
    r.add_argument("--photo", required=True, nargs="+")
    r.add_argument("--refs", required=True)
    c = sub.add_parser("cut")
    c.add_argument("--cards", required=True)
    c.add_argument("--refs", required=True)
    c.add_argument("--sam", required=True)
    c.add_argument("--only", default="")
    c.add_argument("--debug-dir", default="")
    c.add_argument("--cache", default="")
    c.add_argument("--threads", type=int, default=4)
    args = ap.parse_args()
    if args.cmd == "register":
        best = max(((register(args.id, p, args.refs + ".try"), p) for p in args.photo), key=lambda t: t[0])
        n = register(args.id, best[1], args.refs) if best[0] else 0
        print(f"{args.id}: {n} inliers from {best[1]}" if n else f"{args.id}: no photo matched the scan")
        return 0 if n else 1
    spec = importlib.util.spec_from_file_location("gsmaps", os.path.join(HERE, "make_ex_gold_star_maps.py"))
    gen = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(gen)
    sys.path.insert(0, os.path.join(HERE, "..", ".."))
    from make_figure_masks import Sam
    sam = None
    hints_all = json.load(open(HINTS_FILE)) if os.path.exists(HINTS_FILE) else {}
    only = set(filter(None, args.only.split(",")))
    win = gen.window_mask()
    os.makedirs(CUT_DIR, exist_ok=True)
    for card in json.load(open(args.cards)):
        cid = card["id"]
        if card.get("refractor") or (only and cid not in only):
            continue
        ref = os.path.join(args.refs, f"{cid}.jpg")
        if not os.path.exists(ref):
            print(f"{cid}: no reference picture, skipped", flush=True)
            continue
        img = cv2.cvtColor(cv2.imread(ref), cv2.COLOR_BGR2RGB)
        cache = os.path.join(args.cache, f"{cid}.npz") if args.cache else ""
        if cache and os.path.exists(cache):
            z = np.load(cache)
            masks = list(zip(z["a"].tolist(), z["iou"].tolist(), z["m"]))
        else:
            sam = sam or Sam(args.sam, threads=args.threads)
            masks = auto_masks(sam, img)
            if cache:
                os.makedirs(args.cache, exist_ok=True)
                np.savez(cache, a=np.array([m[0] for m in masks]), iou=np.array([m[1] for m in masks]), m=np.stack([m[2] for m in masks]))
        hints = hints_all.get(cid, {})
        prior = prior_cut(card, gen, win)
        fg = tidy(vote(masks, prior, hints), hints)
        Image.fromarray((fg * 255).astype(np.uint8)).convert("1").save(os.path.join(CUT_DIR, f"{cid}.png"), optimize=True)
        if args.debug_dir:
            os.makedirs(args.debug_dir, exist_ok=True)
            # the ground (what will be foil) tinted magenta, the Pokémon left as printed
            v = img.astype(np.float32)
            v[~fg] = v[~fg] * 0.55 + np.array([255, 0, 200], np.float32) * 0.45
            v = v.astype(np.uint8)
            cv2.imwrite(os.path.join(args.debug_dir, f"{cid}.jpg"), cv2.cvtColor(v, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 88])
        print(f"{cid} {card['name']}: {len(masks)} masks, Pokémon covers {fg.mean():.2f} (prior {prior.mean():.2f})", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
