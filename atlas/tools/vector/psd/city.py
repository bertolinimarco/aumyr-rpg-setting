"""City maps: turns the layered PSD of a city map into its vector source, maps/cities/<id>/ (one shot: the PSDs
retire, as the world map's did; the source is then edited by hand, in QGIS or with the atlas editor).

The city is placed on the planet at its place (src/places.yml, through frame.py), north up, at `scale` metres
per PSD pixel (0.5: the houses of the paintings are 20-25 px, about 11 m).

What the PSDs hold (all the capitals were made the same way):
  Terrain group     soft painted masks: acqua/laghi (water), forest, ghiaccio (ice), mountains low/mid/high,
                    giardini/parco (gardens), campi (fields); the rest (noise, ground, grass, clouds) is texture
  città / city      the roads (a stroke layer: a network) and the buildings (a layer of separate blobs);
                    overlay copies of them are shading
  other groups      structures: walls, bridges, ports and the landmarks of the numbered places
  Labels - Numbers  the numbered circles, the legend and the district names (labels.geojson)

Usage: python city.py <id> <file.psd> [--scale 0.5]
Writes maps/cities/<id>/: city.json and buildings, roads, water, beach, forest, ice, mountain, garden, fields,
structures, labels (.geojson). Beaches come from the finished painting (the site's map-<id>.jpg), not the layers.
"""
import json
import math
import re
import sys
from pathlib import Path

import cv2
import numpy as np
from psd_tools import PSDImage
from skimage.morphology import skeletonize

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import frame  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]
R_M = frame.R_KM * 1000
LABELS, TITLES = "Labels - Numbers", "Titoli + compass"
TERRAIN = [  # layer name → kind (first match); anything else in the Terrain group is texture
    (r"acqua|lagh|lago|fium|mare|water|acid", "water"),
    (r"forest|bosc|alberi", "forest"),
    (r"ghiacc|neve|ice|snow", "ice"),
    (r"mountains? high", "mountain-high"), (r"mountains? mid", "mountain-mid"), (r"mountains? low|montagn|rocc|collin", "mountain-low"),
    (r"giardin|parco|green|verde", "garden"),
    (r"campi|fields", "fields"),
]
CITY_GROUPS = r"^(città|citta|city)$"
ROAD_LAYERS = r"street|strad|road|vie\b"
WALL_LAYERS = r"mura|wall|sentier"
SQUARE_LAYERS = r"piazz|square|plaza"
# layers whose names say nothing, per city: name → a terrain kind, a structure kind (bridge, wall, square,
# landmark) or skip
LAYERS = {
    # the city stands on pillars of rock joined by bridges, over geysers and acid pools; the painted mountains
    # mid/high are mist and shadows, not relief
    "daxxos": {"Layer 1": "pillar", "Layer 1 copy": "skip", "collegamenti": "bridge", "pozze acide": "water-acid",
               "fiume acido": "water-acid", "mountains mid (clone stamp, 50% opacity, medium size)": "skip",
               "mountains high (small size, opacity 50-60%)": "skip"},
    # a city on stilts over the marsh: its painted mountains are texture, only the hillocks (collinette) rise
    # the painted "forest" is a texture over the lava fields: no trees in Kaphnur
    "kaphnur": {"forest (opacity + flow 100% soft brush)": "skip"},
    # the fields and mist overlay is the texture of La Fossa, not fields
    "viriana": {"campi + nebbia": "skip"},
    "nordur": {"mountains mid (clone stamp, 50% opacity, medium size)": "skip", "mountains high (small size, opacity 50-60%)": "skip"},
}
# the ground of a city (ground.geojson and city.json `ground`): no layer of its own in the PSDs, so read from the
# finished painting. base: the kind of the ground everywhere; areas: other kinds, by their colour (h 0-180,
# s and v 0-255, on the painting blurred over some 10 m). Kinds: steppe, sand, redearth, snow, rock, basalt,
# lava, alkali, crust, marsh, cave, earth (dark), meadow (sunlit, yellow-green), grass (grass is also the world's own ground:
# no base needed, unless the world draws something under the city)
ISLANDS = {"veloras"}
# cities whose water layer runs on under the land painted over it (Kaphnur's rocks of the south, Nordur's marsh,
# Veloras's slopes, a ring round Khoralis's temple): their water is only where the finished painting is blue
BLUE = lambda h, s, v: (h >= 95) & (h <= 125) & (s >= 90)
SEA_FROM_PAINTING = {"kaphnur": BLUE, "nordur": BLUE, "veloras": BLUE, "khoralis": BLUE}  # cities whose islands are painted over the water
GREEN = lambda h, s, v: (h >= 33) & (h <= 85) & (s >= 70) & (v >= 60)  # green grass, as painted
GROUND = {
    # a base of grass all the same: the world's river runs across the city (not along the painted ones)
    "atanis": {"base": "grass", "areas": [("meadow", lambda h, s, v: (h >= 22) & (h <= 34) & (s >= 130) & (v >= 160))]},
    "brean": {"base": "steppe", "areas": [("grass", GREEN)]},
    "dunmere": {"base": "snow", "areas": [("rock", lambda h, s, v: (s <= 70) & (v <= 165) & (v >= 60))]},
    "elerin": {"base": "sand", "areas": [("grass", GREEN)]},
    "fivestar": {"base": "earth", "areas": [("grass", GREEN)]},
    "kaphnur": {"base": "basalt", "areas": [
        ("sand", lambda h, s, v: (s <= 80) & (v >= 165)),
        ("lava", lambda h, s, v: ((h <= 14) | (h >= 170)) & (s >= 90) & (v >= 80))]},
    "kartar": {"base": "steppe", "areas": [("grass", GREEN)]},
    "khoralis": {"areas": [("rock", lambda h, s, v: (v <= 85))]},
    "meentum": {"base": "cave", "areas": []},
    "nordur": {"base": "marsh", "areas": []},
    "pendor": {"base": "steppe", "areas": [("grass", GREEN)]},
    "silverstone": {"base": "steppe", "areas": [("grass", GREEN)]},
    "veloras": {"base": "rock", "areas": [("grass", GREEN)]},
    "viriana": {"base": "sand", "areas": [
        ("redearth", lambda h, s, v: (h <= 17) & (s >= 140) & (v >= 120)),
        ("earth", lambda h, s, v: (h >= 20) & (h <= 26) & (s >= 130) & (v <= 142))]},  # La Fossa
    "daxxos": {"base": "alkali", "areas": [
        ("redearth", lambda h, s, v: ((h <= 12) | (h >= 172)) & (s >= 55) & (v >= 100)),
        ("crust", lambda h, s, v: (s <= 30) & (v >= 120) & (v <= 185)),
    ]},
}
TEXTURE_LAYERS = r"luci|light|ombr|shadow|effetto|sporco"  # in the city group, not things (Nordur: luci, dots of light)


def main():
    cid, path = sys.argv[1], sys.argv[2]
    own = LAYERS.get(cid, {})
    terrain_kind = lambda name: own.get(name) if own.get(name, "").split("-")[0] in ("water", "forest", "ice", "mountain", "pillar", "garden", "fields") \
        else None if name in own else next((k for rx, k in TERRAIN if re.search(rx, name, re.I)), None)
    scale = float(sys.argv[sys.argv.index("--scale") + 1]) if "--scale" in sys.argv else 0.5
    psd = PSDImage.open(path)
    W, H = psd.size

    # the place on the planet: [y from the bottom, x] in painting pixels
    m = re.search(rf"^- id: {re.escape(cid)}\n(?:  .*\n)*?  loc: \[([\d.]+), ([\d.]+)\]", (ROOT / "src/places.yml").read_text(), re.M)
    py, px = float(m[1]), float(m[2])
    lng0, lat0 = frame.to_lnglat(px, frame.H - py, nd=8)
    deg = 180 / (math.pi * R_M)  # degrees of latitude per metre
    def ll(x, y):
        """PSD pixel → [lng, lat]: local metres around the place (Web Mercator is conformal: no distortion this small)"""
        lat = lat0 + (H / 2 - y) * scale * deg
        return [round(lng0 + (x - W / 2) * scale * deg / math.cos(math.radians(lat0)), 7), round(lat, 7)]

    out = ROOT / "maps" / "cities" / cid
    out.mkdir(parents=True, exist_ok=True)
    def save(name, feats):
        (out / f"{name}.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": feats}, separators=(",", ":"), ensure_ascii=False))
        print(f"{cid}/{name}: {len(feats)}")

    def alpha(layer):
        """The layer's pixels as a canvas-sized alpha (0..255): pixel layers as stored, shapes rendered"""
        im = layer.topil() if layer.kind == "pixel" else layer.composite()
        a = np.zeros((H, W), np.uint8)
        if im is None:
            return a
        im = im.convert("RGBA")
        x0, y0 = layer.left if layer.kind == "pixel" else layer.bbox[0], layer.top if layer.kind == "pixel" else layer.bbox[1]
        src = np.asarray(im.getchannel("A"))
        sx, sy = max(0, -x0), max(0, -y0)
        dx, dy = max(0, x0), max(0, y0)
        w, h = min(src.shape[1] - sx, W - dx), min(src.shape[0] - sy, H - dy)
        if w > 0 and h > 0:
            a[dy:dy + h, dx:dx + w] = src[sy:sy + h, sx:sx + w]
        return a

    def polygons(binary, min_area, eps, props):
        contours, hier = cv2.findContours(binary.astype(np.uint8), cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
        feats = []
        if hier is None:
            return feats
        hier = hier[0]
        for i, c in enumerate(contours):
            if hier[i][3] != -1 or cv2.contourArea(c) < min_area:
                continue
            rings, j = [c], hier[i][2]
            while j != -1:
                if cv2.contourArea(contours[j]) >= min_area:
                    rings.append(contours[j])
                j = hier[j][0]
            coords = []
            for r in rings:
                r = cv2.approxPolyDP(r, eps, True)[:, 0, :]
                if len(r) >= 3:
                    ring = [ll(float(x), float(y)) for x, y in r]
                    coords.append(ring + [ring[0]])
            if coords:
                feats.append({"type": "Feature", "properties": dict(props), "geometry": {"type": "Polygon", "coordinates": coords}})
        return feats

    # ---------- labels: numbered places and district names ----------
    labels, sites = [], {}
    group = next((g for g in psd if g.name == LABELS), None)
    if group:
        legend, numbers, circles = {}, {}, []
        for layer in group.descendants():
            if layer.is_group() or not layer.is_visible():
                continue
            if layer.kind == "type":
                text = layer.text.replace("\r", "\n")
                items = re.findall(r"^\s*(\d+)\.\s*(.+?)\s*$", text, re.M)
                flat = re.sub(r"\s+", " ", text).strip()
                if items:
                    legend = {int(n): name for n, name in items}
                elif flat.isdigit():
                    numbers[int(flat)] = layer.bbox
                else:
                    b = layer.bbox
                    labels.append({"type": "Feature", "properties": {"kind": "district", "name": flat},
                                   "geometry": {"type": "Point", "coordinates": ll((b[0] + b[2]) / 2, (b[1] + b[3]) / 2)}})
            elif layer.bbox[2] - layer.bbox[0] < 80:
                circles.append(layer.bbox)
        for n, b in sorted(numbers.items()):
            cx, cy = (b[0] + b[2]) / 2, (b[1] + b[3]) / 2
            hit = [c for c in circles if c[0] <= cx <= c[2] and c[1] <= cy <= c[3]]
            if hit:
                c = min(hit, key=lambda c: c[2] - c[0])
                cx, cy = (c[0] + c[2]) / 2, (c[1] + c[3]) / 2
            sites[n] = (cx, cy, legend.get(n, str(n)))
            labels.append({"type": "Feature", "properties": {"kind": "site", "n": n, "name": legend.get(n, str(n))},
                           "geometry": {"type": "Point", "coordinates": ll(cx, cy)}})
    save("labels", labels)

    # ---------- terrain: soft masks → areas ----------
    fields = {}
    terrain = next((g for g in psd if g.name.lower() == "terrain"), None)
    city_groups = [g for g in psd if g.is_group() and re.match(CITY_GROUPS, g.name, re.I)]
    in_city = [l for g in city_groups for l in g if not l.is_group() and l.is_visible() and terrain_kind(l.name)]
    for layer in [*(terrain.descendants() if terrain else []), *in_city]:
        if layer.is_group() or layer.kind not in ("pixel", "shape"):
            continue
        kind = terrain_kind(layer.name)
        if not kind or (layer.bbox[2] - layer.bbox[0]) <= 0:
            continue
        a = alpha(layer).astype(np.float32) * (layer.opacity / 255)
        # water covers what was painted under it (Damodar's rocky brushes go on under the sea): the land below
        # it in the stack is not there
        if kind == "water":
            for k in fields:
                if not k.startswith("water"):
                    fields[k] = fields[k] * (1 - a / 255)
        fields[kind] = np.maximum(fields.get(kind, 0), a)
    # the forest goes on under the city in the PSDs (the painting covered it): not where it is built up, the
    # houses and roads of the city group closed into blocks
    built = np.zeros((H, W), np.uint8)
    for g in city_groups:
        for layer in g:
            if layer.is_group() or not layer.is_visible() or layer in in_city or layer.blend_mode.name not in ("NORMAL", "PASS_THROUGH"):
                continue
            if own.get(layer.name) or re.search(f"{TEXTURE_LAYERS}|{WALL_LAYERS}|{SQUARE_LAYERS}", layer.name, re.I):
                continue
            built = np.maximum(built, (alpha(layer) > 128).astype(np.uint8))
    houses = cv2.dilate(built, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (25, 25)))  # what stands on land
    built = cv2.morphologyEx(built, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (61, 61)))
    built = cv2.GaussianBlur(built.astype(np.float32), (0, 0), 8)
    if "forest" in fields:
        fields["forest"] = fields["forest"] * (1 - built)
    # the edges of the painting fade out (the terrain ends in a ragged line, not a square: the world map
    # goes on around the city), the falloff roughened by noise
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    edge = np.minimum.reduce([xx, yy, W - 1 - xx, H - 1 - yy]) / (0.12 * min(W, H))
    rng = np.random.default_rng(7)
    rough = cv2.resize(rng.random((H // 64 + 1, W // 64 + 1)).astype(np.float32), (W, H), interpolation=cv2.INTER_CUBIC)
    fade = np.clip(edge + (rough - 0.5) * 0.6, 0, 1)
    # beaches: no layer of their own in the PSDs, so read from the finished painting (the site's image, which
    # is right as a whole where the layers are not): sand-coloured ground along the sea and the rivers (the
    # large waters, touching the edge of the map: not the ponds of the town), out of the built-up area
    beach = None
    if cid in SEA_FROM_PAINTING and "water" in fields:
        painting = ROOT.parent / "docs/.vuepress/public/images" / f"map-{cid}.jpg"
        img = cv2.imread(str(painting)) if painting.exists() else cv2.cvtColor(np.asarray(psd.composite().convert("RGB")), cv2.COLOR_RGB2BGR)
        hsv = cv2.cvtColor(cv2.GaussianBlur(cv2.resize(img, (W, H), interpolation=cv2.INTER_AREA), (0, 0), 6), cv2.COLOR_BGR2HSV).astype(np.int16)
        blue = SEA_FROM_PAINTING[cid](hsv[..., 0], hsv[..., 1], hsv[..., 2]).astype(np.uint8)
        blue = cv2.morphologyEx(blue, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (41, 41)))
        fields["water"] = fields["water"] * cv2.GaussianBlur(blue.astype(np.float32), (0, 0), 3)
    sea = (cv2.GaussianBlur(fields.get("water", np.zeros((H, W), np.float32)), (0, 0), 6) > 90).astype(np.uint8)
    n_cc, cc, stats, _ = cv2.connectedComponentsWithStats(sea)
    edge_ids = set(np.unique(np.concatenate([cc[0], cc[-1], cc[:, 0], cc[:, -1]]))) - {0}
    sea = np.isin(cc, [i for i in edge_ids if stats[i, cv2.CC_STAT_AREA] > 0.01 * W * H]).astype(np.uint8)
    # the sea (and the large rivers): whole out to the edge of the map, not faded, and without the ragged islets
    # the soft masks leave in it; an island with buildings on it stays
    sea_full = sea.copy()
    n_l, cl, stl, _ = cv2.connectedComponentsWithStats(1 - sea)
    border = set(np.unique(np.concatenate([cl[0], cl[-1], cl[:, 0], cl[:, -1]])))
    for i in range(1, n_l):
        if i in border and stl[i, cv2.CC_STAT_AREA] > 0.002 * W * H:
            continue  # the mainland, or a large piece of land at the edge
        if (built[cl == i] > 0.5).sum() > 400:
            continue  # an island with buildings
        sea_full[cl == i] = 1
    sea_full &= (1 - houses)
    # islands painted over the water (Veloras: the water layer goes on under them): the built-up blocks in the
    # sea are land
    isles = np.zeros((H, W), np.uint8)
    if cid in ISLANDS:
        isles = cv2.dilate(((built > 0.5) & (sea > 0)).astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15)))
        sea_full &= (1 - isles)
    for k in fields:
        if not k.startswith("water"):
            fields[k] = fields[k] * (1 - sea_full)
    painting = ROOT.parent / "docs/.vuepress/public/images" / f"map-{cid}.jpg"
    if sea.any():
        img = cv2.imread(str(painting)) if painting.exists() else cv2.cvtColor(np.asarray(psd.composite().convert("RGB")), cv2.COLOR_RGB2BGR)
        img = cv2.resize(img, (W, H), interpolation=cv2.INTER_CUBIC)
        hsv = cv2.cvtColor(cv2.GaussianBlur(img, (0, 0), 4), cv2.COLOR_BGR2HSV).astype(np.int16)
        h_, s_, v_ = hsv[..., 0], hsv[..., 1], hsv[..., 2]
        # golden sand, or pale (almost white) sand
        sand = ((h_ >= 12) & (h_ <= 32) & (s_ >= 35) & (s_ <= 150) & (v_ >= 150)) | ((s_ < 45) & (v_ >= 195))
        disk = lambda r: cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))
        near = cv2.dilate(sea, disk(int(70 / scale))) & (1 - sea)  # 70 m from the water
        b = (sand & (near > 0) & (built < 0.5)).astype(np.uint8)
        b = cv2.morphologyEx(b, cv2.MORPH_OPEN, disk(4))
        b = cv2.morphologyEx(b, cv2.MORPH_CLOSE, disk(12))
        # only the sand on the shore: the patches that touch the water (within 10 m)
        shore = cv2.dilate(sea, disk(int(10 / scale)))
        n_b, cb = cv2.connectedComponents(b)
        b = np.isin(cb, np.setdiff1d(np.unique(cb[(shore > 0) & (b > 0)]), [0])).astype(np.uint8)
        beach = polygons((cv2.GaussianBlur(b.astype(np.float32) * 255, (0, 0), 4) * fade) > 110, 1500, 3, {"kind": "beach"})
    save("beach", beach or [])
    # mountains: one kind, its rank from how high (the painted layers low → high)
    # pillars of rock (Daxxos): sheer, sharp-edged, whole to the edge of the map; they are drawn and raised
    # with the mountains (kind pillar, h: their height in metres)
    masks = {k: a for k, a in fields.items()}
    for kind, a in fields.items():
        base = kind.split("-")[0]
        if base == "pillar":
            fields[kind] = polygons(cv2.GaussianBlur(a, (0, 0), 1.5) > 128, 1500, 2, {"kind": "pillar", "h": 70})
            continue
        soft = cv2.GaussianBlur(a, (0, 0), 6) * fade
        if kind == "water":
            soft = np.maximum(soft, sea_full.astype(np.float32) * 255) * (1 - isles)
        props = {"kind": "acid" if kind == "water-acid" else base}
        if base == "mountain":
            props["rank"] = ["low", "mid", "high"].index(kind.split("-")[1])
        fields[kind] = polygons(soft > 90, 1500, 3, props)
    for base in ("water", "forest", "ice", "mountain", "garden", "fields"):
        save(base, [f for k, fs in fields.items() if k.split("-")[0] == base or (base == "mountain" and k == "pillar") for f in fs])

    # ---------- the ground (GROUND): its kinds from the colours of the finished painting ----------
    ground = GROUND.get(cid)
    if ground:
        painting = ROOT.parent / "docs/.vuepress/public/images" / f"map-{cid}.jpg"
        img = cv2.imread(str(painting)) if painting.exists() else cv2.cvtColor(np.asarray(psd.composite().convert("RGB")), cv2.COLOR_RGB2BGR)
        img = cv2.resize(img, (W, H), interpolation=cv2.INTER_AREA)
        hsv = cv2.cvtColor(cv2.GaussianBlur(img, (0, 0), 10 / scale), cv2.COLOR_BGR2HSV).astype(np.int16)
        # not under the town (the houses cover it) nor along the water (the shore has its beaches)
        free = (built < 0.5) & (cv2.dilate(sea_full, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (int(40 / scale),) * 2)) == 0)
        for k, a in masks.items():
            if k.split("-")[0] in ("water", "pillar"):
                free &= a < 90
        feats = []
        for kind, rule in ground["areas"]:
            # grass is also the parks and gardens of the town
            m = (rule(hsv[..., 0], hsv[..., 1], hsv[..., 2]) & (free | ((built >= 0.5) & (kind == "grass")))).astype(np.uint8)
            m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (31, 31)))  # the cracks
            m = cv2.morphologyEx(m, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15)))
            feats += polygons((cv2.GaussianBlur(m.astype(np.float32) * 255, (0, 0), 6) * fade) > 110, 3000, 3, {"kind": kind})
        save("ground", feats)

    # ---------- the city: roads (a network of strokes) and buildings (blobs) ----------
    # in the city group (Fivestar keeps everything there): its groups are landmarks, walls and squares are
    # structures, the terrain-like layers went to the terrain above
    roads, buildings, inner_groups, inner_layers = [], [], [], []
    for g in city_groups:
        for layer in g:
            if layer.is_group():
                inner_groups.append(layer)
                continue
            if not layer.is_visible() or layer.blend_mode.name not in ("NORMAL", "PASS_THROUGH") or layer in in_city:
                continue  # overlay copies are shading
            if own.get(layer.name) == "skip" or re.search(TEXTURE_LAYERS, layer.name, re.I):
                continue
            if layer.name in own or re.search(f"{WALL_LAYERS}|{SQUARE_LAYERS}", layer.name, re.I):
                inner_layers.append(layer)
                continue
            a = alpha(layer) > 128
            if not a.any():
                continue
            n, lab, st, _ = cv2.connectedComponentsWithStats(a.astype(np.uint8))
            areas = st[1:, cv2.CC_STAT_AREA]
            # roads: named so, or one big connected network (the buildings are many separate blobs)
            if re.search(ROAD_LAYERS, layer.name, re.I) or areas.max() > 0.5 * areas.sum():
                dt = cv2.distanceTransform(a.astype(np.uint8), cv2.DIST_L2, 5)
                for line in trace(skeletonize(a), 10):
                    ys, xs = line[:, 1].astype(int), line[:, 0].astype(int)
                    width = float(np.median(2 * dt[ys, xs])) * scale  # metres
                    pts = smooth_line(line)
                    roads.append({"type": "Feature", "properties": {"kind": "street" if width >= 6 else "lane", "w": round(width, 1)},
                                  "geometry": {"type": "LineString", "coordinates": [ll(float(x), float(y)) for x, y in pts]}})
            else:
                buildings += polygons(a, 12, 1.0, {"kind": "building"})
    save("roads", roads)
    save("buildings", buildings)

    # ---------- structures: walls, bridges, ports, landmarks (the other groups) ----------
    structures = []
    skip = {LABELS, TITLES, "Scale"}
    for g in [*psd, *inner_groups, *inner_layers]:
        if g.is_group() and (g.name in skip or g.name.lower() in ("terrain", "ritocchi") or re.match(CITY_GROUPS, g.name, re.I)):
            continue
        if not g.is_group() and g not in inner_layers:
            continue
        a = np.zeros((H, W), np.uint8)
        for layer in (g.descendants() if g.is_group() else [g]):
            if layer.is_group() or not layer.is_visible() or layer.kind not in ("pixel", "shape"):
                continue
            if layer.blend_mode.name not in ("NORMAL", "PASS_THROUGH"):
                continue
            a = np.maximum(a, alpha(layer))
        if not a.any():
            continue
        kind = own.get(g.name) or ("bridge" if re.search(r"ponti|bridge", g.name, re.I) else "port" if re.search(r"porto|port", g.name, re.I)
                else "wall" if re.search(WALL_LAYERS, g.name, re.I) else "square" if re.search(SQUARE_LAYERS, g.name, re.I) else "landmark")
        props = {"kind": kind, "group": g.name}
        if kind == "landmark" and sites:
            ys, xs = np.nonzero(a)
            cx, cy = xs.mean(), ys.mean()
            n, (sx, sy, name) = min(sites.items(), key=lambda kv: math.hypot(kv[1][0] - cx, kv[1][1] - cy))
            if math.hypot(sx - cx, sy - cy) < 250:
                props.update(n=n, name=name)
        structures += polygons(a > 100, 20, 1.0, props)
    save("structures", structures)

    corners = [ll(0, H), ll(W, 0)]
    (out / "city.json").write_text(json.dumps({
        "id": cid, "size": [W, H], "scale": scale, "center": [lng0, lat0],
        "bbox": [corners[0][0], corners[0][1], corners[1][0], corners[1][1]],
        "source": Path(path).name,
        **({"ground": GROUND[cid]["base"]} if GROUND.get(cid, {}).get("base") else {}),
    }, indent=2) + "\n")


NB = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)]


def trace(skel, min_len=12):
    """Skeleton → polylines: walks from endpoints and junctions, then closes the remaining loops (extract.py)"""
    sk = skel.astype(bool)
    ys, xs = np.nonzero(sk)
    pts = set(zip(ys.tolist(), xs.tolist()))
    deg = {p: sum((p[0] + dy, p[1] + dx) in pts for dy, dx in NB) for p in pts}
    seen, lines = set(), []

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

    for start in ([p for p in pts if deg[p] != 2], pts):
        for p in start:
            for dy, dx in NB:
                n = (p[0] + dy, p[1] + dx)
                if n in pts and frozenset((p, n)) not in seen:
                    lines.append(walk(p, n))
    return [np.array([[x, y] for y, x in l], dtype=np.float64) for l in lines if len(l) >= min_len]


def smooth_line(l, eps=1.2, iterations=2):
    """Simplify, then Chaikin corner cutting (extract.py)"""
    l = cv2.approxPolyDP(l.astype(np.float32).reshape(-1, 1, 2), eps, False)[:, 0, :].astype(np.float64)
    for _ in range(iterations):
        if len(l) < 3:
            break
        q = 0.75 * l[:-1] + 0.25 * l[1:]
        r = 0.25 * l[:-1] + 0.75 * l[1:]
        l = np.vstack([l[:1], np.column_stack([q, r]).reshape(-1, 2), l[-1:]])
    return l


if __name__ == "__main__":
    main()
