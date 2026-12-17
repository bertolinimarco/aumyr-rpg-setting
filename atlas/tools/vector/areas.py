"""The first draft of the areas of the timeline's events (src/history.yml areas) -> maps/source/areas.geojson, which
is then the source (edit it with ?edit=map or in QGIS: running this again overwrites it). python areas.py, from tools/vector.
The texts rarely say how far an area goes: each starts from what they name and stops at the first natural limit
(coast, range, river plain, region), smaller rather than larger. A polygon per piece of an area, and per stretch of its
years (properties from, to) where it changes: the Great Swamp draws back.
properties: id (history.yml), label [lng, lat] (one piece: where the name goes), from/to (years, optional)."""
import json, sys
import numpy as np, cv2, yaml
from scipy import ndimage
sys.path.insert(0, ".")
import frame

W, H = frame.W, frame.H
SRC = frame.ROOT / "maps/source"
land = np.load(frame.ROOT / "maps/vector/_land.npy").astype(bool)
places = {p["id"]: p for p in yaml.safe_load((frame.ROOT / "src/places.yml").read_text())}
px = lambda loc: (loc[1], H - loc[0])
at = lambda id: px(places[id]["loc"])
yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)


def raster(name, kinds=None):
    m = np.zeros((H, W), np.uint8)
    for f in json.loads((SRC / f"{name}.geojson").read_text())["features"]:
        if kinds and f["properties"]["kind"] not in kinds:
            continue
        g = f["geometry"]
        for poly in [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]:
            cv2.fillPoly(m, [np.array([frame.to_px(*p) for p in r]).round().astype(np.int32) for r in poly], 1)
    return m.astype(bool)


def region(id):
    m = np.zeros((H, W), np.uint8)
    cv2.fillPoly(m, [np.array([px(p) for p in places[id]["loc"]]).round().astype(np.int32)], 1)
    return m.astype(bool)


def noise(seed, *scales):
    """smooth noise, about -1..1: what keeps an uncertain edge from being a circle"""
    rng, out = np.random.default_rng(seed), 0
    for k, s in enumerate(scales):
        n = cv2.resize(rng.normal(0, 1, (H // s + 3, W // s + 3)).astype(np.float32), (W, H), interpolation=cv2.INTER_CUBIC)
        out = out + n / (k + 1)
    return out / 1.5


dist = lambda p: np.hypot(xx - p[0], yy - p[1])
close = lambda m, r: cv2.morphologyEx(m.astype(np.uint8), cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1,) * 2)).astype(bool)
smooth = lambda m, s: cv2.GaussianBlur(m.astype(np.float32), (0, 0), s) > 0.5
feats = []
# how far each point is from the names already there (a region's: its middle)
named = np.ones((H, W), np.uint8)
for p in places.values():
    if p.get("loc"):
        x, y = px(np.mean(p["loc"], axis=0)) if isinstance(p["loc"][0], list) else px(p["loc"])
        if 0 <= x < W and 0 <= y < H:
            named[int(y), int(x)] = 0
clear = cv2.distanceTransform(named, cv2.DIST_L2, 5)


def spot(mask):
    """where the name goes: well inside the area and away from the other names"""
    room = np.minimum(cv2.distanceTransform(np.pad(mask, 1).astype(np.uint8), cv2.DIST_L2, 5)[1:-1, 1:-1], clear * 0.8)
    y, x = np.unravel_index((room * mask).argmax(), mask.shape)
    return float(x), float(y)


def add(id, mask, label=None, least=400, tol=1.0, **props):
    """the pieces of a mask, each a Polygon with its holes (the smallest left out): the map editor's geometry"""
    label = label or spot(mask)
    cs, tree = cv2.findContours(mask.astype(np.uint8), cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    ring = lambda c: (lambda r: r + [r[0]])([frame.to_lnglat(float(x), float(y), nd=5) for x, y in cv2.approxPolyDP(c, tol, True)[:, 0]])
    polys = []
    for k, c in enumerate(cs):
        if tree[0][k][3] != -1 or cv2.contourArea(c) < least:
            continue
        holes, j = [], tree[0][k][2]
        while j != -1:
            if cv2.contourArea(cs[j]) >= 60:
                holes.append(ring(cs[j]))
            j = tree[0][j][0]
        polys.append([ring(c), *holes])
    polys.sort(key=lambda p: -len(p[0]))
    for k, p in enumerate(polys):  # the name on the first
        name = {"label": frame.to_lnglat(*label, nd=5)} if k == 0 else {}
        feats.append({"type": "Feature", "properties": {"id": id, **props, **name}, "geometry": {"type": "Polygon", "coordinates": p}})
    print(id, props, len(polys), "pieces,", sum(len(r) for p in polys for r in p), "points,", int(mask.sum()), "px")


mountains = raster("zones", {"mountains", "peaks"})
hills = raster("zones", {"hills"})
swamps = raster("swamps")

# The domain of Orog-Mar: "the area" around the later Dunmere, the orc chief "of the mountains": the ranges about it
# (Picchi del Gelo, Passo Skard) with the valleys between, not the whole of Nordavind
d = dist(at("dunmere")) + 45 * noise(1, 260, 90)
m = land & region("nordavind") & ((close(mountains, 32) & (d < 330)) | (d < 120))
# not Torregrigia, where Beonur gathers the clans against him
keep_out = dist(at("torregrigia")) < 62 + 12 * noise(13, 60, 24)
add("orog-mar", smooth(close(m, 18) & ~keep_out, 9) & land, least=8000)

# 830: Beonur gathers "all the tribes of the north under one clan": the whole region
add("clan-di-beonur", land & region("nordavind"), tol=1.4, least=150)

# The dead wander: the wilds rather than the towns, with no straight edge where a region ends. How far they keep from
# each settlement (px), by how ready it is
edge = lambda m: cv2.distanceTransform(m.astype(np.uint8), cv2.DIST_L2, 5) - cv2.distanceTransform((~m).astype(np.uint8), cv2.DIST_L2, 5)
ragged = noise(20, 110, 45, 22)


def wilds(m, safe, skip=()):
    m = land & (edge(m) > 16 + 34 * ragged)
    for p in places.values():
        if p["type"] in safe and p.get("loc") and p["id"] not in skip:
            m &= dist(px(p["loc"])) > safe[p["type"]] * (1 + 0.25 * ragged)
    return m


# The dead of 110: out of the crater of Deadmor (and Gherzul below), the isles and the coast of Jhert before them.
# Nobody was ready: the villages are overrun, the towns hold little more than their walls
jhert = close(region("jhert") | (dist(at("deadmor")) < 150), 40)
d110 = np.minimum.reduce([dist(at("deadmor")) / 1.0, dist(at("gherzul")) / 1.25, dist(at("nimeria")) / 1.0]) + 35 * noise(2, 240, 80) + 22 * ragged
# 341: "the only point of light for many kilometres" of wastes haunted by the dead: all around Silverstone, not in it,
# and still about Gherzul, where they came from, though less far than in 110
d341 = np.minimum(dist(at("silverstone")), dist(at("gherzul")) + 115) + 38 * noise(3, 220, 80) + 22 * ragged
roam = wilds(jhert, {"capital": 24, "city": 17})
for (a, b), t in (((110, 159), 0), ((160, 219), 0.3), ((220, 279), 0.55), ((280, 340), 0.8)):  # from the one to the other
    f = (1 - t) * (d110 - 190) + t * (d341 - 265)
    add("isole-dei-morti", smooth(roam & (f < 0), 3) & land, least=[150, 600, 1500, 4000][round(t * 3.75)], **{"from": a, "to": b})
add("desolazioni", smooth(wilds(jhert, {"capital": 30}) & (d341 < 265), 4) & land, least=4000)

# The Great Epidemic: "most of the people of the region": Laangor
add("epidemia", land & region("laangor"), tol=1.4)

# The Great Swamp: the whole Valley of the Three Rivers, low ground of Kessen under the Montagne Nebbiose; from 540 it
# draws back to the east border, where the Palude del Pianto is today
kessen = region("kessen")
low = land & kessen & ~ndimage.binary_dilation(mountains, iterations=6) & (~hills | (dist(px([1584, 2476])) < 130))
valley, today = px([1584, 2476]), at("palude-del-pianto")
d = np.minimum(dist(valley), dist(at("feldris")) * 1.25) + 34 * noise(4, 200, 70)
full = smooth(low & (d < 300), 8) & land
pianto = ndimage.binary_dilation(swamps & (dist(today) < 190), iterations=10) & land
lab, _ = ndimage.label(full)
full = lab == np.argmax(np.bincount(lab[full]))
far = dist(today) + 40 * noise(5, 180, 70)
reach = far[full].max()
for k, (a, b) in enumerate([(-600, 539), (540, 699), (700, 899), (900, 1105)]):
    m = full | (close(full | pianto, 30) & low & kessen)
    m = smooth((m & (far < [9999, reach * 0.8, reach * 0.58, reach * 0.36][k])) | pianto, 5) & land
    if k == 3:  # the last of it: what still joins the Palude del Pianto
        lab, _ = ndimage.label(m)
        m = np.isin(lab, np.unique(lab[pianto & m]))
    add("grande-palude", m, **{"from": a, "to": b})

# Kaphnur, 240: "a river of magma from the springs near by", then "down to the ocean": from the Sorgenti over the
# city, along the lowest way to the nearest sea
springs, city = at("sorgenti-del-magma"), at("kaphnur")
lab, _ = ndimage.label(~land)
sea_d, (iy, ix) = ndimage.distance_transform_edt(lab != np.argmax(np.bincount(lab[~land])), return_indices=True)
shore = (float(ix[int(city[1]), int(city[0])]), float(iy[int(city[1]), int(city[0])]))
line = np.zeros((H, W), np.uint8)
pts = [springs, ((springs[0] + city[0]) / 2 - 10, (springs[1] + city[1]) / 2 + 8), city, ((city[0] + shore[0]) / 2 + 6, (city[1] + shore[1]) / 2), shore]
cv2.polylines(line, [np.array(pts).round().astype(np.int32)], False, 1, 1)
d = ndimage.distance_transform_edt(line == 0) + 5 * noise(6, 40, 16)
grow = 13 + 11 * np.clip(dist(springs) / max(1, np.hypot(shore[0] - springs[0], shore[1] - springs[1])), 0, 1)
print("shore", shore, "city", city, "springs", springs)
add("fiume-di-magma", smooth(d < grow, 2) & land, ((city[0] + springs[0]) / 2 - 62, (city[1] + springs[1]) / 2 - 6), least=60, tol=0.6)

# 344 EA: the meteors on "the area of the city of Khoralis", "much of the territory": the low ground around it
d = dist(at("khoralis")) + 26 * noise(7, 150, 50)
# and "after a hundred years" the land is fertile again: it heals from the edge in
for (a, b), reach in (((-344, -320), 150), ((-319, -295), 118), ((-294, -270), 86), ((-269, -244), 54)):
    add("meteore", smooth(land & region("inkari") & (d < reach), 5) & land, least=150, **{"from": a, "to": b})

# 188: Mardok razes Nimirdaz and ravages "the whole south of the island": from the south coast to short of Meentum
m = land & region("inkari") & (yy + 30 * noise(8, 180, 60) > at("meentum")[1] + 95)
add("mardok", smooth(m, 4) & land, least=200)

# 245: "the coast of Viriana" a camp of nomads, "a myriad of small villages": the peninsula around it
d = dist(at("viriana")) + 34 * noise(9, 180, 60)
m = smooth(land & region("thanaros") & (d < 300), 5) & land
lab, _ = ndimage.label(m)
add("costa-della-sete", lab == np.argmax(np.bincount(lab[m & (d < 120)])))

# 790-813: the Grey Witches in "the great swamps" by Nordur, the Paludi Moorson, and the city they secretly rule
m = (swamps & (dist(at("paludi-moorson")) < 170)) | (dist(at("nordur")) + 6 * noise(12, 40, 18) < 34)
add("streghe-grigie", smooth(close(m, 14) & land, 2) & land, least=150)

# 1979: "the area of the swamp of Nordur widens": the same swamp, a belt wider, up to the city
moor = swamps & (dist(at("paludi-moorson")) < 170)
d = ndimage.distance_transform_edt(~moor) + 7 * noise(10, 70, 30)
add("palude-di-nordur", smooth(land & (d < 30) & region("zeitan"), 4) & land, least=200)

# The Houses of Laangor "share the control of the whole region"; Damodar "capital of the region" under Argonos
add("casate", land & region("laangor"), tol=1.4)
add("argonos", land & region("laentas"), tol=1.4, least=150)
add("repubbliche-del-laentas", land & region("laentas"), tol=1.4, least=150)  # after him, "the cities of the region"

# 1202-1512: "the territory of the city" of Nayalis: the city and little more
add("nayalis-corrotta", smooth(land & (dist(at("nayalis")) + 8 * noise(11, 50, 22) < 42), 2) & land, least=100, tol=0.7)

# 1234: "the region of Jhert sees a great invasion again", but the towns know what to do by now, Silverstone (the
# refuge) first. It dies out in two years, drawing back to Gherzul, where it came from
roam = wilds(jhert, {"capital": 80, "city": 44, "keep": 28, "village": 24})
d = dist(at("gherzul")) + 40 * ragged
for year, reach in ((1234, 9999), (1235, 190), (1236, 95)):
    add("seconda-invasione", smooth(roam & (d < reach), 4) & land, least=350, tol=1.2, **{"from": year, "to": year})

# 900: the dwarves of the Monti di Smeraldo come down on Brean: the range near the city, and the city
d = dist(at("monti-di-smeraldo")) + 24 * noise(12, 130, 50)
m = land & region("valdarn") & (((d < 130) & close(mountains, 14)) | (dist(at("brean")) < 40))
m = smooth(close(m, 24), 5) & land
lab, _ = ndimage.label(m)
m = lab == lab[int(at("brean")[1]), int(at("brean")[0])]
off = at("brean")[1] - yy + 16 * noise(21, 60, 24)  # how far north of the city, where the range is
for (a, b), gap in (((900, 950), -999), ((951, 1100), -12), ((1101, 1300), 24)):  # out of the city, back to their mountains
    add("nani-di-brean", smooth(m & (off >= gap), 4) & land, least=2500, **{"from": a, "to": b})

# 1710-1820: the landowners of Atanis: the farmland of Aumar around the city, short of the hills and the forests
wild = raster("zones", {"mountains", "peaks", "hills", "forest"})
d = dist(at("atanis")) + 40 * noise(13, 220, 80)
m = smooth(land & region("aumar") & ~wild & (d < 330), 8) & land
lab, _ = ndimage.label(m)
add("proprietari", lab == lab[int(at("atanis")[1]), int(at("atanis")[0])])


# ---- Below the surface (history.yml under): around the place above, wide only where the texts say so
def below(id, p, rx, ry, rot, seed, **kw):
    c, s = np.cos(rot), np.sin(rot)
    u, v = (xx - p[0]) * c + (yy - p[1]) * s, -(xx - p[0]) * s + (yy - p[1]) * c
    m = np.hypot(u / rx, v / ry) + 0.2 * noise(seed, max(8, rx), max(5, rx // 3)) < 1
    add(id, smooth(m, 1.5) & land, least=20, tol=0.5, **kw)


below("gherzul-sotto", at("gherzul"), 105, 70, 0.5, 14)  # "an immense complex": where the dead come from
below("gherzul-seconda", at("gherzul"), 105, 70, 0.5, 14)
below("grande-grotta", at("meentum"), 30, 22, 0.9, 15)  # the great cave of the first stone
b, g = at("brean"), at("monti-di-smeraldo")
d = np.hypot(g[0] - b[0], g[1] - b[1])
below("gallerie-dei-nani", ((b[0] + g[0]) / 2, (b[1] + g[1]) / 2), int(d / 2) + 14, 16, float(np.arctan2(g[1] - b[1], g[0] - b[0])), 16)
below("tana-di-kartaros", at("kartar"), 20, 14, 0.3, 17)
below("miniere-di-kartar", at("kartar"), 36, 22, 0.3, 18)
below("setta-dei-sussurri", at("pendor"), 22, 16, -0.4, 19)

(SRC / "areas.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": feats}, separators=(",", ":")))
