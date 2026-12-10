"""Raster tiles of the world map: an image of the whole painting (any resolution) placed on the planet by
frame.py, cut as Web Mercator tiles for MapLibre. The painting is a Mercator map, so the cut is affine."""
import io
import math
import shutil
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

import frame


def zoom_range(zmin, zmax):
    """Painting zooms (the zooms of the first flat atlas) -> the tile zooms that cover them"""
    return math.floor(zmin - frame.ZOOM_SHIFT), math.ceil(zmax - frame.ZOOM_SHIFT)


def tiles(img, root, zmin=4, zmax=10, quality=80, box=None):
    """Web Mercator raster tiles of an image of the whole painting into root/{z}/{x}/{y}.webp.
    zmin, zmax: painting zooms (see zoom_range). box: (x0, y0, x1, y1) painting px, only the tiles over it
    (a local variant of a layer, shown over the whole one)"""
    root = Path(root)
    shutil.rmtree(root, ignore_errors=True)
    hs, ws = img.shape[:2]
    alpha = img.shape[2] == 4
    count = 0
    buf = io.BytesIO()
    Image.new("RGBA", (256, 256), (0, 0, 0, 0)).save(buf, "WEBP", lossless=True)
    blank = buf.getvalue()
    # Painting px -> Mercator (0..1 of the world, y down): affine
    x_of = lambda px: (frame.LNG0 + (px - frame.W / 2) * frame.RAD + math.pi) / (2 * math.pi)
    y_of = lambda py: (math.pi - (frame.MY0 + (frame.H / 2 - py) * frame.RAD)) / (2 * math.pi)
    z0, z1 = zoom_range(zmin, zmax)
    for zz in range(z0, z1 + 1):
        size = 256 * 2 ** zz  # world size in tile px
        scale = size * frame.RAD / (2 * math.pi) / (ws / frame.W)  # output px per source px
        src = img if scale >= 1 else cv2.resize(img, (round(ws * scale), round(hs * scale)), interpolation=cv2.INTER_AREA)
        sh, sw = src.shape[:2]
        k = sw / frame.W  # src px per painting px
        X0, X1, Y0, Y1 = x_of(0) * size, x_of(frame.W) * size, y_of(0) * size, y_of(frame.H) * size
        tx0, tx1 = int(X0 // 256), int(math.ceil(X1 / 256))
        ty0, ty1 = int(Y0 // 256), int(math.ceil(Y1 / 256))
        # output px -> painting px: inverse of the affine
        per = frame.W / (X1 - X0)
        mapx_row = (((np.arange(tx0 * 256, tx1 * 256) + 0.5 - X0) * per) * k - 0.5).astype(np.float32)
        for ty in range(ty0, ty1):
            ys = np.arange(ty * 256, ty * 256 + 256) + 0.5
            mapy = np.repeat((((ys - Y0) * per) * k - 0.5).astype(np.float32)[:, None], len(mapx_row), 1)
            mapx = np.repeat(mapx_row[None], 256, 0)
            row = cv2.remap(src, mapx, mapy, cv2.INTER_CUBIC if scale > 1 else cv2.INTER_LINEAR,
                            borderMode=cv2.BORDER_CONSTANT if alpha else cv2.BORDER_REPLICATE)
            for tx in range(tx0, tx1):
                if box and not (box[0] < (tx * 256 + 256 - X0) * per and (tx * 256 - X0) * per < box[2]
                                and box[1] < (ty * 256 + 256 - Y0) * per and (ty * 256 - Y0) * per < box[3]):
                    continue
                t = row[:, (tx - tx0) * 256:(tx - tx0 + 1) * 256]
                d = root / str(zz) / str(tx)
                d.mkdir(parents=True, exist_ok=True)
                if alpha and t[..., 3].max() == 0:
                    (d / f"{ty}.webp").write_bytes(blank)  # empty, but no 404s
                    continue
                Image.fromarray(t).save(d / f"{ty}.webp", quality=quality, method=4)
                count += 1
    print(f"tiles {root.name}: {count} (zoom {z0}-{z1})")
