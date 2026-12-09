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
import { createMap, fromAtlas, toAtlas, LEAFLET_ZOOM, Z, km, shiftZoom } from "./atlas-map.js";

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
    map.addLayer({ id: "atlas-trace", type: "line", source: "atlas-trace", layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": ["match", ["get", "kind"], "measure", "#1b1a17", "#1a73e8"], "line-width": ["match", ["get", "kind"], "measure", 3, 5], "line-opacity": 0.9 } });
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
  /** km → { value, unit, days: { foot, horse, cart } } */
  function measure(kms) {
    const days = Object.fromEntries(Object.entries(config.travel ?? {}).map(([k, v]) => [k, kms / v]));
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
  const link = (a, b, w, road) => { graph.get(a).push({ to: b, w, road }); graph.get(b).push({ to: a, w, road }); };
  for (const r of roads) {
    let prev = null;
    for (const pt of r.points) {
      const k = node(pt.place ? `place:${pt.place}` : key(pt.loc), pt.loc);
      if (pt.place) placeNode.set(pt.place, k);
      if (prev) link(prev, k, kmBetween(nodeLoc.get(prev), pt.loc), r);
      prev = k;
    }
  }
  const JOIN = 8, SNAP = 50, STOP = 12; // map units: road ends meeting another road, places reaching a road, places on it
  function network(geo) {
    const lines = (geo?.features ?? [])
      .filter(f => f.geometry?.type === "LineString" && ["road", "trail"].includes(f.properties.kind))
      .map(f => f.geometry.coordinates.map(([lng, lat]) => toAtlas({ lng, lat })));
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
  }
  const onRoad = id => placeNode.has(id);
  /** Shortest route between two places → { points, length (km), stops [places], roads [names] } or null */
  function route(fromId, toId) {
    const a = placeNode.get(fromId), b = placeNode.get(toId);
    if (!a || !b) return null;
    const best = new Map([[a, 0]]), prev = new Map(), done = new Set();
    const queue = [[0, a]];
    while (queue.length) {
      queue.sort((x, y) => x[0] - y[0]);
      const [d, k] = queue.shift();
      if (done.has(k)) continue;
      done.add(k);
      if (k === b) break;
      for (const e of graph.get(k) ?? []) {
        const nd = d + e.w;
        if (nd < (best.get(e.to) ?? Infinity)) { best.set(e.to, nd); prev.set(e.to, { from: k, road: e.road }); queue.push([nd, e.to]); }
      }
    }
    if (!best.has(b)) return null;
    const keys = [b], used = [];
    for (let k = b; prev.has(k); k = prev.get(k).from) { keys.unshift(prev.get(k).from); used.unshift(prev.get(k).road); }
    const ids = keys.flatMap(k => (k.startsWith("place:") ? [k.slice(6)] : placesAt.get(k) ?? []));
    const stops = [...new Set(ids)].map(id => byId.get(id)?.place).filter(Boolean);
    const names = used.map(r => r.name).filter((n, i, all) => n && n !== all[i - 1]);
    return { points: keys.map(k => nodeLoc.get(k)), length: best.get(b), stops, roads: names };
  }

  /** Route or measured line on the map (kind "route" or "measure"); null clears it. offset: see focus. */
  function showLine(points, { fit = true, kind = "route", offset } = {}) {
    const set = () => map.getSource("atlas-trace").setData(fc(points?.length > 1 ? [lineFeature(points, { kind })] : []));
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
    card, cardImage, cardMeta, roadCard, popup, measure, length, kmPerPx, route, onRoad, showLine, fitPoints,
    placeUrl, cityUrl, asset, fromAtlas, toAtlas, placeCenter, Z,
  };
  return api;
}
