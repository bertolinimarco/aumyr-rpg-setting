"""The painted world map (maps/aumyr/aumyr.webp) as raster tiles for the "legacy" style: one image of
4800 px is too big for the textures of many phones, tiles are not.

Usage: python painted.py   (writes maps/vector/tiles/painted)"""
from pathlib import Path

import numpy as np
from PIL import Image

from tiles import tiles

ROOT = Path(__file__).resolve().parents[2]
img = np.array(Image.open(ROOT / "maps" / "aumyr" / "aumyr.webp").convert("RGB"))
tiles(img, ROOT / "maps" / "vector" / "tiles" / "painted", zmin=4, zmax=9, quality=82)
