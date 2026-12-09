"""Where the painted map lies on the planet Aumyr: painting pixels <-> lng/lat (maps/source/frame.json).

The painted world map (4800x3200) is read as a Mercator map: x is linear in longitude, y in Mercator y,
so the flat view of the atlas is the painting itself, while on the globe the north is smaller than drawn
and real distances depend on the latitude. Raster tiles stay a plain affine cut of Web Mercator.

frame.json: size [W, H] of the painting, lng0 and midLat (the centre of the painting), radPerPx (Mercator
radians per painting pixel) and the calibration it comes from: two places and the distance between them.
The planet has the Earth's radius (MapLibre's, also what GIS tools measure with).

Usage: python frame.py --calibrate   (solves radPerPx from the calibration and writes frame.json)
"""
import json
import math
import re
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
FILE = ROOT / "maps" / "source" / "frame.json"
R_KM = 6371.0088

F = json.loads(FILE.read_text())
W, H = F["size"]
LNG0, MID, RAD = math.radians(F["lng0"]), math.radians(F["midLat"]), F["radPerPx"]
MY0 = math.log(math.tan(math.pi / 4 + MID / 2))


def to_lnglat(x, y, nd=6):
    """Painting pixel (y from the top) -> [lng, lat] in degrees"""
    lng = math.degrees(LNG0 + (x - W / 2) * RAD)
    lat = math.degrees(math.atan(math.sinh(MY0 + (H / 2 - y) * RAD)))
    return [round(lng, nd), round(lat, nd)]


def to_px(lng, lat):
    """[lng, lat] in degrees -> painting pixel [x, y] (floats); numpy arrays work too"""
    lng, lat = np.radians(lng), np.radians(lat)
    x = (lng - LNG0) / RAD + W / 2
    y = H / 2 - (np.log(np.tan(np.pi / 4 + lat / 2)) - MY0) / RAD
    return x, y


def screen_px(zoom):
    """Screen pixels per painting pixel at a MapLibre zoom (512 px tiles: the world is 512 * 2^z px wide)"""
    return 512 * 2 ** zoom * RAD / (2 * math.pi)


# The painting was drawn for a flat 20-degree frame (K = 20/4800 degrees per pixel): its zooms (labels,
# symbols, tiles) are the MapLibre zooms of that frame. ZOOM_SHIFT turns them into zooms of this one.
ZOOM_SHIFT = math.log2(RAD / math.radians(20 / 4800))


def km(a, b):
    """Great-circle distance in km between two [lng, lat]"""
    (l1, p1), (l2, p2) = [(math.radians(u), math.radians(v)) for u, v in (a, b)]
    h = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin((l2 - l1) / 2) ** 2
    return 2 * R_KM * math.asin(math.sqrt(h))


if __name__ == "__main__":
    import sys
    if "--calibrate" in sys.argv:
        c = F["calibration"]
        (y1, x1), (y2, x2) = c["a"], c["b"]  # atlas [y from the bottom, x]
        lo, hi = 1e-5, 1e-3
        for _ in range(100):
            RAD = (lo + hi) / 2
            d = km(to_lnglat(x1, H - y1), to_lnglat(x2, H - y2))
            lo, hi = (RAD, hi) if d < c["km"] else (lo, RAD)
        F["radPerPx"] = float(f"{RAD:.9e}")
        text = FILE.read_text()
        FILE.write_text(re.sub(r'"radPerPx": [0-9.e-]+', f'"radPerPx": {F["radPerPx"]}', text))
        print(f"radPerPx {RAD:.6e}, zoom shift {math.log2(RAD / math.radians(20 / 4800)):.3f}")
    print("south edge %.2f°N, north edge %.2f°N, %.1f° wide" % (to_lnglat(0, H)[1], to_lnglat(0, 0)[1], math.degrees(W * RAD)))
