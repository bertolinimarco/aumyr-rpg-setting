/* Aumyr Atlas map: MapLibre GL over the vector data of the world map (maps/vector, made by
   tools/vector/*.py from the PSDs of the painted map), in four styles over the same data:
     moderno    land cover in warm colours, terrain on demand (relief, contours, summits in metres)
     classic    black ink on white, like the wilderness maps of the early RPGs, hexes on demand
     hex        colour hexes, one terrain per hex, like the hexcrawl maps of the 80s
     legacy     the painted map of the first atlas (maps/aumyr/aumyr.webp, as tiles: tools/vector/painted.py)
   Names are HTML labels (no glyphs needed), decluttered by importance.

   createMap(maplibregl, element, { data, base, style, relief, hex, options }) → api
     data     the generated data of one language (places, config, lang)
     base     URL of the atlas for its assets ("" on atlas.aumyr.world itself)
   Coordinates: the painted map lies on the planet Aumyr as a Mercator map (maps/source/frame.json, see
   tools/vector/frame.py): painting pixels ↔ lng/lat by ll / toPx; atlas places are [y, x] painting pixels
   with y from the bottom (fromAtlas / toAtlas).
   Zooms: the styles are written in "painting zooms", the zooms of the first flat atlas (20° wide, K below):
   shiftZoom() turns their stops into MapLibre zooms when a layer is added; pz() is the painting zoom now. */
import { cityLayers, cityLoader, CITY_IN, CITY_MAX } from "./atlas-city.js";

export const W = 4800, H = 3200, K = 20 / W;
const frame = { lng0: 0, midLat: 45, radPerPx: 0.0002226951718 }; // as maps/source/frame.json (setFrame)
let MY0, ZS;
/** The frame of the painting (config.frame, from maps/source/frame.json) */
export function setFrame(f) {
  Object.assign(frame, f ?? {});
  MY0 = Math.log(Math.tan(Math.PI / 4 + frame.midLat * Math.PI / 360));
  ZS = Math.log2(frame.radPerPx / (K * Math.PI / 180));
}
setFrame();
const DEG = 180 / Math.PI;
/** Painting pixel (y from the top) → [lng, lat] */
export const ll = (x, y) => [frame.lng0 + (x - W / 2) * frame.radPerPx * DEG, Math.atan(Math.sinh(MY0 + (H / 2 - y) * frame.radPerPx)) * DEG];
/** [lng, lat] → painting pixel [x, y] (y from the top) */
export const toPx = ([lng, lat]) => [(lng - frame.lng0) / DEG / frame.radPerPx + W / 2,
  H / 2 - (Math.log(Math.tan(Math.PI / 4 + lat / DEG / 2)) - MY0) / frame.radPerPx];
export const fromAtlas = ([y, x]) => ll(x, H - y);
export const toAtlas = ({ lng, lat }) => { const [x, y] = toPx([lng, lat]); return [Math.round(H - y), Math.round(x)]; };
/** Painting zoom → MapLibre zoom, and back */
export const Z = z => z - ZS;
export const pz = map => map.getZoom() + ZS;
/** Screen px per painting px at a painting zoom */
export const screenPx = z => K * 512 / 360 * 2 ** z;
/** Great-circle distance in km (the planet has the Earth's radius, as MapLibre and GIS tools) */
export function km([l1, p1], [l2, p2]) {
  const r = Math.PI / 180, h = Math.sin((p2 - p1) * r / 2) ** 2 + Math.cos(p1 * r) * Math.cos(p2 * r) * Math.sin((l2 - l1) * r / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(h));
}
/** A style layer written in painting zooms → MapLibre zooms (minzoom, maxzoom, zoom stops of
    interpolate and step expressions) */
export function shiftZoom(layer) {
  const isZoom = e => Array.isArray(e) && e.length === 1 && e[0] === "zoom";
  const walk = e => {
    if (!Array.isArray(e)) return e;
    if (typeof e[0] === "string" && e[0].startsWith("interpolate") && isZoom(e[2]))
      return e.map((v, i) => (i > 2 ? (i % 2 ? Z(v) : walk(v)) : v));
    if (e[0] === "step" && isZoom(e[1])) return e.map((v, i) => (i > 2 ? (i % 2 ? Z(v) : walk(v)) : i === 2 ? walk(v) : v));
    return e.map(walk);
  };
  const out = { ...layer };
  if (out.minzoom != null) out.minzoom = Math.max(0, Z(out.minzoom));
  if (out.maxzoom != null) out.maxzoom = out.maxzoom >= 24 ? 24 : Z(out.maxzoom);
  for (const k of ["paint", "layout"]) if (out[k]) out[k] = Object.fromEntries(Object.entries(out[k]).map(([p, v]) => [p, walk(v)]));
  return out;
}
/** Painting zoom of the first atlas (Leaflet CRS.Simple, 1 unit = 2^z px) */
export const LEAFLET_ZOOM = 7.4;
export const STYLE_NAMES = ["moderno", "classic", "hex", "legacy"];
// The names of the first atlas (shared links, saved views, map-style in the site widgets)
export const STYLE_ALIASES = { oldschool: "classic", mystara: "hex" };
export const DEFAULT_STYLE = "moderno";
/* The globe: the planet when zoomed out, flat from a region's distance (MapLibre's own "globe" stays round
   until a city's zoom: a tilted view of a region looked down from space, with no sky over its horizon) */
const GLOBE = ["interpolate", ["linear"], ["zoom"], 5, "vertical-perspective", 6.5, "mercator"];
const ERA_FILE = ["antica", "oggi"];
// the eras of the vector map differ from today only around Perdol (tools/vector/build.py ERA_BOX, painting px):
// their tiles cover that box and are drawn over today's in the years before the Frattura
const ERA_BOX = [3840, 2185, 4173, 2760];
const RELIEF_ON = 0.95, RELIEF_OFF = 0.5;
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/* ---------- Symbols drawn on canvas: black ink (classic), and a light set for the modern style ---------- */
function icon(w, h, draw, r = 2) {
  const c = document.createElement("canvas");
  c.width = w * r;
  c.height = h * r;
  const g = c.getContext("2d");
  g.scale(r, r);
  g.lineJoin = g.lineCap = "round";
  draw(g);
  return { image: g.getImageData(0, 0, c.width, c.height), pixelRatio: r };
}
const PAPER = "#fdfcf7", INK = "#1b1a17";
const CL = { ink: INK, lit: PAPER, shade: PAPER, hatch: "rgba(27,26,23,.85)" };
const LIGHT = { ink: "#6f8f5a", leaf: "#a9cc8c", leaf2: "#93bd74" };
const tree = p => icon(16, 20, g => {
  g.beginPath(); g.moveTo(8, 12); g.lineTo(8, 18); g.strokeStyle = p.ink; g.lineWidth = 1.4; g.stroke();
  g.beginPath(); g.arc(8, 8, 6, 0, Math.PI * 2); g.fillStyle = p.leaf; g.fill();
  g.beginPath(); g.arc(9.5, 9.5, 4.2, 0, Math.PI * 2); g.fillStyle = p.leaf2; g.fill();
  g.beginPath(); g.arc(8, 8, 6, 0, Math.PI * 2); g.strokeStyle = p.ink; g.lineWidth = 1.2; g.stroke();
});
// Classic trees: a round "cloud" tree and a fir, outlined in ink, white inside
const cloudTree = () => icon(18, 22, g => {
  g.beginPath(); g.moveTo(9, 13); g.lineTo(9, 20.5); g.strokeStyle = INK; g.lineWidth = 1.3; g.stroke();
  const lobes = [[9, 8.5, 5.2], [5.2, 10, 3.4], [12.8, 10, 3.4], [6.5, 5.5, 3.2], [11.5, 5.5, 3.2], [9, 4, 3]];
  for (const [x, y, r] of lobes) { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.strokeStyle = INK; g.lineWidth = 2.4; g.stroke(); }
  for (const [x, y, r] of lobes) { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = PAPER; g.fill(); }
  g.strokeStyle = INK; g.lineWidth = 0.7;
  for (const [x, y] of [[11.5, 9], [13, 7.5], [10.5, 11.5]]) { g.beginPath(); g.moveTo(x, y); g.lineTo(x + 1.6, y + 1.2); g.stroke(); }
}, 3);
const fir = () => icon(16, 22, g => {
  g.beginPath(); g.moveTo(8, 17); g.lineTo(8, 21); g.strokeStyle = INK; g.lineWidth = 1.3; g.stroke();
  for (const [top, base, half] of [[1.5, 8, 3.6], [5, 12.5, 5], [8.5, 17.5, 6.5]]) {
    g.beginPath(); g.moveTo(8, top); g.lineTo(8 + half, base); g.lineTo(8 - half, base); g.closePath();
    g.fillStyle = PAPER; g.fill(); g.strokeStyle = INK; g.lineWidth = 1.1; g.stroke();
  }
  g.lineWidth = 0.6;
  for (const y of [7, 11, 15.5]) { g.beginPath(); g.moveTo(9, y - 1.5); g.lineTo(11, y); g.stroke(); }
}, 3);
const dune = p => icon(24, 10, g => {
  g.beginPath(); g.moveTo(2, 8); g.quadraticCurveTo(9, 1, 14, 3); g.quadraticCurveTo(18, 5, 22, 8);
  g.strokeStyle = p.ink; g.lineWidth = 1.1; g.stroke();
  g.beginPath(); g.moveTo(14, 3); g.quadraticCurveTo(13, 6, 10, 8); g.lineWidth = 0.7; g.stroke();
});
// A lava chimney (the vents of the Fauci di Orne, the Dorso di Fiamma...), as old maps draw a volcano: a cone with
// a glowing mouth, a tongue of lava down its side and curls of smoke rising
const vent = ({ ink, fill, lava }) => icon(22, 24, g => {
  g.strokeStyle = ink;
  g.lineWidth = 1;
  g.beginPath(); g.moveTo(10.5, 11); g.bezierCurveTo(7.5, 8.5, 13.5, 6, 10.5, 2.5); g.stroke();
  g.lineWidth = 0.8;
  g.beginPath(); g.moveTo(13, 11); g.bezierCurveTo(15.5, 8.5, 12, 7, 15, 4); g.stroke();
  g.beginPath(); g.moveTo(2, 22.5); g.lineTo(7.5, 13); g.lineTo(14.5, 13); g.lineTo(20, 22.5); g.closePath();
  g.fillStyle = fill; g.fill(); g.lineWidth = 1.2; g.stroke();
  g.beginPath(); g.moveTo(12, 14); g.quadraticCurveTo(14, 17.5, 12.8, 22); g.strokeStyle = lava; g.lineWidth = 1.7; g.stroke();
  g.beginPath(); g.ellipse(11, 13, 3.7, 1.4, 0, 0, Math.PI * 2); g.fillStyle = lava; g.fill(); g.strokeStyle = ink; g.lineWidth = 1; g.stroke();
}, 3);
// Marsh, as on the 80s RPG maps: broken strokes of standing water with tufts of reeds rising from them
const marsh = () => icon(24, 12, g => {
  g.strokeStyle = INK;
  g.lineWidth = 1;
  for (const [y, segs] of [[11, [[2, 9], [11, 22]]], [8, [[5, 13], [15, 19]]]]) for (const [a, b] of segs) { g.beginPath(); g.moveTo(a, y); g.lineTo(b, y); g.stroke(); }
  g.lineWidth = 0.9;
  for (const [x, h] of [[8, 6], [10.5, 7.5], [13, 6.2], [16.5, 4.5]]) {
    g.beginPath(); g.moveTo(x, 8); g.lineTo(x + (x - 11) * 0.18, 8 - h); g.stroke();
  }
}, 3);
// A rounded hill seen from the side, lit from the left (illustrated hills come in dense clusters)
const bump = (b = { shade: "#c8a35e", lit: "#ecd59e", hatch: "rgba(90,62,30,.7)", ink: "#6b4c26" }) => icon(24, 14, g => {
  const path = () => { g.beginPath(); g.moveTo(1.5, 12.5); g.bezierCurveTo(4, 1, 19, 1, 22.5, 12.5); };
  path(); g.fillStyle = b.shade; g.fill();
  g.save(); path(); g.clip(); g.beginPath(); g.ellipse(9, 9, 8, 9, -0.3, 0, Math.PI * 2); g.fillStyle = b.lit; g.fill(); g.restore();
  g.strokeStyle = b.hatch; g.lineWidth = 0.7;
  for (const x of [15, 17.5, 20]) { g.beginPath(); g.moveTo(x, 6 + (x - 15) * 0.6); g.lineTo(x - 1, 12); g.stroke(); }
  path(); g.strokeStyle = b.ink; g.lineWidth = 1.2; g.stroke();
}, 3);
// One peak of a mountain range: jagged ridges, lit face on the left, hatched shadow face on the right,
// feet fading out (the peaks in front cover them). Nine shapes (v): three heights (v / 3: low and broad
// foothills, middle peaks, tall sharp summits, picked by tools/relief.py) with three outlines each.
const crag = (p, v, snow) => icon(44, 40, g => {
  const rnd = seeded(v * 7 + 3), base = 38, tall = Math.floor(v / 3);
  const ax = 20 + rnd() * 5, ay = [17, 9, 2][tall] + rnd() * 4;
  const x0 = 2 + rnd() * 5, x1 = 42 - rnd() * 5;
  const ridge = (x, n, side) => {
    const pts = [[ax, ay]];
    for (let i = 1; i < n; i++) {
      const t = i / n;
      pts.push([ax + (x - ax) * t + (rnd() - 0.5) * 2.4, ay + (base - ay) * Math.pow(t, 0.9) - (i % 2 ? rnd() * 2.2 : 0)]);
    }
    pts.push([x, base]);
    return pts;
  };
  const L = ridge(x0, 4 + Math.floor(rnd() * 2)), R = ridge(x1, 4 + Math.floor(rnd() * 2));
  // first call starts the path, the next ones continue it
  const trace = (pts, go = false) => pts.forEach(([x, y], i) => (i || go ? g.lineTo(x, y) : g.moveTo(x, y)));
  // silhouette, lit
  g.beginPath(); trace([...L].reverse()); trace(R.slice(1), true); g.closePath(); g.fillStyle = p.lit; g.fill();
  // shadow face: from the apex down a crease to the base, then along the right ridge
  const cx = ax + 2 + rnd() * 3;
  const crease = [[ax, ay], [ax + 1 + rnd(), ay + (base - ay) * 0.35], [cx, ay + (base - ay) * 0.7], [cx + 1, base]];
  g.beginPath(); trace(crease); trace([...R].reverse().slice(0, -1), true); g.closePath(); g.fillStyle = p.shade; g.fill();
  // hatching on the shadow face
  g.strokeStyle = p.hatch; g.lineWidth = 0.6;
  for (let i = 1; i < 9; i++) {
    const y = ay + (base - ay) * (i / 9);
    const xa = ax + (cx - ax) * (i / 9) + 1, xb = xa + (x1 - ax) * (i / 9) * 0.55;
    g.beginPath(); g.moveTo(xa, y); g.lineTo(xb, y + 2.2); g.stroke();
  }
  // a couple of strokes on the lit face
  g.strokeStyle = p.hatch; g.lineWidth = 0.5;
  for (let i = 0; i < 2; i++) { const t = 0.35 + i * 0.25; const [lx, ly] = L[Math.min(L.length - 2, 1 + i)]; g.beginPath(); g.moveTo(lx + 1, ly + 1); g.lineTo(lx + (ax - lx) * 0.4 + 1, ly + (base - ly) * t); g.stroke(); }
  if (snow) {
    const sy = ay + (base - ay) * 0.28;
    g.save(); g.beginPath(); trace([...L].reverse()); trace(R.slice(1), true); g.closePath(); g.clip();
    g.beginPath(); g.moveTo(0, 0); g.lineTo(44, 0); g.lineTo(44, sy);
    for (let x = 44; x >= 0; x -= 3) g.lineTo(x, sy + (x % 6 ? 2.5 : -1) + rnd() * 1.5);
    g.closePath(); g.fillStyle = "rgba(255,255,255,.95)"; g.fill(); g.restore();
  }
  // outline of the ridges (not the feet)
  g.beginPath(); trace([...L].reverse()); trace(R.slice(1), true); g.strokeStyle = p.ink; g.lineWidth = 1.3; g.stroke();
  g.beginPath(); trace(crease.slice(0, 3)); g.lineWidth = 0.8; g.stroke();
  // fade the feet
  g.globalCompositeOperation = "destination-out";
  const fade = g.createLinearGradient(0, base - 9, 0, base + 1);
  fade.addColorStop(0, "rgba(0,0,0,0)"); fade.addColorStop(1, "rgba(0,0,0,1)");
  g.fillStyle = fade; g.fillRect(0, base - 9, 44, 12);
}, 3);
// Seamless pattern tiles drawn on canvas: every shape is drawn at its wrapped copies too
function pattern(size, draw, ratio = 2) {
  const c = document.createElement("canvas");
  c.width = c.height = size * ratio;
  const g = c.getContext("2d");
  g.scale(ratio, ratio);
  g.lineJoin = g.lineCap = "round";
  const wrapped = (x, y, r, fn) => {
    for (const dx of [-size, 0, size]) for (const dy of [-size, 0, size])
      if (x + dx > -r && x + dx < size + r && y + dy > -r && y + dy < size + r) fn(x + dx, y + dy);
  };
  draw(g, wrapped, seeded(size));
  return { image: g.getImageData(0, 0, c.width, c.height), pixelRatio: ratio };
}
function seeded(seed) {
  let a = seed * 9301 + 49297;
  return () => ((a = (a * 9301 + 49297) % 233280) / 233280);
}
// Little hand-drawn strokes on the plains, dots on deserts, hatching on ice
const strokes = (size, n, color, draw) => pattern(size, (g, wrapped, rnd) => {
  g.strokeStyle = g.fillStyle = color;
  for (let i = 0; i < n; i++) { const x = rnd() * size, y = rnd() * size, k = rnd(); wrapped(x, y, 8, (px, py) => draw(g, px, py, k)); }
});
// Strokes in clumps of 1-4 of varied size, with bare ground between (grass tufts, sea ripples): two of these
// tiles with coprime sizes are laid over each other, so the plains and the sea never show a visible repeat
const clumps = (size, n, color, draw, spread = [16, 7]) => pattern(size, (g, wrapped, rnd) => {
  g.strokeStyle = g.fillStyle = color;
  for (let i = 0; i < n; i++) {
    const cx = rnd() * size, cy = rnd() * size, m = 1 + Math.floor(rnd() * rnd() * 4);
    for (let t = 0; t < m; t++) {
      const x = cx + (rnd() - 0.5) * spread[0], y = cy + (rnd() - 0.5) * spread[1], k = rnd(), sc = 0.75 + rnd() * 0.5;
      wrapped(x, y, 10, (px, py) => { g.save(); g.translate(px, py); g.scale(sc, sc); draw(g, 0, 0, k * 1.5); g.restore(); });
    }
  }
});
const tuftStroke = (g, x, y, k) => { g.lineWidth = 0.75; for (const a of [-0.55, 0, 0.55]) { g.beginPath(); g.moveTo(x + a * 1.5, y); g.lineTo(x + a * 3.2, y - 3 - k); g.stroke(); } g.beginPath(); g.moveTo(x - 2.5, y); g.lineTo(x + 2.5, y); g.stroke(); };
// Marsh mark of the topographic maps: a short line of water with three reeds
const marshStroke = (g, x, y) => { g.lineWidth = 0.8; g.beginPath(); g.moveTo(x - 4, y); g.lineTo(x + 4, y); g.moveTo(x - 1.5, y); g.lineTo(x - 2.2, y - 3); g.moveTo(x, y); g.lineTo(x, y - 4); g.moveTo(x + 1.5, y); g.lineTo(x + 2.2, y - 3); g.stroke(); };
const waveStroke = (g, x, y) => { g.lineWidth = 0.7; g.beginPath(); g.moveTo(x - 4, y); g.quadraticCurveTo(x - 2, y - 2, x, y); g.quadraticCurveTo(x + 2, y - 2, x + 4, y); g.stroke(); };
const hatchStroke = (g, x, y) => { g.lineWidth = 0.6; g.beginPath(); g.moveTo(x - 6, y); g.lineTo(x + 6, y); g.stroke(); };
const dotStroke = (g, x, y, k) => { g.beginPath(); g.arc(x, y, 0.35 + k * 0.35, 0, Math.PI * 2); g.fill(); };
// The areas of the timeline's events: in Moderno the ground of a swamp or of lava over the tint, in Classic a thin
// hatching each (domain /, undead +, plague dots, swamp reeds, lava waves, devastation x, occult rings, people small tents)
const areaGround = (k, c) => (k === "swamp" ? clumps(97, 11, c, marshStroke, [14, 4]) : strokes(53, 9, c, waveStroke));
const areaHatch = k => {
  const ink = "rgba(27,26,23,.75)";
  if (k === "swamp") return clumps(97, 11, ink, marshStroke, [14, 4]);
  if (k === "lava") return strokes(31, 7, ink, waveStroke);
  return pattern(k === "domain" ? 9 : 11, (g, wrapped) => {
    const s = k === "domain" ? 9 : 11;
    g.strokeStyle = g.fillStyle = ink; g.lineWidth = 0.6;
    if (k === "domain") { for (const o of [-s, 0, s]) { g.beginPath(); g.moveTo(o - 1, s + 1); g.lineTo(o + s + 1, -1); g.stroke(); } }
    else wrapped(s / 2, s / 2, 4, (x, y) => {
      g.beginPath();
      if (k === "devastation") { g.moveTo(x - 2, y - 2); g.lineTo(x + 2, y + 2); g.moveTo(x + 2, y - 2); g.lineTo(x - 2, y + 2); g.stroke(); }
      else if (k === "occult") { g.arc(x, y, 1.8, 0, Math.PI * 2); g.stroke(); }
      else if (k === "people") { g.moveTo(x - 2.2, y + 1.6); g.lineTo(x, y - 1.8); g.lineTo(x + 2.2, y + 1.6); g.stroke(); }
      else if (k === "undead") { g.moveTo(x - 2, y); g.lineTo(x + 2, y); g.moveTo(x, y - 2.4); g.lineTo(x, y + 3); g.stroke(); }
      else { g.arc(x, y, 0.8, 0, Math.PI * 2); g.fill(); }
    });
  });
};

/* ---------- Places that move (config.wanderers): Olovar ----------
   Its years are cycles of `stay` years above one of its places and `flight` years to the next; which next comes
   from the seed, never the same twice in a row. Above a place it circles a little way off (not on its name); in
   flight it bends with the wind. Returns its loc and what it is doing: { over } or { from, to } (place ids). */
const hash = (c, seed) => { let h = Math.imul(c ^ 0x9e3779b9, 2654435761) ^ Math.imul(seed, 40503); h ^= h >>> 15; h = Math.imul(h, 2246822519); h ^= h >>> 13; return h >>> 0; };
export function wanderAt(w, year, locOf) {
  const n = w.over.length, period = w.stay + w.flight, START = -3000; // before every year of the timeline
  const c = Math.floor((year - START) / period), t = year - START - c * period;
  let v = hash(0, w.seed) % n, prev = v;
  for (let k = 1; k <= c + 1; k++) { prev = v; v = (v + 1 + (hash(k, w.seed) % (n - 1))) % n; }
  // v: the stop after cycle c; prev: the stop of cycle c
  const here = w.over[prev], next = w.over[v];
  const hover = (id, y) => { const [py, px] = locOf(id), a = y * 2.4; return [py + 40 + Math.sin(a) * 12, px + Math.cos(a) * 30]; };
  if (t < w.stay) return { loc: hover(here, year), over: here };
  const f = (t - w.stay + 0.5) / w.flight, a = hover(here, year), b = hover(next, year);
  const bow = 0.18 * Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.sin(Math.PI * f); // the wind
  const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return { loc: [a[0] + (b[0] - a[0]) * f + ((b[1] - a[1]) / d) * bow, a[1] + (b[1] - a[1]) * f - ((b[0] - a[0]) / d) * bow], from: here, to: next };
}

export function createMap(ml, element, { data, base = "", style = DEFAULT_STYLE, relief = false, hex = false, borders = false, civ = false, globe = false, options = {} } = {}) {
  const { places, lang = "it", config = {} } = data;
  setFrame(config.frame);
  const origin = base || location.origin;
  const root = `${origin}/maps/vector`, source = `${origin}/maps/source`;
  // the tile URL template keeps its braces
  const tileUrls = name => [`${root}/tiles/${name}/{z}/{x}/{y}.webp`];
  let era = 1; // 0 before the Frattura of Perdol, 1 after. Always 1: it is older than the timeline, nobody knows when
  const history = data.history ?? null;
  let year = history?.now ?? null;
  // the places that move: where they are in the year shown (their marker follows in setYear)
  const WANDER = Object.entries(config.wanderers ?? {}).map(([id, w]) => ({ p: places.find(q => q.id === id), w })).filter(x => x.p);
  const locOf = id => places.find(q => q.id === id)?.loc ?? [0, 0];
  const wanderTo = y => { for (const { p, w } of WANDER) { const s = wanderAt(w, y ?? 0, locOf); p.loc = s.loc; p.wander = s; } };
  wanderTo(year);
  if (history) for (const p of places) { const f = history.spans[p.id]?.from; if (f != null) p.from = f; }
  style = STYLE_ALIASES[style] ?? style;
  let styleName = STYLE_NAMES.includes(style) ? style : DEFAULT_STYLE;
  let hexOn = hex;
  let globeOn = globe;
  let reliefOn = relief;
  let loaded = false;
  const KM_PER_PX = config.scale?.perUnit ?? 0.8397;
  const labelOf = new Map(); // place id → { el, marker, place }

  const map = new ml.Map({
    container: element,
    style: { version: 8, sources: {}, layers: [], projection: { type: globe ? GLOBE : "mercator" } }, // set from the start: switching later moves the view
    ...(options.center ? {} : { bounds: [ll(0, H), ll(W, 0)] }), // a start view (options.center) or the whole map
    minZoom: 0,
    maxZoom: options.zoom > Z(10) ? CITY_MAX : Z(10), // a link into a city (the loader sets it from then on)
    renderWorldCopies: false,
    attributionControl: false,
    locale: { "Map.Title": data.ui?.title ?? "Aumyr", "Popup.Close": data.ui?.close ?? "×" },
    dragRotate: false,
    pitchWithRotate: true, // only once dragRotate is on: the 3D view of a city (atlas.js)
    ...options,
  });
  const mapLoaded = new Promise(r => map.once("load", r));
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  const container = map.getContainer();
  container.classList.add("atlas-map");
  container.dataset.style = styleName;

  /* ---------- Events: "ready", "change" (style, relief, hex), "zoom" ---------- */
  const handlers = {};
  const on = (name, fn) => ((handlers[name] ??= []).push(fn), api);
  const emit = (name, ...args) => handlers[name]?.forEach(fn => fn(...args));

  /* ---------- Helpers for the styles ---------- */
  const inEra = () => ["all", ["<=", ["coalesce", ["get", "from"], -1], era], [">=", ["coalesce", ["get", "to"], 99], era]];
  const kind = k => ["==", ["get", "kind"], k];
  const z = (a, b) => ["interpolate", ["exponential", 1.6], ["zoom"], 5, a, 9, b, 10, b * 1.4];
  const fill = (id, source, filter, paint) => ({ id, type: "fill", source, ...(filter ? { filter } : {}), paint });
  const line = (id, source, filter, paint, layout = {}) => ({ id, type: "line", source, ...(filter ? { filter } : {}), paint, layout: { "line-cap": "round", "line-join": "round", ...layout } });
  const zones = (colors, opacity = 0.7) => Object.entries(colors).map(([k, c]) =>
    fill(`zone-${k}`, "zones", kind(k), typeof c === "string" && c.startsWith("tex:") ? { "fill-pattern": c.slice(4), "fill-opacity": opacity } : { "fill-color": c, "fill-opacity": opacity }));
  const pit = (color, opacity, edge) => [
    fill("pit", "eras", ["all", kind("pit"), inEra()], { "fill-color": color, "fill-opacity": opacity }),
    line("pit-edge", "eras", ["all", kind("pit"), inEra()], { "line-color": edge, "line-width": z(1, 2.5), "line-dasharray": [1, 1.5] }),
  ];
  /* Volcanic ground (maps/source/vents.geojson, traced from the glows and smoke of the Legacy painting): the
     scorched zones (kind zone, irregular) with their hot vents (kind vent, points; s: size). Moderno: ash and
     flows of lava with a red glow at the edge, the vents glowing under wisps of smoke; Classic and Hex: the
     lava hatching of the timeline's areas and a small ink volcano at each vent */
  const ventZone = ["==", ["get", "kind"], "zone"], ventPoint = ["==", ["get", "kind"], "vent"];
  const ventZoom = (a, b) => ["interpolate", ["exponential", 1.6], ["zoom"], 4, ["*", ["get", "s"], a], 10, ["*", ["get", "s"], b]];
  const ventGlow = () => [
    fill("vents-zone", "vents", ventZone, { "fill-color": "#9c5a3c", "fill-opacity": 0.22 }),
    fill("vents-flows", "vents", ventZone, { "fill-pattern": "ar-mod-lava", "fill-opacity": 0.7 }),
    line("vents-edge", "vents", ventZone, { "line-color": "#e2562a", "line-width": z(3, 12), "line-blur": z(3, 12), "line-opacity": 0.35 }),
    { id: "vents-smoke", type: "circle", source: "vents", filter: ventPoint, paint: { "circle-color": "#f6f4f0", "circle-radius": ventZoom(3, 32), "circle-blur": 1,
      "circle-opacity": 0.75, "circle-translate": ["interpolate", ["exponential", 1.6], ["zoom"], 4, ["literal", [1, -2]], 10, ["literal", [8, -28]]] } },
    { id: "vents-glow", type: "circle", source: "vents", filter: ventPoint, paint: { "circle-color": "#e8481a", "circle-radius": ventZoom(3, 30), "circle-blur": 1, "circle-opacity": 0.5 } },
    { id: "vents", type: "circle", source: "vents", filter: ventPoint, paint: { "circle-color": "#ffa323", "circle-radius": ventZoom(1, 9), "circle-blur": 0.7, "circle-opacity": 0.9 } },
  ];
  const ventMarks = (image, zone) => [
    fill("vents-zone", "vents", ventZone, zone),
    fill("vents-flows", "vents", ventZone, { "fill-pattern": "ar-cl-lava" }),
    line("vents-edge", "vents", ventZone, { "line-color": INK, "line-width": z(0.6, 1.2), "line-dasharray": [2, 2], "line-opacity": 0.7 }),
    { id: "vents", type: "symbol", source: "vents", filter: ventPoint, layout: { "icon-image": image, "icon-anchor": "bottom",
      "icon-size": ventZoom(0.3, 1.2), "icon-allow-overlap": true, "icon-ignore-placement": true } },
  ];
  // Ripples along the coast, out to sea (tools/relief.py: lines at fixed distances, rounded at the corners)
  const RIPPLE_SWITCH = 7.6;
  const coastLines = color => ["far", "near"].map(set => ({
    ...line(`coast-${set}`, "ripples", ["==", ["get", "set"], set], {
      "line-color": color, "line-width": z(0.6, 1), "line-opacity": ["match", ["get", "i"], 0, 1, 1, 0.7, 0.4],
    }),
    ...(set === "far" ? { maxzoom: RIPPLE_SWITCH } : { minzoom: RIPPLE_SWITCH }),
  }));
  // Symbols come in ranks (tools/relief.py): rank 0 from far, the next ranks fill in closer up, so the
  // density on screen stays readable at every zoom
  const RANK_ZOOM = [0, 6.9, 7.9, 8.9];
  // Icon scale per kind at these zooms (crags overlap their neighbours about twice over: a range)
  const SIZE_ZOOMS = [5, 6.5, 7.4, 8.4, 9.4, 10];
  const SIZE = {
    tree: [0.36, 0.72, 0.95, 1.2, 1.45, 1.55],
    grass: [0.5, 0.8, 1, 1.25, 1.5, 1.6],
    dune: [0.5, 0.8, 1, 1.25, 1.5, 1.6],
    marsh: [0.5, 1, 1.25, 1.55, 1.85, 2],
    bump: [0.5, 1, 1.25, 1.55, 1.85, 2],
    crag: [0.48, 0.95, 1.3, 1.95, 2.5, 2.8],
    mountain: [0.46, 0.8, 1, 1.33, 1.6, 1.7],
  };
  const sizeAt = i => ["*", ["get", "size"], ["match", ["get", "kind"],
    "tree", SIZE.tree[i], "grass", SIZE.grass[i], "dune", SIZE.dune[i], "bump", SIZE.bump[i], "marsh", SIZE.marsh[i],
    ["crag", "crag-snow"], SIZE.crag[i], SIZE.mountain[i]]];
  // Classic: firs on the higher ground, round trees lower down (tools/relief.py), one ink set for crags with or without snow
  const iconImage = set => ["match", ["get", "kind"],
    "dune", `dune${set}`, "bump", `bump${set}`, "marsh", `marsh${set}`,
    ["crag", "crag-snow"], ["concat", `crag${set}-`, ["to-string", ["get", "v"]]],
    set === "-cl" ? ["case", ["==", ["get", "fir"], 1], "fir-cl", "tree-cl"] : `tree${set}`];
  function symbolLayer(id, kinds, minzoom, set, rank) {
    return {
      id, type: "symbol", source: "symbols", minzoom,
      filter: ["all", kinds, ["==", ["get", "rank"], rank], inEra()],
      metadata: { kinds, rank },
      layout: {
        "icon-image": iconImage(set),
        "icon-size": ["interpolate", ["linear"], ["zoom"], ...SIZE_ZOOMS.flatMap((zz, i) => [zz, sizeAt(i)])],
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
        "icon-anchor": "bottom",
        "symbol-z-order": "source",
      },
      // Each rank fades in over half a zoom level; from far away only ranges and forests (hill arcs come in at 6)
      paint: { "icon-opacity": rank
        ? ["interpolate", ["linear"], ["zoom"], minzoom, 0, minzoom + 0.5, 1]
        : ["interpolate", ["linear"], ["zoom"], 5.9, ["match", ["get", "kind"], "bump", 0, 1], 6.4, 1] },
    };
  }
  const symbols = (set, kinds) => RANK_ZOOM.map((zoom, rank) => symbolLayer(`symbols-${rank}`, kinds, zoom, set, rank));
  // The classic terrain marks: mountain ranges, hill arcs, dunes, trees (packed in forests, sparse in woods)
  const TERRAIN = ["match", ["get", "kind"], ["crag", "crag-snow", "bump", "dune", "tree", "marsh"], true, false];

  /* ---------- Hex grid (classic wilderness maps), geographic: hexes are real distances ---------- */
  // Flat-topped hexes in columns; the grid changes step with the zoom so hexes stay readable on screen
  // Three levels, each 4 times the next; the finest is the hex size of the settings (10 km, 6 miles…): the zooms
  // where a level shows move with it, so hexes keep their size on screen. `id` names the level's layers
  const HEX = [{ id: "160", km: 160, min: 0, max: 7.6 }, { id: "40", km: 40, min: 7.6, max: 9.6 }, { id: "10", km: 10, min: 9.6, max: 24 }];
  /* The hex grids cover the whole planet, not only the painting: the same flat grid (painting px, so the
     hexes shrink in true km towards the poles, as the flat map does) from -180° to 180° and up to ±85°.
     Only the hexes around the view are built (the view and half of it on every side), again when the view
     leaves them. */
  const WORLD = (() => {
    const [x0] = toPx([-180, 0]), [x1] = toPx([180, 0]), [, y0] = toPx([0, 85]), [, y1] = toPx([0, -85]);
    return { x0, x1, y0, y1 };
  })();
  function viewPx() {
    const b = map.getBounds(), w = b.getWest(), e = b.getEast(), n = Math.min(b.getNorth(), 85), so = Math.max(b.getSouth(), -85);
    const [x0, y0] = toPx([Math.max(w, -180), n]), [x1, y1] = toPx([Math.min(e, 180), so]);
    const mx = (x1 - x0) / 2, my = (y1 - y0) / 2;
    return { x0: Math.max(x0 - mx, WORLD.x0), x1: Math.min(x1 + mx, WORLD.x1), y0: Math.max(y0 - my, WORLD.y0), y1: Math.min(y1 + my, WORLD.y1) };
  }
  // the columns and rows of a grid of size d over a box of painting px
  function hexRange(d, { x0, x1, y0, y1 }) {
    const s = d / Math.sqrt(3);
    return { i0: Math.floor(x0 / (1.5 * s)) - 1, i1: Math.ceil(x1 / (1.5 * s)) + 1, j0: Math.floor(y0 / d) - 1, j1: Math.ceil(y1 / d) + 1, box: { x0, x1, y0, y1 } };
  }
  // does a level built over r still hold the view?
  const holds = (r, v) => r && v.x0 >= r.box.x0 && v.x1 <= r.box.x1 && v.y0 >= r.box.y0 && v.y1 <= r.box.y1;
  function hexGrid(km, { i0, i1, j0, j1 }) {
    const d = km / KM_PER_PX, s = d / Math.sqrt(3), h = d; // centre to centre = flat to flat = d
    const lines = [];
    for (let i = i0; i <= i1; i++) {
      const x = i * 1.5 * s, off = i % 2 ? h / 2 : 0, zig = [], tops = [];
      for (let j = j0; j <= j1; j++) {
        const cy = j * h + off;
        zig.push(ll(x - s / 2, cy - h / 2), ll(x - s, cy));
        tops.push([ll(x - s / 2, cy - h / 2), ll(x + s / 2, cy - h / 2)]);
      }
      lines.push({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: zig } });
      lines.push({ type: "Feature", properties: {}, geometry: { type: "MultiLineString", coordinates: tops } });
    }
    return { type: "FeatureCollection", features: lines };
  }
  const EMPTY = { type: "FeatureCollection", features: [] };
  // Hex style: a place's own symbol takes its hex (no terrain mark there); which places count depends on the hex size
  const HEX_PLACES = { 160: ["capital"], 40: ["capital", "city", "keep", "ruin", "observatory", "portal"] }; // by level id
  const PLACE_TYPES = ["capital", "city", "keep", "ruin", "observatory", "portal", "village", "location"];
  const placePx = p => [p.loc[1], H - p.loc[0]];
  // nearest hex centre of the grid of size d (flat-topped columns): [i, j, x, y] in image px
  function hexAt(px, py, d) {
    const s = d / Math.sqrt(3);
    let best, bd = Infinity;
    for (const i of [Math.floor(px / (1.5 * s)), Math.ceil(px / (1.5 * s))]) {
      const off = i % 2 ? d / 2 : 0;
      for (const j of [Math.floor((py - off) / d), Math.ceil((py - off) / d)]) {
        const x = i * 1.5 * s, y = j * d + off, dd = (x - px) ** 2 + (y - py) ** 2;
        if (dd < bd) { bd = dd; best = [i, j, x, y]; }
      }
    }
    return best;
  }
  // hexes held by a place at this grid size ("i,j")
  const placeHexes = km => new Set(places.filter(p => (HEX_PLACES[HX_LEVELS.find(g => g.km === km)?.id] ?? PLACE_TYPES).includes(p.type))
    .map(p => hexAt(...placePx(p), km / KM_PER_PX).slice(0, 2).join(",")));
  const hexLayers = (color, width) => HEX.map(g => ({
    ...line(`hex-${g.id}`, `hex-${g.id}`, null, { "line-color": color, "line-width": width }, { visibility: hexOn ? "visible" : "none" }),
    minzoom: g.min, maxzoom: g.max,
  }));
  function setHex(on) {
    hexOn = on;
    syncHex();
    emit("change");
  }
  // Grid lines are built lazily per level: a plain overlay in classic and moderno (the hex style draws its own hexes)
  function syncHex() {
    if (!loaded) return;
    const vis = (id, on) => map.getLayer(id) && map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
    const grid = hexOn && styleName !== "hex"; // the hex style draws its own hexes
    if (styleName === "hex") loadHexMap();
    const v = (grid || styleName === "hex") && viewPx(), zoom = pz(map); // the levels are in painting zooms
    for (const g of HEX) {
      if (grid && zoom >= g.min && zoom < g.max && !holds(g.range, v)) {
        g.range = hexRange(g.km / KM_PER_PX, v);
        map.getSource(`hex-${g.id}`).setData(hexGrid(g.km, g.range));
      }
      vis(`hex-${g.id}`, grid);
    }
    for (const g of HX_LEVELS) vis(`hx-num-${g.id}`, hexOn && styleName === "hex");
  }
  map.on("moveend", syncHex);
  // Region borders: drawn only with the "Regions" layer on (in the hex style along the hex edges)
  let bordersOn = borders;
  function syncBorders() {
    for (const id of ["borders", ...HX_LEVELS.map(g => `hx-borders-${g.id}`)])
      if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", bordersOn ? "visible" : "none");
  }
  // Civilisation on the hex style: the hexes coloured by it, the terrain marks kept
  function setCiv(on) {
    civOn = on;
    if (!loaded) return;
    for (const g of HX_LEVELS) {
      g.range = null;
      if (map.getLayer(`hx-fill-${g.id}`)) map.setPaintProperty(`hx-fill-${g.id}`, "fill-color", hexFill());
    }
    if (styleName === "hex") { loadHexMap(); haloLabels(); }
    emit("change");
  }
  function setBorders(on) {
    bordersOn = on;
    syncBorders();
  }
  function setRelief(on) {
    reliefOn = on;
    for (const id of ["relief", "relief-antica"]) if (map.getLayer(id)) map.setPaintProperty(id, "raster-opacity", on ? RELIEF_ON : RELIEF_OFF);
    for (const id of ELE_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
    container.classList.toggle("relief-on", on);
    declutter();
    emit("change");
  }
  /* ---------- Hex: the colour hex maps of the 80s hexcrawls: one flat terrain colour per hex ---------- */
  // Terrain per hex from tools/relief.py (data/hexes.json): . sea, ~ shallows, c clear, w woods, f forest,
  // h hills, m mountains, d desert, s swamp, i ice
  const HX = { "~": "#8fc3ea", c: "#b8d97c", w: "#9dcb63", f: "#72a94a", h: "#e4c96d", m: "#b48a4d", d: "#f0dd95", s: "#a3cbb1", i: "#f1f5f8" };
  const HX_SEA = "#5c9ed8", HX_EDGE = "#24527e";
  const HX_MARK = { m: { w: 34, h: 26, fill: 0.78 }, h: { w: 30, h: 16, fill: 0.7 }, f: { w: 30, h: 24, fill: 0.74 },
    w: { w: 26, h: 22, fill: 0.66 }, d: { w: 24, h: 14, fill: 0.62 }, s: { w: 26, h: 16, fill: 0.66 }, i: { w: 24, h: 14, fill: 0.6 } };
  // Finer than the other styles (the colour maps keep small hexes even for whole continents); marks only once
  // a hex is big enough to hold one
  const HX_LEVELS = [{ id: "160", km: 160, min: 0, max: 5.8, marks: 0 }, { id: "40", km: 40, min: 5.8, max: 8.4, marks: 6.8 }, { id: "10", km: 10, min: 8.4, max: 24, marks: 8.9 }];
  for (const g of [...HEX, ...HX_LEVELS]) g.base = { km: g.km, min: g.min, max: g.max, marks: g.marks };
  // the finest hex in km: the levels are 16, 4 and 1 times it
  let hexSize = 10;
  function setHexSize(km) {
    if (!(km > 0) || km === hexSize) return;
    hexSize = km;
    const shift = Math.log2(10 / km);
    for (const g of [...HEX, ...HX_LEVELS]) {
      const b = g.base;
      Object.assign(g, { km: b.km * km / 10, min: b.min && b.min + shift, max: b.max === 24 ? 24 : b.max + shift, range: null },
        b.marks !== undefined ? { marks: b.marks && b.marks + shift } : {});
    }
    if (loaded) applyStyle(styleName);
  }
  let hexData = null;
  const hexRing = (x, y, s) => [0, 1, 2, 3, 4, 5, 0].map(k => ll(x + s * Math.cos(k * Math.PI / 3), y + s * Math.sin(k * Math.PI / 3)));
  // neighbour across the edge from corner k to corner k+1 (corners clockwise from the right; odd columns sit half a hex lower)
  const NEIGHBOUR = [(i, j, o) => [i + 1, j + o], (i, j) => [i, j + 1], (i, j, o) => [i - 1, j + o],
    (i, j, o) => [i - 1, j + o - 1], (i, j) => [i, j - 1], (i, j, o) => [i + 1, j + o - 1]];
  // land beyond the painting (lands drawn there since, as the Exus islands): rings in painting px, plain "c"
  let landOut = [];
  function setLandOut(land) {
    landOut = [];
    for (const f of land.features) {
      const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.type === "MultiPolygon" ? f.geometry.coordinates : [];
      for (const p of polys) {
        const rings = p.map(r => r.map(toPx));
        if (rings[0].some(([x, y]) => x < 0 || y < 0 || x > W || y > H)) landOut.push(rings);
      }
    }
  }
  const inRing = (x, y, r) => {
    let c = false;
    for (let a = 0, b = r.length - 1; a < r.length; b = a++)
      if ((r[a][1] > y) !== (r[b][1] > y) && x < ((r[b][0] - r[a][0]) * (y - r[a][1])) / (r[b][1] - r[a][1]) + r[a][0]) c = !c;
    return c;
  };
  const outLand = (x, y) => landOut.some(([outer, ...holes]) => inRing(x, y, outer) && !holes.some(h => inRing(x, y, h)));
  /* Regions on the hex style: each land hex belongs to the region its centre is in, and the borders run along
     the hex edges between two regions (as on the colour hex maps). Cached by grid size and hex */
  const regionPolys = places.filter(p => p.type === "region" && Array.isArray(p.loc?.[0]))
    .map(p => { const r = p.loc.map(([y, x]) => [x, H - y]), xs = r.map(q => q[0]), ys = r.map(q => q[1]);
      return { r, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] }; });
  const regionCache = new Map();
  const regionOfPx = (x, y) => regionPolys.findIndex(({ r, box }) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3] && inRing(x, y, r));
  const hexRegion = (km, i, j, x, y) => {
    const k = `${km}:${i},${j}`;
    if (!regionCache.has(k)) regionCache.set(k, regionOfPx(x, y));
    return regionCache.get(k);
  };
  /* Civilisation (an option of the hex style): civilised near towns and cities, borderlands further out and along
     the roads, wilderness beyond; mountains and ice are borderlands at best. Reach in km by kind of place */
  const CIV_REACH = { capital: 80, city: 55, village: 30, keep: 25, observatory: 15 };
  const CIV_COLORS = ["#b3d67e", "#f0d36a", "#c9b5df"]; // civilised, borderlands, wilderness
  let civOn = civ, civRoads = [];
  const civCache = new Map();
  const civPlaces = () => places.filter(p => CIV_REACH[p.type] && !Array.isArray(p.loc?.[0])).map(p => [...placePx(p), CIV_REACH[p.type] / KM_PER_PX]);
  /* The places and the road segments in buckets of BUCKET px, so that a hex looks only at what is near it: the
     places within the farthest borderlands, the roads within ROAD_KM */
  const BUCKET = 60 / KM_PER_PX, ROAD_KM = 25, BORDER = 2.6;
  let civPts = null, roadBuckets = null;
  const bucketKey = (bx, by) => bx * 65536 + by;
  function civIndex() {
    civPts = new Map();
    for (const p of civPlaces()) {
      const k = bucketKey(Math.floor(p[0] / BUCKET), Math.floor(p[1] / BUCKET));
      if (!civPts.has(k)) civPts.set(k, []);
      civPts.get(k).push(p);
    }
    roadBuckets = new Map();
    for (const sg of civRoads) {
      const [ax, ay, bx, by] = sg;
      for (let u = Math.floor(Math.min(ax, bx) / BUCKET); u <= Math.floor(Math.max(ax, bx) / BUCKET); u++)
        for (let v = Math.floor(Math.min(ay, by) / BUCKET); v <= Math.floor(Math.max(ay, by) / BUCKET); v++) {
          const k = bucketKey(u, v);
          if (!roadBuckets.has(k)) roadBuckets.set(k, []);
          roadBuckets.get(k).push(sg);
        }
    }
  }
  const nearBuckets = function* (index, x, y, reach) {
    const n = Math.ceil(reach / BUCKET), bx = Math.floor(x / BUCKET), by = Math.floor(y / BUCKET);
    for (let u = bx - n; u <= bx + n; u++) for (let v = by - n; v <= by + n; v++) { const b = index.get(bucketKey(u, v)); if (b) yield b; }
  };
  const MAX_REACH = Math.max(...Object.values(CIV_REACH)) * BORDER / KM_PER_PX;
  function hexCiv(km, i, j, x, y, t) {
    const k = `${km}:${i},${j}`;
    if (civCache.has(k)) return civCache.get(k);
    if (!civPts) civIndex();
    let near = Infinity; // distance over reach: under 1 civilised, under BORDER borderlands
    for (const b of nearBuckets(civPts, x, y, MAX_REACH)) for (const [px, py, reach] of b) {
      const d = Math.hypot(px - x, py - y) / reach;
      if (d < near) near = d;
    }
    let c = near <= 1 ? 0 : near <= BORDER ? 1 : 2;
    if (c === 2) { // a road through the wild: borderlands along it
      const rr = ROAD_KM / KM_PER_PX, r2 = rr * rr;
      outer: for (const b of nearBuckets(roadBuckets, x, y, rr)) for (const [a, bb, cc, dd] of b) if (segDist2(x, y, a, bb, cc, dd) <= r2) { c = 1; break outer; }
    }
    if (c === 0 && "mi".includes(t)) c = 1; // no one farms a mountain or the ice: borderlands at most
    civCache.set(k, c);
    return c;
  }
  // the civilisation of a hex for its card (0 civilised, 1 borderlands, 2 wilderness), null at sea
  const civOf = (km, i, j, x, y, t) => (t === "." || t === "~" ? null : hexCiv(km, i, j, x, y, t));
  const segDist2 = (x, y, ax, ay, bx, by) => {
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy, u = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
    return (ax + u * dx - x) ** 2 + (ay + u * dy - y) ** 2;
  };
  function setCivRoads(roads) {
    civRoads = []; civPts = null;
    for (const f of roads.features) {
      if (f.properties?.kind !== "road") continue;
      const lines = f.geometry.type === "LineString" ? [f.geometry.coordinates] : f.geometry.type === "MultiLineString" ? f.geometry.coordinates : [];
      for (const l of lines) for (let n = 1; n < l.length; n++) civRoads.push([...toPx(l[n - 1]), ...toPx(l[n])]);
    }
  }
  function hexMapLevel({ km, cols, rows, cells }, { i0, i1, j0, j1 }) {
    const d = km / KM_PER_PX, s = d / Math.sqrt(3), taken = placeHexes(km);
    const held = new Set(places.filter(p => ashore.has(p.id)).map(p => hexAt(...placePx(p), d).slice(0, 2).join(",")));
    const inData = (i, j) => i >= 0 && j >= 0 && i < cols && j < rows;
    const outside = new Map(); // cells beyond the painting's grid: sea, or the land drawn there
    const at = (i, j) => {
      if (inData(i, j)) return cells[j * cols + i];
      const k = `${i},${j}`;
      if (!outside.has(k)) outside.set(k, held.has(k) || landOut.length && outLand(i * 1.5 * s, j * d + (i % 2 ? d / 2 : 0)) ? "c" : ".");
      return outside.get(k);
    };
    const wet = c => c === "." || c === "~";
    const fills = [], marks = [], coast = [], nums = [], borders = [];
    const centre = (i, j) => [i * 1.5 * s, j * d + (i % 2 ? d / 2 : 0)];
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const t = at(i, j);
      const [x, y] = centre(i, j), ring = hexRing(x, y, s);
      fills.push({ type: "Feature", properties: civOn && !wet(t) ? { t, c: hexCiv(km, i, j, x, y, t) } : { t }, geometry: { type: "Polygon", coordinates: [ring] } });
      // the number at the top of the hex, as on the hexcrawl maps; only the painting's grid has numbers
      if (inData(i, j)) nums.push({ type: "Feature", properties: { n: hexCode(km, i, j) }, geometry: { type: "Point", coordinates: ll(x, y - d * 0.44) } });
      if (HX_MARK[t] && !taken.has(`${i},${j}`)) marks.push({ type: "Feature", properties: { t, v: (i * 7 + j * 13 + ((i * j) % 5)) % 3 }, geometry: { type: "Point", coordinates: ll(x, y) } });
      if (wet(t)) continue;
      const here = regionPolys.length ? hexRegion(km, i, j, x, y) : -1;
      NEIGHBOUR.forEach((n, k) => {
        const [a, b] = n(i, j, i % 2), other = at(a, b);
        if (wet(other)) return coast.push([ring[k], ring[k + 1]]);
        // each edge once (the three edges on the right and below), between two regions or a region and no region
        if (k < 3 && regionPolys.length && hexRegion(km, a, b, ...centre(a, b)) !== here) borders.push([ring[k], ring[k + 1]]);
      });
    }
    const fc = features => ({ type: "FeatureCollection", features });
    const multi = c => fc([{ type: "Feature", properties: {}, geometry: { type: "MultiLineString", coordinates: c } }]);
    return { fills: fc(fills), marks: fc(marks), nums: fc(nums), coast: multi(coast), borders: multi(borders) };
  }
  /* Hex numbers (the hex style, on demand: the same switch as the grid of the other styles): column and row of
     the level's grid, stable as the grid is, padded to its size (0412 at 160 km, 045012 at 40 and 10 km) */
  // a level's terrain: the one built (tools/vector/build.py) for 160, 40 and 10 km, else made here from the 10 km
  // hexes (each sample of the hex takes the terrain of the 10 km hex under it, then the rules of the build)
  const derived = new Map();
  const hexLevel = km => {
    if (!hexData || !km) return null;
    if (!derived.has(km)) derived.set(km, settleLevel(hexData.levels.find(l => Math.abs(l.km - km) < 1e-6) ?? deriveLevel(km)));
    return derived.get(km);
  };
  // As on the printed hex maps, the hex of a place on land is land, even where most of it is sea (a port, a small
  // island): else the place would stand in the water. Its terrain is the commonest of the 10 km hexes in it, or of
  // its neighbours. Only as drawn: the routes read hexData as built. On the big hexes, only for the places they show
  // Not those at sea on the map itself: Olovar, which flies, and Valimar, under the waves
  const ashore = new Set(); // the ids of the places on land (setAshore, with the map's data)
  function setAshore(land) {
    const polys = land.features.flatMap(f => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates)).map(rings => rings.map(r => r.map(toPx)));
    for (const p of places) {
      if (!PLACE_TYPES.includes(p.type) || config.wanderers?.[p.id]) continue;
      const [x, y] = placePx(p);
      if (polys.some(([outer, ...holes]) => inRing(x, y, outer) && !holes.some(h => inRing(x, y, h)))) ashore.add(p.id);
    }
  }
  const around = (i, j) => (i % 2 ? [[0, -1], [0, 1], [-1, 0], [1, 0], [-1, 1], [1, 1]] : [[0, -1], [0, 1], [-1, 0], [1, 0], [-1, -1], [1, -1]]).map(([a, b]) => [i + a, j + b]);
  const isSea = t => !t || t === "." || t === "~";
  function settleLevel(level) {
    const d = level.km / KM_PER_PX, cells = [...level.cells], fine = hexData.levels.find(l => l.km === 10), d10 = 10 / KM_PER_PX;
    const at = (i, j) => (i < 0 || j < 0 || i >= level.cols || j >= level.rows ? null : j * level.cols + i);
    const main = level.km >= 100 ? ["capital", "city", "keep"] : PLACE_TYPES;
    const own = new Map(); // sea hex → the terrains of the 10 km hexes in it
    for (const p of places) {
      if (!main.includes(p.type) || !ashore.has(p.id)) continue;
      const [i, j] = hexAt(...placePx(p), d), k = at(i, j);
      if (k != null && isSea(level.cells[k])) own.set(k, { i, j, n: {} });
    }
    if (!own.size) return level;
    const s10 = d10 / Math.sqrt(3);
    fine.cells.split("").forEach((t, c) => {
      if (isSea(t)) return;
      const i = c % fine.cols, j = (c - i) / fine.cols, [a, b] = hexAt(i * 1.5 * s10, j * d10 + (i % 2 ? d10 / 2 : 0), d), o = own.get(at(a, b));
      if (o) o.n[t] = (o.n[t] ?? 0) + 1;
    });
    for (const [k, { i, j, n }] of own) {
      const near = around(i, j).map(([a, b]) => at(a, b)).filter(c => c != null);
      if (!Object.keys(n).length) for (const c of near) { const t = level.cells[c]; if (!isSea(t)) n[t] = (n[t] ?? 0) + 1; }
      cells[k] = Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "c";
      for (const c of near) if (cells[c] === ".") cells[c] = "~"; // shallows around it
    }
    return { ...level, cells: cells.join("") };
  }
  const NEED = [["i", 0.4], ["s", 0.35], ["m", 0.4], ["d", 0.4], ["f", 0.4], ["h", 0.4], ["w", 0.4]];
  function deriveLevel(km) {
    const fine = hexData.levels.find(l => l.km === 10), d10 = 10 / KM_PER_PX;
    const d = km / KM_PER_PX, sq = d / Math.sqrt(3);
    const cols = Math.floor((W + sq) / (1.5 * sq)) + 2, rows = Math.floor((H + d) / d) + 2;
    const n = Math.max(3, Math.min(12, Math.round(1.5 * d / d10))), step = d / n, offs = [];
    for (let oy = -d / 2; oy <= d / 2 + 1e-6; oy += step)
      for (let ox = -sq; ox <= sq + 1e-6; ox += step) if (Math.abs(ox) <= sq - Math.abs(oy) / Math.sqrt(3)) offs.push([ox, oy]);
    const under = (x, y) => {
      if (x < 0 || y < 0 || x >= W || y >= H) return ".";
      const [i, j] = hexAt(x, y, d10);
      return i >= 0 && j >= 0 && i < fine.cols && j < fine.rows ? fine.cells[j * fine.cols + i] : ".";
    };
    const cells = new Array(cols * rows);
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const cx = i * 1.5 * sq, cy = j * d + (i % 2 ? d / 2 : 0), count = {};
      let land = 0, wet = 0;
      for (const [ox, oy] of offs) {
        const t = under(cx + ox, cy + oy);
        if (t === "." || t === "~") { if (t === "~") wet++; continue; }
        land++;
        count[t] = (count[t] ?? 0) + 1;
      }
      let t = ".";
      if (land / offs.length >= 0.5) {
        t = "c";
        for (const [code, need] of NEED) {
          const share = ((count[code] ?? 0) + (code === "w" ? count.f ?? 0 : 0)) / land;
          if (share >= need) { t = code; break; }
        }
      } else if (land || wet) t = "~";
      cells[j * cols + i] = t;
    }
    return { km, cols, rows, cells: cells.join("") };
  }
  const hexDigits = km => { const l = hexLevel(km); return l ? String(Math.max(l.cols, l.rows) - 1).length : 2; };
  const hexCode = (km, i, j) => String(i).padStart(hexDigits(km), "0") + String(j).padStart(hexDigits(km), "0");
  // the level of the hex style at this zoom
  const hexMapKm = () => HX_LEVELS.find(g => pz(map) >= g.min && pz(map) < g.max)?.km ?? null;
  // the hex under a point of the map, at this zoom's level: its code, terrain and the places in it
  // the terrain and civilisation of the hex under a point, without its places (cheap: for every label)
  function hexCell(lngLat, km = hexMapKm()) {
    const level = hexLevel(km);
    if (!level) return null;
    const [i, j, x, y] = hexAt(...toPx([lngLat.lng, lngLat.lat]), km / KM_PER_PX);
    if (i < 0 || j < 0 || i >= level.cols || j >= level.rows) return null;
    const t = level.cells[j * level.cols + i];
    return { t, civ: civOn ? civOf(km, i, j, x, y, t) : null };
  }
  function hexInfo(lngLat, km = hexMapKm()) {
    const level = hexLevel(km);
    if (!level) return null;
    const d = km / KM_PER_PX, [i, j, x, y] = hexAt(...toPx([lngLat.lng, lngLat.lat]), d);
    if (i < 0 || j < 0 || i >= level.cols || j >= level.rows) return null;
    const t = level.cells[j * level.cols + i];
    return { km, i, j, code: hexCode(km, i, j), t, civ: civOf(km, i, j, x, y, t), center: ll(x, y), top: ll(x, y - d / 2), places: hexPlaces(km, i, j) };
  }
  // the places a hex holds: settlements and sites (a point), not areas or roads
  const inHex = p => PLACE_TYPES.includes(p.type) && p.loc;
  const hexPlaces = (km, i, j) => places.filter(inHex)
    .filter(p => { const [a, b] = hexAt(...placePx(p), km / KM_PER_PX); return a === i && b === j; });
  // the hex shown (its card open): outlined in red; null clears it
  function markHex(h) {
    const s = h && (h.km / KM_PER_PX) / Math.sqrt(3), [x, y] = h ? toPx(h.center) : [];
    map.getSource("hx-sel")?.setData(h ? { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: hexRing(x, y, s) } } : EMPTY);
  }
  /* The hexes a search names by code ("0412", "056053", also "056.053"): one per level whose codes have that
     many digits, this zoom's level first. Each with the zoom that shows it numbered */
  function hexFind(q) {
    if (!/^\d[\d .-]*$/.test(q.trim())) return [];
    const digits = q.replace(/\D/g, ""), now = hexMapKm();
    return HX_LEVELS.filter(g => digits.length === 2 * hexDigits(g.km))
      .sort((a, b) => (b.km === now) - (a.km === now))
      .map(g => {
        const level = hexLevel(g.km), n = hexDigits(g.km), i = +digits.slice(0, n), j = +digits.slice(n);
        if (!level || i >= level.cols || j >= level.rows) return null;
        const d = g.km / KM_PER_PX, s = d / Math.sqrt(3), x = i * 1.5 * s, y = j * d + (i % 2 ? d / 2 : 0);
        const shown = Math.max(g.min, numsFrom(g)) + 0.4;
        return { km: g.km, i, j, code: hexCode(g.km, i, j), t: level.cells[j * level.cols + i], civ: civOf(g.km, i, j, x, y, level.cells[j * level.cols + i]), center: ll(x, y), top: ll(x, y - d / 2),
          zoom: Z(Math.min(shown, g.max - 0.1)), places: hexPlaces(g.km, i, j) };
      }).filter(Boolean);
  }
  // the key of the hexes in view that hold a place, by code (the master completes it)
  function hexKey() {
    const km = hexMapKm(), level = hexLevel(km);
    if (!level) return null;
    const b = map.getBounds(), d = km / KM_PER_PX, rows = new Map();
    for (const p of places) {
      if (!inHex(p) || !b.contains(ll(...placePx(p)))) continue;
      const [i, j, x, y] = hexAt(...placePx(p), d);
      if (i < 0 || j < 0 || i >= level.cols || j >= level.rows) continue;
      const code = hexCode(km, i, j), t = level.cells[j * level.cols + i];
      if (!rows.has(code)) rows.set(code, { code, t, civ: civOf(km, i, j, x, y, t), places: [] });
      rows.get(code).places.push(p);
    }
    return { km, rows: [...rows.values()].sort((a, b) => a.code.localeCompare(b.code)) };
  }
  // the numbers are small images made when first shown (the map has no fonts: names are HTML)
  map.on("styleimagemissing", ({ id }) => {
    if (!id.startsWith("hxn-") || map.hasImage(id)) return;
    const text = id.slice(4), w = text.length * 6.2 + 6;
    const img = icon(w, 12, g => {
      g.font = "600 9.5px system-ui, -apple-system, sans-serif";
      g.textAlign = "center"; g.textBaseline = "middle";
      g.lineWidth = 2.6; g.strokeStyle = "rgba(255,255,255,.85)"; g.strokeText(text, w / 2, 6.5);
      g.fillStyle = "#1b1a17"; g.fillText(text, w / 2, 6.5);
    }, 3);
    map.addImage(id, img.image, { pixelRatio: img.pixelRatio });
  });
  function loadHexMap() {
    if (!hexData) return;
    const v = viewPx(), zoom = pz(map);
    for (const g of HX_LEVELS) {
      if (zoom < g.min || zoom >= g.max || holds(g.range, v)) continue;
      const level = hexLevel(g.km);
      g.range = hexRange(g.km / KM_PER_PX, v);
      const { fills, marks, coast, nums, borders } = hexMapLevel(level, g.range);
      map.getSource(`hxb-${g.id}`).setData(borders);
      map.getSource(`hxn-${g.id}`).setData(nums);
      map.getSource(`hx-${g.id}`).setData(fills);
      map.getSource(`hxm-${g.id}`).setData(marks);
      map.getSource(`hxc-${g.id}`).setData(coast);
    }
  }
  // Terrain marks, small and centred as on the colour hex maps; three of each kind for the commoner ones, so that
  // a range or a forest reads as one, not as a wallpaper
  const HX_VARIED = ["m", "h", "f", "w"];
  const hxMark = (t, v) => {
    const c = HX_MARK[t];
    return icon(c.w, c.h, g => {
      const ink = (col, w) => { g.strokeStyle = col; g.lineWidth = w; g.stroke(); };
      if (t === "m") {
        for (const [x, b, h, w] of v === 1 ? [[11, 24, 17, 10], [22, 24, 21, 11]] : v === 2 ? [[10, 24, 20, 10], [23, 24, 15, 9]] : [[12, 24, 19, 11], [23, 24, 16, 9]]) {
          g.beginPath(); g.moveTo(x, b - h); g.lineTo(x + w, b); g.lineTo(x + 1, b); g.closePath(); g.fillStyle = "rgba(110,74,32,.55)"; g.fill();
          g.beginPath(); g.moveTo(x - w, b); g.lineTo(x, b - h); g.lineTo(x + w, b); ink("rgba(96,62,26,.8)", 1.3);
        }
      } else if (t === "h") {
        for (const [x, y, r] of v === 1 ? [[7, 14, 5.5], [16, 11, 6.5], [25, 14, 5]] : v === 2 ? [[13, 13, 9], [25, 14, 4.5]] : [[9, 13, 7], [21, 13, 7]]) {
          g.beginPath(); g.arc(x, y + 2, r, Math.PI * 1.1, Math.PI * 1.9); ink("rgba(150,112,40,.8)", 1.8);
          g.beginPath(); g.moveTo(x + r / 7, y + 2 - r * 0.7); g.lineTo(x + r / 7 + 2, y + 2 - r * 0.15); ink("rgba(150,112,40,.6)", 1);
        }
      } else if (t === "f") {
        for (const [x, b, k] of v === 1 ? [[7, 22, 0.85], [15, 20, 1], [23, 22, 0.85]] : v === 2 ? [[10, 22, 1.1], [21, 21, 0.9]] : [[8, 21, 1], [22, 21, 1], [15, 23, 1]]) {
          g.beginPath(); g.moveTo(x, b - 17 * k); g.lineTo(x + 6 * k, b - 3); g.lineTo(x - 6 * k, b - 3); g.closePath(); g.fillStyle = "rgba(52,104,40,.62)"; g.fill();
          g.beginPath(); g.moveTo(x, b - 3); g.lineTo(x, b); ink("rgba(52,104,40,.62)", 1.6);
        }
      } else if (t === "w") {
        for (const [x, y, r] of v === 1 ? [[7, 11, 5], [17, 8, 5.5]] : v === 2 ? [[12, 9, 6.5], [21, 12, 4]] : [[8, 9, 5.5], [18, 11, 5.5]]) {
          g.beginPath(); g.moveTo(x, y + 4); g.lineTo(x, y + 10); ink("rgba(70,120,44,.6)", 1.5);
          g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = "rgba(78,132,48,.55)"; g.fill();
        }
      } else if (t === "d") {
        g.fillStyle = "rgba(170,135,62,.7)";
        for (const [x, y] of [[4, 4], [11, 3], [18, 5], [7, 9], [15, 10], [21, 11], [3, 12]]) { g.beginPath(); g.arc(x, y, 1.2, 0, Math.PI * 2); g.fill(); }
      } else if (t === "s") {
        for (const x of [6, 13, 20]) { g.beginPath(); g.moveTo(x - 3, 10); g.lineTo(x - 1, 3); g.moveTo(x, 10); g.lineTo(x, 2); g.moveTo(x + 3, 10); g.lineTo(x + 1, 3); ink("rgba(52,106,76,.65)", 1.1); }
        g.beginPath(); g.moveTo(2, 13); g.lineTo(24, 13); ink("rgba(63,127,181,.6)", 1.2);
      } else if (t === "i") {
        for (const [x, y] of [[3, 4], [12, 3], [6, 9], [15, 8], [10, 12]]) { g.beginPath(); g.moveTo(x, y); g.lineTo(x + 6, y); ink("rgba(143,169,187,.75)", 1.2); }
      }
    }, 3);
  };
  const hxMarkSize = g => {
    const px0 = (g.km / KM_PER_PX) * K * 512 / 360;
    const at = zz => ["match", ["get", "t"], ...Object.entries(HX_MARK).flatMap(([t, c]) => [t, c.fill * px0 * 2 ** zz / Math.max(c.w, c.h * 1.15)]), 1];
    const lo = Math.max(g.min, 4), hi = Math.min(g.max, 11);
    return ["interpolate", ["exponential", 2], ["zoom"], lo, at(lo), hi, at(hi)];
  };
  const hexFill = () => {
    const terrain = ["match", ["get", "t"], ...Object.entries(HX).flat(), HX_SEA];
    return civOn ? ["case", ["has", "c"], ["match", ["get", "c"], 0, CIV_COLORS[0], 1, CIV_COLORS[1], CIV_COLORS[2]], terrain] : terrain;
  };
  const hexMapLayers = () => HX_LEVELS.flatMap(g => [
    { ...fill(`hx-fill-${g.id}`, `hx-${g.id}`, null, { "fill-color": hexFill(),
      "fill-outline-color": ["match", ["get", "t"], [".", "~"], "rgba(255,255,255,.28)", "rgba(40,40,20,.22)"] }), minzoom: g.min, maxzoom: g.max },
  ]);
  const hexMapOver = () => HX_LEVELS.flatMap(g => [
    { ...line(`hx-coast-${g.id}`, `hxc-${g.id}`, null, { "line-color": HX_EDGE, "line-width": z(1.1, 2.2) }), minzoom: g.min, maxzoom: g.max },
  ]);
  // region borders along the hex edges, red as on the colour hex maps
  const hexMapBorders = () => HX_LEVELS.map(g => ({
    ...line(`hx-borders-${g.id}`, `hxb-${g.id}`, null, { "line-color": "#c8321e", "line-width": z(1.6, 3.4), "line-opacity": 0.9 },
      { "line-join": "round", "line-cap": "round", visibility: bordersOn ? "visible" : "none" }), minzoom: g.min, maxzoom: g.max,
  }));
  const hexMapMarks = () => HX_LEVELS.map(g => ({
    id: `hx-marks-${g.id}`, type: "symbol", source: `hxm-${g.id}`, minzoom: Math.max(g.min, g.marks), maxzoom: g.max,
    layout: {
      "icon-image": ["concat", "hx-", ["get", "t"], ["case", ["in", ["get", "t"], ["literal", HX_VARIED]], ["concat", "-", ["to-string", ["get", "v"]]], ""]],
      "icon-size": hxMarkSize(g), "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-anchor": "center",
    },
  }));
  // a level's numbers show once its hexes are about 64 px on screen
  const numsFrom = g => Math.log2(64 / ((g.km / KM_PER_PX) * K * 512 / 360));
  const hexNums = () => HX_LEVELS.map(g => ({
    id: `hx-num-${g.id}`, type: "symbol", source: `hxn-${g.id}`, maxzoom: g.max,
    minzoom: Math.max(g.min, numsFrom(g)),
    layout: { "icon-image": ["concat", "hxn-", ["get", "n"]], "icon-anchor": "top", "icon-allow-overlap": true, "icon-ignore-placement": true,
      visibility: hexOn ? "visible" : "none" },
  }));
  const riverWidth = (a, b) => {
    const f = ["interpolate", ["linear"], ["get", "len"], 60, 0.55, 400, 1, 1200, 1.6];
    return ["interpolate", ["exponential", 1.6], ["zoom"], 5, ["*", a, f], 10, ["*", b, f]];
  };
  // Elevation (relief switch, as on web maps' terrain): contours every 1000 m, then 500 and 250 m closer up,
  // each labelled in metres along the line; the summits are HTML labels (see labels())
  const metres = m => `${m.toLocaleString(lang)} m`;
  const ELE_LAYERS = [];
  function contourLayers() {
    ELE_LAYERS.length = 0;
    const vis = { visibility: reliefOn ? "visible" : "none" };
    const step = (n, r) => ["==", ["%", ["get", "m"], n], r];
    const ink = "rgba(110,100,85,";
    const ls = [
      { ...line("contours", "contours", step(1000, 0), { "line-color": `${ink}.38)`, "line-width": z(0.5, 1.1) }, vis), minzoom: 6.8 },
      { ...line("contours-500", "contours", step(1000, 500), { "line-color": `${ink}.24)`, "line-width": z(0.4, 0.8) }, vis), minzoom: 7.8 },
      { ...line("contours-250", "contours", step(500, 250), { "line-color": `${ink}.16)`, "line-width": z(0.3, 0.7) }, vis), minzoom: 8.6 },
      ...[["contour-labels", step(1000, 0), 7.6], ["contour-labels-500", step(1000, 500), 8.6]].map(([id, filter, minzoom]) => ({
        id, type: "symbol", source: "contours", filter, minzoom,
        layout: { ...vis, "symbol-placement": "line", "symbol-spacing": 380, "icon-image": ["concat", "ele-", ["to-string", ["get", "m"]]],
          "icon-rotation-alignment": "map", "icon-keep-upright": true, "icon-padding": 4 },
      })),
    ];
    ELE_LAYERS.push(...ls.map(l => l.id));
    return ls;
  }
  // A contour label: the elevation in small grey type with a halo of the background
  function eleLabel(m) {
    const font = "500 9.5px system-ui, -apple-system, sans-serif", text = metres(m);
    const g0 = document.createElement("canvas").getContext("2d");
    g0.font = font;
    const w = Math.ceil(g0.measureText(text).width) + 6;
    return icon(w, 13, g => {
      g.font = font; g.textBaseline = "middle"; g.textAlign = "center";
      g.strokeStyle = "rgba(244,242,234,.95)"; g.lineWidth = 3; g.strokeText(text, w / 2, 6.5);
      g.fillStyle = "#857a68"; g.fillText(text, w / 2, 6.5);
    });
  }
  const raster = (id, opacity) => ({ id, type: "raster", source: id, paint: { "raster-opacity": opacity, "raster-fade-duration": 0 } });
  // the terrain of an earlier era where it differs (ERA_BOX), over today's: shown in its years only
  const eraRaster = id => ({ ...raster(id, 1), layout: { visibility: era === 0 ? "visible" : "none" } });

  /* ---------- The areas of the timeline's events (history.areas, shapes in maps/source/areas.geojson): how far what
     an event tells of reached. A visual aid of the timeline: atlas-time.js turns them on (setAreas), and with it
     off the map is as ever. Under the roads, the symbols and the names; dashed where the extent is uncertain,
     stronger for the event shown (on). On the hexes they follow the hex edges ---------- */
  const AREA_COLOR = { domain: "#a8452a", undead: "#6a4392", plague: "#8b7d14", swamp: "#2f7a5c", lava: "#e04a14", devastation: "#4f4a46", occult: "#a02a68", people: "#b57a12", cave: "#7b5f3c" };
  // below, over the dark veil: lighter
  const AREA_LIGHT = { ...AREA_COLOR, undead: "#a77fd6", occult: "#e070a8", cave: "#d8b27a" };
  const areaColor = ["match", ["get", "kind"], ...Object.entries(AREA_COLOR).flat(), "#6b6257"];
  const areaLight = ["match", ["get", "kind"], ...Object.entries(AREA_LIGHT).flat(), "#cfc4b2"];
  const areaImage = prefix => ["match", ["get", "kind"], ...Object.keys(AREA_COLOR).flatMap(k => [k, `${prefix}-${k}`]), `${prefix}-domain`];
  const lit = (on, off) => ["case", ["get", "on"], on, off];
  const areaEdge = (paint, id = "area-edge", source = "ev-areas", more = []) => [true, false].map(sure =>
    line(`${id}${sure ? "" : "-dash"}`, source, ["all", ...more, [sure ? "==" : "!=", ["get", "extent"], "region"]],
      sure ? paint : { ...paint, "line-dasharray": [3, 2] }, sure ? {} : { "line-cap": "butt" }));
  const areaLayers = {
    moderno: () => [
      fill("area-fill", "ev-areas", null, { "fill-color": areaColor, "fill-opacity": lit(0.3, 0.15) }),
      // the ground of those years: standing water and reeds, flows of lava
      fill("area-ground", "ev-areas", ["in", ["get", "kind"], ["literal", ["swamp", "lava"]]], { "fill-pattern": areaImage("ar-mod"), "fill-opacity": lit(1, 0.6) }),
      ...areaEdge({ "line-color": areaColor, "line-width": z(1.2, 2.6), "line-opacity": lit(0.9, 0.5) }),
    ],
    classic: () => [
      fill("area-fill", "ev-areas", null, { "fill-pattern": areaImage("ar-cl"), "fill-opacity": lit(1, 0.45) }),
      ...areaEdge({ "line-color": INK, "line-width": z(1.2, 2.4), "line-opacity": lit(0.9, 0.5) }),
    ],
    // the painting is not tinted: the outline alone, light over a dark line
    legacy: () => [
      line("area-casing", "ev-areas", null, { "line-color": "#1d130a", "line-width": z(3, 6), "line-blur": z(1, 2), "line-opacity": lit(0.6, 0.3) }),
      ...areaEdge({ "line-color": "#ffe9b8", "line-width": z(1.4, 2.8), "line-opacity": lit(1, 0.6) }),
    ],
    hexFill: () => HX_LEVELS.map(g => ({ ...fill(`area-hx-${g.id}`, `hxa-${g.id}`, ["==", ["geometry-type"], "Polygon"], { "fill-color": areaColor, "fill-opacity": lit(0.26, 0.12) }), minzoom: g.min, maxzoom: g.max })),
    hexEdge: () => HX_LEVELS.flatMap(g => areaEdge({ "line-color": areaColor, "line-width": z(2, 4), "line-offset": z(1.6, 3.2), "line-opacity": lit(1, 0.55) }, `area-hxe-${g.id}`, `hxa-${g.id}`, [["!=", ["geometry-type"], "Polygon"]])
      .map(l => ({ ...l, minzoom: g.min, maxzoom: g.max }))),
  };
  const AREA_UNDER = [
    fill("lv-area-fill", "ev-under", null, { "fill-color": areaLight, "fill-opacity": lit(0.4, 0.22) }),
    ...areaEdge({ "line-color": areaLight, "line-width": z(1.2, 2.6), "line-opacity": lit(1, 0.6) }, "lv-area-edge", "ev-under"),
  ];
  let areaShapes = [], areasShown = [], areaState = null, areaKey = "";
  const areaLabels = new Map(); // area id → its name on the map
  /** The areas of a year: { year, event (its index in history.events), note(area) → text } or null, none of them */
  function setAreas(state) {
    areaState = state;
    if (!loaded || !history?.areas) return;
    const ok = !state ? [] : history.areas.filter(a => (!a.under || under) && ((a.to != null && state.year >= a.from && state.year <= a.to)
      || ((a.to == null || a.known === "none") && a.events.includes(state.event))));
    const key = (under ? "u" : "") + ok.map(a => `${a.id}${a.events.includes(state.event) ? "*" : ""}`).join() + (ok.length ? `@${state.year}` : "");
    if (key === areaKey) return;
    areaKey = key;
    areasShown = ok.map(a => ({ ...a, on: a.events.includes(state.event),
      shapes: areaShapes.filter(f => f.properties.id === a.id && (f.properties.from ?? -Infinity) <= state.year && (f.properties.to ?? Infinity) >= state.year) }));
    const props = a => ({ id: a.id, kind: a.kind, extent: a.extent, on: a.on });
    const collect = below => ({ type: "FeatureCollection", features: areasShown.filter(a => !!a.under === below).flatMap(a => a.shapes.map(f => ({ ...f, properties: props(a) }))) });
    map.getSource("ev-areas").setData(collect(false));
    map.getSource("ev-under").setData(collect(true));
    if (styleName === "hex") hexAreas();
    for (const [id, r] of areaLabels) if (!areasShown.some(a => a.id === id)) {
      unlabel(r); decluttered.splice(decluttered.findIndex(d => d.el === r.el), 1); areaLabels.delete(id);
    }
    for (const a of areasShown) {
      const at = a.shapes.find(f => f.properties.label)?.properties.label;
      if (!at) continue;
      let r = areaLabels.get(a.id);
      if (!r) {
        r = label(`<span>${esc(a.name).replace(/\S+-\S+/g, "<nobr>$&</nobr>")}</span><small></small>`, at, `lbl-area lbl-area-${a.kind}${a.under ? " lbl-under" : ""}`);
        r.el.setAttribute("role", "button");
        r.el.addEventListener("click", e => { e.stopPropagation(); emit("area", a.id); });
        areaLabels.set(a.id, r);
        decluttered.push(r.pri = { pri: 0, el: r.el, area: r.marker });
      }
      r.marker.setLngLat(at);
      r.pri.pri = a.under ? (a.on ? -40 : -39) : a.on ? 1.5 : 4.5; // after the capitals, the one of the event shown before the towns
      r.el.classList.toggle("is-on", a.on);
      r.el.querySelector("small").textContent = [state.note?.(a, state.event), typeof a.under === "number" && depthText(a.under)].filter(Boolean).join(" · ");
    }
    decluttered.sort((a, b) => a.pri - b.pri);
    requestAnimationFrame(() => { haloLabels(); declutter(); });
    emit("areas");
  }
  // each area as the land hexes whose centre is in it (a small one on big hexes: the hex it is in), and their outer edges
  function hexAreas() {
    for (const g of HX_LEVELS) {
      const d = g.km / KM_PER_PX, s = d / Math.sqrt(3), features = [], level = hexLevel(g.km);
      const dry = (i, j) => !level || i < 0 || j < 0 || i >= level.cols || j >= level.rows || !isSea(level.cells[j * level.cols + i]);
      for (const { shapes, id, kind, extent, on } of areasShown.filter(a => !a.under)) {
        const held = new Map();
        for (const f of shapes) {
          const [outer, ...holes] = (f.px ??= f.geometry.coordinates.map(r => r.map(toPx)));
          const xs = outer.map(p => p[0]), ys = outer.map(p => p[1]);
          const i0 = Math.floor(Math.min(...xs) / (1.5 * s)), i1 = Math.ceil(Math.max(...xs) / (1.5 * s));
          const j0 = Math.floor(Math.min(...ys) / d) - 1, j1 = Math.ceil(Math.max(...ys) / d);
          for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
            const x = i * 1.5 * s, y = j * d + (i % 2 ? d / 2 : 0);
            if (dry(i, j) && inRing(x, y, outer) && !holes.some(h => inRing(x, y, h))) held.set(`${i},${j}`, [i, j, x, y]);
          }
        }
        if (!held.size && shapes[0]) {
          const r = shapes[0].px[0], h = hexAt(r.reduce((t, p) => t + p[0], 0) / r.length, r.reduce((t, p) => t + p[1], 0) / r.length, d);
          held.set(`${h[0]},${h[1]}`, h);
        }
        const properties = { id, kind, extent, on }, cells = [], edges = [];
        for (const [i, j, x, y] of held.values()) {
          const ring = hexRing(x, y, s);
          cells.push([ring]);
          NEIGHBOUR.forEach((n, k) => { if (!held.has(n(i, j, i % 2).join())) edges.push([ring[k], ring[k + 1]]); });
        }
        features.push({ type: "Feature", properties, geometry: { type: "MultiPolygon", coordinates: cells } },
          { type: "Feature", properties, geometry: { type: "MultiLineString", coordinates: edges } });
      }
      map.getSource(`hxa-${g.id}`)?.setData({ type: "FeatureCollection", features });
    }
  }
  /** The area at a point of the map, of those shown: the one of the event shown first, then the smallest */
  function areaAt({ lng, lat }) {
    const p = toPx([lng, lat]), size = f => f.geometry.coordinates[0].length;
    return areasShown.filter(a => !!a.under === under).map(a => ({ a, f: a.shapes.find(f => { const [o, ...h] = f.geometry.coordinates.map(r => r.map(toPx)); return inRing(...p, o) && !h.some(r => inRing(...p, r)); }) }))
      .filter(x => x.f).sort((x, y) => y.a.on - x.a.on || size(x.f) - size(y.f))[0]?.a.id ?? null;
  }

  /* ---------- The two styles: same data, different look ---------- */
  const STYLES = {
    classic: {
      label: "Classic",
      // Black ink on white, like the wilderness maps of the early RPGs: chains of hatched peaks, hill arcs,
      // round trees and firs, grass tufts, desert dots, marsh reeds, ripples along the coast; hexes on demand
      layers: () => {
        const GREY = "rgba(27,26,23,.55)";
        return [
          { id: "bg", type: "background", paint: { "background-color": PAPER } },
          ...["a", "b"].map(t => ({ id: `bg-waves-${t}`, type: "background", paint: { "background-pattern": `os-waves-${t}`, "background-opacity": ["interpolate", ["linear"], ["zoom"], 5.5, 0, 6.5, 1] } })),
          fill("land", "land", null, { "fill-color": PAPER }),
          ...["a", "b"].map(t => fill(`land-tufts-${t}`, "land", null, { "fill-pattern": `os-tufts-${t}`, "fill-opacity": ["interpolate", ["linear"], ["zoom"], 6.5, 0, 7.5, 1] })),
          fill("desert-dots", "zones", kind("desert"), { "fill-pattern": "os-dots" }),
          fill("swamp", "swamps", null, { "fill-color": PAPER }),
          fill("ice", "zones", kind("ice"), { "fill-color": PAPER }),
          fill("ice-hatch", "zones", kind("ice"), { "fill-pattern": "os-hatch" }),
          // forests get a clean ground (no tufts) under the packed trees
          fill("forest", "zones", kind("forest"), { "fill-color": PAPER }),
          fill("pit", "eras", ["all", kind("pit"), inEra()], { "fill-pattern": "os-hatch" }),
          line("pit-edge", "eras", ["all", kind("pit"), inEra()], { "line-color": INK, "line-width": z(1, 2.5), "line-dasharray": [1, 1.5] }),
          ...areaLayers.classic(),
          line("rivers", "rivers", null, { "line-color": INK, "line-width": riverWidth(0.7, 3) }),
          line("borders", "borders", null, { "line-color": GREY, "line-width": z(1, 2.4), "line-dasharray": [5, 2, 1, 2] }),
          { ...line("roads-casing", "roads", kind("road"), { "line-color": PAPER, "line-width": z(2, 5) }), minzoom: 5 },
          { ...line("roads", "roads", kind("road"), { "line-color": INK, "line-width": z(0.8, 1.8), "line-dasharray": [3, 1.8] }), minzoom: 5 },
          { ...line("trails", "roads", kind("trail"), { "line-color": INK, "line-width": z(0.7, 1.4), "line-dasharray": [0.6, 2.2] }), minzoom: 5.5 },
          ...symbols("-cl", TERRAIN),
          ...ventMarks("vent-cl", { "fill-color": PAPER, "fill-opacity": 0.6 }),
          // Water over the symbols (they are placed to fit on land, tools/relief.py; this only tidies the shores)
          ...coastLines("rgba(27,26,23,.6)"),
          { ...line("sea-routes", "roads", kind("sea"), { "line-color": GREY, "line-width": z(0.8, 1.6), "line-dasharray": [0.5, 3] }), minzoom: 5.5 },
          line("coast", "land", null, { "line-color": INK, "line-width": z(1.2, 2.6) }),
          fill("lakes", "lakes", null, { "fill-color": PAPER }),
          fill("lakes-hatch", "lakes", null, { "fill-pattern": "os-hatch" }),
          line("lakes-edge", "lakes", null, { "line-color": INK, "line-width": z(0.9, 1.8) }),
          ...cityLayers("classic", { paper: PAPER, ink: INK }),
          ...hexLayers("rgba(27,26,23,.34)", z(0.5, 0.9)),
        ];
      },
    },
    hex: {
      label: "Hex",
      // The colour hex maps of the Known World: the hexes are the map (flat terrain colours, a mark per hex),
      // coast along the hex edges, light-blue rivers with a dark edge, red borders, black settlements
      layers: () => [
        { id: "bg", type: "background", paint: { "background-color": HX_SEA } },
        ...hexMapLayers(),
        ...areaLayers.hexFill(),
        fill("pit", "eras", ["all", kind("pit"), inEra()], { "fill-color": "#3b2a1c", "fill-opacity": 0.55 }),
        fill("lakes", "lakes", null, { "fill-color": HX["~"] }),
        line("lakes-edge", "lakes", null, { "line-color": HX_EDGE, "line-width": z(0.8, 1.6) }),
        line("rivers-casing", "rivers", null, { "line-color": HX_EDGE, "line-width": riverWidth(1.5, 5.4) }),
        line("rivers", "rivers", null, { "line-color": HX["~"], "line-width": riverWidth(0.9, 4.2) }),
        ...hexMapMarks(),
        ...ventMarks("vent-hx", { "fill-color": "#e8551a", "fill-opacity": 0.3 }),
        ...cityLayers("hex", { paper: PAPER, ink: INK }),
        ...hexMapOver(),
        { ...line("sea-routes", "roads", kind("sea"), { "line-color": "rgba(255,255,255,.75)", "line-width": z(0.8, 1.6), "line-dasharray": [1, 2.5] }), minzoom: 5.5 },
        ...hexMapBorders(),
        ...areaLayers.hexEdge(),
        { ...line("roads", "roads", kind("road"), { "line-color": "#33241a", "line-width": z(1.4, 3.4) }, { "line-cap": "round", "line-join": "round" }), minzoom: 5 },
        { ...line("trails", "roads", kind("trail"), { "line-color": "#33241a", "line-width": z(0.9, 2), "line-dasharray": [2, 1.6] }), minzoom: 5.5 },
        ...hexNums(),
        line("hx-sel", "hx-sel", null, { "line-color": "#d0331c", "line-width": z(2, 3.5) }),
      ],
    },
    moderno: {
      label: "Moderno",
      layers: () => [
        { id: "bg", type: "background", paint: { "background-color": "#a2c9d1" } },
        line("coast-shallow-2", "land", null, { "line-color": "#b7d8da", "line-width": z(18, 80), "line-blur": z(2, 8) }),
        line("coast-shallow-1", "land", null, { "line-color": "#cee5e0", "line-width": z(8, 34), "line-blur": z(1, 4) }),
        fill("land", "land", null, { "fill-color": "#e5e6c4" }),
        raster("landcover", 1),
        // Terrain: lighter when the switch is off (the ranges still read), full when on
        { ...raster("relief", 1), paint: { "raster-opacity": reliefOn ? RELIEF_ON : RELIEF_OFF, "raster-fade-duration": 0 } },
        // the ground of an earlier era covers today's, shading included, then gets its own
        eraRaster("landcover-antica"),
        { ...eraRaster("relief-antica"), paint: { "raster-opacity": reliefOn ? RELIEF_ON : RELIEF_OFF, "raster-fade-duration": 0 } },
        fill("marsh", "swamps", null, { "fill-pattern": "mod-marsh", "fill-opacity": ["interpolate", ["linear"], ["zoom"], 6, 0, 7, 1] }),
        ...contourLayers(),
        ...ventGlow(),
        ...areaLayers.moderno(),
        ...pit("#7d6b5a", 0.25, "#8a7a6a"),
        line("coast", "land", null, { "line-color": "#7ea5ab", "line-width": z(0.6, 1.2) }),
        fill("lakes", "lakes", null, { "fill-color": "#a2c9d1" }),
        line("rivers", "rivers", null, { "line-color": "#83b3bf", "line-width": riverWidth(0.9, 4.2) }),
        line("borders", "borders", null, { "line-color": "#a39aa6", "line-width": z(0.8, 1.6), "line-dasharray": [4, 2] }),
        { ...line("roads-casing", "roads", kind("road"), { "line-color": "#cfbd9c", "line-width": z(2, 6) }), minzoom: 5 },
        { ...line("roads", "roads", kind("road"), { "line-color": "#fffaf0", "line-width": z(1, 4) }), minzoom: 5 },
        { ...line("trails", "roads", kind("trail"), { "line-color": "#a99c86", "line-width": z(0.7, 1.6), "line-dasharray": [2, 2] }), minzoom: 5.5 },
        ...symbols("-light", kind("tree")).slice(1),
        ...cityLayers("moderno"),
        ...hexLayers("rgba(50,50,70,.5)", z(0.6, 1.1)),
      ],
    },
    legacy: {
      label: "Legacy",
      // The painted map of the first atlas, with the same names and icons over it
      layers: () => [
        { id: "bg", type: "background", paint: { "background-color": "#3f6f8c" } },
        raster("painted", 1),
        ...areaLayers.legacy(),
        ...hexLayers("rgba(40,30,20,.45)", z(0.6, 1.1)),
      ],
    },
  };

  /* ---------- Cities (atlas-city.js): over a city the view goes deeper than the world map; there the world's
     roads and symbols give way to the city's own ---------- */
  const CITY_GIVES_WAY = /^(roads|trails|symbols|sea-routes|coast-shallow)/; // the shallows: the city draws its own shore
  const cityZoom = l => (l.metadata?.mlZoom ? l : { ...shiftZoom(l), ...(CITY_GIVES_WAY.test(l.id) ? { maxzoom: CITY_IN + 0.8 } : {}) });
  let cities = null;

  /* ---------- Load once: sources and images; styles only swap layers ---------- */
  let added = [];
  /* World data that only some styles draw (the trees and mountains of Classic, the ripples on the coast, the
     contours): fetched the first time a style's layers use it, so the map opens on what it shows */
  const LAZY = new Set(["symbols", "ripples", "contours"]), lazyAsked = new Set();
  let lazyGet = null;
  function lazyLoad() {
    if (!lazyGet) return;
    for (const id of new Set(added.map(l => map.getLayer(l)?.source).filter(src => LAZY.has(src) && !lazyAsked.has(src)))) {
      lazyAsked.add(id);
      lazyGet(id).then(fc => {
        // symbols drawn north to south: the lower ones overlap the ones behind
        if (id === "symbols") fc.features.sort((a, b) => b.geometry.coordinates[1] - a.geometry.coordinates[1]);
        map.getSource(id)?.setData(fc);
      }).catch(() => lazyAsked.delete(id));
    }
  }
  /* ---------- The unknown north: the painting ends at its top edge, and nobody knows what lies past it (land?
     sea? ice?). A mist with a ragged edge swallows the ice of the Mare dei Ghiacci Perenni and the sea alike,
     so the world does not end on a straight line. Drawn over the vector styles; Legacy keeps its painting ---------- */
  const FOG = { x0: -4000, x1: W + 4000, y0: -4400, y1: 620 }; // painting px: past the top edge, and a little in
  const FOG_COLOR = { moderno: [236, 240, 243], hex: [228, 236, 242], classic: [253, 252, 247] };
  function fogImage([r, g, b]) {
    const w = 2400, h = 800, c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    // value noise on a lattice, summed in octaves (fbm): banks and wisps, not a blob
    const rnd = (i, j) => { const n = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return n - Math.floor(n); };
    const smooth = t => t * t * (3 - 2 * t);
    const noise = (x, y) => {
      const i = Math.floor(x), j = Math.floor(y), fx = smooth(x - i), fy = smooth(y - j);
      const a = rnd(i, j), bb = rnd(i + 1, j), cc = rnd(i, j + 1), d = rnd(i + 1, j + 1);
      return a + (bb - a) * fx + (cc - a) * fy + (a - bb - cc + d) * fx * fy;
    };
    const fbm = (x, y) => { let v = 0, amp = 0.5, sum = 0; for (let o = 0; o < 5; o++) { v += amp * noise(x, y); sum += amp; x *= 2.03; y *= 2.03; amp *= 0.5; } return v / sum; };
    const step = (e0, e1, v) => { const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
    const ctx = c.getContext("2d"), img = ctx.createImageData(w, h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const x = FOG.x0 + (i / (w - 1)) * (FOG.x1 - FOG.x0), y = FOG.y0 + (j / (h - 1)) * (FOG.y1 - FOG.y0);
      /* how far into the known (negative: past the edge). The top edge, and in the north-east corner the line
         of the east edge too, where the ice is cut as well (its first 300 px): the mist thins out from it on both
         sides, west over the ice and east over the sea, and lets it go further south */
      const east = Math.abs(W - x) + Math.max(0, y - 300) * 1.5;
      const d = Math.min(y, east);
      /* past the edge the mist is opaque: nothing shows through, neither the sea nor the cut ice, because
         nobody knows what is there. Inside the painting it thins out from the edge (a smooth start, so no line
         where it begins) over a reach the noise frays, 80–500 px: banks stretched by the wind, wisps, tongues.
         The northernmost places (Angor, Faux Edge, 50 px in) are half in it: little known lands */
      const bank = fbm(x / 900 + 3, y / 300), wisp = fbm(x / 260 + 11, y / 90), fine = fbm(x / 70 + 5, y / 36);
      /* the better known coast, from the Costa dei Diamanti and Zimara (x 1720–1990) and Faux Edge (x 2412)
         across the Golfo di Nordur to Novilun and Fel-Doras (x 3060–3190): a shorter mist there, eased in and
         out along the coast so it is no hole in the mist */
      const bell = (c, w) => Math.exp(-(((x - c) / w) ** 2));
      const gulf = Math.max(bell(1820, 480), bell(2400, 420), bell(2850, 560), bell(3130, 420));
      // (shorter there, but still frayed: tongues of 20–320 px, not an even band)
      const n = 0.5 * bank + 0.3 * wisp + 0.2 * fine, t = Math.min(1, Math.max(0, (n - 0.3) * 2.5));
      const reach = (80 + 420 * n) * (1 - gulf) + (20 + 300 * t * t) * gulf;
      // the opaque core reaching in here and there too, so even the start of the fade is not along the edge
      const core = (300 * Math.max(0, bank - 0.4) + 160 * Math.max(0, fine - 0.5)) * (1 - gulf);
      let a = 1 - step(core, core + reach, d);
      // thinning out far to the north, and far past the sides of the painting: no rectangle on the globe
      const side = (bank - 0.5) * 1600;
      a *= step(FOG.y0, FOG.y0 + 1800 + side * 0.8, y) * step(FOG.x0, FOG.x0 + 2400 + side, x) * step(FOG.x1, FOG.x1 - 2400 - side, x);
      const k = (j * w + i) * 4;
      img.data[k] = r; img.data[k + 1] = g; img.data[k + 2] = b; img.data[k + 3] = Math.round(a * 255);
    }
    ctx.putImageData(img, 0, 0);
    return c.toDataURL();
  }
  const fogCorners = () => [ll(FOG.x0, FOG.y0), ll(FOG.x1, FOG.y0), ll(FOG.x1, FOG.y1), ll(FOG.x0, FOG.y1)];
  const fogCache = {};
  function syncFog(before) {
    const color = FOG_COLOR[styleName];
    if (!color) return;
    const url = (fogCache[styleName] ??= fogImage(color));
    const src = map.getSource("unknown-north");
    if (src) src.updateImage({ url, coordinates: fogCorners() });
    else map.addSource("unknown-north", { type: "image", url, coordinates: fogCorners() });
    map.addLayer({ id: "unknown-north", type: "raster", source: "unknown-north", paint: { "raster-fade-duration": 0, "raster-resampling": "linear" } }, before);
    added.push("unknown-north");
  }

  function applyStyle(name) {
    name = STYLE_ALIASES[name] ?? name;
    styleName = STYLES[name] ? name : DEFAULT_STYLE;
    if (!loaded) return;
    for (const id of added) if (map.getLayer(id)) map.removeLayer(id);
    added = [];
    // under the atlas overlays (regions, roads, routes: layers "atlas-*"), which stay across styles
    const before = map.getStyle().layers.find(l => l.id.startsWith("atlas-"))?.id;
    for (const l of STYLES[styleName].layers().map(cityZoom)) { map.addLayer(l, before); added.push(l.id); }
    syncFog(before);
    lazyLoad();
    container.dataset.style = styleName;
    cities?.paintings(styleName === "legacy");
    syncBorders();
    syncHex();
    if (styleName === "hex" && areasShown.length) hexAreas();
    if (placeMarkers.length) { snapped = undefined; snapPlaces(); requestAnimationFrame(declutter); }
    requestAnimationFrame(haloLabels);
    emit("change");
  }

  /* ---------- Globe: the planet when zoomed out, flat close up (MapLibre's own transition) ---------- */
  function setGlobe(on) {
    globeOn = on;
    container.classList.toggle("is-globe", on);
    map.setProjection({ type: on ? GLOBE : "mercator" });
  }
  container.classList.toggle("is-globe", globeOn);

  /* ---------- Labels (HTML markers in the prototype) ---------- */
  const GEO = new Set(["mountain", "island", "hill", "forest", "desert", "swamp"]);
  const plainText = html => { const t = document.createElement("template"); t.innerHTML = html.replace(/<br>/g, " "); return t.content.textContent.trim(); };
  function label(text, lnglat, cls, extra = "") {
    const el = document.createElement("div");
    el.className = `lbl ${cls}`;
    el.innerHTML = extra + text;
    // for screen readers: a name is read as it is (a button when it opens something), a sign alone is not read
    const name = plainText(text);
    el.setAttribute("role", "img");
    el.setAttribute("aria-label", name);
    if (!name) el.setAttribute("aria-hidden", "true");
    // names stay readable over the roofs and slopes of a city's 3D view (MapLibre dims what the relief covers)
    const marker = new ml.Marker({ element: el, anchor: extra ? "left" : "center", opacityWhenCovered: "1" }).setLngLat(lnglat).addTo(map);
    const r = { el, marker, on: true };
    allLabels.add(r);
    return r;
  }
  /* Only the names near the view are on the map: MapLibre moves every marker at every frame, and the ~450
     names of the planet cost most of a frame (13 ms → 1.4 ms per camera move with only those in view). The
     others are detached and come back before they enter the view (a margin of half the view around it). */
  const allLabels = new Set();
  function unlabel(r) { r.marker.remove(); allLabels.delete(r); }
  // by the bounds of the view, not map.project: with a city's terrain on, each projection reads the relief
  // (0.12 ms a name, 49 ms for all of them)
  function cull() {
    const b = map.getBounds(), w = b.getWest(), e = b.getEast(), so = b.getSouth(), n = b.getNorth();
    const dx = (e - w) / 2, dy = (n - so) / 2, wrap = e - w >= 300; // the whole planet in view: all of them
    for (const r of allLabels) {
      const { lng, lat } = r.marker.getLngLat();
      const near = wrap || (lng > w - dx && lng < e + dx && lat > so - dy && lat < n + dy);
      if (near !== r.on) { r.on = near; near ? r.marker.addTo(map) : r.marker.remove(); }
    }
  }
  let culled = 0;
  map.on("move", () => { const t = performance.now(); if (t - culled > 150) { culled = t; cull(); } });
  // Hex style, finest hexes: each place takes its hex, its symbol on the hex centre (as on the colour hex maps)
  const placeMarkers = [];
  let snapped = null;
  function snapPlaces() {
    // at every level whose hexes are big enough on screen (about 26 px): the places of that level (the main ones
    // on big hexes, all on the finest), one per hex, the most important; the others keep their small sign
    const level = HX_LEVELS.find(g => pz(map) >= g.min && pz(map) < g.max);
    const hexPx = level ? (level.km / KM_PER_PX) * screenPx(pz(map)) : 0;
    const on = styleName === "hex" && hexPx >= 26;
    // the symbols fill most of their hex (style.css reads the hex height in screen px)
    const c = map.getContainer();
    c.classList.toggle("hex-places", on);
    if (on) c.style.setProperty("--hex", `${hexPx}px`);
    const key = on ? level.id : null;
    if (key === snapped) return;
    snapped = key;
    const d = on && level.km / KM_PER_PX, types = on && (level === HX_LEVELS[HX_LEVELS.length - 1] ? PLACE_TYPES : HEX_PLACES[level.id] ?? []);
    const held = new Set();
    const order = [...placeMarkers].sort((a, b) => PLACE_TYPES.indexOf(a.place.type) - PLACE_TYPES.indexOf(b.place.type));
    for (const { marker, place } of order) {
      const el = marker.getElement();
      let snap = false;
      if (on && types.includes(place.type)) {
        const [i, j, x, y] = hexAt(...placePx(place), d);
        if (!held.has(`${i},${j}`)) { held.add(`${i},${j}`); snap = true; marker.setLngLat(ll(x, y)); }
      }
      el.classList.toggle("hex-snap", snap);
      if (!snap) marker.setLngLat(fromAtlas(place.loc));
    }
  }
  map.on("zoom", snapPlaces);
  // Hex style: the names lie on their hex, with a halo of its colour (no white glow), as on the colour hex maps
  function haloLabels() {
    if (styleName !== "hex" || !hexData) return;
    for (const r of allLabels) {
      if (!r.on || r.el.classList.contains("lbl-water")) continue;
      const h = hexCell(r.marker.getLngLat());
      const color = !h ? HX_SEA : civOn && h.civ != null ? CIV_COLORS[h.civ] : HX[h.t] ?? HX_SEA;
      r.el.style.setProperty("--halo", color);
    }
  }
  map.on("moveend", haloLabels);
  const perdol = {};
  // Waters by where they are, not by name (works in every language): on land a river or a lake, near the
  // coast a bay, a coast or a strait, out at sea a sea
  function waterKinds(land) {
    const S = 1 / 8, c = document.createElement("canvas");
    c.width = W * S; c.height = H * S;
    const g = c.getContext("2d");
    // lakes (small holes in the land) count as land, their names are inland waters; inner seas (big holes) stay sea
    const px = p => toPx(p).map(v => v * S);
    const area = ring => Math.abs(ring.reduce((a, p, k) => { const q = ring[(k + 1) % ring.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
    for (const f of land.features) {
      g.beginPath();
      f.geometry.coordinates.forEach((ring, r) => {
        const pts = ring.map(px);
        if (r > 0 && area(pts) < 40000 * S * S) return; // a lake: leave it filled
        pts.forEach(([x, y], k) => g[k ? "lineTo" : "moveTo"](x, y));
      });
      g.fill("evenodd");
    }
    const a = g.getImageData(0, 0, c.width, c.height).data;
    const isLand = (x, y) => { x = Math.round(x * S); y = Math.round(y * S); return x >= 0 && y >= 0 && x < c.width && y < c.height && a[(y * c.width + x) * 4 + 3] > 127; };
    return p => {
      const [x, y] = placePx(p);
      if (isLand(x, y)) return "inland";
      for (let r = 16; r <= 90; r += 16) for (let t = 0; t < 16; t++)
        if (isLand(x + r * Math.cos(t * Math.PI / 8), y + r * Math.sin(t * Math.PI / 8))) return "coastal";
      return "sea";
    };
  }
  // Which name wins when two collide (lower first); regions are background lettering and never collide
  const PRIORITY = { capital: 1, sea: 2, city: 3, keep: 4, observatory: 4, portal: 4, coastal: 5,
    geo: 6, ruin: 6, inland: 7, village: 8, location: 9, road: 10, peak: 11 };
  const decluttered = [];
  // The painted bridges (bridges.geojson, the symbol turned along the road): a named one carries its name
  function nearestBridge(lnglat, bridges) {
    let best = null;
    const [x, y] = toPx(lnglat);
    for (const f of bridges.features) {
      const [fx, fy] = toPx(f.geometry.coordinates), d = Math.hypot(fx - x, fy - y);
      if (d < 60 && (!best || d < best.d)) best = { d, f };
    }
    return best?.f;
  }
  // On the vector map a bridge goes where its road crosses the river (within 15 px of the painted one),
  // turned along that road: the painted symbol and the extracted lines are a few px apart
  function snapBridges(bridges, roads, rivers) {
    const R = 15; // painting px: the intersections are computed on the painting
    const segs = (fc, kinds) => fc.features.filter(f => f.geometry.type === "LineString" && (!kinds || kinds.includes(f.properties.kind)))
      .flatMap(f => { const c = f.geometry.coordinates.map(toPx); return c.slice(1).map((q, k) => [c[k], q, c]); });
    const rs = segs(rivers), ws = segs(roads, ["road", "trail"]);
    for (const f of bridges.features) {
      const p = toPx(f.geometry.coordinates), near = ([a]) => Math.abs(a[0] - p[0]) < R * 3 && Math.abs(a[1] - p[1]) < R * 3;
      let best = null;
      for (const [a, b, line] of ws.filter(near)) for (const [c, d] of rs.filter(near)) {
        const den = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]);
        if (!den) continue;
        const t = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / den;
        const u = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / den;
        if (t < 0 || t > 1 || u < 0 || u > 1) continue;
        const x = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])], dist = Math.hypot(x[0] - p[0], x[1] - p[1]);
        if (dist > R || (best && dist >= best.dist)) continue;
        // the road's direction over a few px each side, not one short segment
        const k = line.indexOf(a), q0 = line[Math.max(0, k - 2)], q1 = line[Math.min(line.length - 1, k + 3)];
        best = { x: ll(...x), dist, angle: Math.atan2(q1[1] - q0[1], q1[0] - q0[0]) * 180 / Math.PI }; // clockwise, as CSS rotate and bridges.geojson
      }
      if (best) { f.geometry.coordinates = best.x; f.properties.angle = best.angle; }
    }
  }
  function bridge(f, text = "") {
    const r = label(text && `<span>${text}</span>`, f.geometry.coordinates, "lbl-road lbl-bridge", '<i class="lbl-ico"></i>');
    r.el.style.setProperty("--turn", `${f.properties.angle}deg`);
    return r;
  }
  function labels(land, peaks, bridges, roads, rivers) {
    const water = waterKinds(land);
    snapBridges(bridges, roads, rivers);
    const named = new Set();
    const summits = new Map(peaks.features.filter(f => f.properties.id).map(f => [f.properties.id, f.properties.m]));
    const add = (pri, r) => { decluttered.push({ pri, el: r.el }); return r; };
    const own = (p, r) => { r.el.dataset.place = p.id; labelOf.set(p.id, { ...r, place: p }); return r; };
    for (const p of places) {
      if (p.type === "region") {
        const pts = p.loc.map(fromAtlas);
        const c = pts.reduce((a, b) => [a[0] + b[0] / pts.length, a[1] + b[1] / pts.length], [0, 0]);
        own(p, label(esc(p.name), c, "lbl-region"));
      } else if (p.type === "water") {
        const k = water(p);
        own(p, add(PRIORITY[k], label(esc(p.name), fromAtlas(p.loc), `lbl-water lbl-water-${k}`)));
      } else if (p.type === "road" && p.symbol === "bridge") {
        const f = nearestBridge(fromAtlas(p.loc), bridges) ?? { geometry: { coordinates: fromAtlas(p.loc) }, properties: { angle: 0 } };
        named.add(f);
        own(p, add(PRIORITY.keep, bridge(f, esc(p.name))));
      } else if (p.type === "road") own(p, add(PRIORITY.road, label(esc(p.name), fromAtlas(p.loc), "lbl-road")));
      else if (GEO.has(p.type)) {
        // a named summit: a triangle and its elevation under the name when the relief is on
        const m = summits.get(p.id);
        own(p, add(PRIORITY.geo, label(m ? `<i class="lbl-tri"></i>${esc(p.name)}<span class="lbl-ele"><br>${metres(m)}</span>` : esc(p.name), fromAtlas(p.loc), `lbl-geo lbl-${p.type}${m ? " lbl-summit" : ""}`)));
      }
      else {
        const m = summits.get(p.id); // a site on a summit (Picco di Kharnat): its elevation under the name
        // a city with its own map shows it when zoomed in, and its card opens it: no sign on the name
        const name = m ? `<span>${esc(p.name)}<span class="lbl-ele"><br>${metres(m)}</span></span>` : `<span>${esc(p.name)}</span>`;
        // a place below the surface: shown on its level only, before the ghost names of the surface
        // below the surface (only, or also: a complex that goes down): first among the names there
        const pri = (config.wanderers?.[p.id] ? PRIORITY.capital : PRIORITY[p.type] ?? 9) - (goesBelow(p) ? 50 : 0);
        const { el, marker } = own(p, add(pri, label(name, fromAtlas(p.loc), `lbl-${p.type}${isBelow(p) ? " lbl-under" : p.below ? " lbl-both" : ""}`, '<i class="lbl-ico"></i>')));
        placeMarkers.push({ marker, place: p });
        if (p.id === "perdol") perdol.el = el;
      }
    }
    // the bridges with no name: the symbol only
    for (const f of bridges.features) if (!named.has(f)) bridge(f);
    // the other summits: elevation only, the highest from farther away
    for (const f of peaks.features) if (!f.properties.id)
      add(PRIORITY.peak + f.properties.rank, label(metres(f.properties.m), f.geometry.coordinates, `lbl-peak lbl-peak-${f.properties.rank}`, '<i class="lbl-tri"></i>'));
    // the rest of the planet, not drawn yet
    if (data.ui?.unknownLands) for (const at of [[-75, 35], [90, 40], [10, -15]]) label(esc(data.ui.unknownLands), at, "lbl-unknown");
    decluttered.sort((a, b) => a.pri - b.pri);
    syncUnderLabels();
    zoomClass();
    snapPlaces();
    declutter();
  }
  // No two names on top of each other: in order of importance, a name that touches one already shown is hidden
  // an area's name gives way to a city's by moving up or down, before hiding
  function nudge(l, box, free) {
    const was = l.area.getOffset().y, at = dy => ({ left: box.left, right: box.right, width: box.width, top: box.top - was + dy, bottom: box.bottom - was + dy });
    const dy = [0, -26, 26, -48, 48, -72, 72].find(d => free(at(d))) ?? 0;
    if (dy !== was) l.area.setOffset([0, dy]);
    return at(dy);
  }
  function declutter() {
    cull();
    const shown = [], pad = 3;
    for (const l of decluttered) l.el.classList.remove("lbl-hidden");
    // names of the places in focus are never hidden (they go first)
    const first = decluttered.filter(l => l.el.classList.contains("lbl-pinned")), rest = decluttered.filter(l => !l.el.classList.contains("lbl-pinned"));
    const order = [...first, ...rest];
    // only the names on screen (the others are culled or off it), read in one go, then checked on a grid of
    // cells: a name meets only the ones near it, however many places there are
    const vw = innerWidth, vh = innerHeight;
    const boxes = order.map(l => (l.el.isConnected && l.el.checkVisibility({ visibilityProperty: true }) ? l.el.getBoundingClientRect() : null));
    const hits = (a, b) => a.left < b.right + pad && a.right > b.left - pad && a.top < b.bottom + pad && a.bottom > b.top - pad;
    const CELL = 96, grid = new Map();
    const cells = r => {
      const out = [];
      for (let x = Math.floor((r.left - pad) / CELL); x <= Math.floor((r.right + pad) / CELL); x++)
        for (let y = Math.floor((r.top - pad) / CELL); y <= Math.floor((r.bottom + pad) / CELL); y++) out.push(`${x},${y}`);
      return out;
    };
    order.forEach((l, i) => {
      let r = boxes[i];
      if (l.area && r?.width) r = nudge(l, r, b => !cells(b).some(k => grid.get(k)?.some(o => hits(b, o))));
      if (!r || !r.width || r.right < 0 || r.bottom < 0 || r.left > vw || r.top > vh) return;
      const keys = cells(r);
      if (keys.some(k => grid.get(k)?.some(b => hits(r, b)))) { l.el.classList.add("lbl-hidden"); return; }
      shown.push(r);
      for (const k of keys) { const list = grid.get(k); list ? list.push(r) : grid.set(k, [r]); }
    });
  }
  map.on("moveend", declutter);

  /* ---------- Below the surface (config.underground): one underground for the whole planet, shown in place of the
     surface, which stays as a ghost under a veil of rock with only its big names. What is known is where things are,
     not maps of caves (as the Underdark of the Forgotten Realms atlases): the places below (place.depth, km) and of
     both (place.below: a complex that goes down from the surface), and the shapes of maps/source/under/<part>.geojson
     (one per part of the world), approximate, with soft edges. Each has its depth: lighter near the surface, darker
     and drawn under the others deep down ---------- */
  const UNDERGROUND = config.underground ?? null;
  const DEEP = UNDERGROUND?.deep ?? 6;
  let under = false;
  const isBelow = p => p.depth != null; // a place below only
  const goesBelow = p => isBelow(p) || !!p.below;
  /** "~400 m", "~4 km": a depth in km, as approximate as it is known */
  const depthText = d => (d <= 0 ? data.ui?.underground?.surface ?? "0" : d < 0.1 ? `~${Math.max(10, Math.round(d * 100) * 10)} m` : d < 1 ? `~${Math.round(d * 10) * 100} m` : `~${String(Math.round(d * 10) / 10).replace(".", lang === "en" ? "." : ",")} km`);
  const VEIL = { id: "lv-veil", type: "fill", source: "lv-veil", paint: { "fill-color": "#211d1a", "fill-opacity": 0.8 } };
  // properties of a shape: kind, depth (km), name {it, en, fr}, label [lng, lat]; its colour from near the surface to deep
  const KINDS = { sea: ["#4f86a8", "#1f4560"], lake: ["#5a95b5", "#24506b"], river: ["#5a95b5", "#24506b"], abyss: ["#2c5374", "#0f2436"],
    magma: ["#ec7a3c", "#a8361b"], acid: ["#a9c94a", "#5d7a1f"], ice: ["#d7ecf5", "#8fb4c9"], swamp: ["#93a463", "#4e5a34"], fungus: ["#b48cc0", "#6b4a78"] };
  const byDepth = ([a, b]) => ["interpolate", ["linear"], ["get", "depth"], 0, a, DEEP, b];
  const kindColor = ["match", ["get", "kind"], ...Object.entries(KINDS).flatMap(([k, c]) => [k, byDepth(c)]), byDepth(KINDS.lake)];
  const shallowFirst = ["*", -1, ["get", "depth"]]; // the shallower on top
  const areas = ["!=", ["geometry-type"], "LineString"];
  const UNDER_LAYERS = [
    // the soft edge: a wide blurred line of the same colour around the fill
    { id: "lv-under-edge", type: "line", source: "lv-under", filter: areas, layout: { "line-sort-key": shallowFirst },
      paint: { "line-color": kindColor, "line-width": z(6, 22), "line-blur": z(6, 22), "line-opacity": 0.55 } },
    { id: "lv-under-fill", type: "fill", source: "lv-under", filter: areas, layout: { "fill-sort-key": shallowFirst },
      paint: { "fill-color": kindColor, "fill-opacity": ["match", ["get", "kind"], "fungus", 0.5, 0.8] } },
    { id: "lv-under-glow", type: "line", source: "lv-under", filter: ["==", ["get", "kind"], "magma"],
      paint: { "line-color": "#ffae55", "line-width": z(3, 10), "line-blur": z(3, 10), "line-opacity": 0.6 } },
    // a river known to run there, not where: dashed
    { id: "lv-under-river", type: "line", source: "lv-under", filter: ["==", ["geometry-type"], "LineString"],
      layout: { "line-cap": "round" }, paint: { "line-color": kindColor, "line-width": z(1.5, 4), "line-dasharray": [2, 2], "line-opacity": 0.9 } },
  ];
  let underGot = null;
  const underLabels = [];
  function loadUnder() {
    underGot ??= Promise.all((UNDERGROUND?.parts ?? []).map(part => fetch(`${source}/under/${part}.geojson`)
      .then(r => (r.ok ? r.json() : EMPTY)).catch(() => EMPTY))).then(parts => {
      const d = { type: "FeatureCollection", features: parts.flatMap(p => p.features) };
      underData = d;
      map.getSource("lv-under")?.setData(d);
      for (const f of d.features) {
        const name = f.properties.name?.[lang] ?? f.properties.name?.it;
        if (!name || !f.properties.label) continue;
        const r = label(`${esc(name)} <small>${esc(depthText(f.properties.depth))}</small>`, f.properties.label,
          `lbl-water lbl-water-${f.properties.kind === "sea" ? "sea" : "inland"} lbl-under lbl-under-water`);
        decluttered.push({ pri: -48, el: r.el });
        underLabels.push(r);
      }
      // the places of the cities that go down (a site or district with a depth): at city zoom, as on the surface
      for (const p of places) for (const [kind, list] of [["site", p.map?.sites], ["district", p.map?.districts]]) (list ?? []).forEach((it, i) => {
        if (it.depth == null || !it.ll) return;
        const r = label(`<span>${esc(it.name)} <small>${esc(depthText(it.depth))}</small></span>`, it.ll, `lbl-cm lbl-cm-${kind} lbl-under lbl-under-site`,
          kind === "site" ? `<i class="lbl-cm-n">${it.n ?? ""}</i>` : "");
        Object.assign(r.el.dataset, { city: p.id, key: `${kind[0]}${i}` });
        r.el.setAttribute("role", "button");
        r.el.addEventListener("click", e => { e.stopPropagation(); emit("undersite", { id: p.id, key: `${kind[0]}${i}` }); });
        decluttered.push({ pri: 0.4, el: r.el });
        underLabels.push(r);
      });
      decluttered.sort((a, b) => a.pri - b.pri);
      syncUnderLabels();
      requestAnimationFrame(declutter);
      return d;
    });
    return underGot;
  }
  function setUnder(on) {
    under = !!on && !!UNDERGROUND;
    container.classList.toggle("is-under", under);
    if (loaded) {
      if (under && !map.getSource("lv-veil")) map.addSource("lv-veil", { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]]] } } });
      if (under && !map.getSource("lv-under")) map.addSource("lv-under", { type: "geojson", data: EMPTY });
      for (const l of [VEIL, ...UNDER_LAYERS, ...AREA_UNDER]) {
        if (under && !map.getLayer(l.id)) map.addLayer(shiftZoom(l));
        if (!under && map.getLayer(l.id)) map.removeLayer(l.id);
      }
      if (under) loadUnder();
      setAreas(areaState);
      syncUnderLabels();
      requestAnimationFrame(declutter);
    }
    emit("under", under);
  }
  // the names below shown only below; under the surface, the names of the surface stay as a ghost (CSS: .is-under)
  function syncUnderLabels() {
    for (const { el, place } of labelOf.values()) if (isBelow(place)) el.classList.toggle("lbl-off-level", !under);
    for (const { el } of underLabels) el.classList.toggle("lbl-off-level", !under);
  }

  /* ---------- City names: the numbered sites and the districts of the loaded cities (place.map), shown at
     city zoom in place of the city's own name on the world map ---------- */
  const cityNames = new Map(); // city id → its labels
  function cityName(p, it, key, pri, cls, extra = "") {
    const r = label(`<span>${esc(it.name)}</span>`, it.ll, cls, extra);
    Object.assign(r.el.dataset, { city: p.id, key });
    if (it.from != null) { r.el.dataset.from = it.from; r.el.classList.toggle("lbl-unborn", year != null && it.from > year); }
    r.el.setAttribute("role", "button");
    r.el.addEventListener("click", e => { e.stopPropagation(); emit("citysite", { id: p.id, key }); });
    decluttered.push({ pri, el: r.el });
    return r;
  }
  function syncCityNames(ids) {
    for (const [id, ls] of cityNames) {
      if (ids.includes(id)) continue;
      for (const l of ls) { unlabel(l); decluttered.splice(decluttered.findIndex(d => d.el === l.el), 1); }
      labelOf.get(id)?.el.classList.remove("lbl-incity");
      cityNames.delete(id);
    }
    for (const id of ids) {
      if (cityNames.has(id)) continue;
      const p = places.find(q => q.id === id), ls = [];
      p.map.sites.forEach((it, i) => it.ll && ls.push(cityName(p, it, `s${i}`, 0.5, "lbl-cm lbl-cm-site", `<i class="lbl-cm-n">${it.n ?? ""}</i>`)));
      p.map.districts.forEach((it, i) => it.ll && ls.push(cityName(p, it, `d${i}`, 0.6, "lbl-cm lbl-cm-district")));
      labelOf.get(id)?.el.classList.add("lbl-incity");
      cityNames.set(id, ls);
    }
    decluttered.sort((a, b) => a.pri - b.pri);
    declutter();
  }

  function zoomClass() {
    const zz = pz(map), c = map.getContainer();
    c.classList.toggle("far", zz < 6.4);
    c.classList.toggle("mid", zz >= 6.4 && zz < 7.4);
    c.classList.toggle("near", zz >= 7.4);
    c.classList.toggle("close", zz >= 8.4);
    c.classList.toggle("planet", zz < 4.6); // the whole planet in view
    c.classList.toggle("city-zoom", map.getZoom() >= CITY_IN + 0.5); // inside a city: its own names
  }
  map.on("zoom", zoomClass);
  map.on("zoomend", () => emit("zoom"));

  /* ---------- Eras ---------- */
  function setEra(e) {
    era = e;
    if (!map.getSource("relief")) return;
    for (const id of ["relief-antica", "landcover-antica"]) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", e === 0 ? "visible" : "none");
    for (const id of RANK_ZOOM.map((_, r) => `symbols-${r}`)) {
      const l = map.getLayer(id);
      if (l) map.setFilter(id, ["all", l.metadata.kinds, ["==", ["get", "rank"], l.metadata.rank], inEra()]);
    }
    for (const id of ["pit", "pit-edge"]) if (map.getLayer(id)) map.setFilter(id, ["all", kind("pit"), inEra()]);
    // Perdol: a living city before the Frattura, ruins today
    if (perdol.el) {
      perdol.el.className = `lbl ${e === 0 ? "lbl-city" : "lbl-ruin"}`;
    }
  }
  /* ---------- Years (src/history.yml, data.history): the world as it was. Places not yet founded hide, those
     no text dates fade in the oldest years (isUndated), a city's map shows what was built by then */
  const isUndated = (p, y) => {
    const u = history?.undated;
    return !!u && y < u.before && u.types.includes(p.type) && !u.except.includes(p.region) && history.spans[p.id]?.from == null;
  };
  // the places that move: their names go with them (snapPlaces sets every place marker where its place is)
  function moveWanderers() {
    snapped = null;
    snapPlaces();
  }
  function setYear(y) {
    if (!history || y === year) return;
    year = y;
    wanderTo(y); // where the places that move are, already for a card opened before the map is ready
    if (!loaded) return; // load() applies it
    for (const [id, s] of Object.entries(history.spans)) labelOf.get(id)?.el.classList.toggle("lbl-unborn", s.from != null && y < s.from);
    for (const p of places) labelOf.get(p.id)?.el.classList.toggle("lbl-undated", isUndated(p, y));
    for (const [id, s] of Object.entries(history.spans)) { // in ruins for a while (Kaphnur under the magma)
      const el = s.until != null && labelOf.get(id)?.el, p = el && places.find(p => p.id === id);
      if (!p) continue;
      const down = y >= s.ruin && y < s.until;
      el.classList.toggle(`lbl-${p.type}`, !down);
      el.classList.toggle("lbl-ruin", down);
    }
    for (const ls of cityNames.values()) for (const l of ls) if (l.el.dataset.from) l.el.classList.toggle("lbl-unborn", +l.el.dataset.from > y);
    cities?.setYear(y);
    moveWanderers();
    declutter();
    emit("year", y);
  }
  async function load() {
    // the map's own data (maps/source, edited by hand or with ?edit=map) and what tools/vector/build.py makes of it
    const SOURCE = new Set(["land", "lakes", "rivers", "zones", "swamps", "roads", "bridges", "borders", "areas", "vents"]);
    const get = name => fetch(`${SOURCE.has(name) ? source : root}/${name}.geojson`).then(r => r.json());
    const names = ["land", "lakes", "rivers", "zones", "swamps", "roads", "bridges", "borders", "eras", "peaks", "vents"];
    await mapLoaded;
    const data = Object.fromEntries(names.map((n, i) => [n, null]));
    await Promise.all(names.map(async n => (data[n] = await get(n))));
    // the heavy ones (symbols, ripples, contours: half of the data) only when a style draws them (applyStyle)
    lazyGet = get;
    if (history?.areas) areaShapes = (await get("areas").catch(() => EMPTY)).features;

    const add = (id, { image, pixelRatio }) => map.addImage(id, image, { pixelRatio });
    add("tree-light", tree(LIGHT));
    add("tree-cl", cloudTree());
    add("fir-cl", fir());
    add("dune-cl", dune(CL));
    add("vent-cl", vent({ ink: INK, fill: PAPER, lava: INK }));
    add("vent-hx", vent({ ink: "#33241a", fill: "#c9a77c", lava: "#e8551a" }));
    add("marsh-cl", marsh());
    add("bump-cl", bump({ shade: PAPER, lit: PAPER, hatch: "rgba(27,26,23,.8)", ink: INK }));
    for (let v = 0; v < 9; v++) add(`crag-cl-${v}`, crag(CL, v, false));
    add("os-waves-a", clumps(353, 13, "rgba(27,26,23,.35)", waveStroke, [22, 12]));
    add("os-waves-b", clumps(487, 24, "rgba(27,26,23,.35)", waveStroke, [22, 12]));
    add("mod-marsh", clumps(211, 22, "rgba(70,140,150,.75)", marshStroke, [14, 4]));
    add("os-tufts-a", clumps(337, 16, "rgba(27,26,23,.5)", tuftStroke));
    add("os-tufts-b", clumps(461, 26, "rgba(27,26,23,.5)", tuftStroke));
    add("os-dots", strokes(40, 20, "rgba(27,26,23,.6)", dotStroke));
    for (const [k, c] of Object.entries(AREA_COLOR)) { add(`ar-mod-${k}`, areaGround(k, c)); add(`ar-cl-${k}`, areaHatch(k)); }
    add("os-hatch", strokes(24, 6, "rgba(27,26,23,.45)", hatchStroke));
    for (let m = 250; m <= 6000; m += 250) add(`ele-${m}`, eleLabel(m));

    for (const [id, d] of Object.entries(data)) map.addSource(id, { type: "geojson", data: d });
    for (const id of LAZY) map.addSource(id, { type: "geojson", data: EMPTY });
    for (const g of HEX) for (const k of ["hx", "hxm", "hxc", "hxn", "hxb"]) map.addSource(`${k}-${g.id}`, { type: "geojson", data: EMPTY });
    setCivRoads(data.roads);
    map.addSource("ev-areas", { type: "geojson", data: EMPTY });
    map.addSource("ev-under", { type: "geojson", data: EMPTY });
    for (const g of HX_LEVELS) map.addSource(`hxa-${g.id}`, { type: "geojson", data: EMPTY });
    map.addSource("hx-sel", { type: "geojson", data: EMPTY });
    for (const t of Object.keys(HX_MARK)) for (const v of HX_VARIED.includes(t) ? [0, 1, 2] : [null]) add(v === null ? `hx-${t}` : `hx-${t}-${v}`, hxMark(t, v));
    setAshore(data.land);
    hexData = await fetch(`${root}/hexes.json`).then(r => r.json());
    // Relief: raster tiles (tools/relief.py), 2x resolution, zoom 4-10
    // tile zooms as tools/vector/tiles.py cuts them (painting zooms 4-10, or 4-9)
    const tiled = (name, zmax = 10) => ({ type: "raster", tiles: tileUrls(name), tileSize: 256, minzoom: Math.floor(Z(4)), maxzoom: Math.ceil(Z(zmax)), bounds: [...ll(0, H), ...ll(W, 0)] });
    map.addSource("relief", tiled("relief-oggi"));
    map.addSource("landcover", tiled("landcover-oggi", 9));
    const eraBounds = [...ll(ERA_BOX[0], ERA_BOX[3]), ...ll(ERA_BOX[2], ERA_BOX[1])];
    for (const [id, zmax] of [["relief-antica", 10], ["landcover-antica", 9]]) map.addSource(id, { ...tiled(id, zmax), bounds: eraBounds });
    map.addSource("painted", tiled("painted", 9));
    for (const g of HEX) map.addSource(`hex-${g.id}`, { type: "geojson", data: EMPTY });
    map.addSource("cities", { type: "geojson", data: EMPTY });

    loaded = true;
    applyStyle(styleName);
    container.classList.toggle("relief-on", reliefOn);
    setLandOut(data.land);
    labels(data.land, data.peaks, data.bridges, data.roads, data.rivers);
    world = data;
    document.fonts.ready.then(declutter); // name sizes change once Asul is in
    map.once("idle", declutter);
    setEra(era);
    if (under) setUnder(true); // asked before the map was ready
    for (const { p } of WANDER) labelOf.get(p.id)?.el.classList.add("lbl-wander");
    cities = cityLoader(map, places.filter(p => p.map?.bbox), { base: origin, worldMax: Z(10), year, onChange: ids => { syncCityNames(ids); emit("cities", ids); },
      ml, on3d: on => emit("city3d", on) });
    if (history && year !== history.now) { const y = year; year = null; setYear(y); } // a year asked before the map was ready
    if (areaState) setAreas(areaState);
    cities.paintings(styleName === "legacy");
    cities.update();
    emit("ready", data);
  }



  /* ---------- Legend: what the lines and terrain marks of a style mean (atlas.js draws it; the place
     icons it takes from the same CSS as the map) ---------- */
  const toUrl = ({ image }) => {
    const c = document.createElement("canvas");
    c.width = image.width; c.height = image.height;
    c.getContext("2d").putImageData(image, 0, 0);
    return c.toDataURL();
  };
  // a line: strokes drawn one over the other, { c colour, w width, d dash (in px) }, or { bg, strokes } on a ground colour
  const LEGEND = {
    moderno: () => ({
      lines: { road: [{ c: "#cfbd9c", w: 6 }, { c: "#fffaf0", w: 3.6 }], trail: [{ c: "#a99c86", w: 1.6, d: "3 3" }],
        river: [{ c: "#83b3bf", w: 3 }], border: [{ c: "#a39aa6", w: 1.6, d: "6 3" }] },
      // the bands of colour of the land (tools/vector/landcover.py), trees and marsh as drawn over them
      terrain: { clear: { swatch: "#e5e6c4" }, hill: { swatch: "#dcce9c" }, mountain: { swatch: "#c6ae87", gradient: "linear-gradient(135deg, #c6ae87 30%, #ccc5bb 62%, #fafaf8 85%)" },
        ice: { swatch: "#fafaf8", edge: "#d6d3cc" }, woods: { swatch: "#b7cb8a" }, forest: { img: [toUrl(tree(LIGHT))], swatch: "#86ab70" },
        desert: { swatch: "#f3dda5" }, swamp: { pattern: toUrl(clumps(211, 22, "rgba(70,140,150,.75)", marshStroke, [14, 4])), swatch: "#a3c4ac" }, lake: { swatch: "#a2c9d1" } },
    }),
    classic: () => ({
      lines: { road: [{ c: PAPER, w: 5 }, { c: INK, w: 1.8, d: "5 3" }], trail: [{ c: INK, w: 1.4, d: "1 3" }],
        sea: [{ c: "rgba(27,26,23,.55)", w: 1.6, d: "1 4" }], river: [{ c: INK, w: 2 }], border: [{ c: "rgba(27,26,23,.55)", w: 2, d: "8 3 2 3" }] },
      terrain: { clear: { pattern: toUrl(clumps(337, 16, "rgba(27,26,23,.5)", tuftStroke)), swatch: PAPER },
        mountain: { img: [toUrl(crag(CL, 0, false))] }, hill: { img: [toUrl(bump({ shade: PAPER, lit: PAPER, hatch: "rgba(27,26,23,.8)", ink: INK }))] },
        woods: { img: [toUrl(cloudTree())] }, forest: { img: [toUrl(cloudTree()), toUrl(fir())] }, desert: { img: [toUrl(dune(CL))] }, swamp: { img: [toUrl(marsh())] },
        ice: { pattern: toUrl(strokes(24, 6, "rgba(27,26,23,.45)", hatchStroke)), swatch: PAPER },
        lake: { pattern: toUrl(strokes(24, 6, "rgba(27,26,23,.45)", hatchStroke)), swatch: PAPER, edge: INK } },
    }),
    hex: () => ({
      lines: { road: [{ c: "#33241a", w: 2.4 }], trail: [{ c: "#33241a", w: 1.5, d: "3 2.4" }], sea: { bg: HX_SEA, strokes: [{ c: "#fff", w: 1.6, d: "1.6 4" }] },
        river: [{ c: HX_EDGE, w: 5 }, { c: HX["~"], w: 3.4 }], border: [{ c: "#d0331c", w: 3 }] },
      terrain: Object.fromEntries(["c", "w", "f", "h", "m", "d", "s", "i", "~"].map(t =>
        [`hx-${t}`, { swatch: HX[t], hex: true, img: HX_MARK[t] ? [toUrl(hxMark(t, HX_VARIED.includes(t) ? 0 : null))] : [] }])),
      civ: civOn ? Object.fromEntries(["civilised", "borderlands", "wilderness"].map((k, n) => [k, { swatch: CIV_COLORS[n], hex: true }])) : null,
    }),
    legacy: () => ({
      // on a patch of painted grassland, as they show on the map
      lines: { road: { bg: "#6e7a44", strokes: [{ c: "rgba(236,226,200,.9)", w: 4 }] }, trail: { bg: "#6e7a44", strokes: [{ c: "rgba(236,226,200,.9)", w: 3, d: "3 4" }] },
        river: { bg: "#6e7a44", strokes: [{ c: "#16324f", w: 5 }, { c: "#3f86c8", w: 3.2 }] } },
      terrain: {},
    }),
  };
  // the kinds of area on the map now, for the legend; dashed: one of them has an uncertain edge
  const areaLegend = (shown = areasShown.filter(a => !!a.under === under)) => ({
    dashed: shown.some(a => a.extent !== "region"),
    kinds: [...new Set(shown.map(a => a.kind))].map(k => [k, under ? { swatch: AREA_LIGHT[k] } : styleName === "classic" ? { pattern: toUrl(areaHatch(k)), swatch: PAPER, edge: INK }
      : styleName === "legacy" ? { swatch: "#6e7a44", edge: "#ffe9b8" }
      : { swatch: `${AREA_COLOR[k]}4d`, edge: AREA_COLOR[k], hex: styleName === "hex", ...(styleName === "moderno" && (k === "swamp" || k === "lava") ? { pattern: toUrl(areaGround(k, AREA_COLOR[k])) } : {}) }]),
  });
  /* What is on screen now, for a legend of only that (atlas.js): the names in view as shown (zoom, layers, the
     year, the level), the lines and terrain drawn in view (or, where a style paints them, in its data), the
     areas of the year and the shapes below the surface in view */
  let world = null, underData = null;
  const boxes = new WeakMap();
  const bboxOf = f => {
    let b = boxes.get(f);
    if (!b) {
      b = [Infinity, Infinity, -Infinity, -Infinity];
      const walk = c => { if (typeof c[0] === "number") { b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]); b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1]); } else c.forEach(walk); };
      if (f.geometry) walk(f.geometry.coordinates);
      boxes.set(f, b);
    }
    return b;
  };
  function seen() {
    if (!loaded) return { names: [], bridge: false, under: null, lines: new Set(), terrain: new Set(), civ: new Set() };
    const v = map.getBounds(), [w, so, e, n] = [v.getWest(), v.getSouth(), v.getEast(), v.getNorth()];
    const inBox = f => { const b = bboxOf(f); return b[0] <= e && b[2] >= w && b[1] <= n && b[3] >= so; };
    // a line: one of its points in view (rivers and roads cross the continent: their boxes would always be)
    const lineIn = f => { let hit = false; const walk = c => { if (hit) return; if (typeof c[0] === "number") hit = c[0] >= w && c[0] <= e && c[1] >= so && c[1] <= n; else c.forEach(walk); }; walk(f.geometry?.coordinates ?? []); return hit; };
    const drawn = (prefix, prop) => {
      const ids = added.filter(id => (id === prefix || id.startsWith(`${prefix}-`)) && map.getLayer(id));
      return ids.length ? new Set(map.queryRenderedFeatures({ layers: ids }).map(f => f.properties[prop])) : null;
    };
    const box = container.getBoundingClientRect();
    const onScreen = el => {
      if (!el.isConnected || /\blbl-(hidden|off-level|unborn)\b/.test(el.className) || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.right > box.left && r.left < box.right && r.bottom > box.top && r.top < box.bottom;
    };
    const names = [...labelOf.values()].filter(({ el, place }) => (!under || goesBelow(place)) && onScreen(el)).map(({ el }) => el);
    const bridge = !under && [...container.querySelectorAll(".lbl-bridge")].some(onScreen);
    const kindsIn = (fc, test = inBox) => new Set((fc?.features ?? []).filter(test).map(f => f.properties?.kind));
    if (under) {
      // the shapes below as drawn (a sea's box would take in half the continent)
      const ids = map.getStyle()?.layers.filter(l => l.source === "lv-under" && l.type !== "symbol").map(l => l.id) ?? [];
      const drawnBelow = new Set(map.queryRenderedFeatures({ layers: ids }).map(f => f.properties.kind));
      return { names, bridge, under: drawnBelow, lines: new Set(), terrain: new Set(), civ: new Set() };
    }
    // lines: as drawn; the painting of Legacy has them in the picture: from the data
    const lines = new Set();
    const LINE = { road: "roads", trail: "trails", sea: "sea-routes", river: "rivers", border: styleName === "hex" ? "hx-borders" : "borders" };
    for (const [k, id] of Object.entries(LINE)) {
      const got = drawn(id, "kind");
      if (got ? got.size : styleName === "legacy" && k !== "sea" && k !== "border" && (k === "river" ? world?.rivers : world?.roads)?.features.some(f => (k === "river" || f.properties?.kind === k) && lineIn(f))) lines.add(k);
    }
    const zones = kindsIn(world?.zones), terrain = new Set(), civ = new Set();
    const has = (...k) => k.some(x => zones.has(x));
    const swamp = (world?.swamps?.features ?? []).some(inBox), lake = (world?.lakes?.features ?? []).some(inBox);
    if (styleName === "moderno" || styleName === "classic") {
      // the plains: land in view, wherever no other ground covers all of it
      if (drawn("land", "kind")?.size) terrain.add("clear");
      if (has("hills")) terrain.add("hill"); if (has("mountains", "peaks")) terrain.add("mountain"); if (has("ice")) terrain.add("ice");
      if (has("woods")) terrain.add("woods"); if (has("forest")) terrain.add("forest"); if (has("desert")) terrain.add("desert");
      if (swamp || has("swamp")) terrain.add("swamp"); if (lake) terrain.add("lake");
    }
    if (styleName === "hex") {
      for (const t of drawn("hx-fill", "t") ?? []) terrain.add(`hx-${t}`);
      for (const c of drawn("hx-fill", "c") ?? []) if (c != null) civ.add(["civilised", "borderlands", "wilderness"][c] ?? "wilderness");
    }
    return { names, bridge, under: null, lines, terrain, civ };
  }
  // the areas of the year in view (the legend of areas), at the level shown
  const areasInView = () => {
    if (!loaded) return [];
    const src = under ? ["ev-under"] : ["ev-areas", ...HX_LEVELS.map(g => `hxa-${g.id}`)];
    const ids = map.getStyle()?.layers.filter(l => src.includes(l.source) && l.type !== "symbol").map(l => l.id) ?? [];
    const seenIds = new Set(map.queryRenderedFeatures({ layers: ids }).map(f => f.properties.id));
    return areasShown.filter(a => !!a.under === under && seenIds.has(a.id));
  };
  const underColors = Object.fromEntries(Object.entries(KINDS).map(([k, c]) => [k, c[0]]));
  const legendCache = {};
  const legend = (name = styleName) => (legendCache[name + (name === "hex" && civOn ? "+civ" : "")] ??= LEGEND[name]());

  load();
  const api = {
    map, on, labelOf, places, setYear, isUndated,
    // the areas of the timeline's events (atlas-time.js)
    setAreas, areaAt, areaLegend, areasInView, seen, underColors,
    get year() { return year; },
    get style() { return styleName; }, get relief() { return reliefOn; }, get hex() { return hexOn; }, get civ() { return civOn; },
    // the terrain of the hexes (maps/vector/hexes.json): routes across country (atlas-core.js)
    get hexes() { return hexData; },
    setStyle: applyStyle, setRelief, setHex, setBorders, setCiv, setGlobe, declutter, legend, setHexSize,
    // below the surface (config.underground)
    setUnder, get under() { return under; }, underground: !!UNDERGROUND, isBelow, goesBelow, depthText,
    get hexSize() { return hexSize; },
    // hex numbers and their key (the hex style)
    hexInfo, hexKey, hexFind, markHex,
    // the cities whose maps are loaded (the map editor edits their layers); after an edit, their data again
    cities: () => cities?.loaded() ?? [],
    refreshCity: (id, features) => cities?.replace(id, features),
    // the 3D view of the cities: extruded buildings on their relief (atlas-city.js)
    setCity3d: on => cities?.set3d(on),
    get city3d() { return !!cities?.three; },
    // the hex size in true km here: the grid is drawn on the painting, so its hexes shrink to the north
    hexKm: () => {
      const g = HEX.find(g => pz(map) >= g.min && pz(map) < g.max);
      if (!g) return null;
      const { lng, lat } = map.getCenter(), [x, y] = toPx([lng, lat]);
      return Math.round(g.km / KM_PER_PX * km(ll(x - 50, y), ll(x + 50, y)) / 100);
    },
  };
  return api;
}
