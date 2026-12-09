"""Vector map of the atlas: turns the layer masks of the world map PSDs into GeoJSON.

Input: a folder of full-resolution masks (PNG, 4800x3200, white = present) cached from
  terrain layered.psd (land, desert, forest, hills, mountains, peaks, ice, elevation) and
  markers1_ITA.psd (m_main_roads, m_secondary_roads, m_trail, m_sea_trail, m_layer_1, m_swamps, m_bordi_e_numeri, m_bridges).
Output: data/*.geojson in lng/lat (see to_lnglat) and data/hillshade-<era>.png.

Forests come from the colours of the painted map (terrain2.png in the masks dir: the "Terrain2"
layer of markers1_ITA.psd): the forest masks of the PSD cover only part of them.

Usage: python extract.py <masks dir> <out dir> [--network | --water]  (roads and borders only | coast, lakes, rivers only)
"""
import json
import math
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from scipy.spatial import cKDTree
from skimage.morphology import skeletonize

from roads import join_borders_file, join_file

MASKS, OUT = Path(sys.argv[1]), Path(sys.argv[2])
ATLAS = Path(__file__).resolve().parents[2] / "data" / "atlas.it.js"  # places, for snapping road ends
W, H = 4800, 3200
# Image pixels → lng/lat: a 20°-wide window on the equator, so Web Mercator barely distorts it
K = 20 / W


def to_lnglat(x, y):
    return [round((x - W / 2) * K, 5), round((H / 2 - y) * K, 5)]


def load(name):
    return np.array(Image.open(MASKS / f"{name}.png").convert("L"))


def save(name, features):
    (OUT / f"{name}.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": features}, separators=(",", ":")))
    print(f"{name}: {len(features)} features")


def polygons(binary, min_area=60, eps=1.2, props=None):
    """Binary mask → GeoJSON polygons with holes (cv2 contour hierarchy)."""
    contours, hier = cv2.findContours(binary.astype(np.uint8), cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    feats = []
    if hier is None:
        return feats
    hier = hier[0]
    for i, c in enumerate(contours):
        if hier[i][3] != -1 or cv2.contourArea(c) < min_area:
            continue  # holes are handled with their parent
        rings = [c]
        j = hier[i][2]
        while j != -1:
            if cv2.contourArea(contours[j]) >= min_area:
                rings.append(contours[j])
            j = hier[j][0]
        coords = []
        for r in rings:
            r = cv2.approxPolyDP(r, eps, True)[:, 0, :]
            if len(r) < 3:
                continue
            ring = [to_lnglat(float(x), float(y)) for x, y in r]
            coords.append(ring + [ring[0]])
        if coords:
            feats.append({"type": "Feature", "properties": dict(props or {}), "geometry": {"type": "Polygon", "coordinates": coords}})
    return feats


NB = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)]


def trace(skel, min_len=12):
    """Skeleton → polylines: walks from endpoints and junctions, then closes the remaining loops."""
    sk = skel.astype(bool)
    ys, xs = np.nonzero(sk)
    pts = set(zip(ys.tolist(), xs.tolist()))
    deg = {p: sum((p[0] + dy, p[1] + dx) in pts for dy, dx in NB) for p in pts}
    seen = set()
    lines = []

    def walk(a, b):
        line = [a, b]
        seen.add(frozenset((a, b)))
        prev, cur = a, b
        while deg[cur] == 2:
            nxt = [(cur[0] + dy, cur[1] + dx) for dy, dx in NB if (cur[0] + dy, cur[1] + dx) in pts and (cur[0] + dy, cur[1] + dx) != prev]
            nxt = [n for n in nxt if frozenset((cur, n)) not in seen]
            if not nxt:
                break
            prev, cur = cur, nxt[0]
            seen.add(frozenset((prev, cur)))
            line.append(cur)
        return line

    for p in [p for p in pts if deg[p] != 2]:
        for dy, dx in NB:
            n = (p[0] + dy, p[1] + dx)
            if n in pts and frozenset((p, n)) not in seen:
                lines.append(walk(p, n))
    for p in pts:  # loops without endpoints
        for dy, dx in NB:
            n = (p[0] + dy, p[1] + dx)
            if n in pts and frozenset((p, n)) not in seen:
                lines.append(walk(p, n))
    out = []
    for l in lines:
        if len(l) < min_len:
            continue
        out.append(np.array([[x, y] for y, x in l], dtype=np.float64))
    return out


def lines(binary, close=3, min_len=12):
    """Mask → pixel polylines (skeleton)"""
    b = binary.astype(np.uint8)
    if close:
        b = cv2.morphologyEx(b, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (close, close)))
    return trace(skeletonize(b > 0), min_len)


def end_dir(l, e, k=6):
    """End point and outward direction of a polyline end (e = 0 start, 1 end)"""
    p = l[0] if e == 0 else l[-1]
    q = l[min(k, len(l) - 1)] if e == 0 else l[max(-k - 1, -len(l))]
    d = p - q
    n = np.linalg.norm(d)
    return p, (d / n if n else d)


def bridge(polys, maxd, min_cos=0.35, forks=False):
    """Joins polylines whose ends face each other across a gap (dashes, labels, bridges cut the lines).
    Greedy on a score that grows with distance and with the bend needed.
    forks: where three or more ends meet (a river splitting), the line goes on along the straightest pair and the
    other branches start from the same point, instead of two branches being joined into a loop."""
    polys = [l.copy() for l in polys if len(l) >= 2]
    ends = [(i, e, *end_dir(l, e)) for i, l in enumerate(polys) for e in (0, 1)]
    pts = np.array([x[2] for x in ends])
    fixed, forced = set(), []
    if forks:
        tree = cKDTree(pts)
        for a in range(len(ends)):
            near = [b for b in tree.query_ball_point(pts[a], 6) if ends[b][0] != ends[a][0] or b == a]
            if len(near) < 3 or a in fixed:
                continue
            c = pts[near].mean(axis=0)
            for b in near:
                i, e = ends[b][:2]
                polys[i][0 if e == 0 else -1] = c
                fixed.add(b)
            # the straightest pair goes on: outward directions most opposite
            pair = min(((x, y) for x in near for y in near if x < y and ends[x][0] != ends[y][0]),
                       key=lambda xy: float(np.dot(ends[xy[0]][3], ends[xy[1]][3])), default=None)
            if pair:
                forced.append(pair)
    pairs = [(-1.0, a, b) for a, b in forced]
    for a, b in cKDTree(pts).query_pairs(maxd):
        if a in fixed or b in fixed:
            continue
        i, e, p, d = ends[a]
        j, f, p2, d2 = ends[b]
        if i == j:
            continue
        v = p2 - p
        dist = np.linalg.norm(v)
        if dist > 2:
            u = v / dist
            c1, c2 = float(np.dot(d, u)), float(np.dot(d2, -u))
            if c1 < min_cos or c2 < min_cos:
                continue
        else:
            c1 = c2 = 1.0
        pairs.append((dist * (3 - c1 - c2), a, b))
    link = {}
    for _, a, b in sorted(pairs):
        if a in link or b in link:
            continue
        link[a], link[b] = b, a
    # Walk the chains: line i is reached at one end, leaves from the other end (index 2i + e)
    used, out = set(), []
    def chain_from(start_end):
        seq, cur = [], start_end
        while True:
            i, e = divmod(cur, 2)
            if i in used:
                break
            used.add(i)
            l = polys[i] if e == 0 else polys[i][::-1]
            seq.append(l)
            other = 2 * i + (1 - e)
            if other not in link:
                break
            cur = link[other]
        return np.vstack(seq)
    for i in range(len(polys)):  # start from free ends first, then loops
        for e in (0, 1):
            if i not in used and 2 * i + e not in link:
                out.append(chain_from(2 * i + e))
    for i in range(len(polys)):
        if i not in used:
            out.append(chain_from(2 * i))
    return out


def extend_to(polys, targets, maxd, min_cos=0.2):
    """Extends free ends to the nearest target point (another line, a place, the water) ahead of them"""
    if len(targets) == 0:
        return polys
    tree = cKDTree(targets)
    out = []
    for l in polys:
        for e in (0, 1):
            p, d = end_dir(l, e)
            for dist, k in zip(*tree.query(p, k=8, distance_upper_bound=maxd)):
                if not np.isfinite(dist) or dist < 1.5:
                    if np.isfinite(dist):
                        break  # already touching
                    continue
                v = (targets[k] - p) / dist
                if np.dot(v, d) >= min_cos:
                    l = np.vstack([targets[k][None], l]) if e == 0 else np.vstack([l, targets[k][None]])
                    break
        out.append(l)
    return out


def meet(polys, water, land, maxd=45, min_cos=0.2, overshoot=12):
    """River ends meet what they flow into, as on the painted map: a free end is carried onto the nearest other
    river or the water ahead of it (over land only); an end that runs past another river is cut back to it,
    so no river pokes out beyond the bank it flows into."""
    owner = np.concatenate([np.full(len(densify([l], 2)), i) for i, l in enumerate(polys)]) if polys else np.zeros(0)
    pts = np.vstack([densify([l], 2) for l in polys]) if polys else np.zeros((0, 2))
    targets = np.vstack([pts, water])
    owner = np.concatenate([owner, np.full(len(water), -1)])
    tree = cKDTree(targets)
    h, w = land.shape
    def others(p, r):
        return [k for k in tree.query_ball_point(p, r) if owner[k] != i]
    def on_land(a, b):
        n = max(2, int(np.linalg.norm(b - a)))
        q = a + (b - a) * np.linspace(0, 1, n)[1:-2, None]
        x, y = np.clip(q[:, 0].astype(int), 0, w - 1), np.clip(q[:, 1].astype(int), 0, h - 1)
        return bool(land[y, x].all())
    out = []
    for i, l in enumerate(polys):
        for e in (0, 1):
            seq = l if e == 0 else l[::-1]
            if others(seq[0], 1.5):
                continue  # already meets something
            # Running past another river: cut back to where it crosses it (not a short stub that reaches the water)
            s, cut = 0.0, None
            near_water = any(owner[k] < 0 for k in tree.query_ball_point(seq[0], 8))
            for j in range(1, len(seq) if not near_water else 0):
                s += float(np.linalg.norm(seq[j] - seq[j - 1]))
                if s > overshoot:
                    break
                hit = [k for k in others(seq[j], 1.5) if owner[k] >= 0]
                if hit:
                    cut = (j, targets[hit[0]])
                    break
            if cut:
                seq = np.vstack([cut[1][None], seq[cut[0] + 1:]])
            else:
                p, d = seq[0], (seq[0] - seq[min(6, len(seq) - 1)])
                d = d / (np.linalg.norm(d) or 1)
                for dist, k in zip(*tree.query(p, k=24, distance_upper_bound=maxd)):
                    if not np.isfinite(dist) or owner[k] == i:
                        continue
                    v = (targets[k] - p) / dist
                    if (dist <= 6 or np.dot(v, d) >= min_cos) and on_land(p, targets[k]):  # a few px: any angle
                        seq = np.vstack([targets[k][None], seq])
                        break
            l = seq if e == 0 else seq[::-1]
        out.append(l)
    return out


def densify(polys, step=3):
    """Vertices along the lines, for snapping to them"""
    pts = []
    for l in polys:
        for a, b in zip(l[:-1], l[1:]):
            n = max(1, int(np.linalg.norm(b - a) / step))
            pts.extend(a + (b - a) * t for t in np.linspace(0, 1, n, endpoint=False))
        pts.append(l[-1])
    return np.array(pts) if pts else np.zeros((0, 2))


def smooth_line(l, eps=1.2, iterations=2):
    """Simplify, then Chaikin corner cutting: smooth curves, crisp at any zoom"""
    l = cv2.approxPolyDP(l.astype(np.float32).reshape(-1, 1, 2), eps, False)[:, 0, :].astype(np.float64)
    for _ in range(iterations):
        if len(l) < 3:
            break
        q = 0.75 * l[:-1] + 0.25 * l[1:]
        r = 0.25 * l[:-1] + 0.75 * l[1:]
        l = np.vstack([l[:1], np.column_stack([q, r]).reshape(-1, 2), l[-1:]])
    return l


def features(polys, props, min_len=0):
    out = []
    for l in polys:
        if len(l) < 2 or np.linalg.norm(np.diff(l, axis=0), axis=1).sum() < min_len:
            continue
        coords = [to_lnglat(float(x), float(y)) for x, y in smooth_line(l)]
        length = float(np.linalg.norm(np.diff(l, axis=0), axis=1).sum())
        out.append({"type": "Feature", "properties": {**props, "len": round(length)}, "geometry": {"type": "LineString", "coordinates": coords}})
    return out


def split_dashed(polys, raw, win=15, cut=0.9, min_run=20, grow=3, short=30):
    """Splits polylines into solid runs (roads) and dashed runs (trails) by how much of the line is actually drawn
    around each vertex (raw: the mask before closing; dashes cover about half of their line). Lone dashes shorter
    than short px are dashed too, unless they link two lines."""
    drawn = cv2.dilate(raw.astype(np.uint8), np.ones((grow, grow), np.uint8)).astype(bool)
    solid, dashed = [], []
    k = np.ones(win)
    owner = np.concatenate([np.full(len(l), i) for i, l in enumerate(polys)]) if polys else np.zeros(0)
    tree = cKDTree(np.vstack(polys)) if polys else None
    length = [np.linalg.norm(np.diff(l, axis=0), axis=1).sum() for l in polys]
    def alone(i, p):  # no long line there (other dashes don't count)
        return all(owner[j] == i or length[owner[j]] < short for j in tree.query_ball_point(p, 6))
    for i, l in enumerate(polys):
        # a short piece is a dash unless it links two lines (the last dash of a trail touches its road)
        if length[i] < short and (alone(i, l[0]) or alone(i, l[-1])):
            dashed.append(l)
            continue
        v = drawn[l[:, 1].astype(int).clip(0, H - 1), l[:, 0].astype(int).clip(0, W - 1)].astype(float)
        cov = np.convolve(v, k, mode="same") / np.convolve(np.ones_like(v), k, mode="same")
        dash = cov < cut
        # runs of one kind; short runs take the kind of the run before them
        runs, start = [], 0
        for j in range(1, len(l) + 1):
            if j == len(l) or dash[j] != dash[start]:
                runs.append([start, j, bool(dash[start])])
                start = j
        merged = []
        for r in runs:
            if merged and (r[1] - r[0] < min_run or merged[-1][2] == r[2]):
                merged[-1][1] = r[1]
            else:
                merged.append(r)
        if len(merged) > 1 and merged[0][1] - merged[0][0] < min_run:  # a short first run: the next one's kind
            merged[1][0] = 0
            merged.pop(0)
        for a, b, d in merged:
            seg = l[a:min(b + 1, len(l))]  # runs share the vertex where they meet
            if len(seg) >= 2:
                (dashed if d else solid).append(seg)
    return solid, dashed


def soft(name, t=110, blur=9):
    m = cv2.GaussianBlur(load(name), (blur, blur), 0)
    return m > t


def water():
    """Coast, lakes and rivers → land mask"""
    # ---------- Land, lakes, rivers ----------
    land_gray = load("land")
    land_raw = land_gray > 127
    # Rivers are thin cuts in the land mask: closing fills them, what it fills (and is thin) is a river.
    # Upstream they fade to a faint antialiased line: read them from any darkening of the mask (< 250).
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
    land = cv2.morphologyEx(land_raw.astype(np.uint8), cv2.MORPH_CLOSE, kernel).astype(bool)
    cut = land & ~land_raw
    lakes_mask = cv2.morphologyEx(cut.astype(np.uint8), cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))
    # What survives the opening is wide water: small ponds, or the wide lower course of a river (long and thin),
    # which stays a river (a lake there would break it into pieces)
    n, lab, stats, _ = cv2.connectedComponentsWithStats(lakes_mask)
    for c in range(1, n):
        ys, xs = np.nonzero((lab == c) & (painted > 0))
        if len(xs) > 5:
            ev = np.linalg.eigvalsh(np.cov(np.vstack([xs, ys])))
            if ev[0] > 0 and math.sqrt(ev[1] / ev[0]) > 2.2:
                lakes_mask[lab == c] = 0
    lakes_mask = lakes_mask.astype(bool)
    faint = land & (land_gray < 250)
    faint &= ~cv2.morphologyEx(faint.astype(np.uint8), cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))).astype(bool)
    inland = cv2.erode(land.astype(np.uint8), np.ones((5, 5), np.uint8)).astype(bool)  # not the antialiased coast
    rivers_mask = (cut | faint) & inland & ~cv2.dilate(lakes_mask.astype(np.uint8), kernel).astype(bool)
    # Inland water already open in the raw mask (big lakes) are holes of the land polygons
    save("land", polygons(land, min_area=40))
    rivers = bridge(lines(rivers_mask, close=3, min_len=8), maxd=40, forks=True)
    # Rivers end in the sea, in a lake or in another river
    water = (~land | lakes_mask).astype(np.uint8)
    water_edge = cv2.morphologyEx(water, cv2.MORPH_GRADIENT, np.ones((3, 3), np.uint8)) & water
    wy, wx = np.nonzero(water_edge)
    rivers = meet(rivers, np.column_stack([wx, wy]).astype(np.float64), land, maxd=45)
    save("rivers", features(rivers, {"kind": "river"}, min_len=20))
    # A pond the river runs through is only a wider bit of it (a box around the river where a bridge crosses it)
    flow = densify(rivers, 1)
    def on_river(f):
        ring = np.array([[(x / K + W / 2), (H / 2 - y / K)] for x, y in f["geometry"]["coordinates"][0]], np.float32)
        return any(cv2.pointPolygonTest(ring, (float(x), float(y)), True) > -3 for x, y in flow
                   if abs(x - ring[:, 0].mean()) < 40 and abs(y - ring[:, 1].mean()) < 40)
    save("lakes", [f for f in polygons(lakes_mask, min_area=40) if not on_river(f)])
    return land


def terrain(land):
    """Terrain zones → forest, woods masks"""
    # ---------- Terrain zones ----------
    zones = []
    hsv = cv2.cvtColor(np.array(Image.open(MASKS / "terrain2.png").convert("RGB")), cv2.COLOR_RGB2HSV)
    green = (hsv[..., 0] >= 30) & (hsv[..., 0] <= 60) & (hsv[..., 1] > 60) & land
    forest = cv2.GaussianBlur((green & (hsv[..., 2] < 120)).astype(np.float32), (0, 0), 12) > 0.45
    woods = (cv2.GaussianBlur(green.astype(np.float32), (0, 0), 12) > 0.5) & ~forest
    zones += polygons(forest, min_area=400, eps=2.5, props={"kind": "forest"})
    zones += polygons(woods, min_area=1500, eps=2.5, props={"kind": "woods"})
    for name, kind, t in [("desert", "desert", 110), ("hills", "hills", 170), ("mountains", "mountains", 170), ("peaks", "peaks", 120), ("ice", "ice", 110)]:
        m = soft(name, t) & land
        zones += polygons(m, min_area=300, eps=2.5, props={"kind": kind})
    swamps = cv2.dilate((load("m_swamps") > 40).astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (25, 25)))
    swamps = cv2.erode(swamps, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15))).astype(bool) & land
    zones += polygons(swamps, min_area=300, eps=2.5, props={"kind": "swamp"})
    save("zones", zones)
    return forest, woods


def network(land):
    """Roads, trails, sea routes, bridges and region borders"""
    # ---------- Roads and borders ----------
    # Drawn dashed: closing joins most dashes, bridge() the longer gaps; then free ends are carried to the
    # places nearby and to the other roads (junctions), so the network is connected
    places = json.loads(ATLAS.read_text().split("=", 1)[1].strip().rstrip(";"))["places"]
    towns = np.array([[p["loc"][1], H - p["loc"][0]] for p in places if p["type"] not in ("region", "water", "road", "mountain", "forest", "desert", "swamp", "island", "hill")], np.float64)
    roads, trails = [], []
    # Roads are drawn solid, trails dashed, also within the road layers ("Desert, Trail Fix etc" too)
    for name, close in [("m_main_roads", 11), ("m_secondary_roads", 11), ("m_desert_trail_fix_etc", 17)]:
        raw = load(name) > 12
        solid, dashed = split_dashed(lines(raw, close=close, min_len=4), raw)  # short: single dashes count
        roads += solid
        trails += dashed
    for name in ["m_trail", "m_layer_1"]:
        trails += lines(load(name) > 12, close=17, min_len=10)
    sea_routes = bridge(lines(load("m_sea_trail") > 12, close=17, min_len=10), maxd=120)


    def on_land(polys, share=0.7):
        """Drops lines that are mostly off the land (stray marks, legend)"""
        def frac(l):
            xi = np.clip(l[:, 0].astype(int), 0, W - 1)
            yi = np.clip(l[:, 1].astype(int), 0, H - 1)
            return land[yi, xi].mean()
        return [l for l in polys if frac(l) >= share]


    roads = on_land(bridge(roads, maxd=70))
    trails = on_land(bridge(trails, maxd=80))
    for _ in range(2):
        roads = extend_to(roads, np.vstack([towns, densify(roads)]), maxd=45)
    trails = extend_to(trails, np.vstack([towns, densify(roads), densify(trails)]), maxd=50)
    save("roads", features(roads, {"kind": "road"}, min_len=25) + features(trails, {"kind": "trail"}, min_len=25) + features(sea_routes, {"kind": "sea"}, min_len=60))
    borders = load("m_bordi_e_numeri") > 80
    borders = cv2.morphologyEx(borders.astype(np.uint8), cv2.MORPH_OPEN, np.ones((1, 1), np.uint8))
    save("borders", features(bridge(lines(borders, close=3, min_len=30), maxd=40), {"kind": "region"}, min_len=60))
    # The painted bridges: one point each, turned along the road (the long axis of the painted symbol)
    painted = (load("m_bridges") > 12).astype(np.uint8)
    n, lab, stats, cent = cv2.connectedComponentsWithStats(cv2.dilate(painted, np.ones((9, 9), np.uint8)))  # parapets: one
    bridges = []
    for c in range(1, n):
        if stats[c, 4] < 30:
            continue
        ys, xs = np.nonzero((lab == c) & (painted > 0))
        ev, vec = np.linalg.eigh(np.cov(np.vstack([xs, ys])))
        dx, dy = vec[:, 1]
        angle = math.degrees(math.atan2(dy, dx))  # on screen, clockwise from east
        angle = round((angle + 90) % 180 - 90, 1)  # the symbol is symmetric: -90..90
        bridges.append({"type": "Feature", "properties": {"kind": "bridge", "angle": angle},
                        "geometry": {"type": "Point", "coordinates": to_lnglat(float(cent[c, 0]), float(cent[c, 1]))}})
    save("bridges", bridges)
    # Road and border ends that stop short of the line they face are carried onto it (roads.py)
    join_file(OUT / "roads.geojson")
    join_borders_file(OUT / "borders.geojson")


if "--network" in sys.argv:  # roads and borders only, on the land of the last full run
    network(np.load(OUT / "_land.npy"))
elif "--water" in sys.argv:  # coast, lakes and rivers only (needs only the land mask)
    water()
else:
    land = water()
    forest, woods = terrain(land)
    network(land)
    np.save(OUT / "_land.npy", land)
    np.save(OUT / "_forest.npy", forest)
    np.save(OUT / "_woods.npy", woods)
print("done")
