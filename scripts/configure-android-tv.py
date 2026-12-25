#!/usr/bin/env python3
"""Make the Capacitor Android project Android TV / Google TV compatible.

Run after `npx cap add android` and `scripts/make-android-icons.py`
(android/ is gitignored, so this re-applies the TV setup reproducibly):
  - TV banners from build-assets/tv_banner.png (320x180 and 640x360)
  - Leanback / touchscreen / gamepad uses-feature (required=false)
  - android:banner on <application>
  - LEANBACK_LAUNCHER category next to LAUNCHER
  - MainActivity screenOrientation=sensorLandscape
"""
import os
import re
import shutil

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = os.path.join(ROOT, "android", "app", "src", "main")
RES = os.path.join(APP, "res")
BANNER = os.path.join(ROOT, "build-assets", "tv_banner.png")

from PIL import Image

banner = Image.open(BANNER).convert("RGB")
for folder, size in (("drawable", (320, 180)), ("drawable-xhdpi", (640, 360))):
    d = os.path.join(RES, folder)
    os.makedirs(d, exist_ok=True)
    banner.resize(size, Image.LANCZOS).save(os.path.join(d, "tv_banner.png"))

manifest = os.path.join(APP, "AndroidManifest.xml")
s = open(manifest).read()

features = [
    ('android.software.leanback', '    <uses-feature android:name="android.software.leanback" android:required="false" />\n'),
    ('android.hardware.touchscreen', '    <uses-feature android:name="android.hardware.touchscreen" android:required="false" />\n'),
    ('android.hardware.gamepad', '    <uses-feature android:name="android.hardware.gamepad" android:required="false" />\n'),
]
add = "".join(line for name, line in features if f'android:name="{name}"' not in s)
if add:
    s = s.replace("<application", add + "\n    <application", 1)

if "android:banner=" not in s:
    s = s.replace("<application\n", '<application\n        android:banner="@drawable/tv_banner"\n', 1)

if "LEANBACK_LAUNCHER" not in s:
    s = s.replace(
        '<category android:name="android.intent.category.LAUNCHER" />',
        '<category android:name="android.intent.category.LAUNCHER" />\n'
        '                <category android:name="android.intent.category.LEANBACK_LAUNCHER" />',
        1,
    )

if "android:screenOrientation=" not in s:
    s = s.replace(
        'android:name=".MainActivity"',
        'android:name=".MainActivity"\n            android:screenOrientation="sensorLandscape"',
        1,
    )

open(manifest, "w").write(s)
print("Android TV configuration applied")
print(s)
