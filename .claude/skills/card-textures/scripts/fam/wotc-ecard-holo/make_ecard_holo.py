#!/usr/bin/env python3
"""One e-Card holo for the three e-Reader sets: Expedition (ecard1 1-32), Aquapolis (ecard2 H1-H32), Skyridge (ecard3 H1-H32).

Holo retouch round, 2026-12-01. The three sets print their Rare Holos on one foil (the e-Card "cosmos": pinpoint dots,
plus / snowflake clusters and pixel discs, each lit in one colour, the colours running as a rainbow across the window;
the flat foil between them mirrors the lamp) in one frame, with one printing method (the foil shows where the print
drops its white underlay: the art window's BACKGROUND, the ladder bars, the 13 strip slots and the e logo; the Pokemon,
the yellow frame, the name bar and the text box are matte). Until this round they ran three recipes of different
strength (Expedition: a spectrum screened over the whole window, a milky wash; Aquapolis / Skyridge: a colour-dodged
flare that blew pale windows white and showed nothing on black ones). This script draws every per-card asset and the
per-card numbers of ONE recipe, and writes that recipe into the three family sheets from one template, so the sets
cannot drift apart again.

Round 2 (2026-12-02, the conductor's notes): every lamp pool is centred on the pointer CLAMPED into the art window
(recipe.css.tmpl), so a thumb low on the text box still lights the window's lower part; dark grounds flash their
elements near the lamp (.glare::before, --ec-pop) instead of a wider pool; a pale ground keeps more of its far elements
(--ec-far) and a whiter flash (--ec-flash); the haze rule (p25 x mid share) holds Vileplume / Togetic / Gengar to master;
the Expedition Pokemon that read as foil get a SAM2 figure cut from expedition_hints.json (default: the Pokemon is
matte); Skyridge Rhydon H27's rocks are kept-ink foil (window_hints.json); and the nine Crystals run the same recipe
(--sets crystal, on the wotc-crystal family's reviewed maps).

Per card (600 x 838, the scan's size, so `100% 100%` lines up), never overwriting (new names, -v1):
  area   alpha = where the foil is (window background, bars, slots, e logo), the Pokemon cut out.
         Aquapolis / Skyridge: the alpha of the map the site ships today (make_aquapolis_maps.py's twin cut, reviewed,
         PR #552's -v3 cuts and the hand-cut -v2 maps), only re-feathered.
         Expedition: the union of the shipped holo-minus-twin map and the twin cut (make_aquapolis_maps.py run on ecard1
         with its plain twins, matched by name and artist), with matte islands that carry the holo's own dots given
         back to the foil and a guided filter on the scan for the edges (expedition_area). The twin cut alone put foil
         on Venusaur, Weezing and Machamp; the old map alone left the background blotchy wherever the holo keeps its
         background ink over the foil (Alakazam 1, Blastoise 4, Gengar 13).
         All three: the foil falls off over pale ink in the window (PALE_*): a ghost drawing or a white mist mirrors
         little and blows white under a dodge (Skyridge Magneton H18's printed ghost Magnemites read as a second
         Pokemon when lit).
  dots   alpha = the cosmos elements to light: the holo's own printed dots (point response of the holo less its plain
         twin's), plus a sparse seeded sprinkle of cosmos-shaped elements only where the scan shows almost none (a
         dark ground scans its dots faint; without them a card shows nothing lit), faded out over black / deep ink
         (DARK_*) only a little: dark ink keeps the ground dark, but under the lamp the sheet's orbs and dots still flash
         through it (round 1 faded them out and Skyridge Alakazam H1 showed nothing lit).
Per card numbers (js/fam/wotc-ecard-tune.js), measured on the scan, never typed by hand:
  ground  the median lightness of the foil ground (dots left out). A colour-dodge gain multiplies the ink, so a pale
          ground blows white under it (Aquapolis Magneton H16) while a black one cannot move at all (Skyridge
          Alakazam H1): the dodge grey falls as the ground lightens, and the screened silver core rises a little as it
          darkens (capped: silver screened on black is haze).
  white   share of the ground near white; cover = share of the window that is foil.
  dl      the twin's lightness less the holo's over the foil: how much the foil darkens the print. A weak value on a
          pale ground means pale ink over little foil, so the silver core is cut there (`weak`).
  baked   the holo ground's fine detail against its registered twin's: a scan photographed with its foil lit carries
          extra sparkle detail and gets less added sparkle (the `-photo` idea of other families, measured per card).
          Measured, Skyridge Magneton H18 is NOT such a scan (dl 26, baked near the median): its magenta / green is ink.

    python3 make_ecard_holo.py --qa <dir>            # previews only (area overlay, dots), nothing written in the repo
    python3 make_ecard_holo.py --write               # assets (new names only), the tune module, the CSS blocks
    python3 make_ecard_holo.py --sets ecard1 --cards 1,6 --qa <dir>
    python3 make_ecard_holo.py --sets crystal --write --measure m.json   # the nine Crystals (merge m.json, then --tune-only)
    add --cache <dir> (twin cuts between runs) and --sam <dir> (SAM2 ONNX, for the hinted figure cuts)

Deterministic (GrabCut and the sprinkle are seeded).
"""
import argparse
import importlib.util
import json
import os
import re
import subprocess

import cv2
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "..", "..", "..", "..", ".."))
W, H = 600, 838
SEED = 1201


def load_aq():
    spec = importlib.util.spec_from_file_location("aq", os.path.join(HERE, "..", "wotc-aquapolis", "make_aquapolis_maps.py"))
    aq = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(aq)
    return aq


# ---- the sets ------------------------------------------------------------------------------------------------------
def ecard1_pairs():
    with open(os.path.join(ROOT, "data", "ecard1.json")) as f:
        cards = json.load(f)
    by = {c["number"]: c for c in cards}
    out = {}
    for n in range(1, 33):
        h = by[str(n)]
        twin = [k for k in range(33, 90) if str(k) in by and by[str(k)]["name"] == h["name"] and by[str(k)]["artist"] == h["artist"]]
        out[f"x{n}"] = str(twin[0])  # "x" + number: make_aquapolis_maps.py reads a number after a one-letter prefix
    return out


SKY_TWIN = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 35]
SKY_V2 = {"H1", "H4", "H11", "H13", "H27", "H29"}
SKY_V3 = {"H2", "H3", "H5", "H7", "H9", "H10", "H16", "H18", "H20", "H21", "H25", "H26"}
AQ_V3 = {"H3", "H8", "H9", "H10", "H11", "H14", "H15", "H25", "H28", "H30", "H32"}

SETS = {
    "ecard1": dict(fam="wotc-expedition", names=[str(i) for i in range(1, 33)], prefix="holo-ecard1-"),
    "ecard2": dict(fam="wotc-aquapolis", names=[f"H{i}" for i in range(1, 33)], prefix=""),
    "ecard3": dict(fam="wotc-skyridge", names=[f"H{i}" for i in range(1, 33)], prefix=""),
    # the nine Crystal Pokemon holos (Aquapolis 148-150, Skyridge 145-150): the same cosmos foil (refs/SOURCES.txt of
    # this round, and the wotc-crystal research), no plain twin; names are <set>-<number>
    "crystal": dict(fam="wotc-crystal", names=["ecard2-148", "ecard2-149", "ecard2-150"] + [f"ecard3-{i}" for i in range(145, 151)],
                    prefix=""),
}


def shipped_map(set_id, name):
    """The map the site draws today (the family modules' version rules)."""
    if set_id == "ecard2":
        v = "v3" if name in AQ_V3 else "v2" if name == "H16" else "v1"
        return os.path.join(ROOT, "assets", "foil", "fam", "wotc-aquapolis", f"{name}-{v}.webp")
    if set_id == "ecard3":
        v = "v3" if name in SKY_V3 else "v2" if name in SKY_V2 else "v1"
        return os.path.join(ROOT, "assets", "foil", "fam", "wotc-skyridge", f"{name}-{v}.webp")
    return os.path.join(ROOT, "assets", "foil", "fam", "wotc-expedition", f"holo-ecard1-{name}-v2.webp")


def aq_name(set_id, name):
    return f"x{name}" if set_id == "ecard1" else name


def configure(aq, set_id):
    if not hasattr(aq, "_PAIR0"):
        aq._PAIR0 = dict(aq.PAIR)  # Aquapolis's own table, before another set replaces it
    aq._FRAME.clear()
    aq.CARDS = os.path.join(ROOT, "assets", "cards", set_id)
    if set_id == "ecard1":
        aq.PAIR = ecard1_pairs()
        aq.HINTS = os.path.join(HERE, "expedition_hints.json")
    elif set_id == "ecard2":
        aq.PAIR = dict(aq._PAIR0)
        aq.HINTS = os.path.join(HERE, "..", "wotc-aquapolis", "aquapolis_hints.json")
    else:
        aq.PAIR = {f"H{i + 1}": str(t) for i, t in enumerate(SKY_TWIN)}
        aq.HINTS = os.path.join(HERE, "..", "wotc-skyridge", "skyridge_hints.json")
    aq.ALL = [aq_name(set_id, n) for n in SETS[set_id]["names"]]
    if not hasattr(aq, "_load0"):
        aq._load0 = aq.load
    aq.load = lambda name: aq._load0(name[1:] if name.startswith("x") else name)
    aq.tinted = lambda tex, seed: np.repeat(tex[..., None], 3, 2)  # colour comes from the CSS ramp, not the map
    hints = {}
    if os.path.exists(aq.HINTS):
        with open(aq.HINTS) as f:
            hints = {k: v for k, v in json.load(f).items() if not k.startswith("_")}
    return hints


# ---- the cosmos sprinkle -------------------------------------------------------------------------------------------
def element(rng):
    """One cosmos element as a small float stamp: a pixel dot, a plus, a square pair, a small disc or a snowflake."""
    kind = rng.choice(["dot", "dot", "dot", "plus", "pair", "disc", "flake"], p=[0.3, 0.2, 0.12, 0.14, 0.08, 0.1, 0.06])
    if kind == "dot":
        s = int(rng.integers(2, 4))
        return np.ones((s, s), np.float32)
    if kind == "pair":
        s = 2
        k = np.zeros((s, 2 * s + 1), np.float32)
        k[:, :s] = 1
        k[:, s + 1:] = 1
        return k if rng.random() < 0.5 else k.T
    if kind == "plus":
        k = np.zeros((7, 7), np.float32)
        k[2:5, :] = 1
        k[:, 2:5] = 1
        return k
    if kind == "disc":
        r = float(rng.uniform(2.5, 4.5))
        n = int(2 * r + 3)
        yy, xx = np.mgrid[:n, :n] - (n - 1) / 2
        return np.clip(r + 0.5 - np.sqrt(xx * xx + yy * yy), 0, 1).astype(np.float32)
    k = np.zeros((11, 11), np.float32)  # snowflake: plus, diagonals, a solid core
    k[4:7, :] = 1
    k[:, 4:7] = 1
    for i in range(11):
        k[i, i] = k[i, 10 - i] = 1
    k[3:8, 3:8] = 1
    return k


def sprinkle(area, have, seed):
    """Seeded cosmos elements where the scan's own dots are sparse (density under MIN_RHO), none on the matte ink."""
    rng = np.random.default_rng(seed)
    rho = cv2.GaussianBlur(have.astype(np.float32), (0, 0), 14)
    need = np.clip((MIN_RHO - rho) / MIN_RHO, 0, 1) * (area > 0.6)
    out = np.zeros((H, W), np.float32)
    ys, xs = np.nonzero(need > 0.05)
    if len(ys) == 0:
        return out
    count = int(need.sum() * MIN_RHO / 9.0)
    pick = rng.choice(len(ys), size=min(count, len(ys)), replace=False, p=need[ys, xs] / need[ys, xs].sum())
    for i in pick:
        k = element(rng) * float(rng.uniform(0.55, 1.0))
        y, x = ys[i] - k.shape[0] // 2, xs[i] - k.shape[1] // 2
        if y < 0 or x < 0 or y + k.shape[0] > H or x + k.shape[1] > W:
            continue
        out[y:y + k.shape[0], x:x + k.shape[1]] = np.maximum(out[y:y + k.shape[0], x:x + k.shape[1]], k)
    return out * (area > 0.6)


PALE_LO, PALE_HI, PALE_CUT = 0.52, 0.8, 0.6
DARK_LO, DARK_HI, DARK_FLOOR = 0.10, 0.30, 0.8   # ground lightness over which the seeded sprinkle comes to full strength
GLOW_PX = 1.4     # px (of 600) halo round each element
GLOW_GAIN = 1.8
MIN_RHO = 0.025   # share of the ground the lit elements should cover at least (the clean Gengar PSA 10 scan: 0.05-0.08)
DOT_T = 18        # point response (holo less twin) that counts as an element


HOLE_MAX = 4000   # px: a foil hole enclosed by the matte cut smaller than this is ink (Gengar's teeth, Cloyster's grin)...
HOLE_RHO = 0.03   # ...unless it carries the holo's own dots (a patch of sky seen between a wing and a body)


def fill_matte_holes(r):
    """Expedition's twin cut, with the matte's enclosed holes closed (white ink inside a figure scans like bare foil
    against a twin whose white differs a little; the window's background never sits wholly inside the Pokemon)."""
    win, op = r["win"], r["op"].copy()
    own = r["cue"]["own"]
    holes = win & ~op
    num, lab, st, _ = cv2.connectedComponentsWithStats(holes.astype(np.uint8), connectivity=4)
    ring = cv2.dilate((~win).astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
    for i in range(1, num):
        comp = lab == i
        if st[i, cv2.CC_STAT_AREA] >= HOLE_MAX or (comp & ring).any():
            continue
        if float((own[comp] > DOT_T).mean()) < HOLE_RHO:
            op |= comp
    op = cv2.GaussianBlur(op.astype(np.float32), (0, 0), 1.0) > 0.5
    winfoil = cv2.GaussianBlur((win & ~op).astype(np.float32), (0, 0), 0.7) * win
    return np.clip(np.maximum(winfoil, r["frame"]), 0, 1)


def guided(I, p, r, eps):
    """He et al.'s guided filter (grey guide): p smoothed where I is flat, kept sharp along I's edges."""
    k = (2 * r + 1, 2 * r + 1)
    mI, mp = cv2.blur(I, k), cv2.blur(p, k)
    cov = cv2.blur(I * p, k) - mI * mp
    var = cv2.blur(I * I, k) - mI * mI
    a = cov / (var + eps)
    b = mp - a * mI
    return cv2.blur(a, k) * I + cv2.blur(b, k)


SAM_DIR = ""  # --sam <dir>: SAM2 ONNX models (make_figure_masks.py's), for the cards whose hints prompt a figure cut
_SAM = None


def figure_cut(holo, win, hint):
    """The Pokemon as SAM2 sees it, prompted by the hints' points (figure: on the Pokemon; ground: on the background).
    Default when no photo decides: the Pokemon is matte (conductor, 2026-12-01). Returns a float mask 0..1 or None."""
    global _SAM
    pts = hint.get("figure", [])
    if not pts:
        return None
    if not SAM_DIR:
        raise SystemExit("the hints prompt a figure cut: pass --sam <dir with sam2_hiera_small.{encoder,decoder}.onnx>")
    if _SAM is None:
        import sys
        sys.path.insert(0, os.path.join(HERE, "..", ".."))
        from make_figure_masks import Sam
        _SAM = Sam(SAM_DIR)
    ys, xs = np.nonzero(win)
    x0, y0, x1, y1 = int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1
    state = _SAM.encode(np.ascontiguousarray(holo[y0:y1, x0:x1]))
    neg = hint.get("ground", [])
    cand = _SAM.decode(state, [(x - x0, y - y0) for x, y in pts + neg], [1] * len(pts) + [0] * len(neg))
    m, iou = max(cand, key=lambda c: c[1] * (1 + 0.15 * c[0].mean()))  # the confident one, a little in favour of the whole body
    out = np.zeros((H, W), np.float32)
    out[y0:y1, x0:x1] = m
    for poly in hint.get("figure_add", []):
        cv2.fillPoly(out, [np.array(poly, np.int32)], 1.0)
    out = cv2.dilate(out, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)))  # the dark outline belongs to the figure
    return cv2.GaussianBlur(out, (0, 0), 1.2) * win


def expedition_area(r, name, hint=None):
    """Expedition's foil area. The holo print drops the background ink to bare foil on some cards (a navy starfield:
    Charizard 6, Mew 19) and keeps it over the foil on others (Alakazam 1's nebula, Gengar 13's ground, Golem 14's rock),
    where it scans darker than the twin and sparkled. Foil = the shipped soft map (holo vs twin difference gated by the
    holo's sparkle; it keeps the Pokemon matte well) OR a dense field of the holo's own dots (the kept ink); matte islands
    under MIN_MATTE px inside that are background too (no dots scanned there, still foil under the ink: alpha EXP_KEPT);
    a guided filter on the scan then softens what is left of the patch edges and keeps the drawing's edges sharp."""
    win = r["win"]
    old = np.asarray(Image.open(shipped_map("ecard1", name)).convert("RGBA"))[..., 3].astype(np.float32) / 255
    own = r["cue"]["own"]
    rho = cv2.GaussianBlur(((own > DOT_T) & win).astype(np.float32), (0, 0), EXP_SIGMA)
    foil = win & ((cv2.GaussianBlur(old, (0, 0), 2.0) > EXP_OLD) | (rho > EXP_RHO))
    foil = cv2.morphologyEx(foil.astype(np.uint8), cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))) > 0
    num, lab, st, _ = cv2.connectedComponentsWithStats((win & foil).astype(np.uint8), connectivity=8)
    for i in range(1, num):
        if st[i, cv2.CC_STAT_AREA] < MIN_FOIL:
            foil &= ~(lab == i)
    u = foil.astype(np.float32)
    num, lab, st, _ = cv2.connectedComponentsWithStats((win & ~foil).astype(np.uint8), connectivity=8)
    for i in range(1, num):
        if st[i, cv2.CC_STAT_AREA] < MIN_MATTE:
            u[lab == i] = EXP_KEPT
    gray = cv2.cvtColor(r["holo"], cv2.COLOR_RGB2GRAY).astype(np.float32) / 255
    u = np.clip(guided(gray, u, 10, 0.004), 0, 1) * win
    fig = figure_cut(r["holo"], win, hint or {})
    if fig is not None:
        u = u * (1 - fig)
    return np.clip(np.maximum(u, np.maximum(r["frame"], old * (~win))), 0, 1)


def kept_ink(r, alpha, hint):
    """Aquapolis / Skyridge: a card whose window background keeps its ink over the foil (window_hints.json kept_ink:
    the holo's own dots scan all over that ground, fainter under the dark ink, while the twin-cut map took only the
    pale part; Skyridge Rhydon H27's rocks) gets the whole window but its SAM-cut Pokemon as foil at KEPT_ALPHA."""
    if not hint.get("kept_ink"):
        return alpha
    win = r["win"]
    fig = figure_cut(r["holo"], win, hint)
    gray = cv2.cvtColor(r["holo"], cv2.COLOR_RGB2GRAY).astype(np.float32) / 255
    kept = np.clip(guided(gray, KEPT_ALPHA * win.astype(np.float32) * (1 - fig), 10, 0.004), 0, 1) * win
    return np.maximum(alpha, kept)


KEPT_ALPHA = 0.85
with open(os.path.join(HERE, "window_hints.json")) as _f:
    WINDOW_HINTS = {k: v for k, v in json.load(_f).items() if not k.startswith("_")}


EXP_OLD = 0.35    # the shipped soft map's level that counts as foil
EXP_RHO = 0.05    # holo-only dot density (Gaussian EXP_SIGMA px) that counts as foil
EXP_SIGMA = 7.0
MIN_MATTE = 6000  # px (a Pokemon is bigger; a dotless patch of kept background ink smaller)
EXP_KEPT = 0.7    # the alpha of such a patch
MIN_FOIL = 150    # px


# ---- one card ------------------------------------------------------------------------------------------------------
CACHE = ""  # --cache <dir>: keep each card's twin cut (the slow step) between runs; never inside the repo


def twin_cut(aq, set_id, name, hints):
    path = os.path.join(CACHE, f"{set_id}-{name}.npz") if CACHE else ""
    if path and os.path.exists(path):
        z = np.load(path)
        return dict(holo=z["holo"], win=z["win"], op=z["op"], alpha=z["alpha"], tex=z["tex"], frame=z["frame"], cue=dict(own=z["own"]))
    r = aq.build(aq_name(set_id, name), hints)
    if path:
        os.makedirs(CACHE, exist_ok=True)
        np.savez_compressed(path, holo=r["holo"], win=r["win"], op=r["op"], alpha=r["alpha"], tex=r["tex"], frame=r["frame"], own=r["cue"]["own"])
    return r


def build(aq, set_id, name, hints):
    r = twin_cut(aq, set_id, name, hints)
    holo = r["holo"]
    added = None
    if set_id == "ecard1":
        alpha = expedition_area(r, name, hints.get(aq_name(set_id, name), {}))
    else:
        alpha = np.asarray(Image.open(shipped_map(set_id, name)).convert("RGBA"))[..., 3].astype(np.float32) / 255
        shipped = alpha
        alpha = kept_ink(r, alpha, WINDOW_HINTS.get(f"{set_id}-{name}", {}))
        added = (alpha - shipped) > 0.3
    tex = r["tex"]
    own = r["cue"]["own"]
    if added is not None and added.any():
        # the twin cut drew no texture on kept-ink ground: its elements are the holo's own dots there
        tex = np.maximum(tex, np.clip((own.astype(np.float32) - DOT_T) / (2.0 * DOT_T), 0, 1) * added)
    seed = SEED * 1000 + int(re.sub(r"\D", "", name)) + {"ecard1": 0, "ecard2": 100, "ecard3": 200}[set_id]
    return finish(r, alpha, tex, own > DOT_T, seed)


def crystal_cut(name):
    """A Crystal's inputs. Its foil map and its flecks are the wotc-crystal family's reviewed maps (make_crystal_maps.py:
    window background, the see-through parts of the crystal drawing at half strength, slot dashes, strip slots, e logo;
    the scan's own sparkle flecks in two halves), its window the card's own (card_window). No plain twin exists."""
    set_id, num = name.split("-")
    holo = np.asarray(Image.open(os.path.join(ROOT, "assets", "cards", set_id, f"{num}.webp")).convert("RGB").resize((W, H), Image.LANCZOS))
    spec = importlib.util.spec_from_file_location("cm", os.path.join(HERE, "..", "wotc-crystal", "make_crystal_maps.py"))
    cm = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(cm)
    old = np.asarray(Image.open(cm.WIN).convert("RGBA").resize((W, H)))[..., 3].astype(np.float32) / 255
    win = cm.card_window(holo, old) > 0.5
    d = os.path.join(ROOT, "assets", "foil", "fam", "wotc-crystal")
    rd = lambda kind: np.asarray(Image.open(os.path.join(d, f"{name}-{kind}-v1.webp")).convert("RGBA"))[..., 3].astype(np.float32) / 255
    fl = np.maximum(rd("dots-a"), rd("dots-b"))
    r = dict(holo=holo, win=win, cue=dict(own=(fl * 255).astype(np.uint8)), twin=None)
    seed = SEED * 1000 + int(num) + {"ecard2": 300, "ecard3": 400}[set_id]
    return finish(r, rd("foil"), fl, fl > 0.5, seed, glow=False)


def finish(r, alpha, tex, own_pts, seed, glow=True):
    """Area and dots from a card's foil map and printed elements (all four sets; glow=False for maps that already carry
    each element's halo, the Crystals' fleck maps)."""
    holo = r["holo"]
    alpha = cv2.GaussianBlur(alpha, (0, 0), 0.6)
    # pale ink over the foil (a ghost drawing, a white mist, a background that keeps part of its white underlay) mirrors
    # little and blows white under a dodge: Skyridge Magneton H18's printed ghost Magnemites read as a second Pokemon
    # when lit. The window's foil falls off over pale ink (the scan's lightness with its dots taken out).
    lum = cv2.cvtColor(holo, cv2.COLOR_RGB2GRAY).astype(np.float32) / 255
    smooth = cv2.GaussianBlur(cv2.medianBlur((lum * 255).astype(np.uint8), 7).astype(np.float32) / 255, (0, 0), 2.0)
    t = np.clip((smooth - PALE_LO) / (PALE_HI - PALE_LO), 0, 1)
    pale = 1.0 - PALE_CUT * t * t * (3 - 2 * t)
    win = r["win"]
    alpha0 = alpha
    alpha = np.where(win, alpha * pale, alpha)
    own = r["cue"]["own"]
    have = own_pts & (alpha0 > 0.5)
    tex = tex * (alpha0 > 0.3)
    # black / deep ink over the foil dims the invented elements a little (the CSS flashes them only near the lamp)
    d = np.clip((smooth - DARK_LO) / (DARK_HI - DARK_LO), 0, 1)
    extra = sprinkle(alpha0, have, seed) * (DARK_FLOOR + (1 - DARK_FLOOR) * d * d * (3 - 2 * d))
    core = np.clip(np.maximum(tex, extra), 0, 1)
    # a lit element glints wider than its printed size (the lamp photos): a soft halo of GLOW_PX round each one
    halo = cv2.GaussianBlur(core, (0, 0), GLOW_PX) * GLOW_GAIN if glow else core
    dots = np.clip(np.maximum(core, halo), 0, 1) * (alpha0 > 0.3)
    return dict(r=r, holo=holo, alpha=alpha, dots=dots, own=own, have=have, extra=extra)


# ---- the per-card numbers -------------------------------------------------------------------------------------------
def measure(aq, set_id, name, b):
    """What the scan already shows, on the window's foil ground (the elements left out), against its plain twin."""
    holo8 = b["holo"]
    holo = holo8.astype(np.float32) / 255
    win = b["r"]["win"]
    foil = (b["alpha"] > 0.5) & win
    pts = cv2.dilate(b["have"].astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
    ground = foil & ~pts
    if ground.sum() < 200:
        ground = foil
    lum = holo @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    lg = float(np.median(lum[ground]))
    p25 = float(np.percentile(lum[ground], 25))
    # the share of the ground a colour-dodge lifts most: dark but not black ink (a black sky cannot move, a pale one is light)
    mid = float(((lum[ground] > 0.06) & (lum[ground] < 0.3)).mean())
    white = float((lum[ground] > 0.78).mean())
    cover = float(b["have"][foil].mean()) if foil.sum() > 200 else 0.0
    # how much of the foil the lit elements cover (the dots map, halos included, over the area map)
    dens = float((b["dots"] * b["alpha"]).sum() / max(1e-3, b["alpha"].sum()))
    if set_id == "crystal":
        # no plain twin: no weak-foil cut (dl at its full level) and the set's median baked detail (no -photo cut;
        # the Crystal scans carry their flecks no more than the other e-Card holo scans)
        return dict(lg=lg, white=white, cover=cover, dl=12.0, baked=PHOTO_KNEE, p25=p25, mid=mid, dens=dens)
    twin, _ = aq.register(holo8, aq.load(aq.PAIR[aq_name(set_id, name)]))
    la = cv2.cvtColor(cv2.medianBlur(holo8, 5), cv2.COLOR_RGB2LAB).astype(np.float32)
    lb = cv2.cvtColor(cv2.medianBlur(twin, 5), cv2.COLOR_RGB2LAB).astype(np.float32)
    dl = float(np.median((lb[..., 0] - la[..., 0])[foil])) * 100 / 255  # bare foil scans darker than the twin's paper

    def fine(img):
        g = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY).astype(np.float32)
        return np.abs(g - cv2.GaussianBlur(g, (0, 0), 2))
    # the sparkle the scanner already caught: the ground's fine detail against the twin's (median of the set ~2.4)
    baked = float(np.median(fine(holo8)[foil]) / max(1e-3, np.median(fine(twin)[foil])))
    return dict(lg=lg, white=white, cover=cover, dl=dl, baked=baked, p25=p25, mid=mid, dens=dens)


def clamp(v, lo, hi):
    return float(min(hi, max(lo, v)))


def tune(m):
    """The recipe's per-card numbers from the measurements (see the module docstring)."""
    # a scan that already shows its sparkle (fine detail far above its twin's) gets less added sparkle
    photo = clamp(1.0 - PHOTO_K * (m["baked"] - PHOTO_KNEE), 0.5, 1.0)
    # weak foil: the ground scans no darker than the twin (white underlay kept, Aquapolis Hypno H12 / Magneton H16)
    # (a black sky scans black on both prints, so only a pale ground counts)
    weak = clamp(m["dl"] / 12.0, 0.5, 1.0) if m["lg"] > 0.35 else 1.0
    # a dodge lifts dark-but-not-black ink most (L x g / (1 - g)): a ground whose darker quarter sits well above black
    # (Aquapolis Vileplume H31, Togetic H27, Skyridge Gengar H9: p25 0.21-0.25) gets less grey and less silver, so its
    # darks lift no more than under the old flare
    # in full where most of the ground sits in that band (mid share over MID_KNEE: 0.64-0.9 on those three), at
    # MID_FLOOR where it does not (a ground of mixed ink with the same p25, Skyridge Moltres H20 / Gyarados H10 / Dewgong
    # H6, mid 0.36-0.43, lost shine under the full cut and lifted its darks 3 L* over master with none); up to a mid
    # ground (LIFT_LG: Electrode H7 / Magneton H19, lg 0.40-0.43, lifted 3-5 L* over master)
    lift = max(0.0, m.get("p25", 0.0) - P25_KNEE) if m["lg"] < LIFT_LG else 0.0  # a pale ground is the white-out rule's
    lift *= clamp((m.get("mid", 1.0) - MID_KNEE) / MID_SPAN, MID_FLOOR, 1.0)
    g = clamp(G_DARK - G_SLOPE * max(0.0, m["lg"] - G_KNEE) - 0.5 * m["white"] - G_P25 * lift, G_MIN, G_DARK)
    silver = clamp(S_BASE + S_SLOPE * (S_KNEE - m["lg"]) - S_P25 * lift, S_MIN, S_MAX) * weak
    # the flash of the elements nearest the lamp: full on a dark ground (a dodge cannot lift it), none on a pale one
    # under the lamp the real card flashes whatever the scan caught, so the lit layers keep most of their gain on a
    # photo-like scan (only the resting sparkle takes the full -photo cut): Aquapolis Ampharos H1, Suicune H25 and
    # Skyridge Houndoom H11 lost lit texture against the old flare with spark at 0.5
    # a card whose elements cover more of the foil than any Expedition / Aquapolis / Skyridge holo (DENS_REF; the
    # Crystals' fleck maps, Lugia 149 0.175) lights each one less, or its sky goes white when lit
    dense = clamp(DENS_REF / max(1e-3, m.get("dens", 0.0)), 0.5, 1.0)
    lit = max(photo, PHOTO_LIT) * dense
    pop = clamp(P_MIN + (P_MAX - P_MIN) * (P_KNEE - m["lg"]) / (P_KNEE - P_LO), P_MIN, P_MAX) * (0.85 + 0.15 * max(photo, PHOTO_LIT)) * dense
    spark = clamp(K_DODGE * lit, 0.3, 1.0)
    spark2 = clamp((K_SCREEN + 0.25 * (0.3 - m["lg"])) * lit, 0.3, 1.0)
    rest = clamp(R_BASE * (0.7 + 0.3 * photo), 0.25, 0.6)
    flash = clamp(F_BASE + F_SLOPE * (m["lg"] - F_KNEE), F_BASE, F_MAX)
    far = clamp(FAR_BASE + FAR_SLOPE * (m["lg"] - FAR_KNEE), FAR_BASE, FAR_MAX)
    return dict(g=round(g, 3), silver=round(silver, 3), spark=round(spark, 3), spark2=round(spark2, 3), rest=round(rest, 3),
                pop=round(pop, 3), flash=round(flash, 3), far=round(far, 3))


PHOTO_K, PHOTO_KNEE = 0.09, 2.6
G_DARK, G_SLOPE, G_KNEE, G_MIN = 0.72, 0.7, 0.3, 0.3
# the screened silver core lifts black: the shine gate measured dark skies 3-7 L* hazier than the old flare with a steep
# slope (Aquapolis Vileplume H31, Bellossom H5, Skyridge Gengar H9), and Skyridge Alakazam H1 PSA 10 keeps its black sky
# black, so the core rises only gently as the ground darkens and stops at S_MAX
S_BASE, S_SLOPE, S_KNEE, S_MIN, S_MAX = 0.22, 0.3, 0.3, 0.1, 0.3
K_DODGE, K_SCREEN, R_BASE = 1.0, 1.0, 0.5
P25_KNEE, G_P25, S_P25, MID_KNEE, MID_SPAN, MID_FLOOR, LIFT_LG = 0.15, 1.4, 0.8, 0.45, 0.2, 0.3, 0.44
PHOTO_LIT = 0.8
DENS_REF = 0.105  # just over the densest of the 96 e-Card holos (Aquapolis Bellossom H5, 0.103)
# a mid ground (Aquapolis Espeon H9, Skyridge Articuno H3: lg 0.45) still flashes its elements under the lamp
P_MIN, P_MAX, P_KNEE, P_LO = 0.45, 1.0, 0.6, 0.25
F_BASE, F_SLOPE, F_KNEE, F_MAX = 0.62, 0.8, 0.25, 0.9
FAR_BASE, FAR_SLOPE, FAR_KNEE, FAR_MAX = 0.5, 1.6, 0.3, 0.8


def qa(name, b, path):
    holo = b["holo"].astype(np.float32)
    v = holo.copy()
    a = b["alpha"][..., None]
    v = v * (1 - 0.45 * a) + np.array([0, 230, 255]) * 0.45 * a
    edge = cv2.Canny(((b["alpha"] > 0.5) * 255).astype(np.uint8), 50, 150) > 0
    v[edge] = [40, 255, 40]
    d = np.zeros_like(holo)
    d[..., 0] = b["dots"] * 255
    d[..., 1] = b["dots"] * 255 * (b["extra"] < 0.05)
    d[..., 2] = b["dots"] * 255 * (b["extra"] < 0.05)
    img = np.concatenate([holo[80:430], v[80:430], d[80:430]], axis=1)
    Image.fromarray(img.astype(np.uint8)).save(path)


# ---- writing -------------------------------------------------------------------------------------------------------
ASSET_SUFFIX = "-v1"
FORCE = False


def asset_paths(set_id, name):
    fam, prefix = SETS[set_id]["fam"], SETS[set_id]["prefix"]
    d = os.path.join(ROOT, "assets", "foil", "fam", fam)
    return (os.path.join(d, f"{prefix}{name}-area{ASSET_SUFFIX}.webp"), os.path.join(d, f"{prefix}{name}-dots{ASSET_SUFFIX}.webp"))


def save_alpha(a, path):
    """A white RGBA WebP whose alpha is `a` (lossless: masks)."""
    if os.path.exists(path):
        rel = os.path.relpath(path, ROOT)
        tracked = subprocess.run(["git", "-C", ROOT, "cat-file", "-e", f"origin/master:{rel}"], capture_output=True).returncode == 0
        if tracked or not FORCE:
            raise SystemExit(f"{path} exists: never overwrite a shipped asset (raise ASSET_SUFFIX); --force redraws this branch's own unshipped files")
    al = (np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)
    rgb = np.full((H, W, 3), 255, np.uint8)
    Image.fromarray(np.dstack([rgb, al]), "RGBA").save(path, "WEBP", lossless=True, method=6)


TUNE_JS = os.path.join(ROOT, "js", "fam", "wotc-ecard-tune.js")


def write_tune(table):
    lines = [
        "/**",
        " * Per-card numbers of the e-Card holo (Expedition ecard1 1-32, Aquapolis and Skyridge H1-H32), GENERATED by",
        " * .claude/skills/card-textures/scripts/fam/wotc-ecard-holo/make_ecard_holo.py from each card's scan: do not edit by hand.",
        " * g: the colour-dodge grey at the lamp (falls as the scan's foil ground gets paler, so a pale window does not blow white);",
        " * silver: the screened silver core (rises a little as the ground darkens, capped so a black sky stays black);",
        " * spark / spark2: the printed elements lit by the dodge / the screened elements; rest: the resting foil ground;",
        " * pop: the flash of the elements nearest the lamp (strong on a dark ground, weaker on a pale one);",
        " * flash: the grey under that flash's rainbow (rises on a paler ground so a lit element stands out from it);",
        " * far: how much of the lit elements' rainbow the far side of the window keeps (more on a paler ground).",
        " * A scan that already carries its foil (more fine detail than its plain twin) gets less sparkle (the -photo idea, measured).",
        " */",
        "export const ECARD_TUNE = {",
    ]
    for k in sorted(table, key=lambda k: (k.split("-")[0], int(re.sub(r"\D", "", k.split("-")[1])))):
        t = table[k]
        lines.append(f'  "{k}": {{ g: {t["g"]}, silver: {t["silver"]}, spark: {t["spark"]}, spark2: {t["spark2"]}, rest: {t["rest"]}, pop: {t["pop"]}, flash: {t["flash"]}, far: {t["far"]} }},')
    lines += ["};", ""]
    with open(TUNE_JS, "w") as f:
        f.write("\n".join(lines))


BEGIN = "/* ==== e-Card holo (Expedition, Aquapolis, Skyridge): GENERATED"
END = "/* ==== end of the generated e-Card holo"
HEADER = """/*
 * Holo family {fam}: {setname} ({set_id}) Rare Holos H1-H32.
 *
 * Scope: {set_id} Rare Holo H1-H32 (`wotc-ecard`); Crystals belong to wotc-crystal, the reverse to wotc-expedition.
 * Cards: the faces js/fam/{fam}.js claims; it adds `fam-{fam} ec-holo` to them, and every rule below is scoped to it.
 * Specificity: body.fx-holo.fx-holo.fx-holo .tcg.era-wotc.(x5).fam-{fam}.(x4).ec-holo beats the era sheets (this
 * sheet loads after them). The whole recipe is the e-Card holo shared with wotc-expedition and the other e-Card set,
 * generated from one template (holo retouch round, 2026-12-01); its notes are in the block below.
 */

"""


CRYSTAL_HEADER = """/*
 * Holo family wotc-crystal: Crystal Pokemon (Aquapolis ecard2 148-150, Skyridge ecard3 145-150).
 *
 * Scope: the nine `wotc-crystal` holo faces; their reverse holos (Skyridge only) are wotc-expedition's.
 * Cards: the faces js/fam/wotc-crystal.js claims; it adds `fam-wotc-crystal ec-holo` to them, and every rule below is
 * scoped to it. Specificity: body.fx-holo.fx-holo.fx-holo .tcg.era-wotc.(x5).fam-wotc-crystal.(x4)[.ec-holo] beats the
 * era sheets (this sheet loads after them).
 *
 * The real card (PSA 10 tilt clips of Golem 148 next to its reverse, Lugia, Nidoking, Ho-Oh, Kabutops; Elite Fourum's
 * PSA 9 Lugia at 1920 px; /mnt/project-files/holo-remaster/wotc-crystal/refs/ and the holo retouch round's SOURCES.txt):
 * an ordinary e-Card HOLO. Its cosmos foil shows in the art window's background, the see-through parts of the "crystal"
 * drawing, the slot dashes, the strip's 13 slots and the e logo; the Pokemon, the frame, the name bar, the text box and
 * the Crystal Type banner are matte. So since the holo retouch round (2026-12-02) it runs the e-Card holo of Expedition,
 * Aquapolis and Skyridge, generated from one template by
 * .claude/skills/card-textures/scripts/fam/wotc-ecard-holo/make_ecard_holo.py, on maps drawn from the family's reviewed
 * foil / fleck maps (make_crystal_maps.py). Below: the reset of what the era recipe puts on each layer, then the recipe.
 */

"""


def prefix(fam, extra=""):
    return "body.fx-holo.fx-holo.fx-holo .tcg" + ".era-wotc" * 5 + f".fam-{fam}" * 4 + extra + ".ec-holo"


def write_css():
    with open(os.path.join(HERE, "recipe.css.tmpl")) as f:
        tmpl = f.read()
    for set_id, setname in (("ecard1", "Expedition"), ("ecard2", "Aquapolis"), ("ecard3", "Skyridge"), ("crystal", "Crystal")):
        fam = SETS[set_id]["fam"]
        block = tmpl.replace("{{P}}", prefix(fam, ".exp-holo" if set_id == "ecard1" else ""))
        path = os.path.join(ROOT, "css", "holo", "fam", f"{fam}.css")
        with open(path) as f:
            old = f.read()
        if BEGIN in old:
            a = old.index(BEGIN)
            b = old.index("\n", old.index(END)) + 1
            text = old[:a] + block + old[b:]
        elif set_id == "ecard1":
            a = old.index("/* ==== Expedition Rare Holo (ecard1 1-32)")
            text = old[:a] + block
        elif set_id == "crystal":
            # keep the sheet's reset of what the era's Crystal recipe (the reverse's body mirror) puts on each layer
            a = old.index("/* ---- .foil: the sky's own glow")
            text = CRYSTAL_HEADER + old[old.index("/* ---- reset what the era recipe"):a] + block
        else:
            text = HEADER.format(fam=fam, setname=setname, set_id=set_id) + block
        with open(path, "w") as f:
            f.write(text)
        print("wrote", path)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--sets", default="ecard1,ecard2,ecard3")
    ap.add_argument("--cards", default="")
    ap.add_argument("--qa", default="")
    ap.add_argument("--write", action="store_true", help="assets (new names only) and the tune module")
    ap.add_argument("--css", action="store_true", help="write the recipe into the three family sheets")
    ap.add_argument("--measure", default="", help="measurements JSON to write (and reuse with --tune-only)")
    ap.add_argument("--tune-only", action="store_true", help="re-derive the tune module from --measure without redrawing")
    ap.add_argument("--cache", default="", help="a scratch dir to keep the twin cuts in between runs")
    ap.add_argument("--sam", default="", help="SAM2 ONNX model dir (for hinted figure cuts); never inside the repo")
    ap.add_argument("--force", action="store_true", help="redraw files this branch drew that origin/master does not have")
    args = ap.parse_args()
    global FORCE, CACHE, SAM_DIR
    FORCE = args.force
    SAM_DIR = args.sam
    CACHE = args.cache
    if args.css:
        write_css()
    meas = {}
    if args.tune_only:
        with open(args.measure) as f:
            meas = json.load(f)
    else:
        aq = load_aq()
        for set_id in [x for x in args.sets.split(",") if x in SETS]:
            hints = configure(aq, set_id) if set_id != "crystal" else {}
            names = [c for c in args.cards.split(",") if c] or SETS[set_id]["names"]
            names = [n for n in names if n in SETS[set_id]["names"]]
            for name in names:
                b = crystal_cut(name) if set_id == "crystal" else build(aq, set_id, name, hints)
                m = measure(aq, set_id, name, b)
                key = name if set_id == "crystal" else f"{set_id}-{name}"
                meas[key] = m
                print(f"{key}: foil {float((b['alpha'] > 0.5).mean()):.3f} own {int(b['have'].sum())} sprinkle {int((b['extra'] > 0.3).sum())} "
                      f"lg {m['lg']:.2f} white {m['white']:.2f} cover {m['cover']:.3f} dl {m['dl']:.1f} baked {m['baked']:.2f}", flush=True)
                if args.qa:
                    os.makedirs(args.qa, exist_ok=True)
                    qa(name, b, os.path.join(args.qa, f"{key}.png"))
                if args.write:
                    pa, pd = asset_paths(set_id, name)
                    save_alpha(b["alpha"], pa)
                    save_alpha(b["dots"], pd)
        if args.measure:
            with open(args.measure, "w") as f:
                json.dump(meas, f, indent=1)
    if meas and (args.write or args.tune_only):
        table = {k: tune(m) for k, m in meas.items()}
        write_tune(table)
        for k, t in sorted(table.items()):
            print(k, t)


if __name__ == "__main__":
    main()
