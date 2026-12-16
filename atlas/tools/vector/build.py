"""Builds the vector map of the atlas from its source (maps/source): the heightmap, its shaded relief and land
cover tiles, the terrain symbols, contours and summits, the coast ripples and the hexes (maps/vector).

The source is what gets edited (by hand, in QGIS or with the atlas editor, ?edit=map), in lng/lat on the
planet (frame.py places the painting there):
  land, lakes, rivers, roads, borders, bridges   the geography (roads.py joins the network)
  zones      terrain areas: forest, woods, hills, mountains, peaks, desert, ice (swamp: see swamps)
  swamps     marshes
  terrain/*.png   soft terrain fields of the painted map (hills, mountains, peaks, elevation, desert, ice),
             painting pixels: they give the zones their inner shape. Each field only counts inside (and just
             around) the zones of its kind, and a zone drawn where the field is empty gets a plain field, so
             the zones decide where the terrain is.

There is no real elevation in the painting: hills, mountains, peaks and "elevation" are soft fields. Combined
with the distance from the coast and some noise they give a plausible heightmap, carved by hydraulic
erosion. Era changes are local edits of the heightmap (see ERAS).

Usage: python build.py [--no-tiles | --landcover]   (npm run map; about 3 minutes, --no-tiles about 1;
--landcover: only the colours of the land, landcover.py, then it stops)
"""
import json
import zlib
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

import frame
import landcover
from roads import join_borders_file, join_file

SRC = frame.ROOT / "maps" / "source"
OUT = frame.ROOT / "maps" / "vector"
W, H = frame.W, frame.H
K = 20 / W  # degrees per pixel of the painting zooms (the zooms the symbol sizes are tuned for)


# Randomness is fixed and local: every step has its own generator, and the jitter of a symbol comes from its
# position, so an edit of the source changes the map only around it (not every symbol, on every build).
def gen(name):
    return np.random.default_rng([7, zlib.crc32(name.encode())])


def jit(x, y, k=0):
    """A fixed pseudo-random number in [0, 1) for a point (and a salt k)"""
    h = zlib.crc32(np.array([x, y, k], np.float64).tobytes())
    return (h & 0xFFFFFF) / 0x1000000


def jit_normal(x, y, sd, k=0):
    return sd * np.sqrt(-2 * np.log(1 - jit(x, y, k))) * np.cos(6.2832 * jit(x, y, k + 100))


def to_lnglat(x, y):
    # 4 decimals: about 10 m, well under a pixel of the painting (about 1.2 km); the files stay light
    return frame.to_lnglat(x, y, nd=4)


def geojson(name):
    return json.loads((SRC / f"{name}.geojson").read_text())["features"]


def raster(features, value=1):
    """Polygons (lng/lat) → a painting-sized mask (holes stay empty)"""
    m = np.zeros((H, W), np.uint8)
    for f in features:
        g = f["geometry"]
        for poly in ([g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"] if g["type"] == "MultiPolygon" else []):
            rings = [np.round(np.column_stack(frame.to_px(*np.array(r, np.float64).T))).astype(np.int32) for r in poly]
            cv2.fillPoly(m, rings, value)
    return m


ZONES = geojson("zones")
zone = lambda k: raster([f for f in ZONES if f["properties"].get("kind") == k]).astype(bool)
# A drawn zone with no field under it gets this much (about the level the painted fields had at their edge)
ZONE_FIELD = {"hills": 0.7, "mountains": 0.7, "peaks": 0.5, "desert": 0.45, "ice": 0.45}


def mask(name, sigma=4):
    """A soft terrain field: the painted field where the zones of its kind are, a plain one where a zone was
    drawn on empty ground, nothing where a zone was erased"""
    m = np.array(Image.open(SRC / "terrain" / f"{name}.png").convert("L")).astype(np.float32) / 255
    if name in ZONE_FIELD:
        z = zone(name).astype(np.uint8)
        gate = np.clip(cv2.GaussianBlur(cv2.dilate(z, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (41, 41))).astype(np.float32), (0, 0), 10), 0, 1)
        m = np.maximum(m * gate, cv2.GaussianBlur(z.astype(np.float32), (0, 0), 8) * ZONE_FIELD[name])
    return cv2.GaussianBlur(m, (0, 0), sigma)


# The road network and the borders join up after every edit (roads.py)
print("road ends joined: %d, gaps bridged with a trail: %d" % join_file(SRC / "roads.geojson"))
print("border ends joined: %d" % join_borders_file(SRC / "borders.geojson"))


def noise(octaves=5, base=24, shape=(H, W), tag=""):
    """Fractal value noise, 0..1 (the same for the same arguments)"""
    rng = gen(f"noise {octaves} {base} {shape} {tag}")
    H, W = shape
    n = np.zeros((H, W), np.float32)
    amp, total = 1.0, 0.0
    for o in range(octaves):
        s = base * 2 ** o
        small = rng.random((max(2, H * s // W), s)).astype(np.float32)
        n += amp * cv2.resize(small, (W, H), interpolation=cv2.INTER_CUBIC)
        total += amp
        amp *= 0.5
    n /= total
    return (n - n.min()) / (n.max() - n.min())


def smooth(t):
    return t * t * (3 - 2 * t)


land = raster(geojson("land"))
coast = cv2.distanceTransform(land, cv2.DIST_L2, 5)
sea = cv2.distanceTransform(1 - land, cv2.DIST_L2, 5)
hills, mountains, peaks, elevation = mask("hills", 8), mask("mountains", 10), mask("peaks", 7), mask("elevation", 8)
rough = noise()
# Marshes: the swamp areas of the source
swamp_area = raster(geojson("swamps")).astype(bool) & (land > 0)
swamp_soft = cv2.GaussianBlur(swamp_area.astype(np.float32), (0, 0), 10)
ridges = 1 - np.abs(noise(4, 40) * 2 - 1)  # ridged noise: sharp crests
crags = 1 - np.abs(noise(3, 160) * 2 - 1)  # small crests on the mountains
fine = 1 - np.abs(noise(3, 600) * 2 - 1)  # fine detail, visible only close up
rolling = noise(4, 10)  # broad undulation for hills and plains (no small bumps)

# Massifs: the true ranges (peaks, the core of the uplands) rise towards their middle, so a range has tall
# rugged summits at its core and lower, smoother foothills at its edges (not one even height everywhere)
core = cv2.distanceTransform(((peaks > 0.45) | (mountains > 0.96)).astype(np.uint8), cv2.DIST_L2, 5)
massif = cv2.GaussianBlur(smooth(np.clip(core / 70, 0, 1)), (0, 0), 18)  # small clusters of peaks make massifs too
massif /= max(float(massif.max()), 1e-6)
height = (
    smooth(np.minimum(coast, 260) / 260) * 0.10
    + hills * (0.10 + 0.10 * rolling)
    + mountains * (0.07 + 0.05 * rolling + (0.01 + 0.21 * massif) * ridges + 0.09 * massif * crags)  # uplands: broad and smooth
    + peaks * (0.10 + (0.16 + 0.24 * massif) * ridges + (0.08 + 0.14 * massif) * crags)
    + massif * 0.22
    + elevation * 0.08
    + rolling * 0.03  # gentle undulation: plains stay smooth close up
    + (hills * 0.006 + mountains * 0.05 * massif + peaks * (0.02 + 0.05 * massif)) * fine  # rugged only in the ranges
) * (land > 0)

# The highest summits of Aumyr (atlas places; elevations in METRES below): Monte Atros (6000 m) and the
# Picco di Kharnat (5000 m) rise above their ranges, a peak of their own at the place; the third, the
# Montagne Nebbiose near Kandros (4000 m), is already the core of the tallest massif
SUMMITS = [("monte-atros", (2722, 2503), 6000, 0.8, 190), ("picco-di-kharnat", (630, 736), 5000, 1.0, 210),
           ("kessen", (2175, 1437), 4000, 0, 0)]
for _, (sx, sy), _, amp, r in SUMMITS:
    if not amp:
        continue
    win = np.s_[max(0, sy - r):sy + r, max(0, sx - r):sx + r]
    yy, xx = np.mgrid[win]
    t = smooth(np.clip(1 - np.hypot(xx - sx, yy - sy) / r, 0, 1)) ** 1.4
    height[win] += amp * t * (0.75 + 0.25 * ridges[win] + 0.12 * crags[win]) * (land[win] > 0)



def droplets(hm, spawn, per_px, batch=25_000, steps=45, inertia=0.1, capacity=6.0, min_cap=0.002,
             deposit=0.2, erode=0.2, evaporate=0.025, gravity=4.0, brush=1.2, seed="droplets"):
    """Hydraulic erosion: droplets run downhill (bilinear gradient, with inertia), eroding where they speed up
    and can carry more, depositing where they slow down. A batch of droplets moves together (vectorised); the
    erosion per step is capped at half the local drop so the batch stays stable, and the height changes are
    spread by a small brush so the valleys have a width.
    Droplets start where spawn (0..1) says, per_px per pixel at spawn 1: a fixed stream of candidate starts,
    each kept with probability spawn, in fixed groups, so a local change of the map changes the erosion there
    and not the droplets everywhere else."""
    hh, ww = hm.shape
    rng = gen(seed)
    total = int(hh * ww * per_px)
    group = int(batch / max(float(spawn.mean()), 1e-3) / 8) * 8 or batch  # candidates per batch, about batch kept
    group = 1 << int(np.ceil(np.log2(group)))  # rounded: the groups don't move with small edits
    for b in range(0, total, group):
        c = min(group, total - b)
        cx, cy, keep = rng.random(c) * ww, rng.random(c) * hh, rng.random(c)
        ok = keep < spawn[cy.astype(np.int32), cx.astype(np.int32)]
        x, y = cx[ok].astype(np.float32), cy[ok].astype(np.float32)
        m = len(x)
        if not m:
            continue
        dx, dy = np.zeros(m, np.float32), np.zeros(m, np.float32)
        speed, water, sed = np.ones(m, np.float32), np.ones(m, np.float32), np.zeros(m, np.float32)
        alive = np.ones(m, bool)
        for _ in range(steps):
            i, j = np.clip(x.astype(np.int32), 0, ww - 2), np.clip(y.astype(np.int32), 0, hh - 2)
            fx, fy = x - i, y - j
            h00, h10, h01, h11 = hm[j, i], hm[j, i + 1], hm[j + 1, i], hm[j + 1, i + 1]
            gx = (h10 - h00) * (1 - fy) + (h11 - h01) * fy
            gy = (h01 - h00) * (1 - fx) + (h11 - h10) * fx
            hc = h00 * (1 - fx) * (1 - fy) + h10 * fx * (1 - fy) + h01 * (1 - fx) * fy + h11 * fx * fy
            dx, dy = dx * inertia - gx * (1 - inertia), dy * inertia - gy * (1 - inertia)
            ln = np.sqrt(dx * dx + dy * dy)
            still = ln < 1e-9
            ang = (np.sin(x * 12.9898 + y * 78.233) * 43758.547 % 1).astype(np.float32) * 6.2832  # from the position
            dx = np.where(still, np.cos(ang), dx / np.maximum(ln, 1e-9))
            dy = np.where(still, np.sin(ang), dy / np.maximum(ln, 1e-9))
            nx, ny = x + dx, y + dy
            alive &= (nx >= 0) & (nx < ww - 1) & (ny >= 0) & (ny < hh - 1)
            ni, nj = np.clip(nx.astype(np.int32), 0, ww - 2), np.clip(ny.astype(np.int32), 0, hh - 2)
            nfx, nfy = nx - ni, ny - nj
            hn = (hm[nj, ni] * (1 - nfx) * (1 - nfy) + hm[nj, ni + 1] * nfx * (1 - nfy)
                  + hm[nj + 1, ni] * (1 - nfx) * nfy + hm[nj + 1, ni + 1] * nfx * nfy)
            dh = hn - hc
            cap = np.maximum(-dh * speed * water * capacity, min_cap)
            dep = (sed > cap) | (dh > 0)
            amt = np.where(dep, np.where(dh > 0, np.minimum(dh, sed), (sed - cap) * deposit),
                           -np.minimum((cap - sed) * erode, -dh * 0.5))
            amt = np.where(alive, amt, 0).astype(np.float32)
            sed -= amt
            change = np.zeros(hh * ww, np.float32)
            for oi, oj, wgt in ((0, 0, (1 - fx) * (1 - fy)), (1, 0, fx * (1 - fy)), (0, 1, (1 - fx) * fy), (1, 1, fx * fy)):
                change += np.bincount((j + oj) * ww + i + oi, weights=amt * wgt, minlength=hh * ww).astype(np.float32)
            hm += cv2.GaussianBlur(change.reshape(hh, ww), (0, 0), brush)
            speed = np.minimum(np.sqrt(np.maximum(speed * speed - dh * gravity, 0)), 6)
            water *= 1 - evaporate
            x, y = nx, ny
    return hm


# Marshes are low, flat ground
height = height * (1 - swamp_soft) + (0.05 + 0.03 * rolling) * swamp_soft * (land > 0)

# Erosion: the ranges are carved by running water in three passes (big valleys at 1/4 resolution, their
# tributaries at 1/2, gullies at full resolution), so close up the mountains show ridges and branching valleys like real terrain instead
# of round noise blobs. Water starts on the foothills too (fewer droplets), so the carving fades out gently.
EROSION_SCALE = 7  # height scale for the droplet physics
# where to carve: high ground, and wherever the PSD draws peaks (lower ranges get valleys too)
rweight = (np.maximum(np.clip((height - 0.2) / 0.3, 0, 1), np.clip(peaks * 1.3, 0, 1)) * (1 - swamp_soft)).astype(np.float32)
soft = cv2.GaussianBlur(np.maximum(np.clip((height - 0.12) / 0.3, 0, 1), peaks), (0, 0), 12).astype(np.float32)
eroded = height.copy()
for f, per_px, batch, steps in ((4, 1.2, 25_000, 45), (2, 1.0, 40_000, 45), (1, 0.5, 100_000, 30)):
    small = cv2.resize(eroded, (W // f, H // f), interpolation=cv2.INTER_AREA)
    spawn = cv2.resize(soft, small.shape[::-1], interpolation=cv2.INTER_AREA) + 1e-4
    out = droplets(small * EROSION_SCALE * 4 / f, spawn, per_px, batch, steps, seed=f"droplets {f}") / (EROSION_SCALE * 4 / f)
    eroded += cv2.resize(out - small, (W, H), interpolation=cv2.INTER_CUBIC) * smooth(np.clip(soft * 1.5, 0, 1))
height = (height + 0.85 * (eroded - height)) * (land > 0)
del small, spawn, out, eroded, soft

# La Frattura, traced on the painted map: a long chasm running NNE-SSW, widest in the middle, with jagged
# walls. RIFT_MASK is also the outline of the "pit" zone (data/eras.geojson)
RIFT = [(4053, 2383), (4040, 2405), (4028, 2435), (4018, 2465), (4010, 2495), (4002, 2528)]


def rift_mask(width=17):
    m = np.zeros((H, W), np.uint8)
    pts = np.array(RIFT, np.float32)
    seg = np.r_[0, np.cumsum(np.hypot(*np.diff(pts, axis=0).T))]
    jag = noise(3, 700)
    for t in np.linspace(0, seg[-1], 400):
        x, y = np.interp(t, seg, pts[:, 0]), np.interp(t, seg, pts[:, 1])
        r = 3 + width * max(np.sin(np.pi * t / seg[-1]), 0) ** 0.7 * (0.75 + 0.5 * jag[int(y), int(x)])
        cv2.circle(m, (int(round(x)), int(round(y))), int(round(r)), 1, -1)
    # jagged walls: the outline is warped by two noise fields (up to ~9 px), then roughened a little more
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    wx, wy = (noise(4, 500) - 0.5) * 18, (noise(4, 500, tag="y") - 0.5) * 18
    m = cv2.remap(m.astype(np.float32), xx + wx, yy + wy, cv2.INTER_LINEAR)
    del yy, xx, wx, wy
    edge = cv2.GaussianBlur(m, (0, 0), 1.2) + (noise(3, 1200) - 0.5) * 0.6
    return edge > 0.5


def rift(h, depth=0.7, rim=0.1):
    """A chasm: sheer walls down to a deep floor, the ground raised a little along its lips"""
    m = RIFT_MASK.astype(np.uint8)
    inside = cv2.distanceTransform(m, cv2.DIST_L2, 5)
    outside = cv2.distanceTransform(1 - m, cv2.DIST_L2, 5)
    h = h - depth * smooth(np.clip(inside / 6, 0, 1))
    return h + rim * np.exp(-outside / 10) * (1 - m) * (0.7 + 0.6 * rough)


def ridge(h, points, width, height_):
    """A mountain range along a polyline"""
    m = np.zeros((H, W), np.uint8)
    cv2.polylines(m, [np.array(points, np.int32)], False, 255, thickness=width)
    m = cv2.GaussianBlur(m.astype(np.float32) / 255, (0, 0), width / 3)
    return h + m * height_ * (0.5 + 0.8 * ridges)


RIFT_MASK = rift_mask()
# Outline of the chasm for the "pit" zone of the eras
_c = max(cv2.findContours(RIFT_MASK.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)[0], key=cv2.contourArea)
_c = cv2.approxPolyDP(_c, 0.8, True)[:, 0, :]
(OUT / "eras.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": [{"type": "Feature",
    "properties": {"kind": "pit", "from": 1, "name": "La Frattura"},
    "geometry": {"type": "Polygon", "coordinates": [[to_lnglat(float(x), float(y)) for x, y in [*_c, _c[0]]]]}}]}, separators=(",", ":")))

# Perdol: before the earthquake the Picchi di Kaphnur ran north to the border with Dreamor;
# then half of the range sank into the chasm ("La Frattura").
PERDOL = (4004, 2426)
KAPHNUR_RIDGE = [(3960, 2640), (3985, 2540), (4000, 2440), (4008, 2360), (4014, 2305)]
ERAS = {
    "antica": lambda h: ridge(h, KAPHNUR_RIDGE, 46, 0.55),
    "oggi": lambda h: rift(h),
}


def hillshade(h, azimuth=315, altitude=40, z=90):
    """Lambert shading: light from azimuth (degrees from north, clockwise), image rows grow southwards"""
    gy, gx = np.gradient(cv2.GaussianBlur(h, (0, 0), 1.2))
    dzdx, dzdn = gx * z, -gy * z  # east and north slopes
    n = np.stack([-dzdx, -dzdn, np.ones_like(h)])
    n /= np.linalg.norm(n, axis=0)
    az, alt = np.radians(azimuth), np.radians(altitude)
    light = np.array([np.cos(alt) * np.sin(az), np.cos(alt) * np.cos(az), np.sin(alt)])
    return np.tensordot(light, n, axes=1)


flat = np.sin(np.radians(40))
forest, woods = zone("forest") & (land > 0), zone("woods") & (land > 0) & ~zone("forest")
desert, ice = mask("desert", 6), mask("ice", 4)

# ---------- Raster tiles (Web Mercator, z/x/y) ----------
# Rasters are rendered at 2x (9600x6400: 480 px per degree) and cut into 256px tiles for each zoom,
# reprojected exactly (the vector data is in lng/lat, so tiles and vectors line up at every zoom).
S2 = 2
from tiles import tiles as _tiles


def tiles(img, name, zmin=4, zmax=10, quality=80, box=None):
    _tiles(img, OUT / "tiles" / name, zmin, zmax, quality, box)


def up(a, interp=cv2.INTER_CUBIC):
    return cv2.resize(a, (W * S2, H * S2), interpolation=interp)


def fresh_water():
    """Rivers and lakes, for the greener ground around them"""
    m = raster(geojson("lakes"))
    for f in geojson("rivers"):
        g = f["geometry"]
        for line in ([g["coordinates"]] if g["type"] == "LineString" else g["coordinates"]):
            p = np.round(np.column_stack(frame.to_px(*np.array(line, np.float64).T))).astype(np.int32)
            cv2.polylines(m, [p], False, 1, 3)
    return m > 0


# Altitude tint range: from the top of the hills to the highest summits
TINT_LO, TINT_HI = np.percentile(height[land > 0], 75), np.percentile(height[land > 0], 99.7)
# Today over the whole map; the other eras only where they differ from it (ERA_BOX, painting px), drawn by
# the atlas over today's tiles in the years before the change (src/history.yml)
_pts = np.array(KAPHNUR_RIDGE + list(RIFT), np.float32)
ERA_BOX = {"antica": (*(_pts.min(0) - 120), *(_pts.max(0) + 120))}
RENDER = ["oggi", "antica"]
if "--era" in sys.argv: RENDER = [sys.argv[sys.argv.index("--era") + 1]]
land2 = up(cv2.GaussianBlur(land.astype(np.float32), (0, 0), 1.5))
for era in RENDER:
    h = ERAS[era](height.copy())
    # Soft shading like a web map's terrain layer: the heightmap smoothed (no grain, no small crests: the
    # ranges keep their ridges and massifs), light from the north-west blended with a little from the north
    if "--landcover" not in sys.argv:
        h2 = up(cv2.GaussianBlur(h, (0, 0), 1.6))
        s2 = 0.7 * hillshade(h2, 315, 45, z=150 * S2) + 0.3 * hillshade(h2, 0, 50, z=150 * S2)
        del h2
        # Cool grey shadows, white light, alpha by strength
        dark = np.clip((flat - s2) / flat, 0, 1) ** 0.8
        light = np.clip((s2 - flat) / (1 - flat), 0, 1)
        rgba = np.zeros((H * S2, W * S2, 4), np.uint8)
        shadow = s2 < flat
        rgba[shadow, :3] = (58, 72, 64)  # green-grey: shadows over the green land cover
        rgba[~shadow, :3] = (255, 255, 255)
        a_s = np.where(shadow, dark * 160, light * 110).astype(np.float32) / 255
        del dark, light, shadow
        rgba[..., 3] = np.clip(a_s * 255 * land2, 0, 255).astype(np.uint8)
        del a_s
        if "--no-tiles" not in sys.argv: tiles(rgba, f"relief-{era}", box=ERA_BOX.get(era))
        del rgba
        del s2
    # Land cover (landcover.py): bands of plain, hill, upland, rock and snow, woods, sand and marsh (1x,
    # zoom 4-9: colour changes slowly, MapLibre stretches it further)
    q = np.clip((cv2.GaussianBlur(h, (0, 0), 2) - TINT_LO) / (TINT_HI - TINT_LO), 0, 1)
    lc = landcover.paint(q, hills, mountains, peaks, forest, woods, desert, ice, swamp_area, fresh_water(), noise(5, 60, tag="cover"))
    edge = cv2.GaussianBlur((land > 0).astype(np.float32), (0, 0), 1.5)
    cover = np.dstack([lc, edge * 255]).clip(0, 255).astype(np.uint8)
    if "--no-tiles" not in sys.argv: tiles(cover, f"landcover-{era}", zmax=9, box=ERA_BOX.get(era))
    del lc, cover, q, edge
    print("relief", era)
if "--landcover" in sys.argv: sys.exit()

# Symbols by dart throwing (blue noise): random candidates kept with a probability given by the mask,
# never closer than a minimum spacing. In ranks: rank 0 is sparse (seen from far), each next rank fills
# in between at a smaller spacing (shown closer up), so on screen the density stays about the same.
def darts(seed, density, spacings, tries, skip=None, kept=None, fit=None, others=None):
    """fit(x, y, rank): the symbol must fit there (on land); others: points of other kinds, kept 1.2 spacings away (at most 40 px)"""
    from scipy.spatial import cKDTree
    away = cKDTree(np.array([(x, y) for x, y, *_ in others])) if others else None
    kept = list(kept or [])  # (x, y, rank)
    cell = min(spacings) / 1.42
    gw, gh = int(W / cell) + 1, int(H / cell) + 1
    grid = -np.ones((gh, gw), np.int32)
    for k, (x, y, _) in enumerate(kept):
        grid[int(y / cell), int(x / cell)] = k
    start = len(kept)
    rng = gen(f"darts {seed}")
    for rank, spacing in enumerate(spacings):
        reach = int(np.ceil(spacing / cell))
        xs, ys, rs = rng.uniform(0, W, tries), rng.uniform(0, H, tries), rng.random(tries)
        for x, y, r in zip(xs, ys, rs):
            if r > density[int(y), int(x)] or (skip is not None and skip(x, y)):
                continue
            if (fit is not None and not fit(x, y, rank)) or (away is not None and away.query_ball_point((x, y), min(spacing * 1.2, 40))):
                continue
            gx, gy = int(x / cell), int(y / cell)
            if grid[gy, gx] >= 0:
                continue
            near = grid[max(0, gy - reach):gy + reach + 1, max(0, gx - reach):gx + reach + 1]
            if any((kept[k][0] - x) ** 2 + (kept[k][1] - y) ** 2 < spacing ** 2 for k in near[near >= 0]):
                continue
            grid[gy, gx] = len(kept)
            kept.append((x, y, rank))
    return kept[start:]


def ramp(m, lo, hi):
    return np.clip((m - lo) / (hi - lo), 0, 1) * (land > 0)


def point(kind, x, y, rank, size, **extra):
    return {"type": "Feature", "properties": {"kind": kind, "rank": rank, "size": round(float(size), 2), **extra}, "geometry": {"type": "Point", "coordinates": to_lnglat(float(x), float(y))}}


# Classic symbols must stay on land: never cut by the coast or a lake. A symbol is biggest on the map (in image
# px) when its rank first shows (icons grow slower than the map), so it must fit there at that zoom.
# Icon sizes as in app.js: base size in px, SIZE at zooms 5, 6.5, 7.4, 8.4, 9.4, 10, and the rank zooms.
ICON = {"crag": (44, 40, [0.48, 0.95, 1.3, 1.95, 2.5, 2.8]), "tree": (18, 22, [0.36, 0.72, 0.95, 1.2, 1.45, 1.55]),
        "bump": (24, 14, [0.5, 1, 1.25, 1.55, 1.85, 2]), "dune": (24, 10, [0.5, 0.8, 1, 1.25, 1.5, 1.6]),
        "marsh": (24, 12, [0.5, 1, 1.25, 1.55, 1.85, 2])}
SIZE_ZOOMS, RANK_ZOOM = [5, 6.5, 7.4, 8.4, 9.4, 10], [5.7, 6.9, 7.9, 8.9]  # rank 0: the whole-map view
inland = cv2.distanceTransform(land, cv2.DIST_L2, 5)  # distance to the sea or a lake


def fits(kind, size=1.35):
    def test(x, y, rank):
        zoom = RANK_ZOOM[min(rank, 3)]
        w, h, sizes = ICON[kind]
        px = size * np.interp(zoom, SIZE_ZOOMS, sizes) / (512 / 360 * K * 2 ** zoom)  # image px per icon px
        half, top = w / 2 * px * 0.85, h * px * 0.9  # the drawings leave a little margin
        xi, yi = int(x), int(y)
        return all(0 <= yy < H and inland[yy, xi] >= half for yy in (yi, int(y - top / 2), int(y - top)))
    return test


pts = []
near_perdol = lambda x, y: np.hypot(x - PERDOL[0], y - PERDOL[1]) < 75
# Mountains and peaks share the space; spacings in image pixels (zoom 7: ~0.38 screen px per image px)
relief_d = np.maximum(ramp(peaks, 0.35, 0.7), ramp(mountains, 0.55, 0.9))
mounts = darts("mounts", relief_d, [125, 84, 56], 300_000, near_perdol)
for x, y, rank in mounts:
    p_ = peaks[int(y), int(x)]
    pts.append(point("peak" if p_ > 0.5 else "mountain", x, y, rank, 0.8 + 0.35 * min(1, p_ + mountains[int(y), int(x)] * 0.3) + jit(x, y) * 0.15))
hills_d = ramp(hills, 0.6, 0.9) * 0.7 * (relief_d < 0.2)
for x, y, rank in darts("hills", hills_d, [170, 110, 74], 200_000, near_perdol, kept=mounts):
    pts.append(point("hill", x, y, rank, 0.75 + jit(x, y) * 0.25))
# Crags: the mountain chains of the illustrated style. Single peaks packed so they overlap (drawn north
# to south, the front ones hide the feet of those behind): the mountain areas read as ranges, not as
# separate mountains. Four ranks, the last one for the closest zooms. Taller and snowy where higher.
# The PSD "mountains" layer is mostly the brown uplands of the painted map (half the land): only its core
# makes ranges, the rest becomes hills; the true rocky ranges are the "peaks" layer
crag_d = np.maximum(ramp(peaks, 0.25, 0.6), ramp(mountains, 0.93, 1.0)) * ~swamp_area
snow_line = np.percentile(height[crag_d > 0.5], 80)  # the highest fifth of the ranges
crag_pts = darts("crags", crag_d, [72, 48, 32, 21], 450_000, near_perdol, fit=fits("crag", 1.6))
# Peak height by its rank among all the crags (the height field is smooth, so a range rises to its core and
# falls to its foothills): low broad peaks, middle ones, tall sharp ones (shape v // 3 in app.js), and size
# Each peak scores half on its height and half on how far it rises above the ground around it (summits on
# the crest beat the spurs); a steep curve leaves a few dominant summits among many small peaks
pct = lambda a: (np.argsort(np.argsort(a)) + 0.5) / max(len(a), 1)
around = cv2.GaussianBlur(height, (0, 0), 30)
crag_h = np.array([height[int(y), int(x)] for x, y, _ in crag_pts])
crag_p = np.array([height[int(y), int(x)] - around[int(y), int(x)] for x, y, _ in crag_pts])
crag_q = pct(0.5 * pct(crag_h) + 0.5 * pct(crag_p))
for (x, y, rank), hv, q in zip(crag_pts, crag_h, crag_q):
    tall = float(np.clip(q + jit_normal(x, y, 0.05), 0, 0.999))
    pts.append(point("crag-snow" if hv > snow_line else "crag", x, y, rank, 0.55 + 0.95 * tall ** 1.6 + jit(x, y, 1) * 0.08,
                     v=int(tall * 3) * 3 + int(jit(x, y, 2) * 3)))
# Trees: forests dense, woods sparse
# Marshes come first and keep only a few trees: water and reeds must read as a swamp, not as a wood
marsh_pts = darts("marsh", swamp_area.astype(np.float32), [44, 30, 20], 300_000, fit=fits("marsh"), others=crag_pts)
for x, y, rank in marsh_pts:
    pts.append(point("marsh", x, y, rank, 0.85 + jit(x, y) * 0.3))
# Clumps and glades: the density breathes with a noise instead of an even scatter. Trees grow bigger deep
# inside a wood than at its edge; firs on the higher ground, broadleaf trees lower down (mixed in between)
clumps = np.clip(0.4 + 0.8 * smooth(noise(3, 50)), 0, 1)
tree_d = np.where(forest, 1.0, np.where(woods, 0.5, 0.0)).astype(np.float32) * np.where(swamp_area, 0.12, 1.0) * clumps
tree_pts = darts("trees", tree_d, [48, 31, 20], 700_000, fit=fits("tree"), others=crag_pts + marsh_pts)
depth = cv2.distanceTransform((forest | woods).astype(np.uint8), cv2.DIST_L2, 5)
tree_h = np.array([height[int(y), int(x)] for x, y, _ in tree_pts])
fir_q = pct(tree_h) + np.array([jit_normal(x, y, 0.15) for x, y, _ in tree_pts])
for (x, y, rank), fq in zip(tree_pts, fir_q):
    inner = float(np.clip(depth[int(y), int(x)] / 40, 0, 1))
    pts.append(point("tree", x, y, rank, 0.7 + 0.45 * inner + jit(x, y, 1) * 0.12,
                     zone="forest" if forest[int(y), int(x)] else "woods", fir=int(fq > 0.55)))
# Bumps: the dense rounded hills of the illustrated style (its own kind, other styles ignore it)
bumps_d = np.maximum(ramp(hills, 0.4, 0.75), ramp(mountains, 0.55, 0.85)) * (crag_d < 0.15) * ~forest * ~swamp_area
bump_pts = darts("bumps", bumps_d, [40, 27, 18], 400_000, near_perdol, fit=fits("bump"), others=crag_pts + tree_pts + marsh_pts)
# Hills sized like the peaks: by their height and how far they rise above the ground around them
bump_h = np.array([height[int(y), int(x)] for x, y, _ in bump_pts])
bump_p = np.array([height[int(y), int(x)] - around[int(y), int(x)] for x, y, _ in bump_pts])
bump_q = pct(0.5 * pct(bump_h) + 0.5 * pct(bump_p))
for (x, y, rank), q in zip(bump_pts, bump_q):
    t = float(np.clip(q + jit_normal(x, y, 0.06), 0, 1))
    pts.append(point("bump", x, y, rank, 0.6 + 0.7 * t ** 1.3 + jit(x, y, 1) * 0.06))
# Small marks that fill the empty plains and deserts close up: grass tufts, dunes
plains_d = ((land > 0) & ~forest & ~woods & (hills < 0.3) & (mountains < 0.3) & (peaks < 0.2) & (ice < 0.3) & (desert < 0.3)).astype(np.float32) * 0.5
for x, y, rank in darts("grass", plains_d, [130, 90], 120_000):
    pts.append(point("grass", x, y, rank + 1, 0.8 + jit(x, y) * 0.3))
for x, y, rank in darts("dunes", ramp(desert, 0.6, 0.9) * (relief_d < 0.2), [120, 80], 120_000, fit=lambda x, y, r: fits("dune")(x, y, r + 1), others=crag_pts + tree_pts + bump_pts + marsh_pts):
    pts.append(point("dune", x, y, rank + 1, 0.8 + jit(x, y) * 0.3))

# Elevation in metres: a power curve (low plains, steep summits) scaled so Monte Atros is 6000 m, then a
# smooth local correction so the other named summits get their elevation too
from scipy.ndimage import maximum_filter
from skimage.measure import find_contours
hc = cv2.GaussianBlur(ERAS["oggi"](height.copy()), (0, 0), 3) * (land > 0)
m0 = np.maximum(hc, 0) ** 1.4


def summit(a, x, y, r=60):
    w = a[max(0, y - r):y + r, max(0, x - r):x + r]
    j, i = np.unravel_index(int(w.argmax()), w.shape)
    return float(w.max()), max(0, x - r) + i, max(0, y - r) + j


m0 *= SUMMITS[0][2] / summit(m0, *SUMMITS[0][1])[0]
metres = m0.copy()
for _, (sx, sy), target, _, _ in SUMMITS[1:]:
    top, tx, ty = summit(m0, sx, sy)
    r = 700
    win = np.s_[max(0, ty - r):ty + r, max(0, tx - r):tx + r]
    yy, xx = np.mgrid[win]
    metres[win] *= 1 + (target / top - 1) * np.exp(-((xx - tx) ** 2 + (yy - ty) ** 2) / (2 * 230.0 ** 2))
del m0
# The elevation of any point (the app's "what is here"): a grid of a quarter of the painting, each cell the highest
# point in it (so a summit reads as on the map), one byte in steps of 25 m (0-6000 m), a grey PNG
ELE_STEP, ELE_CELL = 25, 4
gh, gw = H // ELE_CELL, W // ELE_CELL
ele = metres[:gh * ELE_CELL, :gw * ELE_CELL].reshape(gh, ELE_CELL, gw, ELE_CELL).max(axis=(1, 3))
cv2.imwrite(str(OUT / "elevation.png"), np.clip(np.rint(ele / ELE_STEP), 0, 255).astype(np.uint8), [cv2.IMWRITE_PNG_COMPRESSION, 9])
contours = []
for level in range(250, 6001, 250):
    for c in find_contours(metres, level):
        if len(c) < 30:
            continue
        l = c[:, ::-1].astype(np.float32).reshape(-1, 1, 2)
        l = cv2.approxPolyDP(l, 0.8, False)[:, 0, :]
        contours.append({"type": "Feature", "properties": {"m": level}, "geometry": {"type": "LineString", "coordinates": [to_lnglat(float(x), float(y)) for x, y in l]}})
(OUT / "contours.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": contours}, separators=(",", ":")))
# Summits: local maxima with their elevation, the highest first (rank: shown from farther away); a summit
# near a named peak of the atlas carries its id
peak_at = maximum_filter(metres, size=161)
ys, xs = np.nonzero((metres == peak_at) & (metres > 1200))
order = np.argsort(-metres[ys, xs])
named = {sid: summit(metres, *xy) for sid, xy, _, amp, _ in SUMMITS if amp}
peaks = []
for k in order[:80]:
    x, y, v = int(xs[k]), int(ys[k]), float(metres[ys[k], xs[k]])
    sid = next((i for i, (_, nx, ny) in named.items() if abs(nx - x) < 40 and abs(ny - y) < 40), None)
    props = {"m": int(round(v)), "rank": 0 if len(peaks) < 12 else 1 if len(peaks) < 35 else 2}
    if sid:
        props["id"] = sid
    peaks.append({"type": "Feature", "properties": props, "geometry": {"type": "Point", "coordinates": to_lnglat(x, y)}})
(OUT / "peaks.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": peaks}, separators=(",", ":")))
print("summits", [(f["properties"].get("id", ""), f["properties"]["m"]) for f in peaks[:8]])

# Coast ripples (classic): lines at fixed distances out to sea, from the distance to the coast, so they
# round off the corners instead of folding over like a line offset. Two sets: wide from far, tight close up.
RIPPLES = {"far": [10, 22, 36], "near": [3, 7, 12]}
ripples = []
for set_, dists in RIPPLES.items():
    for i, dist in enumerate(dists):
        ring = ((sea <= dist) & (land == 0)) | (land > 0)
        found, _ = cv2.findContours(ring.astype(np.uint8), cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)
        for c in found:
            c = c[:, 0, :].astype(np.float32)
            if len(c) < 24:
                continue
            # smooth along the ring (it is closed), then keep every 3rd point
            k = min(7 if set_ == "far" else 4, len(c) // 8)
            g = np.exp(-0.5 * (np.arange(-3 * k, 3 * k + 1) / k) ** 2)
            g /= g.sum()
            pad = np.concatenate([c[-3 * k:], c, c[:3 * k]])  # closed ring: wrap around
            c = np.stack([np.convolve(pad[:, a], g, "valid") for a in (0, 1)], 1)[::3]
            coords = [to_lnglat(float(x), float(y)) for x, y in c]
            ripples.append({"type": "Feature", "properties": {"set": set_, "i": i},
                            "geometry": {"type": "LineString", "coordinates": coords + coords[:1]}})
(OUT / "ripples.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": ripples}, separators=(",", ":")))
print("ripples", len(ripples))

# Hex terrain (the hex style): every hex of the three grids classified from the masks, as on the
# colour hex maps (one flat terrain per hex). Same grid as app.js: flat-topped, column i at x = 1.5 s i,
# row j at y = d j (+ d/2 on odd columns), d = hex size in image px from the atlas scale.
ATLAS = Path(__file__).resolve().parents[2] / "data" / "atlas.it.js"
per_unit = json.loads(ATLAS.read_text().split("=", 1)[1].strip().rstrip(";"))["config"]["scale"]["perUnit"]
hill_m = np.maximum(ramp(hills, 0.4, 0.75), ramp(mountains, 0.55, 0.85)) > 0.5
CLASSES = [  # code, mask, share of the hex's land needed (first match wins)
    ("i", ice > 0.5, 0.4), ("s", swamp_area, 0.35), ("m", crag_d > 0.5, 0.4), ("d", desert > 0.5, 0.4),
    ("f", forest, 0.4), ("h", hill_m, 0.4), ("w", woods | forest, 0.4),
]
bridges_px = [(*frame.to_px(*f["geometry"]["coordinates"]), np.radians(f["properties"]["angle"]))
              for f in json.loads((SRC / "bridges.geojson").read_text())["features"]]
hexes = []
for km in [160, 40, 10]:
    d = km / per_unit
    sq = d / np.sqrt(3)
    cols, rows = int((W + sq) / (1.5 * sq)) + 2, int((H + d) / d) + 2
    step = max(d / 10, 1.0)
    oy, ox = np.mgrid[-d / 2:d / 2 + 1e-6:step, -sq:sq + 1e-6:step]
    keep = np.abs(ox) <= sq - np.abs(oy) / np.sqrt(3)
    ox, oy = ox[keep], oy[keep]
    ii, jj = np.meshgrid(np.arange(cols), np.arange(rows), indexing="ij")
    cx = ii * 1.5 * sq
    cy = jj * d + np.where(ii % 2, d / 2, 0)
    xs = np.clip((cx[..., None] + ox).astype(int), 0, W - 1)
    ys = np.clip((cy[..., None] + oy).astype(int), 0, H - 1)
    inside = (cx[..., None] + ox >= 0) & (cx[..., None] + ox < W) & (cy[..., None] + oy >= 0) & (cy[..., None] + oy < H)
    on = (land[ys, xs] > 0) & inside
    n_land = on.sum(-1)
    frac = n_land / keep.sum()
    out = np.full((cols, rows), ".", "<U1")
    near = sea[np.clip(cy.astype(int), 0, H - 1), np.clip(cx.astype(int), 0, W - 1)] < max(d, 14)
    out[(frac > 0) | near] = "~"
    landhex = frac >= 0.5
    # a bridge over the water (a strait, as at Laskhan) rests on land at both ends: the hexes under its ends
    # are land when they hold any, or the bridge would stand in the sea
    for bx, by, ang in bridges_px:
        if land[int(by), int(bx)] > 0:
            continue  # over a river
        for s in (-1, 1):
            ex, ey = bx + s * 0.6 * sq * np.cos(ang), by + s * 0.6 * sq * np.sin(ang)
            k = np.argmin((cx - ex) ** 2 + (cy - ey) ** 2)
            if frac.flat[k] > 0:
                landhex.flat[k] = True
    out[landhex] = "c"
    for code, m, need in reversed(CLASSES):  # reversed: the first class in the list is written last and wins
        share = (m[ys, xs] & on).sum(-1) / np.maximum(n_land, 1)
        out[landhex & (share >= need)] = code
    hexes.append({"km": km, "cols": cols, "rows": rows, "cells": "".join(out.T.ravel())})  # row-major: j * cols + i
    print("hexes", km, cols, rows, {c: int((out == c).sum()) for c in ".~cwfhmdsi"})
(OUT / "hexes.json").write_text(json.dumps({"perUnit": per_unit, "levels": hexes}, separators=(",", ":")))
print("contours", len(contours))
# Era symbols: the Picchi di Kaphnur before the Frattura (era 0 only)
line = np.array(KAPHNUR_RIDGE, np.float32)
rng = gen("kaphnur")
for (x0, y0), (x1, y1) in zip(line[:-1], line[1:]):
    for t in np.linspace(0, 1, 5, endpoint=False):
        for _ in range(2):
            x, y = x0 + (x1 - x0) * t + rng.normal(0, 12), y0 + (y1 - y0) * t + rng.normal(0, 6)
            pts.append({"type": "Feature", "properties": {"kind": "peak", "rank": 0, "size": round(float(1.1 + rng.random() * 0.3), 2), "to": 0}, "geometry": {"type": "Point", "coordinates": to_lnglat(float(x), float(y))}})
(OUT / "symbols.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": pts}, separators=(",", ":")))
print("symbols", len(pts))
