#!/usr/bin/env python3
"""Per-card foil zones for the Poké Ball and Master Ball mirror prints (holo family sv-ball).

One alpha map per printed card (the Poké Ball and Master Ball prints of a card share it), cut from the card's own
scan, saying how strongly the ball sheet shows at each point:

  1.00  the body: name bar, text box, the strips under the picture
  0.55  the silver border (the balls run off the edge of the real card, fainter on the border)
  0.14  the picture: on the real card the sheet lies under the whole face and the balls show as ghosts over the art
  0.00  black ink (names, rules text, the HP): ink is printed over the foil and stays black

The picture's place comes from the frame (the same geometry css/holo/windows.css cuts the classic reverse with), the
ink from the scan (dark, low chroma, grown by a pixel and softened: scripts/fam/sv-prismatic/make_ink_masks.py).

  python3 .claude/skills/card-textures/scripts/fam/sv-ball/make_ball_maps.py [--sets jsv2a,zsv10pt5] [--version 1]
                                                                           [--debug-dir out/] [--force]
Run from the repo root. Never overwrites: a redraw needs a new --version (assets are cached for a year), and the
family module's MAP_VERSION must follow.
"""
import argparse, json, os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

SETS = ["jsv2a", "jsv11b", "jsv11w", "zsv10pt5", "rsv10pt5"]
# English Black Bolt and White Flare deal the ball prints as reverses of these rarities (TCG Live: SVPokeBall on every
# non-holo card, SVMasterBall on the Pokémon); the Japanese sets file them as cards of their own (`pattern`).
EN_RARITIES = {"Common", "Uncommon", "Rare"}
BODY, BORDER, ART = 1.0, 0.55, 0.14
# inset(top right bottom left) of the picture, as css/holo/windows.css has it
WINDOW = {
    "pokemon": (0.09318, 0.07302, 0.52727, 0.07937),
    "trainer": (0.14091, 0.06825, 0.47614, 0.07778),
    "energy": (0.13636, 0.04127, 0.35795, 0.03810),
}


def layout(card):
    if card.get("energy") or card.get("supertype") == "Energy":
        return "energy"
    if card.get("supertype") == "Trainer":
        return "trainer"
    return "pokemon"


def has_evo(card):
    return any(s in ("Stage 1", "Stage 2") for s in card.get("subtypes") or [])


def zone(card, size, evo_mask):
    w, h = size
    z = Image.new("L", size, int(BORDER * 255))
    d = ImageDraw.Draw(z)
    m = 0.034 * w
    d.rounded_rectangle((m, m, w - m, h - m), radius=0.018 * w, fill=int(BODY * 255))
    t, r, b, l = WINDOW[layout(card)]
    art = Image.new("L", size, 0)
    ImageDraw.Draw(art).rectangle((l * w, t * h, w - r * w, h - b * h), fill=255)
    if layout(card) == "pokemon" and has_evo(card):
        art = evo_mask.resize(size, Image.LANCZOS)
    z = Image.composite(Image.new("L", size, int(ART * 255)), z, art)
    return np.asarray(z).astype(np.float32) / 255


def ink(scan):
    a = np.asarray(scan).astype(np.float32) / 255
    lum = a @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    chroma = a.max(2) - a.min(2)
    k = ((lum < 0.34) & (chroma < 0.14)).astype(np.uint8) * 255
    m = Image.fromarray(k, "L").filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.GaussianBlur(0.6))
    return np.asarray(m).astype(np.float32) / 255


def white_ink(scan, zone_a):
    """White lettering and the red Ability name on a dark frame (Darkness types): opaque ink over the foil, so it is knocked out too.
    Only where the body itself is dark; a pale card's white stock is bare foil, not ink."""
    a = np.asarray(scan).astype(np.float32) / 255
    lum = a @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    chroma = a.max(2) - a.min(2)
    body = zone_a >= BODY - 0.01
    if not body.any() or np.median(lum[body]) > 0.36:
        return np.zeros(lum.shape, np.float32)
    white = (lum > 0.74) & (chroma < 0.16)
    # the red Ability name is ink over the foil as well, and red on teal is the first thing a ball makes unreadable
    red = (a[..., 0] > 0.55) & (a[..., 1] < 0.3) & (a[..., 2] < 0.32)
    k = (body & (white | red)).astype(np.uint8) * 255
    m = Image.fromarray(k, "L").filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.GaussianBlur(0.6))
    return np.asarray(m).astype(np.float32) / 255


def wanted(card, set_id):
    if card.get("pattern"):
        return True
    if set_id in ("zsv10pt5", "rsv10pt5"):
        return card.get("rarity") in EN_RARITIES or card.get("foilAs") == "Poke Ball"
    return False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sets", default=",".join(SETS))
    ap.add_argument("--version", type=int, default=1)
    ap.add_argument("--debug-dir", default="")
    ap.add_argument("--force", action="store_true", help="rewrite files that exist (only before they have shipped)")
    args = ap.parse_args()
    root = os.getcwd()
    evo = Image.open(os.path.join(root, "assets/masks/win-evo.png")).split()[-1]
    total = 0
    for set_id in args.sets.split(","):
        cards = json.load(open(os.path.join(root, f"data/{set_id}.json")))
        out_dir = os.path.join(root, f"assets/foil/fam/sv-ball/{set_id}")
        os.makedirs(out_dir, exist_ok=True)
        done = set()
        for c in cards:
            if not wanted(c, set_id):
                continue
            # the map is named after the printed card: "12" for 12-pb, 12-mb and a reverse of 12; a promo keeps its id
            n = str(c["number"])
            if c.get("pattern"):
                n = n.rsplit("-", 1)[0]
            if n in done:
                continue
            done.add(n)
            path = os.path.join(out_dir, f"{n}-v{args.version}.webp")
            if os.path.exists(path) and not args.force:
                continue
            scan = Image.open(os.path.join(root, c["image"])).convert("RGB")
            if scan.size != (600, 838):
                scan = scan.resize((600, 838), Image.LANCZOS)
            za = zone(c, scan.size, evo)
            a = za * (1 - ink(scan)) * (1 - white_ink(scan, za))
            alpha = Image.fromarray((a * 255).astype(np.uint8), "L")
            rgba = Image.new("RGBA", scan.size, (255, 255, 255, 255))
            rgba.putalpha(alpha)
            rgba.save(path, quality=50, alpha_quality=88, method=6)
            total += 1
            if args.debug_dir:
                os.makedirs(args.debug_dir, exist_ok=True)
                tint = Image.new("RGB", scan.size, (255, 0, 200))
                Image.composite(tint, scan, alpha.point(lambda v: int(v * 0.6))).save(
                    os.path.join(args.debug_dir, f"{set_id}-{n}.jpg"), quality=80)
        print(set_id, len(done), "cards")
    print(total, "maps written")


if __name__ == "__main__":
    main()
