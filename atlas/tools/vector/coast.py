"""Fits the world coast (maps/source/land.geojson) to a coastal city's map: inside the map the city is right
(its sea is sea, its land is land); around it the coast eases back into the world's within a couple of km (a
signed distance field of the merged coast, smoothed and a little ragged outside the map, blended into the
world's own). For a city already placed on the coast (its loc in src/places.yml): the coast moves by metres,
not kilometres. Then run build.py.

    coast.py <city> [<city> ...]   (writes land.geojson; prints what changed)
"""
import json
import math
import sys
from pathlib import Path

import cv2
import numpy as np
from shapely.geometry import Polygon, box, shape
from shapely.ops import transform, unary_union

A = Path(__file__).resolve().parents[2]
LAND = A / "maps/source/land.geojson"
RES = 8  # m per cell
MARGIN = 2500  # m around the city's map where the coast eases back into the world's

data = json.loads(LAND.read_text())
for cid in sys.argv[1:]:
    c = json.loads((A / f"maps/cities/{cid}/city.json").read_text())
    w, s, e, n = c["bbox"]
    lat = (s + n) / 2
    kx, ky = 111320 * math.cos(math.radians(lat)), 110540
    to_m = lambda g: transform(lambda x, y, z=None: ((x - w) * kx, (y - s) * ky), g)
    to_ll = lambda g: transform(lambda x, y, z=None: (x / kx + w, y / ky + s), g)
    bw, bh = (e - w) * kx, (n - s) * ky
    bb = box(0, 0, bw, bh)
    # the city's sea: its large waters at the edge of the map
    water = [to_m(shape(f["geometry"]).buffer(0)) for f in json.loads((A / f"maps/cities/{cid}/water.geojson").read_text())["features"]]
    sea = unary_union([g for g in water if g.distance(bb.exterior) < 5 and g.area > 0.01 * bb.area]).intersection(bb)
    feats = [(i, to_m(shape(f["geometry"]))) for i, f in enumerate(data["features"])]
    region = bb.buffer(MARGIN, join_style=2)
    x0, y0, x1, y1 = region.bounds
    feats = [(i, g) for i, g in feats if g.intersects(region)]
    world = unary_union([g for _, g in feats]).intersection(region)
    merged = world.difference(sea).union(bb.difference(sea))  # inside the map the city is right
    W, H = int((x1 - x0) / RES), int((y1 - y0) / RES)

    def raster(g):
        m = np.zeros((H, W), np.uint8)
        polys = [g] if g.geom_type == "Polygon" else list(getattr(g, "geoms", []))
        for p in polys:
            if p.geom_type != "Polygon" or p.is_empty:
                continue
            ring = lambda r: np.array([[(x - x0) / RES, (y1 - y) / RES] for x, y in r.coords], np.int32)
            cv2.fillPoly(m, [ring(p.exterior)], 1)
            for h in p.interiors:
                cv2.fillPoly(m, [ring(h)], 0)
        return m

    def sdf(m):  # metres, positive on land
        return (cv2.distanceTransform(m, cv2.DIST_L2, 5) - cv2.distanceTransform(1 - m, cv2.DIST_L2, 5)) * RES

    dw, dm = sdf(raster(world)), sdf(raster(merged))
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    X, Y = xx * RES + x0, y1 - yy * RES
    near = raster(bb)
    fdist = cv2.distanceTransform(1 - near, cv2.DIST_L2, 5) * RES  # metres from the map
    out = np.where((X >= 0) & (X <= bw) & (Y >= 0) & (Y <= bh), 0, np.hypot(np.clip(-X, 0, None) + np.clip(X - bw, 0, None), np.clip(-Y, 0, None) + np.clip(Y - bh, 0, None)))
    smooth = cv2.GaussianBlur(dm, (0, 0), 220 / RES)
    t = np.clip(out / 250, 0, 1)  # exact inside the map, smoothed from 250 m out
    d = dm * (1 - t) + smooth * t
    # a ragged shore outside the map, not the smooth curves of the blur
    rng = np.random.default_rng(11)
    noise = sum(cv2.resize(rng.standard_normal((max(2, H // k), max(2, W // k))).astype(np.float32), (W, H), interpolation=cv2.INTER_CUBIC) * a
                for k, a in ((90, 260), (30, 110), (12, 45)))
    d = d + noise * t
    v = np.clip((fdist - 900) / (MARGIN - 300 - 900), 0, 1)  # the world's own coast from ~2 km out
    v = v * v * (3 - 2 * v)
    d = d * (1 - v) + dw * v
    land_m = (d > 0).astype(np.uint8)
    cs, hier = cv2.findContours(land_m, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
    polys = []
    for k, cnt in enumerate(cs):
        if hier[0][k][3] != -1 or len(cnt) < 4:
            continue
        pt = lambda q: ((q[0] + 0.5) * RES + x0, y1 - (q[1] + 0.5) * RES)
        holes = [[pt(q[0]) for q in cs[j]] for j in range(len(cs)) if hier[0][j][3] == k and len(cs[j]) >= 4]
        polys.append(Polygon([pt(q[0]) for q in cnt], holes).buffer(0))
    new = unary_union(polys).simplify(RES * 0.6).intersection(region.buffer(-RES * 2))
    inner = region.buffer(-RES * 2)
    removed = world.intersection(inner).difference(new)
    added = new.difference(world)
    print(f"{cid}: removed {removed.area / 1e6:.2f} km², added {added.area / 1e6:.2f} km²")
    for i, g in feats:
        ng = g.difference(inner).union(new.intersection(g.buffer(MARGIN)).intersection(inner)).buffer(0)
        if ng.geom_type == "MultiPolygon":
            ng = max(ng.geoms, key=lambda p: p.area)  # one ring per feature, as in the source
        ng = to_ll(ng)
        data["features"][i]["geometry"] = {"type": "Polygon", "coordinates": [[[round(x, 6), round(y, 6)] for x, y in ng.exterior.coords]] + [[[round(x, 6), round(y, 6)] for x, y in h.coords] for h in ng.interiors]}
LAND.write_text(json.dumps(data, separators=(",", ":")))
