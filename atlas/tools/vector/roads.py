"""Joins the road network of the vector map: a road end that stops short of another road (the dashes of the
PSD leave gaps at junctions) is carried onto it, and the meeting point becomes a vertex of both lines, so the
map draws a real junction and the atlas routes can turn there.
Longer gaps straight ahead are the sparse dashed stretches of the painted map, which the extraction loses:
they become trails (drawn dashed), so the road is "not quite there" but still leads on.

Region borders get the same treatment (short gaps only), so the regions close.

build.py runs it after every edit of the source; on its own it rewrites the files of a data folder in place.
Usage: python roads.py <maps/source>
"""
import json
import math
import sys
from pathlib import Path

import frame

# (gap in map pixels, minimum cosine between the road's own direction and the way to the other road):
# tiny gaps join whatever their angle, longer ones only straight ahead
RULES = [(6, -0.2), (30, 0.3), (60, 0.75)]
# Longer gaps, joined by a trail: (gap, minimum cosine)
TRAIL = (130, 0.6)


def to_px(c):
    """[lng, lat] → painting pixel [x, y]: the joining rules are in painting pixels"""
    x, y = frame.to_px(c[0], c[1])
    return [float(x), float(y)]


def to_lnglat(p):
    return frame.to_lnglat(p[0], p[1])


def project(p, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    l2 = dx * dx + dy * dy
    t = 0 if not l2 else max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2))
    return [a[0] + t * dx, a[1] + t * dy], t


def inside(pt, rings):
    """Even-odd point in polygon over all the rings (outer rings and holes)"""
    x, y = pt
    hit = False
    for ring in rings:
        for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
            if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1):
                hit = not hit
    return hit


def load_rings(path):
    if not path.exists():
        return None
    return [[[*to_px(c)] for c in ring] for f in json.loads(path.read_text())["features"]
            for ring in f["geometry"]["coordinates"]]


def curve(p, d, c, e, steps=14):
    """Cubic Bezier from p, leaving along unit d, to c, arriving against unit e (the way the other line goes on):
    the bridge bends like a road instead of cutting straight"""
    L = math.hypot(c[0] - p[0], c[1] - p[1]) / 3
    a = [p[0] + d[0] * L, p[1] + d[1] * L]
    b = [c[0] + e[0] * L, c[1] + e[1] * L]
    out = []
    for i in range(steps + 1):
        t = i / steps
        u = 1 - t
        out.append([u ** 3 * p[k] + 3 * u * u * t * a[k] + 3 * u * t * t * b[k] + t ** 3 * c[k] for k in (0, 1)])
    return out


def allowed(gap, cos):
    return any(gap <= d and cos >= c for d, c in RULES)


def trail(gap, cos):
    return gap <= TRAIL[0] and cos >= TRAIL[1]


def join(features, land=None, lakes=None):
    """Joins the roads in place; land and lakes (rings in pixels, optional) keep the new pieces off the water"""
    roads = [f for f in features if f["properties"].get("kind") in ("road", "trail")]
    lines = [[to_px(c) for c in f["geometry"]["coordinates"]] for f in roads]
    def dry(path):
        return all((land is None or inside(q, land)) and (lakes is None or not inside(q, lakes)) for q in path[1:-1])
    joined = connect(lines, allowed, dry, extend=True)
    first = len(lines)
    bridged = connect(lines, trail, dry, extend=False)
    for f, line in zip(roads, lines):
        f["geometry"]["coordinates"] = [to_lnglat(p) for p in line]
    for line in lines[first:]:
        length = sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(line, line[1:]))
        features.append({"type": "Feature", "properties": {"kind": "trail", "len": round(length), "bridge": True},
                         "geometry": {"type": "LineString", "coordinates": [to_lnglat(p) for p in line]}})
    return joined, bridged


def connect(lines, rule, dry, extend):
    """Carries the free ends that rule() accepts onto the nearest line, along a curve that stays on dry land:
    extending the line itself, or (extend False) with a new line appended to lines"""
    joined = 0
    for i in range(len(lines)):
        line = lines[i]
        for end in (0, -1):
            p = line[end]
            q = line[min(3, len(line) - 1)] if end == 0 else line[max(-4, -len(line))]
            d = [p[0] - q[0], p[1] - q[1]]
            n = math.hypot(*d) or 1
            u = [d[0] / n, d[1] / n]
            best = None  # (gap, line j, segment k, point, t)
            for j, other in enumerate(lines):
                if j == i:
                    continue
                for k in range(1, len(other)):
                    c, t = project(p, other[k - 1], other[k])
                    gap = math.hypot(c[0] - p[0], c[1] - p[1])
                    if best is None or gap < best[0]:
                        best = (gap, j, k, c, t)
            if best is None or best[0] < 0.05:
                continue
            gap, j, k, c, t = best
            cos = (d[0] * (c[0] - p[0]) + d[1] * (c[1] - p[1])) / n / gap
            if not rule(gap, cos):
                continue
            # The meeting point: the other line's vertex when it is right there, else a new vertex on it
            other = lines[j]
            if t < 0.02 or math.hypot(c[0] - other[k - 1][0], c[1] - other[k - 1][1]) < 0.5:
                k, new = k - 1, False
            elif t > 0.98 or math.hypot(c[0] - other[k][0], c[1] - other[k][1]) < 0.5:
                new = False
            else:
                new = True
            c = c if new else other[k]
            # Arriving: onto the end of a line, along it; onto its middle, straight in
            if not new and k in (0, len(other) - 1) and len(other) > 1:
                r = other[min(3, len(other) - 1)] if k == 0 else other[max(-4, -len(other))]
                e = [c[0] - r[0], c[1] - r[1]]
            else:
                e = [p[0] - c[0], p[1] - c[1]]
            m = math.hypot(*e) or 1
            path = curve(p, u, c, [e[0] / m, e[1] / m]) if gap > 4 else [p, c]
            if not dry(path):
                continue
            if new:
                other.insert(k, c)
            if not extend:
                lines.append(path)
            elif end == 0:
                line[:0] = path[::-1][:-1]
            else:
                line.extend(path[1:])
            joined += 1
    return joined


def join_borders(features):
    """Region borders meet: every end that stops short of another border (at most 25 px, facing it) is carried
    onto it, so the regions close with no gaps"""
    lines = [[to_px(c) for c in f["geometry"]["coordinates"]] for f in features]
    n = connect(lines, lambda gap, cos: gap <= 6 or (gap <= 25 and cos >= 0.3), lambda path: True, extend=True)
    for f, line in zip(features, lines):
        f["geometry"]["coordinates"] = [to_lnglat(p) for p in line]
    return n


def join_file(path):
    path = Path(path)
    data = json.loads(path.read_text())
    n = join(data["features"], load_rings(path.with_name("land.geojson")), load_rings(path.with_name("lakes.geojson")))
    path.write_text(json.dumps(data, separators=(",", ":")))
    return n


def join_borders_file(path):
    path = Path(path)
    data = json.loads(path.read_text())
    n = join_borders(data["features"])
    path.write_text(json.dumps(data, separators=(",", ":")))
    return n


if __name__ == "__main__":
    out = Path(sys.argv[1])  # the vector data folder (maps/vector)
    print("road ends joined: %d, dashed gaps bridged with a trail: %d" % join_file(out / "roads.geojson"))
    print("border ends joined: %d" % join_borders_file(out / "borders.geojson"))
