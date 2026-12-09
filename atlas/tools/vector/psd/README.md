# Archive: the tools that read the PSDs

The vector map was first extracted from the layered Photoshop sources of the painted world map
(`terrain layered.psd`, `markers1_ITA.psd`). The PSDs are retired: since December 2026 the source of the map
is `maps/source` (edited by hand, in QGIS or with the atlas editor, `?edit=map`) and `../build.py` makes
everything else from it.

These scripts are kept only as a record of how the source was made, and they still use the flat frame of
the first atlas (20° wide on the equator), not `frame.py`:

- `masks.py`: cached the PSD layers as PNG masks;
- `extract.py`: masks → coast, lakes, rivers, terrain zones, roads, borders, bridges (GeoJSON);
- `relief.py`: the heightmap, relief tiles and symbols from the masks (now `../build.py`).

The soft terrain fields of `terrain layered.psd` (hills, mountains, peaks, elevation, desert, ice) were
exported one last time into `maps/source/terrain/`, and the GeoJSON moved to the planet with
`../reproject.py '{"flat": 20}'`.
