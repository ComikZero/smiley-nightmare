#!/usr/bin/env python3
"""Regenerate Android launcher icons, adaptive foregrounds and splash screens
from build-assets/icon.png. Run after npx cap add android (android/ is gitignored)."""
from PIL import Image, ImageDraw
import glob, os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
im = Image.open(os.path.join(ROOT, "build-assets", "icon.png")).convert("RGB")
res = os.path.join(ROOT, "android", "app", "src", "main", "res")
legacy = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
foreground = {"mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}

for d, s in legacy.items():
    sq = im.resize((s, s), Image.LANCZOS).convert("RGBA")
    sq.save(os.path.join(res, f"mipmap-{d}", "ic_launcher.png"))
    m = Image.new("L", (s * 4, s * 4), 0)
    ImageDraw.Draw(m).ellipse((0, 0, s * 4 - 1, s * 4 - 1), fill=255)
    rd = sq.copy()
    rd.putalpha(m.resize((s, s), Image.LANCZOS))
    rd.save(os.path.join(res, f"mipmap-{d}", "ic_launcher_round.png"))

for d, s in foreground.items():
    c = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    f = int(round(s * 0.72))  # keep the grin inside the adaptive-icon safe zone
    c.paste(im.resize((f, f), Image.LANCZOS).convert("RGBA"), ((s - f) // 2, (s - f) // 2))
    c.save(os.path.join(res, f"mipmap-{d}", "ic_launcher_foreground.png"))

with open(os.path.join(res, "values", "ic_launcher_background.xml"), "w") as fh:
    fh.write('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#000000</color>\n</resources>\n')

for f in glob.glob(os.path.join(res, "**", "splash.png"), recursive=True):
    w, h = Image.open(f).size
    c = Image.new("RGB", (w, h), (0, 0, 0))
    s = int(min(w, h) * 0.5)
    c.paste(im.resize((s, s), Image.LANCZOS), ((w - s) // 2, (h - s) // 2))
    c.save(f)
print("Android icons regenerated")
