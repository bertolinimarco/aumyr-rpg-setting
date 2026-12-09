/* Aumyr Atlas core: the map as a library, shared by the full-screen atlas (atlas.js) and the
   map widgets in the site (docs/.vuepress/components/AtlasMap.vue).

   createAtlas(maplibregl, element, options) → api
     maplibregl  MapLibre GL (global in the atlas, imported from npm in the site)
     options  data      the generated data of one language (data/atlas.<lang>.js, /atlas/atlas.<lang>.json)
              base      URL of the atlas for its assets ("" on atlas.aumyr.world itself)
              mode      "app": clicks emit "select" (the app shows its card panel)
                        "widget": clicks open popups
              hidden    layer keys that start hidden (default: regions)
              view      { lngLat: [lng, lat] (or center: [y, x]), zoom } to start from instead of the whole map
              style, relief, hex, globe   see atlas-map.js
              options   extra MapLibre map options

   The map, its styles and names are atlas-map.js. Places are [y, x] in map units: pixels of the
   4800×3200 painted map with y from the bottom, placed on the planet by maps/source/frame.json.
   Distances are great-circle km on the planet. Zooms given to focus/fitPoints are MapLibre zooms;
   PLACE_ZOOM is a painting zoom (Z() converts, see atlas-map.js). */
import { createMap, fromAtlas, toAtlas, LEAFLET_ZOOM, Z, km, shiftZoom, H } from "./atlas-map.js";

// Marker types with an icon
export const POI = ["capital", "city", "keep", "village", "location", "ruin", "observatory", "portal"];
// Types shown as plain names on the map, toggled together as "geography"
export const LABELS = ["road", "mountain", "island", "water", "hill", "forest", "desert", "swamp"];
// Zoom of a place in focus (zoom 0 of the first, Leaflet atlas)
export const PLACE_ZOOM = LEAFLET_ZOOM;

export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const fold = s => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
export { fromAtlas, toAtlas, Z };

const fc = features => ({ type: "FeatureCollection", features });
const lineFeature = (points, properties = {}) => ({ type: "Feature", properties, geometry: { type: "LineString", coordinates: points.map(fromAtlas) } });

export function createAtlas(ml, element, { data, base = "", mode = "app", hidden = ["region"], view, style, relief, hex, globe, options = {} } = {}) {
  const { lang, ui, places, roads = [], config = {} } = data;
  const asset = url => (url && url.startsWith("/") ? base + url : url);
  const atlasUrl = base || (typeof location !== "undefined" ? location.origin : "");

  // the start view goes to the constructor: a jumpTo before the style loads is lost on the globe
  const start = view ? { center: view.lngLat ?? fromAtlas(view.center), zoom: view.zoom } : {};
  const vector = createMap(ml, element, { data, base, style, relief, hex, globe, borders: !hidden.includes("region"), options: { ...start, ...options } });
  const { map } = vector;
  const container = map.getContainer();
  container.classList.add(`atlas-mode-${mode}`);
  const ready = new Promise(resolve => vector.on("ready", geo => { network(geo.roads); resolve(); }));

  /* ---------- Events ---------- */
  const handlers = {};
  const on = (name, fn) => ((handlers[name] ??= []).push(fn), api);
  const emit = (name, ...args) => handlers[name]?.forEach(fn => fn(...args));

  /* ---------- Places ---------- */
  const byId = new Map();
  const byName = new Map();
  const hasCard = p => !!(p.pop || p.link || p.img);
  const clickable = p => (mode === "widget" ? hasCard(p) : hasCard(p) || POI.includes(p.type));
  for (const p of places) {
    const entry = { place: p, get label() { return vector.labelOf.get(p.id); } };
    if (p.type !== "region" && !byName.has(p.name)) byName.set(p.name, entry);
    byId.set(p.id, entry);
  }
  const regionName = p => (p.region ? byId.get(p.region)?.place.name : null);

  /* ---------- Layer groups: regions, place types, roads, geography (names) ---------- */
  const hiddenKeys = new Set(hidden);
  const keyOf = type => (LABELS.includes(type) ? "geography" : type);
  function setVisible(key, visible) {
    visible ? hiddenKeys.delete(key) : hiddenKeys.add(key);
    container.classList.toggle(`hide-${key}`, !visible);
    if (key === "region") vector.setBorders(visible);
    const layers = { roads: ["atlas-roads", "atlas-roads-hit"] }[key] ?? [];
    for (const id of layers) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
    vector.declutter();
  }
  const isVisible = key => !hiddenKeys.has(key);
  for (const key of hiddenKeys) container.classList.add(`hide-${key}`);

  /* ---------- Overlays: focused region, roads (src/roads.yml), routes and measures ---------- */
  const regions = places.filter(p => p.type === "region");
  const roadFeature = r => lineFeature(r.points.map(pt => pt.loc), { id: r.id });
  const vis = key => ({ visibility: isVisible(key) ? "visible" : "none" });
  function overlays() {
    map.addSource("atlas-regions", { type: "geojson", data: fc(regions.map(p => ({ type: "Feature", properties: { id: p.id }, geometry: { type: "Polygon", coordinates: [[...p.loc, p.loc[0]].map(fromAtlas)] } }))) });
    map.addSource("atlas-roads", { type: "geojson", data: fc(roads.map(roadFeature)), promoteId: "id" });
    map.addSource("atlas-trace", { type: "geojson", data: fc([]) });
    map.addLayer({ id: "atlas-region-focus", type: "line", source: "atlas-regions", filter: ["==", ["get", "id"], ""], paint: { "line-color": "#e8a317", "line-width": 3 } });
    map.addLayer(shiftZoom({ id: "atlas-roads", type: "line", source: "atlas-roads", layout: { ...vis("roads"), "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#c0392b", "line-width": ["interpolate", ["linear"], ["zoom"], 5, 1.5, 9, 4], "line-opacity": ["case", ["boolean", ["feature-state", "hover"], false], 1, 0.7] } }));
    // a wider invisible line: easier to hover and click
    map.addLayer({ id: "atlas-roads-hit", type: "line", source: "atlas-roads", layout: vis("roads"), paint: { "line-color": "#000", "line-opacity": 0, "line-width": 14 } });
    map.addLayer({ id: "atlas-trace", type: "line", source: "atlas-trace", filter: ["!=", ["get", "kind"], "off"], layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": ["match", ["get", "kind"], "measure", "#1b1a17", "#1a73e8"], "line-width": ["match", ["get", "kind"], "measure", 3, 5], "line-opacity": 0.9 } });
    // a wider invisible line over the route: easier to hover (the app shows where along the way)
    map.addLayer({ id: "atlas-trace-hit", type: "line", source: "atlas-trace", filter: ["!=", ["get", "kind"], "measure"], paint: { "line-width": 18, "line-opacity": 0 } });
    // the stops of a route (atlas-trip-stops: showStops)
    map.addSource("atlas-trip-stops", { type: "geojson", data: fc([]) });
    // the legs of a route across country, off the roads: dashed
    map.addLayer({ id: "atlas-trace-off", type: "line", source: "atlas-trace", filter: ["==", ["get", "kind"], "off"], layout: { "line-join": "round" },
      paint: { "line-color": "#1a73e8", "line-width": 4, "line-dasharray": [1.2, 1], "line-opacity": 0.9 } });
    // the stops: white dots on the line, the start and the end filled; the point under the mouse
    map.addLayer({ id: "atlas-trip-stops", type: "circle", source: "atlas-trip-stops", paint: {
      "circle-radius": ["case", ["get", "end"], 6, 4.5], "circle-color": ["case", ["get", "end"], "#1a73e8", "#fff"],
      "circle-stroke-color": ["case", ["get", "end"], "#fff", "#1a73e8"], "circle-stroke-width": 2.5 } });
    map.addSource("atlas-trace-hover", { type: "geojson", data: fc([]) });
    map.addLayer({ id: "atlas-trace-hover", type: "circle", source: "atlas-trace-hover", paint: {
      "circle-radius": 5, "circle-color": "#fff", "circle-stroke-color": "#1a73e8", "circle-stroke-width": 3 } });
  }
  if (map.loaded()) overlays(); else map.once("load", overlays);

  // Roads: hover, click → app panel or popup
  let hoverRoad = null;
  const unhover = () => hoverRoad && map.setFeatureState({ source: "atlas-roads", id: hoverRoad }, { hover: false });
  map.on("mousemove", "atlas-roads-hit", e => {
    unhover();
    hoverRoad = e.features[0]?.properties.id ?? null;
    if (hoverRoad) map.setFeatureState({ source: "atlas-roads", id: hoverRoad }, { hover: true });
    map.getCanvas().style.cursor = "pointer";
  });
  map.on("mouseleave", "atlas-roads-hit", () => {
    unhover();
    hoverRoad = null;
    map.getCanvas().style.cursor = "";
  });
  map.on("click", "atlas-roads-hit", e => {
    if (api.intercept) return;
    const road = roads.find(r => r.id === e.features[0]?.properties.id);
    if (!road) return;
    if (mode === "widget") popup(e.lngLat, roadCard(road));
    else emit("road", { road }, e);
  });
  const roadStops = r => r.points.filter(pt => pt.place).map(pt => byId.get(pt.place)?.place).filter(Boolean);

  /* ---------- Clicks on names and icons ---------- */
  function wire() {
    for (const [id, { el, place }] of vector.labelOf) {
      if (!clickable(place)) continue;
      el.classList.add("is-link");
      el.addEventListener("click", e => {
        e.stopPropagation(); // not a click on the map (measure, editor)
        const entry = byId.get(id);
        if (place.map && e.target.closest(".lbl-citymap") && !api.intercept) {
          if (mode === "widget") window.open(cityUrl(id), "_blank", "noopener");
          else emit("city", entry);
          return;
        }
        if (mode === "widget") { clearFocus(); mark(entry); popup(fromAtlas(placeCenter(place)), card(place)); }
        else select(entry);
      });
    }
  }
  vector.on("ready", wire);

  /* ---------- Cards (popups in widgets; the app builds its panel from the same pieces) ---------- */
  function cardImage(p) {
    if (!p.img) return "";
    return `<div class="atlas-card-img" style="background-image:url('${esc(asset(p.img))}')">` +
      (p.copy ? `<a class="atlas-card-credit" href="${esc(p.copy)}" target="_blank" rel="noopener" title="${esc(ui.credits)} ${esc(p.copyBy)}">© ${esc(p.copyBy)}</a>` : "") +
      `</div>`;
  }
  function cardMeta(p) {
    const parts = [ui.types?.[p.type], regionName(p)].filter(Boolean);
    return parts.length ? `<div class="atlas-card-meta">${parts.map(esc).join(" · ")}</div>` : "";
  }
  function card(p) {
    return `<div class="atlas-card">${cardImage(p)}<div class="atlas-card-body">` +
      `<h2>${esc(p.name)}</h2>${cardMeta(p)}` +
      (p.pop ? `<p>${esc(p.pop)}</p>` : "") +
      `<div class="atlas-card-actions">` +
      (p.link ? `<a class="atlas-card-link" href="${esc(p.link)}" target="_blank" rel="noopener">${esc(ui.readMore)} →</a>` : "<span></span>") +
      `<a class="atlas-card-open" href="${esc(p.map ? cityUrl(p.id) : placeUrl(p.id))}" target="_blank" rel="noopener">${esc(p.map ? ui.cityMap : ui.openAtlas ?? "Atlas")} ↗</a>` +
      `</div></div></div>`;
  }
  function roadCard(r) {
    const stops = roadStops(r);
    return `<div class="atlas-card"><div class="atlas-card-body">` +
      `<h2>${esc(r.name ?? ui.types?.road)}</h2>` +
      (stops.length ? `<p class="atlas-card-stops">${stops.map(s => esc(s.name)).join(" – ")}</p>` : "") +
      `</div></div>`;
  }
  let openPopup = null;
  function popup(lngLat, html) {
    openPopup?.remove();
    // above the place, with the place moved down: a small map has room for the card (no auto-pan in MapLibre)
    openPopup = new ml.Popup({ maxWidth: "280px", className: "atlas-popup", offset: 14, anchor: "bottom" }).setLngLat(lngLat).setHTML(html).addTo(map);
    map.easeTo({ center: lngLat, offset: [0, container.clientHeight / 2 - 24], duration: 400 });
    return openPopup;
  }

  /* ---------- Focus and selection ---------- */
  let focused = null;
  // A region's centre is the middle of its outline; other places have one point
  const placeCenter = p => (p.type === "region" ? p.loc.reduce((a, b) => [a[0] + b[0] / p.loc.length, a[1] + b[1] / p.loc.length], [0, 0]) : p.loc);
  const boundsOf = points => {
    const lls = points.map(fromAtlas);
    return lls.reduce((b, p) => b.extend(p), new ml.LngLatBounds(lls[0], lls[0]));
  };
  // padding that leaves room for a panel: offset [left, bottom] = pixels it covers on that side
  const padFor = (offset, pad = 40) => (offset ? { top: pad, left: Math.max(offset[0], 0) + pad, right: pad, bottom: Math.max(offset[1], 0) + pad } : pad);
  function mark(entry) {
    focused = entry;
    entry.label?.el.classList.add("atlas-focus", "lbl-pinned");
    if (entry.place.type === "region" && map.getLayer("atlas-region-focus")) map.setFilter("atlas-region-focus", ["==", ["get", "id"], entry.place.id]);
    vector.declutter();
  }

  /** Moves to a place (id or entry). zoom: target zoom (default: at least PLACE_ZOOM). offset: [left, bottom] px covered by a panel.
      move false: only marks it (a shared link keeps its own view) */
  function focus(target, { animate = true, zoom, offset, open = mode === "widget", move = true } = {}) {
    const entry = typeof target === "string" ? byId.get(target) : target;
    if (!entry) return null;
    const { place } = entry;
    if (place.type !== "region" && !isVisible(keyOf(place.type))) setVisible(keyOf(place.type), true);
    clearFocus();
    ready.then(() => focused === null && mark(entry));
    if (!move) return entry;
    if (place.type === "region") {
      map.fitBounds(boundsOf(place.loc), { padding: padFor(offset), animate, duration: 800 });
      return entry;
    }
    const z = zoom ?? Math.max(map.getZoom(), Z(PLACE_ZOOM));
    const opts = { center: fromAtlas(place.loc), zoom: z, offset: offset ? [offset[0] / 2, -offset[1] / 2] : [0, 0] };
    const done = () => open && hasCard(place) && popup(fromAtlas(place.loc), card(place));
    if (!animate) { map.easeTo({ ...opts, duration: 0 }); done(); return entry; } // jumpTo has no offset
    map.once("moveend", done);
    map.flyTo({ ...opts, duration: 800 });
    return entry;
  }
  function select(target, opts) {
    const entry = typeof target === "string" ? byId.get(target) : target;
    if (!entry) return null;
    if (api.intercept?.(entry)) return entry; // e.g. the road editor and the ruler use place clicks as points
    emit("select", entry, opts);
    return entry;
  }
  function clearFocus() {
    focused?.label?.el.classList.remove("atlas-focus", "lbl-pinned");
    if (map.getLayer("atlas-region-focus")) map.setFilter("atlas-region-focus", ["==", ["get", "id"], ""]);
    focused = null;
    openPopup?.remove();
  }

  /* ---------- Search and neighbours ---------- */
  const searchable = [...byName.values()].map(e => ({ ...e, key: fold(e.place.name) }));
  function search(q, limit = 12) {
    q = fold(q.trim());
    if (!q) return [];
    return searchable
      .filter(r => r.key.includes(q))
      .sort((a, b) => (b.key.startsWith(q) - a.key.startsWith(q)) || a.key.localeCompare(b.key))
      .slice(0, limit);
  }
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]); // painting px
  const kmBetween = (a, b) => km(fromAtlas(a), fromAtlas(b));
  /** The n closest named places with an icon (labels and regions excluded) */
  function nearby(place, n = 5) {
    return places
      .filter(p => p !== place && POI.includes(p.type))
      .map(p => ({ place: p, d: dist(p.loc, place.loc) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, n);
  }

  /* ---------- Distances: great-circle km on the planet (src/atlas.yml: travel per day) ---------- */
  const scale = { unit: "km" };
  /** km → { value, unit, days: { foot, horse, cart } }; effort: the km a day's travel counts (across country
     a km of forest counts as more), by default the km */
  function measure(kms, effort = kms) {
    const days = Object.fromEntries(Object.entries(config.travel ?? {}).map(([k, v]) => [k, effort / v]));
    return { value: kms, unit: "km", days };
  }
  /** Length in km of a line of places' [y, x] */
  const length = pts => pts.slice(1).reduce((s, p, i) => s + kmBetween(pts[i], p), 0);
  /** km per screen pixel at the current zoom, in the middle of the view (it changes with the latitude) */
  function kmPerPx() {
    const c = map.getCanvas(), x = c.clientWidth / 2, y = c.clientHeight / 2;
    const a = map.unproject([x - 50, y]), b = map.unproject([x + 50, y]);
    return km([a.lng, a.lat], [b.lng, b.lat]) / 100;
  }

  /* ---------- Routes over the roads: the drawn roads of the map (roads.geojson) and src/roads.yml ---------- */
  const key = loc => `${Math.round(loc[0])},${Math.round(loc[1])}`;
  const graph = new Map(); // node key → [{ to, w, road }]
  const nodeLoc = new Map();
  const placeNode = new Map(); // place id → node key
  const placesAt = new Map(); // road node → places right on it (stops along a route)
  const node = (k, loc) => (graph.has(k) || (graph.set(k, []), nodeLoc.set(k, loc)), k);
  const link = (a, b, w, road) => { graph.get(a).push({ to: b, w, km: w, road }); graph.get(b).push({ to: a, w, km: w, road }); };
  for (const r of roads) {
    let prev = null;
    for (const pt of r.points) {
      const k = node(pt.place ? `place:${pt.place}` : key(pt.loc), pt.loc);
      if (pt.place) placeNode.set(pt.place, k);
      if (prev) link(prev, k, kmBetween(nodeLoc.get(prev), pt.loc), r);
      prev = k;
    }
  }
  const JOIN = 8, SNAP = 12, STOP = 12; // map units: road ends meeting another road, places on a road (the others go across country)
  let ways = []; // the roads and trails of the map: { points, kind, name } (nearestRoad)
  function network(geo) {
    const feats = (geo?.features ?? []).filter(f => f.geometry?.type === "LineString" && ["road", "trail"].includes(f.properties.kind));
    const lines = feats.map(f => f.geometry.coordinates.map(([lng, lat]) => toAtlas({ lng, lat })));
    const nearest = (loc, skip) => {
      let best = null, d = Infinity;
      lines.forEach((l, i) => i !== skip && l.forEach(v => { const dv = dist(v, loc); if (dv < d) { d = dv; best = v; } }));
      return { v: best, d };
    };
    // Names: the "road" places written on the map name the closest road
    const named = lines.map(() => ({}));
    for (const p of places.filter(p => p.type === "road" && !p.symbol)) { // a bridge is not a road name
      let bi = -1, d = 60;
      lines.forEach((l, i) => l.forEach(v => { const dv = dist(v, p.loc); if (dv < d) { d = dv; bi = i; } }));
      if (bi >= 0 && !named[bi].name) named[bi] = { name: p.name, place: p.id };
    }
    ways = lines.map((points, i) => ({ points, kind: feats[i].properties.kind, name: named[i].name ?? null }));
    lines.forEach((l, i) => {
      for (let j = 1; j < l.length; j++) link(node(key(l[j - 1]), l[j - 1]), node(key(l[j]), l[j]), kmBetween(l[j - 1], l[j]), named[i]);
      for (const end of [l[0], l.at(-1)]) {
        const { v, d } = nearest(end, i);
        if (v && d <= JOIN && key(v) !== key(end)) link(key(end), node(key(v), v), kmBetween(end, v), named[i]);
      }
    });
    for (const p of places) {
      if (!POI.includes(p.type) || placeNode.has(p.id)) continue;
      const { v, d } = nearest(p.loc);
      if (!v || d > SNAP) continue;
      const k = node(`place:${p.id}`, p.loc);
      placeNode.set(p.id, k);
      link(k, node(key(v), v), kmBetween(p.loc, v), {});
      if (d <= STOP) placesAt.set(key(v), [...(placesAt.get(key(v)) ?? []), p.id]);
    }
    country();
  }

  /* ---------- Across country: the 10 km hexes of the map (maps/vector/hexes.json, tools/vector/build.py), each
     with its terrain. A step from hex to hex costs its km times the terrain's factor (src/atlas.yml `terrain`:
     a km of forest counts as more than a km of plain), a road its km; sea and lakes are not crossed. Every
     road node and every place is in a hex, so a route leaves the roads where it pays: the places far from a
     road (half of them) have routes too. The hexes are walked as needed, not stored as a graph. ---------- */
  // per way of travelling (terrain: { foot: {…}, horse: {…}, cart: {…} }), or one table for all; a terrain left
  // out is not crossed that way (a cart in a forest)
  const flat = Object.values(config.terrain ?? {}).every(v => typeof v === "number");
  const weightsFor = mode => (flat ? config.terrain ?? {} : config.terrain?.[mode] ?? Object.values(config.terrain ?? {})[0] ?? {});
  let hx = null;
  const hexKey = (i, j) => `h:${i},${j}`;
  const NEIGHBOURS = [[1, 0], [0, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]; // + the column's offset on the odd ones
  function country() {
    const level = vector.hexes?.levels.find(l => l.km === 10);
    if (!level) return;
    const d = 10 / (config.scale?.perUnit ?? 0.8397), s = d / Math.sqrt(3);
    const cell = (i, j) => (i >= 0 && j >= 0 && i < level.cols && j < level.rows ? level.cells[j * level.cols + i] : ".");
    const factor = (i, j, W) => W[cell(i, j)] ?? null;
    const land = (i, j) => !".~".includes(cell(i, j)); // sea, shallows and lakes are not crossed by any way
    // the centre of a hex as a place's [y, x]; the hex of a [y, x] (the nearest centre: flat-topped columns,
    // the odd ones half a hex lower, in image pixels)
    const centre = (i, j) => [H - (j * d + (i % 2 ? d / 2 : 0)), i * 1.5 * s];
    const hexOf = loc => {
      const px = loc[1], py = H - loc[0];
      let best, bd = Infinity;
      for (const i of [Math.floor(px / (1.5 * s)), Math.ceil(px / (1.5 * s))]) {
        const off = i % 2 ? d / 2 : 0;
        for (const j of [Math.floor((py - off) / d), Math.ceil((py - off) / d)]) {
          const dd = (i * 1.5 * s - px) ** 2 + (j * d + off - py) ** 2;
          if (dd < bd) { bd = dd; best = [i, j]; }
        }
      }
      return best;
    };
    const around = (i, j) => NEIGHBOURS.map(([di, dj]) => [i + di, j + dj + (di && i % 2 ? 1 : 0)]);
    // a place or a road on the shore may fall in a hex of water: the nearest hex of land next to it
    const landHex = loc => {
      const h = hexOf(loc);
      if (land(...h)) return h;
      const c = around(...h).filter(n => land(...n));
      return c.sort((a, b) => dist(centre(...a), loc) - dist(centre(...b), loc))[0] ?? null;
    };
    const inHex = new Map(); // hex key → the road nodes and places in it
    const hexOfNode = new Map();
    for (const [k, loc] of nodeLoc) {
      const h = landHex(loc);
      if (!h) continue;
      const hk = hexKey(...h);
      hexOfNode.set(k, h);
      inHex.set(hk, [...(inHex.get(hk) ?? []), k]);
    }
    for (const p of places) {
      if (!POI.includes(p.type) || placeNode.has(p.id)) continue;
      const h = landHex(p.loc);
      if (!h) continue;
      const k = node(`place:${p.id}`, p.loc), hk = hexKey(...h);
      placeNode.set(p.id, k);
      hexOfNode.set(k, h);
      inHex.set(hk, [...(inHex.get(hk) ?? []), k]);
    }
    hx = { cell, factor, centre, around, inHex, hexOfNode, landHex, hexOf };
    waterBodies = null;
    llCache.clear();
  }

  /* ---------- What is at a point (the app's right-click menu): terrain, region, nearest road ---------- */
  /** The terrain code of the 10 km hex at a [y, x] (src/atlas.yml `terrain`; "." sea, "~" shallows and lakes) */
  const terrainAt = loc => (hx ? hx.cell(...hx.hexOf(loc)) : null);
  /** The same on land: by a shore, the terrain of the nearest hex of land */
  const landTerrainAt = loc => { const h = hx?.landHex(loc); return h ? hx.cell(...h) : null; };
  /** The kind of water at a [y, x]: "ocean" (the largest body of sea and shallows on the hexes), "sea" (a
     closed sea), "lake" (a small one), or null on land */
  let waterBodies = null;
  function waterAt(loc) {
    if (!hx) return null;
    const [i, j] = hx.hexOf(loc), wet = (a, b) => ".~".includes(hx.cell(a, b));
    if (!wet(i, j)) return null;
    if (!waterBodies) {
      // the bodies of water, once: each hex's body and each body's size
      const level = vector.hexes.levels.find(l => l.km === 10), C = level.cols, comp = new Int32Array(C * level.rows).fill(-1), sizes = [];
      for (let b0 = 0; b0 < level.rows; b0++) for (let a0 = 0; a0 < C; a0++) {
        if (comp[b0 * C + a0] >= 0 || !wet(a0, b0)) continue;
        const id = sizes.length, stack = [[a0, b0]];
        comp[b0 * C + a0] = id;
        let n = 0;
        while (stack.length) {
          const [a, b] = stack.pop();
          n++;
          for (const [x, y] of hx.around(a, b)) {
            if (x < 0 || y < 0 || x >= C || y >= level.rows || comp[y * C + x] >= 0 || !wet(x, y)) continue;
            comp[y * C + x] = id;
            stack.push([x, y]);
          }
        }
        sizes.push(n);
      }
      waterBodies = { comp, sizes, C, ocean: sizes.indexOf(Math.max(...sizes)) };
    }
    const id = waterBodies.comp[j * waterBodies.C + i];
    return id === waterBodies.ocean ? "ocean" : waterBodies.sizes[id] >= 1000 ? "sea" : "lake";
  }
  /** The region whose outline holds a [y, x] */
  function regionAt(loc) {
    const [y, x] = loc;
    return regions.find(({ loc: poly }) => {
      let inside = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [yi, xi] = poly[i], [yj, xj] = poly[j];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
      }
      return inside;
    }) ?? null;
  }
  /** The nearest road or trail of the map to a [y, x], within maxKm: { name (or null), kind, km } */
  function nearestRoad(loc, maxKm = 30) {
    let best = null, bd = Infinity;
    for (const way of ways) {
      const pts = way.points;
      for (let i = 1; i < pts.length; i++) {
        const [a, b] = [pts[i - 1], pts[i]], dy = b[0] - a[0], dx = b[1] - a[1], l2 = dy * dy + dx * dx;
        const t = l2 ? Math.max(0, Math.min(1, ((loc[0] - a[0]) * dy + (loc[1] - a[1]) * dx) / l2)) : 0;
        const q = [a[0] + t * dy, a[1] + t * dx], d = dist(q, loc);
        if (d < bd) { bd = d; best = { way, at: q }; }
      }
    }
    if (!best) return null;
    const km = kmBetween(loc, best.at);
    return km <= maxKm ? { name: best.way.name, kind: best.way.kind, km } : null;
  }
  /** The steps out of a node: its roads, and across country its hex's neighbours and what lies in it */
  function* steps(k, W) {
    if (!hx) { yield* graph.get(k) ?? []; return; }
    if (k.startsWith("h:")) {
      const [i, j] = k.slice(2).split(",").map(Number), f = hx.factor(i, j, W), t = hx.cell(i, j);
      for (const [a, b] of hx.around(i, j)) {
        const g = hx.factor(a, b, W);
        if (g == null) continue;
        const to = hexKey(a, b), km = kmKeys(k, to);
        yield { to, km, w: km * (f + g) / 2, t };
      }
      for (const n of hx.inHex.get(k) ?? []) { const km = kmKeys(k, n); yield { to: n, km, w: km * f, t }; }
      return;
    }
    yield* graph.get(k) ?? [];
    const h = hx.hexOfNode.get(k);
    const f = h && hx.factor(...h, W);
    if (f != null) { const to = hexKey(...h), km = kmKeys(k, to); yield { to, km, w: km * f, t: hx.cell(...h) }; }
  }
  /** How fast a terrain is crossed against a road (1) by a way of travelling: src/atlas.yml `terrain` (0: not at all) */
  const speedOf = (t, mode) => { const f = t ? weightsFor(mode)[t] : 1; return f ? 1 / f : 0; };
  const locOf = k => (k.startsWith("h:") ? hx.centre(...k.slice(2).split(",").map(Number)) : nodeLoc.get(k));
  // the planet's [lng, lat] of a node, kept: the routes measure the same hexes over and over
  const llCache = new Map();
  const llOf = k => { let v = llCache.get(k); if (!v) { v = fromAtlas(locOf(k)); llCache.set(k, v); } return v; };
  const kmKeys = (a, b) => km(llOf(a), llOf(b));

  const onRoad = id => placeNode.has(id);
  /* An end of a route: a place id, or a point on the map "@y:x" (painting [y, x]: where the party is), which
     joins the hexes there (null on the sea) */
  function endNode(end) {
    if (!end?.startsWith("@")) return placeNode.get(end);
    const loc = end.slice(1).split(":").map(Number), h = hx?.landHex(loc);
    if (!h || loc.some(Number.isNaN)) return null;
    const k = `pt:${loc.join(":")}`, hk = hexKey(...h);
    if (!graph.has(k)) {
      node(k, loc);
      hx.hexOfNode.set(k, h);
      hx.inHex.set(hk, [...(hx.inHex.get(hk) ?? []), k]);
    }
    return k;
  }
  /** Shortest route between two places (or points on the map: endNode), for a way of travelling (mode: its
     terrain weights) (the least effort: roads, and across country where it pays) →
     { points, length (km), effort (km as a day's travel counts them), legs [{ points, off }], terrain { t: km }
     (across country), terrainEffort { t: effort km }, road (km on roads), stops [places], stopAt [their index in points], at [per point: { km, effort, t, road }], roads [names] } or null */
  function route(fromId, toId, { mode } = {}) {
    const a = endNode(fromId), b = endNode(toId), W = weightsFor(mode);
    if (!a || !b) return null;
    const best = new Map([[a, 0]]), prev = new Map(), done = new Set();
    /* A*: the heap is ordered by the cost so far plus the km left as the crow flies, which no way can beat (a km
       costs at least 1, on a road): the search heads for the goal instead of spreading all around */
    const goal = llOf(b), left = k => km(llOf(k), goal);
    const heap = [[left(a), a, 0]];
    const push = item => {
      heap.push(item);
      for (let i = heap.length - 1; i > 0;) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ;) {
          const l = 2 * i + 1, r = l + 1;
          let m = i;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i], heap[m]];
          i = m;
        }
      }
      return top;
    };
    while (heap.length) {
      const [, k, d] = pop();
      if (done.has(k)) continue;
      done.add(k);
      if (k === b) break;
      for (const e of steps(k, W)) {
        const nd = d + e.w;
        if (nd < (best.get(e.to) ?? Infinity)) { best.set(e.to, nd); prev.set(e.to, { from: k, e }); push([nd + left(e.to), e.to, nd]); }
      }
    }
    if (!best.has(b)) return null;
    const keys = [b], used = [];
    for (let k = b; prev.has(k); k = prev.get(k).from) { keys.unshift(prev.get(k).from); used.unshift(prev.get(k).e); }
    // the places along the way, with the km from the start to each
    const cum = [0];
    used.forEach((e, i) => cum.push(cum[i] + e.km));
    const stops = [], stopAt = [], seen = new Set();
    keys.forEach((k, i) => {
      for (const id of k.startsWith("place:") ? [k.slice(6)] : placesAt.get(k) ?? []) {
        const p = !seen.has(id) && byId.get(id)?.place;
        seen.add(id);
        if (p) { stops.push(p); stopAt.push(i); }
      }
    });
    // at each point: km and effort from the start, and what the step to it crossed (a terrain, or a road)
    const at = keys.map((k, i) => ({ km: cum[i], effort: best.get(k), t: used[i - 1]?.t ?? null, road: used[i - 1]?.road?.name ?? null }));
    const names = [...new Set(used.map(e => e.road?.name).filter(Boolean))]; // in order, once (legs across country split a road)
    const points = keys.map(locOf);
    // the legs, on roads or across country (a step across country: one with a terrain)
    const legs = [], terrain = {}, terrainEffort = {};
    let road = 0;
    used.forEach((e, i) => {
      const off = !!e.t;
      if (off) { terrain[e.t] = (terrain[e.t] ?? 0) + e.km; terrainEffort[e.t] = (terrainEffort[e.t] ?? 0) + e.w; }
      else road += e.w;
      const last = legs.at(-1);
      if (last?.off === off) last.points.push(points[i + 1]);
      else legs.push({ off, points: [points[i], points[i + 1]] });
    });
    for (const l of legs) if (l.off) l.points = smooth(l.points);
    return { points, at, length: cum.at(-1), effort: best.get(b), legs, terrain, terrainEffort, road, stops, stopAt, roads: names };
  }
  // the zigzag from hex centre to hex centre, rounded (Chaikin, twice), the ends kept
  function smooth(pts) {
    for (let n = 0; n < 2 && pts.length > 2; n++) {
      const out = [pts[0]];
      for (let i = 0; i < pts.length - 1; i++) {
        const [a, b] = [pts[i], pts[i + 1]];
        out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
      }
      out.push(pts.at(-1));
      pts = out;
    }
    return pts;
  }

  /** Route or measured line on the map (kind "route" or "measure"); null clears it. offset: see focus. */
  function showLine(points, { fit = true, kind = "route", offset, legs, stops = [] } = {}) {
    // legs: [{ points, off }] of a route, the ones across country dashed; stops: its stops, [{ loc, i, end }]
    const lines = legs ? legs.map(l => lineFeature(l.points, { kind: l.off ? "off" : kind })) : points?.length > 1 ? [lineFeature(points, { kind })] : [];
    const set = () => {
      map.getSource("atlas-trace").setData(fc(lines));
      map.getSource("atlas-trip-stops").setData(fc(stops.map(({ loc, ...p }) => ({ type: "Feature", properties: p, geometry: { type: "Point", coordinates: fromAtlas(loc) } }))));
      map.getSource("atlas-trace-hover").setData(fc([]));
    };
    map.getSource("atlas-trace") ? set() : map.once("load", set);
    if (points?.length > 1 && fit) fitPoints(points, offset);
    return points;
  }
  function fitPoints(points, offset, maxZoom) {
    map.fitBounds(boundsOf(points), { padding: padFor(offset, 60), duration: 800, ...(maxZoom ? { maxZoom } : {}) });
  }

  function placeUrl(id) {
    return `${atlasUrl}/${lang}/aumyr.html?place=${encodeURIComponent(id)}`;
  }
  /** The atlas inside a city map (the place's card on the world map behind it) */
  function cityUrl(id) {
    return `${atlasUrl}/${lang}/?p=${encodeURIComponent(id)}&m=${encodeURIComponent(id)}`;
  }

  const api = {
    ml, map, vector, data, ui, lang, places, roads, byId, scale, ready,
    on, emit, focus, select, clearFocus, search, nearby, regionName, roadStops, setVisible, isVisible,
    card, cardImage, cardMeta, roadCard, popup, measure, length, kmPerPx, route, onRoad, speedOf, showLine, fitPoints,
    placeUrl, cityUrl, asset, fromAtlas, toAtlas, placeCenter, Z, terrainAt, landTerrainAt, waterAt, regionAt, nearestRoad, kmBetween,
  };
  return api;
}
