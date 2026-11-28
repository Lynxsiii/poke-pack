#!/usr/bin/env python3
"""Cut a white-boxed product photo by its drawn outline, not by colour.

A white box shot on a white page has no colour edge to find, so the old cuts
(convex hull, flood from the border) kept the page's grey floor shadow and the
paper beside the box as part of the product. This takes the box's corners
(picked by eye on a contrast-stretched copy of the source) and cuts that exact
polygon: 4x supersampled for a clean edge, pulled in 1.2 source px so no page
halo survives, then scaled to the shop width.

    python3 scripts/cut_by_polygon.py SRC.jpg OUT.webp "x,y x,y x,y ..." [--width 640]
"""
import sys
from PIL import Image, ImageDraw, ImageFilter
import numpy as np
from scipy import ndimage as ndi

def cut(src, pts, width=640, pull=1.2):
    im = Image.open(src).convert("RGB")
    W, H = im.size
    k = 4
    m = Image.new("L", (W * k, H * k), 0)
    ImageDraw.Draw(m).polygon([(x * k, y * k) for x, y in pts], fill=255)
    m = m.resize((W, H), Image.LANCZOS)
    a = np.asarray(m).astype(float) / 255
    # pull the edge in: erode the soft mask
    r = int(round(pull))
    hard = ndi.binary_erosion(a > 0.5, iterations=r)
    soft = ndi.gaussian_filter(hard.astype(float), 0.7)
    soft = np.minimum(soft, a)
    ys, xs = np.where(soft > 0.02)
    pad = 6
    box = (max(xs.min() - pad, 0), max(ys.min() - pad, 0), min(xs.max() + pad + 1, W), min(ys.max() + pad + 1, H))
    rgba = np.dstack([np.asarray(im), (soft * 255).astype("uint8")])
    out = Image.fromarray(rgba.astype("uint8"), "RGBA").crop(box)
    h = round(out.height * width / out.width)
    # premultiplied resize so the edge doesn't pick up the paper colour
    arr = np.asarray(out).astype(float)
    al = arr[..., 3:4] / 255
    pre = Image.fromarray(np.dstack([arr[..., :3] * al, arr[..., 3:4]]).astype("float32")[..., 0].astype("uint8")) if False else None
    chans = [Image.fromarray((arr[..., i] * al[..., 0]).astype("float32"), "F").resize((width, h), Image.LANCZOS) for i in range(3)]
    ach = Image.fromarray(arr[..., 3].astype("float32"), "F").resize((width, h), Image.LANCZOS)
    A = np.clip(np.asarray(ach), 0, 255)
    rgb = np.stack([np.asarray(c) for c in chans], -1) / np.maximum(A[..., None] / 255, 1e-3)
    res = np.dstack([np.clip(rgb, 0, 255), A]).astype("uint8")
    return Image.fromarray(res, "RGBA")

if __name__ == "__main__":
    src, out, pts = sys.argv[1], sys.argv[2], sys.argv[3]
    width = int(sys.argv[sys.argv.index("--width") + 1]) if "--width" in sys.argv else 640
    P = [tuple(float(v) for v in p.split(",")) for p in pts.split()]
    cut(src, P, width).save(out, "WEBP", quality=90, method=6, exact=True)
