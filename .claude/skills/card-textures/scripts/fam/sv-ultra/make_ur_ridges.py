#!/usr/bin/env python3
"""Draw the sv-ultra family's ridge maps: TCG Live's etch at its native size with only its engraved lines left.

The full-art Ultra Rares lit "white through the etch map" (`.glare::after`), and Live's etch is solid white over a
trainer's face and clothes and over parts of a Pokémon, so a full-art Supporter took a milky wash and dark skin went
pale, while on the Pokémon ex the engraving barely read: the shipped 400 px etch resamples Live's 3.6 px fingerprint
lines into grey blotches (the card-by-card review of 2026-11-28). The ridge map is the same drawing as sv-sir's
(scripts/fam/sv-sir/make_sir_ridges.py, whose build() this uses): the native 733 px etch minus its own blur, Live's
solid shapes and the scan's black ink cut.

    python3 .claude/skills/card-textures/scripts/fetch_foil_maps.py --set sv4pt5 --cards 227,228   # fill the cache
    python3 .claude/skills/card-textures/scripts/fam/sv-ultra/make_ur_ridges.py                    # every claimed face
    python3 .claude/skills/card-textures/scripts/fam/sv-ultra/make_ur_ridges.py --preview /tmp/x --ids sv4pt5-228

Faces are the ones js/fam/sv-ultra.js claims: rarity (after foilAs) "Ultra Rare" in the SV and Mega Evolution sets,
their Japanese prints and the SV promos, not Tera ex, not Scodix. English faces on Live's own etch read the native PNG
from the lab cache; Japanese faces (an English twin's map, text painted out) and moved maps use the shipped map.

Writes assets/foil/fam/sv-ultra/<set>/<n>-ridge-v1.webp; never overwrites (a redraw takes a new --suffix).
"""
import argparse
import importlib.util
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[5]
CACHE = HERE.parents[2] / "lab" / "cache"
OUT = ROOT / "assets" / "foil" / "fam" / "sv-ultra"
UR_ID = re.compile(r"^(?:[zrj]?sv\d|svp-|j?me\d(?:pt5)?[a-z]?-)")

_spec = importlib.util.spec_from_file_location("sir_ridges", HERE.parent / "sv-sir" / "make_sir_ridges.py")
sir = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(sir)


def faces():
    for f in sorted((ROOT / "data").glob("*.json")):
        try:
            d = json.loads(f.read_text(encoding="utf-8"))
        except Exception:
            continue
        cards = d if isinstance(d, list) else d.get("cards", []) if isinstance(d, dict) else []
        for c in cards:
            if not isinstance(c, dict) or not UR_ID.match(str(c.get("id", ""))) or c.get("reverse") or c.get("pattern"):
                continue
            if (c.get("foilAs") or c.get("rarity")) != "Ultra Rare" or c.get("finish") == "scodix":
                continue
            # as js/fam/sv-ultra.js: a Tera ex on its Live map is sv-tera's; a face with only an etch (the white
            # fallback foil map) is still this family's
            if (c.get("foilMap") and "Tera" in (c.get("subtypes") or [])) or not c.get("etchMap"):
                continue
            set_id, n = f.stem, str(c["number"])
            native = None
            # a stamped print (208-stamp) that wears its plain print's Live etch reads that print's native file
            base_n = n.split("-")[0]
            if re.search(rf"/({re.escape(n)}|{re.escape(base_n)})-etch(-live)?\.webp$", c["etchMap"]) and not c.get("etchDrawn"):
                m = re.search(r"/([^/]+?)-etch(-live)?\.webp$", c["etchMap"])
                p = CACHE / set_id / f"{m.group(1)}.etch.png"
                native = p if p.exists() else None
            stamped = ROOT / c["foilMap"] if c.get("foilMap") and "-" in n and Path(c["foilMap"]).stem == n else None
            yield c["id"], ROOT / c["image"], ROOT / c["etchMap"], native, stamped


def build_flat(shipped: Path):
    """A Japanese print's lit etch: its shipped (twin's, 400 px) etch with Live's solid white shapes and their rims
    taken out and nothing else changed. Its ridges are too soft to light (they dimmed the lit card 20-45%), but lit
    through the whole etch a Supporter's face and clothes, solid white in it, took the milky wash."""
    a = sir.load_etch(shipped, None)
    k = a.shape[1] / 400
    solid = sir.maximum_filter((sir.gaussian_filter(a, 3 * k) > 0.8).astype(sir.np.float32), size=int(round(7 * k)) | 1)
    out = (sir.np.clip(a * (1 - sir.gaussian_filter(solid, 1.2 * k)), 0, 1) * 255).round().astype(sir.np.uint8)
    white = sir.np.full_like(out, 255)
    return sir.Image.fromarray(sir.np.dstack([white, white, white, out]), "RGBA")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--ids", default="")
    ap.add_argument("--suffix", default="-ridge-v1")
    ap.add_argument("--gain", type=float, default=sir.GAIN)
    ap.add_argument("--preview", default="")
    ap.add_argument("--flat", action="store_true", help="draw the Japanese prints' flat maps (<n>-flat-v1.webp) instead")
    a = ap.parse_args()
    wanted = {s.strip() for s in a.ids.split(",") if s.strip()}
    made = kept = native_n = 0
    todo = [f for f in faces() if not wanted or f[0] in wanted]
    stamps = sir.stamp_cuts([(cid, scan, fmap) for cid, scan, _, _, fmap in todo if fmap is not None])
    for cid, scan, shipped, native, fmap in todo:
        if a.flat:
            if not cid.startswith("j"):
                continue
            cut = cid.index("-")
            out = Path(a.preview) / f"{cid}.png" if a.preview else OUT / cid[:cut] / f"{cid[cut + 1:]}{a.suffix.replace('ridge', 'flat')}.webp"
            if out.exists() and not a.preview:
                kept += 1
                continue
            out.parent.mkdir(parents=True, exist_ok=True)
            img = build_flat(shipped)
            img.split()[3].save(out) if a.preview else sir.save(img, out)
            made += 1
            continue
        native_n += native is not None
        if not cid.startswith("j") and native is None:
            print(f"{cid}: no native etch cached, drawn from {shipped.name}", file=sys.stderr)
        cut = cid.index("-")
        if a.preview:
            Path(a.preview).mkdir(parents=True, exist_ok=True)
            sir.build(scan, shipped, native, a.gain, stamps.get(cid)).split()[3].save(Path(a.preview) / f"{cid}.png")
            made += 1
            continue
        out = OUT / cid[:cut] / f"{cid[cut + 1:]}{a.suffix}.webp"
        if out.exists():
            kept += 1
            continue
        out.parent.mkdir(parents=True, exist_ok=True)
        sir.save(sir.build(scan, shipped, native, a.gain, stamps.get(cid)), out)
        made += 1
    print(f"made {made} ({native_n} from Live's native etch), kept {kept} existing", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
