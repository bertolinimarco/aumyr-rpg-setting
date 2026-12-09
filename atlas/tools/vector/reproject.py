"""Moves GeoJSON files from one frame to another, through the painting pixels: every coordinate is read with
the old frame and written with the current one (frame.json).

The old frame is given as JSON, e.g. the first flat atlas: '{"flat": 20}' (20 degrees wide on the equator,
K = 20/4800), or a copy of an earlier frame.json.

Usage: python reproject.py '<old frame JSON>' file.geojson [...]   (rewrites the files in place)
"""
import json
import math
import sys
from pathlib import Path

import frame

old = json.loads(sys.argv[1])
if "flat" in old:
    K = old["flat"] / frame.W
    def old_px(lng, lat):
        return lng / K + frame.W / 2, frame.H / 2 - lat / K
else:
    lng0, rad = math.radians(old["lng0"]), old["radPerPx"]
    my0 = math.log(math.tan(math.pi / 4 + math.radians(old["midLat"]) / 2))
    def old_px(lng, lat):
        return ((math.radians(lng) - lng0) / rad + frame.W / 2,
                frame.H / 2 - (math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) - my0) / rad)


def walk(c):
    if isinstance(c[0], (int, float)):
        return frame.to_lnglat(*old_px(c[0], c[1]))
    return [walk(x) for x in c]


for name in sys.argv[2:]:
    path = Path(name)
    data = json.loads(path.read_text())
    for f in data["features"]:
        g = f["geometry"]
        g["coordinates"] = walk(g["coordinates"])
    path.write_text(json.dumps(data, separators=(",", ":")))
    print(path.name, len(data["features"]))
