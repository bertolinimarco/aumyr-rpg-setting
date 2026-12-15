"""The first draft of the shapes below the surface (src/atlas.yml underground): approximate, as known by hearsay,
from the site's texts, each with its depth in km -> maps/source/under/main.geojson (the continent of the atlas), which
is then the source (edit it, in QGIS or by hand: running this again overwrites it). python under.py, from tools/vector.
  Mare Senza Luce   under the Night Sea, smaller and sealed from the ocean (~4 km)
  Acque di Irem     the pure waters of Irem's fountains; Lago di Fontescura, the flooded mines;
                    the Palude Profonda of Perdol; Umbral, the fungus of Meentum (a few hundred m)
  magma             under the Sorgenti del Magma and Kaphnur (~2.5 km)
  Fossa di Valimar  the abyssal trench off Valimar (~7 km)
  Fauci di Orne     magma under the caldera (~3 km), acid waters under Daxxos (~300 m)
  from the land     magma under the Montagne Nebbiose (~5 km) and the Dorso di Fiamma (~3 km); fossil waters under
                    the Distese del Vuoto; Lago Belit and Lagoprofondo going on below; ice under the Picchi del Gelo
                    and by the Mare dei Ghiacci Perenni; the spring of Morius; sea caves; the waters under Fel-Doras (provisional names)"""
import json, sys
import numpy as np, cv2
from scipy import ndimage
sys.path.insert(0, ".")
import frame

H = frame.H
land = np.load("../../maps/vector/_land.npy")
rng = np.random.default_rng(5)
feats = []


def px(loc):  # atlas [y from the bottom, x] -> painting x, y from the top
    return loc[1], H - loc[0]


def ring(pts):
    c = [frame.to_lnglat(float(x), float(y), nd=5) for x, y in pts]
    return c + [c[0]]


ON_LAND = {"lake", "magma", "swamp", "fungus", "ice"}
LAND_IN = ndimage.binary_erosion(land, iterations=2)


def clip_land(geom):
    """a shape of the rock under the land: no further than the coast"""
    pts = np.array([frame.to_px(*p) for p in geom["coordinates"][0]])
    x0, y0 = np.floor(pts.min(0)).astype(int) - 4
    x1, y1 = np.ceil(pts.max(0)).astype(int) + 4
    m = np.zeros((y1 - y0, x1 - x0), np.uint8)
    cv2.fillPoly(m, [np.round(pts - [x0, y0]).astype(np.int32)], 1)
    m &= LAND_IN[y0:y1, x0:x1]
    cs, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    c = cv2.approxPolyDP(max(cs, key=cv2.contourArea), 1.0, True)[:, 0, :] + [x0, y0]
    return {"type": "Polygon", "coordinates": [ring(c.tolist())]}


def add(depth, kind, geom, name=None, label=None, clip=True):
    if clip and kind in ON_LAND:
        geom = clip_land(geom)
    props = {"kind": kind, "depth": depth}
    if name:
        props["name"] = name
    if label:
        props["label"] = frame.to_lnglat(*label, nd=5)
    feats.append({"type": "Feature", "properties": props, "geometry": geom})


def blob(cx, cy, rx, ry=None, n=48, rough=0.18, rot=0.0):
    ry = ry or rx
    k = rng.normal(0, 1, (4, 2)) * rough / np.arange(1, 5)[:, None]
    t = np.linspace(0, 2 * np.pi, n, endpoint=False)
    f = 1 + sum(k[i, 0] * np.cos((i + 2) * t) + k[i, 1] * np.sin((i + 2) * t) for i in range(4))
    x, y = rx * f * np.cos(t), ry * f * np.sin(t)
    c, s = np.cos(rot), np.sin(rot)
    return {"type": "Polygon", "coordinates": [ring(zip(cx + x * c - y * s, cy + x * s + y * c))]}


# The sea below the Night Sea: the same sea, smaller, sealed from the ocean
sx, sy = px([1192, 3046])
win = np.s_[int(sy) - 700:int(sy) + 500, int(sx) - 900:int(sx) + 700]
sea = ~land[win]
oy, ox = win[0].start, win[1].start
inner = ndimage.binary_erosion(sea, iterations=62)
lab, _ = ndimage.label(inner)
core = lab == lab[int(sy) - oy, int(sx) - ox]
core = ndimage.binary_dilation(core, iterations=12) & ndimage.binary_erosion(sea, iterations=45)
core = ndimage.gaussian_filter(core.astype(float), 9) > 0.5
lab, n = ndimage.label(core)
core = lab == lab[int(sy) - oy, int(sx) - ox]
dt = ndimage.distance_transform_edt(core)
ly, lx = np.unravel_index(dt.argmax(), dt.shape)
centre = (lx + ox, ly + oy)
touches = core[0].any() or core[-1].any() or core[:, 0].any() or core[:, -1].any()
assert not touches, "the sea below reaches the edge of its window"
cs, _ = cv2.findContours(core.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
c = cv2.approxPolyDP(max(cs, key=cv2.contourArea), 2.0, True)[:, 0, :] + [ox, oy]
add(4, "sea", {"type": "Polygon", "coordinates": [ring(c.tolist())]},
    {"it": "Mare Senza Luce", "en": "Lightless Sea", "fr": "Mer sans Lumière"}, centre)

# Irem: the pure waters under the ruin 
x, y = px([304, 1712]); add(0.8, "lake", blob(x + 6, y - 4, 13, 9, rot=0.4), {"it": "Acque di Irem", "en": "Waters of Irem", "fr": "Eaux d'Irem"}, (x + 6, y - 4))
# Fontescura: the flooded galleries drain into a lake 
x, y = px([1508, 1603]); add(0.4, "lake", blob(x - 10, y + 8, 10, 7, rot=-0.3), {"it": "Lago di Fontescura", "en": "Lake Fontescura", "fr": "Lac de Fontescura"}, (x - 10, y + 8))
# Gwaldur: magma under the Sorgenti del Magma , a wider sea of it deeper 
x, y = px([405, 3817]); blob(x, y, 12, 8, rot=0.6)  # (unused: drawn, so that the shapes after it stay as they were)
x2, y2 = px([459.779, 3897.564]); add(2.5, "magma", blob((x + x2) / 2, (y + y2) / 2, 34, 18, rot=-0.5, rough=0.22))
# Perdol: the Palude Profonda at the bottom of the Frattura 
x, y = px([764, 4024]); add(0.4, "swamp", blob(x, y + 4, 24, 6, rot=-1.3, rough=0.1), {"it": "Palude Profonda", "en": "Deep Swamp", "fr": "Marais Profond"}, (x, y))
# Off Valimar: the abyssal trench, down to the Notte Profonda
x, y = px([2343, 246.5]); add(7, "abyss", blob(x - 30, y + 10, 75, 16, rot=1.25, rough=0.12), {"it": "Fossa di Valimar", "en": "Valimar Trench", "fr": "Fosse de Valimar"}, (x - 30, y + 10))
# Meentum: Umbral, the living fungus older than the city, spread through the rock far around it 
x, y = px([629, 4566]); add(0.3, "fungus", blob(x - 8, y + 4, 42, 26, rot=0.9, rough=0.28, n=64), {"it": "Umbral", "en": "Umbral", "fr": "Umbral"}, (x - 8, y + 4))
# The caldera of the Fauci di Orne, under Daxxos: a chamber of magma, and the acid waters of its geysers above it
x, y = px([2662, 1272]); x2, y2 = px([2678, 1331])
add(3, "magma", blob((x + x2) / 2, (y + y2) / 2, 40, 24, rot=0.3, rough=0.2))
add(0.3, "acid", blob(x2 - 4, y2 + 3, 10, 7, rot=-0.4))
# From the lie of the land (the names marked "provisional" are not on the site yet)
LAND_DT = ndimage.distance_transform_edt(land)


def inland(loc, d=10):
    """the point d px inside the coast nearest to loc"""
    x, y = px(loc)
    ys, xs = np.nonzero((LAND_DT > d - 2) & (LAND_DT < d + 2))
    i = np.argmin((xs - x) ** 2 + (ys - y) ** 2)
    return float(xs[i]), float(ys[i])


# Montagne Nebbiose: the magma of the greatest volcanic complex of Aumyr, under Kandros
x, y = px([1822, 2363]); x2, y2 = px([1690, 2232])
add(5, "magma", blob((x + x2) / 2, (y + y2) / 2, 70, 38, rot=0.75, rough=0.2))
# Montagne Dorso di Fiamma: the magma of its active volcanoes
x, y = px([772, 1990]); add(3, "magma", blob(x, y, 48, 17, rot=0.35, rough=0.2))
# Distese del Vuoto: fossil waters under the desert (provisional name)
x, y = px([524, 1839]); add(0.5, "lake", blob(x, y, 66, 34, rot=0.1, rough=0.22, n=64),
    {"it": "Acque Fossili", "en": "Fossil Waters", "fr": "Eaux Fossiles"}, (x, y))
# Lago Belit: no way to the sea, it drains below
x, y = px([2776, 2909]); add(0.5, "lake", blob(x, y + 6, 22, 14, rot=0.2), clip=False)  # under the lake itself
# Lagoprofondo: the deep lake goes on below
x, y = px([333, 3178]); add(1, "lake", blob(x, y, 26, 18, rot=-0.3), clip=False)
# Ice: frozen lakes under the Picchi del Gelo and by the Mare dei Ghiacci Perenni
x, y = px([2531, 647]); add(1, "ice", blob(x, y, 34, 18, rot=0.5))
x, y = inland([2990, 4009], 26); add(1, "ice", blob(x, y, 30, 16, rot=-0.2))
# Morius: the spring at the bottom of the secret cave, under the Picchi della Mente (provisional name)
x, y = px([2940, 2534]); add(1, "lake", blob(x, y, 7, 5, rot=0.4),
    {"it": "Sorgente di Morius", "en": "Spring of Morius", "fr": "Source de Morius"}, (x, y))
# Sea caves under the rocky coasts: the Denti del Drago, the Costa Selvaggia
for loc in ([2805, 754], [350, 4132]):
    x, y = inland(loc, 9); add(0.2, "lake", blob(x, y, 16, 7, rot=0.3, rough=0.1))

# Fel-Doras: the fountains of the city in the desolation, fed from below
x, y = px([3029, 3187]); add(0.3, "lake", blob(x, y + 4, 14, 9, rot=0.2))

out = {"type": "FeatureCollection", "features": feats}
json.dump(out, open("../../maps/source/under/main.geojson", "w"), ensure_ascii=False, separators=(",", ":"))
print(len(feats), "features")
