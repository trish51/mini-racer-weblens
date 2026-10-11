"""Builds the 512x512 Lens icon (no text) from the game's own car art.

  python3 scripts/make_icon.py   ->  art/generated/lens-icon-512.png
Snap rules: square, fully filled background (no transparency), one centred subject inside
~80% of the Snapcode circle, strong silhouette, saturated focal colour, high contrast, no text.
"""
import math
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
N = 512

# ---- background: synthwave night sky, horizon glow, neon grid floor
y = np.linspace(0, 1, N)[:, None]
top, mid = np.array([11, 3, 32]), np.array([44, 13, 85])
sky = top * (1 - y) + mid * y
img = np.repeat(sky[:, None, :], N, axis=1).reshape(N, N, 3) if sky.ndim == 2 else None
img = np.zeros((N, N, 3))
for i in range(N):
    t = i / N
    img[i, :] = top * (1 - t) + mid * t
bg = Image.fromarray(img.astype(np.uint8), "RGB").convert("RGBA")
d = ImageDraw.Draw(bg)
horizon = int(N * 0.58)
# floor
d.rectangle([0, horizon, N, N], fill=(18, 6, 46, 255))
grid = Image.new("RGBA", (N, N), (0, 0, 0, 0))
gd = ImageDraw.Draw(grid)
for k in range(1, 12):
    f = (k / 12) ** 2.1
    yy = horizon + f * (N - horizon)
    gd.line([(0, yy), (N, yy)], fill=(255, 42, 109, int(70 + 150 * f)), width=2)
for k in range(-12, 13):
    gd.line([(N / 2 + k * 10, horizon), (N / 2 + k * 70, N)], fill=(255, 42, 109, 150), width=2)
bg.alpha_composite(grid)
# horizon glow
glow = Image.new("RGBA", (N, N), (0, 0, 0, 0))
ImageDraw.Draw(glow).rectangle([0, horizon - 6, N, horizon + 6], fill=(5, 217, 232, 230))
bg.alpha_composite(glow.filter(ImageFilter.GaussianBlur(14)))
bg.alpha_composite(glow.filter(ImageFilter.GaussianBlur(3)))
# stars
rng = np.random.default_rng(7)
for _ in range(70):
    sx, sy = rng.integers(0, N), rng.integers(0, horizon - 20)
    s = 2 if rng.random() < 0.8 else 4
    d.rectangle([sx, sy, sx + s - 1, sy + s - 1], fill=(244, 240, 255, int(rng.integers(120, 255))))

# ---- the car: chunky pixels to match the game, angled up-right, with speed streaks + glow
ANG = 32  # degrees, nose up-right
car = Image.open(os.path.join(ROOT, "art", "generated", "car_cyan_full.png")).convert("RGBA")
small_w = 110
small = car.resize((small_w, round(car.height * small_w / car.width)), Image.LANCZOS)
pix = small.resize((small.width * 3, small.height * 3), Image.NEAREST)  # 3x pixel scale
rot = pix.rotate(ANG, resample=Image.NEAREST, expand=True)
cx, cy = N // 2, N // 2 + 8

# speed streaks behind the car (opposite the nose direction)
streaks = Image.new("RGBA", (N, N), (0, 0, 0, 0))
sd = ImageDraw.Draw(streaks)
a = math.radians(ANG)
ux, uy = math.cos(a), -math.sin(a)  # nose direction in image coords
px, py = -uy, ux
for off, col, length, w in [(-34, (5, 217, 232), 210, 6), (-12, (255, 42, 109), 250, 5), (12, (5, 217, 232), 230, 5), (34, (255, 42, 109), 190, 6)]:
    sx0, sy0 = cx - ux * 70 + px * off, cy - uy * 70 + py * off
    sx1, sy1 = sx0 - ux * length, sy0 - uy * length
    sd.line([(sx0, sy0), (sx1, sy1)], fill=col + (235,), width=w)
streaks_blur = streaks.filter(ImageFilter.GaussianBlur(6))
bg.alpha_composite(streaks_blur)
bg.alpha_composite(streaks)

# glow + shadow under the car
alpha = rot.split()[3]
halo = Image.new("RGBA", rot.size, (5, 217, 232, 0))
halo.putalpha(alpha.point(lambda v: 210 if v > 40 else 0))
halo = halo.filter(ImageFilter.GaussianBlur(18))
shadow = Image.new("RGBA", rot.size, (5, 0, 15, 0))
shadow.putalpha(alpha.point(lambda v: 170 if v > 40 else 0))
shadow = shadow.filter(ImageFilter.GaussianBlur(5))
ox, oy = cx - rot.width // 2, cy - rot.height // 2
bg.alpha_composite(halo, (ox, oy))
bg.alpha_composite(shadow, (ox + 10, oy + 14))
bg.alpha_composite(rot, (ox, oy))

out = os.path.join(ROOT, "art", "generated", "lens-icon-512.png")
bg.convert("RGB").save(out, optimize=True)  # no transparency
# preview of how Snap shows it (inside a circle) for checking the safe area
preview = bg.convert("RGB").copy()
mask = Image.new("L", (N, N), 0)
ImageDraw.Draw(mask).ellipse([0, 0, N - 1, N - 1], fill=255)
circ = Image.new("RGB", (N, N), (255, 252, 0))
circ.paste(preview, (0, 0), mask)
ImageDraw.Draw(circ).ellipse([N * 0.1, N * 0.1, N * 0.9, N * 0.9], outline=(255, 255, 255), width=2)
circ.save(os.path.join(ROOT, "art", "generated", "lens-icon-circle-preview.png"))
print("wrote", out, "rotated car", rot.size)
