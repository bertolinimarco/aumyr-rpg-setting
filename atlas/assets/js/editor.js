/* Road editor: /it/aumyr.html?edit=roads (local tool, not linked anywhere).
   - New road, then click on the map to add points at the end of the selected road.
   - Clicking a place (or near one) adds the place itself: roads connect at places.
   - Points near a point of another road snap to it: that's a junction for directions.
   - Drag a point to move it, drag a midpoint (small dot) to insert one, right-click a point to delete it.
   - "Copy YAML" and paste into src/roads.yml, then `npm run sync`.
   Work in progress is kept in localStorage until you reset it. */
import { esc, POI } from "./atlas-core.js";

const STORE = "aumyr-atlas-roads";
const SNAP = 14; // pixels

export default async function editor(atlas) {
  const { ml, map, byId, places, fromAtlas, toAtlas } = atlas;
  await atlas.ready;
  const fromData = () => atlas.roads.map(r => ({
    id: r.id,
    label: r.label ?? "",
    names: r.names ?? null,
    points: r.points.map(pt => (pt.place ? { place: pt.place } : { loc: pt.loc })),
  }));
  let roads = JSON.parse(localStorage.getItem(STORE) ?? "null") ?? fromData();
  let current = roads[0] ?? null;
  const save = () => localStorage.setItem(STORE, JSON.stringify(roads));

  // The published roads are hidden while editing: the editor draws its own
  atlas.setVisible("roads", false);
  map.addSource("atlas-edit", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "atlas-edit", type: "line", source: "atlas-edit", layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": ["case", ["get", "current"], "#d0021b", "#e8a33a"], "line-width": ["case", ["get", "current"], 4, 3], "line-opacity": ["case", ["get", "current"], 1, 0.8] } });
  map.addLayer({ id: "atlas-edit-hit", type: "line", source: "atlas-edit", paint: { "line-color": "#000", "line-opacity": 0, "line-width": 12 } });
  map.getContainer().classList.add("is-editing");
  let markers = [];

  const locOf = pt => (pt.place ? byId.get(pt.place)?.place.loc : pt.loc);
  const snapPlaces = places.filter(p => POI.includes(p.type));

  // Nearest place or point of another road within SNAP pixels
  function snap(lngLat, skip) {
    const at = map.project(lngLat);
    let best = null, bestD = SNAP;
    const test = (loc, value) => {
      const d = at.dist(map.project(fromAtlas(loc)));
      if (d < bestD) { bestD = d; best = value; }
    };
    for (const p of snapPlaces) test(p.loc, { place: p.id });
    for (const r of roads) for (const pt of r.points) if (pt !== skip && !pt.place) test(pt.loc, { loc: [...pt.loc] });
    return best ?? { loc: toAtlas(lngLat) };
  }

  /* ---------- Drawing ---------- */
  const vertex = (cls, title) => {
    const el = document.createElement("div");
    el.className = `atlas-edit-vertex ${cls}`;
    el.title = title;
    return el;
  };
  function draw() {
    for (const m of markers) m.remove();
    markers = [];
    map.getSource("atlas-edit").setData({ type: "FeatureCollection", features: roads.map((r, k) => ({
      type: "Feature", properties: { k, current: r === current },
      geometry: { type: "LineString", coordinates: r.points.map(locOf).filter(Boolean).map(fromAtlas) },
    })) });
    if (!current) return;
    const r = current;
    r.points.forEach((pt, i) => {
      const el = vertex(pt.place ? "is-place" : "", pt.place ? byId.get(pt.place)?.place.name ?? "" : `${i + 1}`);
      const m = new ml.Marker({ element: el, draggable: true }).setLngLat(fromAtlas(locOf(pt))).addTo(map);
      m.on("dragend", () => { r.points[i] = snap(m.getLngLat(), pt); refresh(); });
      el.addEventListener("contextmenu", e => { e.preventDefault(); e.stopPropagation(); r.points.splice(i, 1); refresh(); });
      el.addEventListener("click", e => e.stopPropagation());
      markers.push(m);
      if (i) {
        const a = locOf(r.points[i - 1]), b = locOf(pt);
        const mid = new ml.Marker({ element: vertex("is-mid", ""), draggable: true }).setLngLat(fromAtlas([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])).addTo(map);
        mid.getElement().addEventListener("click", e => e.stopPropagation());
        mid.on("dragend", () => { r.points.splice(i, 0, snap(mid.getLngLat())); refresh(); });
        markers.push(mid);
      }
    });
  }

  /* ---------- Map clicks add points; place clicks too ---------- */
  map.on("click", e => {
    // clicking another road selects it
    const other = map.queryRenderedFeatures(e.point, { layers: ["atlas-edit-hit"] }).map(f => roads[f.properties.k]).find(r => r && r !== current);
    if (other) { current = other; refresh(); return; }
    if (!current) return;
    current.points.push(snap(e.lngLat));
    refresh();
  });
  atlas.intercept = entry => {
    if (!current) return false;
    if (entry.place.type === "region") return true; // a region is an area, not a stop
    current.points.push({ place: entry.place.id });
    refresh();
    return true;
  };

  /* ---------- Panel ---------- */
  const roadLabels = places.filter(p => p.type === "road");
  const box = document.createElement("div");
  box.className = "atlas-editor";
  map.getContainer().querySelector(".atlas-ctl-bottom-right").append(box);

  function panel() {
    const options = roads.map(r => `<option value="${esc(r.id)}"${r === current ? " selected" : ""}>${esc(r.id)} (${r.points.length})</option>`).join("");
    box.innerHTML =
      `<strong>Road editor</strong>` +
      `<div class="row"><select data-k="pick">${options}</select><button data-k="new">New</button></div>` +
      (current
        ? `<label>id <input data-k="id" value="${esc(current.id)}"></label>` +
          `<label>map label <select data-k="label"><option value="">—</option>${roadLabels.map(p => `<option value="${esc(p.id)}"${p.id === current.label ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>` +
          (current.label ? "" : ["it", "en", "fr"].map(l => `<label>name ${l} <input data-k="name-${l}" value="${esc(current.names?.[l] ?? "")}"></label>`).join("")) +
          `<div class="row"><button data-k="undo">Undo point</button><button data-k="reverse">Reverse</button><button data-k="delete">Delete road</button></div>`
        : `<p>Click “New”, then on the map.</p>`) +
      `<div class="row"><button data-k="copy" class="primary">Copy YAML</button><button data-k="reset">Reset</button></div>` +
      `<small>Click: add point · drag: move · drag ◦: insert · right-click: delete</small>`;
  }
  function refresh() { save(); draw(); panel(); }

  box.addEventListener("change", e => {
    const k = e.target.dataset.k;
    if (k === "pick") current = roads.find(r => r.id === e.target.value) ?? null;
    else if (k === "label") current.label = e.target.value;
    refresh();
  });
  box.addEventListener("input", e => {
    const k = e.target.dataset.k;
    if (k === "id") current.id = e.target.value.trim();
    else if (k?.startsWith("name-")) (current.names ??= {})[k.slice(5)] = e.target.value;
    save();
  });
  box.addEventListener("focusout", e => e.target.dataset.k === "id" && refresh());
  box.addEventListener("click", async e => {
    // The panel is rebuilt below: the map would no longer see that the click came from it
    e.stopPropagation();
    const k = e.target.dataset.k;
    if (k === "new") {
      let n = roads.length + 1;
      while (roads.some(r => r.id === `road-${n}`)) n++;
      current = { id: `road-${n}`, label: "", names: null, points: [] };
      roads.push(current);
    } else if (k === "undo") current.points.pop();
    else if (k === "reverse") current.points.reverse();
    else if (k === "delete" && confirm(`Delete ${current.id}?`)) { roads.splice(roads.indexOf(current), 1); current = roads[0] ?? null; }
    else if (k === "reset" && confirm("Discard the local changes and reload roads.yml?")) { localStorage.removeItem(STORE); roads = fromData(); current = roads[0] ?? null; }
    else if (k === "copy") {
      const text = toYaml(roads);
      try { await navigator.clipboard.writeText(text); e.target.textContent = "Copied ✓"; setTimeout(panel, 1200); } catch { prompt("YAML", text); }
      return;
    } else return;
    refresh();
  });

  refresh();
}

const q = s => (/^[\w .àèéìòù-]*$/i.test(s) && !/^\s|\s$/.test(s) ? s : JSON.stringify(s));
export function toYaml(roads) {
  const head = "# Roads of the world map, drawn with the editor (/it/aumyr.html?edit=roads → \"Copy YAML\").\n" +
    "# points: [y, x] or {place: <id>}; label: id of the \"road\" place that names it on the map.\n";
  const body = roads.filter(r => r.points.length > 1).map(r => {
    let s = `- id: ${r.id}\n`;
    if (r.label) s += `  label: ${r.label}\n`;
    const names = Object.entries(r.names ?? {}).filter(([, v]) => v);
    if (!r.label && names.length) s += `  name: {${names.map(([l, v]) => `${l}: ${q(v)}`).join(", ")}}\n`;
    s += "  points:\n" + r.points.map(pt => (pt.place ? `    - {place: ${pt.place}}` : `    - [${pt.loc[0]}, ${pt.loc[1]}]`)).join("\n");
    return s;
  });
  return head + (body.length ? body.join("\n\n") + "\n" : "[]\n");
}
