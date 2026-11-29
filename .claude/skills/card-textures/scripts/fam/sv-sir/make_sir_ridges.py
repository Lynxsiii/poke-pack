#!/usr/bin/env python3
"""Draw the sv-sir family's ridge maps: TCG Live's etch at its native size with only its engraved lines left.

Noah, 2026-11-28, of the Scarlet & Violet SIRs: "the sparkles or dots on the holo take away from the texture as i dont
see the texture too much". The family drew the engraving through the shipped etch maps, which are 400 x 559: Live's
fingerprint lines are about 3.6 px apart at Live's own 733 px, so at 400 px they are under two pixels apart and
resample into grey blotches. Nothing lit through them can read as fine lines, which is why two attempts to swap the
glitter for "the etch" made the cards less holo (2026-11-28). This draws each card's ridge map from Live's native
733 x 1024 etch instead, the way scripts/fam/me-sir/make_sir_ridges.py does from the 400 px map:

- the etch minus its own blur (a high-pass: a line stands above its neighbourhood, the inside of a solid shape does
  not), scaled so the ridge field averages RIDGE_MEAN;
- Live's solid white shapes (a trainer's face and hands, the lettering, the name plate), and their rims, taken out:
  lit, they would bleach a face;
- the scan's black ink cut (the keep-dark pass of make_sir_masks.py), so the text and line art stay black.

English faces whose data still points at Live's own etch (`<n>-etch.webp`, `<n>-etch-live.webp`) read the native PNG
from the lab cache, which scripts/fetch_foil_maps.py fills (the numbered sets need `--key sv1`, `--key sv3-5` ...):

    python3 .claude/skills/card-textures/scripts/fetch_foil_maps.py --set sv8 --key sv8 --cards 236,237
    python3 .claude/skills/card-textures/scripts/fam/sv-sir/make_sir_ridges.py               # every claimed face
    python3 .claude/skills/card-textures/scripts/fam/sv-sir/make_sir_ridges.py --preview /tmp/x --ids sv8-239

Japanese faces (and an English print on a moved map, Moltres' stamped `-a1`) wear an English twin's 400 px map moved
onto their own scan with the English lettering painted out (jp_twin_maps.py): Live's native file would bring the
English text back, so they are drawn from the shipped map, at its size.

Writes assets/foil/fam/sv-sir/<set>/<n>-ridge-v1.webp (white, alpha = the ridges). Never overwrites a file: a redraw
takes a new --suffix and the module's suffix.
"""
import argparse
import importlib.util
import json
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import find_objects, gaussian_filter, label, maximum_filter

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[5]
CACHE = HERE.parents[2] / "lab" / "cache"
OUT = ROOT / "assets" / "foil" / "fam" / "sv-sir"
SV_ID = re.compile(r"^[zrj]?sv\d")
V_LO, V_HI, C_LO, C_HI = 0.10, 0.22, 0.05, 0.13  # black ink, as make_sir_masks.py
FLOOR = 22  # TCG Live's "not etched" grey
RIDGE_MEAN = 0.28
GAIN = 4.5


def faces():
    """Every claimed SV SIR face: (id, set, number, scan, shipped etch map, native etch PNG or None)."""
    for f in sorted((ROOT / "data").glob("*.json")):
        try:
            d = json.loads(f.read_text(encoding="utf-8"))
        except Exception:
            continue
        cards = d if isinstance(d, list) else d.get("cards", []) if isinstance(d, dict) else []
        for c in cards:
            if not isinstance(c, dict) or not SV_ID.match(str(c.get("id", ""))) or c.get("reverse") or c.get("pattern"):
                continue
            if (c.get("foilAs") or c.get("rarity")) != "Special Illustration Rare" or c.get("finish") == "scodix":
                continue
            if not c.get("etchMap") or not c.get("foilMap"):
                continue
            set_id, n = f.stem, str(c["number"])
            native = None
            # a stamped print (208-stamp) that wears its plain print's Live etch reads that print's native file
            base_n = n.split("-")[0]
            if re.search(rf"/({re.escape(n)}|{re.escape(base_n)})-etch(-live)?\.webp$", c["etchMap"]) and not c.get("etchDrawn"):
                m = re.search(r"/([^/]+?)-etch(-live)?\.webp$", c["etchMap"])
                p = CACHE / set_id / f"{m.group(1)}.etch.png"
                native = p if p.exists() else None
            # a stamped print (number `229-stamp`) hands over its own foil map, which holds the stamp's hole
            stamped = ROOT / c["foilMap"] if "-" in n and Path(c["foilMap"]).stem == n else None
            yield c["id"], ROOT / c["image"], ROOT / c["etchMap"], native, stamped


def load_etch(shipped: Path, native: Path | None) -> np.ndarray:
    """The etch as 0..1: Live's native PNG (luminance x alpha, floor stretched) or the shipped alpha map."""
    if native is not None:
        a = np.asarray(Image.open(native).convert("RGBA"), dtype=np.float32)
        lum = (0.2126 * a[..., 0] + 0.7152 * a[..., 1] + 0.0722 * a[..., 2]) * a[..., 3] / 255
        return np.clip((lum - FLOOR) / (255 - FLOOR), 0, 1)
    return np.asarray(Image.open(shipped).convert("RGBA").split()[3], dtype=np.float32) / 255


def _knockout():
    spec = importlib.util.spec_from_file_location("stamp_knockout", HERE.parents[1] / "stamp_knockout.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _alpha(p: Path, size: tuple[int, int]) -> np.ndarray:
    return np.asarray(Image.open(p).convert("RGBA").split()[3].resize(size, Image.LANCZOS), np.float32) / 255


def stamp_cuts(stamped: list[tuple[str, Path, Path]]) -> dict[str, np.ndarray]:
    """{id: 0..1 stamp alpha on the 600 x 838 scan} for stamped prints (number `229-stamp`), given (id, stamped
    scan, the print's own foil map). Live's etch runs straight under a stamp, so without this the resting lines
    would be drawn over it; the stamp is found the way stamp_knockout.py found it:

    1. its hole in the print's foil map (stamp_knockout cut it out of the plain print's `<n>.webp` to make
       `<n>-stamp.webp`): the two maps differenced, the largest stamp-sized blob in the stamp zone;
    2. where the stamp sits on art that is not foil there is no hole (Moltres 229-stamp), so the stamp is placed
       by matching the set's other stamps (the holes found in step 1) against the stamped scan.
    """
    if not stamped:
        return {}
    sk = _knockout()
    W, H = sk.SCAN
    x0, y0, x1, y1 = sk.ZONES["stamp"]

    def scan_of(p: Path) -> np.ndarray:
        return np.asarray(Image.open(p).convert("RGB").resize((W, H), Image.LANCZOS), np.float32)

    def hole(fmap: Path):
        m = re.fullmatch(r"(\d+)-[a-z][a-z0-9-]*", fmap.stem)
        plain = fmap.with_name(f"{m.group(1)}.webp") if m else None
        if plain is None or not plain.exists() or not fmap.exists():
            return None
        diff = gaussian_filter(np.clip(_alpha(plain, (W, H)) - _alpha(fmap, (W, H)), 0, 1), 2)
        lab, _ = label(diff > 0.25)
        best = None
        for i, sl in enumerate(find_objects(lab), start=1):
            px = int((lab[sl] == i).sum())
            cy, cx = (sl[0].start + sl[0].stop) / 2 / H, (sl[1].start + sl[1].stop) / 2 / W
            if 0.002 * W * H <= px <= 0.12 * W * H and x0 <= cx <= x1 and y0 <= cy <= y1 and (best is None or px > best[0]):
                best = (px, i, sl)
        if best is None:
            return None
        _, i, sl = best
        return (lab == i).astype(np.float32), [sl[1].start, sl[0].start, sl[1].stop - sl[1].start, sl[0].stop - sl[0].start]

    # templates: every set-stamped print of the set with a hole in its map, whatever its rarity (the Destined Rivals
    # stamp on Moltres 229-stamp, an SIR, is matched from Ethan's Ho-Oh 208-stamp's and Kangaskhan 31-stamp's)
    templates: dict[str, list[dict]] = {}
    for set_id in sorted({cid.split("-")[0] for cid, _, _ in stamped}):
        f = ROOT / "data" / f"{set_id}.json"
        d = json.loads(f.read_text(encoding="utf-8")) if f.exists() else []
        for c in d if isinstance(d, list) else d.get("cards", []):
            n = str(c.get("number", ""))
            if not re.fullmatch(r"\d+-stamp", n) or not c.get("foilMap") or Path(c["foilMap"]).stem != n or not c.get("image"):
                continue
            got = hole(ROOT / c["foilMap"])
            if got:
                templates.setdefault(set_id, []).append(sk.template_from(scan_of(ROOT / c["image"]), got[0], got[1], c["id"]))
    cuts = {}
    for cid, scan, fmap in stamped:
        got = hole(fmap)
        if got:
            cuts[cid] = got[0]
            continue
        # each of the set's stamps placed on its own; a soft re-scan (Moltres' is not the plain print's source)
        # matches every template weakly, so two templates that agree on the place count as a find
        b, strict, sk.MATCH_MIN = scan_of(scan), sk.MATCH_MIN, 0.2
        found = [r for r in (sk.by_template(b, "stamp", [t]) for t in templates.get(cid.split("-")[0], [])) if r[0] is not None]
        sk.MATCH_MIN = strict
        centre = lambda bx: (bx[0] + bx[2] / 2, bx[1] + bx[3] / 2)
        good = [r for r in found if r[1]["score"] >= strict]
        if not good:
            good = [r for r in found if sum(np.hypot(*np.subtract(centre(r[1]["box"]), centre(o[1]["box"]))) <= 24 for o in found) >= 2]
        if not good:
            print(f"{cid}: stamp not found ({[(r[1]['from'], r[1]['score']) for r in found]}); its lines are not cut", file=sys.stderr)
            continue
        print(f"{cid}: stamp placed by template {[(r[1]['from'], r[1]['score'], r[1]['box']) for r in good]}", file=sys.stderr)
        cuts[cid] = np.max([r[0] for r in good], axis=0)
    return cuts


def cut_at(alpha: np.ndarray | None, shape: tuple[int, int]) -> np.ndarray | None:
    """A stamp alpha from stamp_cuts() at the ridge map's size, grown and feathered past the logo's rim."""
    if alpha is None:
        return None
    h, w = shape
    a = np.asarray(Image.fromarray((np.clip(alpha, 0, 1) * 255).astype(np.uint8)).resize((w, h), Image.LANCZOS), np.float32) / 255
    return np.clip(gaussian_filter(maximum_filter(a, size=int(round(w / 100)) | 1), w / 400) * 1.5, 0, 1)


def build(scan_path: Path, shipped: Path, native: Path | None, gain: float = GAIN, stamp: np.ndarray | None = None) -> Image.Image:
    a = load_etch(shipped, native)
    h, w = a.shape
    k = w / 400
    hp = a - gaussian_filter(a, 2.5 * k)
    # a soft (resampled) etch has a weaker high-pass: raise the gain until the ridge field averages RIDGE_MEAN
    m0 = float(np.clip(hp * gain, 0, 1).mean())
    if 1e-4 < m0 < RIDGE_MEAN:
        gain = gain * min(RIDGE_MEAN / m0, 3.0)
    ridge = np.clip(hp * gain, 0, 1)
    # an etch with no drawing in it (an even texture) is sand once lit line by line: a soft, low ridge instead
    lf = gaussian_filter(np.abs(hp), 8 * k)
    if lf.std() / max(lf.mean(), 1e-6) < 0.1:
        ridge = gaussian_filter(ridge, 1.5 * k) * 0.45
    # a solid shape: the etch stays high over a neighbourhood wider than any line; its rim goes too
    solid = maximum_filter((gaussian_filter(a, 3 * k) > 0.8).astype(np.float32), size=int(round(7 * k)) | 1)
    ridge *= 1 - gaussian_filter(solid, 1.2 * k)
    s = np.asarray(Image.open(scan_path).convert("RGB").resize((w, h), Image.LANCZOS), dtype=np.float32) / 255
    v = s.max(axis=2)
    c = v - s.min(axis=2)
    ink = np.clip((V_HI - v) / (V_HI - V_LO), 0, 1) * np.clip((C_HI - c) / (C_HI - C_LO), 0, 1)
    ridge *= 1 - gaussian_filter(maximum_filter(ink, size=3), 0.5 * k)
    cut = cut_at(stamp, (h, w))
    if cut is not None:
        ridge *= 1 - cut
    out = (np.clip(ridge, 0, 1) * 255).round().astype(np.uint8)
    white = np.full_like(out, 255)
    return Image.fromarray(np.dstack([white, white, white, out]), "RGBA")


def save(img: Image.Image, out: Path) -> None:
    # Fine line noise barely compresses: at alpha_quality 82 a native map was ~240 KB, over three times the scan.
    # 30 keeps the lines (the alpha is pre-quantised, not blurred) at about half that.
    img.save(out, "WEBP", quality=82, alpha_quality=30, method=6)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--ids", default="")
    ap.add_argument("--suffix", default="-ridge-v1")
    ap.add_argument("--gain", type=float, default=GAIN)
    ap.add_argument("--preview", default="", help="write a PNG of each map here instead of shipping")
    a = ap.parse_args()
    wanted = {s.strip() for s in a.ids.split(",") if s.strip()}
    made = kept = native_n = 0
    todo = [f for f in faces() if not wanted or f[0] in wanted]
    stamps = stamp_cuts([(cid, scan, fmap) for cid, scan, _, _, fmap in todo if fmap is not None])
    for cid, scan, shipped, native, fmap in todo:
        native_n += native is not None
        if not cid.startswith("j") and native is None:
            print(f"{cid}: no native etch cached, drawn from {shipped.name}", file=sys.stderr)
        cut = cid.index("-")
        if a.preview:
            Path(a.preview).mkdir(parents=True, exist_ok=True)
            build(scan, shipped, native, a.gain, stamps.get(cid)).split()[3].save(Path(a.preview) / f"{cid}.png")
            made += 1
            continue
        out = OUT / cid[:cut] / f"{cid[cut + 1:]}{a.suffix}.webp"
        if out.exists():
            kept += 1
            continue
        out.parent.mkdir(parents=True, exist_ok=True)
        save(build(scan, shipped, native, a.gain, stamps.get(cid)), out)
        made += 1
    print(f"made {made} ({native_n} from Live's native etch), kept {kept} existing", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
