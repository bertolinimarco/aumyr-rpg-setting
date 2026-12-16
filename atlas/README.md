# Aumyr Atlas

Interactive map of Aumyr in Italian, English and French: <https://atlas.aumyr.world>

[![Netlify Status](https://api.netlify.com/api/v1/badges/767e5998-d7f8-4ddd-87af-f992020c0b4f/deploy-status)](https://app.netlify.com/sites/aumyr-atlas/deploys)

A static MapLibre GL app, separate from the VuePress site but in the same repo: it reads the site texts in `../docs`.
Aumyr is the planet: the mapped land is one continent (unnamed) on a globe, the rest is unknown lands for now. The painted world map is read as a Mercator map lying between about 29° and 58°N (`maps/source/frame.json`): the flat view is the painting itself, distances are real (great circle, Earth's radius), and zooming out shows the globe (the 3D button turns it off: the flat map at every zoom).
The map is vector, in four styles: **Moderno** (default: warm land colours, names in Asul, our own place symbols, terrain and elevations on demand), **Classic** (black ink), **Hex** (colour hexes) and **Legacy** (the painted map of the first atlas).
Netlify project `aumyr-atlas`, base directory `atlas/`, deployed on every push to `master` that changes `atlas/` or `docs/` (`netlify.toml`).

## How it works

- `src/places.yml`: every place on the map (type, coordinates, card image with its credit, names).
- `src/roads.yml`: the roads, drawn with the editor (below). `src/atlas.yml`: map image and size, scale, travel speeds.
- `src/icons/*.svg`: the icons of the interface, one set for the whole atlas (24×24, lines 1.75 thick in `currentColor`, a light fill at 15%). `npm run sync` makes them into `assets/css/atlas-icons.css` (`--ico-<name>`, and `--ico-<name>-brand|muted|ok|light|night` where `atlas.css` uses them); in the code `ico("<name>")`. The pins on the map stay of each style (`assets/pins`).
- `src/ui.yml`: interface strings per language. `src/map.html`: the template of the map page.
- `npm run sync` reads the geography pages of the site (`../docs`, or `AUMYR_SITE=<path>`) and writes `data/atlas.{it,en,fr}.js` and `{it,en,fr}/aumyr.html`. They are generated (gitignored); Netlify runs the sync on every deploy.
  - A place whose Italian name equals a heading on the site gets its link, its description (first paragraph) and its English/French names from the site. English and French headings are matched to the Italian ones by position, as in the Foundry module.
  - Otherwise the fallbacks in `places.yml` are used. A name identical in `it` and `en` is a proper noun and is used as is in French.
  - `site: <page>#<anchor>` links a place whose name differs from the site heading.
  - Each place gets its region (the region polygon that contains it).
- `npm run check`: report only (unlinked places, site sections missing from the map, French names missing, invalid roads); exits with 1 on warnings.
- `assets/js/atlas-map.js` (+ `assets/css/atlas-map.css`): the map itself, `createMap(maplibregl, element, options)`: the four styles over the vector data in `maps/vector`, symbols drawn on canvas, names as HTML labels decluttered by importance, hexes, terrain and elevations.
- `assets/js/atlas-core.js` (+ `assets/css/atlas-core.css`) is the atlas as a library, `createAtlas(maplibregl, element, options)`: on top of the map, cards, search, nearby places, layer groups, roads, routes, distances. MapLibre is passed in, so the same code runs here and in the site widgets.
- `assets/js/atlas.js` (+ `assets/css/atlas.css`) is the full-screen app around it: place panel, directions, measure, scale bar, controls (brand "Aumyr · Atlas", search; layers, legend, share, settings, zoom, 3D globe on/off, fullscreen, measure, guide and info last; the compass bottom right, only in 3D (the globe in the world, a city's 3D view) or while the map is turned: a flat dial, a globe once tilted, dragged to turn and tilt; tilt and turn buttons above it in 3D, where right-drag, Ctrl + drag, two fingers and Shift + arrows turn and tilt too), layers menu (style, terrain, hexes, what is shown), settings dialog (language, distance units km/miles, kept in `localStorage` `aumyr-atlas-settings`: a new setting is a fieldset in it, a default in `settings` and its effect), guide and info dialog (about, links to aumyr.world and the source, a short guide to every control from `guide` in `src/ui.yml`: keep it in step when a control changes, license and credits), legend (the icons, lines and terrain marks of the style in use: `legend()` in `atlas-map.js`), URL with the whole state, so a reload or a shared link shows the same map (see the top of `atlas.js`): `/<lang>/?s=l&r=1&x=1&on=region&off=village&p=<id>&m=<id>&t=2130#zoom/lat/lng` (style, terrain, hexes, layers unlike the defaults, open place, open city map, hour of the day-night cycle, view: MapLibre zoom and true latitude/longitude, like Google Maps); `e=1` is the embedded map of the Share dialog (link, or an iframe to paste in another page). A URL without a view takes the style of the last visit. The old forms (`?place=`, `?style=`, `&relief=1`, `&hex=1`, the painting-pixel views `#zoom/y/x` and Leaflet hashes) and the old style names (`oldschool`/`o`, now `classic`/`c`; `mystara`/`y`, now `hex`/`h`) still work. Keys: `/` search, `Esc` close.
- `assets/js/atlas-png.js` is "Download image" (⋯ menu), loaded when used: the view as a PNG at twice the pixels, the WebGL map and, over it, its HTML names and pins drawn from their computed styles; without the controls and the part under the panel, with the scale and the credit.
- `assets/js/atlas-daynight.js` is the day-night cycle, a setting (off by default), Moderno only: one hour for the planet, taken at the middle of the continent (the reader's own time until the clock at the bottom is moved, or `t=HHMM` in a link, which also turns it on). Aumyr is an Earth at an equinox (24 hours, no seasons yet): the night side of the globe is shaded in twilight bands, the towns there glow; a city at night by the hour at the centre of the view has lit streets, lamps at two houses in five (features `lamp` and buildings `lit`, made in `extras()` of `atlas-city.js`), darker 3D houses and a cold light, and the names turn light (`.is-night` in `atlas-map.css`). Its layers `night-*` are rebuilt at every change of style and removed with the setting.


## Map data

`maps/source/` is the map itself, edited here (the PSDs of the world map are retired): coast, lakes, rivers, roads, borders, bridges, marshes and terrain zones as GeoJSON in true lng/lat, plus the frame and the terrain fields of the last PSD export. `npm run map` makes `maps/vector/` from it (relief, land cover, symbols, contours, hexes and their tiles); both are committed.

`?edit=map` (e.g. <http://localhost:8080/it/?edit=map>, local server only, not linked anywhere) opens the map editor: pick a layer, click a feature, drag its vertices (they snap to the other layers), draw new ones, set their kind; "Save" writes `maps/source/<layer>.geojson` through `tools/serve.py`, then `npm run map` and reload. The source files open in QGIS too. How they are made and what each style draws: [`tools/vector/README.md`](tools/vector/README.md). The site widgets load them from atlas.aumyr.world (CORS headers in `netlify.toml`).

## City maps

The capitals are on the planet, at their true place and scale: zooming past the world map, the city comes in, as on a street map.

- **Source**: `maps/cities/<id>/`, one folder per city, made once from the city's PSD by `tools/vector/psd/city.py <id> <file.psd> [--scale 0.5]` (then edited by hand or in QGIS, as `maps/source`):
  - `city.json`: PSD size, scale in metres per PSD pixel (0.5: houses of about 11 m), centre and bbox;
  - `buildings`, `roads` (with their width `w` in metres), `water`, `beach` (read from the finished painting: sand-coloured shore along the sea and rivers), `forest`, `ice`, `mountain`, `garden`, `fields`, `structures` (walls, bridges, ports, the landmarks of the numbered places); in the PSDs water covers what is painted under it, so that is not land. The sea at the edge of the map is whole, without islets (an island with houses stays land; Veloras paints its islands over the water: `ISLANDS` in `city.py`). Daxxos stands on rock `pillar`s (in `mountain`, with their height `h`), its bridges hang between them;
  - `ground` (`GROUND` in `city.py`, read from the colours of the finished painting): the ground the city stands on (`ground` in `city.json`: steppe, sand, snow, rock, basalt, alkali, cave, marsh, earth…) and its areas (grass, sand, red earth, lava, La Fossa's earth…), drawn under everything in Moderno and as patterns in Classic; the relief is a shading over it;
  - `labels`: the numbered places and the district names, under their Italian names on the site;
  - `underlay`, `waterfade` (made by `tools/vector/psd/fade.py [<id>]`, to run again after editing a city's water): how the map fades into the world around it, in bands of opacity (no fill fades by itself). The underlay is a disc of paper or of the city's ground, not over the sea; the sea and the rivers that run on past the edge fade over the outer 18% of the map into the world's water, their shore drawn as lines.
- **On the coast**: a city's sea must meet the world's. The cities are placed (their `loc` in `src/places.yml`) where their coast lies on the world's, and the world coast (`maps/source/land.geojson`) takes the city's shore inside its map, easing back into its own within a couple of km (`tools/vector/coast.py <id>`, then `build.py`). A city on a river or a lake (Veloras) has its water in `maps/source/lakes.geojson`, narrowing into the river past the edge of its map.
- **Sync**: the site gives the texts. A place whose section has a map image (`![…](/images/map-<city>.jpg)`) gets `map`: its districts and important places (the `####` under "Distretti" and "Luoghi importanti", in every language by position, with texts and links), where they are (`labels.geojson`), the bbox, and the image (the Legacy style). All the layers of a city go into one file, `data/cities/<id>.json`, fetched only when the view is at city zoom over it and dropped again when the view goes back to the world (`assets/js/atlas-city.js`). The app only carries the bbox, so hundreds of cities cost nothing until visited. `npm run check` warns about names not on the site and about a map on the site with no `maps/cities/<id>`.
- **Styles**: Moderno (light ground, white roads, green and blue, sand beaches); Classic (ink on paper, double-line roads, hatched water and mountains, stippled beaches); Hex (Classic on paper over the colour hexes, with a grid of 30 m hexes, 100 ft); Legacy (the site's painting of the city, as an image at its place).
- **On the atlas**:
  - a folded-map sign after the name of a city with a map;
  - "City map" in its card, and the list of cities in the legend.
  - Any of these flies to the city. The side panel lists its numbered places and districts and shows their texts; their names on the map do the same. URL: `?m=<id>`. The cards of the site widgets link to it.
- **Without a vector map** (a site map image not extracted yet; later, interiors such as dungeons): the image opens in a view of its own over the atlas (`assets/js/city.js`), its places listed in the panel; markers on the image need positions `at` ([x, y] in thousandths of the image), which nothing gives yet.

## Roads, distances and directions

- `?edit=roads` (e.g. <http://localhost:8080/it/aumyr.html?edit=roads>) opens the road editor, not linked anywhere: "New", then click on the map to add points; clicking a place (or near one) puts the place itself on the road, so roads connect at places; a point near a point of another road snaps to it (a junction). Drag to move, drag a small dot to insert, right-click to delete. Work in progress stays in the browser (localStorage). "Copy YAML" → paste into `src/roads.yml` → `npm run sync`.
- `label` links a road to the "road" place that names it on the map; roads without one can have `name: {it, en, fr}`.
- Distances, travel days, directions and the scale bar are in km on the globe. `scale.perUnit` in `src/atlas.yml` is only the nominal size of a hex; travel speeds are km per day.
- Directions (`route()` in `atlas-core.js`): the least effort over the drawn roads and, across country, the 10 km hexes of `maps/vector/hexes.json` with their terrain. A km of road counts 1, a km across country the factor of its terrain (`terrain` in `src/atlas.yml`), sea and lakes are not crossed; days are the effort over the daily distance (`travel`). Places within 12 map units of a road join it; every other place on land is reached across country (only the islands beyond the painting are not). Each way of travelling has its own route: `terrain` in `src/atlas.yml` weighs each terrain per way (foot, horse, cart), and a terrain left out is not crossed that way (a cart keeps to the roads through forests, swamps, ice and mountains, and may not get there at all). The panel: days per way of travelling, each on its own route (tiles: a click picks the one drawn on the map and used by the terrain table and the tips, kept in the settings), a bar of the time per terrain and a table (km, days, km a day with a word: normal, slow, very slow), "Copy" (a text summary and the link). Legs across country are dashed; hovering the route or a stop shows km and days from the start. A route can start or end at any point on land (right-click, long press: ends "@y:x"); `?r=<from>,<to>[,<mode>]` keeps it in the URL and in shared links. Right-click (long press on a phone) opens "what is here": the nearest place with distance and direction, the region, the terrain of the 10 km hex with its km a day for the chosen way of travelling, the nearest road or trail within 30 km, or lake / sea / ocean (the bodies of water on the hexes: the largest is the ocean, closed ones of 1000+ hexes seas, smaller ones lakes); then directions from or to the point, "measure from here" and "copy location" (`?pin=y:x`, a pin on the map).

## Links between site and atlas

- Map widgets in the site pages: `<AtlasMap place="dunmere" />` in the Markdown (`docs/.vuepress/components/AtlasMap.vue`). Also `place="a,b"` (fits several places), a region id (its borders), `route="a,b"`, `zoom`, `height`. The site build writes the data to `/atlas/atlas.<lang>.json`; map image and icons come from atlas.aumyr.world. The Foundry module drops these tags from its journals.
- `/<lang>/?p=<id>` (or `/<lang>/aumyr.html?place=<id>`) opens the map on a place (`id` from `src/places.yml`) with its card open; regions zoom to their borders. With a `#zoom/lat/lng` view too, the card opens on that view. The share button of each card opens the Share dialog with the place.
- The site build imports `placeLinks()` from `tools/sync.mjs` (`docs/.vuepress/config.js`) and writes `/atlas-links.json`; `docs/.vuepress/client.js` uses it to add a map icon next to the places shown here.

## Updating

1. Edit the text on the site (or `src/places.yml` for coordinates and images).
2. `nvm use && npm ci && npm run serve` → <http://localhost:8080> (`npm run check` for the report).
3. Commit and push: Netlify rebuilds the site and/or the atlas.

To test the site's map links against the local atlas: `ATLAS_URL=http://localhost:8080 npm run docs:dev` from the repo root.

## Images

Popup images are by the artists credited in each popup (`copy`, `copyBy`), used with their permission: keep the credit with the image.
