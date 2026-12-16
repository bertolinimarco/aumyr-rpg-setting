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
/** A binary min-heap of [priority, …] items */
class Heap {
  a = [];
  get size() { return this.a.length; }
  push(item) {
    const a = this.a;
    a.push(item);
    for (let i = a.length - 1; i > 0;) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
  }
  pop() {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) {
      a[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}
const lineFeature = (points, properties = {}) => ({ type: "Feature", properties, geometry: { type: "LineString", coordinates: points.map(fromAtlas) } });

export function createAtlas(ml, element, { data, base = "", mode = "app", hidden = ["region"], view, style, relief, hex, civ, globe, options = {} } = {}) {
  const { lang, ui, places, roads = [], config = {} } = data;
  const asset = url => (url && url.startsWith("/") ? base + url : url);
  const atlasUrl = base || (typeof location !== "undefined" ? location.origin : "");

  // the start view goes to the constructor: a jumpTo before the style loads is lost on the globe
  const start = view ? { center: view.lngLat ?? fromAtlas(view.center), zoom: view.zoom } : {};
  const vector = createMap(ml, element, { data, base, style, relief, hex, civ, globe, borders: !hidden.includes("region"), options: { ...start, ...options } });
  const { map } = vector;
  const container = map.getContainer();
  container.classList.add(`atlas-mode-${mode}`);
  let geo = null; // the lines of the map, once read
  const ready = new Promise(resolve => vector.on("ready", data => { geo = data; network(data.roads); resolve(); }));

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

  /* ---------- Overlays: focused region, roads (src/roads.yml), routes ---------- */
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
    map.addLayer({ id: "atlas-trace", type: "line", source: "atlas-trace", filter: ["match", ["get", "kind"], ["off", "portal", "water", "air"], false, true], layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#1a73e8", "line-width": 5, "line-opacity": 0.9 } });
    // a wider invisible line over the route: easier to hover (the app shows where along the way)
    map.addLayer({ id: "atlas-trace-hit", type: "line", source: "atlas-trace", paint: { "line-width": 18, "line-opacity": 0 } });
    // the stops of a route (atlas-trip-stops: showStops)
    map.addSource("atlas-trip-stops", { type: "geojson", data: fc([]) });
    // the legs of a route across country, off the roads: dashed
    map.addLayer({ id: "atlas-trace-off", type: "line", source: "atlas-trace", filter: ["==", ["get", "kind"], "off"], layout: { "line-join": "round" },
      paint: { "line-color": "#1a73e8", "line-width": 4, "line-dasharray": [1.2, 1], "line-opacity": 0.9 } });
    // on the water, by ferry or by boat: a dashed line of the colour of the sea routes
    map.addLayer({ id: "atlas-trace-water", type: "line", source: "atlas-trace", filter: ["==", ["get", "kind"], "water"], layout: { "line-join": "round" },
      paint: { "line-color": "#0b7a8f", "line-width": 4, "line-dasharray": [2.2, 1.2], "line-opacity": 0.9 } });
    // in flight, as the crow flies: long dashes, over whatever is below
    map.addLayer({ id: "atlas-trace-air", type: "line", source: "atlas-trace", filter: ["==", ["get", "kind"], "air"], layout: { "line-cap": "round" },
      paint: { "line-color": "#1a73e8", "line-width": 3.5, "line-dasharray": [3, 1.6], "line-opacity": 0.9 } });
    // a jump through the Portals (from one to another, at once): a thin dotted line
    map.addLayer({ id: "atlas-trace-portal", type: "line", source: "atlas-trace", filter: ["==", ["get", "kind"], "portal"], layout: { "line-cap": "round" },
      paint: { "line-color": "#7b3fa0", "line-width": 3, "line-dasharray": [0.1, 2], "line-opacity": 0.9 } });
    // the stops: white dots on the line, the start and the end filled; the point under the mouse
    // the stops on the way (the start and the end are markers over the places: showLine)
    map.addLayer({ id: "atlas-trip-stops", type: "circle", source: "atlas-trip-stops", filter: ["!", ["has", "role"]], paint: {
      "circle-radius": ["case", ["get", "end"], 7, 4.5], "circle-color": "#fff",
      "circle-stroke-color": ["case", ["get", "end"], "#1b1a17", "#1a73e8"], "circle-stroke-width": ["case", ["get", "end"], 3.5, 2.5] } });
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
      el.setAttribute("role", "button");
      el.setAttribute("aria-label", [place.name, ui.types?.[place.type]].filter(Boolean).join(", "));
      el.addEventListener("click", e => {
        e.stopPropagation(); // not a click on the map (directions, editor)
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
    // in the underground view only: how deep (a complex from the surface: underground, down to)
    const U = ui.underground, at = (s, d) => s?.replace("{depth}", vector.depthText(d));
    const deep = !vector?.under ? null : p.depth != null ? at(U?.at, p.depth) : p.below ? at(U?.downTo, p.below) : null;
    const parts = [ui.types?.[p.type], deep, regionName(p)].filter(Boolean);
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
    // at least the zoom of a place, and no deeper than the world map (out of a city, to a place's card)
    const z = zoom ?? Math.min(Math.max(map.getZoom(), Z(PLACE_ZOOM)), Z(10));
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
    if (api.intercept?.(entry)) return entry; // e.g. the road editor uses place clicks as points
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
      .filter(p => p !== place && POI.includes(p.type) && (p.depth != null) === (place.depth != null)) // on the same side of the surface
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
      const info = { ...named[i], kind: feats[i].properties.kind }; // a road or a trail (the safe routes keep to roads)
      for (let j = 1; j < l.length; j++) link(node(key(l[j - 1]), l[j - 1]), node(key(l[j]), l[j]), kmBetween(l[j - 1], l[j]), info);
      for (const end of [l[0], l.at(-1)]) {
        const { v, d } = nearest(end, i);
        if (v && d <= JOIN && key(v) !== key(end)) link(key(end), node(key(v), v), kmBetween(end, v), info);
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
    const inside = (i, j) => i >= 0 && j >= 0 && i < level.cols && j < level.rows; // past the edges: "." but not a sea to sail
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
      if (!POI.includes(p.type) || placeNode.has(p.id) || config.unreachable?.includes(p.id)) continue;
      // a place out on the water (Valimar under the sea): its own hex, reached by boat
      const h = landHex(p.loc) ?? hexOf(p.loc);
      if (!h || !inside(...h)) continue;
      const k = node(`place:${p.id}`, p.loc), hk = hexKey(...h);
      placeNode.set(p.id, k);
      hexOfNode.set(k, h);
      inHex.set(hk, [...(inHex.get(hk) ?? []), k]);
    }
    /* the water near the coast (within COAST hexes of land, src/atlas.yml `water.offshore`): boats keep to it, the
       open ocean and the unknown lands beyond are not sailed */
    const COAST = Math.max(1, Math.min(250, Math.round((config.water?.offshore ?? 20) / 10)));
    let coastal = null; // per hex: its distance in hexes from land, up to COAST + 1 (found when first sailed)
    const coast = () => {
      if (coastal) return coastal;
      const W0 = level.cols, n = W0 * level.rows;
      coastal = new Uint8Array(n).fill(COAST + 1);
      let ring = [];
      for (let id = 0; id < n; id++) if (land(id % W0, (id / W0) | 0)) { coastal[id] = 0; ring.push(id); }
      for (let r = 1; r <= COAST; r++) {
        const next = [];
        for (const id of ring) for (const [x, y] of around(id % W0, (id / W0) | 0)) {
          if (!inside(x, y) || coastal[y * W0 + x] <= r) continue;
          coastal[y * W0 + x] = r;
          next.push(y * W0 + x);
        }
        ring = next;
      }
      return coastal;
    };
    const sailable = (i, j) => inside(i, j) && !land(i, j) && coast()[j * level.cols + i] <= COAST;
    hx = { cell, factor, inside, sailable, centre, around, inHex, hexOfNode, landHex, hexOf };
    waterBodies = null;
    ferryNet = null;
    harbourHexes = null;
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
    const [i, j] = hx.hexOf(loc);
    if (!".~".includes(hx.cell(i, j))) return null;
    const { comp, C, sizes, ocean } = bodies();
    const id = comp[j * C + i];
    return id === ocean ? "ocean" : sizes[id] >= 1000 ? "sea" : "lake";
  }
  /** The waters a [y, x] on land stands by, from the lines of the map: "coast" (a sea within SHORE km), "lake", and
     "river" (within BANK km) */
  const SHORE = 5, BANK = 3, LAKE = 86000; // LAKE: km², a hole of the land smaller than this is a lake, not a closed sea
  let waterLines = null;
  function watersBy(loc) {
    if (!geo) return [];
    waterLines ??= (() => {
      const out = [], lines = (c, add) => (typeof c[0]?.[0] === "number" ? add(c) : c.forEach(x => lines(x, add)));
      const px = c => c.map(([lng, lat]) => toAtlas({ lng, lat }));
      const area = r => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[1] * q[0] - q[1] * p[0]; }, 0)) / 2 * (scale?.perUnit ?? 1) ** 2;
      for (const { geometry: g } of geo.land.features) {
        for (const poly of g.type === "Polygon" ? [g.coordinates] : g.coordinates) poly.forEach((ring, i) => {
          const r = px(ring);
          out.push([i && area(r) < LAKE ? "lake" : "coast", r]);
        });
      }
      for (const { geometry: g } of geo.lakes.features) lines(g.coordinates, c => out.push(["lake", px(c)]));
      for (const { geometry: g } of geo.rivers.features) lines(g.coordinates, c => out.push(["river", px(c)]));
      return out;
    })();
    const found = new Set();
    for (const [kind, pts] of waterLines) {
      if (!found.has(kind) && kmBetween(loc, nearestOn(pts, loc).at) <= (kind === "river" ? BANK : SHORE)) found.add(kind);
    }
    return ["coast", "lake", "river"].filter(k => found.has(k));
  }
  /** The bodies of water of the hexes, once: { comp (each hex's body, -1 on land), sizes, C, rows, ocean } */
  function bodies() {
    const wet = (a, b) => ".~".includes(hx.cell(a, b));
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
      waterBodies = { comp, sizes, C, rows: level.rows, ocean: sizes.indexOf(Math.max(...sizes)) };
    }
    return waterBodies;
  }

  /* ---------- By water (src/atlas.yml `water`): the ferries between the towns on the shores of some seas, and a
     boat of one's own anywhere on the water (the route option). On the water the party rides: the days come from
     the boat's km a day, whatever the way of travelling on land. ---------- */
  const WATER = config.water ?? {};
  const PORT_TYPES = ["capital", "city", "village"];
  let ferryNet = null;
  /* the water by the towns on a coast (within HARBOUR km): a boat can be hired there, wherever the trip started */
  const HARBOUR = 20;
  let harbourHexes = null;
  function harbours() {
    if (harbourHexes || !hx) return harbourHexes ?? new Set();
    harbourHexes = new Set();
    const r = Math.ceil(HARBOUR / 10) + 1;
    for (const p of places) {
      if (!PORT_TYPES.includes(p.type)) continue;
      const [i0, j0] = hx.hexOf(p.loc);
      for (let i = i0 - r; i <= i0 + r; i++) for (let j = j0 - r; j <= j0 + r; j++)
        if (hx.sailable(i, j) && kmBetween(p.loc, hx.centre(i, j)) <= HARBOUR) harbourHexes.add(hexKey(i, j));
    }
    return harbourHexes;
  } // place node → [{ to, km (on the water), land (km to and from the shore), path, sea }]
  function ferries() {
    if (ferryNet || !hx) return ferryNet ?? new Map();
    ferryNet = new Map();
    const F = WATER.ferries;
    if (!F) return ferryNet;
    const { comp, C, rows } = bodies(), reach = F.port ?? 25;
    for (const seaId of F.seas ?? []) {
      const sea = byId.get(seaId)?.place;
      if (!sea) continue;
      const [si, sj] = hx.hexOf(sea.loc), body = comp[sj * C + si];
      if (body < 0) continue;
      // a ferry crosses its sea, a known inner sea, from harbour to harbour (only a boat of one's own keeps to the coast)
      const inSea = (i, j) => i >= 0 && j >= 0 && i < C && j < rows && comp[j * C + i] === body;
      /* the ports: the towns within `port` km of the sea, at its nearest hex (a town on a cliff, as Fivestar,
         walks down to its harbour: those km count on land) */
      const ports = [];
      for (const p of places) {
        const own = F.ports?.includes(p.id);
        if (!(own || PORT_TYPES.includes(p.type)) || !placeNode.has(p.id)) continue;
        const [i0, j0] = hx.hexOf(p.loc), r = Math.ceil((own ? 150 : reach) / 10) + 1;
        let best = null, bd = Infinity;
        for (let i = i0 - r; i <= i0 + r; i++) for (let j = j0 - r; j <= j0 + r; j++) {
          if (!inSea(i, j)) continue;
          const d = kmBetween(p.loc, hx.centre(i, j));
          if (d < bd) { bd = d; best = [i, j]; }
        }
        if (best && (own || bd <= reach)) ports.push({ p, h: best, land: bd });
      }
      /* from each port, the shortest ways over the sea to the others: Dijkstra over its hexes, numbered j * C + i,
         with the km of each step to a neighbour measured once */
      const cells = [];
      for (let j = 0; j < rows; j++) for (let i = 0; i < C; i++) if (comp[j * C + i] === body) cells.push(j * C + i);
      const nbr = new Map();
      for (const id of cells) {
        const i = id % C, j = (id - i) / C, a = fromAtlas(hx.centre(i, j));
        nbr.set(id, hx.around(i, j).filter(n => inSea(...n)).map(([x, y]) => [y * C + x, km(a, fromAtlas(hx.centre(x, y)))]));
      }
      for (const a of ports) {
        const s0 = a.h[1] * C + a.h[0], d = new Map([[s0, 0]]), prev = new Map(), queue = new Heap();
        queue.push([0, s0]);
        while (queue.size) {
          const [dh, id] = queue.pop();
          if (dh > d.get(id)) continue;
          for (const [n, k] of nbr.get(id)) {
            const nd = dh + k;
            if (nd < (d.get(n) ?? Infinity)) { d.set(n, nd); prev.set(n, id); queue.push([nd, n]); }
          }
        }
        const from = placeNode.get(a.p.id), out = ferryNet.get(from) ?? [];
        for (const b of ports) {
          const bid = b.h[1] * C + b.h[0];
          if (b === a || !d.has(bid)) continue;
          const ids = [bid];
          for (let k = bid; prev.has(k); k = prev.get(k)) ids.unshift(prev.get(k));
          out.push({ to: placeNode.get(b.p.id), km: d.get(bid), land: a.land + b.land, sea: sea.name,
            path: smooth([a.p.loc, ...ids.map(id => hx.centre(id % C, Math.floor(id / C))), b.p.loc]) });
        }
        ferryNet.set(from, out);
      }
    }
    return ferryNet;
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
  /** The point of a line nearest to a [y, x]: { at, d (painting px) } */
  function nearestOn(pts, loc) {
    let at = pts[0], bd = Infinity;
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]], dy = b[0] - a[0], dx = b[1] - a[1], l2 = dy * dy + dx * dx;
      const t = l2 ? Math.max(0, Math.min(1, ((loc[0] - a[0]) * dy + (loc[1] - a[1]) * dx) / l2)) : 0;
      const q = [a[0] + t * dy, a[1] + t * dx], d = dist(q, loc);
      if (d < bd) { bd = d; at = q; }
    }
    return { at, d: bd };
  }
  /** The nearest road or trail of the map to a [y, x], within maxKm: { name (or null), kind, km } */
  function nearestRoad(loc, maxKm = 30) {
    let best = null, bd = Infinity;
    for (const way of ways) {
      const { at, d } = nearestOn(way.points, loc);
      if (d < bd) { bd = d; best = { way, at }; }
    }
    if (!best) return null;
    const km = kmBetween(loc, best.at);
    return km <= maxKm ? { name: best.way.name, kind: best.way.kind, km } : null;
  }
  /** The steps out of a node: its roads, and across country its hex's neighbours and what lies in it */
  function* steps(k, W) {
    if (!hx) { yield* graph.get(k) ?? []; return; }
    // with a boat of one's own the water is crossed too, at the boat's pace
    const fOf = (i, j) => hx.factor(i, j, W) ?? (boatF && hx.sailable(i, j) ? boatF : null);
    if (k.startsWith("h:")) {
      const [i, j] = k.slice(2).split(",").map(Number), f = fOf(i, j), t = hx.cell(i, j);
      for (const [a, b] of hx.around(i, j)) {
        const g = fOf(a, b);
        if (g == null) continue;
        const to = hexKey(a, b), km = kmKeys(k, to);
        yield { to, km, w: km * (f + g) / 2, t };
      }
      for (const n of hx.inHex.get(k) ?? []) { const km = kmKeys(k, n); yield { to: n, km, w: km * f, t }; }
      return;
    }
    yield* graph.get(k) ?? [];
    // a Portal leads to every other one at once (src: geography, Portali): the effort of the queue and the toll
    if (portalKeys.includes(k)) for (const to of portalKeys) if (to !== k) yield { to, km: 0, w: PORTAL, portal: true };
    // a ferry: the days on board (and the wait in the harbour) as a day's travel of this way counts them, the walk
    // to and from the harbours as km of road
    for (const f of ferries().get(k) ?? []) yield { to: f.to, km: f.km + f.land, w: (f.km / WATER.ferries.km + (WATER.ferries.wait ?? 0)) * dayKm + f.land, ferry: f };
    const h = hx.hexOfNode.get(k);
    const f = h && fOf(...h);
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
  /* The Askari Portals: all linked to each other, always open, used every day by travellers and caravans. A jump
     costs PORTAL km of effort (the queue, the checks of the Confraternita, the toll), whatever the way of travelling */
  const PORTAL = 5;
  let boatF = 0, dayKm = 30; // the route being searched: the effort of a km by boat (0: no boat), a day's km
  /* A safe route ("safe"): a km across country counts SAFE.off times, more in the wild terrains (danger), a km of
     trail SAFE.trail times: the roads are patrolled and known, the wilds are not */
  const SAFE = { off: 3, trail: 1.5, danger: { f: 1.5, s: 2, m: 2, i: 2, d: 1.5 } };
  let portalKeys = [];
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
     (across country), terrainEffort { t: effort km }, road (km on roads), stops [places], stopAt [their index in points], at [per point: { km, effort, t, road }], roads [names] } or null.
     prefer: what the search keeps low (ROUTE_PREFS): "fast" the days, "short" the km, "safe" the days, but off the
     roads and on trails they count as more (dangers, getting lost); portals: false keeps away from the Portals */
  function route(fromId, toId, { mode, prefer = "fast", portals: usePortals = true, boat = false } = {}) {
    const a = endNode(fromId), b = endNode(toId), W = weightsFor(mode);
    if (!a || !b) return null;
    dayKm = config.travel?.[mode] ?? 30;
    boatF = boat && WATER.boat ? dayKm / WATER.boat : 0;
    portalKeys = usePortals ? [...placeNode].filter(([id]) => byId.get(id)?.place.type === "portal").map(([, k]) => k) : [];
    /* the cost of a step: never less than its km, so the km as the crow flies stay a lower bound (A*) */
    const cost = prefer === "short" ? e => (e.portal ? 0.5 : e.km)
      : prefer === "safe" ? e => (e.portal || e.ferry ? e.w : e.t ? e.w * SAFE.off * (SAFE.danger[e.t] ?? 1) : e.road?.kind === "trail" ? e.w * SAFE.trail : e.w)
      : e => e.w;
    const jump = cost({ portal: true, w: PORTAL, km: 0 });
    /* the least a km can cost: 1 on a road, less on a ferry or a boat (faster than a day's walk) */
    const rate = prefer === "short" ? 1 : Math.min(1, WATER.ferries ? dayKm / WATER.ferries.km : 1, boatF || 1);
    const best = new Map([[a, 0]]), prev = new Map(), done = new Set();
    /* A*: the heap is ordered by the cost so far plus the km left as the crow flies, which no way can beat (a km
       costs at least 1, on a road): the search heads for the goal instead of spreading all around */
    /* with the Portals, the best case is also: to the nearest Portal, a jump, from the Portal nearest the goal */
    const goal = llOf(b), nearPortal = ll => Math.min(...portalKeys.map(p => km(llOf(p), ll)));
    const viaPortals = portalKeys.length > 1 ? jump + rate * nearPortal(goal) : Infinity;
    const left = k => { const ll = llOf(k), d = rate * km(ll, goal); return d <= viaPortals ? d : Math.min(d, rate * nearPortal(ll) + viaPortals); };
    /* A boat of one's own is moored near the start, or hired in a town on the coast: it is boarded within BOARD km of
       the start or by such a town, sails one stretch, and stays behind once ashore (or past a Portal or a ferry). The search walks [node, stage] pairs, "<key>#<stage>": 0 not
       yet sailed, 1 on board, 2 ashore again */
    const BOARD = WATER.board ?? 50, home = llOf(a);
    const wet = k => k.startsWith("h:") && ".~".includes(hx.cell(...k.slice(2).split(",").map(Number)));
    const stage = (s, e) => {
      if (!boatF) return 0;
      if (e.portal || e.ferry) return s === 1 ? -1 : 2;
      const w = wet(e.to);
      if (s === 0) return !w ? 0 : km(llOf(e.to), home) <= BOARD || harbours().has(e.to) ? 1 : -1;
      if (s === 1) return w ? 1 : 2;
      return w ? -1 : 2;
    };
    const split = ck => { const i = ck.lastIndexOf("#"); return [ck.slice(0, i), +ck.slice(i + 1)]; };
    const start = `${a}#0`;
    best.delete(a);
    best.set(start, 0);
    const heap = [[left(a), start, 0]];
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
    let end = null;
    while (heap.length) {
      const [, ck, d] = pop();
      if (done.has(ck)) continue;
      done.add(ck);
      const [k, s] = split(ck);
      if (k === b) { end = ck; break; }
      for (const e of steps(k, W)) {
        const ns = stage(s, e);
        if (ns < 0) continue;
        const to = `${e.to}#${ns}`, nd = d + cost(e);
        if (nd < (best.get(to) ?? Infinity)) { best.set(to, nd); prev.set(to, { from: ck, e }); push([nd + left(e.to), to, nd]); }
      }
    }
    if (!end) return null;
    const ckeys = [end], used = [];
    for (let k = end; prev.has(k); k = prev.get(k).from) { ckeys.unshift(prev.get(k).from); used.unshift(prev.get(k).e); }
    const keys = ckeys.map(ck => split(ck)[0]);
    // the places along the way, with the km from the start to each
    const cum = [0], eff = [0];
    used.forEach((e, i) => { cum.push(cum[i] + e.km); eff.push(eff[i] + e.w); });
    const stops = [], stopAt = [], seen = new Set();
    keys.forEach((k, i) => {
      for (const id of k.startsWith("place:") ? [k.slice(6)] : placesAt.get(k) ?? []) {
        const p = !seen.has(id) && byId.get(id)?.place;
        seen.add(id);
        if (p) { stops.push(p); stopAt.push(i); }
      }
    });
    // at each point: km and effort from the start, and what the step to it crossed (a terrain, or a road)
    const at = keys.map((k, i) => ({ km: cum[i], effort: eff[i], t: used[i - 1]?.t ?? null, road: used[i - 1]?.road?.name ?? null, portal: !!used[i - 1]?.portal }));
    // the jumps through the Portals: [from place, to place]
    const portals = used.flatMap((e, i) => (e.portal ? [[keys[i], keys[i + 1]].map(k => byId.get(k.slice(6))?.place).filter(Boolean)] : []));
    // the ferries: { from, to (places), sea, km (on board), days (on board and waiting) }
    // (one after another: one trip, with its stops)
    const ferryLegs = [];
    used.forEach((e, i) => {
      if (!e.ferry) return;
      const from = byId.get(keys[i].slice(6))?.place, to = byId.get(keys[i + 1].slice(6))?.place, days = e.ferry.km / WATER.ferries.km + (WATER.ferries.wait ?? 0);
      const last = ferryLegs.at(-1);
      if (last && last.end === i) Object.assign(last, { to, end: i + 1, km: last.km + e.ferry.km, days: last.days + days, stops: [...last.stops, from] });
      else ferryLegs.push({ from, to, end: i + 1, sea: e.ferry.sea, km: e.ferry.km, days, stops: [] });
    });
    const names = [...new Set(used.map(e => e.road?.name).filter(Boolean))]; // in order, once (legs across country split a road)
    const points = keys.map(locOf);
    // the legs, on roads or across country (a step across country: one with a terrain)
    const legs = [], terrain = {}, terrainEffort = {};
    let road = 0;
    used.forEach((e, i) => {
      if (e.portal) return legs.push({ portal: true, points: [points[i], points[i + 1]] });
      if (e.ferry) {
        terrain.ferry = (terrain.ferry ?? 0) + e.ferry.km;
        terrainEffort.ferry = (terrainEffort.ferry ?? 0) + e.w - e.ferry.land;
        road += e.ferry.land; // the way down to the harbour and up from it
        return legs.push({ water: true, points: e.ferry.path });
      }
      // what the step crossed: a terrain, "water" by boat, or a road
      const t = e.t && (".~".includes(e.t) ? "water" : e.t), off = !!t;
      if (off) { terrain[t] = (terrain[t] ?? 0) + e.km; terrainEffort[t] = (terrainEffort[t] ?? 0) + e.w; }
      else road += e.w;
      const water = t === "water", last = legs.at(-1);
      if (last && !last.portal && last.off === off && !!last.water === water && !last.ferry) last.points.push(points[i + 1]);
      else legs.push({ off, water, points: [points[i], points[i + 1]] });
    });
    for (const l of legs) if (l.off) l.points = smooth(l.water ? straight(l.points) : l.points);
    for (const [i, e] of used.entries()) if (e.ferry) at[i + 1].ferry = true;
    return { points, at, length: cum.at(-1), effort: eff.at(-1), legs, terrain, terrainEffort, road, stops, stopAt, roads: names, portals, ferries: ferryLegs };
  }
  /* on the water a boat sails straight where it can: from each point, to the farthest one after it with sailable
     water all the way (the hexes of the two ends may be land: the shore) */
  function straight(pts) {
    const clear = (p, q) => {
      const ends = [hx.hexOf(p).join(), hx.hexOf(q).join()], n = Math.ceil(dist(p, q) / 3);
      for (let s = 1; s < n; s++) {
        const h = hx.hexOf([p[0] + ((q[0] - p[0]) * s) / n, p[1] + ((q[1] - p[1]) * s) / n]);
        if (!hx.sailable(...h) && !ends.includes(h.join())) return false;
      }
      return true;
    };
    const out = [pts[0]];
    for (let i = 0; i < pts.length - 1;) {
      let j = pts.length - 1;
      while (j > i + 1 && !clear(pts[i], pts[j])) j--;
      out.push(pts[j]);
      i = j;
    }
    return out;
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

  let endPins = [];
  const endElement = role => {
    const el = document.createElement("div");
    el.className = `atlas-trip-end is-${role}`;
    el.setAttribute("aria-hidden", "true"); // the panel names the ends
    // in the colour of the app, apart from the place symbols: the end a pin with a flag,
    // the start a disc with a dot
    el.innerHTML = role === "to"
      ? `<svg viewBox="0 0 24 30" width="30" height="38" aria-hidden="true"><path d="M12 29C12 29 2.5 18.4 2.5 11a9.5 9.5 0 0 1 19 0c0 7.4-9.5 18-9.5 18z" fill="#775200" stroke="#fff" stroke-width="1.5"/><path d="M9 16.5V5.8M9 6.2h6.6l-1.6 2.4 1.6 2.4H9" fill="#fff" stroke="#fff" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/></svg>`
      : `<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><circle cx="10" cy="10" r="8.2" fill="#775200" stroke="#fff" stroke-width="1.6"/><circle cx="10" cy="10" r="3.2" fill="#fff"/></svg>`;
    return el;
  };
  /** A route on the map; null clears it. offset: see focus. */
  function showLine(points, { fit = true, kind = "route", offset, legs, stops = [] } = {}) {
    // legs: [{ points, off }] of a route, the ones across country dashed; stops: its stops, [{ loc, i, end }]
    const lines = legs ? legs.map(l => lineFeature(l.points, { kind: l.portal ? "portal" : l.water ? "water" : l.air ? "air" : l.off ? "off" : kind })) : points?.length > 1 ? [lineFeature(points, { kind })] : [];
    const set = () => {
      map.getSource("atlas-trace").setData(fc(lines));
      map.getSource("atlas-trip-stops").setData(fc(stops.map(({ loc, ...p }) => ({ type: "Feature", properties: p, geometry: { type: "Point", coordinates: fromAtlas(loc) } }))));
      map.getSource("atlas-trace-hover").setData(fc([]));
    };
    map.getSource("atlas-trace") ? set() : map.once("load", set);
    // the ends of a route, as on a road map: the start a ringed disc, the end a pin, over the place markers
    for (const m of endPins) m.remove();
    endPins = stops.filter(s => s.role).map(s => new ml.Marker({ element: endElement(s.role), anchor: s.role === "to" ? "bottom" : "center" }).setLngLat(fromAtlas(s.loc)).addTo(map));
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

  /* ---------- Tags: what a place is and what is around it, to find places by kind (#ruin #ice). Most come by
     themselves: the type (a capital is a city too), the region, the terrain of its 10 km hex and of the six
     around it (a terrain of the own hex, or of two neighbours), the sea or a lake next to it; the rest, what
     the map cannot know (a castle in ruins, ruins under water), from src/places.yml `tags` ---------- */
  const TERRAIN_TAG = { f: "forest", w: "forest", h: "hill", m: "mountain", d: "desert", s: "swamp", i: "ice", c: "plain" };
  const TAGGED = new Set([...POI, ...LABELS.filter(t => t !== "road" && t !== "water")]);
  let tagged = null;
  /** place id → Set of tag keys (built once the hexes are there; before, the type, region and own tags) */
  function tagIndex() {
    if (tagged?.hx === hx) return tagged.index;
    const index = new Map();
    for (const p of places) {
      if (!TAGGED.has(p.type)) continue;
      const t = new Set([p.type, ...(p.type === "capital" ? ["city"] : []), ...(p.region ? [p.region] : []), ...(p.tags ?? [])]);
      // the land around (not for a place that moves, nor a name drawn over an area)
      if (hx && !config.wanderers?.[p.id] && typeof p.loc[0] === "number") {
        const [i, j] = hx.hexOf(p.loc), hexes = [[i, j], ...hx.around(i, j)], own = hx.cell(i, j), n = {};
        for (const [a, b] of hexes) {
          const c = hx.cell(a, b);
          n[c] = (n[c] ?? 0) + 1;
          if (".~".includes(c)) {
            const w = waterAt(hx.centre(a, b));
            if (w) t.add(w === "lake" ? "lake" : "coast");
          }
        }
        for (const [c, k] of Object.entries(n)) if (TERRAIN_TAG[c] && (c === own || k >= 2)) t.add(TERRAIN_TAG[c]);
      }
      index.set(p.id, t);
    }
    tagged = { hx, index };
    return index;
  }

  const api = {
    ml, map, vector, data, ui, lang, places, roads, byId, scale, ready,
    on, emit, focus, select, clearFocus, search, nearby, tagIndex, regionName, roadStops, setVisible, isVisible,
    ports: () => [...ferries().keys()].map(k => k.slice(6)), // the towns with a ferry
    sailableAt: loc => !!hx && hx.sailable(...hx.hexOf(loc)), // a boat may sail there (src/atlas.yml water.offshore)
    card, cardImage, cardMeta, roadCard, popup, measure, length, kmPerPx, route, onRoad, speedOf, showLine, fitPoints,
    placeUrl, cityUrl, asset, fromAtlas, toAtlas, placeCenter, Z, terrainAt, landTerrainAt, waterAt, watersBy, regionAt, nearestRoad, kmBetween,
  };
  return api;
}
