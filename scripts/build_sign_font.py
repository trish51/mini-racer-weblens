"""Subsets DotGothic16 (OFL, art/fonts) to only the characters the Neon City signs use.

  python3 scripts/build_sign_font.py      (needs: pip install fonttools brotli)
"""
import os
import re

from fontTools import subset

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = open(os.path.join(ROOT, "src", "signs.ts"), encoding="utf-8").read()
chars = set("".join(re.findall(r'"([^"]*)"', src)))
chars |= set("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 ")
opts = subset.Options()
opts.flavor = "woff2"
opts.layout_features = ["*"]
font = subset.load_font(os.path.join(ROOT, "art", "fonts", "DotGothic16-Regular.ttf"), opts)
sub = subset.Subsetter(opts)
sub.populate(text="".join(sorted(chars)))
sub.subset(font)
out = os.path.join(ROOT, "src", "fonts", "signs.woff2")
subset.save_font(font, out, opts)
print(f"{len(chars)} chars -> {out} ({os.path.getsize(out) / 1024:.1f} KB)")
