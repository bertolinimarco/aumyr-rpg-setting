"""Caches the PSD masks that extract.py reads, as full-size PNG (4800x3200, white = present):
- from markers1_ITA.psd, the road, trail, border and swamp layers: the layer's alpha, as m_<layer name>.png
  (e.g. m_main_roads.png), and the painted bridges (Ponte1, Ponte2, ...) as m_bridges.png;
- from terrain layered.psd, the layer mask of "land" as land.png (coast, lakes and rivers: extract.py --water).

Usage: python masks.py <PSD dir> <masks dir>
"""
import re
import sys
from pathlib import Path

from PIL import Image
from psd_tools import PSDImage

LAYERS = {"Main Roads", "Secondary Roads", "Desert, Trail Fix etc", "Trail", "Sea Trail", "Layer 1", "Bordi e Numeri", "Swamps"}

src, out = Path(sys.argv[1]), Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)

psd = PSDImage.open(src / "markers1_ITA.psd")
# The painted bridges (Ponte1, Ponte2, ... in "Bridges & Other Fix"), all in one mask: m_bridges.png
bridges = Image.new("L", (psd.width, psd.height), 0)
for layer in psd.descendants():
    if not layer.is_group() and re.fullmatch(r"Ponte\d+", layer.name):
        img = layer.topil()
        bridges.paste(img.getchannel("A"), (layer.left, layer.top), img.getchannel("A"))
bridges.save(out / "m_bridges.png")
print("m_bridges")
for layer in psd.descendants():
    if layer.is_group() or layer.name not in LAYERS:
        continue
    img = layer.topil()  # hidden layers too ("Bordi e Numeri")
    if img is None:
        continue
    alpha = img.getchannel("A") if "A" in img.getbands() else img.convert("L")
    full = Image.new("L", (psd.width, psd.height), 0)
    full.paste(alpha, (layer.left, layer.top))
    name = "m_" + re.sub(r"[^a-z0-9]+", "_", layer.name.lower()).strip("_")
    full.save(out / f"{name}.png")
    print(name)

# The land: white land, black sea; rivers are thin dark cuts in it, lakes holes
psd = PSDImage.open(src / "terrain layered.psd")
land = next(layer for layer in psd.descendants() if layer.name == "land")
mask = land.mask
full = Image.new("L", (psd.width, psd.height), mask.background_color)
full.paste(mask.topil(), (mask.left, mask.top))
full.save(out / "land.png")
print("land")
