/* Map editor: /it/?edit=map on the local server (npm run serve), not linked anywhere.
   Edits the source of the map (maps/source/*.geojson, lng/lat on the planet): coast, lakes, rivers, roads,
   borders, bridges, marshes and terrain zones. "Save" writes the layer through tools/serve.py; then
   `npm run map` rebuilds what comes from it (relief, land cover, symbols, hexes...).

   - Pick a layer; click one of its features to select it.
   - Drag a vertex to move it (it snaps to the vertices of the other layers nearby), drag a midpoint to
     insert one, right-click (or alt-click) a vertex to delete it.
   - "Draw": click to add points, double-click or Enter to finish (polygons close by themselves), Esc to cancel.
   - Kind (road, trail, forest, hills...) of the selected feature or of the next one drawn.
   - Undo (Ctrl+Z) per layer, until saved.
   The cities on the planet (maps/cities/<id>, atlas-city.js) are edited the same way: the layers
   "<id>/buildings", "<id>/roads"... of the cities loaded in view; saved, then `npm run sync`. */
import { esc } from "./atlas-core.js";
import { toPx, km } from "./atlas-map.js";

const LAYERS = {
  land: { geom: "Polygon", kinds: [null] },
  lakes: { geom: "Polygon", kinds: [null] },
  rivers: { geom: "LineString", kinds: ["river"] },
  roads: { geom: "LineString", kinds: ["road", "trail", "sea"] },
  borders: { geom: "LineString", kinds: ["region"] },
  bridges: { geom: "Point", kinds: ["bridge"] },
  swamps: { geom: "Polygon", kinds: ["swamp"] },
  zones: { geom: "Polygon", kinds: ["forest", "woods", "hills", "mountains", "peaks", "desert", "ice"] },
  // the areas of the timeline's events (src/history.yml areas, by id; label, from, to: kept as they are)
  areas: { geom: "Polygon", kinds: [null], named: "id" },
};
// the layers of a city's map (maps/cities/<id>/<layer>.geojson); w: the width of a road in metres
const CITY_LAYERS = {
  buildings: { geom: "Polygon", kinds: ["building"] },
  roads: { geom: "LineString", kinds: ["street", "lane"] },
  structures: { geom: "Polygon", kinds: ["landmark", "wall", "bridge", "port", "square"] },
  water: { geom: "Polygon", kinds: ["water", "acid"] },
  beach: { geom: "Polygon", kinds: ["beach"] },
  forest: { geom: "Polygon", kinds: ["forest", "fungus"] },
  garden: { geom: "Polygon", kinds: ["garden"] },
  fields: { geom: "Polygon", kinds: ["fields"] },
  ice: { geom: "Polygon", kinds: ["ice"] },
  mountain: { geom: "Polygon", kinds: ["mountain", "pillar"] },
  ground: { geom: "Polygon", kinds: ["steppe", "sand", "redearth", "snow", "rock", "basalt", "lava", "alkali", "crust", "marsh", "cave", "earth", "meadow", "grass"] },
  labels: { geom: "Point", kinds: ["site", "district"], named: true },
};
const ROAD_W = { street: 7, lane: 4 };
const isCity = name => name.includes("/");
const spec = name => (isCity(name) ? CITY_LAYERS[name.split("/")[1]] : LAYERS[name]);
const SNAP = 8; // screen px

export default async function mapEditor(atlas) {
  const { map, vector } = atlas;
  await atlas.ready;
  const source = `${location.origin}/maps/source`;
  const data = {}; // layer → FeatureCollection (the copy being edited)
  const undo = {}; // layer → JSON snapshots
  const dirty = new Set();
  let layer = "roads", kind = "road", sel = null, drawing = null, drag = null;

  async function load(name) {
    data[name] ??= await fetch(`${isCity(name) ? `${location.origin}/maps/cities` : source}/${name}.geojson`, { cache: "no-store" }).then(r => r.json());
    return data[name];
  }
  await load(layer);

  /* ---------- Overlay: the features of the layer, the selected one, its vertices and midpoints ---------- */
  const fc = features => ({ type: "FeatureCollection", features });
  map.addSource("edit-all", { type: "geojson", data: fc([]) });
  map.addSource("edit-sel", { type: "geojson", data: fc([]) });
  map.addSource("edit-pts", { type: "geojson", data: fc([]) });
  map.addLayer({ id: "edit-all-fill", type: "fill", source: "edit-all", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": "#e8a33a", "fill-opacity": 0.12 } });
  map.addLayer({ id: "edit-all-line", type: "line", source: "edit-all", paint: { "line-color": "#e8a33a", "line-width": 1.5 } });
  map.addLayer({ id: "edit-all-pt", type: "circle", source: "edit-all", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 6, "circle-color": "#e8a33a" } });
  map.addLayer({ id: "edit-sel-line", type: "line", source: "edit-sel", paint: { "line-color": "#d0021b", "line-width": 3 } });
  map.addLayer({ id: "edit-mid", type: "circle", source: "edit-pts", filter: ["==", ["get", "mid"], true], paint: { "circle-radius": 3.5, "circle-color": "#fff", "circle-stroke-color": "#d0021b", "circle-stroke-width": 1 } });
  map.addLayer({ id: "edit-vtx", type: "circle", source: "edit-pts", filter: ["!=", ["get", "mid"], true], paint: { "circle-radius": 5, "circle-color": "#fff", "circle-stroke-color": "#d0021b", "circle-stroke-width": 2 } });
  map.getContainer().classList.add("is-editing");

  // Rings or lines of a geometry, as arrays of [lng, lat] that can be edited in place
  const parts = g => (g.type === "Polygon" ? g.coordinates : g.type === "LineString" ? [g.coordinates] : g.type === "Point" ? [[g.coordinates]] : []);
  const closed = g => g.type === "Polygon";

  // a polygon being drawn is shown as an open line until it is finished
  const shown = f => (!f ? null : f === drawing && f.geometry.type === "Polygon"
    ? { ...f, geometry: { type: "LineString", coordinates: f.geometry.coordinates[0].length > 2 ? [...f.geometry.coordinates[0], f.geometry.coordinates[0][0]] : f.geometry.coordinates[0] } }
    : f === drawing && f.geometry.type === "Point" ? null : f);
  function render(light = false) {
    const features = data[layer].features;
    if (!light) map.getSource("edit-all").setData(fc(features.map((f, i) => ({ ...f, properties: { ...f.properties, i } }))));
    const pts = [];
    const f = shown(sel != null ? features[sel] : drawing);
    if (f) {
      map.getSource("edit-sel").setData(fc([f]));
      parts(f.geometry).forEach((ring, r) => {
        const n = closed(f.geometry) ? ring.length - 1 : ring.length;
        for (let v = 0; v < n; v++) {
          pts.push({ type: "Feature", properties: { r, v }, geometry: { type: "Point", coordinates: ring[v] } });
          const w = v + 1 < ring.length ? v + 1 : null;
          if (w != null && f.geometry.type !== "Point") {
            const [a, b] = [ring[v], ring[w]];
            pts.push({ type: "Feature", properties: { r, v: w, mid: true }, geometry: { type: "Point", coordinates: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] } });
          }
        }
      });
    } else map.getSource("edit-sel").setData(fc([]));
    map.getSource("edit-pts").setData(fc(pts));
    if (light) return;
    // the map itself shows the edit at once
    if (map.getSource(layer)) map.getSource(layer).setData(data[layer]);
    panel();
  }

  const remember = () => { (undo[layer] ??= []).push(JSON.stringify(data[layer])); if (undo[layer].length > 50) undo[layer].shift(); dirty.add(layer); };

  // Nearest vertex of the loaded layers within SNAP screen px (rivers meet the coast, roads meet roads)
  function snap(lngLat, skip) {
    const at = map.project(lngLat);
    let best = null, bd = SNAP;
    for (const [name, d] of Object.entries(data)) d.features.forEach((f, i) => {
      if (name === layer && i === skip) return;
      for (const ring of parts(f.geometry)) for (const c of ring) {
        const p = map.project(c), dd = Math.hypot(p.x - at.x, p.y - at.y);
        if (dd < bd) { bd = dd; best = c; }
      }
    });
    return best ? [...best] : [+lngLat.lng.toFixed(6), +lngLat.lat.toFixed(6)];
  }

  /* ---------- Mouse: select, drag vertices and midpoints, delete, draw ---------- */
  const hit = (e, ids) => map.queryRenderedFeatures([[e.point.x - 4, e.point.y - 4], [e.point.x + 4, e.point.y + 4]], { layers: ids });
  map.on("mousedown", e => {
    if (drawing || sel == null || e.originalEvent.button !== 0 || e.originalEvent.altKey) return;
    const h = hit(e, ["edit-vtx", "edit-mid"])[0];
    if (!h) return;
    e.preventDefault();
    map.dragPan.disable();
    remember();
    const g = data[layer].features[sel].geometry, ring = parts(g)[h.properties.r];
    let v = h.properties.v;
    if (h.properties.mid) ring.splice(v, 0, [e.lngLat.lng, e.lngLat.lat]);
    drag = { g, ring, v };
  });
  map.on("mousemove", e => {
    if (!drag) return;
    const c = [e.lngLat.lng, e.lngLat.lat];
    setVertex(drag, c);
    render(true);
  });
  map.on("mouseup", e => {
    if (!drag) return;
    setVertex(drag, snap(e.lngLat, sel));
    drag = null;
    map.dragPan.enable();
    render();
  });
  function setVertex({ g, ring, v }, c) {
    if (g.type === "Point") { g.coordinates = c; parts(g)[0][0] = c; return; }
    ring[v] = c;
    if (closed(g) && v === 0) ring[ring.length - 1] = c; // a ring starts and ends on the same point
  }
  function deleteVertex(h) {
    const g = data[layer].features[sel].geometry, ring = parts(g)[h.properties.r];
    const min = closed(g) ? 4 : 2;
    if (g.type === "Point" || ring.length - 1 < min) return;
    remember();
    ring.splice(h.properties.v, 1);
    if (closed(g)) { if (h.properties.v === 0) ring[ring.length - 1] = ring[0]; }
    render();
  }
  map.on("contextmenu", e => {
    const h = sel != null && hit(e, ["edit-vtx"])[0];
    if (h) { e.preventDefault(); deleteVertex(h); }
  });
  map.on("click", e => {
    if (drawing) {
      const c = snap(e.lngLat);
      if (drawing.geometry.type === "Point") { drawing.geometry.coordinates = c; return finish(); }
      parts(drawing.geometry)[0].push(c);
      return render();
    }
    if (e.originalEvent.altKey && sel != null) { const h = hit(e, ["edit-vtx"])[0]; if (h) return deleteVertex(h); }
    const f = hit(e, ["edit-all-line", "edit-all-fill", "edit-all-pt"])[0];
    sel = f ? f.properties.i : null;
    if (f) kind = data[layer].features[sel].properties.kind ?? null;
    render();
  });
  map.on("dblclick", e => { if (drawing) { e.preventDefault(); finish(); } });
  atlas.intercept = () => true; // place clicks don't open cards while editing

  function startDraw() {
    const geom = spec(layer).geom;
    const empty = geom === "Polygon" ? [[]] : [];
    drawing = { type: "Feature", properties: kind ? { kind } : {}, geometry: { type: geom, coordinates: geom === "Point" ? [0, 0] : empty } };
    sel = null;
    map.doubleClickZoom.disable();
    render();
  }
  function finish() {
    const g = drawing.geometry;
    if (g.type === "Polygon" && g.coordinates[0].length > 2) g.coordinates[0].push(g.coordinates[0][0]); // close the ring
    const ok = g.type === "Point" || (g.type === "Polygon" ? g.coordinates[0].length >= 4 : g.coordinates.length >= 2);
    if (ok) { remember(); data[layer].features.push(drawing); sel = data[layer].features.length - 1; }
    drawing = null;
    setTimeout(() => map.doubleClickZoom.enable(), 300);
    render();
  }
  document.addEventListener("keydown", e => {
    if (e.target.closest("input, select, textarea")) return;
    if (drawing && e.key === "Enter") finish();
    else if (drawing && e.key === "Escape") { drawing = null; render(); }
    else if ((e.ctrlKey || e.metaKey) && e.key === "z") { e.preventDefault(); doUndo(); }
    else if (sel != null && (e.key === "Delete" || e.key === "Backspace")) deleteFeature();
  });
  function doUndo() {
    const prev = undo[layer]?.pop();
    if (!prev) return;
    data[layer] = JSON.parse(prev);
    sel = null;
    render();
  }
  function deleteFeature() {
    if (sel == null) return;
    remember();
    data[layer].features.splice(sel, 1);
    sel = null;
    render();
  }

  /* ---------- Save: tools/serve.py writes maps/source/<layer>.geojson ---------- */
  function lengthPx(coords) {
    let s = 0;
    for (let k = 1; k < coords.length; k++) { const a = toPx(coords[k - 1]), b = toPx(coords[k]); s += Math.hypot(a[0] - b[0], a[1] - b[1]); }
    return Math.round(s);
  }
  async function save(name) {
    const d = data[name];
    if (isCity(name)) { for (const f of d.features) if (f.geometry.type === "LineString") f.properties.w ??= ROAD_W[f.properties.kind] ?? 5; }
    else for (const f of d.features) if (f.geometry.type === "LineString") f.properties.len = lengthPx(f.geometry.coordinates);
    const r = await fetch(`/__save/${isCity(name) ? `cities/${name}` : name}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(d) });
    if (!r.ok) throw new Error(await r.text());
    dirty.delete(name);
    undo[name] = [];
    if (isCity(name)) await showCity(name.split("/")[0]);
  }
  // a city's map as saved, on the map at once (npm run sync bundles it for good)
  async function showCity(id) {
    const names = Object.keys(CITY_LAYERS).filter(l => l !== "labels");
    const fcs = await Promise.all(names.map(l => data[`${id}/${l}`] ?? fetch(`${location.origin}/maps/cities/${id}/${l}.geojson`, { cache: "no-store" }).then(r => r.json())));
    vector.refreshCity(id, fcs.flatMap((d, k) => d.features.map(f => ({ ...f, properties: { ...f.properties, layer: names[k] } }))));
  }

  /* ---------- Panel ---------- */
  const box = document.createElement("div");
  box.className = "atlas-editor atlas-map-editor";
  map.getContainer().querySelector(".atlas-ctl-bottom-right").append(box);
  let note = "";
  const nameKey = () => (spec(layer).named === "id" ? "id" : "name");
  function panel() {
    const f = sel != null ? data[layer].features[sel] : null;
    const kinds = spec(layer).kinds;
    const layers = [...Object.keys(LAYERS), ...vector.cities().flatMap(id => Object.keys(CITY_LAYERS).map(l => `${id}/${l}`))];
    const size = f && f.geometry.type !== "Point" ? (() => {
      const c = parts(f.geometry)[0];
      return `${c.length} pts · ${Math.round(c.slice(1).reduce((s, p, k) => s + km(c[k], p), 0)).toLocaleString()} km`;
    })() : "";
    box.innerHTML =
      `<strong>Map editor</strong>` +
      `<label>layer <select data-k="layer">${layers.map(n => `<option${n === layer ? " selected" : ""}>${n}${dirty.has(n) ? " •" : ""}</option>`).join("")}</select></label>` +
      (f && spec(layer).named ? `<label>${nameKey()} <input data-k="name" value="${esc(f.properties[nameKey()] ?? "")}"></label>` : "") +
      (kinds[0] ? `<label>kind <select data-k="kind">${kinds.map(k => `<option${k === kind ? " selected" : ""}>${k}</option>`).join("")}</select></label>` : "") +
      `<p class="atlas-muted">${drawing ? "Drawing: click to add, double-click or Enter to finish, Esc to cancel" : f ? `Selected #${sel} ${esc(f.properties.kind ?? "")} ${size}` : `${data[layer].features.length} features: click one to select it`}</p>` +
      `<div class="row"><button data-k="draw">Draw</button><button data-k="delete"${f ? "" : " disabled"}>Delete</button><button data-k="undo"${undo[layer]?.length ? "" : " disabled"}>Undo</button></div>` +
      `<div class="row"><button data-k="save" class="primary"${dirty.size ? "" : " disabled"}>Save${dirty.size > 1 ? ` (${dirty.size})` : ""}</button></div>` +
      (note ? `<p class="atlas-muted">${esc(note)}</p>` : "") +
      `<small>drag ●: move · drag ◦: insert · right-click ●: delete · then <code>${isCity(layer) ? "npm run sync" : "npm run map"}</code></small>`;
  }
  box.addEventListener("change", async e => {
    const k = e.target.dataset.k;
    if (k === "layer") {
      layer = e.target.value.replace(/ •$/, "");
      kind = spec(layer).kinds[0];
      sel = null; drawing = null;
      await load(layer);
    } else if (k === "kind") {
      kind = e.target.value;
      if (sel != null) { remember(); data[layer].features[sel].properties.kind = kind; }
    } else if (k === "name" && sel != null) {
      remember();
      data[layer].features[sel].properties[nameKey()] = e.target.value.trim();
    }
    render();
  });
  box.addEventListener("click", async e => {
    e.stopPropagation();
    const k = e.target.dataset.k;
    if (k === "draw") startDraw();
    else if (k === "delete") deleteFeature();
    else if (k === "undo") doUndo();
    else if (k === "save") {
      try {
        for (const n of [...dirty]) await save(n);
        note = isCity(layer) ? "Saved. Run npm run sync to bundle the city (the names: on the site)." : "Saved. Run npm run map to rebuild relief, symbols and hexes.";
      } catch (err) { note = `Not saved: ${err.message}`; }
      render();
    }
  });
  vector.on("cities", () => render()); // the cities in view: their layers in the list
  window.addEventListener("beforeunload", e => { if (dirty.size) e.preventDefault(); });
  // the vertices of the other layers, for snapping: coast and lakes always
  await Promise.all(["land", "lakes", "rivers"].map(load));
  render();
}
