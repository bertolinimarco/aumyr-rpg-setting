"""How a city's map fades into the world around it (no fill can fade by itself: bands of opacity o):

- underlay.geojson: a disc of paper, or of the city's ground, fading out in rings towards the edge of the map;
  not over the sea and the rivers that run on past the edge;
- waterfade.geojson: that water (any water reaching into the outer 18% of the map) cut into bands that fade
  over that stretch into the world's water, and its shore as lines (without the cuts and the edge of the map).
  The app draws these in place of those water features (atlas-city.js, waterFade).

Run after city.py or after editing a city's water (?edit=map):

    fade.py [<id> ...]     (all the cities when none is given)

The ground kind (city.json "ground") is added to the rings when the city is loaded.
"""
import json
import math
import sys
from pathlib import Path

from shapely.geometry import MultiPolygon, Point, box, mapping, shape
from shapely.geometry.polygon import orient
from shapely.ops import transform, unary_union

CITIES = Path(__file__).resolve().parents[3] / "maps" / "cities"
STEPS = 8  # as the rings atlas-city.js draws for a city without this file
BANDS, EDGE = 6, 0.18  # the water's bands, over the outer 18% of the map (as atlas-city.js expects)

for d in sorted(CITIES.iterdir()) if len(sys.argv) < 2 else [CITIES / a for a in sys.argv[1:]]:
    c = json.loads((d / "city.json").read_text())
    (lng, lat), (w, s, e, n) = c["center"], c["bbox"]
    mx, my = 111320 * math.cos(math.radians(lat)), 110574
    to_m = lambda g: transform(lambda x, y, z=None: ((x - lng) * mx, (y - lat) * my), g)
    to_ll = lambda g: transform(lambda x, y, z=None: (round(lng + x / mx, 7), round(lat + y / my, 7)), g)
    bb = to_m(box(w, s, e, n))
    R = min(bb.bounds[2] - bb.bounds[0], bb.bounds[3] - bb.bounds[1]) / 2
    water = [to_m(shape(f["geometry"]).buffer(0)) for f in json.loads((d / "water.geojson").read_text())["features"]]
    sea = unary_union([g for g in water if g.distance(bb.exterior) < 3]).buffer(1)
    disc = lambda r: Point(0, 0).buffer(r, 64)
    rings = [(disc(R * 0.7), 1)] + [(disc(R * (0.7 + 0.3 * (i + 1) / STEPS)).difference(disc(R * (0.7 + 0.3 * i / STEPS))), 1 - (i + 0.5) / STEPS) for i in range(STEPS)]
    feats = []
    for g, o in rings:
        g = g.difference(sea).simplify(0.5).buffer(0)  # valid: MapLibre drops what it cannot triangulate
        g = MultiPolygon([orient(q) for q in (g.geoms if g.geom_type == "MultiPolygon" else [g]) if q.geom_type == "Polygon" and q.area > 1])
        if not g.is_empty:
            feats.append({"type": "Feature", "properties": {"o": round(o, 4)}, "geometry": mapping(to_ll(g))})
    (d / "underlay.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": feats}, separators=(",", ":")))
    # the water, in degrees: the inner rectangle whole, then each band's four strips
    fx, fy = (e - w) * EDGE, (n - s) * EDGE
    rect = lambda k: (w + fx * k / BANDS, s + fy * k / BANDS, e - fx * k / BANDS, n - fy * k / BANDS)
    parts = [(box(*rect(BANDS)), 1)] + [(box(*rect(k)).difference(box(*rect(k + 1))), (k + 0.5) / (BANDS + 1)) for k in range(BANDS)]
    ix0, iy0, ix1, iy1 = rect(BANDS)
    ex, ey = (e - w) * 0.002, (n - s) * 0.002
    on_edge = lambda p: abs(p[0] - w) < ex or abs(p[0] - e) < ex or abs(p[1] - s) < ey or abs(p[1] - n) < ey
    fade = []
    for f in json.loads((d / "water.geojson").read_text())["features"]:
        g = shape(f["geometry"]).buffer(0)
        x0, y0, x1, y1 = g.bounds
        if x0 > ix0 and x1 < ix1 and y0 > iy0 and y1 < iy1:
            continue  # a pond in the town
        for r, o in parts:
            q = g.intersection(r).buffer(0)
            q = MultiPolygon([orient(t) for t in (q.geoms if hasattr(q, "geoms") else [q]) if t.geom_type == "Polygon" and not t.is_empty])
            if not q.is_empty:
                fade.append({"type": "Feature", "properties": {**f["properties"], "o": round(o, 4)}, "geometry": mapping(q)})
        lines = []
        for t in (g.geoms if hasattr(g, "geoms") else [g]):
            for ring in [t.exterior, *t.interiors]:
                run, pts = [], list(ring.coords)
                for a, b in zip(pts, pts[1:] + [None]):
                    if b is not None and on_edge(a) and on_edge(b):
                        if len(run) > 1: lines.append(run + [a])
                        run = []
                        continue
                    run.append(a)
                if len(run) > 1: lines.append(run)
        if lines:
            fade.append({"type": "Feature", "properties": {**f["properties"], "shore": 1}, "geometry": {"type": "MultiLineString", "coordinates": [[[round(x, 7), round(y, 7)] for x, y in l] for l in lines]}})
    (d / "waterfade.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": fade}, separators=(",", ":")))
    print(d.name, len(feats), len(fade))
