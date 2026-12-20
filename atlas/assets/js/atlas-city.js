/* Cities on the planet: the vector maps of the cities (maps/cities/<id>, tools/vector/psd/city.py), at their
   true place and scale. Zooming past the world map, a city comes in, as on a street map.

   They load lazily: the app only knows where each city is (place.map.bbox, from `npm run sync`); a city's
   data (one file, data/cities/<id>.json) is fetched when the view is at city zoom over it and dropped when
   the view goes far away. All the loaded cities share one source ("cities"), so the style has the same
   layers however many cities there are.

   Zooms here are MapLibre zooms (metres), not painting zooms: these layers are not shifted (metadata.mlZoom). */

export const CITY_IN = 12.5; // a city's map starts to show (about 2 km on 100 px)
export const CITY_LOAD = 11.5; // and is fetched a little before
export const CITY_MAX = 18.5; // the closest zoom over a city (under a metre per pixel)
const KEEP = 4; // loaded cities kept around (the closest ones), beyond those in view
const HEX_M = 30; // the hex style's grid over a city: 30 m (100 ft) across the flats

// the ground of a city (city.json `ground`, under all of it, and ground.geojson areas): Moderno colours and Classic
// patterns per kind; grass is the world's own ground
const GROUND = {
  steppe: ["#ece3c3", "os-dots"], sand: ["#f3e6c2", "os-dots"], redearth: ["#e6c3ab", "os-dots"], snow: ["#fbfbfc", null],
  rock: ["#d8d3ca", "os-hatch"], earth: ["#cdb99b", "os-dots"], basalt: ["#6e6964", "os-hatch"], lava: ["#d8693c", "os-hatch"], alkali: ["#eee2d3", null],
  crust: ["#dad6cd", null], marsh: ["#cfe0cc", "os-tufts-b"], cave: ["#8d867d", "os-hatch"], grass: ["#dbe9cc", null], meadow: ["#e6eba8", null],
};
const groundColor = prop => ["match", ["get", prop], ...Object.entries(GROUND).flatMap(([k, [c]]) => [k, c]), "rgba(0,0,0,0)"];
const groundPattern = Object.entries(GROUND).filter(([, [, p]]) => p);
const relief = ["all", ["==", ["get", "layer"], "mountain"], ["!=", ["get", "kind"], "pillar"]];
const kind = (layer, k) => ["all", ["==", ["get", "layer"], layer], ...(k ? [["==", ["get", "kind"], k]] : [])];
// polygons only: a fill layer fills lines too, as if closed (the water's shores are lines)
const area = (layer, k) => ["all", kind(layer, k), ["in", ["geometry-type"], ["literal", ["Polygon", "MultiPolygon"]]]];
// squares: paving, under the streets and the houses that stand on it (Fivestar's paved quarters), never a block
const structure = ["all", kind("structures"), ["!=", ["get", "kind"], "square"]];
// the upper steps of a pyramid (pyramids()): only for the 3D view, the map draws its footprint once
const structure2d = ["all", structure, ["!", ["has", "step"]]];
// and in 3D, without what only the flat map draws (a bridge rebuilt in pieces by floating(): flat)
const structure3d = ["all", structure, ["!", ["has", "flat"]]];
// fading in at CITY_IN, to an opacity (a number or a data expression: zoom must stay the top-level input)
const fadeIn = (to = 1, from = CITY_IN, span = 0.8) => ["interpolate", ["linear"], ["zoom"], from, 0, from + span, to];
// a width in metres (feature property "px16": pixels at zoom 16, set when loaded) at every zoom
const metres = (k = 1, min = 0.4) => ["interpolate", ["exponential", 2], ["zoom"], 12, ["max", min, ["*", ["get", "px16"], k / 16]], 22, ["max", min, ["*", ["get", "px16"], k * 64]]];
const ml = (l, meta = {}) => ({ ...l, source: "cities", metadata: { mlZoom: true, ...meta }, minzoom: CITY_IN - 0.5 });
// the 3D view (set3d): the flat buildings give way to their extrusions; city3d layers are hidden until then
const flat = l => ({ ...l, metadata: { ...l.metadata, city2d: true } });
const extrude = (id, filter, color, more = {}) => ml({ id, type: "fill-extrusion", filter, layout: { visibility: "none" },
  paint: { ...more, "fill-extrusion-color": color, "fill-extrusion-height": ["get", "h"], "fill-extrusion-base": ["coalesce", ["get", "b"], 0], "fill-extrusion-opacity": 0.96 } }, { city3d: true });
const fill = (id, filter, paint) => ml({ id, type: "fill", filter, paint });
// only in the 3D view (hidden until set3d shows it)
const deep = l => ({ ...l, layout: { ...l.layout, visibility: "none" }, metadata: { ...l.metadata, city3d: true } });
// the streets on the floating islands (floating(): aloft) are lifted onto them in 3D, as pieces of layer "float"
const grounded = ["all", kind("roads"), ["!", ["has", "aloft"]]], aloft = ["all", kind("roads"), ["has", "aloft"]];
const line = (id, filter, paint, layout = {}) => ml({ id, type: "line", filter, paint, layout: { "line-cap": "round", "line-join": "round", ...layout } });

/** The city layers of a style, drawn over the world map (and under its hexes) */
export function cityLayers(style, { paper = "#fdfcf7", ink = "#1b1a17" } = {}) {
  if (style === "legacy") return []; // the painting of the city: an image source per city (cityLoader, paintings)
  if (style === "moderno") return [
    fill("city-ground-base", ["all", kind("underlay"), ["has", "g"]], { "fill-color": groundColor("g"), "fill-antialias": false, "fill-opacity": fadeIn(["get", "o"]) }),
    fill("city-ground", kind("ground"), { "fill-color": groundColor("kind"), "fill-opacity": fadeIn(0.9) }),
    fill("city-fields", kind("fields"), { "fill-color": "#e9e8cc", "fill-opacity": fadeIn(0.8) }),
    // the relief as shading over whatever ground it stands on (dark on basalt, grey on snow)
    fill("city-mountain", relief, { "fill-color": "#5b4a38", "fill-opacity": fadeIn(["match", ["get", "rank"], 2, 0.22, 1, 0.15, 0.09]) }),
    fill("city-beach", kind("beach"), { "fill-color": "#f6ebcb", "fill-opacity": fadeIn() }), // sand, as street maps draw it
    fill("city-ice", kind("ice"), { "fill-color": "#f6f9fb", "fill-opacity": fadeIn(0.9) }),
    fill("city-forest", kind("forest"), { "fill-color": ["match", ["get", "kind"], "fungus", "#b5ddd8", "#c5e0b3"], "fill-opacity": fadeIn(0.95) }), // fungus: Meentum's Umbral
    fill("city-garden", kind("garden"), { "fill-color": "#bfe3a8", "fill-opacity": fadeIn() }),
    fill("city-water", area("water"), { "fill-color": ["match", ["get", "kind"], "acid", "#9fd8bf", "#a2c9d1"], "fill-antialias": false, "fill-opacity": fadeIn(["coalesce", ["get", "o"], 1]) }),
    line("city-water-edge", ["all", kind("water"), ["in", ["geometry-type"], ["literal", ["LineString", "MultiLineString"]]]], { "line-color": ["match", ["get", "kind"], "acid", "#7fbf9f", "#7ea5ab"], "line-width": 0.8, "line-opacity": fadeIn() }),
    // the floating islands (Daxxos): bare stone with a cliff edge; in 3D they float (floating()), their shadow below
    flat(fill("city-pillar", kind("mountain", "pillar"), { "fill-color": "#b3a99d", "fill-opacity": fadeIn() })),
    flat(line("city-pillar-edge", kind("mountain", "pillar"), { "line-color": "#6f655b", "line-width": 1.4, "line-opacity": fadeIn() })),
    deep(fill("city-pillar-shadow", kind("mountain", "pillar"), { "fill-color": "#4a3f35", "fill-opacity": fadeIn(0.2) })),
    fill("city-squares", kind("structures", "square"), { "fill-color": "#ece6da", "fill-outline-color": "#d6ccb9", "fill-opacity": fadeIn() }),
    line("city-roads-casing", grounded, { "line-color": "#cfbd9c", "line-width": metres(1.35, 1.2), "line-opacity": fadeIn() }),
    line("city-roads", grounded, { "line-color": "#ffffff", "line-width": metres(1, 0.8), "line-opacity": fadeIn() }),
    flat(line("city-roads-casing-aloft", aloft, { "line-color": "#cfbd9c", "line-width": metres(1.35, 1.2), "line-opacity": fadeIn() })),
    flat(line("city-roads-aloft", aloft, { "line-color": "#ffffff", "line-width": metres(1, 0.8), "line-opacity": fadeIn() })),
    flat(fill("city-buildings", kind("buildings"), { "fill-color": "#d9d0c1", "fill-outline-color": "#bcb19d", "fill-opacity": fadeIn() })),
    flat(fill("city-structures", structure2d, {
      "fill-color": ["case", ["==", ["get", "material"], "glass"], "#d3e6ea", ["==", ["get", "material"], "energy"], "#bcc6f4", ["match", ["get", "kind"], "landmark", "#e8cf9f", "wall", "#c9bfae", "bridge", "#cfbd9c", "port", "#c9bda9", "#cfc6b6"]],
      "fill-outline-color": ["match", ["get", "kind"], "landmark", "#b8964f", "#8f8371"], "fill-opacity": fadeIn() })),
    extrude("city-buildings-3d", kind("buildings"), "#e3dbcd"),
    extrude("city-structures-3d", structure3d, ["case", ["==", ["get", "material"], "glass"], "#c8e0e6", ["==", ["get", "material"], "energy"], "#a9b8f2", ["match", ["get", "kind"], "landmark", "#e8cf9f", "wall", "#cdc3b2", "bridge", "#cfbd9c", "#cfc6b6"]]),
    // the islands: no gradient (each ring of the underside would get its own, in stripes)
    extrude("city-float-3d", kind("float"), ["match", ["get", "part"], "road", "#ffffff", "under", "#9a8b7b", "#b3a99d"], { "fill-extrusion-vertical-gradient": false }),
  ];
  // classic and hex (with its grid on top): ink on paper, laid over the world (its rivers, roads and symbols,
  // the colour hexes) so the city's own drawing replaces it
  const hex = style === "hex";
  return [
    fill("city-underlay", kind("underlay"), { "fill-color": paper, "fill-antialias": false, "fill-opacity": fadeIn(["get", "o"]) }),
    fill("city-paper", ["==", ["get", "layer"], "fields"], { "fill-color": paper, "fill-opacity": 0 }),
    // the ground: its pattern, if it has one (stipple for sand and earth, hatching for rock)
    ...groundPattern.map(([k, [, pat]]) => fill(`city-ground-${k}`, ["any", ["all", kind("ground", k)], ["all", kind("underlay"), ["==", ["get", "g"], k]]],
      { "fill-pattern": pat, "fill-opacity": fadeIn(["case", ["==", ["get", "layer"], "underlay"], ["*", 0.6, ["get", "o"]], 0.6]) })),
    fill("city-mountain", relief, { "fill-pattern": "os-hatch", "fill-opacity": fadeIn(["match", ["get", "rank"], 2, 1, 1, 0.7, 0.45]) }),
    fill("city-beach", kind("beach"), { "fill-color": paper, "fill-opacity": fadeIn() }), // sand: stippled, as on old maps
    fill("city-beach-dots", kind("beach"), { "fill-pattern": "os-dots", "fill-opacity": fadeIn() }),
    fill("city-ice", kind("ice"), { "fill-color": paper, "fill-opacity": fadeIn(0.85) }),
    fill("city-forest", kind("forest"), { "fill-pattern": "os-tufts-a", "fill-opacity": fadeIn() }),
    fill("city-garden", kind("garden"), { "fill-pattern": "os-dots", "fill-opacity": fadeIn() }),
    fill("city-water", area("water"), { "fill-color": paper, "fill-antialias": false, "fill-opacity": fadeIn(["coalesce", ["get", "o"], 1]) }),
    fill("city-water-hatch", area("water"), { "fill-pattern": "os-hatch", "fill-antialias": false, "fill-opacity": fadeIn(["coalesce", ["get", "o"], 1]) }),
    line("city-water-edge", ["all", kind("water"), ["in", ["geometry-type"], ["literal", ["LineString", "MultiLineString"]]]], { "line-color": ink, "line-width": 1.2, "line-opacity": fadeIn() }),
    flat(fill("city-pillar", kind("mountain", "pillar"), { "fill-color": paper, "fill-opacity": fadeIn() })),
    flat(fill("city-pillar-hatch", kind("mountain", "pillar"), { "fill-pattern": "os-hatch", "fill-opacity": fadeIn(0.8) })),
    flat(line("city-pillar-edge", kind("mountain", "pillar"), { "line-color": ink, "line-width": 2, "line-opacity": fadeIn() })),
    deep(fill("city-pillar-shadow", kind("mountain", "pillar"), { "fill-pattern": "os-hatch", "fill-opacity": fadeIn(0.5) })),
    // streets as two ink lines: a black line with a paper core
    fill("city-squares", kind("structures", "square"), { "fill-color": paper, "fill-opacity": fadeIn() }),
    fill("city-squares-dots", kind("structures", "square"), { "fill-pattern": "os-dots", "fill-opacity": fadeIn(0.35) }),
    line("city-roads-casing", grounded, { "line-color": ink, "line-width": metres(1.3, 1.4), "line-opacity": fadeIn() }),
    line("city-roads", grounded, { "line-color": paper, "line-width": metres(1, 0.6), "line-opacity": fadeIn() }),
    flat(line("city-roads-casing-aloft", aloft, { "line-color": ink, "line-width": metres(1.3, 1.4), "line-opacity": fadeIn() })),
    flat(line("city-roads-aloft", aloft, { "line-color": paper, "line-width": metres(1, 0.6), "line-opacity": fadeIn() })),
    flat(fill("city-buildings", kind("buildings"), { "fill-color": ink, "fill-opacity": fadeIn() })),
    flat(fill("city-structures", structure2d, { "fill-color": ["match", ["get", "kind"], "landmark", "#6b2a1c", ink], "fill-opacity": fadeIn() })),
    // ink in 3D: dark grey blocks, the light shows their sides
    extrude("city-buildings-3d", kind("buildings"), "#3a3732"),
    extrude("city-structures-3d", structure3d, ["match", ["get", "kind"], "landmark", "#6b2a1c", "#3a3732"]),
    extrude("city-float-3d", kind("float"), ["match", ["get", "part"], "road", paper, "under", "#2e2b27", "#4a4640"], { "fill-extrusion-vertical-gradient": false }),
    ...(hex ? [line("city-hexgrid", kind("hexgrid"), { "line-color": ink, "line-width": 0.6,
      "line-opacity": fadeIn(["interpolate", ["linear"], ["get", "d"], 0.7, 0.35, 1, 0], CITY_IN + 1.5, 1) })] : []),
  ];
}

/** What a city's file doesn't carry, made when it loads: for classic and hex, the paper under the city (rings
    fading outwards, over the colour hexes of the world) and the grid of HEX_M hexes, fading at the edge too.
    Both in the circle of the city's bbox */
function extras({ map: { center: [lng, lat], bbox: [w, s, e, n], ground } }, features = []) {
  const mx = 111320 * Math.cos(lat * Math.PI / 180), my = 110574;
  const R = Math.min((e - w) * mx, (n - s) * my) / 2;
  const at = (x, y) => [lng + x / mx, lat - y / my];
  const ring = (r, k = 64) => Array.from({ length: k + 1 }, (_, i) => at(r * Math.cos(2 * Math.PI * i / k), r * Math.sin(2 * Math.PI * i / k)));
  const out = [];
  // paper: the full disc, then rings ever fainter out to the edge (no fill can fade by itself)
  const STEPS = 8;
  const g = ground ? { g: ground } : {};
  // the rings of the data (underlay.geojson: the same, without the sea), else drawn here
  const own = features.filter(f => f.properties.layer === "underlay");
  if (own.length) own.forEach(f => Object.assign(f.properties, g));
  else {
    out.push({ type: "Feature", properties: { layer: "underlay", o: 1, ...g }, geometry: { type: "Polygon", coordinates: [ring(R * 0.7)] } });
    for (let i = 0; i < STEPS; i++) {
      const r0 = R * (0.7 + 0.3 * i / STEPS), r1 = R * (0.7 + 0.3 * (i + 1) / STEPS);
      out.push({ type: "Feature", properties: { layer: "underlay", o: 1 - (i + 0.5) / STEPS, ...g }, geometry: { type: "Polygon", coordinates: [ring(r1), ring(r0).reverse()] } });
    }
  }
  // flat-topped hexes, HEX_M across the flats; d: distance of the centre from the city's, 0–1
  const d = HEX_M, sd = d / Math.sqrt(3);
  for (let i = -Math.ceil(R / (1.5 * sd)); i * 1.5 * sd <= R; i++) for (let j = -Math.ceil(R / d) - 1; j * d <= R; j++) {
    const x = i * 1.5 * sd, y = j * d + (Math.abs(i) % 2 ? d / 2 : 0), r = Math.hypot(x, y) / R;
    if (r > 1) continue;
    const hx = [0, 1, 2, 3, 4, 5, 0].map(k => at(x + sd * Math.cos(k * Math.PI / 3), y + sd * Math.sin(k * Math.PI / 3)));
    out.push({ type: "Feature", properties: { layer: "hexgrid", d: r }, geometry: { type: "LineString", coordinates: hx } });
  }
  // the night (atlas-daynight.js): a lamp at two houses out of five, one in seven lit within; the same ones
  // at every visit (a hash of the house's index)
  features.forEach((f, i) => {
    if (f.properties.layer !== "buildings") return;
    const k = (Math.imul(i + 1, 2654435761) >>> 0) / 2 ** 32;
    if (k > 0.4) return;
    if (k < 0.14) f.properties.lit = 1;
    const ring = f.geometry.type === "Polygon" ? f.geometry.coordinates[0] : f.geometry.coordinates[0][0];
    const n = ring.length - 1 || 1;
    const c = ring.slice(0, n).reduce((a, p) => [a[0] + p[0] / n, a[1] + p[1] / n], [0, 0]);
    out.push({ type: "Feature", properties: { layer: "lamp", w: 0.6 + (Math.imul(i + 1, 40503) >>> 0) % 100 / 250 }, geometry: { type: "Point", coordinates: c } });
  });
  return out;
}

/* ---------- 3D: heights and relief ---------- */

/** Structures with shape "pyramid" (Pendor's Palazzo di Vetro): an extrusion is a prism, so the pyramid is
    built of steps too thin to see, each a copy of the footprint shrunk towards its middle, standing on the one below.
    Its height: h if set by hand, else 0.55 × the side of the footprint. Returns the upper steps (step: k) */
const PYRAMID_STEPS = 90; // about 1 m each: thin enough to read as a smooth face
function pyramids({ map: { center: [, lat] } }, features) {
  const mx = 111320 * Math.cos(lat * Math.PI / 180), my = 110574, out = [];
  for (const f of features) {
    const p = f.properties;
    if (p.layer !== "structures" || p.shape !== "pyramid" || f.geometry.type !== "Polygon") continue;
    const ring = f.geometry.coordinates[0], pts = ring.slice(0, -1);
    const cx = pts.reduce((a, q) => a + q[0], 0) / pts.length, cy = pts.reduce((a, q) => a + q[1], 0) / pts.length;
    const side = Math.max(...pts.map((q, k) => { const r = pts[(k + 1) % pts.length]; return Math.hypot((r[0] - q[0]) * mx, (r[1] - q[1]) * my); }));
    const H = p.h ?? Math.round(side * 0.55);
    Object.assign(p, { b: 0, h: H / PYRAMID_STEPS });
    for (let k = 1; k < PYRAMID_STEPS; k++) {
      const t = 1 - k / PYRAMID_STEPS;
      out.push({ type: "Feature", properties: { ...p, step: k, b: H * k / PYRAMID_STEPS, h: H * (k + 1) / PYRAMID_STEPS },
        geometry: { type: "Polygon", coordinates: [ring.map(([x, y]) => [cx + (x - cx) * t, cy + (y - cy) * t])] } });
    }
  }
  return out;
}

/** Floating islands (pillars: Daxxos, pieces of ground held up by magic over geysers and acid pools): no column
    of terrain under them but a slab of ground at their height (h) over a rocky underside that tapers down to a
    ragged point, built of shrinking rings as the pyramids are. What stands on them is lifted on top: the houses,
    and the streets as thin slabs (the lines, aloft, stay for the flat map). The bridges hang at the height of
    their ends, ramping down where one lands on the ground. Returns the new pieces (layer "float") */
const inRing = ([x, y], ring) => {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
const FLOAT_SLAB = 6, FLOAT_STEPS = 24;
function floating({ map: { center: [, lat] } }, features) {
  const mx = 111320 * Math.cos(lat * Math.PI / 180), my = 110574, out = [];
  const isles = features.filter(f => f.properties.layer === "mountain" && f.properties.kind === "pillar" && f.geometry.type === "Polygon")
    .map(f => ({ ring: f.geometry.coordinates[0], top: f.properties.h ?? 70 }));
  if (!isles.length) return out;
  const piece = (props, ring) => ({ type: "Feature", properties: { layer: "float", ...props }, geometry: { type: "Polygon", coordinates: [ring] } });
  const mid = ring => { const p = ring.slice(0, -1); return [p.reduce((a, q) => a + q[0], 0) / p.length, p.reduce((a, q) => a + q[1], 0) / p.length]; };
  // the island at a point, or one whose edge is within 12 m (the bridges end at the cliff)
  const isleAt = pt => isles.find(i => inRing(pt, i.ring)) ?? isles.find(i => i.ring.some(q => Math.hypot((q[0] - pt[0]) * mx, (q[1] - pt[1]) * my) < 12));
  isles.forEach(({ ring, top }, n) => {
    const [cx, cy] = mid(ring);
    let a = 0;
    for (let k = 0; k < ring.length - 1; k++) a += (ring[k][0] * ring[k + 1][1] - ring[k + 1][0] * ring[k][1]) * mx * my / 2;
    const depth = Math.min(Math.sqrt(Math.abs(a)) * 0.5, top - 10), base = top - FLOAT_SLAB;
    out.push(piece({ part: "rock", b: base, h: top }, ring));
    for (let k = 0; k < FLOAT_STEPS; k++) {
      // the underside: rings narrowing faster near the bottom, each edge point pulled in by its own little amount (ragged)
      const t = (1 - (k + 1) / FLOAT_STEPS) ** 0.75;
      const r = ring.map(([x, y], i) => {
        const j = 1 - 0.12 * (((i * 7919 + n * 104729 + k * 31) % 97) / 97) * (k / FLOAT_STEPS);
        return [cx + (x - cx) * t * j, cy + (y - cy) * t * j];
      });
      r[r.length - 1] = r[0];
      out.push(piece({ part: "under", step: k, b: base - depth * (k + 1) / FLOAT_STEPS, h: base - depth * k / FLOAT_STEPS }, r));
    }
  });
  for (const f of features) {
    const p = f.properties, g = f.geometry;
    if (p.layer === "buildings" && g.type === "Polygon") {
      const i = isles.find(i => inRing(mid(g.coordinates[0]), i.ring));
      if (i) { p.b = i.top; p.h = i.top + p.h; }
    } else if (p.layer === "roads" && g.type === "LineString") {
      const on = g.coordinates.map(q => isles.find(i => inRing(q, i.ring)));
      if (on.filter(Boolean).length * 2 < on.length) continue;
      p.aloft = true;
      const hw = (p.w ?? 4) / 2;
      for (let k = 0; k < g.coordinates.length - 1; k++) {
        const i = on[k] ?? on[k + 1];
        if (!i) continue;
        const [x0, y0] = g.coordinates[k], [x1, y1] = g.coordinates[k + 1];
        const dx = (x1 - x0) * mx, dy = (y1 - y0) * my, len = Math.hypot(dx, dy) || 1;
        const ox = (-dy / len) * hw / mx, oy = (dx / len) * hw / my, ex = (dx / len) * hw / mx, ey = (dy / len) * hw / my;
        out.push(piece({ part: "road", b: i.top, h: i.top + 0.3 },
          [[x0 - ex + ox, y0 - ey + oy], [x1 + ex + ox, y1 + ey + oy], [x1 + ex - ox, y1 + ey - oy], [x0 - ex - ox, y0 - ey - oy], [x0 - ex + ox, y0 - ey + oy]]));
      }
    } else if (p.layer === "structures" && p.kind === "bridge" && p.step == null && g.type === "Polygon") {
      // its long axis: the two corners furthest apart; its width: area / length
      const pts = g.coordinates[0].slice(0, -1);
      let A = pts[0], B = pts[1], best = 0;
      for (const q of pts) for (const r of pts) { const d = Math.hypot((q[0] - r[0]) * mx, (q[1] - r[1]) * my); if (d > best) { best = d; A = q; B = r; } }
      const hA = isleAt(A)?.top ?? 0, hB = isleAt(B)?.top ?? 0;
      if (!hA && !hB) continue;
      let ar = 0;
      for (let k = 0; k < pts.length; k++) { const q = pts[k], r = pts[(k + 1) % pts.length]; ar += (q[0] * r[1] - r[0] * q[1]) * mx * my / 2; }
      const hw = Math.max(1.5, Math.abs(ar) / best / 2), ux = (B[0] - A[0]) * mx / best, uy = (B[1] - A[1]) * my / best;
      const ox = -uy * hw / mx, oy = ux * hw / my, N = hA === hB ? 1 : 24;
      for (let k = 0; k < N; k++) {
        const s0 = k / N, s1 = (k + 1) / N, at = s => [A[0] + (B[0] - A[0]) * s, A[1] + (B[1] - A[1]) * s];
        const [x0, y0] = at(s0), [x1, y1] = at(s1), z = hA + (hB - hA) * (k + 0.5) / N;
        features.push({ type: "Feature", properties: { ...p, step: k + 1, b: Math.max(0, z - 1.5), h: z + 0.5 },
          geometry: { type: "Polygon", coordinates: [[[x0 + ox, y0 + oy], [x1 + ox, y1 + oy], [x1 - ox, y1 - oy], [x0 - ox, y0 - oy], [x0 + ox, y0 + oy]]] } });
      }
      Object.assign(p, { b: 0, h: 0, flat: true }); // the flat map keeps the drawn one; in 3D the pieces above
    }
  }
  return out;
}

/** The height of each building and structure (h, metres): from its footprint, a little different from its
    neighbours; an h already in the data (set by hand) wins. Landmarks stand out, walls are walls */
function heights({ map: { center: [, lat] } }, features) {
  const mx = 111320 * Math.cos(lat * Math.PI / 180), my = 110574;
  const area = ring => Math.abs(ring.reduce((a, p, k) => { const q = ring[(k + 1) % ring.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0)) * mx * my / 2;
  features.forEach((f, i) => {
    const p = f.properties, r = ((i * 9301 + 49297) % 233280) / 233280;
    if (p.h != null || (p.layer !== "buildings" && p.layer !== "structures")) return;
    const g = f.geometry, ring = g.type === "Polygon" ? g.coordinates[0] : g.type === "MultiPolygon" ? g.coordinates[0][0] : null;
    if (!ring) return;
    if (p.layer === "buildings") p.h = Math.round(Math.min(15, Math.max(5, 4 + Math.sqrt(area(ring)) * 0.55)) * (0.85 + 0.3 * r) * 10) / 10;
    else p.h = { landmark: 20 + 8 * r, wall: 7, bridge: 2, port: 1.2, square: 0.3 }[p.kind] ?? 6;
  });
}

/** Bridges between heights (the pillars of Daxxos) hang at the height of their ends: b, the base of the
    extrusion above the ground under it (an extrusion stands on the terrain at its middle) */
/** The water as drawn. The sea and the rivers run on past the edge of the map: over its outer stretch they fade
    into the world's water in bands of opacity o (waterfade.geojson, made by tools/vector/psd/fade.py: no fill
    can fade by itself), drawn in place of those water features. The shores are lines of their own (the band
    cuts and the edge of the map have none): those of waterfade, and the outlines of the rest (the ponds) */
function waterFade({ map: { bbox: [w, s, e, n] } }, features) {
  const fade = features.filter(f => f.properties.layer === "waterfade");
  const fx = (e - w) * 0.18, fy = (n - s) * 0.18; // as fade.py
  const out = [];
  for (const f of features) {
    const p = f.properties, gm = f.geometry;
    if (p.layer === "waterfade") { out.push({ ...f, properties: { ...p, layer: "water" } }); continue; }
    if (p.layer !== "water" || (gm.type !== "Polygon" && gm.type !== "MultiPolygon")) { out.push(f); continue; }
    const polys = gm.type === "Polygon" ? [gm.coordinates] : gm.coordinates;
    const xs = polys.flatMap(q => q[0].map(c => c[0])), ys = polys.flatMap(q => q[0].map(c => c[1]));
    const pond = Math.min(...xs) > w + fx && Math.max(...xs) < e - fx && Math.min(...ys) > s + fy && Math.max(...ys) < n - fy;
    if (fade.length && !pond) continue; // waterfade has it
    out.push(f, { type: "Feature", properties: { ...p }, geometry: { type: "MultiLineString", coordinates: polys.flat() } });
  }
  return out;
}

function bridges(features) {
  for (const f of features) {
    const p = f.properties;
    if (p.layer !== "structures" || p.kind !== "bridge" || p.b != null) continue;
    const ring = f.geometry.type === "Polygon" ? f.geometry.coordinates[0] : f.geometry.coordinates[0][0];
    const hs = ring.map(([x, y]) => demAt(x, y)), top = Math.max(...hs);
    const mid = demAt(ring.reduce((a, q) => a + q[0], 0) / ring.length, ring.reduce((a, q) => a + q[1], 0) / ring.length);
    if (top - mid < 5) continue;
    p.b = top - mid - 1.5;
    p.h = p.b + 2;
  }
}

/** The relief of a city, from its mountain areas (low, mid, high: 25, 60, 110 m) blurred into slopes: a grid
    of heights over its bbox, for the terrain of the 3D view */
const DEM_N = 384;
function cityDem(c, features) {
  const [w, s, e, n] = c.map.bbox, lat = c.map.center[1];
  const blur = 45 / (((e - w) * 111320 * Math.cos(lat * Math.PI / 180)) / DEM_N); // 45 m of slope, in grid px
  const px = ([x, y]) => [((x - w) / (e - w)) * DEM_N, ((n - y) / (n - s)) * DEM_N];
  const h = new Float32Array(DEM_N * DEM_N);
  for (const [rank, m] of [[0, 25], [1, 60], [2, 110]]) {
    const cv = document.createElement("canvas");
    cv.width = cv.height = DEM_N;
    const g = cv.getContext("2d", { willReadFrequently: true });
    g.filter = `blur(${blur}px)`;
    g.fillStyle = "#fff";
    g.beginPath();
    for (const f of features) {
      if (f.properties.layer !== "mountain" || f.properties.kind === "pillar" || (f.properties.rank ?? 0) !== rank) continue;
      const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
      for (const poly of polys) for (const ring of poly) ring.forEach((pt, k) => g[k ? "lineTo" : "moveTo"](...px(pt)));
    }
    g.fill("evenodd");
    const a = g.getImageData(0, 0, DEM_N, DEM_N).data;
    for (let k = 0; k < h.length; k++) h[k] = Math.max(h[k], (a[k * 4 + 3] / 255) * m);
  }
  // the coast is at sea level, as the paintings show it (beaches, quays): the relief goes down to 0 at the
  // water's edge and on the beaches, and rises inland over some 60 m, whatever rocky brush the PSD has there
  const cv = document.createElement("canvas");
  cv.width = cv.height = DEM_N;
  const g = cv.getContext("2d", { willReadFrequently: true });
  g.filter = `blur(${blur * 0.9}px)`;
  g.fillStyle = "#fff";
  g.beginPath();
  for (const f of features) {
    if (f.properties.layer !== "water" && f.properties.layer !== "beach") continue; // beaches are flat too
    const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const poly of polys) for (const ring of poly) ring.forEach((pt, k) => g[k ? "lineTo" : "moveTo"](...px(pt)));
  }
  g.fill("evenodd");
  const wet = g.getImageData(0, 0, DEM_N, DEM_N).data;
  for (let k = 0; k < h.length; k++) h[k] *= Math.min(1, Math.max(0, 1 - 2.2 * (wet[k * 4 + 3] / 255)));
  // the floating islands (pillar) are no terrain: floating() builds them over it
  return { bbox: c.map.bbox, h };
}
// the heights of the loaded cities as terrain tiles (Terrarium PNGs), made in the page: citydem://z/x/y
const dems = new Map(); // city id → { bbox, h }
function demAt(lng, lat) {
  for (const { bbox: [w, s, e, n], h } of dems.values()) {
    if (lng < w || lng > e || lat < s || lat > n) continue;
    const x = Math.min(DEM_N - 1.001, ((lng - w) / (e - w)) * DEM_N - 0.5), y = Math.min(DEM_N - 1.001, ((n - lat) / (n - s)) * DEM_N - 0.5);
    const x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y)), fx = Math.max(0, x - x0), fy = Math.max(0, y - y0);
    const at = (i, j) => h[j * DEM_N + i];
    return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
  }
  return 0;
}
let demProtocol = false;
function addDemProtocol(ml) {
  if (demProtocol) return;
  demProtocol = true;
  const T = 256;
  const png = async cv => (await new Promise(r => cv.toBlob(r, "image/png"))).arrayBuffer();
  const tile = () => { const cv = document.createElement("canvas"); cv.width = cv.height = T; return cv; };
  // most tiles are away from the cities: one flat tile (height 0), made once
  let flat = null;
  const flatTile = async () => {
    if (!flat) { const cv = tile(), g = cv.getContext("2d"); g.fillStyle = "rgb(128,0,0)"; g.fillRect(0, 0, T, T); flat = await png(cv); }
    return flat.slice(0);
  };
  const lngOf = (x, Z) => (x / Z) * 360 - 180, latOf = (y, Z) => Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / Z))) * 180 / Math.PI;
  ml.addProtocol("citydem", async ({ url }) => {
    const [z, x, y] = url.replace("citydem://", "").split(/[/?]/).map(Number), Z = 2 ** z;
    const [w, n, e, s] = [lngOf(x, Z), latOf(y, Z), lngOf(x + 1, Z), latOf(y + 1, Z)];
    if (![...dems.values()].some(({ bbox: [bw, bs, be, bn] }) => be > w && bw < e && bn > s && bs < n)) return { data: await flatTile() };
    const cv = tile(), g = cv.getContext("2d"), img = g.createImageData(T, T), d = img.data;
    const lngs = Array.from({ length: T }, (_, i) => lngOf(x + (i + 0.5) / T, Z));
    for (let j = 0; j < T; j++) {
      const lat = latOf(y + (j + 0.5) / T, Z);
      for (let i = 0; i < T; i++) {
        const v = demAt(lngs[i], lat) + 32768, k = (j * T + i) * 4;
        d[k] = v >> 8; d[k + 1] = v & 255; d[k + 2] = Math.floor((v % 1) * 256); d[k + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    return { data: await png(cv) };
  });
}

/** Lazy loading: fetches the cities in view at city zoom into the "cities" source, lets the view go deeper
    over a city. cities: places with map.bbox and map.data */
export function cityLoader(map, cities, { base = "", worldMax, onChange, on3d, ml, year = null } = {}) {
  const loaded = new Map(); // id → features
  const pending = new Map();
  // the year shown (src/history.yml): what was built later (properties.from) is not on the map
  // standing in the year: built (from), not destroyed (to), or built anew (again)
  const built = f => {
    if (year == null) return true;
    const { from, to, again } = f.properties;
    return (from == null || from <= year) && (to == null || year < to || (again != null && year >= again));
  };
  const inBox = ([w, s, e, n], b, pad = 0) => !(e < b.getWest() - pad || w > b.getEast() + pad || n < b.getSouth() - pad || s > b.getNorth() + pad);
  const mPerPx16 = lat => (40075016.686 * Math.cos(lat * Math.PI / 180)) / (512 * 2 ** 16);
  function publish() {
    // a city not founded yet in the year shown has no map (its own model of growth aside: Dunmere's buildings carry their years)
    // (a city with stages of its own shows them: the camps before it)
    const founded = id => year == null || loaded.get(id).some(f => f.properties.from != null) || !(cities.find(c => c.id === id)?.from > year);
    map.getSource("cities")?.setData({ type: "FeatureCollection", features: [...loaded].filter(([id]) => founded(id)).flatMap(([, fs]) => fs).filter(built) });
    syncPaintings();
    onChange?.([...loaded.keys()]);
  }
  // Legacy: the painting of each loaded city (place.map.img, the site's image of the whole PSD canvas, so its
  // bbox) as an image source over the world's painting
  let painted = false;
  const pid = id => `city-painting-${id}`;
  function syncPaintings() {
    for (const c of cities) {
      const id = pid(c.id), want = painted && loaded.has(c.id) && c.map.img && !(year != null && c.from > year); // the painting is of today
      if (!want && map.getLayer(id)) { map.removeLayer(id); map.removeSource(id); }
      if (!want || map.getLayer(id)) continue;
      const [w, s, e, n] = c.map.bbox;
      map.addSource(id, { type: "image", url: `${base}${c.map.img}`, coordinates: [[w, n], [e, n], [e, s], [w, s]] });
      const before = map.getStyle().layers.find(l => l.id.startsWith("atlas-"))?.id;
      map.addLayer({ id, type: "raster", source: id, metadata: { mlZoom: true }, minzoom: CITY_IN - 0.5,
        paint: { "raster-opacity": fadeIn(), "raster-fade-duration": 0 } }, before);
    }
  }
  /** Shows the paintings (Legacy) or not: after every change of style */
  function paintings(on) {
    painted = false; syncPaintings(); // added again: over the layers of the new style
    painted = on; syncPaintings();
    apply3d(); // the new style's layers, flat or 3D as the view is
  }

  /* The 3D view: extruded buildings on the relief of the cities (terrain from citydem://); back to flat at
     world zooms */
  let three = false, shown = false, demVersion = 0;
  // shown: the 3D layers are on the map (they stay while the buildings sink back, after three is off)
  function apply3d() {
    for (const l of map.getStyle().layers) {
      const m = l.metadata ?? {};
      if (m.city3d || m.city2d) map.setLayoutProperty(l.id, "visibility", !!m.city3d === shown ? "visible" : "none");
    }
    grow(rise);
  }
  /* The buildings and the relief rise from the ground as the camera tilts (and sink back before the view is
     flat again), as on street maps: their heights and the relief's exaggeration times rise, 0 → 1 */
  let rise = 0, rising = 0;
  const EXTRUDED = ["city-buildings-3d", "city-structures-3d", "city-float-3d"];
  function grow(f) {
    rise = f;
    for (const id of EXTRUDED) if (map.getLayer(id)) {
      map.setPaintProperty(id, "fill-extrusion-height", ["*", ["get", "h"], f]);
      map.setPaintProperty(id, "fill-extrusion-base", ["*", ["coalesce", ["get", "b"], 0], f]);
    }
    if (map.getSource("city-dem") && shown) map.setTerrain({ source: "city-dem", exaggeration: Math.max(f, 0.001) });
  }
  function animate(to, ms, done) {
    const from = rise, t0 = performance.now(), run = ++rising;
    let last = 0;
    const step = t => {
      if (run !== rising) return; // another change of view took over
      const k = Math.min(1, (t - t0) / ms), e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2; // ease in-out
      // a new height is a new evaluation of every building: ~20 a second is smooth enough
      if (t - last > 45 || k === 1) { last = t; grow(from + (to - from) * e); }
      k < 1 ? requestAnimationFrame(step) : done?.();
    };
    requestAnimationFrame(step);
  }
  function refreshDem() {
    map.getSource("city-dem")?.setTiles([`citydem://{z}/{x}/{y}?v=${++demVersion}`]);
  }
  function set3d(on) {
    if (on === three) return;
    three = on;
    if (on) {
      addDemProtocol(ml);
      if (!map.getSource("city-dem")) map.addSource("city-dem", { type: "raster-dem", tiles: [`citydem://{z}/{x}/{y}?v=${demVersion}`], tileSize: 256, encoding: "terrarium", maxzoom: 14 }); // the slopes are 45 m blurs: z14 (6 m/px) is plenty
      shown = true;
      apply3d(); // at the height they are (0 from flat), then up with the camera
      animate(1, 1200);
    } else {
      // down first, then the flat buildings and no relief
      animate(0, 600, () => { shown = false; apply3d(); map.setTerrain(null); });
    }
    on3d?.(on);
  }
  async function fetchCity(c) {
    if (loaded.has(c.id) || pending.has(c.id)) return;
    const job = fetch(`${base}${c.map.data}`).then(r => r.json()).then(fc => {
      const k = 1 / mPerPx16(c.map.center[1]);
      for (const f of fc.features) if (f.properties.w) f.properties.px16 = f.properties.w * k;
      fc.features.push(...pyramids(c, fc.features));
      heights(c, fc.features);
      fc.features.push(...floating(c, fc.features));
      dems.set(c.id, cityDem(c, fc.features));
      bridges(fc.features);
      loaded.set(c.id, [...extras(c, fc.features), ...waterFade(c, fc.features)]);
      if (three) refreshDem();
      publish();
    }).catch(() => {}).finally(() => pending.delete(c.id));
    pending.set(c.id, job);
    return job;
  }
  function update() {
    const z = map.getZoom(), b = map.getBounds(), { lng, lat } = map.getCenter();
    if (three && z < CITY_IN - 0.5) set3d(false); // back at the world: flat again
    // deeper than the world only over a city (about 3 km around it); once deep, panning away keeps the zoom
    // (below the surface too: the city under the veil, as the world, with the places that go down)
    const near = cities.some(c => inBox(c.map.bbox, { getWest: () => lng, getEast: () => lng, getSouth: () => lat, getNorth: () => lat }, 0.03));
    if (near) map.setMaxZoom(CITY_MAX);
    else if (z <= worldMax + 0.01) map.setMaxZoom(worldMax);
    if (z >= CITY_LOAD) for (const c of cities) if (inBox(c.map.bbox, b, 0.01)) fetchCity(c);
    // drop the far ones: all of them back at world zooms, else those out of view beyond the KEEP last ones
    const out = [...loaded.keys()].filter(id => z < CITY_LOAD - 2 || !inBox(cities.find(c => c.id === id).map.bbox, b, 0.2));
    const drop = z < CITY_LOAD - 2 ? out : out.slice(0, Math.max(0, loaded.size - KEEP));
    if (drop.length) { for (const id of drop) { loaded.delete(id); dems.delete(id); } publish(); }
  }
  map.on("moveend", update);
  /** A city's layers as edited (map editor): bundled as data/cities/<id>.json would be, shown at once */
  function replace(id, features) {
    const c = cities.find(c => c.id === id);
    if (!c || !loaded.has(id)) return;
    const k = 1 / mPerPx16(c.map.center[1]);
    for (const f of features) if (f.properties.w) f.properties.px16 = f.properties.w * k;
    features.push(...pyramids(c, features));
    heights(c, features);
    features.push(...floating(c, features));
    dems.set(id, cityDem(c, features));
    if (three) refreshDem();
    loaded.set(id, [...extras(c, features), ...waterFade(c, features)]);
    publish();
  }
  function setYear(y) {
    year = y;
    if (loaded.size) publish();
    else syncPaintings();
  }
  return { update, fetchCity, loaded: () => [...loaded.keys()], publish, paintings, replace, set3d, setYear, get three() { return three; } };
}
