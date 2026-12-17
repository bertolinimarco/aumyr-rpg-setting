# Vector map: source, data and styles

The atlas map (MapLibre GL, `assets/js/atlas-map.js`) draws the same data in four styles. The map has two
folders, both committed:

- `maps/source/`: **the map itself**, what gets edited. GeoJSON in lng/lat on the planet Aumyr: `land`
  (coast, with the big lakes as holes), `lakes`, `rivers`, `roads` (kind road, trail, sea), `borders`, `bridges`,
  `swamps`, `zones` (forest, woods, hills, mountains, peaks, desert, ice); `terrain/*.png`, the soft terrain
  fields of the painted map (they shape the inside of the zones, see `build.py`); `frame.json`.
- `maps/vector/`: what `build.py` makes from it (symbols, contours, summits, ripples, hexes, eras, raster tiles).

**The planet.** The painted map is read as a Mercator map placed on a planet with the Earth's radius
(`frame.json`, `frame.py`): about 28.8°–57.6°N and 61° wide, calibrated so that Irem–Jalamai is 500 km. The
flat map is the painting; on the globe the north is smaller than drawn. Distances are great-circle km. The
styles keep the zooms they were tuned for on the first flat atlas ("painting zooms"): `ZOOM_SHIFT` (1.6)
turns them into MapLibre zooms. Places (`src/places.yml`) and roads (`src/roads.yml`) stay in painting
pixels, like the notes of the Foundry module.

**Editing.** On the local server (`npm run serve`) open `/it/?edit=map`: pick a layer, select a feature, drag
its vertices, draw new ones, set their kind, save (the server writes `maps/source`). Then `npm run map`.
The build is deterministic and local: each step has its own fixed random generator and a symbol's jitter comes
from its position, so an edit changes the symbols and the relief around it, not the whole map (only the sizes
of some peaks and hills elsewhere move a little, since they are ranked by height over the whole map).
The source files open in QGIS too. More continents: new features anywhere on the planet; the painted
frame only matters for the soft terrain fields and the Legacy tiles.

- **Legacy** (`?style=legacy`): the painted map of the first atlas (`maps/aumyr/aumyr.webp`, cut into tiles by
  `painted.py`), with the same names and the old marker icons.

- **Classic** (`?style=classic`): black ink on white, like the wilderness maps of the 80s RPGs:
  ranges of crags, hill arcs, trees, dunes, hatching for ice, lakes and the Frattura, names on a patch of paper.
  Every symbol is placed where it fits whole on land (at the size it shows from) and clear of symbols of other kinds
  (mountains first, then trees, hills, dunes), so none is cut by a coast or a lake or drawn over another. Crags only on the true ranges (the
  "peaks" and the core of "mountains"; the rest of "mountains" is uplands, drawn as hills).
- **Hex** (`?style=hex`): colour hexes, like the hexcrawl maps of the 80s RPGs: the hexes
  are the map, one flat terrain colour and a small mark per hex, coast along the hex edges, light-blue rivers,
  red borders. Hexes of 160/40/10 km by zoom, classified from the source in `maps/vector/hexes.json`; beyond the
  painting the grid goes on over the whole planet (to ±85°), sea or plain land where `land.geojson` has some (the Exus islands).
  Close up (10 km) each place takes its hex: its symbol moves to the hex centre, almost as big as the hex,
  and the hex loses its terrain mark (at 40 km only capitals, towns and sites clear their hex).
- **Moderno** (`?style=moderno`): bands of ground like a printed atlas (plain, ochre hills, brown uplands, rock, snow, woods, sand, marsh:
  `landcover.py`, rebuilt alone with `build.py --landcover`) under the shaded relief, names in Asul.
  As on web maps, the "◭ Rilievo" switch (`?relief=1`) shows the detailed terrain; off, the same terrain stays
  faint. Under it a land cover raster (`landcover` tiles): pale green grass, deeper green woods and forests,
  grey rock above the tree line, white snow and ice, sand in the deserts. The "mountains" field is uplands (broad, smooth
  rises); the true ranges rise towards their core (massifs) and are carved by droplet hydraulic erosion in
  three passes (valleys, tributaries, gullies), so they show ridges and branching valleys. The same heights pick the classic crag
  shapes (low foothills, middle peaks, tall summits).
  With the relief on, elevations as on web maps: contours every 1000 m (then 500 and 250 m closer up) labelled
  in metres along the line, and summits with a small triangle and their height. The heights in metres are
  anchored on the named summits (`SUMMITS` in `build.py`): Monte Atros 6000 m, the Picco di Kharnat 5000 m,
  the Montagne Nebbiose near Kandros 4000 m; Atros and Kharnat rise as peaks of their own over their ranges.
- **Areas of the timeline's events** (`maps/source/areas.geojson`; names, years and kinds: `areas` in
  `src/history.yml`, by id): how far what an event tells of reached, shown only with the timeline on. Not used by
  `build.py`. `areas.py` made the first draft from the terrain around the places the texts name; since then the file
  is the source, edited with `?edit=map` (layer `areas`; `label` is on one piece) or in QGIS, then `npm run sync`.
- **Marshes** (`maps/source/swamps.geojson`): flat ground with marsh symbols in classic, swamp hexes in hex, wet
  green with reeds in moderno.
- **La Frattura**: a jagged rift in the rock south of Perdol (`RIFT`), not a crater.
- **Symbols** vary in size with the heightmap: taller crags and hills where the ground is higher and stands out
  from its surroundings, bigger trees deep in the forests, firs higher up. Patterns (grass, waves) are clumped
  tiles of coprime sizes, so they don't repeat visibly.
- **Hex grid** (`&hex=1`, the ⬡ button, classic and moderno): a plain overlay of geographic hexes of 160,
  40 and 10 km depending on the zoom (sizes from the painting's nominal scale, `scale.perUnit` in `src/atlas.yml`:
  true at the latitude of Irem, smaller to the north; the layers menu shows the true size at the centre of the view). In the hex style the hexes are the map itself. Both grids cover the whole planet and are built in the page only around the view.
- **Names**: shown by importance as the zoom grows (from far: regions, capitals, seas and coastal waters; then
  towns and sites; rivers, lakes and villages close up). Waters are told apart by where their name sits (open sea,
  near a coast, on land), so it works in every language. Where two names would touch, the less important one is
  hidden (capitals, seas, cities, sites, coastal waters, natural places, rivers and lakes, villages, roads).
- **Place icons** (`pins/<style>-<type>.svg`, one per place type): 80s map symbols in classic (walled square for
  capitals, circle for cities, castle, broken castle, tower, arch), solid silhouettes with a paper edge in moderno, centred on
  the place, with a small ring for villages and a diamond for minor places. They stand in for `assets/markers/icon-*.png` of the full atlas.

Eras (for the timelines): the code supports them (heightmap edits in `ERAS`, `from`/`to` on features,
`maps/vector/eras.geojson`, `setEra()`), tested on Perdol before/after the Frattura. On hold while the style is
settled: only today's era is generated (`RENDER` in `build.py`) and the era switch is hidden.

- `build.py` (`npm run map`): `maps/source` → `maps/vector`. It joins the road network and the borders
  (`roads.py`), rasterizes the source on the painting, rebuilds the heightmap (soft fields inside the zones,
  massifs, erosion, the Frattura, the named summits) and writes:
  - `tiles/relief-<era>` and `tiles/landcover-<era>`: raster tiles rendered at 2x, so they stay sharp;
    `--no-tiles` skips them (about 1 minute instead of 3-4);
  - `symbols.geojson`: crags, bumps, trees, dunes, marshes, placed by dart throwing in ranks (rank 0 from far,
    the next ranks closer up, so the density on screen stays readable);
  - `contours.geojson`, `peaks.geojson`, `ripples.geojson` (coast ripples of classic), `eras.geojson` and
    `hexes.json` (terrain of every hex of the three grids).
- `roads.py`: road and border ends that stop short of the line they face are carried onto it; longer gaps
  straight ahead become curved trails, never over water.
- `frame.py`: painting pixels ↔ lng/lat; `python frame.py --calibrate` solves `radPerPx` from the calibration
  in `frame.json` (change `midLat`, `lng0` or the calibration to move the painting on the planet, then
  `reproject.py` with the old frame on `maps/source/*.geojson`, `build.py` and `painted.py`).
- `painted.py`: the painted map as tiles (`tiles/painted`) for Legacy. The painting is frozen: it will drift
  away from the source as the map is edited.
- `tiles.py`: the tile cutter (image of the whole painting → Web Mercator tiles).
- `psd/`: the archived tools that extracted the source from the PSDs (retired).

Python 3 with `requirements.txt` (numpy, opencv-python-headless, pillow, scipy, scikit-image), e.g. in a venv;
`npm run map` uses `$PYTHON` or `python3`.
