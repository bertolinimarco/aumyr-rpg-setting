/* The relief of the world in 3D: the mountains rise as the camera tilts (the 3D setting, outside the cities).

   The heights are the grid of maps/vector/elevation.png (tools/vector/build.py: a cell every 4 px of the
   painting, its value in steps of 25 m, the highest point of the cell), made into terrain tiles in the page
   (Terrarium PNGs, worlddem://z/x/y), as the cities do with theirs (atlas-city.js). A planet's mountains are
   a few km on a continent of thousands: they show only close enough to see them, a little exaggerated, and
   only in a tilted view, so a flat view stays the flat map (no terrain at all: labels and clicks as always).
   A city's 3D view has its own terrain: the world's steps aside there.
   Speed: MapLibre builds the terrain anew at every setTerrain, so it is set once, nearly flat, and then only
   its height changes (terrain.exaggeration, read at every frame): the relief and the markers on it rise
   smoothly with the tilt, with no jump. The tiles are cheap (the projection of the painting is separable:
   a row and a column of painting px per tile, then bilinear lookups). */
import { toPx, W, H } from "./atlas-map.js";

const CELL = 4, STEP = 25;
const T = 256;
// the grid is about 3.4 km a cell: tiles past zoom 6 would only repeat it (MapLibre overzooms them)
const MAX_ZOOM = 6;

/* Heights as on a real world: a little exaggerated, as relief maps are, and only close enough to see them
   (from the planet's distance even the highest peaks are a pixel or two: the globe stays a globe) */
const EXAGGERATION = 1.5;
const smooth = (a, b, v) => { const k = Math.min(1, Math.max(0, (v - a) / (b - a))); return k * k * (3 - 2 * k); };
/** How much of the relief shows: growing from flat with the zoom (6 to 7) and the tilt (2° to 30°) */
const riseAt = (zoom, pitch) => smooth(6, 7, zoom) * smooth(2, 30, pitch);

/* The sky over the horizon of a tilted view, and a haze on the far ground, in the colours of each style;
   the planet's halo when zoomed out (atmosphere), fading as the camera comes down */
const SKY = {
  moderno: { sky: "#a9cde6", horizon: "#e6eff4", fog: "#edf1f3" },
  classic: { sky: "#e9e2cc", horizon: "#f8f4e8", fog: "#fbf9f1" },
  hex: { sky: "#b7d3e8", horizon: "#e2ebf2", fog: "#e6edf2" },
  legacy: { sky: "#93adbd", horizon: "#d6d0ba", fog: "#d5ceb8" },
};
const skyOf = style => {
  const c = SKY[style] ?? SKY.moderno;
  return {
    "sky-color": c.sky, "horizon-color": c.horizon, "fog-color": c.fog,
    "sky-horizon-blend": 0.6, "horizon-fog-blend": 0.5,
    "fog-ground-blend": ["interpolate", ["linear"], ["zoom"], 4, 0.6, 9, 0.85],
    "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 1, 4, 0.8, 7, 0],
  };
};

let grid = null; // { w, h, v: Float32Array of metres }
let protocol = false;

function loadGrid(url) {
  return (grid ??= fetch(url)
    .then(r => (r.ok ? r.blob() : Promise.reject(new Error(r.status))))
    .then(b => createImageBitmap(b, { colorSpaceConversion: "none", premultiplyAlpha: "none" }))
    .then(img => {
      const c = document.createElement("canvas");
      c.width = img.width; c.height = img.height;
      const g = c.getContext("2d", { willReadFrequently: true });
      g.drawImage(img, 0, 0);
      const px = g.getImageData(0, 0, img.width, img.height).data, v = new Float32Array(img.width * img.height);
      for (let k = 0; k < v.length; k++) v[k] = px[k * 4] * STEP;
      // halved grids, each cell the mean of four: a tile zoomed out reads the one as coarse as its pixels, so
      // every zoom holds the same ground (the far tiles of a tilted view, where markers stand, agree with the
      // near ones; a point sample there would catch or miss a peak)
      const levels = [{ w: img.width, h: img.height, v }];
      for (let l = levels[0]; l.w > 8 && l.h > 8;) {
        const w = l.w >> 1, h = l.h >> 1, a = new Float32Array(w * h);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const k = 2 * y * l.w + 2 * x;
          a[y * w + x] = (l.v[k] + l.v[k + 1] + l.v[k + l.w] + l.v[k + l.w + 1]) / 4;
        }
        levels.push((l = { w, h, v: a }));
      }
      return levels;
    }));
}

/** Where a row or column of a tile falls on the grid: the cell, the weight of the next one, and whether it is
    on the painting at all (painting px p, from the left or the top; cells across the painting n) */
function axis(p, n, size, cell) {
  if (p < 0 || p >= size) return null;
  const g = Math.min(n - 1.001, Math.max(0, p / cell - 0.5)), c = Math.floor(g);
  return [c, g - c];
}

function addProtocol(ml, url) {
  if (protocol) return;
  protocol = true;
  const png = async cv => (await new Promise(r => cv.toBlob(r, "image/png"))).arrayBuffer();
  const lngOf = (x, Z) => (x / Z) * 360 - 180, latOf = (y, Z) => Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / Z))) * 180 / Math.PI;
  let flat = null; // the tiles away from the painting: one flat tile (height 0), made once
  ml.addProtocol("worlddem", async ({ url: u }) => {
    const [z, x, y] = u.replace("worlddem://", "").split(/[/?]/).map(Number), Z = 2 ** z;
    const levels = await loadGrid(url);
    const [x0] = toPx([lngOf(x, Z), latOf(y, Z)]), [x1, y1] = toPx([lngOf(x + 1, Z), latOf(y + 1, Z)]), [, y0] = toPx([lngOf(x, Z), latOf(y, Z)]);
    const cv = document.createElement("canvas");
    cv.width = cv.height = T;
    const c = cv.getContext("2d");
    if (x1 < 0 || x0 > W || y1 < 0 || y0 > H) {
      if (!flat) { c.fillStyle = "rgb(128,0,0)"; c.fillRect(0, 0, T, T); flat = await png(cv); }
      return { data: flat.slice(0) };
    }
    // the grid level as coarse as a pixel of this tile (painting px across it / T)
    const level = Math.max(0, Math.min(levels.length - 1, Math.floor(Math.log2(Math.max(1, (x1 - x0) / T / CELL)))));
    const { w, h, v } = levels[level], cell = CELL * 2 ** level;
    const img = c.createImageData(T, T), d = img.data;
    // the painting's x depends on the longitude only, its y on the latitude only
    const lat0 = latOf(y + 0.5 / T, Z), lng0 = lngOf(x + 0.5 / T, Z);
    const cols = Array.from({ length: T }, (_, i) => axis(toPx([lngOf(x + (i + 0.5) / T, Z), lat0])[0], w, W, cell));
    const rows = Array.from({ length: T }, (_, j) => axis(toPx([lng0, latOf(y + (j + 0.5) / T, Z)])[1], h, H, cell));
    for (let j = 0; j < T; j++) {
      const r = rows[j];
      for (let i = 0; i < T; i++) {
        const col = cols[i], k = (j * T + i) * 4;
        let m = 0;
        if (r && col) {
          const [cy, fy] = r, [cx, fx] = col, q = cy * w + cx;
          m = (v[q] * (1 - fx) + v[q + 1] * fx) * (1 - fy) + (v[q + w] * (1 - fx) + v[q + w + 1] * fx) * fy;
        }
        const e = m + 32768;
        d[k] = e >> 8; d[k + 1] = e & 255; d[k + 2] = Math.floor((e % 1) * 256); d[k + 3] = 255;
      }
    }
    c.putImageData(img, 0, 0);
    return { data: await png(cv) };
  });
}

/** The world's relief on a map: follows the tilt and the zoom. enabled(): whether the world's 3D applies now
    (the 3D setting, outside a city's own 3D view); style(): the map's style, for the colours of the sky */
export function worldRelief(map, ml, { url, enabled, style }) {
  const SOURCE = "world-dem";
  /* Markers on a terrain check whether a mountain hides them by reading the depth back from the GPU, each
     of them every 100 ms (Marker._updateOpacity, depthAtPoint: a readPixels that stalls every frame with a
     hundred and more markers). The world's relief is low and seen from afar: no marker hides behind it, so
     over it only the far side of the globe dims them, as without a terrain; a city's terrain keeps the check */
  const proto = ml.Marker.prototype, check = proto._updateOpacity;
  if (check && !proto._aumyrWorld) {
    proto._aumyrWorld = true;
    proto._updateOpacity = function (end) {
      if (this._map?.getTerrain()?.source !== SOURCE) return check.call(this, end);
      const covered = this._map.transform.isLocationOccluded(this._lngLat), o = covered ? this._opacityWhenCovered : this._opacity;
      if (this._element.style.opacity !== o) { this._element.style.opacity = o; this._element.classList.toggle("maplibregl-marker-covered", covered); }
    };
  }
  let sky = null;
  const ours = () => map.getTerrain()?.source === SOURCE;
  function update() {
    // the sky waits for the style (MapLibre refuses it before): tried again at the next update
    if (style() !== sky) try { map.setSky(skyOf(style())); sky = style(); } catch { /* not loaded yet */ }
    const rise = enabled() ? riseAt(map.getZoom(), map.getPitch()) : 0, shown = ours();
    if (!rise) { if (shown) map.setTerrain(null); return; } // (a city's own terrain is left alone)
    if (!shown) {
      if (map.getTerrain()) return; // a city's 3D view holds the terrain
      if (!map.getSource(SOURCE)) {
        addProtocol(ml, url);
        map.addSource(SOURCE, { type: "raster-dem", tiles: ["worlddem://{z}/{x}/{y}"], tileSize: T, encoding: "terrarium", maxzoom: MAX_ZOOM });
      }
      map.setTerrain({ source: SOURCE, exaggeration: 0.001 });
    }
    const ex = Math.max(0.001, Math.round(EXAGGERATION * rise * 1000) / 1000), t = map.terrain;
    if (!t || t.exaggeration === ex) return;
    t.exaggeration = ex; t.options.exaggeration = ex;
    // the markers stand on the relief: placed again at its new height (they moved with the camera, before it)
    map.fire("terrain");
    map.triggerRepaint();
  }
  let queued = false;
  const later = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; update(); }); } };
  // "terrain": a city's 3D view sets or drops its own (after its buildings sink, with no camera move)
  for (const ev of ["pitch", "zoom", "moveend", "load"]) map.on(ev, later);
  map.on("terrain", () => { if (!ours()) later(); }); // a city's terrain set or dropped (not our own height change)
  return { update };
}
