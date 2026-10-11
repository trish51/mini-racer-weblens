"""Turns the AI art sheets in art/source into game-ready sprites in public/sprites.

  python3 scripts/build_assets.py

- cuts each prop out of its magenta sheet (connected components), trims the fringe
- makes ground/road tiles seamless
- grades every theme into one synthwave palette (Night GP = moonlit blue/purple,
  Sunset Canyon = gradient-mapped dusk, Neon City = as drawn)
- cuts out the car, points it right, builds pre-rotated sprite sheets (pearl + gunmetal)
Re-run whenever source art changes.
"""
import json
import math
import os

import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "art", "source")
OUT = os.path.join(ROOT, "public", "sprites")
GEN = os.path.join(ROOT, "src", "generated")
os.makedirs(OUT, exist_ok=True)
os.makedirs(GEN, exist_ok=True)

PX_PER_UNIT = 1.2  # must match render.ts
STORE = 2.0  # store sprites at 2x their in-game pixel size

# component index (from detection order) -> (name, longest side in world units, kind)
SHEETS = {
    "raceway": ("raceway-assets.jpg", {
        0: ("ground", 120, "tile"), 1: ("road", 120, "tile"),
        3: ("tyres_ring", 24, "prop"), 4: ("tyres_wall", 46, "prop"), 5: ("tyres", 14, "prop"),
        6: ("garage", 48, "prop"), 7: ("stand_big", 120, "prop"), 8: ("stand", 76, "prop"),
    }),
    "neon": ("neon-assets.jpg", {
        0: ("ground", 150, "tile"), 1: ("road", 120, "tile"), 2: ("barrier", 0, "strip"),
        3: ("building", 92, "prop"), 4: ("lamp", 34, "prop"), 5: ("holo", 20, "prop"),
        6: ("billboard", 50, "prop"), 7: ("tower", 40, "prop"), 8: ("ac", 30, "prop"),
    }),
    "canyon": ("canyon-assets.jpg", {
        0: ("ground", 110, "tile"), 2: ("cliff", 0, "strip"),
        3: ("cactus", 24, "prop"), 4: ("rocks", 30, "prop"), 5: ("tumbleweed", 18, "prop"),
        6: ("boulder", 20, "prop"), 7: ("prickly", 14, "prop"), 8: ("fence", 62, "prop"),
    }),
}


# ---------------------------------------------------------------- grading

def hexrgb(h):
    h = h.lstrip("#")
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], dtype=float)


def grade(rgb, theme):
    """rgb: float array HxWx3 in 0..255. Returns graded copy."""
    x = rgb / 255.0
    if theme == "raceway":  # Night GP: moonlit, cool, purple shadows
        lum = (x * [0.3, 0.59, 0.11]).sum(-1, keepdims=True)
        x = x * [0.52, 0.62, 0.92] + [0.05, 0.02, 0.10]
        x = lum + (x - lum) * 1.15  # keep some saturation
    elif theme == "canyon":  # Sunset: gradient map blended with warm original
        stops = [(0.0, "#1f0b33"), (0.3, "#6e1f4f"), (0.55, "#c9453f"), (0.78, "#f2884a"), (1.0, "#ffd29a")]
        lum = (x * [0.3, 0.59, 0.11]).sum(-1)
        mapped = np.zeros_like(x)
        for (p0, c0), (p1, c1) in zip(stops, stops[1:]):
            m = (lum >= p0) & (lum <= p1)
            t = ((lum - p0) / (p1 - p0))[..., None]
            mapped[m] = (hexrgb(c0) * (1 - t) + hexrgb(c1) * t)[m] / 255.0
        warm = x * [1.0, 0.82, 0.85]
        x = mapped * 0.6 + warm * 0.4
    elif theme == "neon":
        x = x * 0.92
    return np.clip(x * 255.0, 0, 255)


# ---------------------------------------------------------------- helpers

def components(arr):
    r, g, b = arr[..., 0], arr[..., 1], arr[..., 2]
    bg = np.maximum.reduce([255 - r, g, 255 - b]) < 90
    fg = ndimage.binary_closing(ndimage.binary_opening(~bg, iterations=2), iterations=6)
    lab, _ = ndimage.label(fg)
    objs = [(i + 1, sl) for i, sl in enumerate(ndimage.find_objects(lab))
            if (sl[0].stop - sl[0].start) * (sl[1].stop - sl[1].start) >= 1500]
    return lab, objs, bg


def save_rgba(rgb, alpha, path, size=None):
    im = Image.fromarray(np.dstack([rgb, alpha]).astype(np.uint8), "RGBA")
    if size:
        # premultiply-safe downscale: resize colour where alpha>0 by bleeding edges first
        im = im.resize(size, Image.LANCZOS)
    im.save(path, optimize=True)
    return im.size


def seamless(rgb):
    h, w, _ = rgb.shape
    rolled = np.roll(np.roll(rgb, h // 2, 0), w // 2, 1)
    yy, xx = np.mgrid[0:h, 0:w]
    d = np.minimum.reduce([xx, w - 1 - xx, yy, h - 1 - yy]) / (min(w, h) * 0.3)
    wgt = np.clip(d, 0, 1)
    wgt = (wgt * wgt * (3 - 2 * wgt))[..., None]
    return rgb * wgt + rolled * (1 - wgt)


# per-sprite brightness after grading (night asphalt must read darker than the kerbs)
BRIGHTNESS = {"raceway_road": 0.55, "raceway_ground": 0.72, "neon_road": 0.85, "canyon_ground": 0.8}

manifest = {"pxPerUnit": PX_PER_UNIT, "sprites": {}}

for theme, (fname, spec) in SHEETS.items():
    arr = np.asarray(Image.open(os.path.join(SRC, fname)).convert("RGB")).astype(float)
    lab, objs, bg = components(arr.astype(int))
    for k, (label, sl) in enumerate(objs):
        if k not in spec:
            continue
        name, units, kind = spec[k]
        crop = arr[sl]
        if kind in ("tile", "strip"):
            pad = 10 if kind == "tile" else 4
            crop = crop[pad:-pad, pad:-pad] if kind == "tile" else crop[:, pad:-pad]
            rgb = np.clip(grade(crop, theme) * BRIGHTNESS.get(f"{theme}_{name}", 1.0), 0, 255)
            if kind == "tile":
                rgb = seamless(rgb)
                px = int(round(units * PX_PER_UNIT))
                size = (px, px)
            else:
                h, w, _ = rgb.shape
                size = (int(w * 0.5), int(h * 0.5))
            alpha = np.full(rgb.shape[:2], 255.0)
            out = save_rgba(rgb, alpha, os.path.join(OUT, f"{theme}_{name}.png"), size)
            manifest["sprites"][f"{theme}_{name}"] = {"kind": kind, "units": units, "w": out[0], "h": out[1]}
            if theme == "canyon" and name == "ground":
                # packed-sand road: same gravel language as the desert, lighter and calmer
                road = ndimage.gaussian_filter(rgb, (1.2, 1.2, 0))
                lum = road.mean(-1, keepdims=True)
                road = (road * 0.6 + lum * 0.4) * [1.75, 1.5, 1.3]  # paler, calmer packed sand
                road = np.clip(road, 0, 255)
                px = int(round(90 * PX_PER_UNIT))
                out = save_rgba(road, alpha, os.path.join(OUT, "canyon_road.png"), (px, px))
                manifest["sprites"]["canyon_road"] = {"kind": "tile", "units": 90, "w": out[0], "h": out[1]}
            continue
        # prop: keep only this component, trim 2px of fringe
        mask = (lab[sl] == label) & ~bg[sl]
        mask = ndimage.binary_erosion(mask, iterations=2)
        ys, xs = np.nonzero(mask)
        y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
        rgb = grade(crop[y0:y1, x0:x1], theme)
        alpha = ndimage.gaussian_filter(mask[y0:y1, x0:x1].astype(float), 0.6) * 255
        h, w = alpha.shape
        scale = units * PX_PER_UNIT * STORE / max(w, h)
        size = (max(2, int(round(w * scale))), max(2, int(round(h * scale))))
        out = save_rgba(rgb, alpha, os.path.join(OUT, f"{theme}_{name}.png"), size)
        manifest["sprites"][f"{theme}_{name}"] = {
            "kind": "prop", "units": units, "w": out[0], "h": out[1],
            "uw": round(units * w / max(w, h), 1), "uh": round(units * h / max(w, h), 1),
        }

# ---------------------------------------------------------------- car

CAR_UNITS = 36  # nose-to-tail length in world units
FRAMES = 64

src = np.asarray(Image.open(os.path.join(SRC, "car-original.jpg")).convert("RGB")).astype(float)
r_, g_, b_ = src[..., 0], src[..., 1], src[..., 2]
magenta = np.maximum.reduce([255 - r_, g_, 255 - b_]) < 70
lab, _ = ndimage.label(magenta)
edge_labels = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))) - {0}
bgmask = np.isin(lab, list(edge_labels))  # outside the car
hole = magenta & ~bgmask  # the open cockpit (magenta inside the car)
fg = ndimage.binary_erosion(~bgmask, iterations=2)
ys, xs = np.nonzero(fg)
y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
car_rgb = src[y0:y1, x0:x1].copy()  # nose already points right
hole = ndimage.binary_dilation(hole[y0:y1, x0:x1], iterations=2) & fg[y0:y1, x0:x1]
car_rgb[hole] = [22, 16, 40]  # dark seat, so the cockpit reads even without a Bitmoji
car_a = ndimage.gaussian_filter(fg[y0:y1, x0:x1].astype(float), 0.7) * 255
H, W = car_a.shape
cy_, cx_ = np.nonzero(hole)
cockpit = ((cx_.mean() - W / 2) / W * CAR_UNITS, (cy_.mean() - H / 2) / W * CAR_UNITS)


def repaint(rgb, body_fn):
    """Recolour the purple/pink body paint, keep cyan/orange accents, tyres and outlines."""
    x = rgb / 255.0
    mx, mn = x.max(-1), x.min(-1)
    light = (mx + mn) / 2
    sat = np.where(mx - mn < 1e-6, 0, (mx - mn) / (1 - np.abs(2 * light - 1) + 1e-6))
    rr, gg, bb = x[..., 0], x[..., 1], x[..., 2]
    # hue in degrees
    hue = np.degrees(np.arctan2(np.sqrt(3) * (gg - bb), 2 * rr - gg - bb)) % 360
    paint = ((hue >= 255) | (hue <= 10)) & (sat > 0.2) & (light > 0.09)  # keep near-black outlines
    out = np.where(paint[..., None], body_fn(light)[..., :3], x)
    return np.clip(out * 255, 0, 255)


def pearl_fn(l):
    return np.stack([178 + l * 80, 176 + l * 78, 192 + l * 66], -1) / 255.0


def gunmetal_fn(l):
    return np.stack([62 + l * 120, 68 + l * 124, 80 + l * 136], -1) / 255.0


skins = (("pearl", repaint(car_rgb, pearl_fn)), ("gunmetal", repaint(car_rgb, gunmetal_fn)))

car_px_len = CAR_UNITS * PX_PER_UNIT
cell = int(math.ceil(car_px_len * 1.12)) + 2
for skin, rgb in skins:
    base = Image.fromarray(np.dstack([rgb, car_a]).astype(np.uint8), "RGBA")
    big = 4  # rotate at 4x, then downscale for clean anti-aliased pixels
    bw = int(round(car_px_len * big))
    bh = int(round(car_px_len * big * H / W))
    base = base.resize((bw, bh), Image.LANCZOS)
    sheet = Image.new("RGBA", (cell * 8, cell * 8), (0, 0, 0, 0))
    for f in range(FRAMES):
        ang = f / FRAMES * 360.0
        # canvas y points down, so a positive heading turns clockwise on screen
        rot = base.rotate(-ang, resample=Image.BICUBIC, expand=True)
        rot = rot.resize((max(1, rot.width // big), max(1, rot.height // big)), Image.LANCZOS)
        cx, cy = (f % 8) * cell + cell // 2, (f // 8) * cell + cell // 2
        sheet.alpha_composite(rot, (cx - rot.width // 2, cy - rot.height // 2))
    sheet.save(os.path.join(OUT, f"car_{skin}.png"), optimize=True)

manifest["car"] = {"frames": FRAMES, "cols": 8, "cell": cell, "units": CAR_UNITS,
                   "widthUnits": round(CAR_UNITS * H / W, 1),
                   "cockpit": [round(cockpit[0], 2), round(cockpit[1], 2)]}

with open(os.path.join(GEN, "sprites.json"), "w") as fh:
    json.dump(manifest, fh, indent=1)
total = sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT))
print(f"wrote {len(os.listdir(OUT))} sprites, {total / 1024:.0f} KB; car cell {cell}px, cockpit {manifest['car']['cockpit']}")
