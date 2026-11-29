#!/usr/bin/env python3
"""Re-cut booster wrapper art from full-size official renders, by shape.

Why this exists (11-28): the Brilliant Stars, Astral Radiance, Lost Origin and
Silver Tempest wrappers on the site came from pokesymbols.com at ~357 px wide,
flattened onto white, and were cut by a white threshold. Those renders fade the
crimps into the white page, so the threshold chewed the crimps into torn
shreds, ate the white clouds inside the art, and left bits of page at the
bottom. On a phone the set page hero shows the pack ~290 CSS px wide (~870
device px), so a 357 px file is stretched 2.4x and looks soft.

This script:
  * downloads the 780x1429 official wrapper renders (Pokémon's press images,
    reposted losslessly on pocketmonsters.net; TCGplayer and PriceCharting
    serve the same render for the wrapper on each set's single-pack listing);
  * cuts each one by SHAPE, never by colour inside the pack: the side edges are
    fitted as a smooth curve from the body rows, the outline is drawn
    anti-aliased (4x supersampled), and only in the crimp bands (top and bottom
    3.5%) is the white page un-mixed into transparency (colour-to-alpha), so
    the crimps keep their ridges as soft see-through foil with no jagged edge;
  * writes the next free -vN .avif and .png (assets/ is cached for a year:
    never overwrite) and prints the version to set in js/catalog.js.

    python3 scripts/recut_wrapper_art.py            # every set in SOURCES not yet upgraded
    python3 scripts/recut_wrapper_art.py swsh11     # one set (again)
    python3 scripts/recut_wrapper_art.py --check    # flag torn outlines on every pack the catalog uses

--check measures each live pack's outline (top, bottom and sides) against a
median-smoothed copy of itself; a torn crimp or chewed side stands out at
once. Run it after adding pack art (set-building checklist).
"""
from __future__ import annotations

import argparse
import io
import json
import re
import subprocess
import sys
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parents[1]
PACKS = ROOT / "assets" / "packs"
UA = "Mozilla/5.0 (poke-pack art fetch)"
PM = "https://media.pocketmonsters.net/imageboard/30/{}"
AVIF_QUALITY = 72

# set -> wrapper files in catalog wrapper order, from the set's thread on
# pocketmonsters.net/imageboard/30 (Brilliant Stars 5881, Astral Radiance 6006,
# Lost Origin 6094, Silver Tempest 6141, ...). Each was matched to the art the
# site already showed by picture (the threads post wrappers in another order)
# and looked at side by side before it went in. Sets missing here had no
# official render there (Sun & Moon, most XY, older eras, 11-28).
SOURCES: dict[str, list[str]] = {
    "swsh9": ["16359554060034.png", "16359553920012.png", "16359553790028.png", "16359553660086.png"],
    "swsh10": ["16467511960018.png", "16467509840028.png", "1646751006007.png", "16467511380069.png", "16467510610083.png"],
    "swsh11": ["16560138340060.png", "16560138200043.png", "16560138470021.png", "16560137350021.png"],
    "swsh12": ["16614584000060.png", "16614584270023.png", "16614583660030.png", "16614583410058.png"],
    "me6": ["17872617370042.png", "17872616880090.png", "17872617180066.png", "17872616690075.png"],
    "me5": ["17775614450065.png", "1777561426003.png", "17775615110099.png", "1777561466006.png"],
    "me4": ["17733237380044.png", "1773323722002.png", "17733237070042.png", "17733237540010.png"],
    "me3": ["17678839130073.png", "17678842530019.png", "1767884226001.png", "17678838840093.png"],
    "me2pt5": ["17637343980075.png"],
    "me2": ["17570292380083.png", "17570292580080.png", "17570292830079.png", "17570293420089.png"],
    "me1": ["17638236170063.png", "17638236890020.png", "17638236280029.png", "17638236750062.png"],
    "zsv10pt5": ["17465438440091.png"],
    "rsv10pt5": ["17465438700055.png"],
    "sv10": ["17428271840045.png", "17428272170058.png", "17428273720018.png", "17428273920061.png"],
    "sv9": ["1736433580003.png", "17364336390044.png", "17364336710021.png", "17364337390065.png"],
    "sv8": ["1724335610002.png", "17243355960070.png", "17243355470091.png", "1724335531004.png"],
    "sv6": ["17104309260089.png", "17104308410032.png", "17104308230088.png", "17104308090092.png"],
    "sv5": ["17049133180054.png", "17049133040095.png", "17049132910085.png", "1704913277009.png"],
    "sv4pt5": ["17001667460037.png", "17001662150096.png", "17001661850048.png", "17001660840092.png"],
    "sv4": ["16922930400053.png", "16922930240046.png", "16922926860013.png", "16922916500023.png"],
    "sv3": ["1685022258005.png", "16850223820075.png", "16850222750093.png", "16850223520069.png"],
    "sv7": ["17195033780033.png", "1719503155007.png", "17195031350048.png", "17195030980094.png"],
    "sv2": ["16795832540063.png", "16795832170076.png", "16795831950092.png", "16795831340075.png", "16795831040043.png"],
    "sv6pt5": ["17158733980026.png", "17158733830094.png", "17158734260095.png", "17158733130099.png"],
    "sv1": ["16740637330086.png", "16740636880017.png", "16740635720036.png", "16740636030017.png"],
    "sv3pt5": ["16869275620034.png"],
    "swsh12pt5": ["16674835360029.jpg"],
    "swsh8": ["16299874880014.png", "16299875100050.png", "16299875460045.png", "16299875280055.png"],
    "cel25": ["16245428030099.png"],
    "swsh7": ["16233399940036.png", "16233400150024.png", "16233400050074.png", "16233400270075.png"],
    "swsh6": ["16171971280035.png", "16171971500070.png", "16171971940068.png", "16171971060036.png", "16171971720027.png"],
    "swsh5": ["16080426730061.png", "16080426830063.png", "16080426210047.png", "16080426320014.png"],
    "swsh45": ["16070239300098.png", "16070239410071.png", "16070239200094.png", "16070239110035.png"],
    "swsh4": ["15986536200050.png", "15986535790086.png", "1598653549001.png", "15986536000015.png"],
    "swsh2": ["15822968130096.png", "15822967050047.png", "15822966770039.png", "15822967320035.png"],
    "bw8": ["13553397150081.png", "13553396920034.png", "13553397520010.png", "13553380730016.png"],
    "bw6": ["13402345350066.png", "1340234439007.png", "13402345060053.png", "13402344720024.png"],
    "bw4": ["17330862320050.jpg", "17330862100013.jpg", "17330861960013.jpg", "17330861750041.jpg"],
    "bw2": ["17331568230049.jpg", "17331567880096.jpg", "17331566770057.jpg", "17331568070096.jpg"],
    # 11-29 round 4: a full sweep of every thread on the board (2,948 images)
    # by size found these, each matched to the site's art by picture and by eye.
    "bw7": ["13475722250081.png", "13475722930049.png", "13475721820035.png", "13475722580034.png"],
    "xy1": ["13818552810010.jpg", "13818551920022.jpg", "13818549410079.jpg", "13818551360026.jpg"],
    "sm4": ["15098520630031.jpg", "15098520880012.jpg", "15098520350037.jpg", "15098521150098.jpg"],
    "pl1": ["17338437450081.jpg", "17338437110024.jpg", "17338437260032.jpg", "17338436900097.jpg"],
    "sv8pt5": ["17304686660098.png", "17304717000047.png", "17304717450073.png", "1730468637002.png"],
    "swsh1": ["15748648450069.png", "15748648160091.png", "15748648900082.png", "15748648680079.png"],  # thread "Pokémon VMAX"
    "me55": ["17803927020062.png"],
}

CRIMP = 0.035  # crimp band, share of pack height, top and bottom
CRIMP_FLOOR = 0.75  # lowest crimp opacity


# One wrapper at a time, where no full set of renders exists: TCGplayer's
# original product upload (product-images.tcgplayer.com/<id>.jpg) is often the
# official render of one wrapper. set id -> {wrapper index: url}.
TCP = "https://product-images.tcgplayer.com/{}.jpg"
PC = "https://storage.googleapis.com/images.pricecharting.com/{}/1600.jpg"
SINGLES: dict[str, dict[int, str]] = {
    "sv8pt5": {1: TCP.format(593294)},   # Eevee (now in SOURCES too)
    "swsh1": {1: TCP.format(206028)},    # Lapras (now in SOURCES too)
    "pgo": {0: TCP.format(274421)},
    "sm12": {2: TCP.format(199263)},     # Blastoise & Piplup
    "sm9": {1: TCP.format(181699)},      # Gengar & Mimikyu
    "det1": {0: TCP.format(187239)},
    # 11-29 round 4. PriceCharting's 1600.jpg for a set's booster pack is the
    # official 780 px render of one wrapper; the TCGplayer ones below are ~470 px
    # renders (still 1.3x the old 357 px art). Matched by picture, checked by eye.
    "xy9": {1: PM.format("14546042040058.jpg"), 2: PM.format("14546042220039.jpg"), 3: PM.format("14546042140031.jpg")},
    "swsh3": {3: PC.format("646134446776420a26eaee90caaa2a6e19eea8afa7a6143da13d0a7de08d2fd1")},
    "sm8": {3: PC.format("823abfc692f976bfd566d62565d8ae071a47ea3bc0927a2cfc3837c96b8b4aa0")},
    "sm2": {0: PC.format("eb54bd093bc7a8da034c2755b929b88751e683942524ffb39d207c21e19c4cab")},
    "xy8": {3: PC.format("b21e4628b6117efd98dd3bd822dff1eec1278a3f39e59658c489947b59744687")},
    "dp7": {1: PC.format("2d914e9b4377e9835056b3b09ed607153bcd713fc18d774e7cf2156b68c0607d")},
    "ex14": {2: PC.format("bdd8e99764669cb8ea93f3444d12c3e04b97eba096d5f8fcaaf8bafb54421696")},
    "pl4": {2: TCP.format(98594)},       # Arceus, 787 px
    "xy2": {2: PC.format("2767466cdc6bacf9fab60fef4662bfb27498d619e5352c6599e07f7ad5ac8ac3")},
    "sm10": {1: TCP.format(185718)},
    "sm75": {1: TCP.format(173392)},
    "sm6": {0: TCP.format(164297)},
    "sm5": {3: TCP.format(155662)},
    "g1": {0: TCP.format(187238)},
    "sm115": {2: TCP.format(198634)},
    "sm11": {1: TCP.format(191883)},
    "xy3": {1: TCP.format(92169)},
}


def fetch(url: str) -> Image.Image:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=60) as resp:
        return Image.open(io.BytesIO(resp.read())).convert("RGBA")


def cut(img: Image.Image) -> Image.Image:
    # Some renders come with real alpha where the wrapper pinches in at the
    # sides. Read them on white (so a see-through pixel is page, not black ink)
    # and keep their alpha on top of the cut.
    rgba = img.convert("RGBA")
    src_alpha = np.asarray(rgba)[..., 3].astype(np.float32) / 255
    flat = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
    flat.alpha_composite(rgba)
    a = np.asarray(flat.convert("RGB")).astype(np.float32)
    h, w, _ = a.shape
    mn, mx = a.min(2), a.max(2)
    ink = ndi.binary_opening((mn < 238) | ((mx - mn) > 22), iterations=1)
    if (src_alpha < 0.5).mean() > 0.02:
        # The render is already cut out: trust its alpha for the outline, or a
        # white wrapper (151, Celebrations) loses its white edges to the page test.
        ink = src_alpha > 0.5
    rowfrac = ink.mean(1)
    rows = np.where(rowfrac > 0.06)[0]
    top, bot = int(rows[0]), int(rows[-1])
    height = bot - top + 1

    # Side edges: per-row extent of ink, fitted as a smooth curve on the body
    # rows only (the crimps fade out and would drag the fit).
    ys = np.arange(h)
    left = np.full(h, np.nan)
    right = np.full(h, np.nan)
    for y in range(top, bot + 1):
        xs = np.where(ink[y])[0]
        if len(xs) > w * 0.2:
            left[y], right[y] = xs[0], xs[-1]
    b0, b1 = top + int(height * 0.10), bot - int(height * 0.10)

    def fit(edge: np.ndarray) -> np.ndarray:
        ok = ~np.isnan(edge)
        ok[:b0] = False
        ok[b1:] = False
        yy, ee = ys[ok], edge[ok]
        keep = np.abs(ee - ndi.median_filter(ee, 31)) < 2.5
        return np.polyval(np.polyfit(yy[keep], ee[keep], 2), ys)

    lf, rf = fit(left) + 0.7, fit(right) - 0.7

    ss = 4
    yy = (np.arange(h * ss) + 0.5) / ss - 0.5
    xx = (np.arange(w * ss) + 0.5) / ss - 0.5
    ls, rs = np.interp(yy, ys, lf), np.interp(yy, ys, rf)
    inside = (
        (xx[None, :] >= ls[:, None] - 0.5)
        & (xx[None, :] <= rs[:, None] + 0.5)
        & (yy[:, None] >= top - 0.5)
        & (yy[:, None] <= bot + 0.5)
    )
    shape = inside.reshape(h, ss, w, ss).mean((1, 3))

    # Crimp bands: un-mix the white page (colour-to-alpha), eased in.
    band = int(height * CRIMP)
    dist = np.minimum(ys - top, bot - ys).astype(np.float32)
    ramp = np.clip(1 - (dist - band) / (band * 0.3), 0, 1)
    page = ndi.gaussian_filter(np.clip((250 - mn) / 45.0, 0, 1), 0.8)
    # Keep a floor so the crimp is a solid strip with a clean edge: white ridges
    # read as silver foil, not as holes in the pack.
    page = CRIMP_FLOOR + (1 - CRIMP_FLOOR) * page
    see = 1 - ramp[:, None] * (1 - page)  # how much of each pixel is pack, not page
    alpha = shape * see * src_alpha
    # Un-mix only the page white. The outline's anti-aliasing is coverage, not
    # white, so un-mixing it too would darken the pack's side edges into a line.
    al = np.clip(see, 1e-3, 1)[..., None]
    col = np.clip((a - (1 - al) * 255) / al, 0, 255)
    col = np.where(alpha[..., None] > 0.02, col, 0)
    out = Image.fromarray(np.dstack([col, alpha * 255]).astype(np.uint8), "RGBA")
    return out.crop(out.getbbox())


def catalog_arts() -> dict[str, list[str]]:
    """set id -> current wrapper art (.avif) in catalog order."""
    js = (
        "const m = await import(process.argv[1]); const out = {};"
        "const walk = (o) => { if (!o || typeof o !== 'object') return;"
        " if (o.id && Array.isArray(o.wrappers) && o.wrappers[0]?.art) { out[o.id] = o.wrappers.map(w => w.art); return; }"
        " for (const v of Object.values(o)) if (typeof v === 'object') walk(v); };"
        "for (const v of Object.values(m)) walk(v); console.log(JSON.stringify(out));"
    )
    out = subprocess.run(["node", "--input-type=module", "-e", js, (ROOT / "js" / "catalog.js").as_uri()],
                         capture_output=True, text=True, check=True).stdout
    return json.loads(out)


def split_version(path: str) -> tuple[str, int]:
    """assets/packs/sv3/charizard-v2.avif -> ("assets/packs/sv3/charizard", 2); no -vN counts as 1."""
    m = re.fullmatch(r"(.*?)(?:-v(\d+))?\.avif", path)
    return m.group(1), int(m.group(2) or 1)


def wire(set_id: str, old: list[str], new: list[str], version: int) -> None:
    """Point js/catalog.js at the new files."""
    cat = ROOT / "js" / "catalog.js"
    src = cat.read_text()
    start = src.index(f'  id: "{set_id}",')
    end = src.index("\n};", start)
    block = src[start:end]
    call = re.search(r'boosterWrappers\("' + re.escape(set_id) + r'", \[(.*?)\]\s*(?:,\s*(\d+))?\s*\)', block, re.S)
    if call:
        faces = re.sub(r",\s*v:\s*\d+", "", call.group(1))
        block = block[:call.start()] + f'boosterWrappers("{set_id}", [{faces}], {version})' + block[call.end():]
    elif all(o not in block for o in old):
        # Paths built from a template, like `assets/packs/sv3/${id}-v2.avif`.
        v_old = split_version(old[0])[1]
        suffix = f"-v{v_old}" if v_old > 1 else ""
        for ext in (".avif", ".png"):
            hits = block.count(f"{suffix}{ext}`")
            if hits != 1:
                raise SystemExit(f"{set_id}: can't place the new version in js/catalog.js; wire it by hand")
            block = block.replace(f"{suffix}{ext}`", f"-v{version}{ext}`")
    else:
        for o, n in zip(old, new):
            for ext in (".avif", ".png"):
                oo, nn = o[:-5] + ext, n[:-5] + ext
                if oo not in block:
                    raise SystemExit(f"{set_id}: can't find {oo} in js/catalog.js; wire it by hand")
                block = block.replace(oo, nn)
    cat.write_text(src[:start] + block + src[end:])


def recut(set_id: str, arts: list[str]) -> None:
    ids = SOURCES[set_id]
    if len(ids) != len(arts):
        raise SystemExit(f"{set_id}: {len(ids)} sources for {len(arts)} wrappers")
    version = max(split_version(a)[1] for a in arts) + 1
    for a in arts:  # never overwrite: bump past anything already on disk
        stem = split_version(a)[0]
        while (ROOT / f"{stem}-v{version}.avif").exists() or (ROOT / f"{stem}-v{version}.png").exists():
            version += 1
    new = []
    for a, fid in zip(arts, ids):
        art = cut(fetch(PM.format(fid)))
        dest = ROOT / f"{split_version(a)[0]}-v{version}"
        art.save(dest.with_suffix(".avif"), "AVIF", quality=AVIF_QUALITY)
        art.save(dest.with_suffix(".png"), optimize=True)
        new.append(dest.with_suffix(".avif").relative_to(ROOT).as_posix())
        print(f"{new[-1]}  {art.width}x{art.height}  {dest.with_suffix('.avif').stat().st_size // 1024} KB avif")
    wire(set_id, arts, new, version)


def recut_one(set_id: str, k: int, art: str, url: str) -> None:
    """Upgrade wrapper k of a boosterWrappers() set and give that face its own `v:`."""
    stem = split_version(art)[0]
    version = split_version(art)[1] + 1
    while (ROOT / f"{stem}-v{version}.avif").exists() or (ROOT / f"{stem}-v{version}.png").exists():
        version += 1
    img = cut(fetch(url))
    if img.width > 900:  # match the 780 px renders; a 1400 px PNG is 4 MB
        img = img.resize((780, round(img.height * 780 / img.width)), Image.LANCZOS)
    dest = ROOT / f"{stem}-v{version}"
    img.save(dest.with_suffix(".avif"), "AVIF", quality=AVIF_QUALITY)
    img.save(dest.with_suffix(".png"), optimize=True)
    print(f"{dest.with_suffix('.avif').relative_to(ROOT)}  {img.width}x{img.height}")
    cat = ROOT / "js" / "catalog.js"
    src = cat.read_text()
    start = src.index(f'boosterWrappers("{set_id}", [')
    end = src.index("]", start)
    faces = list(re.finditer(r"\{ id: [^\n]*?\}", src[start:end]))
    face = faces[k]
    body = re.sub(r",\s*v:\s*\d+", "", face.group(0)[:-1].rstrip())
    new = f"{body}, v: {version} }}"
    a, b = start + face.start(), start + face.end()
    cat.write_text(src[:a] + new + src[b:])


# ---------------------------------------------------------------- check

def roughness(path: Path) -> dict:
    a = np.asarray(Image.open(path).convert("RGBA"))[..., 3] > 16  # the silhouette; see-through crimp ridges are texture
    h, w = a.shape
    cols, rows = np.where(a.any(0))[0], np.where(a.any(1))[0]
    c0, c1 = cols[0] + int(w * 0.08), cols[-1] - int(w * 0.08)
    r0, r1 = rows[0] + int(h * 0.10), rows[-1] - int(h * 0.10)
    scale = w / 360  # judge every pack as if it were 360 px wide

    def rough(prof) -> float:
        prof = np.asarray(prof, float)
        return float(np.mean(np.abs(prof - ndi.median_filter(prof, 15)))) / scale

    return {
        "top": rough([np.argmax(a[:, c]) for c in range(c0, c1)]),
        "bottom": rough([h - 1 - np.argmax(a[::-1, c]) for c in range(c0, c1)]),
        "sides": (rough([np.argmax(a[y]) for y in range(r0, r1)])
                  + rough([w - 1 - np.argmax(a[y, ::-1]) for y in range(r0, r1)])) / 2,
    }


def live_packs() -> list[Path]:
    js = (
        "const m = await import(process.argv[1]); const seen = new Set();"
        "const walk = (o) => { if (!o || typeof o !== 'object') return;"
        " for (const v of Object.values(o)) { if (typeof v === 'string' && /^assets\\/packs\\/.*\\.png$/.test(v)) seen.add(v);"
        " else if (typeof v === 'object') walk(v); } };"
        "for (const v of Object.values(m)) walk(v); console.log(JSON.stringify([...seen]));"
    )
    out = subprocess.run(["node", "--input-type=module", "-e", js, (ROOT / "js" / "catalog.js").as_uri()],
                         capture_output=True, text=True, check=True).stdout
    return [ROOT / p for p in json.loads(out)]


def check() -> int:
    bad = []
    for p in live_packs():
        if not p.exists():
            continue
        r = roughness(p)
        # Clean cuts measure 0.0-0.15 here; the torn Silver Tempest crimps measured 1-4; dp5 pack-2 (a real photo with a bent crimp) measures 0.30.
        if r["top"] > 0.35 or r["bottom"] > 0.35 or r["sides"] > 0.2:
            bad.append((p.relative_to(ROOT).as_posix(), r))
    for p, r in bad:
        print(f"torn outline: {p}  top {r['top']:.2f} bottom {r['bottom']:.2f} sides {r['sides']:.2f}")
    print(f"{len(bad)} pack(s) with a torn outline")
    return 1 if bad else 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("sets", nargs="*")
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--singles", action="store_true", help="upgrade the single wrappers in SINGLES")
    args = ap.parse_args()
    if args.check:
        return check()
    arts = catalog_arts()
    if args.singles:
        for s, picks in SINGLES.items():
            for k, url in picks.items():
                # Under 600 px and not already one of these (sm12's own render is 543 px).
                if Image.open(ROOT / arts[s][k].replace(".avif", ".png")).width < 420:
                    recut_one(s, k, arts[s][k], url)
        return 0
    for s in args.sets or SOURCES:
        # With no sets named, only wrappers not yet upgraded (still under 600 px).
        if not args.sets and Image.open(ROOT / arts[s][0].replace(".avif", ".png")).width >= 600:
            continue
        recut(s, arts[s])
    return 0


if __name__ == "__main__":
    sys.exit(main())
